#!/usr/bin/env python3
"""Evaluate a local FiberDraft LoRA adapter on the held-out project-level test split.

Reports JSON validity, task-contract validity, geometry-output violations,
exact response matches, and top-level key precision/recall. This is a
local response-format gate, not a full OSP engineering acceptance benchmark.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from PIL import Image
import torch
from peft import PeftModel
from local_dataset import (
    FULL_ENGINEERING_TASKS,
    GENERATION_TASKS,
    _contains_forbidden_target_fields,
    _validate_full_engineering_target,
    read_messages_jsonl,
    validate_project_split_isolation,
)
from transformers import AutoModelForImageTextToText, AutoProcessor


DEFAULT_BASE_MODEL = "Qwen/Qwen3.5-0.8B-Base"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-model", default=DEFAULT_BASE_MODEL)
    parser.add_argument(
        "--adapter-dir", "--adapter-uri", dest="adapter_uri", required=True,
        help="Local PEFT adapter directory produced by train_sft.py.",
    )
    parser.add_argument(
        "--test-jsonl", "--test-uri", dest="test_uri", required=True,
        help="Local test.jsonl exported by FiberDraft's Source-to-Training Pipeline.",
    )
    parser.add_argument("--output-dir", default="./fibredraft-evaluation")
    parser.add_argument("--max-new-tokens", type=int, default=2048)
    parser.add_argument("--max-examples", type=int, default=0, help="0 evaluates the entire test set")
    parser.add_argument("--trust-remote-code", action="store_true")
    return parser.parse_args()


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read and validate the local held-out split exported by FiberDraft."""
    return read_messages_jsonl(path)


def _to_processor_content(messages: list[dict[str, Any]], dataset_root: Path) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for message in messages:
        content = message.get("content", "")
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        if not isinstance(content, list):
            raise ValueError("Message content must be text or multimodal blocks.")
        blocks = []
        for block in content:
            if not isinstance(block, dict):
                raise ValueError("Every multimodal content block must be an object.")
            if block.get("type") == "text" and isinstance(block.get("text"), str):
                blocks.append({"type": "text", "text": block["text"]})
            elif block.get("type") == "image" and isinstance(block.get("image"), str):
                relative = Path(block["image"])
                if relative.is_absolute() or ".." in relative.parts:
                    raise ValueError("Unsafe image reference in test split.")
                image_path = (dataset_root / relative).resolve()
                try:
                    image_path.relative_to(dataset_root.resolve())
                except ValueError as exc:
                    raise ValueError("Image reference escapes test dataset bundle.") from exc
                if not image_path.is_file():
                    raise FileNotFoundError("Missing test visual asset: " + str(image_path))
                with Image.open(image_path) as image:
                    blocks.append({"type": "image", "image": image.convert("RGB").copy()})
            else:
                raise ValueError("Unsupported multimodal content block.")
        result.append({"role": message["role"], "content": blocks})
    return result


def _extract_json(text: str) -> dict[str, Any] | None:
    value = text.strip()
    if value.startswith("```"):
        value = value.strip("`")
        value = value.removeprefix("json").strip()
    start, end = value.find("{"), value.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        parsed = json.loads(value[start : end + 1])
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _contract_valid(task_type: str, value: dict[str, Any]) -> bool:
    if _contains_forbidden_target_fields(value):
        return False
    if task_type in GENERATION_TASKS:
        return all(isinstance(value.get(field), list) for field in ("nodeDesigns", "intermediateSites", "routeUpdates"))
    if task_type in FULL_ENGINEERING_TASKS:
        try:
            _validate_full_engineering_target(task_type, value, 0)
            return True
        except ValueError:
            return False
    return False


