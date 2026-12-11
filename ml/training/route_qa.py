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
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path
from typing import Any

WGS84_A_M = 6_378_137.0
WGS84_F = 1.0 / 298.257223563
WGS84_B_M = (1.0 - WGS84_F) * WGS84_A_M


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


def wgs84_geodesic_distance_m(
    first: tuple[float, float],
    second: tuple[float, float],
) -> float:
    """WGS-84 ellipsoidal inverse geodesic distance for (lon, lat) points."""
    lon1, lat1 = map(math.radians, first)
    lon2, lat2 = map(math.radians, second)
    if first == second:
        return 0.0

    flattening = WGS84_F
    semi_major = WGS84_A_M
    semi_minor = WGS84_B_M
    reduced_lat_1 = math.atan((1.0 - flattening) * math.tan(lat1))
    reduced_lat_2 = math.atan((1.0 - flattening) * math.tan(lat2))
    sin_u1, cos_u1 = math.sin(reduced_lat_1), math.cos(reduced_lat_1)
    sin_u2, cos_u2 = math.sin(reduced_lat_2), math.cos(reduced_lat_2)
    longitude_difference = lon2 - lon1
    lam = longitude_difference

    for _ in range(200):
        sin_lam, cos_lam = math.sin(lam), math.cos(lam)
        sin_sigma = math.sqrt(
            (cos_u2 * sin_lam) ** 2
            + (cos_u1 * sin_u2 - sin_u1 * cos_u2 * cos_lam) ** 2
        )
        if sin_sigma == 0.0:
            return 0.0
        cos_sigma = sin_u1 * sin_u2 + cos_u1 * cos_u2 * cos_lam
        sigma = math.atan2(sin_sigma, cos_sigma)
        sin_alpha = cos_u1 * cos_u2 * sin_lam / sin_sigma
        cos_sq_alpha = 1.0 - sin_alpha * sin_alpha
        if cos_sq_alpha > 1e-15:
            cos_2_sigma_m = cos_sigma - (
                2.0 * sin_u1 * sin_u2 / cos_sq_alpha
            )
        else:
            cos_2_sigma_m = 0.0
        coefficient = (
            flattening / 16.0 * cos_sq_alpha
            * (4.0 + flattening * (4.0 - 3.0 * cos_sq_alpha))
        )
        previous_lam = lam
        lam = longitude_difference + (1.0 - coefficient) * flattening * sin_alpha * (
            sigma + coefficient * sin_sigma * (
                cos_2_sigma_m + coefficient * cos_sigma * (
                    -1.0 + 2.0 * cos_2_sigma_m * cos_2_sigma_m
                )
            )
        )
        if abs(lam - previous_lam) <= 1e-12:
            break
    else:
        raise RouteQAError(
            "WGS-84 inverse geodesic failed to converge for this coordinate pair."
        )

    u_sq = cos_sq_alpha * (
        semi_major * semi_major - semi_minor * semi_minor
    ) / (semi_minor * semi_minor)
    coeff_a = 1.0 + u_sq / 16384.0 * (
        4096.0 + u_sq * (-768.0 + u_sq * (320.0 - 175.0 * u_sq))
    )
    coeff_b = u_sq / 1024.0 * (
        256.0 + u_sq * (-128.0 + u_sq * (74.0 - 47.0 * u_sq))
    )
    delta_sigma = coeff_b * sin_sigma * (
        cos_2_sigma_m + coeff_b / 4.0 * (
            cos_sigma * (-1.0 + 2.0 * cos_2_sigma_m**2)
            - coeff_b / 6.0 * cos_2_sigma_m
            * (-3.0 + 4.0 * sin_sigma**2)
            * (-3.0 + 4.0 * cos_2_sigma_m**2)
        )
    )
    return semi_minor * coeff_a * (sigma - delta_sigma)


# Backwards-compatible function name; this now returns ellipsoidal WGS-84
# distance rather than the former spherical Haversine approximation.
def haversine_distance_m(
    first: tuple[float, float],
    second: tuple[float, float],
) -> float:
    return wgs84_geodesic_distance_m(first, second)

def polyline_length_m(coordinates: list[Any]) -> float:
    """Sum geodesic distances along one ordered LineString."""
    if not isinstance(coordinates, list) or len(coordinates) < 2:
        raise RouteQAError("a LineString requires at least two coordinates.")
    points = [_coordinate(value, index) for index, value in enumerate(coordinates)]
    return sum(
        wgs84_geodesic_distance_m(points[index - 1], points[index])
        for index in range(1, len(points))
    )


