import unittest
import tempfile
import zipfile
from pathlib import Path

from route_qa import (
    RouteQAError,
    compute_project_route_qa,
    compute_route_length_qa,
    polyline_length_m,
    extract_named_line_strings,
)


class RouteLengthQATests(unittest.TestCase):
    def test_wgs84_equatorial_polyline_length_is_deterministic(self):
        length = polyline_length_m([[0.0, 0.0], [1.0, 0.0]])
        self.assertAlmostEqual(length, 111319.49, delta=0.02)

    def test_wgs84_meridional_distance_uses_ellipsoid(self):
        length = polyline_length_m([[0.0, 0.0], [0.0, 1.0]])
        self.assertAlmostEqual(length, 110574.39, delta=0.02)

    def test_wgs84_distance_is_symmetric(self):
        from route_qa import wgs84_geodesic_distance_m
        forward = wgs84_geodesic_distance_m((6.2, 5.8), (6.1, 5.7))
        reverse = wgs84_geodesic_distance_m((6.1, 5.7), (6.2, 5.8))
        self.assertAlmostEqual(forward, reverse, delta=1e-6)

    def test_review_flag_uses_explicit_tolerance(self):
        result = compute_route_length_qa(
            1000,
            [[0.0, 0.0], [0.008, 0.0]],
            review_tolerance_m=50,
            route_sequence=1,
        )
        self.assertGreater(result["absolute_difference_m"], 50)
        self.assertTrue(result["review_required"])
        self.assertEqual(result["review_status"], "review_required")

    def test_no_tolerance_does_not_invent_review_policy(self):
        result = compute_route_length_qa(
            1000,
            [[0.0, 0.0], [0.008, 0.0]],
        )
        self.assertIsNone(result["review_required"])
        self.assertEqual(result["review_status"], "threshold_not_configured")

    def test_project_qa_requires_explicit_alignment_mapping(self):
        result = compute_project_route_qa(
            [{
                "sequence": 1,
                "aEndSiteId": "AN0001",
                "bEndSiteId": "AN0002",
                "scheduledLengthM": 1000,
            }],
            {
                1: {
                    "name": "Market alignment",
                    "source_file": "Market.kmz",
                    "coordinates": [[0.0, 0.0], [0.008, 0.0]],
                }
            },
            review_tolerance_m=20,
        )
        self.assertEqual(result["routeLengthQA"][0]["alignment_name"], "Market alignment")
        self.assertGreater(result["routeLengthQA"][0]["geodesic_length_m"], 800)
        self.assertEqual(len(result["engineeringObservations"]), 1)

        missing = compute_project_route_qa(
            [{"sequence": 1, "scheduledLengthM": 1000}],
            {},
        )
        self.assertEqual(missing["routeLengthQA"][0]["qa_status"], "not_computable")
        self.assertEqual(missing["engineeringObservations"], [])

    def test_invalid_coordinates_fail_closed(self):
        with self.assertRaises(RouteQAError):
            polyline_length_m([[181.0, 0.0], [182.0, 0.0]])



    def test_named_kml_line_is_loaded_from_source_file(self):
        kml = """<?xml version="1.0" encoding="UTF-8"?>
        <kml xmlns="http://www.opengis.net/kml/2.2">
          <Document><Placemark><name>Abraka 1</name><LineString>
            <coordinates>6.2,5.8,0 6.1,5.7,0</coordinates>
          </LineString></Placemark></Document>
        </kml>"""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "route.kml"
            path.write_text(kml, encoding="utf-8")
            parts = extract_named_line_strings(path, "Abraka 1")
            self.assertEqual(len(parts), 1)
            self.assertEqual(parts[0][0], [6.2, 5.8])

            result = compute_project_route_qa(
                [{
                    "sequence": 1,
                    "aEndSiteId": "T2778",
                    "bEndSiteId": "T2678",
                    "scheduledLengthM": 10400,
                }],
                {1: {"name": "Abraka 1", "source_file": str(path)}},
            )
            self.assertIn("geodesic_length_m", result["routeLengthQA"][0])

    def test_named_kmz_line_is_loaded_from_archive(self):
        kml = """<kml xmlns="http://www.opengis.net/kml/2.2">
        <Document><Placemark><name>Abraka 2A</name><LineString>
        <coordinates>6.15,5.84,0 6.20,5.75,0</coordinates>
        </LineString></Placemark></Document></kml>"""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "alignment.kmz"
            with zipfile.ZipFile(path, "w") as archive:
                archive.writestr("doc.kml", kml)
            parts = extract_named_line_strings(path, "Abraka 2A")
            self.assertEqual(len(parts), 1)
            self.assertEqual(parts[0][0], [6.15, 5.84])

    def test_duplicate_named_kml_features_fail_closed(self):
        kml = """<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
        <Placemark><name>Same</name><LineString><coordinates>0,0 1,0</coordinates></LineString></Placemark>
        <Placemark><name>Same</name><LineString><coordinates>0,0 0,1</coordinates></LineString></Placemark>
        </Document></kml>"""
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "duplicate.kml"
            path.write_text(kml, encoding="utf-8")
            with self.assertRaises(RouteQAError):
                extract_named_line_strings(path, "Same")


if __name__ == "__main__":
    unittest.main()
