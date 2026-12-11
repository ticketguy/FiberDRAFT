# FiberDraft ML workspace — v1 foundation

This directory contains FiberDraft's initial custom-training foundation: immutable source and revision ledger, approval-gated dataset preparation, a LoRA trainer, held-out response evaluator, private training-image build, and a dry-run-first Vertex AI CustomJob launcher. No cloud resources or GPU jobs are created merely by committing these files.

## Non-negotiable source-of-truth policy

1. For the seed project, the exact original drawing manually designed by the engineer is the canonical, immutable root reference. Store its original bytes in a private Cloud Storage object, compute SHA-256, mark the reference `locked: true`, and never overwrite that object. For every later project, the original HLD/KMZ source is that project's immutable root.
2. A Gemini edit is a child revision, not a replacement for the manual reference. Save the exact instruction, model/provider ID, output revision, and parent revision.
3. A new FiberDraft inference output is a candidate revision. It becomes an eligible training target only after an engineer approves it and records reviewer + timestamp + QA evidence.
4. Future FiberDraft projects are first-class data sources. Record every meaningful revision and its lineage, regardless of whether the initial design came from a hand drawing, a new KMZ/HLD, a human CAD edit, Gemini, or a future FiberDraft model.
5. Split data by whole `project_id`, never by random rows from the same project. This prevents closely related sheets/revisions from leaking across train, validation, and test.
6. Suggested third-party place/landmark records (`source: "suggested"`) are excluded from training exports until separately verified and sourced.

## Fingerprint the exact original file

After locating the original drawing that you personally designed, calculate its SHA-256 before uploading or editing it:

```bash
python hash_reference.py /path/to/the-original-drawing.pdf
```

The Training Studio can register the exact original file directly. The server calculates SHA-256 from the uploaded bytes and writes a create-only Cloud Storage object. The command reads the file only; it does not modify it.

## Revision chain for the initial hand-designed example

`locked manual drawing → parsed/structured package snapshot → Gemini edit (instruction + patch) → engineer QA/review → approved target`

The manual PDF/DWG/Visio/SVG source file remains immutable. Keep the engineering-package JSON snapshot and the raw drawing artifact as separate objects; the snapshot is not a substitute for the original drawing.

## Future project lifecycle

`HLD/KMZ + brief → deterministic baseline → AI/model proposal → human CAD edits → QA report → engineer approval → training pair`

For a real KMZ/KML file selected in the AI Director, FiberDraft automatically uploads the exact source bytes and links the deterministic baseline to that project's root. The Training Studio manual source upload is for the seed hand-designed drawing and any source that was not registered during intake. Generated Gemini/model revisions and coalesced human CAD edits are captured automatically once cloud writes are configured.

Store candidate outputs even when they are rejected, because rejection and correction history can later support evaluation. They are excluded from supervised targets unless an engineer explicitly approves the final target.

## Training-pair contract

See `schemas/training_pair.schema.json` and the worked example in `examples/`. One JSONL row contains:

- project ID and task type;
- locked root-reference identity and source-file SHA-256;
- input revision and complete FiberDraft engineering-package snapshot;
- target revision, complete engineering snapshot, a separate model-facing decision/patch output, and matching reviewer/timestamp/QA evidence;
- exact design instruction;
- model/app provenance.

Use `approval_status: "reference_locked"` only for the original, immutable manual reference target. Use `approval_status: "approved"` for engineer-approved revisions, including Gemini-assisted or future model-generated designs. Include `approved_by`, `approved_at`, and matching `approval_evidence` for approved revisions. `candidate`, `rejected`, and `superseded` targets are intentionally excluded.

The supervised `supervised_output` is deliberately not the full engineering package. For HLD-to-LLD tasks it contains route metadata, node classifications, joint assignments, crossings, landmark labels, and QA findings. For refinements it contains the supported `metaPatch` / `nodePatches` / crossing or landmark additions and safe QA correction flags. For audits it contains the audit summary and issues. The dataset builder rejects outputs containing GPS/UTM coordinates or route geometry so the model cannot take ownership of the deterministic geometry engine.

## Prepare a dataset locally

From this directory:

```bash
python prepare_dataset.py --input /path/to/fibredraft-training-pairs.jsonl --output-dir /path/to/dataset-v1
```

