import unittest

from route_evidence import audit_target_evidence, normalize_route_evidence


class RouteEvidenceNormalizationTests(unittest.TestCase):
    def test_explicit_direction_and_ambiguous_sequence_are_distinguished(self):
        prompt = {
            "project_id": "ebedei_obiaruku_amai_kwale",
            "source_evidence": {
                "visio_route_schedules": [
                    {
                        "drawing": "Obiaruku.vsdx",
                        "text": [
                            "T2778 TO T2678",
                            "Obiaruku",
                            "T2678 – T2664 – T2649",
                        ],
                    }
                ],
                "geographic_sources": {
                    "named_site_ids": ["T2678", "T2666", "T2649"],
                    "alignments": [
                        {"name": "Abraka 1", "source_file": "Ebedei.kmz"},
                    ],
                },
            },
            "alignment_source_evidence": [
                {"alignment": "Abraka 1", "source_file": "Ebedei.kmz"},
            ],
        }

        result = normalize_route_evidence(prompt)
        schedule = result["visio_schedules"][0]

        self.assertEqual(
            schedule["explicit_directed_pairs"][0]["a_end_site_id"],
            "T2778",
        )
        self.assertEqual(
            schedule["explicit_directed_pairs"][0]["b_end_site_id"],
            "T2678",
        )
        self.assertEqual(
            schedule["ordered_multi_site_sequences"][0]["site_ids_in_source_order"],
            ["T2678", "T2664", "T2649"],
        )
        self.assertIn(
            "T2778",
            result["site_id_coverage"]["schedule_ids_not_named_in_geographic_sources"],
        )
        self.assertEqual(
            result["geographic_alignments"][0]["association_status"],
            "unresolved_no_explicit_endpoint_pair",
        )
        self.assertEqual(
            schedule["text_fragments_in_source_order"][1]["source_text"],
            "Obiaruku",
        )

    def test_nested_explicit_endpoint_pair_is_preserved(self):
        prompt = {
            "source_evidence": {
                "geographic_sources": {
                    "alignments": [
                        {
                            "name": "Abraka 2A",
                            "source_file": "Amai.kmz",
                            "endpoint": {
                                "aEnd": "T2678",
                                "bEnd": "T2664",
                            },
                        }
                    ]
                }
            }
        }

        result = normalize_route_evidence(prompt)
        alignment = result["geographic_alignments"][0]

        self.assertEqual(
            alignment["explicit_endpoint_pair"],
            {"a_end_site_id": "T2678", "b_end_site_id": "T2664"},
        )
        self.assertEqual(
            alignment["association_status"],
            "explicit_endpoint_pair_in_source",
        )

    def test_no_alignment_pair_is_invented_from_name_or_filename(self):
        prompt = {
            "source_evidence": {
                "geographic_sources": {
                    "alignments": [
                        {"name": "Abraka 2B", "source_file": "T2664 Amai.kmz"}
                    ]
                }
            }
        }
        result = normalize_route_evidence(prompt)
        self.assertIsNone(result["geographic_alignments"][0]["explicit_endpoint_pair"])



    def test_structured_schedule_rows_and_filename_aliases_are_preserved(self):
        prompt = {
            "project_id": "sample",
            "source_evidence": {
                "visio_route_schedules": [{
                    "drawing": "Route.vsdx",
                    "route_name": "Market Road",
                    "scheduled_length_m": 4000,
                    "schedule_rows": [
                        {"row_index": 1, "text": "AN0001"},
                        {"row_index": 2, "text": "AN0002"},
                    ],
                }],
                "geographic_sources": {
                    "alignments": [{
                        "name": "Market alignment",
                        "filename": "Market.kmz",
                        "endpoint": {"aEnd": "AN0001", "bEnd": "AN0002"},
                    }],
                },
            },
        }
        result = normalize_route_evidence(prompt)
        schedule = result["visio_schedules"][0]
        alignment = result["geographic_alignments"][0]

        self.assertEqual(
            schedule["site_ids_in_source_appearance_order"],
            ["AN0001", "AN0002"],
        )
        self.assertEqual(
            schedule["adjacent_site_pair_candidates"][0]["direction_status"],
            "source_appearance_order_only",
        )
        self.assertEqual(schedule["route_name_field"], "Market Road")
        self.assertEqual(schedule["scheduled_length_field_m"], 4000)
        self.assertEqual(alignment["source_file"], "Market.kmz")
        self.assertEqual(
            alignment["association_status"],
            "explicit_endpoint_pair_in_source",
        )

    def test_target_support_audit_separates_source_facts_from_derived_qa(self):
        prompt = {
            "project_id": "sample",
            "source_evidence": {
                "visio_route_schedules": [{
                    "text": ["AN0001 TO AN0002", "Market Road", "4000"],
                }],
                "geographic_sources": {
                    "alignments": [{
                        "name": "Market alignment",
                        "source_file": "Market.kmz",
                        "endpoint": {"aEnd": "AN0001", "bEnd": "AN0002"},
                    }],
                },
            },
        }
        target = {
            "nodeDesigns": [
                {"nodeId": "AN0001", "sequence": 1, "routeRole": "origin"},
                {"nodeId": "AN0002", "sequence": 2, "routeRole": "destination"},
            ],
            "intermediateSites": [],
            "routeUpdates": [{
                "sequence": 1,
                "aEndSiteId": "AN0001",
                "bEndSiteId": "AN0002",
                "routeName": "Market Road",
                "scheduledLengthM": 4000,
                "lengthReviewRequired": True,
                "roadAlignmentRefs": [
                    {"name": "Market alignment", "source_file": "Market.kmz"}
                ],
            }],
            "engineeringObservations": ["Calculated geographic discrepancy."],
        }

        audit = audit_target_evidence(prompt, target)
        self.assertTrue(audit["complete"], audit)
        self.assertTrue(audit["derived_qa_excluded_from_model"]["length_review_flags"])
        self.assertTrue(
            audit["model_target_fields"]["routeUpdates"][0]["directed_pair_present"]
        )



    def test_alignment_must_match_the_route_endpoint_pair(self):
        prompt = {
            "source_evidence": {
                "visio_route_schedules": [{
                    "text": ["AN0001 TO AN0002", "Market Road", "4000"],
                }],
                "geographic_sources": {
                    "alignments": [{
                        "name": "Market alignment",
                        "source_file": "Market.kmz",
                        "endpoint": {"aEnd": "AN0001", "bEnd": "AN0003"},
                    }],
                },
            },
        }
        target = {
            "nodeDesigns": [
                {"nodeId": "AN0001"},
                {"nodeId": "AN0002"},
            ],
            "routeUpdates": [{
                "sequence": 1,
                "aEndSiteId": "AN0001",
                "bEndSiteId": "AN0002",
                "routeName": "Market Road",
                "scheduledLengthM": 4000,
                "roadAlignmentRefs": [
                    {"name": "Market alignment", "source_file": "Market.kmz"}
                ],
            }],
        }

        audit = audit_target_evidence(prompt, target)
        ref = audit["model_target_fields"]["routeUpdates"][0]["alignment_refs"][0]
        self.assertFalse(ref["association_exact_for_route"])
        self.assertEqual(
            ref["association_status"],
            "unresolved_or_mismatched_endpoint_pair",
        )
        self.assertFalse(audit["complete"])


if __name__ == "__main__":
    unittest.main()
