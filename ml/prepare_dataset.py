#!/usr/bin/env python3
"""Validate FiberDraft training pairs and create leakage-safe project splits.

Input is JSONL using ml/schemas/training_pair.schema.json. Only targets explicitly
marked `approved` by an engineer or `reference_locked` as the immutable manual
reference are eligible. Candidate model outputs are never silently promoted.

This first version uses stdlib only. It expects complete EngineeringPackage JSON
payloads in each pair so that a dataset can be prepared before cloud ingestion is
wired into the FiberDraft app.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Iterable

ELIGIBLE_TARGET_STATUSES = {"approved", "reference_locked"}
ALLOWED_TASKS = {
    "hld_to_lld",
    "instructional_edit",
    "qa_correction",
    "reference_style_learning",
    "model_inference_review",
}
SHA256_RE = re.compile(r"^[a-fA-F0-9]{64}$")


class DatasetError(ValueError):
    """Raised when the dataset cannot safely be prepared."""


def _required_text(value: Any, field: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise DatasetError(f"{field} must be a non-empty string")
    return value.strip()


def _clean_package(package: dict[str, Any]) -> dict[str, Any]:
    """Copy package JSON while excluding unconfirmed third-party place suggestions."""
    cleaned = json.loads(json.dumps(package))
    landmarks = cleaned.get("landmarks")
    if isinstance(landmarks, list):
        cleaned["landmarks"] = [
            item for item in landmarks
            if not (isinstance(item, dict) and item.get("source") == "suggested")
        ]
    return cleaned


def _contains_geometry_fields(value: Any) -> bool:
    """True when a model target contains fields owned by deterministic geometry code."""
    forbidden = {
        "lat", "lon", "latitude", "longitude", "polyline", "coordinates",
        "utm_easting", "utm_northing", "easting", "northing", "geometry",
    }
    if isinstance(value, dict):
        return any(
            str(key).lower() in forbidden or _contains_geometry_fields(item)
            for key, item in value.items()
        )
    if isinstance(value, list):
        return any(_contains_geometry_fields(item) for item in value)
    return False


def validate_pair(record: dict[str, Any]) -> tuple[dict[str, Any] | None, str | None]:
    """Return a normalized eligible pair or an exclusion reason."""
    if not isinstance(record, dict):
        raise DatasetError("each JSONL row must be a JSON object")

    if record.get("schema_version") != "1.0":
        raise DatasetError("schema_version must be '1.0'")

    pair_id = _required_text(record.get("pair_id"), "pair_id")
    project_id = _required_text(record.get("project_id"), "project_id")
    task_type = _required_text(record.get("task_type"), "task_type")
    if task_type not in ALLOWED_TASKS:
        raise DatasetError(f"unsupported task_type: {task_type}")

    root = record.get("root_reference")
    if not isinstance(root, dict):
        raise DatasetError("root_reference must be an object")
    _required_text(root.get("revision_id"), "root_reference.revision_id")
    _required_text(root.get("source_file_name"), "root_reference.source_file_name")
    source_uri = _required_text(root.get("source_file_uri"), "root_reference.source_file_uri")
    if not source_uri.startswith("gs://"):
        raise DatasetError("root_reference.source_file_uri must be a gs:// URI")
    if root.get("locked") is not True:
        raise DatasetError("root_reference must be locked; the manual source must remain immutable")
    if not isinstance(root.get("sha256"), str) or not SHA256_RE.fullmatch(root["sha256"]):
        raise DatasetError("root_reference.sha256 must be a 64-character SHA-256 hex digest")

    source = record.get("input")
    target = record.get("target")
    if not isinstance(source, dict) or not isinstance(target, dict):
        raise DatasetError("input and target must be revision objects")

    input_id = _required_text(source.get("revision_id"), "input.revision_id")
    target_id = _required_text(target.get("revision_id"), "target.revision_id")
    if input_id == target_id:
        raise DatasetError("input and target revision_id must be different")
    _required_text(source.get("revision_kind"), "input.revision_kind")
    _required_text(target.get("revision_kind"), "target.revision_kind")

    input_package = source.get("engineering_package")
    target_package = target.get("engineering_package")
    if not isinstance(input_package, dict) or not isinstance(target_package, dict):
        raise DatasetError("input and target must contain full engineering_package objects")

    approval_status = _required_text(target.get("approval_status"), "target.approval_status")
    if approval_status not in ELIGIBLE_TARGET_STATUSES:
        return None, f"target_status:{approval_status}"

    if approval_status == "reference_locked":
        if target.get("revision_kind") != "manual_reference":
            raise DatasetError("reference_locked targets must have revision_kind=manual_reference")
        if target.get("sha256") != root.get("sha256"):
            raise DatasetError("the locked manual reference target SHA must match root_reference.sha256")
    else:
        _required_text(target.get("approved_by"), "target.approved_by")
        _required_text(target.get("approved_at"), "target.approved_at")
        evidence = record.get("approval_evidence")
        if not isinstance(evidence, dict) or evidence.get("decision") != "approved":
            raise DatasetError("approved targets require approval_evidence.decision='approved'")
        if evidence.get("reviewed_by") != target.get("approved_by"):
            raise DatasetError("approval_evidence reviewer must match target.approved_by")
        if evidence.get("reviewed_at") != target.get("approved_at"):
            raise DatasetError("approval_evidence timestamp must match target.approved_at")

    supervised_output = record.get("supervised_output")
    if not isinstance(supervised_output, dict) or not supervised_output:
        raise DatasetError("supervised_output must be a non-empty model-facing decision object")
    if task_type in {"hld_to_lld", "model_inference_review"}:
        if not isinstance(supervised_output.get("nodeDesigns"), list):
            raise DatasetError("generation supervised_output must contain nodeDesigns")
        if not isinstance(supervised_output.get("routeUpdates"), list):
            raise DatasetError("generation supervised_output must contain routeUpdates")
    if task_type == "qa_audit" and not isinstance(supervised_output.get("issues"), list):
        raise DatasetError("qa_audit supervised_output must contain issues")
    if task_type in {"instructional_edit", "qa_correction"} and not any(
        key in supervised_output
        for key in ("metaPatch", "nodePatches", "routePatches", "addCrossings", "addLandmarks", "fixDuplicateIds", "recalculateChainage")
    ):
        raise DatasetError("refinement supervised_output must contain a supported engineering patch")
    if _contains_geometry_fields(supervised_output):
        raise DatasetError("supervised_output must not generate GPS coordinates, UTM coordinates, or route geometry")

    instruction = _required_text(record.get("instruction"), "instruction")
    created_at = _required_text(record.get("created_at"), "created_at")
    application = record.get("application")
    if not isinstance(application, dict) or application.get("name") != "FiberDraft":
        raise DatasetError("application.name must be 'FiberDraft'")

    model_contracts = {
        "hld_to_lld": "Return the FiberDraft generation response only: project metadata, route metadata, node classifications and sheet grouping, joint assignments, crossings, landmark labels, and QA findings. Preserve every supplied ID. Never output coordinates, chainage, UTM values, route polylines, or geometry.",
        "model_inference_review": "Return a FiberDraft engineering decision response or supported refinement patch. Preserve IDs and leave all GPS/UTM coordinates, chainage, route polylines, and geometry to deterministic code.",
        "instructional_edit": "Return only a supported FiberDraft refinement patch: changeSummary, metaPatch, nodePatches, routePatches, addCrossings, addLandmarks, fixDuplicateIds, or recalculateChainage. Do not output a full package or geometry.",
        "qa_correction": "Return only a supported QA correction patch. Keep geometry and coordinate calculations deterministic; do not output GPS/UTM coordinates, chainage values, or route polylines.",
        "qa_audit": "Return only auditSummary and issues with concrete findings from the supplied package. Do not create or change geometry.",
    }
    prompt_payload = {
        "task_type": task_type,
        "model_contract": model_contracts.get(task_type, "Return only the approved FiberDraft model-facing response schema. Never output geometry or coordinates."),
        "instruction": instruction,
        "project_id": project_id,
        "root_reference_id": root["revision_id"],
        "input_revision_id": input_id,
        "engineering_package": _clean_package(input_package),
    }
    # Train the model on its actual response contract, not a full package with
    # coordinates. Geometry stays in the input snapshot for context and is still
    # produced/validated by FiberDraft's deterministic engineering code.
    target_payload = supervised_output

    normalized = {
        "messages": [
            {"role": "user", "content": json.dumps(prompt_payload, ensure_ascii=False, sort_keys=True)},
            {"role": "assistant", "content": json.dumps(target_payload, ensure_ascii=False, sort_keys=True)},
        ],
        "metadata": {
            "pair_id": pair_id,
            "project_id": project_id,
            "task_type": task_type,
            "root_reference_id": root["revision_id"],
            "input_revision_id": input_id,
            "target_revision_id": target_id,
            "target_revision_kind": target["revision_kind"],
            "target_approval_status": approval_status,
            "created_at": created_at,
            "model_context": record.get("model_context", {}),
        },
    }
    return normalized, None


def read_jsonl(path: Path) -> Iterable[tuple[int, dict[str, Any]]]:
    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, start=1):
            if not raw.strip():
                continue
            try:
                value = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise DatasetError(f"line {line_number}: invalid JSON: {exc.msg}") from exc
            yield line_number, value


def assign_project_splits(project_ids: list[str]) -> dict[str, str]:
    """Deterministically allocate whole projects to train/validation/test."""
    unique = sorted(set(project_ids))
    if len(unique) < 3:
        raise DatasetError(
            f"need at least 3 distinct project_id values for leakage-safe splits; found {len(unique)}"
        )

    ranked = sorted(
        unique,
        key=lambda value: hashlib.sha256(("fibredraft-project-split-v1:" + value).encode("utf-8")).hexdigest(),
    )
    test_count = max(1, round(len(ranked) * 0.15))
    validation_count = max(1, round(len(ranked) * 0.15))
    while test_count + validation_count >= len(ranked):
        if test_count > 1:
            test_count -= 1
        elif validation_count > 1:
            validation_count -= 1
        else:
            break

    test_projects = set(ranked[:test_count])
    validation_projects = set(ranked[test_count:test_count + validation_count])
    splits: dict[str, str] = {}
    for project_id in ranked:
        if project_id in test_projects:
            splits[project_id] = "test"
        elif project_id in validation_projects:
            splits[project_id] = "validation"
        else:
            splits[project_id] = "train"
    return splits


def prepare_dataset(input_path: Path, output_dir: Path) -> dict[str, Any]:
    eligible: list[tuple[str, dict[str, Any]]] = []
    excluded: Counter[str] = Counter()
    seen_pair_ids: set[str] = set()

    for line_number, record in read_jsonl(input_path):
        normalized, reason = validate_pair(record)
        if reason:
            excluded[reason] += 1
            continue
        assert normalized is not None
        pair_id = normalized["metadata"]["pair_id"]
        if pair_id in seen_pair_ids:
            raise DatasetError(f"line {line_number}: duplicate pair_id {pair_id}")
        seen_pair_ids.add(pair_id)
        eligible.append((normalized["metadata"]["project_id"], normalized))

    if not eligible:
        raise DatasetError("no eligible examples: targets must be approved or locked manual references")

    project_splits = assign_project_splits([project_id for project_id, _ in eligible])
    output_dir.mkdir(parents=True, exist_ok=True)
    split_counts: Counter[str] = Counter()
    split_projects: dict[str, list[str]] = {"train": [], "validation": [], "test": []}

    for split_name in ("train", "validation", "test"):
        rows = [row for project_id, row in eligible if project_splits[project_id] == split_name]
        rows.sort(key=lambda row: row["metadata"]["pair_id"])
        output_file = output_dir / f"{split_name}.jsonl"
        with output_file.open("w", encoding="utf-8", newline="\n") as handle:
            for row in rows:
                handle.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
        split_counts[split_name] = len(rows)
        split_projects[split_name] = sorted({r["metadata"]["project_id"] for r in rows})

    all_text = "\n".join(json.dumps(row, ensure_ascii=False, sort_keys=True) for _, row in eligible)
    manifest = {
        "dataset_version": "1.0",
        "input_file": str(input_path),
        "eligible_examples": len(eligible),
        "excluded_examples": dict(excluded),
        "split_counts": dict(split_counts),
        "project_split": project_splits,
        "split_projects": split_projects,
        "project_leakage_prevented": True,
        "eligible_data_sha256": hashlib.sha256(all_text.encode("utf-8")).hexdigest(),
        "policy": {
            "approved_targets_only": True,
            "locked_manual_reference_allowed": True,
            "unreviewed_model_outputs_excluded": True,
            "split_unit": "project_id",
            "suggested_place_landmarks_excluded": True,
        },
    }
    (output_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path, help="JSONL file containing FiberDraft training pairs")
    parser.add_argument("--output-dir", required=True, type=Path, help="Directory for train/validation/test JSONL and manifest")
    args = parser.parse_args(argv)

    try:
        manifest = prepare_dataset(args.input, args.output_dir)
    except (OSError, DatasetError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    print(json.dumps(manifest, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