The script writes `train.jsonl`, `validation.jsonl`, `test.jsonl`, and `manifest.json`. It uses only the Python standard library. It refuses to create splits with fewer than three independent projects and assigns every project wholly to exactly one split.

The resulting JSONL records use a generic `messages` format so the same source can feed a Transformers/TRL trainer or be adapted to a managed training API. Do not treat this generic format as a promise that any particular hosted model endpoint accepts it unchanged.

## Connect the application to Google Cloud Storage

The Express server exposes these training endpoints:

- `GET /api/training/status`: reports whether the bucket and write token are configured.
- `POST /api/training/projects/:projectId/reference`: stores the exact source file create-only and writes a SHA-256 manifest.
- `POST /api/training/projects/:projectId/revisions`: stores complete immutable engineering-package snapshots with parent/root lineage.
- `GET /api/training/projects/:projectId/revisions`: reads that project's revisions and append-only approval events.
- `POST /api/training/projects/:projectId/approvals`: records an engineer approval/rejection event. An approval with a linked source and parent revision creates a supervised pair.
- `GET /api/training/dataset.jsonl`: downloads pairs whose latest approval event is still `approved`.

Configure these server-only environment variables in the runtime (never commit them):

```text
GCP_PROJECT_ID=dev-spirit-470300-g0
GOOGLE_CLOUD_LOCATION=europe-west1
FIBREDRAFT_TRAINING_BUCKET=dev-spirit-470300-g0-fibredraft-ml-20261211
FIBREDRAFT_TRAINING_WRITE_TOKEN=<strong-random-secret>
```

Generate a dedicated write token in Cloud Shell with `openssl rand -hex 32`. Store it in the server runtime's secret manager / environment, then enter the same token in the Training Studio. The UI keeps it in page memory only; it is not written to Local Storage. Do not reuse the Gemini API key or a Google service-account key as this token.

The Cloud Run (or other GCP runtime) service identity needs object create/read/list access on this bucket. For the initial MVP, `roles/storage.objectAdmin` scoped to this one bucket is sufficient; avoid project-wide Storage Admin. Use Application Default Credentials from the runtime identity—never upload a service-account JSON key to the browser or Git repository. The bucket must remain private.

The ledger is append-only: source files, revision snapshots, and approval events use unique names and create-only generation preconditions. A later rejection does not rewrite a previous approval or pair; dataset export reads the latest decision and excludes the pair when the latest status is `rejected`.

## Google Cloud

The first setup script is `../infra/google-cloud/bootstrap-fibredraft-ml.sh`. It:

- selects project `dev-spirit-470300-g0` (overridable via `PROJECT_ID`);
- enables Cloud Storage and Vertex AI APIs;
- creates one private, versioned bucket in `europe-west1` if it does not already exist.

The bucket is for source drawings, immutable revisions, pair logs, dataset splits, and model artifacts. Storage is billable based on stored bytes and operations. After creating the bucket, set the server environment variables above and grant the server runtime identity bucket-scoped object access. The script does **not** create a GPU VM, submit a training job, deploy a model, create service-account keys, or grant broad IAM roles.

`europe-west1` is selected for the initial GPU-backed training path. Re-check accelerator availability and quotas when selecting a specific GPU/job; an accelerator being listed for a region does not guarantee quota or immediate capacity.


## Model training workflow

The first experimental base model is Qwen/Qwen3.5-0.8B-Base, loaded with AutoProcessor and AutoModelForMultimodalLM and adapted with PEFT LoRA. This is a small baseline experiment, not a production-model decision. The first trainer consumes text-only structured OSP examples; visual PDF/drawing input is a later workstream.

### Build the training image

From the repository root in Cloud Shell:

~~~bash
./infra/google-cloud/training/build-training-image.sh
~~~

This enables Artifact Registry and Cloud Build, creates a private Docker repository if absent, and builds the CUDA/PyTorch container. Image builds and storage can incur charges. The image uses the PyTorch 2.14.1 CUDA 12.6 runtime and pinned Transformers 5.24.1 / PEFT 0.22.0 dependencies.

### Prepare and upload the dataset

