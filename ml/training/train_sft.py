#!/usr/bin/env python3
"""LoRA supervised fine-tuning for FiberDraft decision/patch outputs.

Consumes the project-safe JSONL emitted by ml/prepare_dataset.py. The assistant
target is a constrained FiberDraft engineering response, never a full geometry
package. Coordinates, chainage, UTM projection and CAD compilation remain owned
by FiberDraft's deterministic engine.

This script is designed for Vertex AI CustomContainerTrainingJob but can also run
locally. It does not deploy a model.
"""

from __future__ import annotations

import argparse
import hashlib
import inspect
import json
import os
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import torch
from google.cloud import storage
from peft import LoraConfig, get_peft_model
from transformers import (
    AutoModelForMultimodalLM,
    AutoProcessor,
    Trainer,
    TrainingArguments,
)


@dataclass
class EncodedExample:
    input_ids: list[int]
    attention_mask: list[int]
    labels: list[int]


class JsonlTorchDataset(torch.utils.data.Dataset):
    def __init__(self, rows: list[EncodedExample]) -> None:
        self.rows = rows

    def __len__(self) -> int:
        return len(self.rows)

    def __getitem__(self, index: int) -> dict[str, list[int]]:
        row = self.rows[index]
        return {
            "input_ids": row.input_ids,
            "attention_mask": row.attention_mask,
            "labels": row.labels,
        }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-model", default="Qwen/Qwen3.5-0.8B-Base")
    parser.add_argument("--train-uri", default=os.getenv("AIP_TRAINING_DATA_URI", ""))
    parser.add_argument("--validation-uri", default=os.getenv("AIP_VALIDATION_DATA_URI", ""))
    parser.add_argument("--test-uri", default=os.getenv("AIP_TEST_DATA_URI", ""))
    parser.add_argument("--output-dir", default="/tmp/fibredraft-adapter")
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


