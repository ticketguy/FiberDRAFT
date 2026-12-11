#!/usr/bin/env python3
"""Engineering-aware evaluation for FiberDraft route-topology generations.

Unlike evaluate_adapter.py, this checks site identity/order, node roles,
intermediate sites, directed route endpoints, sequence, route names, alignment
references, scheduled lengths, length-review flags and engineering observations.
It is a held-out engineering benchmark, not a replacement for OSP engineer review.
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

import hashlib


GEOMETRY_KEYS = {
    "lat", "lon", "latitude", "longitude", "polyline", "coordinates",
    "utm_easting", "utm_northing", "easting", "northing", "geometry",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test-uri", required=True, help="Held-out test.jsonl path or gs:// URI")
    parser.add_argument("--predictions-uri", required=True, help="predictions.jsonl path or gs:// URI")
    parser.add_argument("--output-dir", required=True)
    return parser.parse_args()


def _local_or_gcs(uri: str, destination: Path) -> Path:
    if not uri.startswith("gs://"):
        path = Path(uri).expanduser().resolve()
        if not path.is_file():
            raise FileNotFoundError(path)
        return path

    from google.cloud import storage

    bucket_name, _, object_name = uri[5:].partition("/")
    if not bucket_name or not object_name:
        raise ValueError(f"Expected a gs://bucket/object URI, got {uri}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    storage.Client().bucket(bucket_name).blob(object_name).download_to_filename(str(destination))
    return destination


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    rows = []
    with path.open("r", encoding="utf-8") as handle:
        for line_number, raw in enumerate(handle, 1):
            if not raw.strip():
                continue
            try:
                value = json.loads(raw)
            except json.JSONDecodeError as exc:
                raise ValueError(f"{path}:{line_number}: invalid JSON: {exc.msg}") from exc
            if not isinstance(value, dict):
                raise ValueError(f"{path}:{line_number}: expected a JSON object")
            rows.append(value)
    return rows


def _json_object(value: Any) -> dict[str, Any] | None:
    if isinstance(value, dict):
        return value
    if not isinstance(value, str):
        return None
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError:
        return None
    return parsed if isinstance(parsed, dict) else None


def _has_geometry(value: Any) -> bool:
    if isinstance(value, dict):
        return any(
            str(key).lower() in GEOMETRY_KEYS or _has_geometry(item)
            for key, item in value.items()
        )
    if isinstance(value, list):
        return any(_has_geometry(item) for item in value)
    return False


def _site_id(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, dict):
        value = (
            value.get("nodeId") or value.get("siteId") or value.get("site_id")
            or value.get("node_id") or value.get("id")
        )
    if not isinstance(value, (str, int)):
        return None
    return re.sub(r"\s+", "", str(value)).upper()


def _node_rows(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []
    rows = []
    for item in value:
        if not isinstance(item, dict):
            continue
        site = _site_id(item)
        if site is not None:
            rows.append({
                "site_id": site,
                "role": _role(item.get("routeRole") or item.get("route_role") or item.get("role")),
                "sequence": item.get("sequence"),
            })
    return rows


def _role(value: Any) -> str | None:
    if value is None:
        return None
    text = re.sub(r"[\s_-]+", "", str(value)).casefold()
    aliases = {
        "origin": "origin", "start": "origin", "source": "origin",
        "destination": "destination", "dest": "destination", "end": "destination",
        "intermediate": "intermediate", "transit": "intermediate", "waypoint": "intermediate",
    }
    return aliases.get(text, text)


def _intermediate_ids(value: Any) -> list[str]:
    if not isinstance(value, list):
        return []
    result = []
    for item in value:
        site = _site_id(item)
        if site is not None:
            result.append(site)
    return result


def _route_rows(value: Any) -> dict[int, dict[str, Any]]:
    if not isinstance(value, list):
        return {}
    result = {}
    for index, item in enumerate(value, 1):
        if not isinstance(item, dict):
            continue
        sequence = item.get("sequence", index)
        try:
            sequence = int(sequence)
        except (TypeError, ValueError):
            sequence = index
        result[sequence] = item
    return result


def _alignment_refs(route: dict[str, Any]) -> set[tuple[str, str]]:
    refs = route.get("roadAlignmentRefs", route.get("road_alignment_refs", []))
    if not isinstance(refs, list):
        return set()
    result = set()
    for item in refs:
        if not isinstance(item, dict):
            continue
        name = (
            item.get("name") or item.get("alignment") or item.get("endpoint_name")
            or item.get("feature_name")
        )
        source = item.get("source_file") or item.get("sourceFile") or item.get("source")
        if name is not None or source is not None:
            result.add((
                re.sub(r"\s+", " ", str(name or "")).strip().casefold(),
                Path(str(source)).name.casefold() if source else "",
            ))
    return result


def _normal_text(value: Any) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip().casefold()


def _observation_set(value: Any) -> set[str]:
    if not isinstance(value, list):
        return set()
    return {_normal_text(item) for item in value if isinstance(item, str) and item.strip()}


def _safe_ratio(numerator: int, denominator: int) -> float:
    return numerator / denominator if denominator else 1.0


def score_example(prediction: dict[str, Any] | None, gold: dict[str, Any]) -> dict[str, Any]:
    """Compare one model response with its approved target at engineering level."""
    if prediction is None:
        prediction = {}

    gold_nodes = _node_rows(gold.get("nodeDesigns"))
    pred_nodes = _node_rows(prediction.get("nodeDesigns"))
    gold_ids = [row["site_id"] for row in gold_nodes]
    pred_ids = [row["site_id"] for row in pred_nodes]

    gold_id_set, pred_id_set = set(gold_ids), set(pred_ids)
    node_common = gold_id_set & pred_id_set
    node_precision = _safe_ratio(len(node_common), len(pred_id_set))
    node_recall = _safe_ratio(len(node_common), len(gold_id_set))
    node_order_exact = pred_ids == gold_ids
    gold_sequence_by_site = {
        row["site_id"]: row.get("sequence") or index
        for index, row in enumerate(gold_nodes, 1)
    }
    pred_sequence_by_site = {
        row["site_id"]: row.get("sequence")
        for row in pred_nodes
    }
    node_sequence_matches = sum(
        1 for site_id, expected_sequence in gold_sequence_by_site.items()
        if pred_sequence_by_site.get(site_id) == expected_sequence
    )
    node_sequence_accuracy = _safe_ratio(node_sequence_matches, len(gold_nodes))

    gold_role = {row["site_id"]: row["role"] for row in gold_nodes}
    pred_role = {row["site_id"]: row["role"] for row in pred_nodes}
    role_matches = sum(
        1 for site, role in gold_role.items()
        if site in pred_role and pred_role[site] == role
    )
    role_accuracy = _safe_ratio(role_matches, len(gold_role))

    gold_intermediate = _intermediate_ids(gold.get("intermediateSites", gold.get("intermediate_sites")))
    pred_intermediate = _intermediate_ids(prediction.get("intermediateSites", prediction.get("intermediate_sites")))
    inter_common = set(gold_intermediate) & set(pred_intermediate)
    inter_precision = _safe_ratio(len(inter_common), len(set(pred_intermediate)))
    inter_recall = _safe_ratio(len(inter_common), len(set(gold_intermediate)))
    intermediate_exact = pred_intermediate == gold_intermediate

    gold_routes = _route_rows(gold.get("routeUpdates"))
    pred_routes = _route_rows(prediction.get("routeUpdates"))
    route_sequences_exact = set(pred_routes) == set(gold_routes)

    endpoint_matches = 0
    route_name_matches = 0
    alignment_matches = 0
    length_matches = 0
    length_review_matches = 0
    route_details = []

    for sequence, expected in gold_routes.items():
        actual = pred_routes.get(sequence, {})
        expected_a = _site_id(expected.get("aEndSiteId", expected.get("a_end_site_id")))
        expected_b = _site_id(expected.get("bEndSiteId", expected.get("b_end_site_id")))
        actual_a = _site_id(actual.get("aEndSiteId", actual.get("a_end_site_id")))
        actual_b = _site_id(actual.get("bEndSiteId", actual.get("b_end_site_id")))
        endpoints_ok = actual_a == expected_a and actual_b == expected_b
        endpoint_matches += int(endpoints_ok)

        expected_name = _normal_text(expected.get("routeName", expected.get("route_name")))
        actual_name = _normal_text(actual.get("routeName", actual.get("route_name")))
        name_ok = actual_name == expected_name
        route_name_matches += int(name_ok)

        expected_refs = _alignment_refs(expected)
        actual_refs = _alignment_refs(actual)
        alignment_ok = actual_refs == expected_refs
        alignment_matches += int(alignment_ok)

        expected_length = expected.get("scheduledLengthM", expected.get("scheduled_length_m"))
        actual_length = actual.get("scheduledLengthM", actual.get("scheduled_length_m"))
        length_ok = (
            expected_length is None and actual_length is None
            or expected_length is not None and actual_length is not None
            and float(expected_length) == float(actual_length)
        )
        length_matches += int(length_ok)

        expected_review = expected.get("lengthReviewRequired", expected.get("length_review_required"))
        actual_review = actual.get("lengthReviewRequired", actual.get("length_review_required"))
        review_ok = expected_review is None and actual_review is None or actual_review is expected_review
        length_review_matches += int(review_ok)

        route_details.append({
            "sequence": sequence,
            "expected_endpoints": [expected_a, expected_b],
            "predicted_endpoints": [actual_a, actual_b],
            "endpoints_exact": endpoints_ok,
            "route_name_exact": name_ok,
            "expected_alignment_refs": sorted([list(x) for x in expected_refs]),
            "predicted_alignment_refs": sorted([list(x) for x in actual_refs]),
            "alignment_refs_exact": alignment_ok,
            "expected_scheduled_length_m": expected_length,
            "predicted_scheduled_length_m": actual_length,
            "scheduled_length_exact": length_ok,
            "length_review_flag_exact": review_ok,
        })

    route_count = len(gold_routes)
    endpoint_accuracy = _safe_ratio(endpoint_matches, route_count)
    route_name_accuracy = _safe_ratio(route_name_matches, route_count)
    alignment_accuracy = _safe_ratio(alignment_matches, route_count)
    length_accuracy = _safe_ratio(length_matches, route_count)
    length_review_accuracy = _safe_ratio(length_review_matches, route_count)
    route_count_exact = len(pred_routes) == len(gold_routes)

    gold_observations = _observation_set(gold.get("engineeringObservations"))
    pred_observations = _observation_set(prediction.get("engineeringObservations"))
    observation_common = gold_observations & pred_observations
    observation_precision = _safe_ratio(len(observation_common), len(pred_observations))
    observation_recall = _safe_ratio(len(observation_common), len(gold_observations))
    observations_exact = gold_observations == pred_observations

    nodes_shape_ok = isinstance(prediction.get("nodeDesigns"), list)
    routes_shape_ok = isinstance(prediction.get("routeUpdates"), list)
    geometry_violation = _has_geometry(prediction)
    contract_shape_ok = nodes_shape_ok and routes_shape_ok and not geometry_violation

    # The model is not responsible for deriving QA from geographic measurements.
    # Length-review flags and engineering observations are assessed by the
    # deterministic engineering post-processor, so they are reported but never
    # used to pass/fail the language model.
    model_prediction_pass = all((
        contract_shape_ok,
        node_order_exact,
        node_sequence_accuracy == 1.0,
        role_accuracy == 1.0,
        intermediate_exact,
        route_sequences_exact,
        route_count_exact,
        endpoint_accuracy == 1.0,
        route_name_accuracy == 1.0,
        alignment_accuracy == 1.0,
        length_accuracy == 1.0,
    ))
    engineering_pass = model_prediction_pass

    return {
        "json_object_present": bool(prediction),
        "contract_shape_valid": contract_shape_ok,
        "geometry_violation": geometry_violation,
        "gold_site_chain": gold_ids,
        "predicted_site_chain": pred_ids,
        "node_identity_precision": node_precision,
        "node_identity_recall": node_recall,
        "node_order_exact": node_order_exact,
        "node_sequence_accuracy": node_sequence_accuracy,
        "node_role_accuracy": role_accuracy,
        "gold_intermediate_sites": gold_intermediate,
        "predicted_intermediate_sites": pred_intermediate,
        "intermediate_precision": inter_precision,
        "intermediate_recall": inter_recall,
        "intermediate_sites_exact": intermediate_exact,
        "route_segment_count_exact": route_count_exact,
        "route_sequences_exact": route_sequences_exact,
        "route_endpoint_accuracy": endpoint_accuracy,
        "route_name_accuracy": route_name_accuracy,
        "alignment_reference_accuracy": alignment_accuracy,
        "scheduled_length_accuracy": length_accuracy,
        "length_review_flag_accuracy": length_review_accuracy,
        "engineering_observation_precision": observation_precision,
        "engineering_observation_recall": observation_recall,
        "engineering_observations_exact": observations_exact,
        "length_review_flags_reference_present": any(
            route.get("lengthReviewRequired", route.get("length_review_required")) is not None
            for route in gold.get("routeUpdates", []) if isinstance(route, dict)
        ),
        "engineering_observation_reference_count": len(gold_observations),
        "derived_qa_scored_as_model_output": False,
        "route_details": route_details,
        "model_prediction_pass": model_prediction_pass,
        "engineering_pass": engineering_pass,
    }


def main() -> int:
    args = parse_args()
    output_dir = Path(args.output_dir).expanduser().resolve()
    output_dir.mkdir(parents=True, exist_ok=True)

    test_path = _local_or_gcs(args.test_uri, output_dir / "test.jsonl")
    predictions_path = _local_or_gcs(args.predictions_uri, output_dir / "predictions.jsonl")
    test_rows = _read_jsonl(test_path)
    predictions = _read_jsonl(predictions_path)

    try:
        from .route_evidence import audit_target_evidence
    except ImportError:
        from route_evidence import audit_target_evidence

    gold_by_id = {}
    for row in test_rows:
        metadata = row.get("metadata", {})
        pair_id = metadata.get("pair_id")
        if pair_id:
            gold_by_id[pair_id] = row

    pred_by_id = {}
    for row in predictions:
        pair_id = row.get("pair_id")
        if pair_id:
            pred_by_id[pair_id] = row

    results = []
    for pair_id, gold_row in gold_by_id.items():
        prediction_row = pred_by_id.get(pair_id, {})
        gold_messages = gold_row.get("messages", [])
        gold = _json_object(gold_messages[-1].get("content")) if gold_messages else None
        prediction = prediction_row.get("prediction")
        if not isinstance(prediction, dict):
            prediction = None

        if gold is None:
            raise ValueError(f"{pair_id}: approved reference target is not a JSON object.")

        metrics = score_example(prediction, gold)
        prompt_payload = None
        if gold_messages and len(gold_messages) > 0:
            prompt_payload = _json_object(gold_messages[0].get("content"))
        source_support = (
            audit_target_evidence(prompt_payload, gold)
            if isinstance(prompt_payload, dict)
            else {"complete": False, "error": "user prompt is not a JSON object"}
        )
        metrics["reference_source_evidence_complete"] = bool(source_support.get("complete"))
        # A benchmark pass requires both a correct model response and source-
        # supported reference labels. Unsupported gold facts are data defects,
        # not model errors.
        metrics["engineering_pass"] = bool(
            metrics.get("model_prediction_pass") and source_support.get("complete")
        )
        results.append({
            "pair_id": pair_id,
            "project_id": gold_row.get("metadata", {}).get("project_id"),
            "prediction_found": pair_id in pred_by_id,
            "source_evidence_support": source_support,
            "metrics": metrics,
        })

    metric_keys = [
        "contract_shape_valid", "node_order_exact", "node_sequence_accuracy", "node_role_accuracy",
        "intermediate_sites_exact", "route_segment_count_exact",
        "route_sequences_exact", "route_endpoint_accuracy", "route_name_accuracy",
        "alignment_reference_accuracy", "scheduled_length_accuracy",
        "length_review_flag_accuracy", "engineering_observation_precision",
        "engineering_observation_recall", "engineering_observations_exact",
        "reference_source_evidence_complete", "model_prediction_pass", "engineering_pass",
    ]
    count = len(results)
    summary = {}
    for key in metric_keys:
        values = [row["metrics"][key] for row in results]
        if values and isinstance(values[0], bool):
            summary[key + "_count"] = sum(values)
            summary[key + "_rate"] = sum(values) / count
        elif values:
            summary[key + "_mean"] = sum(values) / count

    report = {
        "benchmark": "FiberDraft route topology engineering evaluation v1",
        "test_examples": count,
        "matched_predictions": sum(row["prediction_found"] for row in results),
        "project_ids": sorted({
            str(row.get("project_id")) for row in results if row.get("project_id") is not None
        }),
        "metrics": summary,
        "deployment_status": "not_deployed",
        "source_evidence_complete_examples": sum(
            bool(row["metrics"].get("reference_source_evidence_complete"))
            for row in results
        ),
        "source_evidence_incomplete_examples": sum(
            not bool(row["metrics"].get("reference_source_evidence_complete"))
            for row in results
        ),
        "interpretation": (
            "Model pass evaluates site identity/order, roles, intermediate sites, route "
            "segments/endpoints, route names, alignment provenance and scheduled source lengths. "
            "Length-review flags and engineering observations are deterministic QA outputs, "
            "not language-model targets. A benchmark pass additionally requires the reference "
            "target to be supported by evidence in the input prompt. Human OSP review remains required."
        ),
    }

    report_path = output_dir / "engineering-evaluation-report.json"
    predictions_out = output_dir / "engineering-evaluation-details.json"
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    predictions_out.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print(json.dumps(report, indent=2, ensure_ascii=False))
    print(f"\nDetailed results: {predictions_out}")
    print(f"Summary report:   {report_path}")

    return 0 if count > 0 and summary.get("engineering_pass_rate", 0) == 1.0 else 2


if __name__ == "__main__":
    raise SystemExit(main())
