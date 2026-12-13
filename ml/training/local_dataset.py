"""Validation helpers for FiberDraft's local v2 planning dataset.

The trainer consumes only approved chat-message pairs. Deterministic geometry,
cable/drum, optical, BoQ, CAD compilation and engineering QA are runtime tools,
not assistant-generated numeric targets.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Iterable

GENERATION_TASKS = {"hld_to_lld", "model_inference_review"}
FULL_ENGINEERING_TASKS = {
    "project_profile",
    "route_topology_plan",
    "asset_design_plan",
    "sheet_composition_plan",
}
ALLOWED_MODEL_INPUT_ROLES = {
    "design_input",
    "change_request",
    "survey_evidence",
    "reference_standard",
}
FORBIDDEN_TARGET_FIELDS = {
    "lat", "lon", "latitude", "longitude", "polyline", "coordinates",
    "utm_easting", "utm_northing", "easting", "northing", "geometry",
    "intervalmeters", "cumulativemeters", "lengthmeters", "borelengthmeters",
    "chainage", "cablemeters", "totalcablemeters", "drumnumber",
    "loss1310db", "loss1550db", "fiberloss1310db", "fiberloss1550db",
    "splicelossdb", "connectorlossdb", "safetymargindb", "quantity",
    "unitrate", "totalcost", "drumsrequired",
}


def _contains_forbidden_target_fields(value: Any) -> bool:
    if isinstance(value, dict):
        return any(
            str(key).lower() in FORBIDDEN_TARGET_FIELDS
            or _contains_forbidden_target_fields(item)
            for key, item in value.items()
        )
    if isinstance(value, list):
        return any(_contains_forbidden_target_fields(item) for item in value)
    return False


def _require_object(parent: dict[str, Any], key: str, task_type: str, line_number: int) -> dict[str, Any]:
    value = parent.get(key)
    if not isinstance(value, dict):
        raise ValueError(f"line {line_number}: {task_type} target requires object '{key}'")
    return value


def _require_list(parent: dict[str, Any], key: str, task_type: str, line_number: int) -> list[Any]:
    value = parent.get(key)
    if not isinstance(value, list):
        raise ValueError(f"line {line_number}: {task_type} target requires list '{key}'")
    return value


def _validate_full_engineering_target(task_type: str, target: dict[str, Any], line_number: int) -> None:
    if task_type == "project_profile":
        profile = _require_object(target, "profile", task_type, line_number)
        if len(profile) < 3:
            raise ValueError(f"line {line_number}: project_profile target cannot be an empty placeholder")
    elif task_type == "route_topology_plan":
        routes = _require_list(target, "routes", task_type, line_number)
        if not routes:
            raise ValueError(f"line {line_number}: route_topology_plan requires at least one route")
        for index, route in enumerate(routes, 1):
            if not isinstance(route, dict):
                raise ValueError(f"line {line_number}: route {index} must be an object")
            for field in ("routeId", "aEndSiteId", "bEndSiteId"):
                if not isinstance(route.get(field), str) or not route[field].strip():
                    raise ValueError(f"line {line_number}: route {index} requires {field}")
    elif task_type == "asset_design_plan":
        sites = _require_list(target, "sites", task_type, line_number)
        nodes = _require_list(target, "nodes", task_type, line_number)
        _require_list(target, "crossings", task_type, line_number)
        _require_list(target, "landmarks", task_type, line_number)
        if not sites and not nodes:
            raise ValueError(f"line {line_number}: asset_design_plan cannot contain only empty placeholder arrays")
    elif task_type == "sheet_composition_plan":
        sheets = _require_list(target, "sheetDescriptors", task_type, line_number)
        if len(sheets) < 2:
            raise ValueError(f"line {line_number}: sheet_composition_plan requires at least two sheet descriptors")
        seen: set[int] = set()
        for index, sheet in enumerate(sheets, 1):
            if not isinstance(sheet, dict):
                raise ValueError(f"line {line_number}: sheet descriptor {index} must be an object")
            number = sheet.get("sheetNumber")
            if not isinstance(number, int) or number < 1 or number in seen:
                raise ValueError(f"line {line_number}: sheet numbers must be unique positive integers")
            seen.add(number)


def message_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            str(block.get("text", ""))
            for block in content
            if isinstance(block, dict) and block.get("type") == "text"
        )
    raise ValueError("Chat message content must be text or multimodal content blocks")


def validate_image_blocks(
    content: Any,
    dataset_root: Path,
    line_number: int,
    allowed_source_ids: set[str],
) -> list[str]:
    if isinstance(content, str):
        return []
    if not isinstance(content, list):
        raise ValueError(f"line {line_number}: user content must be text or a list of image/text blocks")
    image_paths: list[str] = []
    seen_text = False
    for index, block in enumerate(content):
        if not isinstance(block, dict):
            raise ValueError(f"line {line_number}: content block {index} must be an object")
        kind = block.get("type")
        if kind == "text":
            if not isinstance(block.get("text"), str):
                raise ValueError(f"line {line_number}: text block {index} requires string text")
            seen_text = True
        elif kind == "image":
            source_artifact_id = block.get("source_artifact_id")
            if not isinstance(source_artifact_id, str) or source_artifact_id not in allowed_source_ids:
                raise ValueError(f"line {line_number}: image block {index} does not reference an allowed source artifact ID")
            image_ref = block.get("image")
            if not isinstance(image_ref, str) or not image_ref.strip():
                raise ValueError(f"line {line_number}: image block {index} requires a relative media path")
            relative = Path(image_ref)
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError(f"line {line_number}: image block {index} contains an unsafe media path")
            resolved = (dataset_root / relative).resolve()
            try:
                resolved.relative_to(dataset_root.resolve())
            except ValueError as exc:
                raise ValueError(f"line {line_number}: image media path escapes the dataset bundle") from exc
            if not resolved.is_file():
                raise ValueError(f"line {line_number}: referenced image is missing from the bundle: {image_ref}")
            if resolved.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
                raise ValueError(f"line {line_number}: unsupported image file type: {image_ref}")
            image_paths.append(image_ref)
        else:
            raise ValueError(f"line {line_number}: unsupported multimodal content block type '{kind}'")
    if not seen_text:
        raise ValueError(f"line {line_number}: a multimodal user message must include a text instruction block")
    if not image_paths:
        raise ValueError(f"line {line_number}: a content-block message must include at least one image block")
    return image_paths


def _validate_artifact_separation(
    metadata: dict[str, Any],
    prompt_text: str,
    task_type: str,
    line_number: int,
) -> None:
    roles = metadata.get("source_artifact_roles")
    if not isinstance(roles, list) or not roles:
        raise ValueError(f"line {line_number}: source_artifact_roles is required")
    invalid_roles = [role for role in roles if role not in ALLOWED_MODEL_INPUT_ROLES]
    if invalid_roles:
        raise ValueError(f"line {line_number}: output or unassigned artifacts are not allowed as model inputs")

    source_ids = metadata.get("source_artifact_ids")
    target_ids = metadata.get("target_artifact_ids")
    if task_type in FULL_ENGINEERING_TASKS:
        if not isinstance(source_ids, list) or not source_ids:
            raise ValueError(f"line {line_number}: source_artifact_ids is required")
        if not isinstance(target_ids, list) or not target_ids:
            raise ValueError(f"line {line_number}: target_artifact_ids is required")
        if set(map(str, source_ids)).intersection(map(str, target_ids)):
            raise ValueError(f"line {line_number}: source/target artifact leakage detected")
        if metadata.get("target_input_leakage_check") != "passed":
            raise ValueError(f"line {line_number}: target_input_leakage_check must pass")
        if metadata.get("target_artifact_roles") != ["design_output"] and not (
            isinstance(metadata.get("target_artifact_roles"), list)
            and metadata.get("target_artifact_roles")
            and all(role == "design_output" for role in metadata["target_artifact_roles"])
        ):
            raise ValueError(f"line {line_number}: only design_output artifacts may be SFT targets")

        target_manifest = metadata.get("target_artifact_manifest")
        if not isinstance(target_manifest, list) or not target_manifest:
            raise ValueError(f"line {line_number}: target_artifact_manifest is required")
        for artifact in target_manifest:
            if not isinstance(artifact, dict):
                raise ValueError(f"line {line_number}: invalid target artifact manifest entry")
            for ref in (artifact.get("artifact_id"), artifact.get("sha256"), artifact.get("filename")):
                if isinstance(ref, str) and ref and ref in prompt_text:
                    raise ValueError(f"line {line_number}: design-output artifact reference leaked into model prompt")


def read_messages_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read and validate approved FiberDraft planning or route-topology JSONL."""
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
                raise ValueError(f"{path}:{line_number}: expected at least user and assistant messages")
            if not all(isinstance(message, dict) for message in messages):
                raise ValueError(f"{path}:{line_number}: every message must be an object")
            if messages[0].get("role") != "user" or messages[-1].get("role") != "assistant":
                raise ValueError(f"{path}:{line_number}: expected user input followed by assistant target")
            if not isinstance(messages[-1].get("content"), str):
                raise ValueError(f"{path}:{line_number}: assistant target content must remain text/JSON")
            if not isinstance(messages[0].get("content"), (str, list)):
                raise ValueError(f"{path}:{line_number}: user content must be text or multimodal blocks")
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
                raise ValueError(f"{path}:{line_number}: only engineer-approved task targets may be trained")
            if metadata.get("source_evidence_complete") is not True:
                raise ValueError(f"{path}:{line_number}: source_evidence_complete must be true")
            source_ids = metadata.get("source_artifact_ids")
            allowed_source_ids = set(map(str, source_ids)) if isinstance(source_ids, list) else set()
            validate_image_blocks(messages[0].get("content"), path.parent, line_number)
            if isinstance(messages[0].get("content"), list):
                allowed_image_ids = allowed_source_ids
                for block_index, block in enumerate(messages[0]["content"]):
                    if isinstance(block, dict) and block.get("type") == "image":
                        source_artifact_id = block.get("source_artifact_id")
                        if not isinstance(source_artifact_id, str) or source_artifact_id not in allowed_image_ids:
                            raise ValueError(f"line {line_number}: image block {block_index} does not reference an allowed source artifact ID")

            try:
                prompt_payload = json.loads(message_text(messages[0]["content"]))
                target_payload = json.loads(messages[-1]["content"])
            except json.JSONDecodeError as exc:
                raise ValueError(f"{path}:{line_number}: prompt and target content must be JSON objects") from exc
            if not isinstance(prompt_payload, dict) or not isinstance(target_payload, dict):
                raise ValueError(f"{path}:{line_number}: prompt and target content must be JSON objects")

            if task_type in FULL_ENGINEERING_TASKS and prompt_payload.get("task_type") != task_type:
                raise ValueError(f"{path}:{line_number}: prompt task_type must match metadata.task_type")
            if task_type not in GENERATION_TASKS and task_type not in FULL_ENGINEERING_TASKS:
                raise ValueError(f"{path}:{line_number}: unsupported task_type '{task_type}'")

            _validate_artifact_separation(metadata, message_text(messages[0]["content"]), task_type, line_number)
            if _contains_forbidden_target_fields(target_payload):
                raise ValueError(f"{path}:{line_number}: model target contains deterministic geometry/calculation fields")

            if task_type in GENERATION_TASKS:
                for field in ("nodeDesigns", "intermediateSites", "routeUpdates"):
                    if not isinstance(target_payload.get(field), list):
                        raise ValueError(f"{path}:{line_number}: {task_type} target requires a {field} list")
            else:
                _validate_full_engineering_target(task_type, target_payload, line_number)
                if metadata.get("dataset_version") != "full_engineering_workflow_v2":
                    raise ValueError(f"{path}:{line_number}: full-workflow v2 dataset_version is required")
                if metadata.get("reviewed_task_scope") is not True:
                    raise ValueError(f"{path}:{line_number}: task-scoped engineer review is required")
                if not str(metadata.get("approved_by") or "").strip() or not str(metadata.get("approved_at") or "").strip():
                    raise ValueError(f"{path}:{line_number}: task-scoped reviewer identity and timestamp are required")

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
