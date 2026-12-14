# FiberDraft model training — v2 planning dataset

FiberDraft is the system of record for project sources, engineering decisions, deterministic execution, approvals and drawing revisions. The model is an **engineering planner and interpreter**, not the calculator of record.

This workspace contains local/Colab SFT and evaluation scripts. It does not start a cloud training job or deploy an endpoint.

## 1. Prepare the dataset in FiberDraft

Use **Training Studio → FiberDraft Source-to-Training Pipeline**.

1. Create or load one real project workspace.
2. Upload its original HLD/design inputs, change requests, survey evidence, approved standards, and approved LLD/As-Built drawings.
3. Assign an explicit artifact role to every file. Legacy files default to **Unassigned** and cannot enter model prompts until classified.
4. Keep all revisions of one project/corridor in the same train, validation, or test split.
5. Capture the full workflow. Captured task rows are candidates, not approved labels.
6. Inspect the prompt, target and source/output artifact pairing for each task. Approve each task individually with a named engineer.
7. Select **Prepare all approved projects** and export the complete source bundle ZIP.

The source archive uses IndexedDB in the current browser profile. Export the complete ZIP to preserve original bytes, source fingerprints, artifact roles, extracted evidence, approval records, task manifests, audits and train/validation/test JSONL files.

## 2. What the model is trained to do

The full-workflow v2 supervised tasks are:

- `project_profile`: interpret project metadata and requirements supported by evidence.
- `route_topology_plan`: identify directed routes, endpoints, independent legs and network relationships.
- `asset_design_plan`: interpret site roles, chambers, manholes, handholes, joints, crossings and landmark associations.
- `sheet_composition_plan`: plan the drawing-sheet sequence, strip-map groups and continuation relationships.
- `drawing_process_plan`: learn the English-labelled layer stack, operation categories and drawing dependencies from approved vector traces and engineer-recorded CAD actions.
- `hld_to_lld` / `model_inference_review`: source-backed route-topology extraction and review.

These targets teach the model engineering interpretation and design intent. They do **not** ask it to generate exact GIS coordinates, chainage, calculated cable length, slack, drum allocation, optical loss, quantities, CAD scene-graph coordinates or other deterministic numerical outputs.

## 3. What stays deterministic

FiberDraft's versioned engineering tools remain responsible for:

- CRS handling, route projection, geographic length and geometry.
- Chainage, asset geometry and coordinate validation.
- Cable, trench, slack, drum and joint-placement calculations.
- Network topology checks, fibre/tube allocation and splice schedules.
- Optical link-loss budgets.
- BoQ and material take-off calculations.
- CAD sheet compilation, drawing exports and engineering QA.

A model may select an operation and explain its result, but a calculation is accepted only from the deterministic toolchain with its approved rule profile, algorithm version, inputs and validation status. Missing engineering parameters must result in a review-required state, not a guessed default.

## 4. Project engineering rule profiles

Every deterministic calculation requires a versioned `EngineeringRuleProfile` attached to the project. Each numeric parameter must be either explicitly cited to a source artifact/page/section or individually approved by a named engineer with a timestamp and note. Missing and candidate values are not substituted with defaults.

The profile covers construction dimensions and duct/fibre specification, cable spacing/slack/drum rules, optical attenuation/loss/acceptance limits, topology tolerances, fibre allocation and BoQ allowances. Saving a profile creates a new revision and preserves the prior revision.

Manual joint placement is a separate design decision. Selecting manual mode does not approve the chamber IDs. The exact node-ID list requires its own reviewer, timestamp and approval note. Any change to the selected list returns it to candidate status.

The cable/drum, optical/topology and BoQ calculators consume the approved profile and attach its ID/version plus the algorithm ID/version to their reports. They block when the required route geometry, chainage, ODF/site associations, measured crossing lengths or other inputs are missing. No percentage-based cable fallback, assumed duct count, assumed crossing length, or assumed optical-loss coefficient is permitted.

