# FiberDraft Builder task: implement the versioned training-data ledger

Implement this task in the existing FiberDraft repository. This is an incremental integration, not a rebuild. Read the existing app and preserve the current CAD renderer, KMZ parser, AI Design Director, QA panel, edit tools, and export workflows unless a change is required below.

## Goal

Turn the current browser-only Training Studio into a versioned, provenance-aware training-data pipeline. The model trainer must learn from future designs made inside FiberDraft, not only from the initial hand-designed reference corpus.

## Canonical reference rule

- The exact original drawing manually designed by the engineer is the canonical, immutable root reference.
- Preserve the original source file bytes exactly. Store it as a separate immutable object and calculate SHA-256. Never replace it with a Gemini-edited export or a reconstructed CAD rendering.
- Importing/parsing the original into an `EngineeringPackage` creates a separate structured snapshot linked to the source file hash. The snapshot is not the original file.
- Every Gemini edit is a child revision of the relevant parent revision. Save the exact user instruction, model/provider/model ID, generation identifier where available, response/patch, timestamp, and resulting package snapshot.
- New FiberDraft model-inference outputs are candidate revisions. They must never silently become training targets.

## Capture future FiberDraft work

Record immutable revisions for these events:

1. HLD/KMZ intake and deterministic baseline creation.
2. Gemini or other model generation.
3. AI Design Director refinement, including exact instruction and patch.
4. Human CAD edits (move/place/delete symbols, road tracing, labels, and other material changes).
5. QA auto-fixes and manual corrections.
6. Engineer approval, rejection, or supersession.

Use stable `project_id`, unique `revision_id`, `parent_revision_id`, and `root_reference_id`. Preserve a complete `EngineeringPackage` JSON snapshot for every material revision. Store event history append-only; don't mutate prior revisions. Keep candidate/rejected revisions for evaluation but exclude them from supervised targets.

## Training eligibility

Use `ml/schemas/training_pair.schema.json` as the contract and `ml/prepare_dataset.py` as the initial preparation utility.

- A target is eligible only when `approval_status` is `approved` by an engineer or it is the immutable `reference_locked` manual source.
- An approved target must contain `approved_by`, `approved_at`, and the result of the independent QA checks.
- Keep the original hand-designed reference, Gemini edit, human corrections, and later model-generated designs as distinct revisions linked by lineage.
- Support future projects as first-class examples. Do not hard-code the current nine reference names as the only training source.
- Split train/validation/test by whole `project_id`, never by individual rows or sheets.
- Exclude unconfirmed third-party landmark suggestions from training data.

## Cloud storage

Use server-side Google Cloud authentication only (Application Default Credentials/workload identity where deployed). Never put service-account keys or Google credentials in browser code, Local Storage, source control, or API responses.

Read `FIBREDRAFT_TRAINING_BUCKET`, `GCP_PROJECT_ID`, and `GOOGLE_CLOUD_LOCATION` from server environment. Write original files, revision snapshots, and pair records to separate paths. Use create-only generation preconditions for immutable source/revision objects where supported. Keep the bucket private with uniform bucket-level access and public access prevention. Use append-only event objects or unique object names; avoid concurrent append operations to a single JSONL object.

Do not create a GPU VM, submit a training job, or deploy a model as part of this task.

## UI changes

Extend Training Studio to show a project/revision lineage table with revision kind, parent, model, timestamp, QA status, approval status, and whether it is training-eligible. Provide explicit engineer Approve / Reject actions. Make the locked manual reference visibly read-only. Add a dataset view that reports eligible/excluded counts and can export versioned training pairs.

Do not imply that data is in Google Cloud unless the server confirms the upload. Show an explicit local-only or cloud-saved state.

## Required tests

- Original manual source hash remains unchanged after Gemini edit/refinement.
- Gemini edit creates a child revision; it never overwrites the manual reference.
- New model inference creates a candidate by default and is excluded until approval.
- Engineer approval creates/updates an eligible pair with reviewer and timestamp.
- Future project data is collected without adding hard-coded reference templates.
- Rejected/candidate/superseded targets are excluded from supervised exports.
- Train/validation/test splits are disjoint by project.
- Suggested third-party landmarks remain excluded unless separately verified.
- Cloud storage failures are visible and never reported as successful saves.
- TypeScript lint/build and all ML unit tests pass.

Implement the smallest coherent milestone first: revision schema + server-side immutable storage adapter + hooks for KMZ generation and AI refinement. Then add human CAD-edit and approval capture. Do not rewrite the renderer or route geometry engine during this task.
