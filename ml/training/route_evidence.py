#!/usr/bin/env python3
"""Conservative normalization of Visio/KMZ route evidence for FiberDraft.

This module only restructures facts explicitly present in source-derived prompts.
It never assigns a geographic alignment to a site pair merely because the names
or source filenames look plausible. Unresolved associations remain unresolved.
"""

from __future__ import annotations

import re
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


def _normalize_schedule(schedule: Any, index: int) -> dict[str, Any]:
    if not isinstance(schedule, dict):
        return {
            "schedule_index": index,
            "source_status": "invalid_schedule_record",
            "raw_record": schedule,
        }

    drawing = _first(schedule, "drawing", "source_file", "sourceFile")
    fragments = schedule.get("text", [])
    if isinstance(fragments, str):
        fragments = [fragments]
    if not isinstance(fragments, list):
        fragments = []

    mentions: list[dict[str, Any]] = []
    directed_pairs: list[dict[str, Any]] = []
    ordered_sequences: list[dict[str, Any]] = []
    text_fragments: list[dict[str, Any]] = []

    for fragment_index, fragment in enumerate(fragments):
        if not isinstance(fragment, str):
            continue
        ids = extract_site_ids(fragment)
        text_fragments.append({
            "text_index": fragment_index,
            "source_text": fragment,
            "site_ids_in_source_order": ids,
        })
        if not ids:
            continue

        mentions.append({
            "text_index": fragment_index,
            "site_ids_in_source_order": ids,
            "source_text": fragment,
        })

        for match in PAIR_RE.finditer(fragment):
            directed_pairs.append({
                "a_end_site_id": normalize_site_id(match.group(1)),
                "b_end_site_id": normalize_site_id(match.group(3)),
                "direction_basis": "explicit_TO_or_arrow_in_source_text",
                "text_index": fragment_index,
                "source_text": fragment,
            })

        # Preserve multi-site sequences, but do not silently treat an en/em dash
        # as proof of A-end/B-end direction. The source row ordering is retained.
        if len(ids) >= 3 and SEQUENCE_SPLIT_RE.search(fragment):
            ordered_sequences.append({
                "site_ids_in_source_order": ids,
                "direction_status": "source_text_order_requires_schedule_confirmation",
                "text_index": fragment_index,
                "source_text": fragment,
            })

    return {
        "schedule_index": index,
        "drawing": drawing,
        "source_status": "parsed_text_evidence",
        "text_fragments_in_source_order": text_fragments,
        "site_id_mentions": mentions,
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

    name = _first(record, "alignment", "name", "endpoint_name", "feature_name")
    source_file = _first(record, "source_file", "sourceFile", "source")
    a_end = _first(record, "a_end_site_id", "aEndSiteId", "a_end", "start_site_id")
    b_end = _first(record, "b_end_site_id", "bEndSiteId", "b_end", "end_site_id")
    nested_endpoint = record.get("endpoint")
    if isinstance(nested_endpoint, dict):
        a_end = a_end or _first(nested_endpoint, "aEnd", "a_end", "aEndSiteId", "start")
        b_end = b_end or _first(nested_endpoint, "bEnd", "b_end", "bEndSiteId", "end")

    explicit_pair = None
    if a_end is not None and b_end is not None:
        explicit_pair = {
            "a_end_site_id": normalize_site_id(str(a_end)),
            "b_end_site_id": normalize_site_id(str(b_end)),
        }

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

    # Retain other source fields useful for audit, but do not copy geometry.
    retained = {}
    for key in ("type", "description", "folder", "placemark", "endpoint"):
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
        for mention in schedule.get("site_id_mentions", []):
            schedule_site_ids.extend(mention["site_ids_in_source_order"])

    geo_site_ids = geo.get("named_site_ids", [])
    if not isinstance(geo_site_ids, list):
        geo_site_ids = []
    geo_site_ids = [normalize_site_id(str(value)) for value in geo_site_ids]

    unique_schedule_ids = list(dict.fromkeys(schedule_site_ids))
    unique_geo_ids = list(dict.fromkeys(geo_site_ids))
    schedule_only_ids = [value for value in unique_schedule_ids if value not in unique_geo_ids]

    return {
        "schema": "fibredraft.normalized_route_evidence.v1",
        "source_only": True,
        "project_id": prompt_payload.get("project_id"),
        "visio_schedules": schedules,
        "geographic_alignments": alignments,
        "site_id_coverage": {
            "visio_site_ids_in_first_appearance_order": unique_schedule_ids,
            "geographic_named_site_ids": unique_geo_ids,
            "schedule_ids_not_named_in_geographic_sources": schedule_only_ids,
        },
        "association_policy": (
            "Only an endpoint pair explicitly present in source evidence is treated "
            "as an established alignment association. Other alignments remain candidates "
            "and must be reconciled by deterministic engineering logic or reviewed."
        ),
    }


def enrich_prompt_payload(prompt_payload: dict[str, Any]) -> dict[str, Any]:
    """Return a copy with normalized evidence; preserve all original evidence."""
    enriched = dict(prompt_payload)
    enriched["normalized_route_evidence"] = normalize_route_evidence(prompt_payload)
    return enriched
