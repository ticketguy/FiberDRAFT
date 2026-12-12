"""Validation helpers for FiberDraft's local Source-to-Training exports.

This module intentionally uses only the Python standard library so the export
contract can be tested without installing PyTorch or Transformers.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterable


GENERATION_TASKS = {"hld_to_lld", "model_inference_review"}
FULL_ENGINEERING_TASKS = {
    "full_project_package",
    "project_profile",
    "asset_schedule",
    "route_geometry",
    "cad_sheet_layout",
    "cable_drum_plan",
    "network_topology_analysis",
    "boq_generation",
    "engineering_qa",
}
GEOMETRY_SUPERVISION_TASKS = {
    "full_project_package",
    "asset_schedule",
    "route_geometry",
    "cad_sheet_layout",
    "engineering_qa",
}
FORBIDDEN_TARGET_FIELDS = {
    "lat", "lon", "latitude", "longitude", "polyline", "coordinates",
    "utm_easting", "utm_northing", "easting", "northing", "geometry",
}


def _contains_forbidden_geometry(value: Any) -> bool:
    if isinstance(value, dict):
        return any(
            str(key).lower() in FORBIDDEN_TARGET_FIELDS or _contains_forbidden_geometry(item)
            for key, item in value.items()
        )
    if isinstance(value, list):
        return any(_contains_forbidden_geometry(item) for item in value)
    return False


def _validate_full_engineering_target(task_type: str, target: dict[str, Any], line_number: int) -> None:
    """Validate the structured output contract for a complete FiberDraft task."""
    def require_object(parent: dict[str, Any], key: str) -> dict[str, Any]:
        value = parent.get(key)
        if not isinstance(value, dict):
            raise ValueError(f"line {line_number}: {task_type} target requires an object named {key}")
        return value

    def require_list(parent: dict[str, Any], key: str) -> list[Any]:
        value = parent.get(key)
        if not isinstance(value, list):
            raise ValueError(f"line {line_number}: {task_type} target requires a {key} list")
        return value

    if task_type == "full_project_package":
        package = require_object(target, "engineeringPackage")
        require_object(package, "meta")
        for field in ("routes", "sites", "nodes", "crossings", "landmarks"):
            require_list(package, field)
    elif task_type == "project_profile":
        require_object(target, "meta")
    elif task_type == "asset_schedule":
        for field in ("routes", "sites", "nodes", "crossings", "landmarks", "tracedRoads"):
            require_list(target, field)
    elif task_type == "route_geometry":
        require_list(target, "polyline")
        require_list(target, "routeGeometries")
    elif task_type == "cad_sheet_layout":
        require_list(target, "sheetDescriptors")
        scene_graph = require_object(target, "sheetSceneGraphDocument")
        require_list(scene_graph, "sheets")
    elif task_type == "cable_drum_plan":
        plan = require_object(target, "cableDrumPlan")
        require_list(plan, "drums")
        require_list(plan, "nodeAllocations")
        if not isinstance(plan.get("totalCableMeters"), (int, float)):
            raise ValueError(f"line {line_number}: cableDrumPlan.totalCableMeters must be numeric")
    elif task_type == "network_topology_analysis":
        report = require_object(target, "networkTopologyReport")
        for field in ("junctions", "spliceSchedule", "linkBudgets"):
            require_list(report, field)
    elif task_type == "boq_generation":
        report = require_object(target, "boqReport")
        require_list(report, "items")
    elif task_type == "engineering_qa":
        report = require_object(target, "validationReport")
        require_list(report, "checks")
        require_list(target, "qaIssues")


def read_messages_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read a FiberDraft messages JSONL and validate its approved target contract."""
    rows: list[dict[str, Any]] = []
    seen_pair_ids: set[str] = set()

    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, 1):
            if not raw.strip():
                continue
            try:
                row = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ValueError(f"{path}:{line_number}: invalid JSON: {exc.msg}") from exc

            if not isinstance(row, dict):
                raise ValueError(f"{path}:{line_number}: each JSONL line must be an object")

            messages = row.get("messages")
            if not isinstance(messages, list) or len(messages) < 2:
                raise ValueError(f"{path}:{line_number}: expected at least a user and assistant message")
            if not all(isinstance(message, dict) for message in messages):
                raise ValueError(f"{path}:{line_number}: every message must be an object")
            if messages[0].get("role") != "user" or messages[-1].get("role") != "assistant":
                raise ValueError(f"{path}:{line_number}: expected user input followed by assistant target")
            if not isinstance(messages[0].get("content"), str):
                raise ValueError(f"{path}:{line_number}: user prompt must be text")
            if not isinstance(messages[-1].get("content"), str):
                raise ValueError(f"{path}:{line_number}: assistant target must be text")

            metadata = row.get("metadata")
            if not isinstance(metadata, dict):
                raise ValueError(f"{path}:{line_number}: metadata object is required")
            pair_id = metadata.get("pair_id")
            project_id = metadata.get("project_id")
            task_type = metadata.get("task_type")
            if not isinstance(pair_id, str) or not pair_id.strip():
                raise ValueError(f"{path}:{line_number}: metadata.pair_id is required")
            if not isinstance(project_id, str) or not project_id.strip():
                raise ValueError(f"{path}:{line_number}: metadata.project_id is required")
            if not isinstance(task_type, str) or not task_type.strip():
                raise ValueError(f"{path}:{line_number}: metadata.task_type is required")
            if pair_id in seen_pair_ids:
                raise ValueError(f"{path}:{line_number}: duplicate pair_id {pair_id}")
            seen_pair_ids.add(pair_id)

            if metadata.get("approval_status") != "approved":
                raise ValueError(f"{path}:{line_number}: only engineer-approved targets may be trained")
            if metadata.get("source_evidence_complete") is not True:
                raise ValueError(f"{path}:{line_number}: source_evidence_complete must be true")

            try:
                prompt_payload = json.loads(messages[0]["content"])
                target_payload = json.loads(messages[-1]["content"])
            except json.JSONDecodeError as exc:
                raise ValueError(f"{path}:{line_number}: prompt and target content must be JSON objects") from exc
            if not isinstance(prompt_payload, dict) or not isinstance(target_payload, dict):
                raise ValueError(f"{path}:{line_number}: prompt and target content must be JSON objects")
            prompt_task_type = prompt_payload.get("task_type")
            if task_type in FULL_ENGINEERING_TASKS and prompt_task_type != task_type:
                raise ValueError(
                    f"{path}:{line_number}: prompt task_type must match metadata.task_type"
                )

            if _contains_forbidden_geometry(target_payload) and task_type not in GEOMETRY_SUPERVISION_TASKS:
                raise ValueError(f"{path}:{line_number}: model target contains geometry/coordinate fields")

            if task_type in GENERATION_TASKS:
                for field in ("nodeDesigns", "intermediateSites", "routeUpdates"):
                    if not isinstance(target_payload.get(field), list):
                        raise ValueError(
                            f"{path}:{line_number}: {task_type} target requires a {field} list"
                        )
            elif task_type in FULL_ENGINEERING_TASKS:
                _validate_full_engineering_target(task_type, target_payload, line_number)

            rows.append(row)

    return rows


