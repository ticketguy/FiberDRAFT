import json
import tempfile
import unittest
from pathlib import Path

from local_dataset import read_messages_jsonl, validate_project_split_isolation


def make_route_row(project_id: str = "project-route", pair_id: str = "pair-route") -> dict:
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
            "approved_by": "OSP Engineer",
            "approved_at": "2026-12-13T00:00:00Z",
            "source_evidence_complete": True,
            "source_artifact_roles": ["design_input", "survey_evidence"],
        },
    }


def make_planning_row(task_type: str, project_id: str = "project-full") -> dict:
    targets = {
        "project_profile": {
            "profile": {"stage": "LLD", "region": "Imo", "fibreCode": "IMO305"}
        },
        "route_topology_plan": {
            "routes": [
                {
                    "routeId": "route-1",
                    "routeName": "Main Road",
                    "aEndSiteId": "IMO01",
                    "bEndSiteId": "IMO02",
                    "cableType": "GYFTY 96F G.652D",
                }
            ]
        },
        "asset_design_plan": {
            "sites": [{"siteId": "IMO01", "role": "A-END"}],
            "nodes": [{"id": "HH01", "nodeType": "HANDHOLE", "isJointBox": False}],
            "crossings": [],
            "landmarks": [],
        },
        "sheet_composition_plan": {
            "sheetDescriptors": [
                {"sheetNumber": 1, "kind": "cover", "title": "Project Cover"},
                {"sheetNumber": 2, "kind": "legend", "title": "Symbol Legend"},
                {"sheetNumber": 3, "kind": "hld-map", "title": "Geographical Overview"},
            ]
        },
    }
    prompt = {
        "schema": "fibredraft.full_engineering_task_prompt.v2",
        "task_type": task_type,
        "instruction": "Return an approved OSP planning interpretation.",
        "source_artifacts": [{"id": "source-artifact", "name": "HLD.kmz", "artifactRole": "design_input"}],
    }
    return {
        "messages": [
            {"role": "user", "content": json.dumps(prompt)},
            {"role": "assistant", "content": json.dumps(targets[task_type])},
        ],
        "metadata": {
            "pair_id": project_id + "-" + task_type,
            "project_id": project_id,
            "task_type": task_type,
            "dataset_version": "full_engineering_workflow_v2",
            "approval_status": "approved",
            "approved_by": "OSP Engineer",
            "approved_at": "2026-12-13T00:00:00Z",
            "reviewed_task_scope": True,
            "source_evidence_complete": True,
            "source_artifact_ids": ["source-artifact"],
            "target_artifact_ids": ["target-artifact"],
            "source_artifact_roles": ["design_input"],
            "target_artifact_roles": ["design_output"],
            "target_input_leakage_check": "passed",
            "source_artifact_manifest": [
                {"artifact_id": "source-artifact", "filename": "HLD.kmz", "sha256": "source-hash"}
            ],
            "target_artifact_manifest": [
                {"artifact_id": "target-artifact", "filename": "LLD.vsdx", "sha256": "target-hash"}
            ],
        },
    }


