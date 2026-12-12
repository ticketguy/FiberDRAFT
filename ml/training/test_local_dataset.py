import json
import tempfile
import unittest
from pathlib import Path

from local_dataset import read_messages_jsonl, validate_project_split_isolation


def make_row(project_id: str, pair_id: str) -> dict:
    target = {
        "nodeDesigns": [
            {"siteId": "IMO01", "sequence": 1, "routeRole": "origin"},
            {"siteId": "IMO02", "sequence": 2, "routeRole": "destination"},
        ],
        "intermediateSites": [],
        "routeUpdates": [
            {
                "sequence": 1,
                "aEndSiteId": "IMO01",
                "bEndSiteId": "IMO02",
                "routeName": "Main Road",
                "scheduledLengthM": 1250,
                "roadAlignmentRefs": [{"name": "Main Road", "source_file": "route.kmz"}],
            }
        ],
    }
    prompt = {
        "task_type": "hld_to_lld",
        "project_id": project_id,
        "source_evidence": {"source_files": ["route.kmz"]},
    }
    return {
        "messages": [
            {"role": "user", "content": json.dumps(prompt)},
            {"role": "assistant", "content": json.dumps(target)},
        ],
        "metadata": {
            "pair_id": pair_id,
            "project_id": project_id,
            "task_type": "hld_to_lld",
            "approval_status": "approved",
            "source_evidence_complete": True,
        },
    }


def make_full_engineering_row(task_type: str, project_id: str = "project-full") -> dict:
    targets = {
        "full_project_package": {"engineeringPackage": {"meta": {}, "routes": [], "sites": [], "nodes": [], "crossings": [], "landmarks": [], "polyline": [[5.0, 7.0]]}},
        "project_profile": {"meta": {"projectTitle": "Test"}},
        "asset_schedule": {"routes": [], "sites": [], "nodes": [], "crossings": [], "landmarks": [], "tracedRoads": []},
        "route_geometry": {"polyline": [[5.0, 7.0], [5.1, 7.1]], "routeGeometries": [{"points": [[5.0, 7.0], [5.1, 7.1]]}]},
        "cad_sheet_layout": {"sheetDescriptors": [], "sheetSceneGraphDocument": {"sheets": []}},
        "cable_drum_plan": {"cableDrumPlan": {"drums": [], "nodeAllocations": [], "totalCableMeters": 0}},
        "network_topology_analysis": {"networkTopologyReport": {"junctions": [], "spliceSchedule": [], "linkBudgets": []}},
        "boq_generation": {"boqReport": {"items": []}},
        "engineering_qa": {"validationReport": {"checks": []}, "qaIssues": []},
    }
    prompt = {"task_type": task_type, "instruction": "Create the requested FiberDraft engineering output.", "input": {}}
    return {
        "messages": [
            {"role": "user", "content": json.dumps(prompt)},
            {"role": "assistant", "content": json.dumps(targets[task_type])},
        ],
        "metadata": {
            "pair_id": project_id + "-" + task_type,
            "project_id": project_id,
            "task_type": task_type,
            "approval_status": "approved",
            "source_evidence_complete": True,
        },
    }


class LocalDatasetTests(unittest.TestCase):
    def test_reads_approved_source_backed_chat_jsonl(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "train.jsonl"
            path.write_text(json.dumps(make_row("project-a", "pair-a")) + "\n", encoding="utf-8")
            rows = read_messages_jsonl(path)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["metadata"]["task_type"], "hld_to_lld")

    def test_rejects_unapproved_target(self):
        row = make_row("project-a", "pair-a")
        row["metadata"]["approval_status"] = "candidate"
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "candidate.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "only engineer-approved"):
                read_messages_jsonl(path)

    def test_rejects_incomplete_source_evidence(self):
        row = make_row("project-a", "pair-a")
        row["metadata"]["source_evidence_complete"] = False
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "incomplete.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "source_evidence_complete"):
                read_messages_jsonl(path)

    def test_rejects_geometry_in_model_target(self):
        row = make_row("project-a", "pair-a")
        target = json.loads(row["messages"][-1]["content"])
        target["nodeDesigns"][0]["lat"] = 5.2
        row["messages"][-1]["content"] = json.dumps(target)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "geometry.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "geometry/coordinate"):
                read_messages_jsonl(path)


    def test_accepts_all_full_engineering_task_contracts(self):
        task_types = (
            "full_project_package", "project_profile", "asset_schedule", "route_geometry",
            "cad_sheet_layout", "cable_drum_plan", "network_topology_analysis",
            "boq_generation", "engineering_qa",
        )
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "full-engineering.jsonl"
            rows = [
                make_full_engineering_row(task_type, f"project-{index}")
                for index, task_type in enumerate(task_types)
            ]
            path.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
            loaded = read_messages_jsonl(path)
        self.assertEqual(len(loaded), len(task_types))
        self.assertEqual({row["metadata"]["task_type"] for row in loaded}, set(task_types))

    def test_allows_supervised_geometry_for_geometry_tasks(self):
        row = make_full_engineering_row("route_geometry")
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "route-geometry.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            loaded = read_messages_jsonl(path)
        self.assertEqual(len(loaded), 1)

    def test_still_rejects_geometry_for_non_geometry_tasks(self):
        row = make_full_engineering_row("project_profile")
        target = json.loads(row["messages"][-1]["content"])
        target["meta"]["lat"] = 5.2
        row["messages"][-1]["content"] = json.dumps(target)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "profile-geometry.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "geometry/coordinate"):
                read_messages_jsonl(path)

    def test_rejects_task_type_prompt_metadata_mismatch(self):
        row = make_full_engineering_row("boq_generation")
        prompt = json.loads(row["messages"][0]["content"])
        prompt["task_type"] = "project_profile"
        row["messages"][0]["content"] = json.dumps(prompt)
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "wrong-task.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "task_type must match"):
                read_messages_jsonl(path)

    def test_rejects_project_leakage_between_splits(self):
        train = [make_row("project-shared", "pair-a")]
        validation = [make_row("project-shared", "pair-b")]
        with self.assertRaisesRegex(ValueError, "Project leakage"):
            validate_project_split_isolation({"train": train, "validation": validation, "test": []})

    def test_rejects_duplicate_pair_ids_across_splits(self):
        train = [make_row("project-a", "pair-shared")]
        test = [make_row("project-b", "pair-shared")]
        with self.assertRaisesRegex(ValueError, "Duplicate pair_id"):
            validate_project_split_isolation({"train": train, "validation": [], "test": test})

    def test_accepts_distinct_project_splits(self):
        counts = validate_project_split_isolation({
            "train": [make_row("project-a", "pair-a")],
            "validation": [make_row("project-b", "pair-b")],
            "test": [make_row("project-c", "pair-c")],
        })
        self.assertEqual(counts, {"train": 1, "validation": 1, "test": 1})


if __name__ == "__main__":
    unittest.main()
