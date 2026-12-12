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

import torch
from peft import PeftModel
from local_dataset import read_messages_jsonl, validate_project_split_isolation
from transformers import AutoModelForMultimodalLM, AutoProcessor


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


def _to_text_content(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for message in messages:
        content = message.get("content", "")
        if isinstance(content, str):
            content = [{"type": "text", "text": content}]
        elif isinstance(content, list):
            if any(not isinstance(block, dict) or block.get("type") != "text" for block in content):
                raise ValueError("The first FiberDraft model benchmark accepts text-only inputs.")
        else:
            raise ValueError("Message content must be text.")
        result.append({"role": message["role"], "content": content})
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


def _contains_geometry(value: Any) -> bool:
    forbidden = {
        "lat", "lon", "latitude", "longitude", "polyline", "coordinates",
        "utm_easting", "utm_northing", "easting", "northing", "geometry",
    }
    if isinstance(value, dict):
        return any(str(key).lower() in forbidden or _contains_geometry(item) for key, item in value.items())
    if isinstance(value, list):
        return any(_contains_geometry(item) for item in value)
    return False


GEOMETRY_SUPERVISION_TASKS = {
    "full_project_package",
    "asset_schedule",
    "route_geometry",
    "cad_sheet_layout",
    "engineering_qa",
}


def _contract_valid(task_type: str, value: dict[str, Any]) -> bool:
    if _contains_geometry(value) and task_type not in GEOMETRY_SUPERVISION_TASKS:
        return False
    if task_type in {"hld_to_lld", "model_inference_review"}:
        return (
            isinstance(value.get("nodeDesigns"), list)
            and isinstance(value.get("intermediateSites"), list)
            and isinstance(value.get("routeUpdates"), list)
        )
    if task_type == "full_project_package":
        package = value.get("engineeringPackage")
        return (
            isinstance(package, dict)
            and isinstance(package.get("meta"), dict)
            and all(isinstance(package.get(field), list) for field in ("routes", "sites", "nodes", "crossings", "landmarks"))
        )
    if task_type == "project_profile":
        return isinstance(value.get("meta"), dict)
    if task_type == "asset_schedule":
        return all(isinstance(value.get(field), list) for field in ("routes", "sites", "nodes", "crossings", "landmarks", "tracedRoads"))
    if task_type == "route_geometry":
        return isinstance(value.get("polyline"), list) and isinstance(value.get("routeGeometries"), list)
    if task_type == "cad_sheet_layout":
        scene_graph = value.get("sheetSceneGraphDocument")
        return (
            isinstance(value.get("sheetDescriptors"), list)
            and isinstance(scene_graph, dict)
            and isinstance(scene_graph.get("sheets"), list)
        )
    if task_type == "cable_drum_plan":
        plan = value.get("cableDrumPlan")
        return (
            isinstance(plan, dict)
            and isinstance(plan.get("drums"), list)
            and isinstance(plan.get("nodeAllocations"), list)
            and isinstance(plan.get("totalCableMeters"), (int, float))
        )
    if task_type == "network_topology_analysis":
        report = value.get("networkTopologyReport")
        return (
            isinstance(report, dict)
            and all(isinstance(report.get(field), list) for field in ("junctions", "spliceSchedule", "linkBudgets"))
        )
    if task_type == "boq_generation":
        report = value.get("boqReport")
        return isinstance(report, dict) and isinstance(report.get("items"), list)
    if task_type == "engineering_qa":
        report = value.get("validationReport")
        return (
            isinstance(report, dict)
            and isinstance(report.get("checks"), list)
            and isinstance(value.get("qaIssues"), list)
        )
    if task_type == "qa_audit":
        return isinstance(value.get("issues"), list)
    if task_type in {"instructional_edit", "qa_correction"}:
        allowed = {
            "metaPatch", "nodePatches", "routePatches", "addCrossings",
            "addLandmarks", "fixDuplicateIds", "recalculateChainage",
        }
        return any(key in value for key in allowed)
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
    model = AutoModelForMultimodalLM.from_pretrained(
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
    geometry_violations = 0
    predicted_keys = 0
    gold_keys = 0
    common_keys = 0

    for index, row in enumerate(rows):
        messages = row["messages"]
        if len(messages) < 2 or messages[-1].get("role") != "assistant":
            continue
        task_type = row.get("metadata", {}).get("task_type", "unknown")
        prompt = _to_text_content(messages[:-1])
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
        geometry_bad = bool(
            prediction is not None
            and _contains_geometry(prediction)
            and task_type not in GEOMETRY_SUPERVISION_TASKS
        )
        exact = bool(prediction is not None and gold is not None and prediction == gold)

        if json_ok:
            json_valid += 1
            predicted = set(prediction.keys())
            predicted_keys += len(predicted)
        else:
            predicted = set()
        if contract_ok:
            contract_valid += 1
        if geometry_bad:
            geometry_violations += 1
        if exact:
            exact_matches += 1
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
            "geometry_violation": geometry_bad,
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
        "geometry_violation_rate": geometry_violations / count if count else 0.0,
        "exact_match_rate": exact_matches / count if count else 0.0,
        "top_level_key_precision": common_keys / predicted_keys if predicted_keys else 0.0,
        "top_level_key_recall": common_keys / gold_keys if gold_keys else 0.0,
        "deployment_status": "not_deployed",
        "note": "This is a response-format benchmark. It does not replace OSP engineering validation of coordinates, topology, quantities, or CAD drawings.",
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
    return 0 if geometry_violations == 0 and contract_valid == count else 2


if __name__ == "__main__":
    raise SystemExit(main())
