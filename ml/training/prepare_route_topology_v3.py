#!/usr/bin/env python3
"""Prepare a normalized, engineering-validated FiberDraft route-topology dataset.

Input rows must already be approved/source-derived chat examples. This builder
does not create labels, approve examples, infer missing IDs, or move an existing
held-out project into training. It preserves the supplied project-level splits.
Optional additional approved rows must be assigned explicitly to one split.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import sys
from collections import Counter
from pathlib import Path
from typing import Any

try:
    from .route_evidence import audit_target_evidence, enrich_prompt_payload
except ImportError:  # direct script execution from the repository
    from route_evidence import audit_target_evidence, enrich_prompt_payload


SPLITS = ("train", "validation", "test")


class DatasetValidationError(ValueError):
    pass


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, 1):
            if not raw.strip():
                continue
            try:
                row = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise DatasetValidationError(
                    f"{path}:{line_number}: invalid JSON: {exc.msg}"
                ) from exc
            if not isinstance(row, dict) or not isinstance(row.get("messages"), list):
                raise DatasetValidationError(
                    f"{path}:{line_number}: expected an object with messages[]"
                )
            rows.append(row)
    return rows


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _site_id(value: Any) -> str | None:
    if isinstance(value, dict):
        value = (
            value.get("nodeId") or value.get("siteId") or value.get("site_id")
            or value.get("id")
        )
    if value is None:
        return None
    return str(value).strip().upper()


def _target_errors(target: dict[str, Any], pair_id: str) -> list[str]:
    errors = []
    nodes = target.get("nodeDesigns")
    routes = target.get("routeUpdates")
    intermediates = target.get("intermediateSites")

    if not isinstance(nodes, list) or not nodes:
        return [f"{pair_id}: nodeDesigns must be a non-empty list."]
    if not isinstance(routes, list) or not routes:
        return [f"{pair_id}: routeUpdates must be a non-empty list."]

    node_ids = [_site_id(node) for node in nodes]
    if any(site is None for site in node_ids):
        errors.append(f"{pair_id}: one or more nodeDesigns have no site ID.")
    if len(set(node_ids)) != len(node_ids):
        errors.append(f"{pair_id}: duplicate site IDs in nodeDesigns.")

    for index, node in enumerate(nodes):
        if not isinstance(node, dict):
            errors.append(f"{pair_id}: nodeDesigns[{index}] must be an object.")
            continue
        expected_sequence = index + 1
        if node.get("sequence") != expected_sequence:
            errors.append(
                f"{pair_id}: node {node_ids[index]} sequence is "
                f"{node.get('sequence')!r}; expected {expected_sequence}."
            )
        role = str(node.get("routeRole") or node.get("route_role") or "").casefold()
        expected_role = (
            "origin" if index == 0 else
            "destination" if index == len(nodes) - 1 else
            "intermediate"
        )
        if role != expected_role:
            errors.append(
                f"{pair_id}: node {node_ids[index]} role is {role!r}; "
                f"expected {expected_role!r}."
            )

    expected_intermediates = node_ids[1:-1]
    if not isinstance(intermediates, list):
        errors.append(f"{pair_id}: intermediateSites must be a list.")
    else:
        actual_intermediates = [_site_id(value) for value in intermediates]
        if actual_intermediates != expected_intermediates:
            errors.append(
                f"{pair_id}: intermediateSites {actual_intermediates} do not equal "
                f"ordered chain intermediates {expected_intermediates}."
            )

    seen_sequences = set()
    for index, route in enumerate(routes):
        if not isinstance(route, dict):
            errors.append(f"{pair_id}: routeUpdates[{index}] must be an object.")
            continue
        sequence = route.get("sequence")
        if not isinstance(sequence, int) or sequence < 1 or sequence >= len(node_ids):
            errors.append(
                f"{pair_id}: routeUpdates[{index}] has invalid sequence {sequence!r}."
            )
            continue
        if sequence in seen_sequences:
            errors.append(f"{pair_id}: duplicate route sequence {sequence}.")
        seen_sequences.add(sequence)

        a_end = _site_id(route.get("aEndSiteId", route.get("a_end_site_id")))
        b_end = _site_id(route.get("bEndSiteId", route.get("b_end_site_id")))
        expected_a, expected_b = node_ids[sequence - 1], node_ids[sequence]
        if a_end != expected_a or b_end != expected_b:
            errors.append(
                f"{pair_id}: route sequence {sequence} has endpoints "
                f"{a_end}->{b_end}; expected {expected_a}->{expected_b}."
            )

        refs = route.get("roadAlignmentRefs", route.get("road_alignment_refs"))
        if not isinstance(refs, list) or not refs:
            errors.append(f"{pair_id}: route sequence {sequence} has no alignment reference.")
        else:
            for ref_index, ref in enumerate(refs):
                if not isinstance(ref, dict):
                    errors.append(
                        f"{pair_id}: route sequence {sequence} alignment ref {ref_index} "
                        "must be an object."
                    )
                    continue
                name = ref.get("name") or ref.get("alignment")
                source = (
                    ref.get("source_file") or ref.get("sourceFile")
                    or ref.get("source") or ref.get("filename")
                )
                if not name or not source:
                    errors.append(
                        f"{pair_id}: route sequence {sequence} alignment reference must "
                        "preserve both name and source file."
                    )

        length = route.get("scheduledLengthM", route.get("scheduled_length_m"))
        if length is None:
            errors.append(
                f"{pair_id}: route sequence {sequence} is missing its Visio scheduled length."
            )
        else:
            try:
                if float(length) <= 0:
                    errors.append(
                        f"{pair_id}: route sequence {sequence} scheduled length must be positive."
                    )
            except (TypeError, ValueError):
                errors.append(
                    f"{pair_id}: route sequence {sequence} scheduled length is not numeric."
                )

    variant = pair_id.rsplit("-", 1)[-1]
    if variant == "full_topology":
        expected_route_sequences = set(range(1, len(node_ids)))
    else:
        segment_match = re.fullmatch(r"segment_(\d+)", variant)
        expected_route_sequences = (
            {int(segment_match.group(1))} if segment_match else None
        )
    if expected_route_sequences is not None and seen_sequences != expected_route_sequences:
        errors.append(
            f"{pair_id}: route sequences {sorted(seen_sequences)} do not match "
            f"the required sequence set {sorted(expected_route_sequences)}."
        )

    if (
        "engineeringObservations" in target
        and not isinstance(target.get("engineeringObservations"), list)
    ):
        errors.append(f"{pair_id}: engineeringObservations must be a list when supplied.")

    return errors


def _separate_deterministic_qa(target: dict[str, Any]) -> dict[str, Any]:
    """Move computed QA fields out of the model target.

    Scheduled lengths remain model-visible source facts. Review flags,
    measured/geodesic lengths, deltas, and observations that explicitly describe
    those calculations are deterministic outputs. Qualitative source-reasoning
    observations remain model-supervised.
    """
    qa_reference: dict[str, Any] = {}
    observations = target.get("engineeringObservations")
    if isinstance(observations, list):
        source_reasoning = []
        measurement_derived = []
        measurement_terms = (
            "scheduled/geographic", "geographic/scheduled",
            "geodesic", "scheduled length", "geographic length",
            "length difference", "length discrepancy", "distance discrepancy",
            "measured length", "route length delta",
        )
        for observation in observations:
            text = str(observation).casefold()
            if any(term in text for term in measurement_terms):
                measurement_derived.append(observation)
            else:
                source_reasoning.append(observation)
        if source_reasoning:
            target["engineeringObservations"] = source_reasoning
        else:
            target.pop("engineeringObservations", None)
        if measurement_derived:
            qa_reference["engineeringObservations"] = measurement_derived
    elif observations is not None:
        target.pop("engineeringObservations", None)
        qa_reference["invalid_engineeringObservations"] = observations

    route_qa = []
    routes = target.get("routeUpdates")
    if isinstance(routes, list):
        for index, route in enumerate(routes, 1):
            if not isinstance(route, dict):
                continue
            removed = {}
            for key in (
                "lengthReviewRequired", "length_review_required",
                "geodesicLengthM", "geodesic_length_m",
                "geographicLengthM", "geographic_length_m",
                "lengthDifferenceM", "length_difference_m",
                "lengthDifferencePercent", "length_difference_percent",
                "qaStatus", "qa_status",
            ):
                if key in route:
                    removed[key] = route.pop(key)
            if removed:
                route_qa.append({
                    "sequence": route.get("sequence", index),
                    "fields": removed,
                })
    if route_qa:
        qa_reference["route_updates"] = route_qa
    return qa_reference


def _normalise_row(row: dict[str, Any], split: str) -> tuple[dict[str, Any], list[str]]:
    metadata = row.get("metadata", {})
    if not isinstance(metadata, dict):
        raise DatasetValidationError(f"{split}: metadata must be an object.")
    pair_id = str(metadata.get("pair_id") or "")
    project_id = str(metadata.get("project_id") or "")
    if not pair_id or not project_id:
        raise DatasetValidationError(f"{split}: every row needs pair_id and project_id.")

    messages = row["messages"]
    if len(messages) != 2 or messages[0].get("role") != "user" or messages[1].get("role") != "assistant":
        raise DatasetValidationError(
            f"{pair_id}: expected exactly one user message and one assistant target."
        )

    prompt = messages[0].get("content")
    target_content = messages[1].get("content")
    if not isinstance(prompt, str) or not isinstance(target_content, str):
        raise DatasetValidationError(f"{pair_id}: prompt and target content must be JSON strings.")

    try:
        prompt_payload = json.loads(prompt)
        target = json.loads(target_content)
    except json.JSONDecodeError as exc:
        raise DatasetValidationError(f"{pair_id}: prompt/target is invalid JSON: {exc.msg}") from exc

    if not isinstance(prompt_payload, dict) or not isinstance(target, dict):
        raise DatasetValidationError(f"{pair_id}: prompt and target must be JSON objects.")

    # Audit source support before separating post-processor-only QA labels.
    source_support = audit_target_evidence(prompt_payload, target)
    errors = _target_errors(target, pair_id)
    enriched = enrich_prompt_payload(prompt_payload)
    deterministic_qa = _separate_deterministic_qa(target)

    output = dict(row)
    output["messages"] = [
        {
            "role": "user",
            "content": json.dumps(enriched, ensure_ascii=False, sort_keys=True),
        },
        {
            "role": "assistant",
            "content": json.dumps(target, ensure_ascii=False, sort_keys=True),
        },
    ]
    output_metadata = dict(metadata)
    output_metadata["dataset_version"] = "route_topology_v3_model_target_v2"
    output_metadata["normalized_evidence_schema"] = "fibredraft.normalized_route_evidence.v2"
    output_metadata["model_supervision_schema"] = "route_topology_model_output.v2_no_derived_qa"
    output_metadata["source_evidence_audit"] = source_support
    if deterministic_qa:
        output_metadata["deterministic_qa_reference"] = deterministic_qa
    output["metadata"] = output_metadata
    return output, errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", required=True, type=Path,
                        help="Existing directory containing train/validation/test.jsonl.")
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--additional-jsonl", type=Path,
                        help="Optional new, already-approved examples.")
    parser.add_argument("--additional-split", choices=SPLITS,
                        help="Required when --additional-jsonl is supplied.")
    parser.add_argument(
        "--require-complete-evidence", action="store_true",
        help="Fail if any target fact required for model supervision is not explicitly supported by the prompt.",
    )
    args = parser.parse_args()

    if bool(args.additional_jsonl) != bool(args.additional_split):
        parser.error("--additional-jsonl and --additional-split must be supplied together.")

    source_manifest_path = args.input_dir / "manifest.json"
    source_manifest = {}
    if source_manifest_path.exists():
        source_manifest = json.loads(source_manifest_path.read_text(encoding="utf-8"))

    split_rows: dict[str, list[dict[str, Any]]] = {
        split: _read_jsonl(args.input_dir / f"{split}.jsonl")
        for split in SPLITS
    }

    if args.additional_jsonl:
        additional_rows = _read_jsonl(args.additional_jsonl)
        for row in additional_rows:
            meta = row.get("metadata", {})
            approval_ok = (
                meta.get("approval_status") == "approved"
                and bool(meta.get("approved_by"))
                and bool(meta.get("source_files"))
            )
            if not approval_ok:
                raise DatasetValidationError(
                    "Additional examples require metadata approval_status='approved', "
                    "approved_by, and source_files[]; refusing unreviewed training data."
                )
        split_rows[args.additional_split].extend(additional_rows)

    # Enforce whole-project separation before any files are written.
    project_to_split: dict[str, str] = {}
    for split, rows in split_rows.items():
        for row in rows:
            project_id = str(row.get("metadata", {}).get("project_id") or "")
            if not project_id:
                raise DatasetValidationError(f"{split}: row without project_id.")
            previous = project_to_split.get(project_id)
            if previous is not None and previous != split:
                raise DatasetValidationError(
                    f"Project leakage: {project_id} appears in {previous} and {split}."
                )
            project_to_split[project_id] = split

    output_dir = args.output_dir.expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    seen_pair_ids = set()
    counts = Counter()
    target_errors = []
    file_hashes = {}
    project_groups = {}
    evidence_audits = []

    for split in SPLITS:
        normalised_rows = []
        for row in split_rows[split]:
            normalised, errors = _normalise_row(row, split)
            pair_id = normalised["metadata"]["pair_id"]
            if pair_id in seen_pair_ids:
                raise DatasetValidationError(f"Duplicate pair_id across dataset: {pair_id}")
            seen_pair_ids.add(pair_id)
            target_errors.extend(errors)
            support = normalised.get("metadata", {}).get("source_evidence_audit", {})
            evidence_audits.append({
                "pair_id": pair_id,
                "project_id": normalised.get("metadata", {}).get("project_id"),
                "complete": bool(support.get("complete")),
                "audit": support,
            })
            normalised_rows.append(normalised)

        # Fail closed: do not export a dataset with incorrect targets.
        if target_errors:
            raise DatasetValidationError(
                "Engineering target validation failed:\n- " + "\n- ".join(target_errors)
            )

        normalised_rows.sort(key=lambda item: item["metadata"]["pair_id"])
        output_path = output_dir / f"{split}.jsonl"
        with output_path.open("w", encoding="utf-8", newline="\n") as handle:
            for row in normalised_rows:
                handle.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")

        counts[split] = len(normalised_rows)
        project_groups[split] = sorted({
            str(row["metadata"]["project_id"]) for row in normalised_rows
        })
        file_hashes[split] = _sha256(output_path)

    incomplete_evidence = [
        item for item in evidence_audits if not item["complete"]
    ]
    if args.require_complete_evidence and incomplete_evidence:
        details = [
            f"{item['pair_id']} ({item['project_id']})"
            for item in incomplete_evidence
        ]
        raise DatasetValidationError(
            "Source evidence is incomplete for model targets: " + ", ".join(details)
        )

    (output_dir / "source_evidence_audit.json").write_text(
        json.dumps(evidence_audits, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    manifest = {
        "dataset": "FiberDraft Route Topology v3 model-target v2",
        "schema": "fibredraft.normalized_route_evidence.v2",
        "source_dataset_version": source_manifest.get("dataset_version", "unknown"),
        "source_manifest": source_manifest,
        "example_counts": dict(counts),
        "project_assignments": project_to_split,
        "project_groups": project_groups,
        "project_leakage_prevented": True,
        "engineering_target_validation": "passed",
        "source_evidence_normalization": "source_only_no_target_leakage",
        "source_evidence_complete_examples": len(evidence_audits) - len(incomplete_evidence),
        "source_evidence_incomplete_examples": len(incomplete_evidence),
        "source_evidence_audit_file": "source_evidence_audit.json",
        "model_supervision": {
            "scheduled_lengths": "retained_as_visio_source_facts",
            "length_review_flags": "removed_for_deterministic_postprocessing",
            "geographic_measurement_deltas": "removed_for_deterministic_postprocessing",
            "measurement_derived_observations": "removed_for_deterministic_postprocessing",
            "qualitative_source_observations": "retained_for_model_supervision",
        },
        "additional_examples": str(args.additional_jsonl) if args.additional_jsonl else None,
        "additional_split": args.additional_split,
        "split_sha256": file_hashes,
        "policy": {
            "does_not_create_or_approve_labels": True,
            "does_not_infer_alignment_endpoint_associations": True,
            "preserves_original_source_evidence": True,
            "preserves_existing_project_splits": True,
            "held_out_projects_must_not_be_moved_into_training": True,
        },
    }
    (output_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    print(json.dumps({
        "status": "prepared",
        "dataset": manifest["dataset"],
        "example_counts": dict(counts),
        "project_groups": project_groups,
        "engineering_target_validation": "passed",
        "source_evidence_complete_examples": len(evidence_audits) - len(incomplete_evidence),
        "source_evidence_incomplete_examples": len(incomplete_evidence),
        "output_dir": str(output_dir),
    }, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, DatasetValidationError, json.JSONDecodeError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        raise SystemExit(2)
