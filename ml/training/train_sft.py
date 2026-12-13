#!/usr/bin/env python3
"""Locally fine-tune the FiberDraft model on source-validated JSONL splits.

Consumes the messages-format train/validation/test files exported by FiberDraft's
Source-to-Training Pipeline. All paths and model artifacts stay on the local
runtime (including a Colab GPU runtime). This script does not upload data, create
cloud jobs, or deploy a model.
"""

from __future__ import annotations

import argparse
import hashlib
import inspect
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from PIL import Image
import torch
from peft import LoraConfig, get_peft_model
from local_dataset import read_messages_jsonl, validate_project_split_isolation
from transformers import (
    AutoModelForImageTextToText,
    AutoProcessor,
    Trainer,
    TrainingArguments,
)


@dataclass
class EncodedExample:
    input_ids: list[int]
    attention_mask: list[int]
    labels: list[int]
    vision_inputs: dict[str, torch.Tensor]


class JsonlTorchDataset(torch.utils.data.Dataset):
    def __init__(self, rows: list[EncodedExample]) -> None:
        self.rows = rows

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, index: int) -> dict[str, Any]:
        row = self.rows[index]
        return {
            "input_ids": row.input_ids,
            "attention_mask": row.attention_mask,
            "labels": row.labels,
            **row.vision_inputs,
        }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-model", default="Qwen/Qwen3.5-0.8B-Base")
    parser.add_argument(
        "--train-jsonl", "--train-uri", dest="train_uri", required=True,
        help="Local train.jsonl exported from FiberDraft's Source-to-Training Pipeline.",
    )
    parser.add_argument(
        "--validation-jsonl", "--validation-uri", dest="validation_uri", required=True,
        help="Local validation.jsonl exported from the same prepared dataset.",
    )
    parser.add_argument(
        "--test-jsonl", "--test-uri", dest="test_uri", default="",
        help="Optional local held-out test.jsonl from the same prepared dataset.",
    )
    parser.add_argument("--output-dir", default="./fibredraft-adapter")
    parser.add_argument("--max-seq-length", type=int, default=8192)
    parser.add_argument("--epochs", type=float, default=3.0)
    parser.add_argument("--learning-rate", type=float, default=2e-4)
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--eval-batch-size", type=int, default=1)
    parser.add_argument("--gradient-accumulation-steps", type=int, default=8)
    parser.add_argument("--lora-r", type=int, default=16)
    parser.add_argument("--lora-alpha", type=int, default=32)
    parser.add_argument("--lora-dropout", type=float, default=0.05)
    parser.add_argument("--logging-steps", type=int, default=5)
    parser.add_argument("--gradient-checkpointing", action="store_true")
    parser.add_argument("--trust-remote-code", action="store_true")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--minimum-train-examples", type=int, default=3)
    parser.add_argument("--minimum-validation-examples", type=int, default=1)
    return parser.parse_args()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def resolve_local_file(path_value: str, argument_name: str) -> Path:
    value = path_value.strip()
    if not value:
        raise ValueError(f"Missing {argument_name}; provide a local JSONL file path.")
    path = Path(value).expanduser().resolve()
    if not path.is_file():
        raise FileNotFoundError(f"{argument_name} does not exist: {path}")
    return path


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read and validate one approved split exported by FiberDraft."""
    return read_messages_jsonl(path)


def get_processor_and_model(args: argparse.Namespace):
    processor = AutoProcessor.from_pretrained(
        args.base_model,
        trust_remote_code=args.trust_remote_code,
    )
    tokenizer = getattr(processor, "tokenizer", None)
    if tokenizer is None:
        raise ValueError("The selected AutoProcessor does not expose a tokenizer.")

    chat_template = getattr(processor, "chat_template", None) or getattr(tokenizer, "chat_template", None)
    if not hasattr(processor, "apply_chat_template") or not chat_template:
        raise ValueError(
            "The selected processor has no chat template. Use a compatible chat/base checkpoint "
            "or add a tested model-specific template before training."
        )

    if tokenizer.pad_token_id is None:
        if tokenizer.eos_token_id is None:
            raise ValueError("Tokenizer has neither a pad token nor an EOS token.")
        tokenizer.pad_token = tokenizer.eos_token
    tokenizer.padding_side = "right"

    if torch.cuda.is_available():
        dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    else:
        dtype = torch.float32

    model = AutoModelForImageTextToText.from_pretrained(
        args.base_model,
        dtype=dtype,
        trust_remote_code=args.trust_remote_code,
        low_cpu_mem_usage=True,
    )
    model.config.use_cache = False
    if hasattr(model, "generation_config") and model.generation_config is not None:
        model.generation_config.use_cache = False

    if args.gradient_checkpointing:
        model.gradient_checkpointing_enable()
        if hasattr(model, "enable_input_require_grads"):
            model.enable_input_require_grads()

    lora = LoraConfig(
        r=args.lora_r,
        lora_alpha=args.lora_alpha,
        lora_dropout=args.lora_dropout,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules="all-linear",
    )
    model = get_peft_model(model, lora)
    if hasattr(model, "print_trainable_parameters"):
        model.print_trainable_parameters()

    return processor, tokenizer, model, dtype


def _to_processor_messages(
    messages: list[dict[str, Any]],
    dataset_root: Path,
) -> list[dict[str, Any]]:
    """Resolve bundle-relative image blocks into PIL images for the HF processor."""
    normalized: list[dict[str, Any]] = []
    for message_index, message in enumerate(messages):
        content = message.get("content", "")
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        if not isinstance(content, list):
            raise ValueError("Chat message content must be text or a list of text/image blocks.")

        blocks: list[dict[str, Any]] = []
        for block_index, block in enumerate(content):
            if not isinstance(block, dict):
                raise ValueError(f"Message {message_index} content block {block_index} is invalid.")
            if block.get("type") == "text":
                if not isinstance(block.get("text"), str):
                    raise ValueError(f"Text block {block_index} requires string text.")
                blocks.append({"type": "text", "text": block["text"]})
            elif block.get("type") == "image":
                image_ref = block.get("image")
                if not isinstance(image_ref, str) or not image_ref.strip():
                    raise ValueError(f"Image block {block_index} requires a media path.")
                relative = Path(image_ref)
                if relative.is_absolute() or ".." in relative.parts:
                    raise ValueError(f"Image block {block_index} contains an unsafe media path.")
                resolved = (dataset_root / relative).resolve()
                try:
                    resolved.relative_to(dataset_root.resolve())
                except ValueError as exc:
                    raise ValueError(f"Image media path escapes dataset bundle: {image_ref}") from exc
                if not resolved.is_file():
                    raise FileNotFoundError(f"Missing visual training asset: {resolved}")
                with Image.open(resolved) as source_image:
                    image = source_image.convert("RGB").copy()
                blocks.append({"type": "image", "image": image})
            else:
                raise ValueError(f"Unsupported content block type '{block.get('type')}'.")
        normalized.append({"role": message["role"], "content": blocks})
    return normalized


def _apply_template(
    processor: Any,
    messages: list[dict[str, Any]],
    *,
    add_generation_prompt: bool,
) -> dict[str, Any]:
    """Return a processor BatchFeature, including visual tensors when images exist."""
    try:
        result = processor.apply_chat_template(
            messages,
            tokenize=True,
            add_generation_prompt=add_generation_prompt,
            return_dict=True,
            return_tensors="pt",
        )
    except TypeError as exc:
        contains_images = any(
            isinstance(block, dict) and block.get("type") == "image"
            for message in messages
            for block in message.get("content", [])
        )
        if contains_images:
            raise RuntimeError(
                "The selected processor must support apply_chat_template(..., return_dict=True, return_tensors='pt') "
                "to train on images. Upgrade Transformers or use a compatible multimodal processor."
            ) from exc
        result = processor.apply_chat_template(
            messages,
            tokenize=True,
            add_generation_prompt=add_generation_prompt,
        )
    if isinstance(result, dict) or hasattr(result, "keys"):
        return dict(result)
    return {"input_ids": result}


def _token_list(value: Any) -> list[int]:
    if isinstance(value, torch.Tensor):
        value = value.detach().cpu()
        while value.ndim > 1:
            value = value[0]
        return [int(token) for token in value.tolist()]
    while isinstance(value, list) and value and isinstance(value[0], list):
        value = value[0]
    return [int(token) for token in value]


def _vision_inputs(features: dict[str, Any]) -> dict[str, torch.Tensor]:
    excluded = {"input_ids", "attention_mask", "token_type_ids", "labels"}
    visual: dict[str, torch.Tensor] = {}
    for key, value in features.items():
        if key in excluded or not isinstance(value, torch.Tensor):
            continue
        if key.startswith(("pixel_values", "image_", "video_", "second_per_grid")):
            visual[key] = value.detach().cpu()
    return visual


def collate_encoded_rows(features: list[dict[str, Any]], pad_token_id: int):
    """Right-pad text and concatenate variable-size visual patch/grid tensors."""
    if not features:
        raise ValueError("Cannot collate an empty batch.")
    max_length = max(len(row["input_ids"]) for row in features)
    if torch.cuda.is_available():
        max_length = ((max_length + 7) // 8) * 8

    batch_size = len(features)
    input_ids = torch.full((batch_size, max_length), pad_token_id, dtype=torch.long)
    attention_mask = torch.zeros((batch_size, max_length), dtype=torch.long)
    labels = torch.full((batch_size, max_length), -100, dtype=torch.long)

    for index, row in enumerate(features):
        length = len(row["input_ids"])
        input_ids[index, :length] = torch.tensor(row["input_ids"], dtype=torch.long)
        attention_mask[index, :length] = torch.tensor(row["attention_mask"], dtype=torch.long)
        labels[index, :length] = torch.tensor(row["labels"], dtype=torch.long)

    batch: dict[str, Any] = {
        "input_ids": input_ids,
        "attention_mask": attention_mask,
        "labels": labels,
    }
    visual_keys = sorted({key for row in features for key in row if key not in {"input_ids", "attention_mask", "labels"}})
    for key in visual_keys:
        tensors = [row[key] for row in features if key in row and isinstance(row[key], torch.Tensor)]
        if not tensors:
            continue
        try:
            batch[key] = torch.cat(tensors, dim=0) if tensors[0].ndim > 0 else torch.stack(tensors)
        except RuntimeError as exc:
            raise ValueError(
                f"Cannot combine multimodal processor field '{key}' across examples. "
                "Use a consistent image resolution/processor configuration within a batch."
            ) from exc
    return batch


def encode_rows(
    records: list[dict[str, Any]],
    processor: Any,
    max_seq_length: int,
    split_name: str,
    dataset_root: Path,
) -> tuple[JsonlTorchDataset, dict[str, int]]:
    encoded: list[EncodedExample] = []
    skipped: dict[str, int] = {"over_length": 0, "empty_target": 0, "bad_template": 0}

    for row_index, record in enumerate(records):
        messages = record["messages"]
        if len(messages) < 2 or messages[-1].get("role") != "assistant":
            skipped["bad_template"] += 1
            continue

        try:
            normalized_messages = _to_processor_messages(messages, dataset_root)
            prompt_features = _apply_template(
                processor,
                normalized_messages[:-1],
                add_generation_prompt=True,
            )
            full_features = _apply_template(
                processor,
                normalized_messages,
                add_generation_prompt=False,
            )
            prompt_ids = _token_list(prompt_features["input_ids"])
            full_ids = _token_list(full_features["input_ids"])
            visual_inputs = _vision_inputs(full_features)
        except Exception as exc:
            raise RuntimeError(f"{split_name} row {row_index}: multimodal chat-template encoding failed: {exc}") from exc

        if not full_ids or len(full_ids) <= len(prompt_ids):
            skipped["empty_target"] += 1
            continue
        if full_ids[: len(prompt_ids)] != prompt_ids:
            raise ValueError(
                f"{split_name} row {row_index}: prompt is not a prefix of full chat-template tokens; "
                "response loss masking would be misaligned."
            )
        if len(full_ids) > max_seq_length:
            skipped["over_length"] += 1
            continue

        labels = [-100] * len(prompt_ids) + full_ids[len(prompt_ids) :]
        encoded.append(
            EncodedExample(
                input_ids=full_ids,
                attention_mask=[1] * len(full_ids),
                labels=labels,
                vision_inputs=visual_inputs,
            )
        )

    return JsonlTorchDataset(encoded), skipped


def main() -> int:
    args = parse_args()
    if args.max_seq_length < 512:
        raise ValueError("--max-seq-length must be at least 512.")
    if args.batch_size < 1 or args.gradient_accumulation_steps < 1:
        raise ValueError("Batch size and gradient accumulation must both be positive.")

    train_path = resolve_local_file(args.train_uri, "--train-jsonl")
    validation_path = resolve_local_file(args.validation_uri, "--validation-jsonl")
    test_path = resolve_local_file(args.test_uri, "--test-jsonl") if args.test_uri.strip() else None

    train_records = read_jsonl(train_path)
    validation_records = read_jsonl(validation_path)
    test_records = read_jsonl(test_path) if test_path else []
    split_counts = validate_project_split_isolation({
        "train": train_records,
        "validation": validation_records,
        "test": test_records,
    })
    if not train_records:
        raise ValueError("The exported train.jsonl contains no approved examples.")
    if not validation_records:
        raise ValueError("The exported validation.jsonl contains no approved examples.")

    processor, tokenizer, model, dtype = get_processor_and_model(args)
    train_dataset, train_skips = encode_rows(train_records, processor, args.max_seq_length, "train", train_path.parent)
    validation_dataset, validation_skips = encode_rows(
        validation_records, processor, args.max_seq_length, "validation", validation_path.parent
    )
    test_dataset, test_skips = encode_rows(test_records, processor, args.max_seq_length, "test", test_path.parent) if test_records and test_path else (None, {})

    if len(train_dataset) < args.minimum_train_examples:
        raise ValueError(
            f"Only {len(train_dataset)} usable training examples remain after tokenization; "
            f"minimum is {args.minimum_train_examples}. Skipped: {train_skips}"
        )
    if len(validation_dataset) < args.minimum_validation_examples:
        raise ValueError(
            f"Only {len(validation_dataset)} usable validation examples remain after tokenization; "
            f"minimum is {args.minimum_validation_examples}. Skipped: {validation_skips}"
        )

    output_dir = Path(args.output_dir).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    training_kwargs: dict[str, Any] = {
        "output_dir": str(output_dir / "checkpoints"),
        "per_device_train_batch_size": args.batch_size,
        "per_device_eval_batch_size": args.eval_batch_size,
        "gradient_accumulation_steps": args.gradient_accumulation_steps,
        "learning_rate": args.learning_rate,
        "num_train_epochs": args.epochs,
        "warmup_ratio": 0.03,
        "weight_decay": 0.01,
        "logging_steps": args.logging_steps,
        "logging_strategy": "steps",
        "save_strategy": "epoch",
        "eval_strategy": "epoch",
        "load_best_model_at_end": True,
        "metric_for_best_model": "eval_loss",
        "greater_is_better": False,
        "save_total_limit": 2,
        "bf16": dtype == torch.bfloat16,
        "fp16": dtype == torch.float16,
        "gradient_checkpointing": args.gradient_checkpointing,
        "report_to": "none",
        "remove_unused_columns": False,
        "seed": args.seed,
        "data_seed": args.seed,
        "optim": "adamw_torch",
    }
    supported_training_args = inspect.signature(TrainingArguments.__init__).parameters
    training_kwargs = {key: value for key, value in training_kwargs.items() if key in supported_training_args}
    training_args = TrainingArguments(**training_kwargs)

    data_collator = lambda features: collate_encoded_rows(features, tokenizer.pad_token_id)
    trainer_kwargs: dict[str, Any] = {
        "model": model,
        "args": training_args,
        "train_dataset": train_dataset,
        "eval_dataset": validation_dataset,
        "data_collator": data_collator,
    }
    trainer = Trainer(**trainer_kwargs)

    print(
        json.dumps(
            {
                "base_model": args.base_model,
                "train_examples": len(train_dataset),
                "validation_examples": len(validation_dataset),
                "test_examples": len(test_dataset) if test_dataset is not None else 0,
                "exported_split_rows": split_counts,
                "train_skipped": train_skips,
                "validation_skipped": validation_skips,
                "test_skipped": test_skips,
                "max_seq_length": args.max_seq_length,
                "device": "cuda" if torch.cuda.is_available() else "cpu",
                "dtype": str(dtype),
            },
            indent=2,
        )
    )

    train_result = trainer.train()
    validation_metrics = trainer.evaluate(eval_dataset=validation_dataset, metric_key_prefix="validation")
    test_metrics = (
        trainer.evaluate(eval_dataset=test_dataset, metric_key_prefix="test")
        if test_dataset is not None and len(test_dataset) > 0
        else {}
    )

    final_model_dir = output_dir / "adapter"
    final_model_dir.mkdir(parents=True, exist_ok=True)
    trainer.save_model(str(final_model_dir))
    processor.save_pretrained(str(final_model_dir))

    manifest = {
        "artifact_type": "peft_lora_adapter",
        "base_model": args.base_model,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "dataset_sha256": {
            "train": sha256_file(train_path),
            "validation": sha256_file(validation_path),
            "test": sha256_file(test_path) if test_path else None,
        },
        "examples": {
            "train": len(train_dataset),
            "validation": len(validation_dataset),
            "test": len(test_dataset) if test_dataset is not None else 0,
            "train_skipped": train_skips,
            "validation_skipped": validation_skips,
            "test_skipped": test_skips,
        },
        "training": {
            "epochs": args.epochs,
            "learning_rate": args.learning_rate,
            "batch_size": args.batch_size,
            "gradient_accumulation_steps": args.gradient_accumulation_steps,
            "lora_r": args.lora_r,
            "lora_alpha": args.lora_alpha,
            "lora_dropout": args.lora_dropout,
            "max_seq_length": args.max_seq_length,
            "gradient_checkpointing": args.gradient_checkpointing,
        },
        "metrics": {
            "train": train_result.metrics,
            "validation": validation_metrics,
            "test": test_metrics,
        },
        "deployment_status": "not_deployed",
        "safety_contract": {
            "model_outputs_engineering_decisions_only": True,
            "coordinates_and_geometry_owned_by_fibredraft_engine": True,
            "engineer_approval_required_for_training_targets": True,
        },
    }
    (final_model_dir / "fibredraft-training-manifest.json").write_text(
        json.dumps(manifest, indent=2, default=str) + "\n",
        encoding="utf-8",
    )

    print(f"Saved adapter and manifest locally at {final_model_dir}")

    print(json.dumps({"validation_metrics": validation_metrics, "test_metrics": test_metrics}, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