The profile editor currently asks the engineer to enter source artifact IDs, filenames, SHA-256 fingerprints and page/section references. The next data-integrity improvement is to bind these fields directly to the Training Studio's stored artifact registry so the editor can select existing source records rather than retype their identity.

## 5. Artifact roles and no-leakage rule

Every file has one role:

- `design_input`, `change_request`, `survey_evidence`, `reference_standard`: eligible model inputs.
- `design_output`: approved LLD/As-Built target evidence only.
- `rendered_verification`: visual verification only.
- `superseded_output`: prior revision, not a current design input.
- `style_reference`: reserved for a separately scoped external style-reference workflow.
- `unassigned`: excluded until an engineer classifies it.

The final drawing for a project must never be copied into that same project's model prompt. The exporter checks source/target IDs, roles and hashes before preparing a v2 pair. Candidate tasks are excluded from training exports until an engineer approves their exact task scope.

## 6. Train with Little Fig

FiberDraft exports chat `messages` JSONL. Text-only examples can be sent to Little Fig's FigTrainer. Multimodal examples contain ordered image blocks and must use the local Transformers/PEFT trainer described below; do not send image-block JSONL to a text-only trainer.

1. Extract the complete dataset ZIP.
2. Select only `train.jsonl` as the training file.
3. Keep `validation.jsonl` and `test.jsonl` separate.
4. Evaluate the model on complete held-out projects, task family by task family.

This is a file handoff. FiberDraft prepares the dataset; the selected training runtime runs the training. The export preserves source-side Google Earth screenshots and PDF page renders as image assets, and the local SFT runner passes image tensors to the multimodal processor. Little Fig remains the text-only option for text-only subsets.

## 7. Alternative local Transformers/PEFT runner

Install the training dependencies in the local/Colab runtime. Install PyTorch to match that runtime.

```bash
python -m pip install -r ml/training/requirements.txt

python ml/training/train_sft.py \
  --base-model Qwen/Qwen3.5-0.8B-Base \
  --train-jsonl /path/to/export/train.jsonl \
  --validation-jsonl /path/to/export/validation.jsonl \
  --test-jsonl /path/to/export/test.jsonl \
  --output-dir ./fibredraft-adapter
```

The experimental trainer uses Hugging Face's image-text model interface and loads a multimodal processor plus model checkpoint. The default Qwen3.5-0.8B-Base checkpoint includes a vision encoder. The runner saves the adapter, processor files, training manifest and metrics locally; it does not upload the dataset or adapter. The small base checkpoint is an initial experiment, not a production-model decision. If you choose a different checkpoint, it must support the Transformers image-text-to-text AutoModel interface and an image-aware chat template.

## 8. Evaluate

```bash
python ml/training/evaluate_adapter.py \
  --base-model Qwen/Qwen3.5-0.8B-Base \
  --adapter-dir ./fibredraft-adapter/adapter \
  --test-jsonl /path/to/export/test.jsonl \
  --output-dir ./fibredraft-evaluation
```

The evaluator checks JSON validity and the expected planning-task contract separately for each task family. It also rejects deterministic geometry/calculation fields in model responses. It is a model-response benchmark, **not** an OSP engineering acceptance test.

A separate engineering evaluation must compare route/topology decisions, asset identity/status, sheet composition, CAD output, calculations and quantities against held-out approved projects using the deterministic engineering validators and engineer review.

## 9. Dataset integrity requirements

- Train, validation and test contain separate whole project/corridor lineages.
- Source artifacts retain SHA-256 fingerprints and explicit roles.
- Source and target artifacts are disjoint; target artifact identifiers, hashes and filenames must not appear in the model prompt.
- Each full-workflow task has an independent engineer approval record.
- Structural schema validation is not a substitute for engineering validation.
- An uploaded file is not automatically ground truth.
- Do not merge legacy v1 numeric-calculation targets into v2 SFT.
- Do not deploy an adapter solely because it produces valid JSON.

