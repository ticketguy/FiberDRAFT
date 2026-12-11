#!/usr/bin/env python3
"""Deterministic OSP route length QA.

This module compares a Visio-scheduled length with the geodesic length of an
already-matched KMZ/KML alignment. It deliberately does not associate a road
alignment with a route: that association must be supplied explicitly by the
engineering/topology layer or a reviewed source record.

Coordinates use KML order: [longitude, latitude] in decimal degrees.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Any

EARTH_MEAN_RADIUS_M = 6_371_008.8


class RouteQAError(ValueError):
    """Raised when a route measurement cannot be computed safely."""


def _coordinate(value: Any, index: int) -> tuple[float, float]:
    if not isinstance(value, (list, tuple)) or len(value) < 2:
        raise RouteQAError(f"coordinate {index} must be [longitude, latitude].")
    try:
        lon, lat = float(value[0]), float(value[1])
    except (TypeError, ValueError) as exc:
        raise RouteQAError(f"coordinate {index} contains a non-numeric value.") from exc
    if not math.isfinite(lon) or not math.isfinite(lat):
        raise RouteQAError(f"coordinate {index} contains a non-finite value.")
    if not -180.0 <= lon <= 180.0:
        raise RouteQAError(f"coordinate {index} longitude is outside [-180, 180].")
    if not -90.0 <= lat <= 90.0:
        raise RouteQAError(f"coordinate {index} latitude is outside [-90, 90].")
    return lon, lat


def haversine_distance_m(
    first: tuple[float, float],
    second: tuple[float, float],
) -> float:
    """Great-circle distance between (lon, lat) points in metres."""
    lon1, lat1 = map(math.radians, first)
    lon2, lat2 = map(math.radians, second)
    delta_lon = lon2 - lon1
    delta_lat = lat2 - lat1
    hav = (
        math.sin(delta_lat / 2.0) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(delta_lon / 2.0) ** 2
    )
    hav = min(1.0, max(0.0, hav))
    return 2.0 * EARTH_MEAN_RADIUS_M * math.asin(math.sqrt(hav))


def polyline_length_m(coordinates: list[Any]) -> float:
    """Sum geodesic distances along one ordered LineString."""
    if not isinstance(coordinates, list) or len(coordinates) < 2:
        raise RouteQAError("a LineString requires at least two coordinates.")
    points = [_coordinate(value, index) for index, value in enumerate(coordinates)]
    return sum(
        haversine_distance_m(points[index - 1], points[index])
        for index in range(1, len(points))
    )


def _length(value: Any, label: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise RouteQAError(f"{label} must be numeric.") from exc
    if not math.isfinite(number) or number <= 0:
        raise RouteQAError(f"{label} must be a finite positive number.")
    return number


def compute_route_length_qa(
    scheduled_length_m: Any,
    coordinates: list[Any],
    *,
    review_tolerance_m: float | None = None,
    route_sequence: int | None = None,
    route_name: str | None = None,
    a_end_site_id: str | None = None,
    b_end_site_id: str | None = None,
    alignment_name: str | None = None,
    source_file: str | None = None,
) -> dict[str, Any]:
    """Return a deterministic comparison without overwriting either measurement."""
    scheduled = _length(scheduled_length_m, "scheduled_length_m")
    geographic = polyline_length_m(coordinates)

    if review_tolerance_m is not None:
        tolerance = float(review_tolerance_m)
        if not math.isfinite(tolerance) or tolerance < 0:
            raise RouteQAError("review_tolerance_m must be finite and non-negative.")
        review_required: bool | None = abs(scheduled - geographic) > tolerance
        review_status = (
            "review_required" if review_required else "within_configured_tolerance"
        )
    else:
        tolerance = None
        review_required = None
        review_status = "threshold_not_configured"

    difference = scheduled - geographic
    difference_percent = (
        abs(difference) / geographic * 100.0 if geographic > 0 else None
    )

    result = {
        "sequence": route_sequence,
        "route_name": route_name,
        "a_end_site_id": a_end_site_id,
        "b_end_site_id": b_end_site_id,
        "alignment_name": alignment_name,
        "source_file": source_file,
        "scheduled_length_m": round(scheduled, 2),
        "geodesic_length_m": round(geographic, 2),
        "signed_difference_m": round(difference, 2),
        "absolute_difference_m": round(abs(difference), 2),
        "difference_percent_of_geodesic": (
            round(difference_percent, 4) if difference_percent is not None else None
        ),
        "review_tolerance_m": tolerance,
        "review_required": review_required,
        "review_status": review_status,
        "measurement_policy": "retain_scheduled_and_geodesic_values_separately",
    }
    return result


def compute_project_route_qa(
    route_updates: list[dict[str, Any]],
    alignment_by_sequence: dict[int, dict[str, Any]],
    *,
    review_tolerance_m: float | None = None,
) -> dict[str, Any]:
    """Compute QA for explicit route-sequence to alignment matches.

    alignment_by_sequence is a deterministic upstream association, for example:
      {1: {"name": "Abraka 1", "source_file": "route.kmz",
           "coordinates": [[6.2, 5.8], [6.1, 5.7]]}}
    """
    results = []
    observations = []
    for index, route in enumerate(route_updates, 1):
        if not isinstance(route, dict):
            raise RouteQAError(f"route_updates[{index - 1}] must be an object.")
        sequence = route.get("sequence", index)
        try:
            sequence = int(sequence)
        except (TypeError, ValueError) as exc:
            raise RouteQAError(f"route_updates[{index - 1}] has invalid sequence.") from exc
        alignment = alignment_by_sequence.get(sequence)
        if not isinstance(alignment, dict):
            results.append({
                "sequence": sequence,
                "qa_status": "not_computable",
                "reason": "no_explicit_alignment_measurement_for_route_sequence",
            })
            continue

        coordinates = alignment.get("coordinates")
        scheduled = route.get(
            "scheduledLengthM", route.get("scheduled_length_m")
        )
        if coordinates is None or scheduled is None:
            results.append({
                "sequence": sequence,
                "qa_status": "not_computable",
                "reason": (
                    "scheduled_length_or_matched_alignment_coordinates_missing"
                ),
            })
            continue

        qa = compute_route_length_qa(
            scheduled,
            coordinates,
            review_tolerance_m=review_tolerance_m,
            route_sequence=sequence,
            route_name=route.get("routeName", route.get("route_name")),
            a_end_site_id=route.get("aEndSiteId", route.get("a_end_site_id")),
            b_end_site_id=route.get("bEndSiteId", route.get("b_end_site_id")),
            alignment_name=alignment.get("name"),
            source_file=alignment.get("source_file"),
        )
        results.append(qa)

        delta = qa["absolute_difference_m"]
        if delta > 0:
            observations.append(
                "Route sequence {seq} ({a} to {b}): Visio scheduled length "
                "{scheduled:.2f} m; matched KMZ/KML geodesic length "
                "{geographic:.2f} m; absolute difference {delta:.2f} m. "
                "Retain both measurements.{review}".format(
                    seq=sequence,
                    a=qa.get("a_end_site_id") or "A-end",
                    b=qa.get("b_end_site_id") or "B-end",
                    scheduled=qa["scheduled_length_m"],
                    geographic=qa["geodesic_length_m"],
                    delta=delta,
                    review=(
                        " Review required under the configured tolerance."
                        if qa["review_required"] is True
                        else " Review threshold is not configured."
                        if qa["review_required"] is None
                        else " Difference is within the configured tolerance."
                    ),
                )
            )

    return {
        "routeLengthQA": results,
        "engineeringObservations": observations,
        "qa_source": "deterministic_geodesic_measurement",
        "alignment_association_policy": (
            "Alignment-to-route mapping must be supplied explicitly; this module "
            "does not infer or alter route topology."
        ),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input_json", type=Path)
    parser.add_argument("output_json", type=Path)
    parser.add_argument(
        "--review-tolerance-m", type=float, default=None,
        help="Configured absolute difference threshold in metres. Omit to leave review status unconfigured.",
    )
    args = parser.parse_args()

    try:
        source = json.loads(args.input_json.read_text(encoding="utf-8"))
        routes = source.get("routeUpdates", source.get("route_updates", []))
        alignment_map = source.get("alignmentBySequence", source.get("alignment_by_sequence", {}))
        normalized_map = {int(key): value for key, value in alignment_map.items()}
        result = compute_project_route_qa(
            routes,
            normalized_map,
            review_tolerance_m=args.review_tolerance_m,
        )
        args.output_json.parent.mkdir(parents=True, exist_ok=True)
        args.output_json.write_text(
            json.dumps(result, indent=2, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return 0
    except (OSError, json.JSONDecodeError, RouteQAError, TypeError, AttributeError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
