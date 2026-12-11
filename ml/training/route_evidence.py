#!/usr/bin/env python3
"""Conservative normalization of Visio/KMZ route evidence for FiberDraft.

This module only restructures facts explicitly present in source-derived prompts.
It never assigns a geographic alignment to a site pair merely because the names
or source filenames look plausible. Unresolved associations remain unresolved.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

SITE_ID_RE = re.compile(r"\b(?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?\b", re.IGNORECASE)
PAIR_RE = re.compile(
    r"\b((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\s*(TO|->|→)\s*"
    r"((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\b",
    re.IGNORECASE,
)
SEQUENCE_SPLIT_RE = re.compile(r"\s*(?:→|->|–|—|−)\s*")


def normalize_site_id(value: str) -> str:
    """Normalize spacing/case while retaining the source identifier itself."""
    return re.sub(r"\s+", "", value).upper().replace(":", "").replace("-", "")


def extract_site_ids(value: Any) -> list[str]:
    """Extract IDs in source appearance order, without sorting or deduplicating."""
    if not isinstance(value, str):
        return []
    return [normalize_site_id(match.group(0)) for match in SITE_ID_RE.finditer(value)]


def _first(record: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        value = record.get(key)
        if value not in (None, ""):
            return value
    return None


def _fragment_text(fragment: Any) -> str:
    """Extract searchable text from string or structured Visio text records."""
    if isinstance(fragment, str):
        return fragment.strip()
    if not isinstance(fragment, dict):
        return ""
    parts: list[str] = []
    for key in (
        "text", "content", "value", "label", "name", "shape_text",
        "route", "route_name", "routeName", "display_text",
    ):
        value = fragment.get(key)
        if isinstance(value, (str, int, float)) and str(value).strip():
            parts.append(str(value).strip())
    # Some extractors wrap text inside runs/cells rather than a single field.
    for key in ("text_runs", "runs", "cells", "children"):
        nested = fragment.get(key)
        if isinstance(nested, list):
            parts.extend(text for text in (_fragment_text(item) for item in nested) if text)
    return " | ".join(dict.fromkeys(parts))


def _normalize_schedule(schedule: Any, index: int) -> dict[str, Any]:
    if not isinstance(schedule, dict):
        return {
            "schedule_index": index,
            "source_status": "invalid_schedule_record",
            "raw_record": schedule,
        }

    drawing = _first(schedule, "drawing", "source_file", "sourceFile", "filename")
    route_name = _first(schedule, "route_name", "routeName", "route", "road_name")
    scheduled_length = _first(
        schedule, "scheduled_length_m", "scheduledLengthM",
        "schedule_length_m", "scheduledLength",
    )

    fragments: Any = []
    for key in (
        "text", "texts", "text_fragments", "textFragments",
        "fragments", "rows", "schedule_rows", "scheduleRows",
    ):
        if key in schedule and schedule[key] is not None:
            fragments = schedule[key]
            break
    if isinstance(fragments, (str, dict)):
        fragments = [fragments]
    if not isinstance(fragments, list):
        fragments = []

    mentions: list[dict[str, Any]] = []
    directed_pairs: list[dict[str, Any]] = []
    ordered_sequences: list[dict[str, Any]] = []
    text_fragments: list[dict[str, Any]] = []
    ordered_ids: list[dict[str, Any]] = []

    for fragment_index, fragment in enumerate(fragments):
        text = _fragment_text(fragment)
        if not text:
            continue
        ids = extract_site_ids(text)
        metadata = {}
        if isinstance(fragment, dict):
            for key in (
                "shape_id", "shapeId", "shape_name", "shapeName",
                "page", "row", "row_index", "sequence", "source_id",
            ):
                if fragment.get(key) is not None:
                    metadata[key] = fragment[key]
        text_fragments.append({
            "text_index": fragment_index,
            "source_text": text,
            "site_ids_in_source_order": ids,
            "source_record_metadata": metadata,
        })
        for local_index, site_id in enumerate(ids):
            ordered_ids.append({
                "site_id": site_id,
                "text_index": fragment_index,
                "site_index_in_fragment": local_index,
                "source_text": text,
            })
        if ids:
            mentions.append({
                "text_index": fragment_index,
                "site_ids_in_source_order": ids,
                "source_text": text,
            })

        for match in PAIR_RE.finditer(text):
            directed_pairs.append({
                "a_end_site_id": normalize_site_id(match.group(1)),
                "b_end_site_id": normalize_site_id(match.group(3)),
                "direction_basis": "explicit_TO_or_arrow_in_source_text",
                "text_index": fragment_index,
                "source_text": text,
            })

        # Structured Visio schedule rows may expose A/B endpoints as fields
        # instead of drawing them into one text string.
        if isinstance(fragment, dict):
            row_a = _first(
                fragment, "a_end_site_id", "aEndSiteId", "aEnd", "a_end",
                "from_site_id", "fromSiteId", "site_a",
            )
            row_b = _first(
                fragment, "b_end_site_id", "bEndSiteId", "bEnd", "b_end",
                "to_site_id", "toSiteId", "site_b",
            )
            if row_a is not None and row_b is not None:
                directed_pairs.append({
                    "a_end_site_id": normalize_site_id(str(row_a)),
                    "b_end_site_id": normalize_site_id(str(row_b)),
                    "direction_basis": "explicit_structured_schedule_row_fields",
                    "text_index": fragment_index,
                    "source_text": text,
                })

        # A dash-delimited pair or chain preserves source order but does not,
        # by itself, prove A-end/B-end direction.
        if len(ids) >= 2 and re.search(r"(?:→|->|–|—|−)", text):
            ordered_sequences.append({
                "site_ids_in_source_order": ids,
                "direction_status": "source_text_order_requires_schedule_confirmation",
                "text_index": fragment_index,
                "source_text": text,
            })

    # Adjacent mentions across the schedule are useful retrieval candidates,
    # never silently promoted to directed engineering endpoints.
    adjacent_candidates = []
    for left, right in zip(ordered_ids, ordered_ids[1:]):
        if left["site_id"] == right["site_id"]:
            continue
        adjacent_candidates.append({
            "first_site_id": left["site_id"],
            "next_site_id": right["site_id"],
            "direction_status": "source_appearance_order_only",
            "first_text_index": left["text_index"],
            "next_text_index": right["text_index"],
        })

    return {
        "schedule_index": index,
        "drawing": drawing,
        "route_name_field": route_name,
        "scheduled_length_field_m": scheduled_length,
        "source_status": "parsed_text_evidence",
        "text_fragments_in_source_order": text_fragments,
        "site_id_mentions": mentions,
        "site_ids_in_source_appearance_order": [item["site_id"] for item in ordered_ids],
        "adjacent_site_pair_candidates": adjacent_candidates,
        "explicit_directed_pairs": directed_pairs,
        "ordered_multi_site_sequences": ordered_sequences,
    }

def _normalize_alignment(record: Any, index: int, origin: str) -> dict[str, Any]:
    if not isinstance(record, dict):
        return {
            "alignment_index": index,
            "evidence_origin": origin,
            "association_status": "invalid_alignment_record",
            "raw_record": record,
        }

    name = _first(record, "alignment", "name", "endpoint_name", "feature_name", "placemark")
    source_file = _first(
        record, "source_file", "sourceFile", "source", "filename",
        "file_name", "source_filename", "sourceFileName", "path", "document",
    )
    a_end = _first(
        record, "a_end_site_id", "aEndSiteId", "a_end", "start_site_id",
        "startSiteId", "from_site_id",
    )
    b_end = _first(
        record, "b_end_site_id", "bEndSiteId", "b_end", "end_site_id",
        "endSiteId", "to_site_id",
    )
    nested_endpoint = record.get("endpoint")
    if isinstance(nested_endpoint, dict):
        a_end = a_end or _first(
            nested_endpoint, "aEnd", "a_end", "aEndSiteId",
            "start", "start_site_id", "from",
        )
        b_end = b_end or _first(
            nested_endpoint, "bEnd", "b_end", "bEndSiteId",
            "end", "end_site_id", "to",
        )
    elif isinstance(nested_endpoint, str):
        endpoint_match = PAIR_RE.search(nested_endpoint)
        if endpoint_match:
            a_end = a_end or endpoint_match.group(1)
            b_end = b_end or endpoint_match.group(3)

    explicit_pair = None
    if a_end is not None and b_end is not None:
        explicit_pair = {
            "a_end_site_id": normalize_site_id(str(a_end)),
            "b_end_site_id": normalize_site_id(str(b_end)),
        }

    measurement_fields = {}
    for key, value in record.items():
        normal_key = re.sub(r"[^a-z0-9]", "", str(key).casefold())
        if (
            ("length" in normal_key or "distance" in normal_key)
            and ("geodesic" in normal_key or "measured" in normal_key
                 or "meter" in normal_key or normal_key in {"lengthm", "distance"})
            and isinstance(value, (int, float))
        ):
            measurement_fields[key] = value

    result = {
        "alignment_index": index,
        "evidence_origin": origin,
        "name": str(name) if name is not None else None,
        "source_file": str(source_file) if source_file is not None else None,
        "explicit_endpoint_pair": explicit_pair,
        "association_status": (
            "explicit_endpoint_pair_in_source"
            if explicit_pair is not None
            else "unresolved_no_explicit_endpoint_pair"
        ),
    }
    if measurement_fields:
        result["source_measurements"] = measurement_fields

    # Retain source identifiers/metadata, but do not pass raw geometry into the
    # language-model prompt. Geometry remains owned by the deterministic engine.
    retained = {}
    for key in (
        "type", "description", "folder", "placemark", "endpoint",
        "feature_id", "featureId", "geometry_type", "length_unit",
    ):
        if key in record:
            retained[key] = record[key]
    if retained:
        result["additional_source_metadata"] = retained
    return result

def normalize_route_evidence(prompt_payload: dict[str, Any]) -> dict[str, Any]:
    """Build a source-only normalized evidence block for a FiberDraft prompt."""
    source = prompt_payload.get("source_evidence", {})
    if not isinstance(source, dict):
        source = {}

    schedules_raw = source.get("visio_route_schedules", [])
    if not isinstance(schedules_raw, list):
        schedules_raw = []
    schedules = [
        _normalize_schedule(item, index)
        for index, item in enumerate(schedules_raw)
    ]

    alignments_raw: list[tuple[Any, str]] = []
    direct_alignments = prompt_payload.get("alignment_source_evidence", [])
    if isinstance(direct_alignments, list):
        alignments_raw.extend((item, "alignment_source_evidence") for item in direct_alignments)

    geo = source.get("geographic_sources", {})
    if not isinstance(geo, dict):
        geo = {}
    geo_alignments = geo.get("alignments", [])
    if isinstance(geo_alignments, list):
        alignments_raw.extend((item, "geographic_sources.alignments") for item in geo_alignments)

    alignments: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str]] = set()
    for index, (record, origin) in enumerate(alignments_raw):
        normalized = _normalize_alignment(record, index, origin)
        key = (
            str(normalized.get("name") or "").casefold(),
            str(normalized.get("source_file") or "").casefold(),
            str(normalized.get("explicit_endpoint_pair") or ""),
        )
        if key in seen:
            continue
        seen.add(key)
        alignments.append(normalized)

    schedule_site_ids: list[str] = []
    for schedule in schedules:
        schedule_site_ids.extend(schedule.get("site_ids_in_source_appearance_order", []))

    geo_site_ids = geo.get("named_site_ids", [])
    if not isinstance(geo_site_ids, list):
        geo_site_ids = []
    geo_site_ids = [normalize_site_id(str(value)) for value in geo_site_ids]

    unique_schedule_ids = list(dict.fromkeys(schedule_site_ids))
    unique_geo_ids = list(dict.fromkeys(geo_site_ids))
    schedule_only_ids = [value for value in unique_schedule_ids if value not in unique_geo_ids]

    measurement_evidence = []
    for alignment in alignments:
        if alignment.get("source_measurements"):
            measurement_evidence.append({
                "alignment_name": alignment.get("name"),
                "source_file": alignment.get("source_file"),
                "measurements": alignment["source_measurements"],
            })

    return {
        "schema": "fibredraft.normalized_route_evidence.v2",
        "source_only": True,
        "project_id": prompt_payload.get("project_id"),
        "visio_schedules": schedules,
        "geographic_alignments": alignments,
        "geographic_measurement_evidence": measurement_evidence,
        "site_id_coverage": {
            "visio_site_ids_in_first_appearance_order": unique_schedule_ids,
            "geographic_named_site_ids": unique_geo_ids,
            "schedule_ids_not_named_in_geographic_sources": schedule_only_ids,
        },
        "association_policy": (
            "Only an endpoint pair explicitly present in source evidence is established. "
            "Adjacent mentions and text-order sequences are candidate evidence only; they "
            "must not be promoted to directed A-end/B-end associations without schedule "
            "confirmation or a separately approved engineering review record."
        ),
    }


def _walk_source_values(value: Any):
    if isinstance(value, dict):
        for key, item in value.items():
            yield from _walk_source_values(item)
    elif isinstance(value, list):
        for item in value:
            yield from _walk_source_values(item)
    else:
        yield value


def audit_target_evidence(
    prompt_payload: dict[str, Any],
    target: dict[str, Any],
) -> dict[str, Any]:
    """Report whether target facts are actually represented in the source prompt.

    This is an audit only. It never copies target values into source evidence.
    Measurement-derived QA (geodesic lengths, discrepancy values and review
    flags) belongs to deterministic post-inference engineering code. Qualitative
    source-reasoning observations remain valid model-supervision candidates.
    """
    source_values = list(_walk_source_values(prompt_payload))
    source_strings = [str(value) for value in source_values if isinstance(value, str)]
    source_text = "\n".join(source_strings).casefold()
    numeric_tokens = set()
    for value in source_values:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            numeric_tokens.add(float(value))
        elif isinstance(value, str):
            for token in re.findall(r"(?<![A-Za-z])\d[\d,]*(?:\.\d+)?", value):
                try:
                    numeric_tokens.add(float(token.replace(",", "")))
                except ValueError:
                    pass

    normalized = normalize_route_evidence(prompt_payload)
    direct_pairs = set()
    ordered_pairs = set()
    for schedule in normalized["visio_schedules"]:
        for pair in schedule["explicit_directed_pairs"]:
            direct_pairs.add((pair["a_end_site_id"], pair["b_end_site_id"]))
        for pair in schedule["adjacent_site_pair_candidates"]:
            ordered_pairs.add((pair["first_site_id"], pair["next_site_id"]))

    normalized_alignments_by_key: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for alignment in normalized["geographic_alignments"]:
        key = (
            str(alignment.get("name") or "").strip().casefold(),
            Path(str(alignment.get("source_file") or "")).name.casefold(),
        )
        normalized_alignments_by_key.setdefault(key, []).append(alignment)
        pair = alignment.get("explicit_endpoint_pair")
        if isinstance(pair, dict):
            direct_pairs.add((
                pair.get("a_end_site_id"),
                pair.get("b_end_site_id"),
            ))

    node_results = []
    nodes = target.get("nodeDesigns", [])
    if isinstance(nodes, list):
        for node in nodes:
            site_id = _site_id_from_target(node)
            node_results.append({
                "site_id": site_id,
                "present_in_source": bool(site_id and site_id.casefold() in source_text),
            })

    route_results = []
    routes = target.get("routeUpdates", [])
    if isinstance(routes, list):
        for index, route in enumerate(routes, 1):
            if not isinstance(route, dict):
                continue
            a_end = _site_id_from_target(
                route.get("aEndSiteId", route.get("a_end_site_id"))
            )
            b_end = _site_id_from_target(
                route.get("bEndSiteId", route.get("b_end_site_id"))
            )
            route_name = route.get("routeName", route.get("route_name"))
            refs = route.get("roadAlignmentRefs", route.get("road_alignment_refs", []))
            ref_results = []
            for ref in refs if isinstance(refs, list) else []:
                if not isinstance(ref, dict):
                    continue
                name = ref.get("name") or ref.get("alignment")
                source_file = (
                    ref.get("source_file") or ref.get("sourceFile")
                    or ref.get("source") or ref.get("filename")
                )
                alignment_candidates = normalized_alignments_by_key.get((
                    str(name or "").strip().casefold(),
                    Path(str(source_file or "")).name.casefold(),
                ), [])
                candidate_pairs = {
                    (
                        item["explicit_endpoint_pair"].get("a_end_site_id"),
                        item["explicit_endpoint_pair"].get("b_end_site_id"),
                    )
                    for item in alignment_candidates
                    if isinstance(item.get("explicit_endpoint_pair"), dict)
                }
                associated_pair = (
                    {"a_end_site_id": next(iter(candidate_pairs))[0],
                     "b_end_site_id": next(iter(candidate_pairs))[1]}
                    if len(candidate_pairs) == 1 else None
                )
                association_exact = bool(
                    len(candidate_pairs) == 1
                    and next(iter(candidate_pairs)) == (a_end, b_end)
                )
                ref_results.append({
                    "name": name,
                    "name_present": bool(name and str(name).casefold() in source_text),
                    "source_file": source_file,
                    "source_file_present": bool(
                        source_file and Path(str(source_file)).name.casefold() in source_text
                    ),
                    "endpoint_pair_in_source": associated_pair,
                    "candidate_endpoint_pairs": [
                        {"a_end_site_id": pair[0], "b_end_site_id": pair[1]}
                        for pair in sorted(candidate_pairs)
                    ],
                    "association_candidate_count": len(alignment_candidates),
                    "association_conflict": len(candidate_pairs) > 1,
                    "association_exact_for_route": association_exact,
                    "association_status": (
                        "explicit_pair_matches_route" if association_exact
                        else "unresolved_or_mismatched_endpoint_pair"
                    ),
                })
            scheduled_length = route.get(
                "scheduledLengthM", route.get("scheduled_length_m")
            )
            try:
                length_present = (
                    scheduled_length is not None
                    and float(scheduled_length) in numeric_tokens
                )
            except (TypeError, ValueError):
                length_present = False

            route_results.append({
                "sequence": route.get("sequence", index),
                "endpoints": [a_end, b_end],
                "directed_pair_present": (a_end, b_end) in direct_pairs,
                "ordered_pair_candidate_present": (a_end, b_end) in ordered_pairs,
                "endpoint_evidence_status": (
                    "explicit_direction" if (a_end, b_end) in direct_pairs
                    else "source_order_candidate_requires_confirmation"
                    if (a_end, b_end) in ordered_pairs
                    else "not_found"
                ),
                "route_name": route_name,
                "route_name_present": bool(
                    route_name and str(route_name).casefold() in source_text
                ),
                "alignment_refs": ref_results,
                "scheduled_length_m": scheduled_length,
                "scheduled_length_present": length_present,
            })

    return {
        "schema": "fibredraft.target_source_support_audit.v1",
        "model_target_fields": {
            "nodeDesigns": node_results,
            "routeUpdates": route_results,
            "intermediateSites": {
                "present_in_source": all(
                    row["present_in_source"] for row in node_results
                ),
            },
        },
        "derived_qa_excluded_from_model": {
            "length_review_flags": True,
            "geodesic_lengths": True,
            "scheduled_geographic_length_deltas": True,
            "length_discrepancy_observations": True,
            "qualitative_source_reasoning_observations": False,
            "reason": (
                "Geographic measurement values and their threshold decisions require "
                "deterministic calculations. Qualitative findings about source order, "
                "alignment provenance, missing IDs or conflicting versions may remain "
                "model-supervised when their supporting evidence is present."
            ),
        },
        "complete": (
            all(row["present_in_source"] for row in node_results)
            and all(
                row["directed_pair_present"]
                and (row["route_name"] is None or row["route_name_present"])
                and all(
                    ref["name_present"]
                    and ref["source_file_present"]
                    and ref["association_exact_for_route"]
                    for ref in row["alignment_refs"]
                )
                and (
                    row["scheduled_length_m"] is None
                    or row["scheduled_length_present"]
                )
                for row in route_results
            )
        ),
    }


def _site_id_from_target(value: Any) -> str | None:
    if isinstance(value, dict):
        value = (
            value.get("nodeId") or value.get("siteId") or value.get("site_id")
            or value.get("node_id") or value.get("id")
        )
    if value is None:
        return None
    return normalize_site_id(str(value))

def enrich_prompt_payload(prompt_payload: dict[str, Any]) -> dict[str, Any]:
    """Return a copy with normalized evidence; preserve all original evidence."""
    enriched = dict(prompt_payload)
    enriched["normalized_route_evidence"] = normalize_route_evidence(prompt_payload)
    return enriched