def validate_project_split_isolation(
    splits: dict[str, Iterable[dict[str, Any]]],
) -> dict[str, int]:
    """Reject duplicate examples and projects crossing train/validation/test."""
    project_splits: dict[str, str] = {}
    pair_splits: dict[str, str] = {}
    counts: dict[str, int] = {}

    for split_name, rows in splits.items():
        counts[split_name] = 0
        for row in rows:
            metadata = row.get("metadata") if isinstance(row, dict) else None
            if not isinstance(metadata, dict):
                raise ValueError(f"{split_name}: row is missing metadata")
            pair_id = metadata.get("pair_id")
            project_id = metadata.get("project_id")
            if not isinstance(pair_id, str) or not pair_id.strip():
                raise ValueError(f"{split_name}: row is missing metadata.pair_id")
            if not isinstance(project_id, str) or not project_id.strip():
                raise ValueError(f"{split_name}: row is missing metadata.project_id")

            previous_split = project_splits.get(project_id)
            if previous_split is not None and previous_split != split_name:
                raise ValueError(
                    f"Project leakage: {project_id} appears in both "
                    f"{previous_split} and {split_name}."
                )
            previous_pair_split = pair_splits.get(pair_id)
            if previous_pair_split is not None:
                raise ValueError(
                    f"Duplicate pair_id {pair_id} appears in {previous_pair_split} and {split_name}."
                )

            project_splits[project_id] = split_name
            pair_splits[pair_id] = split_name
            counts[split_name] += 1

    return counts
