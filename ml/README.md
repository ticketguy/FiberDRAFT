# FiberDraft ML workspace — local training workflow

This workspace contains the FiberDraft model's local/Colab fine-tuning and evaluation tools. **The application is the source of training data; the ML scripts consume the files it exports.** This workflow does not use Google Cloud Storage, Vertex AI, server-side training APIs, or a cloud revision ledger.

## Source of truth: Training Studio

Use **Training Studio → FiberDraft Source-to-Training Pipeline** in the application.

1. Create or load a project workspace.
2. Import the original VSDX, PDF, KMZ or KML source documents. FiberDraft extracts source-backed route, schedule, site and alignment evidence in the browser.
3. Confirm the ordered route segments and every segment-to-alignment relationship against the original source. When a scanned page cannot be read as text, add a clearly identified manual transcription rather than inventing values.
4. Enter the reviewer identity and approve each example only after the source-evidence checks pass.
5. Assign each project to exactly one split: `train`, `validation`, or `test`. Keep the entire project in that split; do not move related examples between splits.
6. Select **Prepare all approved projects**. The application revalidates source evidence, target structure and project-level split integrity.
7. Export the complete source bundle ZIP. Individual JSONL downloads are available under the pipeline's Advanced export section.

The browser archive uses IndexedDB in the browser profile. Export the complete source bundle to preserve and move the original source documents, extracted evidence, source manifest, approval records, audit report and prepared JSONL splits. The ZIP is the portable handoff to Little Fig or another local training runtime. Nothing is uploaded to a FiberDraft cloud ledger.

## What the pipeline exports

The split files are already in the chat `messages` JSONL format:

- `train.jsonl`
- `validation.jsonl`
- `test.jsonl`

Each row has a `messages` array (user prompt plus assistant engineering target) and provenance metadata. The source pipeline has already prepared and validated these rows; do not run the app exports through `ml/prepare_dataset.py`, which converts a different revision-pair contract.

The bundle also contains `manifest.json`, `source_evidence_audit.json`, `source_manifest.json`, per-project extracted evidence, and the original uploaded source documents under `source_files/`.

The full engineering workflow export includes task-labelled examples for:

- Complete FiberDraft engineering packages and project profiles.
- Route and asset schedules, sites, nodes, crossings and landmarks.
- GIS route geometry and independent route legs.
- CAD sheet descriptors, strip-map scene graphs, layout objects and matchlines.
- Cable/drum planning, slack, splice allocation and drum sections.
- Network topology, splice schedules and optical link-loss budgets.
- BoQ / material take-off generation.
- Deterministic engineering QA reports and recorded QA issues.
- Source-backed HLD-to-LLD route-topology examples.

These task types are mixed in each project-level split. Every example retains its task type, source manifest and engineer approval record.

## Train with Little Fig

The current FiberDraft export format is directly compatible with Little Fig's `FigTrainer`: it accepts local JSONL files in `messages` chat format and applies assistant-only loss masking. The provenance metadata remains in each row for auditability; the trainer tokenizes the chat messages.

1. Export the complete ZIP from FiberDraft and extract it on the machine/Colab runtime running Little Fig.
2. In Little Fig Fine-tuning Studio, upload/select `train.jsonl` as the training dataset. It contains multiple task types distinguished by the `metadata.task_type` field and explicit instructions in each user message.
3. Keep `validation.jsonl` and `test.jsonl` separate. Do not merge held-out projects into the training file.
4. After training, evaluate each task family against held-out projects. Use the source-backed route evaluator for HLD-to-LLD predictions and the deterministic FiberDraft validation/engineering reports for geometry, CAD layout, cable/drum, topology and BoQ outputs.

This is a file handoff: FiberDraft prepares and validates the full engineering dataset; Little Fig runs the training.


## Alternative: train with this repository's Transformers/PEFT runner

Little Fig is the intended Fig Engine training path described above. This repository also includes a separate experimental Transformers/PEFT SFT runner. Use it only when you intentionally choose that alternate trainer. Transfer the exported ZIP to the Colab session or other machine that will run training, then extract it. Install the training dependencies in the runtime. PyTorch should be installed to match the selected CPU/GPU runtime; the requirements file pins the Transformers/PEFT stack used by this experiment.

From the repository root, point the trainer directly at the three exported splits:

```bash
python -m pip install -r ml/training/requirements.txt

python ml/training/train_sft.py \
  --base-model Qwen/Qwen3.5-0.8B-Base \
  --train-jsonl /path/to/export/train.jsonl \
  --validation-jsonl /path/to/export/validation.jsonl \
  --test-jsonl /path/to/export/test.jsonl \
  --output-dir ./fibredraft-adapter
```

The trainer reads local files and saves the PEFT adapter, processor files and training manifest beneath `./fibredraft-adapter/adapter`. It does not upload the dataset or adapter anywhere. Structured geometry, scene graphs, schedules and reports are serialized as JSON inside the chat messages.

The base checkpoint is an experimental starting point, not a production-model decision. Do not connect an adapter to live inference until the held-out and independent GIS/OSP engineering checks pass.

## Evaluate the local adapter

Run the held-out response-format evaluator against the same exported `test.jsonl`:

```bash
python ml/training/evaluate_adapter.py \
  --base-model Qwen/Qwen3.5-0.8B-Base \
  --adapter-dir ./fibredraft-adapter/adapter \
  --test-jsonl /path/to/export/test.jsonl \
  --output-dir ./fibredraft-evaluation
```

The evaluator writes `evaluation-report.json` and `predictions.jsonl` locally. It checks JSON validity, task-contract validity, geometry-output violations, exact response matches, and top-level key precision/recall. It is a response-format gate, not an engineering acceptance test. Use the pipeline's held-out prediction evaluation as well; its source-backed comparison checks site order, roles, intermediates, route endpoints, names, alignment references and scheduled lengths.

## Engineering and data policy

- Original source files are retained in the exported bundle with SHA-256 fingerprints and source metadata.
- Only engineer-approved examples enter the prepared dataset.
- Source order and geographic proximity are never silently promoted into a confirmed route direction or alignment association.
- Suggested third-party landmark records are excluded unless verified.
- Train, validation and test are separated by whole projects to prevent project-level leakage.
- Full-workflow supervision includes approved GPS/UTM coordinates, route polylines, geometry and CAD scene-graph outputs where these are part of the reviewed target.
- Model-generated geometry, chainage and sheet layouts must pass FiberDraft's deterministic geospatial/CAD validation before they can be used in an engineering deliverable.
- Cable/drum quantities, topology reports and BoQ targets are derived from approved project packages and preserved as supervised examples.
- An unapproved or incomplete example must be corrected at source in the application before it can be exported as approved training data.

## Optional revision-pair converter

`ml/prepare_dataset.py` supports a separate provenance-rich JSONL format described by `schemas/training_pair.schema.json`. It is not part of the current application export path. For that optional format, source references use logical `local://references/<sha256>/<filename>` identifiers which resolve through the corresponding exported source bundle; they are not network URLs.

## End-to-end model lifecycle

FiberDraft prepares and validates the full engineering task dataset. Little Fig consumes the exported chat JSONL and trains the model/adapter. The trained model can then be evaluated task-by-task against held-out real projects and connected to live inference only after its geometry, CAD, topology, quantity and QA outputs pass the engineering acceptance process.
