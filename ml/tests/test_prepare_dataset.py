import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from prepare_dataset import DatasetError, prepare_dataset, validate_pair


HASH_A = "a" * 64


def make_pair(project_id: str, pair_id: str, status: str = "approved") -> dict:
    target = {
        "revision_id": f"{pair_id}-target",
        "revision_kind": "gemini_edit" if status == "approved" else "model_inference",
        "approval_status": status,
        "engineering_package": {
            "id": f"pkg-{project_id}",
            "landmarks": [
                {"id": "lm1", "source": "pinned"},
                {"id": "lm2", "source": "suggested"},
            ],
        },
    }
    if status == "approved":
        target["approved_by"] = "engineer-review"
        target["approved_at"] = "2026-12-11T00:00:00Z"
    return {
        "schema_version": "1.0",
        "pair_id": pair_id,
        "project_id": project_id,
        "task_type": "instructional_edit",
        "root_reference": {
            "revision_id": "manual-original-001",
            "source_file_name": "hand-designed-reference.pdf",
            "source_file_uri": "local://references/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/hand-designed-reference.pdf",
            "sha256": HASH_A,
            "locked": True,
        },
        "input": {
            "revision_id": f"{pair_id}-input",
            "revision_kind": "manual_reference",
            "engineering_package": {
                "id": f"input-{project_id}",
                "nodes": [],
                "landmarks": [
                    {"id": "lm1", "source": "pinned"},
                    {"id": "lm2", "source": "suggested"},
                ],
            },
        },
        "target": target,
        "supervised_output": {
            "changeSummary": "Engineer-approved node and style edits.",
            "nodePatches": [{"id": "HH01", "isJointBox": True}]
        },
        "approval_evidence": {
            "decision": "approved",
            "reviewed_by": "engineer-review",
            "reviewed_at": "2026-12-11T00:00:00Z",
            "qa_summary": "QA checks reviewed."
        } if status == "approved" else None,
        "instruction": "Apply the recorded design edit and retain engineering provenance.",
        "created_at": "2026-12-11T00:00:00Z",
        "application": {"name": "FiberDraft", "version": "test"},
    }


class TrainingDatasetTests(unittest.TestCase):
    def test_candidate_is_excluded(self):
        normalized, reason = validate_pair(make_pair("project-a", "pair-a", "candidate"))
        self.assertIsNone(normalized)
        self.assertEqual(reason, "target_status:candidate")

    def test_supervised_output_cannot_generate_geometry(self):
        row = make_pair("project-a", "pair-a")
        row["supervised_output"]["nodePatches"][0]["lat"] = 5.1
        with self.assertRaises(DatasetError):
            validate_pair(row)

    def test_hld_to_lld_requires_generation_contract(self):
        row = make_pair("project-a", "pair-a")
        row["task_type"] = "hld_to_lld"
        row["supervised_output"] = {"nodePatches": [{"id": "HH01"}]}
        with self.assertRaises(DatasetError):
            validate_pair(row)

    def test_approved_target_requires_matching_reviewer_evidence(self):
        row = make_pair("project-a", "pair-a")
        row["approval_evidence"]["reviewed_by"] = "different-engineer"
        with self.assertRaises(DatasetError):
            validate_pair(row)


    def test_suggested_landmarks_are_removed_from_training_payload(self):
        normalized, reason = validate_pair(make_pair("project-a", "pair-a"))
        self.assertIsNone(reason)
        user_payload = json.loads(normalized["messages"][0]["content"])
        cleaned_input_package = user_payload["engineering_package"]
        self.assertEqual(
            [x["id"] for x in cleaned_input_package["landmarks"]],
            ["lm1"],
        )

    def test_locked_reference_must_be_unchanged(self):
        row = make_pair("project-a", "pair-a", "reference_locked")
        row["target"]["revision_kind"] = "manual_reference"
        row["target"]["sha256"] = "b" * 64
        with self.assertRaises(DatasetError):
            validate_pair(row)

    def test_split_is_project_level_and_reproducible(self):
        rows = [make_pair(f"project-{i}", f"pair-{i}") for i in range(10)]
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "pairs.jsonl"
            out1 = Path(temp) / "out1"
            out2 = Path(temp) / "out2"
            source.write_text("\n".join(json.dumps(x) for x in rows) + "\n", encoding="utf-8")
            m1 = prepare_dataset(source, out1)
            m2 = prepare_dataset(source, out2)
            self.assertEqual(m1["project_split"], m2["project_split"])
            self.assertEqual(set(m1["split_projects"]["train"]).intersection(m1["split_projects"]["test"]), set())
            self.assertEqual(m1["eligible_examples"], 10)
            self.assertTrue((out1 / "manifest.json").exists())

    def test_requires_three_independent_projects(self):
        rows = [make_pair("one", "p1"), make_pair("two", "p2")]
        with tempfile.TemporaryDirectory() as temp:
            source = Path(temp) / "pairs.jsonl"
            source.write_text("\n".join(json.dumps(x) for x in rows) + "\n", encoding="utf-8")
            with self.assertRaises(DatasetError):
                prepare_dataset(source, Path(temp) / "out")


if __name__ == "__main__":
    unittest.main()
