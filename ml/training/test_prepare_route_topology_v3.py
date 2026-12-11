import unittest

from prepare_route_topology_v3 import _separate_deterministic_qa


class DeterministicQASupervisionTests(unittest.TestCase):
    def test_qa_fields_are_separated_but_scheduled_length_is_retained(self):
        target = {
            "nodeDesigns": [{"nodeId": "AN0001"}],
            "routeUpdates": [{
                "sequence": 1,
                "scheduledLengthM": 4000,
                "lengthReviewRequired": True,
                "geodesicLengthM": 3500.5,
                "lengthDifferenceM": 499.5,
                "routeName": "Market Road",
            }],
            "engineeringObservations": ["Review the scheduled/geographic difference."],
        }

        qa = _separate_deterministic_qa(target)

        self.assertEqual(target["routeUpdates"][0]["scheduledLengthM"], 4000)
        self.assertNotIn("lengthReviewRequired", target["routeUpdates"][0])
        self.assertNotIn("geodesicLengthM", target["routeUpdates"][0])
        self.assertNotIn("engineeringObservations", target)
        self.assertTrue(qa["route_updates"][0]["fields"]["lengthReviewRequired"])
        self.assertEqual(
            qa["engineeringObservations"],
            ["Review the scheduled/geographic difference."],
        )

    def test_qa_separation_accepts_targets_without_qa_labels(self):
        target = {"routeUpdates": [{"sequence": 1, "scheduledLengthM": 1000}]}
        self.assertEqual(_separate_deterministic_qa(target), {})


if __name__ == "__main__":
    unittest.main()