Download the approved-pairs JSONL from Training Studio, then prepare disjoint project-level splits from the repository root:

~~~bash
python ml/prepare_dataset.py --input /path/to/fibredraft-approved-training-pairs.jsonl --output-dir /tmp/fibredraft-dataset-v1
gcloud storage cp /tmp/fibredraft-dataset-v1/train.jsonl gs://YOUR_BUCKET/datasets/v1/train.jsonl
gcloud storage cp /tmp/fibredraft-dataset-v1/validation.jsonl gs://YOUR_BUCKET/datasets/v1/validation.jsonl
gcloud storage cp /tmp/fibredraft-dataset-v1/test.jsonl gs://YOUR_BUCKET/datasets/v1/test.jsonl
gcloud storage cp /tmp/fibredraft-dataset-v1/manifest.json gs://YOUR_BUCKET/datasets/v1/manifest.json
~~~

Three independent projects is only the technical minimum for creating disjoint train/validation/test splits. It is not evidence of good generalisation; a meaningful OSP benchmark requires substantially more distinct projects and engineer-approved outcomes.

### Review the Vertex AI request (dry run)

Install launcher dependencies:

~~~bash
python -m pip install -r infra/google-cloud/training/launcher-requirements.txt
~~~

The following prints the job configuration but does not submit it. Replace YOUR_BUCKET, the container URI if you changed the image tag, and the machine/GPU values with a combination currently supported in your selected region:

~~~bash
python infra/google-cloud/training/launch_vertex_training.py --staging-bucket gs://YOUR_BUCKET --container-uri europe-west1-docker.pkg.dev/dev-spirit-470300-g0/fibredraft-training/train-sft:v0.1.0 --train-uri gs://YOUR_BUCKET/datasets/v1/train.jsonl --validation-uri gs://YOUR_BUCKET/datasets/v1/validation.jsonl --test-uri gs://YOUR_BUCKET/datasets/v1/test.jsonl --output-uri gs://YOUR_BUCKET/model-artifacts --machine-type YOUR_SUPPORTED_MACHINE_TYPE --accelerator-type YOUR_REGION_SUPPORTED_ACCELERATOR --accelerator-count 1
~~~

The default is DRY RUN ONLY. Check accelerator/machine compatibility, regional availability, GPU quota, billing and expected spend before adding --submit. The launcher creates a Vertex AI CustomJob only when --submit is provided. It does not upload a Vertex Model or deploy an endpoint; it saves a LoRA adapter and manifest to the output bucket. A submitted GPU job is billable while running.

### Evaluate the adapter before production inference

After the training job completes, run the held-out evaluation:

~~~bash
python ml/training/evaluate_adapter.py --adapter-uri gs://YOUR_BUCKET/model-artifacts/JOB_NAME/model --test-uri gs://YOUR_BUCKET/datasets/v1/test.jsonl --output-dir ./fibredraft-evaluation
~~~

This reports JSON parse rate, task-contract rate, geometry-violation rate, exact response match and top-level key precision/recall. It fails when any response violates the task contract or emits geometry. It is a response-format gate, not an engineering acceptance test. The model still requires independent GIS/OSP validation and comparison with Gemini and the deterministic baseline before being connected to live inference.

## Current status

Implemented in this branch: append-only source/revision/approval ledger; SHA-256 source registration; automatic capture of real KMZ/KML sources during intake; generation, Gemini, QA and debounced human-edit revision capture; Training Studio reference registration, history and review UI; approved-pair export; leakage-safe project splitting; LoRA trainer; held-out evaluator; private image build; and dry-run-first Vertex CustomJob launcher.

Still not configured in your Google Cloud project: the private bucket, server environment variables, runtime identity permissions, Artifact Registry image and training data. No GPU training job has been submitted.

Your exact hand-designed original drawing has not yet been identified or registered. The ledger intentionally does not guess which repository PDF is yours. The original should be registered through Training Studio, and the active package snapshot must be confirmed as the pre-Gemini representation.

Production inference-provider integration, visual drawing training and a broader OSP acceptance benchmark remain future work. The original manual drawing stays the canonical seed reference; each later project's HLD/KMZ is its own immutable root. Only engineer-approved, source-linked, supported model decisions are eligible for supervised training.
