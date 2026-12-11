import unittest

from evaluate_engineering import score_example


def make_reference():
    sites = ["T2778", "T2678", "T2664", "T2649"]
    roles = ["origin", "intermediate", "intermediate", "destination"]
    nodes = [
        {"nodeId": site, "routeRole": role, "sequence": index}
        for index, (site, role) in enumerate(zip(sites, roles), 1)
    ]
    routes = [
        {
            "sequence": 1,
            "aEndSiteId": "T2778",
            "bEndSiteId": "T2678",
            "routeName": "Obiaruku",
            "scheduledLengthM": 10400,
            "lengthReviewRequired": True,
            "roadAlignmentRefs": [
                {"name": "Abraka 1", "source_file": "Ebedei.kmz"}
            ],
        },
        {
            "sequence": 2,
            "aEndSiteId": "T2678",
            "bEndSiteId": "T2664",
            "routeName": "Amai Village / Amai Road",
            "scheduledLengthM": 12895,
            "lengthReviewRequired": True,
            "roadAlignmentRefs": [
                {"name": "Abraka 2A", "source_file": "Amai.kmz"}
            ],
        },
        {
            "sequence": 3,
            "aEndSiteId": "T2664",
            "bEndSiteId": "T2649",
            "routeName": "Ushie Village",
            "scheduledLengthM": 36256,
            "lengthReviewRequired": True,
            "roadAlignmentRefs": [
                {"name": "Abraka 2B", "source_file": "Amai.kmz"}
            ],
        },
    ]
    observations = [
        "Preserve scheduled/geographic discrepancy for T2778 to T2678.",
        "Preserve scheduled/geographic discrepancy for T2678 to T2664.",
        "Preserve scheduled/geographic discrepancy for T2664 to T2649.",
    ]
    return {
        "nodeDesigns": nodes,
        "intermediateSites": ["T2678", "T2664"],
        "routeUpdates": routes,
        "engineeringObservations": observations,
    }


class EngineeringEvaluatorTests(unittest.TestCase):
    def test_exact_engineering_response_passes(self):
        reference = make_reference()
        result = score_example(reference, reference)
        self.assertTrue(result["engineering_pass"])
        self.assertTrue(result["node_order_exact"])
        self.assertTrue(result["intermediate_sites_exact"])
        self.assertEqual(result["route_endpoint_accuracy"], 1.0)
        self.assertEqual(result["alignment_reference_accuracy"], 1.0)

    def test_missing_origin_and_segment_fails(self):
        reference = make_reference()
        prediction = {
            **reference,
            "nodeDesigns": reference["nodeDesigns"][1:],
            "intermediateSites": ["T2664"],
            "routeUpdates": reference["routeUpdates"][1:],
        }
        result = score_example(prediction, reference)
        self.assertFalse(result["engineering_pass"])
        self.assertFalse(result["node_order_exact"])
        self.assertFalse(result["intermediate_sites_exact"])
        self.assertLess(result["route_endpoint_accuracy"], 1.0)

    def test_geometry_output_fails_contract(self):
        reference = make_reference()
        prediction = {
            **reference,
            "generatedGeometry": {"coordinates": [[0.0, 0.0]]},
        }
        result = score_example(prediction, reference)
        self.assertFalse(result["contract_shape_valid"])
        self.assertTrue(result["geometry_violation"])
        self.assertFalse(result["engineering_pass"])

    def test_wrong_node_role_fails(self):
        reference = make_reference()
        prediction = {
            **reference,
            "nodeDesigns": [dict(node) for node in reference["nodeDesigns"]],
        }
        prediction["nodeDesigns"][-1]["routeRole"] = "intermediate"
        result = score_example(prediction, reference)
        self.assertLess(result["node_role_accuracy"], 1.0)
        self.assertFalse(result["engineering_pass"])

    def test_missing_length_and_alignment_fail(self):
        reference = make_reference()
        prediction = json_clone(reference)
        prediction["routeUpdates"][1].pop("scheduledLengthM")
        prediction["routeUpdates"][1]["roadAlignmentRefs"] = [
            {"endpoint_name": "T2678", "sourceFile": "Amai.kmz"}
        ]
        result = score_example(prediction, reference)
        self.assertLess(result["scheduled_length_accuracy"], 1.0)
        self.assertLess(result["alignment_reference_accuracy"], 1.0)
        self.assertFalse(result["engineering_pass"])


def json_clone(value):
    import json
    return json.loads(json.dumps(value))



    def test_deterministic_qa_does_not_fail_model_engineering_pass(self):
        reference = make_reference()
        prediction = json_clone(reference)
        prediction.pop("engineeringObservations")
        for route in prediction["routeUpdates"]:
            route.pop("lengthReviewRequired")
        result = score_example(prediction, reference)

        self.assertTrue(result["model_prediction_pass"])
        self.assertTrue(result["engineering_pass"])
        self.assertFalse(result["derived_qa_scored_as_model_output"])
        self.assertFalse(result["engineering_observations_exact"])

    def test_node_sequences_are_compared_by_site_identity(self):
        reference = make_reference()
        prediction = json_clone(reference)
        prediction["nodeDesigns"][0]["sequence"] = 2
        prediction["nodeDesigns"][1]["sequence"] = 1
        result = score_example(prediction, reference)

        self.assertTrue(result["node_order_exact"])
        self.assertLess(result["node_sequence_accuracy"], 1.0)


if __name__ == "__main__":
    unittest.main()