## 10. Multimodal source sequence and drawing-page alignment

The Training Studio accepts PNG/JPG/WEBP screenshots and renders each PDF page to a PNG asset. Each screenshot can be assigned:
- a sequence group ID;
- an explicit order index;
- a view kind (Google Earth overview, successive close-up, ground-level/street view, or other);
- a related approved drawing-output artifact and page number.

The source media binaries are persisted in the browser's IndexedDB archive and included under `media/<project_id>/` in the exported ZIP. PDF pages retain their original page number, dimensions, source artifact ID, and SHA-256. The ZIP includes:
- `visual_sequence_manifest.json`: all sequence and page-render metadata;
- `visual_pairs.jsonl`: ordered source screenshot groups paired with their related approved drawing output page when that page render is available;
- image references in model-planning JSONL: only source-role images appear in the prompt.

**No target leakage:** approved drawing pages remain target/evaluation material. They are not attached to the same project's model prompt. The source screenshot sequence is passed as ordered image blocks to the local multimodal SFT processor. The paired output page in `visual_pairs.jsonl` is reserved for visual alignment/evaluation and a separate image-to-image or design-quality training path; it is not treated as a language-model answer image.

The local trainer resolves image paths relative to the extracted ZIP root, validates that every image exists, decodes it with Pillow, and passes processor-generated image tensors/grid metadata through the Trainer data collator. It fails closed if the selected processor does not support multimodal chat-template output. Use a compatible multimodal base model and matching Transformers/PEFT versions. Little Fig's existing message SFT interface remains a text-only handoff.

The current release does not yet render native VSDX pages to image assets or crop the 64-symbol legend into individual symbol exemplars. PDF-rendered pages can serve as visual targets for approved drawing outputs. Native Visio semantic shape-graph ingestion and symbol-level visual alignment remain follow-on work.


## 11. Drawing-process intelligence and layer timelapse

The Drawing Process Studio lives in the main FiberDraft workspace. Select a strip-map group to inspect its reconstructed sequence.

The current deterministic scene graph is compiled into seven ordered layers:

1. Sheet Foundation
2. Roads and Geography
3. Fibre Cable Route
4. Network Infrastructure
5. Landmarks and References
6. Labels and Annotations
7. Title Block and Sheet Information

Each layer contains replayable vector operations. The Studio can step, play, scrub, hide/show layers, inspect the layer stack, and export a WebM timelapse. The video keeps the English layer list on the right and ends with a separated 3D layer-stack view. An operation JSON export is available for inspection and audit.

**Important distinction between reconstructed and human-recorded process:** a historical approved PDF/VSDX usually proves the final drawing, not the original mouse/pen gesture sequence. FiberDraft therefore labels the generated sequence `compiler_reconstruction`; it does not claim that those operations are the engineer's original strokes. The existing CAD editor now records actual engineer actions for moving objects, placing symbols, adding landmarks, editing labels, deleting objects and tracing roads. These events are stored in the project with sheet group, order, object class and applicable before/after information.

To create a drawing-process training target:
- Open Drawing Process Studio for the relevant strip-map group.
- Review the reconstructed layer order and operation sequence against the approved sheet and source evidence.
- Save the trace as a candidate and approve it with a named engineer and note.
- Ensure the project still matches the package revision used during approval. Any subsequent project edit invalidates that approval for training until it is reviewed again.
- Prepare all approved projects in Training Studio. The `drawing_process_plan` target contains layer and operation intent plus a redacted summary of recorded engineer actions. It excludes exact coordinates, CAD paths and road point geometry.

The current trace is an operation storyboard generated from the compiled scene graph; it is **not yet a full faithful recording of every primitive or exact visual stroke in every sheet family**. Its simplified symbol/label renderer is for process explanation. The production CAD renderer remains the authoritative drawing output. More exact process reconstruction can be expanded layer-by-layer, and recording actual strokes for more CAD tools can be added as those tools are implemented.