def main() -> int:
    args = parse_args()
    test_path = Path(args.test_uri).expanduser().resolve()
    adapter_dir = Path(args.adapter_uri).expanduser().resolve()
    if not test_path.is_file():
        raise FileNotFoundError(f"Local test split not found: {test_path}")
    if not adapter_dir.is_dir():
        raise NotADirectoryError(f"Local adapter directory not found: {adapter_dir}")
    rows = _read_jsonl(test_path)
    if not rows:
        raise ValueError("The held-out test split is empty.")
    validate_project_split_isolation({"test": rows})
    if args.max_examples > 0:
        rows = rows[: args.max_examples]
    if not rows:
        raise ValueError("The held-out test split is empty.")

    processor = AutoProcessor.from_pretrained(
        args.base_model,
        trust_remote_code=args.trust_remote_code,
    )
    dtype = (
        torch.bfloat16 if torch.cuda.is_available() and torch.cuda.is_bf16_supported()
        else torch.float16 if torch.cuda.is_available()
        else torch.float32
    )
    model = AutoModelForImageTextToText.from_pretrained(
        args.base_model,
        dtype=dtype,
        device_map="auto" if torch.cuda.is_available() else None,
        trust_remote_code=args.trust_remote_code,
        low_cpu_mem_usage=True,
    )
    model = PeftModel.from_pretrained(model, str(adapter_dir))
    model.eval()

    results: list[dict[str, Any]] = []
    exact_matches = 0
    json_valid = 0
    contract_valid = 0
    deterministic_target_violations = 0
    per_task: dict[str, dict[str, int]] = {}
    predicted_keys = 0
    gold_keys = 0
    common_keys = 0

    for index, row in enumerate(rows):
        messages = row["messages"]
        if len(messages) < 2 or messages[-1].get("role") != "assistant":
            continue
        task_type = row.get("metadata", {}).get("task_type", "unknown")
        per_task.setdefault(task_type, {"examples": 0, "json_valid": 0, "contract_valid": 0, "exact_match": 0})
        per_task[task_type]["examples"] += 1
        prompt = _to_processor_content(messages[:-1], test_path.parent)
        encoded = processor.apply_chat_template(
            prompt,
            tokenize=True,
            add_generation_prompt=True,
            return_dict=True,
            return_tensors="pt",
        )
        encoded = encoded.to(model.device)
        input_length = encoded["input_ids"].shape[1]

        with torch.inference_mode():
            output_ids = model.generate(
                **encoded,
                max_new_tokens=args.max_new_tokens,
                do_sample=False,
                use_cache=True,
            )
        decoded = processor.batch_decode(
            output_ids[:, input_length:],
            skip_special_tokens=True,
        )[0]
        prediction = _extract_json(decoded)
        gold_content = messages[-1].get("content", "")
        gold = _extract_json(gold_content) if isinstance(gold_content, str) else None

        json_ok = prediction is not None
        contract_ok = bool(prediction is not None and _contract_valid(task_type, prediction))
        deterministic_target_bad = bool(prediction is not None and _contains_forbidden_target_fields(prediction))
        exact = bool(prediction is not None and gold is not None and prediction == gold)

        if json_ok:
            json_valid += 1
            predicted = set(prediction.keys())
            predicted_keys += len(predicted)
        else:
            predicted = set()
        if contract_ok:
            contract_valid += 1
            per_task[task_type]["contract_valid"] += 1
        if deterministic_target_bad:
            deterministic_target_violations += 1
        if json_ok:
            per_task[task_type]["json_valid"] += 1
        if exact:
            exact_matches += 1
            per_task[task_type]["exact_match"] += 1
        gold_set = set(gold.keys()) if gold else set()
        gold_keys += len(gold_set)
        common_keys += len(predicted.intersection(gold_set))

        results.append({
            "index": index,
            "pair_id": row.get("metadata", {}).get("pair_id"),
            "project_id": row.get("metadata", {}).get("project_id"),
            "task_type": task_type,
            "json_valid": json_ok,
            "contract_valid": contract_ok,
            "deterministic_target_violation": deterministic_target_bad,
            "exact_match": exact,
            "prediction": prediction,
            "raw_prediction": decoded if prediction is None else None,
        })

    count = len(results)
    report = {
        "base_model": args.base_model,
        "adapter_dir": str(adapter_dir),
        "test_jsonl": str(test_path),
        "test_examples": count,
        "json_valid_rate": json_valid / count if count else 0.0,
        "task_contract_rate": contract_valid / count if count else 0.0,
        "deterministic_target_violation_rate": deterministic_target_violations / count if count else 0.0,
        "per_task": {
            task: {
                **metrics,
                "json_valid_rate": metrics["json_valid"] / metrics["examples"] if metrics["examples"] else 0.0,
                "contract_valid_rate": metrics["contract_valid"] / metrics["examples"] if metrics["examples"] else 0.0,
                "exact_match_rate": metrics["exact_match"] / metrics["examples"] if metrics["examples"] else 0.0,
            }
            for task, metrics in sorted(per_task.items())
        },
        "exact_match_rate": exact_matches / count if count else 0.0,
        "top_level_key_precision": common_keys / predicted_keys if predicted_keys else 0.0,
        "top_level_key_recall": common_keys / gold_keys if gold_keys else 0.0,
        "deployment_status": "not_deployed",
        "note": "This is a model-planning response-contract benchmark. Deterministic geometry, quantities, optical budgets, BoQ, CAD and QA must be evaluated by FiberDraft's engineering tools; they are not model targets.",
    }

    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "evaluation-report.json").write_text(
        json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    with (output_dir / "predictions.jsonl").open("w", encoding="utf-8") as handle:
        for row in results:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")

    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if deterministic_target_violations == 0 and contract_valid == count else 2


if __name__ == "__main__":
    raise SystemExit(main())
