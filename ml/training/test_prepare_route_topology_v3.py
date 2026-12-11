import unittest

from prepare_route_topology_v3 import _separate_deterministic_qa, _target_errors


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
            "engineeringObservations": [
                "Review the scheduled/geographic difference.",
                "Check Visio route ordering against the source alignment versions.",
            ],
        }

        qa = _separate_deterministic_qa(target)

        self.assertEqual(target["routeUpdates"][0]["scheduledLengthM"], 4000)
        self.assertNotIn("lengthReviewRequired", target["routeUpdates"][0])
        self.assertNotIn("geodesicLengthM", target["routeUpdates"][0])
        self.assertEqual(
            target["engineeringObservations"],
            ["Check Visio route ordering against the source alignment versions."],
        )
        self.assertTrue(qa["route_updates"][0]["fields"]["lengthReviewRequired"])
        self.assertEqual(
            qa["engineeringObservations"],
            ["Review the scheduled/geographic difference."],
        )
        self.assertEqual(
            target["engineeringObservations"],
            ["Check Visio route ordering against the source alignment versions."],
        )

    def test_qa_separation_accepts_targets_without_qa_labels(self):
        target = {"routeUpdates": [{"sequence": 1, "scheduledLengthM": 1000}]}
        self.assertEqual(_separate_deterministic_qa(target), {})



    @staticmethod
    def _target(pair_id="route-sample-full_topology"):
        sites = ["AN0001", "AN0002", "AN0003"]
        return {
            "nodeDesigns": [
                {
                    "nodeId": site,
                    "sequence": index,
                    "routeRole": (
                        "origin" if index == 1 else
                        "destination" if index == len(sites) else
                        "intermediate"
                    ),
                }
                for index, site in enumerate(sites, 1)
            ],
            "intermediateSites": ["AN0002"],
            "routeUpdates": [
                {
                    "sequence": sequence,
                    "aEndSiteId": sites[sequence - 1],
                    "bEndSiteId": sites[sequence],
                    "scheduledLengthM": 1000 * sequence,
                    "roadAlignmentRefs": [
                        {"name": f"Alignment {sequence}", "source_file": "route.kmz"}
                    ],
                }
                for sequence in ([1, 2] if pair_id.endswith("full_topology") else [1])
            ],
        }

    def test_full_topology_requires_every_adjacent_segment(self):
        target = self._target()
        target["routeUpdates"].pop()
        errors = _target_errors(target, "route-sample-full_topology")
        self.assertTrue(any("required sequence set" in error for error in errors))

    def test_segment_example_requires_only_its_declared_segment(self):
        target = self._target("route-sample-segment_02")
        target["routeUpdates"][0]["sequence"] = 2
        target["routeUpdates"][0]["aEndSiteId"] = "AN0002"
        target["routeUpdates"][0]["bEndSiteId"] = "AN0003"
        errors = _target_errors(target, "route-sample-segment_02")
        self.assertFalse(any("required sequence set" in error for error in errors))

    def test_node_sequence_is_mandatory(self):
        target = self._target()
        target["nodeDesigns"][1].pop("sequence")
        errors = _target_errors(target, "route-sample-full_topology")
        self.assertTrue(any("sequence is" in error for error in errors))

    def test_scheduled_length_is_mandatory_for_each_target_route(self):
        target = self._target()
        target["routeUpdates"][0].pop("scheduledLengthM")
        errors = _target_errors(target, "route-sample-full_topology")
        self.assertTrue(any("missing its Visio scheduled length" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