class LocalDatasetTests(unittest.TestCase):
    def _write_rows(self, rows: list[dict], filename: str = "dataset.jsonl") -> Path:
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name) / filename
        path.write_text("\n".join(json.dumps(row) for row in rows) + "\n", encoding="utf-8")
        return path

    def test_reads_approved_source_backed_route_topology_chat_jsonl(self):
        rows = read_messages_jsonl(self._write_rows([make_route_row()]))
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["metadata"]["task_type"], "hld_to_lld")

    def test_rejects_unapproved_candidate(self):
        row = make_route_row()
        row["metadata"]["approval_status"] = "candidate"
        with self.assertRaisesRegex(ValueError, "only engineer-approved"):
            read_messages_jsonl(self._write_rows([row]))

    def test_rejects_incomplete_source_evidence(self):
        row = make_route_row()
        row["metadata"]["source_evidence_complete"] = False
        with self.assertRaisesRegex(ValueError, "source_evidence_complete"):
            read_messages_jsonl(self._write_rows([row]))

    def test_rejects_output_artifact_as_model_input(self):
        row = make_route_row()
        row["metadata"]["source_artifact_roles"] = ["design_output"]
        with self.assertRaisesRegex(ValueError, "output or unassigned"):
            read_messages_jsonl(self._write_rows([row]))

    def test_accepts_all_v2_planning_task_contracts(self):
        task_types = (
            "project_profile", "route_topology_plan", "asset_design_plan", "sheet_composition_plan"
        )
        rows = [make_planning_row(task_type, f"project-{index}") for index, task_type in enumerate(task_types)]
        loaded = read_messages_jsonl(self._write_rows(rows))
        self.assertEqual(len(loaded), len(task_types))
        self.assertEqual({row["metadata"]["task_type"] for row in loaded}, set(task_types))

    def test_rejects_empty_placeholder_targets(self):
        row = make_planning_row("route_topology_plan")
        row["messages"][-1]["content"] = json.dumps({"routes": []})
        with self.assertRaisesRegex(ValueError, "at least one route"):
            read_messages_jsonl(self._write_rows([row]))

    def test_rejects_deterministic_numeric_targets(self):
        row = make_planning_row("route_topology_plan")
        target = json.loads(row["messages"][-1]["content"])
        target["totalCableMeters"] = 1234
        row["messages"][-1]["content"] = json.dumps(target)
        with self.assertRaisesRegex(ValueError, "deterministic geometry/calculation fields"):
            read_messages_jsonl(self._write_rows([row]))

    def test_rejects_target_file_reference_leakage_into_prompt(self):
        row = make_planning_row("project_profile")
        prompt = json.loads(row["messages"][0]["content"])
        prompt["source_artifacts"].append({"filename": "LLD.vsdx"})
        row["messages"][0]["content"] = json.dumps(prompt)
        with self.assertRaisesRegex(ValueError, "design-output artifact reference leaked"):
            read_messages_jsonl(self._write_rows([row]))

    def test_rejects_same_artifact_as_input_and_target(self):
        row = make_planning_row("asset_design_plan")
        row["metadata"]["target_artifact_ids"] = ["source-artifact"]
        with self.assertRaisesRegex(ValueError, "source/target artifact leakage"):
            read_messages_jsonl(self._write_rows([row]))

    def test_rejects_prompt_task_type_metadata_mismatch(self):
        row = make_planning_row("sheet_composition_plan")
        prompt = json.loads(row["messages"][0]["content"])
        prompt["task_type"] = "project_profile"
        row["messages"][0]["content"] = json.dumps(prompt)
        with self.assertRaisesRegex(ValueError, "prompt task_type must match"):
            read_messages_jsonl(self._write_rows([row]))

    def test_rejects_project_leakage_between_splits(self):
        train = [make_route_row("project-shared", "pair-a")]
        validation = [make_route_row("project-shared", "pair-b")]
        with self.assertRaisesRegex(ValueError, "Project leakage"):
            validate_project_split_isolation({"train": train, "validation": validation, "test": []})

    def test_rejects_duplicate_pair_ids_across_splits(self):
        train = [make_route_row("project-a", "pair-shared")]
        test = [make_route_row("project-b", "pair-shared")]
        with self.assertRaisesRegex(ValueError, "Duplicate pair_id"):
            validate_project_split_isolation({"train": train, "validation": [], "test": test})

    def test_rejects_output_artifact_used_as_multimodal_source_image(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            media = root / "media" / "visual-project"
            media.mkdir(parents=True)
            (media / "output.png").write_bytes(b"output-page")
            row = make_planning_row("project_profile", "visual-project-output-leak")
            prompt = json.loads(row["messages"][0]["content"])
            row["messages"][0]["content"] = [
                {"type": "text", "text": json.dumps(prompt)},
                {
                    "type": "image",
                    "image": "media/visual-project/output.png",
                    "source_artifact_id": "target-artifact",
                    "view_kind": "drawing_page",
                },
            ]
            path = root / "train.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "allowed source artifact ID"):
                read_messages_jsonl(path)

    def test_accepts_multimodal_screenshot_sequence_with_existing_media(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            media = root / "media" / "project-full"
            media.mkdir(parents=True)
            image_path = media / "screenshot.png"
            image_path.write_bytes(b"test-image-bytes")
            row = make_planning_row("project_profile", "visual-project")
            prompt = json.loads(row["messages"][0]["content"])
            row["messages"][0]["content"] = [
                {"type": "text", "text": json.dumps(prompt)},
                {
                    "type": "image",
                    "image": "media/project-full/screenshot.png",
                    "sequence_group": "google-earth-route-1",
                    "sequence_index": 1,
                    "view_kind": "google_earth_overview",
                },
            ]
            path = root / "train.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            loaded = read_messages_jsonl(path)
            self.assertEqual(len(loaded), 1)
            self.assertEqual(loaded[0]["messages"][0]["content"][1]["sequence_index"], 1)

    def test_rejects_missing_multimodal_media(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            row = make_planning_row("project_profile", "missing-media-project")
            prompt = json.loads(row["messages"][0]["content"])
            row["messages"][0]["content"] = [
                {"type": "text", "text": json.dumps(prompt)},
                {"type": "image", "image": "media/missing/page-1.png", "source_artifact_id": "source-artifact"},
            ]
            path = root / "train.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "referenced image is missing"):
                read_messages_jsonl(path)

    def test_rejects_unsafe_multimodal_media_path(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            row = make_planning_row("project_profile", "unsafe-media-project")
            prompt = json.loads(row["messages"][0]["content"])
            row["messages"][0]["content"] = [
                {"type": "text", "text": json.dumps(prompt)},
                {"type": "image", "image": "../outside.png", "source_artifact_id": "source-artifact"},
            ]
            path = root / "train.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "unsafe media path"):
                read_messages_jsonl(path)

    def test_accepts_multimodal_screenshot_sequence_with_existing_media(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            media = root / "media" / "visual-project"
            media.mkdir(parents=True)
            (media / "screen.png").write_bytes(b"test-image-bytes")
            row = make_planning_row("project_profile", "visual-project")
            prompt = json.loads(row["messages"][0]["content"])
            row["messages"][0]["content"] = [
                {"type": "text", "text": json.dumps(prompt)},
                {
                    "type": "image",
                    "image": "media/visual-project/screen.png",
                    "sequence_group": "google-earth-route-1",
                    "sequence_index": 1,
                    "view_kind": "google_earth_overview",
                },
            ]
            path = root / "train.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            loaded = read_messages_jsonl(path)
            self.assertEqual(len(loaded), 1)
            self.assertEqual(loaded[0]["messages"][0]["content"][1]["sequence_index"], 1)

    def test_rejects_missing_multimodal_media(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            row = make_planning_row("project_profile", "missing-media-project")
            prompt = json.loads(row["messages"][0]["content"])
            row["messages"][0]["content"] = [
                {"type": "text", "text": json.dumps(prompt)},
                {"type": "image", "image": "media/missing/page-1.png"},
            ]
            path = root / "train.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "referenced image is missing"):
                read_messages_jsonl(path)

    def test_rejects_unsafe_multimodal_media_path(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            row = make_planning_row("project_profile", "unsafe-media-project")
            prompt = json.loads(row["messages"][0]["content"])
            row["messages"][0]["content"] = [
                {"type": "text", "text": json.dumps(prompt)},
                {"type": "image", "image": "../outside.png"},
            ]
            path = root / "train.jsonl"
            path.write_text(json.dumps(row) + "\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "unsafe media path"):
                read_messages_jsonl(path)

    def test_accepts_distinct_project_splits(self):
        counts = validate_project_split_isolation({
            "train": [make_route_row("project-a", "pair-a")],
            "validation": [make_route_row("project-b", "pair-b")],
            "test": [make_route_row("project-c", "pair-c")],
        })
        self.assertEqual(counts, {"train": 1, "validation": 1, "test": 1})


if __name__ == "__main__":
    unittest.main()