def _local_name(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _read_kml_document(source_file: Path) -> str:
    """Read a KML document directly or from a KMZ archive."""
    if source_file.suffix.casefold() == ".kml":
        return source_file.read_text(encoding="utf-8-sig")
    if source_file.suffix.casefold() != ".kmz":
        raise RouteQAError(
            f"unsupported geospatial source {source_file}; expected .kml or .kmz."
        )
    try:
        with zipfile.ZipFile(source_file) as archive:
            kml_names = [
                name for name in archive.namelist()
                if name.casefold().endswith(".kml")
            ]
            if not kml_names:
                raise RouteQAError(f"{source_file} contains no KML document.")
            preferred = [
                name for name in kml_names
                if Path(name).name.casefold() == "doc.kml"
            ]
            chosen = sorted(preferred or kml_names)[0]
            return archive.read(chosen).decode("utf-8-sig")
    except zipfile.BadZipFile as exc:
        raise RouteQAError(f"{source_file} is not a valid KMZ archive.") from exc


def extract_named_line_strings(
    source_file: str | Path,
    alignment_name: str,
) -> list[list[list[float]]]:
    """Extract exact-name LineString parts from a KML/KMZ Placemark.

    Returns separate line parts so disconnected geometries are not joined by
    an artificial segment. Duplicate matching Placemarks fail closed.
    """
    path = Path(source_file).expanduser()
    if not path.is_file():
        raise RouteQAError(f"geospatial source file does not exist: {path}")
    if not alignment_name or not alignment_name.strip():
        raise RouteQAError("alignment_name is required for exact KML feature matching.")

    try:
        root = ET.fromstring(_read_kml_document(path))
    except ET.ParseError as exc:
        raise RouteQAError(f"invalid KML XML in {path}: {exc}") from exc

    matches = []
    wanted_name = " ".join(alignment_name.split()).casefold()
    for placemark in root.iter():
        if _local_name(placemark.tag) != "Placemark":
            continue
        direct_names = [
            child.text or ""
            for child in placemark
            if _local_name(child.tag) == "name"
        ]
        candidate_name = " ".join((direct_names[0] if direct_names else "").split())
        if candidate_name.casefold() != wanted_name:
            continue

        parts = []
        for line in placemark.iter():
            if _local_name(line.tag) != "LineString":
                continue
            coordinate_node = next(
                (
                    child for child in line.iter()
                    if _local_name(child.tag) == "coordinates"
                ),
                None,
            )
            if coordinate_node is None or not (coordinate_node.text or "").strip():
                continue
            points = []
            for token in (coordinate_node.text or "").replace("\n", " ").split():
                fields = token.split(",")
                if len(fields) < 2:
                    raise RouteQAError(
                        f"invalid KML coordinate {token!r} in {path}."
                    )
                try:
                    points.append([float(fields[0]), float(fields[1])])
                except ValueError as exc:
                    raise RouteQAError(
                        f"non-numeric KML coordinate {token!r} in {path}."
                    ) from exc
            if len(points) >= 2:
                parts.append(points)
        if parts:
            matches.append(parts)

    if not matches:
        raise RouteQAError(
            f"no LineString Placemark named {alignment_name!r} found in {path}."
        )
    if len(matches) != 1:
        raise RouteQAError(
            f"multiple LineString Placemarks named {alignment_name!r} found in {path}; "
            "feature identity is ambiguous."
        )
    return matches[0]


def route_line_length_m(coordinates: list[Any]) -> float:
    """Calculate one continuous line or sum explicitly separate line parts."""
    if (
        isinstance(coordinates, list)
        and coordinates
        and isinstance(coordinates[0], (list, tuple))
        and coordinates[0]
        and isinstance(coordinates[0][0], (list, tuple))
    ):
        return sum(polyline_length_m(part) for part in coordinates)
    return polyline_length_m(coordinates)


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
    geographic = route_line_length_m(coordinates)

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

        coordinates = alignment.get(
            "coordinates", alignment.get("coordinate_parts")
        )
        if coordinates is None and alignment.get("source_file") and alignment.get("name"):
            coordinates = extract_named_line_strings(
                alignment["source_file"], str(alignment["name"])
            )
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
        for alignment in normalized_map.values():
            if isinstance(alignment, dict) and alignment.get("source_file"):
                source_path = Path(str(alignment["source_file"])).expanduser()
                if not source_path.is_absolute():
                    alignment["source_file"] = str(
                        (args.input_json.parent / source_path).resolve()
                    )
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