def download_uri(uri_or_path: str, destination: Path) -> Path:
    value = uri_or_path.strip()
    if not value:
        raise ValueError("Missing dataset URI. Provide --train-uri/--validation-uri or Vertex AI dataset URI env vars.")
    if not value.startswith("gs://"):
        path = Path(value).expanduser().resolve()
        if not path.is_file():
            raise FileNotFoundError(f"Dataset file not found: {path}")
        return path

    bucket_name, _, blob_name = value[5:].partition("/")
    if not bucket_name or not blob_name:
        raise ValueError(f"Expected a gs://bucket/object URI, got {value}")
    client = storage.Client(project=os.getenv("GCP_PROJECT_ID") or os.getenv("GOOGLE_CLOUD_PROJECT") or None)
    destination.parent.mkdir(parents=True, exist_ok=True)
    client.bucket(bucket_name).blob(blob_name).download_to_filename(str(destination))
    return destination


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, 1):
            if not raw.strip():
                continue
            try:
                item = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ValueError(f"{path}:{line_number}: invalid JSON: {exc.msg}") from exc
            if not isinstance(item, dict) or not isinstance(item.get("messages"), list):
                raise ValueError(f"{path}:{line_number}: expected a messages array")
            rows.append(item)
    return rows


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

    model = AutoModelForMultimodalLM.from_pretrained(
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


def _to_text_content(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Convert our text-only JSONL chat messages to Qwen's processor content-block format."""
    normalized: list[dict[str, Any]] = []
    for message in messages:
        content = message.get("content", "")
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        elif isinstance(content, list):
            # Current FiberDraft pairs are text-only. Refuse unsupported media blocks here
            # instead of accidentally building a multimodal target with missing payloads.
            if any(not isinstance(block, dict) or block.get("type") != "text" for block in content):
                raise ValueError("The initial SFT trainer accepts text-only message content.")
        else:
            raise ValueError("Chat message content must be text or a list of text blocks.")
        normalized.append({"role": message["role"], "content": content})
    return normalized


def collate_encoded_rows(features: list[dict[str, list[int]]], pad_token_id: int):
    """Right-pad causal-LM examples while ignoring prompt and padding tokens in loss."""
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

    return {"input_ids": input_ids, "attention_mask": attention_mask, "labels": labels}


def encode_rows(
    records: list[dict[str, Any]],
    tokenizer: Any,
    max_seq_length: int,
    split_name: str,
) -> tuple[JsonlTorchDataset, dict[str, int]]:
    encoded: list[EncodedExample] = []
    skipped: dict[str, int] = {"over_length": 0, "empty_target": 0, "bad_template": 0}

    for row_index, record in enumerate(records):
        messages = record["messages"]
        if len(messages) < 2 or messages[-1].get("role") != "assistant":
            skipped["bad_template"] += 1
            continue

        try:
            normalized_messages = _to_text_content(messages)
            prompt_ids = processor.apply_chat_template(
                normalized_messages[:-1],
                tokenize=True,
                add_generation_prompt=True,
            )
            full_ids = processor.apply_chat_template(
                normalized_messages,
                tokenize=True,
                add_generation_prompt=False,
            )
            if hasattr(prompt_ids, "tolist"):
                prompt_ids = prompt_ids.tolist()
            if hasattr(full_ids, "tolist"):
                full_ids = full_ids.tolist()
            prompt_ids = [int(token) for token in prompt_ids]
            full_ids = [int(token) for token in full_ids]
        except Exception as exc:
            raise RuntimeError(f"{split_name} row {row_index}: chat-template encoding failed: {exc}") from exc

        if not full_ids or len(full_ids) <= len(prompt_ids):
            skipped["empty_target"] += 1
            continue
        if full_ids[: len(prompt_ids)] != prompt_ids:
            raise ValueError(
                f"{split_name} row {row_index}: prompt is not a prefix of full chat-template tokens; "
                "do not train with misaligned response masking."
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
            )
        )

    return JsonlTorchDataset(encoded), skipped


def upload_directory(local_dir: Path, gcs_uri: str) -> None:
    if not gcs_uri.startswith("gs://"):
        raise ValueError(f"AIP_MODEL_DIR must be a gs:// URI, got {gcs_uri}")
    bucket_name, _, prefix = gcs_uri[5:].partition("/")
    if not bucket_name:
        raise ValueError(f"Invalid GCS model output URI: {gcs_uri}")
    prefix = prefix.strip("/")
    client = storage.Client(project=os.getenv("GCP_PROJECT_ID") or os.getenv("GOOGLE_CLOUD_PROJECT") or None)
    bucket = client.bucket(bucket_name)

    for path in local_dir.rglob("*"):
        if not path.is_file():
            continue
        relative = path.relative_to(local_dir).as_posix()
        blob_name = f"{prefix}/{relative}" if prefix else relative
        bucket.blob(blob_name).upload_from_filename(str(path))


def main() -> int:
    args = parse_args()
    if args.max_seq_length < 512:
        raise ValueError("--max-seq-length must be at least 512.")
    if args.batch_size < 1 or args.gradient_accumulation_steps < 1:
        raise ValueError("Batch size and gradient accumulation must both be positive.")

    local_data_dir = Path("/tmp/fibredraft-data")
    train_path = download_uri(args.train_uri, local_data_dir / "train.jsonl")
    validation_path = download_uri(args.validation_uri, local_data_dir / "validation.jsonl")
    test_path = download_uri(args.test_uri, local_data_dir / "test.jsonl") if args.test_uri.strip() else None

    train_records = read_jsonl(train_path)
    validation_records = read_jsonl(validation_path)
    test_records = read_jsonl(test_path) if test_path else []

    processor, tokenizer, model, dtype = get_processor_and_model(args)
    train_dataset, train_skips = encode_rows(train_records, tokenizer, args.max_seq_length, "train")
    validation_dataset, validation_skips = encode_rows(
        validation_records, tokenizer, args.max_seq_length, "validation"
    )
    test_dataset, test_skips = encode_rows(test_records, tokenizer, args.max_seq_length, "test") if test_records else (None, {})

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

    model_output_uri = os.getenv("AIP_MODEL_DIR", "").strip()
    if model_output_uri:
        upload_directory(final_model_dir, model_output_uri)
        print(f"Uploaded adapter and manifest to {model_output_uri}")
    else:
        print(f"Saved adapter locally at {final_model_dir}")

    print(json.dumps({"validation_metrics": validation_metrics, "test_metrics": test_metrics}, indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
