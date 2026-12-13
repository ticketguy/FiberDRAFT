# FiberDraft Engineering Training Pipeline v2

**Status:** design contract / implementation plan  
**Branch:** `training-pipeline-v2`  
**Scope:** source ingestion, engineering ground truth, standards/rule provenance, model supervision, deterministic tools, and acceptance evaluation.

This document supersedes the assumption that generating several JSONL task rows from one active package is, by itself, a sufficiently verified training example. The existing v1 export should remain readable for audit purposes, but new v2 examples must use the contracts below. Do not silently mix v1 and v2 rows in one training run.

## 1. Product and model boundary

FiberDraft is an OSP engineering system, not an LLM that invents engineering values.

The model is the **engineering planner and interpreter**. It may:
- understand a project brief, HLD evidence, change requests, operator requirements, and the engineer's instructions;
- identify known facts, conflicts, missing information, and design constraints;
- select the appropriate, approved engineering rule profile;
- propose route/topology decisions, asset-placement intent, sheet composition, and a sequence of operations;
- choose and parameterize the available deterministic engineering operations;
- explain results, surface warnings, and request engineer decisions when evidence or required parameters are missing;
- interpret natural-language revisions and convert them into constrained edit operations.

The model must **not** be the calculator of record. It must not invent or independently calculate cable lengths, slack, drum allocation, optical attenuation, splice loss, connector loss, link budgets, material quantities, or other numeric engineering outputs.

Those results come from versioned deterministic modules. Every module must receive explicit, validated inputs and an approved project rule profile. It returns calculations, formulas/algorithm versions, units, provenance, and validation warnings. The model may explain or act on those returned results, but it must not replace them with generated numbers.

### Intended execution flow

```text
Project brief + source artifacts + approved rule profile
                         |
                         v
             Source/evidence normalizer
                         |
                         v
             Model: interpret and plan
                         |
             structured operation plan
                         |
                         v
      Deterministic GIS / OSP / CAD toolchain
                         |
          geometry, quantities, reports
                         |
                         v
             Independent validators
                         |
              engineer review gate
                         |
                         v
          approved editable deliverables
```

The model output is a plan or a constrained edit request. The deterministic tool results are execution traces, not model-generated calculations.

## 2. Source artifact roles are mandatory

The current upload flow accepts VSDX, PDF, KMZ, and KML but does not assign a semantic role to each file. This permits finished drawing content to enter the model prompt as though it were original design input.

Every uploaded artifact must receive one explicit role before it can be used in a training pair:

| Role | Meaning | Allowed in model input? |
|---|---|---|
| `design_input` | HLD, original route alignment, project brief, requirements | Yes |
| `change_request` | Engineer/client-approved change request or proposed alignment revision | Yes, with its status |
| `survey_evidence` | Field-survey measurements, GPS observations, photos | Yes, with evidence status |
| `reference_standard` | Operator/client specifications, approved engineering rules | Yes |
| `style_reference` | A different, approved drawing used to condition drafting style | Yes, but never as the target for the same project |
| `design_output` | Approved LLD or As-Built VSDX/PDF produced by an engineer | **No**; target only |
| `rendered_verification` | PDF or image rendered from a target VSDX to verify visual fidelity | No; evaluation only |
| `superseded_output` | Prior drawing revision replaced by a later approved revision | No; use only in explicit revision-comparison tasks |

The project manifest must preserve:
- project ID and project revision ID;
- artifact ID, original filename, media type, file size, SHA-256, and original bytes;
- artifact role, revision label, parent/superseded artifact IDs, and effective date when known;
- uploader, reviewer, review timestamp, and approval scope;
- extracted page/shape/placemark references and parser version;
- any relationship between an HLD/KMZ/KML input and the VSDX/PDF output derived from it.

**No target leakage:** a `design_output` or `rendered_verification` artifact must never be serialized into the model prompt for a design-generation example. It can be included only in an explicitly separate revision-comparison or style-reference task, with that task type declared in metadata.

Uploading a file is not proof that it is source evidence. A project containing only a finished VSDX/PDF can provide style and drawing-structure references, but cannot by itself provide an HLD-to-LLD supervised pair.

## 3. What the supplied sample files establish

The current sample set demonstrates that FiberDraft needs a project-level, multi-artifact dataset:

- The Okigwe VSDX is a 20-page editable drawing package. In this upload it has no matching PDF or original KMZ/KML, so it is a valuable drawing/style/structure reference, not a verified HLD-to-LLD pair yet.
- The Ogbaku VSDX and PDF are a 17-page editable/rendered drawing pair. The KMZ contains two independent route LineStrings (135 and 101 vertices) and 38 point placemarks. The two route legs share a site endpoint but must remain separate route geometries unless an explicit network-topology relationship joins them.
- The Umuahia VSDX and PDF are a 15-page editable/rendered drawing pair. The change-request KML contains three LineStrings, including a named old version of Link 2, plus point assets and a polygon. The old and proposed/current alignments must remain separately versioned; source order or proximity must not silently decide which version is approved.

These files must be role-labelled by an engineer before capture. The file names alone do not establish whether a KMZ/KML is the original HLD, an approved alignment, a survey export, or an As-Built export.

The PDF/VSDX packages show a repeatable sheet grammar:
1. cover/project route schedule;
2. 64-slot symbol legend;
3. geographical overview map;
4. fibre distribution / site-to-site diagram;
5. one or more detailed strip-map sheets;
6. single-line diagram (SLD).

The Ogbaku and Umuahia strip maps encode much more than a picture: road context, cable-route linework, chamber/manhole IDs, per-span distance, cumulative chainage, coordinates, landmarks, crossings, construction cross-sections, page continuation/matchlines, and title-block metadata. These need explicit semantic records, not one flat list of text strings.

The legend is embedded as a raster image in the Visio package. It contains 64 numbered positions, with some merged or blank positions. Preserve all positions; do not fabricate labels for blank cells. Build a structured catalog with the exact source label, legend index, image crop reference, canonical symbol ID, aliases, symbol class, and review status. A text-only extractor cannot recover the symbol artwork.

The current uploaded Google Earth overview pages are already annotated drawing outputs. They are not a substitute for the user's original unannotated screenshot sequence used to trace a route. That visual workflow needs its own source-artifact role and training examples.

## 4. Ingestion must preserve the source structure

### 4.1 VSDX

VSDX is an editable Visio package and should be the primary structured drawing source when available.

The current `extractVsdx` implementation reads shape text and a small subset of cells (PinX, PinY, Width, Height and selected custom properties), then groups text-bearing shapes into rows using approximate Y proximity. This loses important drawing semantics.

The v2 VSDX extractor must preserve, at minimum:
- page ID, page index, page name, page dimensions, and page units;
- shape ID, universal name, type (Shape/Group/Foreign), master reference, parent/group membership, and child relationships;
- XForm and XForm1D cells, geometry sections/rows, begin/end points, rotation, dimensions, and source coordinate system;
- line/fill/text styles, layer membership, z-order, and relevant custom properties;
- connector relationships and shape references where present;
- image/Foreign object relationships and embedded media bytes;
- original text runs and character/paragraph formatting when available.

Do not flatten a Visio page into a global list of text fragments or group unrelated map labels merely because their Y coordinates are close. Keep a lossless page/shape graph first; derived schedule rows and semantic assets are separate, reviewable interpretations.

### 4.2 PDF

For each page retain:
- original PDF bytes and SHA-256;
- extracted text with page and bounding-box references;
- a page render for visual review and multimodal training/evaluation;
- page dimensions, rotation, and render DPI;
- any extraction warning, including image-only or low-text pages.

The PDF companion to a VSDX should normally be treated as a rendered verification artifact, not an independent ground-truth source that is silently merged with the Visio file. Link PDF pages to corresponding VSDX pages using stable page/revision mappings. Preserve the original page image because text extraction alone loses map context, symbol appearance, layout, and visual hierarchy.

### 4.3 KMZ/KML

Preserve every independent Point, LineString, Polygon, MultiGeometry component, folder path, placemark name/description, style reference, ExtendedData field, and original coordinate token/order.

Each route geometry must have:
- stable geometry ID and source placemark reference;
- source artifact ID and revision;
- original coordinate sequence and coordinate order;
- validated CRS/axis interpretation;
- independently computed length with the named measurement method;
- endpoint candidates and any explicit endpoint metadata;
- route/version status (existing, proposed, approved, superseded, surveyed, or unknown);
- reviewed connectivity relationships, never inferred solely from source order.

Old and new versions of one alignment must remain separate records with explicit supersession/review relationships. Multiple LineStrings must not be concatenated into an artificial continuous route.

### 4.4 Symbol and drawing grammar

Create a canonical, versioned symbol catalog from the supplied 64-slot legend. Distinguish:
- numbered legend position;
- canonical symbol identity;
- exact source label;
- aliases and region/operator variants;
- symbol class (asset, route, road/terrain, crossing, annotation, title-block, or other);
- source image crop and source artifact/page;
- vector CAD block/renderer implementation;
- attributes required for each instance;
- status: approved, reserved/blank, ambiguous, or awaiting review.

The catalog must support both the legacy legend artwork and future clean vector symbols. Do not use a generic icon name as a substitute for the actual operator legend.

## 5. Engineering facts, assumptions, and rule profiles

No engineering parameter may enter a production calculation as an undocumented global default.

Create an immutable, versioned `EngineeringRuleProfile` scoped to the project/client/operator/region/stage. Each parameter must store:

```ts
interface EngineeringParameter<T> {
  value: T | null;
  unit: string;
  status: "source_explicit" | "engineer_approved" | "missing" | "candidate_unapproved";
  sourceEvidence: SourceEvidenceRef[];
  approvedBy?: string;
  approvedAt?: string;
  note?: string;
}
```

The profile must cover the parameters required by the selected operations, including where applicable:
- cable type, fibre count, fibre standard, and manufacturer/project cable specification;
- duct count/type/diameter, trench dimensions/depth, construction method and reinstatement rules;
- chamber/handhole spacing, slack rules, joint-placement constraints, drum capacity and reserve;
- optical wavelengths, attenuation coefficients, splice-loss assumptions, connector-loss assumptions, connector counts and design margin;
- splice allocation rules, fibre/tube colour conventions, and topology constraints;
- BoQ measurement rules, quantity allowances, material units, and any rates if costing is requested;
- drawing template, symbol-library revision, title block, sheet-size, scale, and sheet-break rules.

Every value must have evidence or a named engineer approval. Evidence includes artifact ID, page/section, shape/placemark or source record, and a hash where possible. A parameter copied from a drawing is project-specific evidence, not a universal standard.

### Known legacy assumptions to remove from implicit defaults

The current `ospEngineering.ts` contains assumptions that need to become profile parameters with explicit sources or approvals:
- `DEFAULT_CABLE_CALCULATOR_CONFIG`: 480/500 spacing, 3,000 m drum, 20 m chamber slack, 30 m joint slack, 30 m ODF slack, 1.5% sag, and 50 m drum reserve;
- `parseFiberCount` returns 96 when the cable specification cannot be parsed;
- optical budget coefficients: 0.35 dB/km at 1310 nm, 0.22 dB/km at 1550 nm, 0.05 dB splice loss, 0.3 dB connector loss, and 1.5 dB safety margin;
- BoQ fallbacks/allowances including a default duct multiplier of 2, 2% duct allowance, one coupler per 100 m, +10% splice-sleeve allowance, and route-marker spacing assumptions.

This list identifies implementation values currently present in code; it does **not** assert that they are approved MTN/Bayobab standards. Do not replace them with new guessed values.

Required behaviour:
- a missing or unapproved required parameter blocks the affected calculation or returns an explicit `INCOMPLETE / REVIEW_REQUIRED` result;
- no fallback such as 96 fibres, two ducts, a default drum size, or a default optical margin may be silently substituted;
- a user-selected preset is a candidate until the engineer approves it and its basis is recorded;
- preserve both the parameter value and its provenance in the calculation result;
- changing a rule profile creates a new immutable profile version and invalidates dependent calculations until they are recomputed.

Each deterministic result must include the rule-profile ID/version/hash, algorithm version, input package/revision hash, parameter snapshot, units, warnings, and validation status.

## 6. Model-supervised tasks versus deterministic operations

The current v1 generator emits nine assistant targets, including cable/drum plans, optical link budgets and BoQ quantities. This conflicts with the intended architecture: it teaches the model to reproduce calculations that must instead be executed by deterministic tools.

For v2, split the task registry into two namespaces.

### Model-supervised tasks

Examples of appropriate model targets:
- `project_intake_interpretation`: requirements, known facts, missing data, conflicts, and evidence references;
- `source_asset_interpretation`: identify and classify sites, chambers, crossings, landmarks, and existing/proposed assets from source evidence;
- `route_topology_plan`: select a route/topology interpretation and identify unresolved associations;
- `engineering_operation_plan`: select approved tools, dependencies, required parameters, and expected outputs;
- `rule_profile_selection`: select an existing approved profile or request missing parameters; never invent values;
- `sheet_composition_plan`: decide the sheet sequence, strip-map segmentation, matchlines, callouts and required symbol classes;
- `design_revision_instruction`: translate a natural-language change into constrained edit operations;
- `qa_interpretation`: explain deterministic validation results and propose a review action without marking a failed check resolved.

### Deterministic operations (not assistant calculation targets)

Examples:
- route projection, geodesic/planar length, CRS transformation and chainage;
- route/network topology validation;
- asset spacing and placement checks;
- cable length, slack, drum allocation and joint placement;
- splice allocation and optical loss budget;
- BoQ/material take-off;
- sheet geometry/layout compilation and export;
- coordinate, continuity, quantity and CAD validation.

A model example may include a recorded deterministic execution trace as context or evaluation evidence, but the assistant target must be the operation plan/tool selection—not a generated copy of the numeric calculation result. Tool-result schemas must be versioned and independently tested.

## 7. Training example and approval contract

Every v2 project example must contain:
- a project/revision identity and a complete artifact manifest;
- explicit artifact roles and parent/supersession relationships;
- a model input snapshot containing only allowed input/reference artifacts;
- a reviewed target snapshot from the approved design output;
- field/group-level source evidence links;
- an approved rule-profile snapshot or an explicit list of missing parameters;
- deterministic execution traces and validator reports, each versioned;
- reviewer identity, timestamp, approval scope, and revision history;
- task-specific status and dataset split assignment.

Use these statuses:
- `candidate`: captured but not reviewed;
- `needs_evidence`: source evidence missing or conflicting;
- `needs_engineering_review`: source mapping is clear but design decisions are not yet approved;
- `machine_validated`: deterministic checks passed; this is not human approval;
- `engineer_approved`: a named engineer approved the exact target/revision and review scope;
- `rejected` or `superseded`: not eligible for ordinary supervised training.

A single global checkbox must not mark every generated task as approved. The UI may support a concise package-level review only if it displays the task families and required checks, records the exact review scope, and prevents approval where any required evidence/validator is missing.

`source_evidence_complete` must be computed from the evidence audit; it must never be set to true merely because a reviewer typed a name or uploaded one file. The audit must distinguish:
- present in source;
- derived deterministically from cited source values;
- engineer-reviewed association/interpretation;
- inferred/unverified;
- missing or conflicting.

Every asset/decision must preserve the source reference that supports it. Keep engineer corrections as first-class revision pairs: original candidate, correction instruction, before/after diff, reviewer, reason, and approved result.

## 8. Project-level splitting and deduplication

Keep all revisions and task rows from one real project in one split. Extend leakage checks to:
- shared parent/child revisions;
- duplicate source-file SHA-256 values;
- duplicate or near-identical design outputs;
- copied templates and derivative projects that would reveal the held-out target.

Split by whole project/corridor lineage, not by generated task row. A project with nine task types is still one project, not nine independent training examples. Validation and test require genuinely separate projects. The manifest must report project counts and task-family counts per split and warn when any task family has no held-out coverage.

## 9. Evaluation must measure engineering correctness

The current `evaluate_adapter.py` is primarily a JSON/contract-format check. Keep that as a smoke test, not the engineering acceptance benchmark.

Create task-family evaluators:
- source extraction: precision/recall for site IDs, route names, coordinates, chainage values, crossing details and legend/symbol classes;
- geometry: endpoint error, route/path deviation, length delta with named measurement method, CRS validity, geometry continuity, and independent-leg preservation;
- topology: adjacency, branch/ring/disconnected classification, route endpoint identity and connectivity;
- assets: ID/type/status accuracy, spacing and source-provenance coverage;
- sheet plan/CAD: page classification, strip sequence, matchline continuity, sheet chainage coverage, object types, placement and label accuracy;
- cable/drum: recompute against the approved rule profile and compare every span/allocation/drum boundary;
- optical budget: recompute against approved wavelength/loss parameters and compare each loss component and margin;
- BoQ: compare item identity, units, quantities, formulas and source/rule provenance;
- QA: verify each issue against the deterministic finding and ensure a model cannot resolve a check without the required correction and rerun.

For visual drawing evaluation, compare rendered target pages and semantic vector scene graphs. Pixel similarity alone is insufficient; a visually close drawing can still contain the wrong route, coordinates, chainage or asset identity.

Held-out evaluation must use whole projects not seen in training. Do not approve model deployment based only on JSON validity, exact-text match, or top-level-key precision/recall.

## 10. Required implementation sequence

Implement this in the following order. Each phase must include tests and a visible acceptance report before the next phase is treated as complete.

### Phase 0 — Freeze v1 and define the v2 contract
- Version all future exports as v2.
- Preserve v1 exports as legacy; do not auto-convert them into approved v2 labels.
- Add schema tests for artifact roles, target leakage, approval status and project split isolation.

### Phase 1 — Fix source/target separation and approval integrity
- Add artifact roles and role assignment in Training Studio.
- Ensure design-output and rendered-verification artifacts never enter the model input snapshot for a generation task.
- Capture full-workflow examples as candidates; add task-specific review scopes and evidence checks.
- Remove auto-approval and unconditional `source_evidence_complete: true`.
- Require a reviewed target, source manifest and revision relationship before v2 export.

### Phase 2 — Build lossless multimodal source ingestion
- Replace VSDX text-row flattening with a lossless page/shape graph.
- Preserve PDF page renders and text bounding boxes.
- Preserve KMZ/KML geometry versions and folder/style/ExtendedData metadata.
- Extract the 64-slot legend image and create a reviewable structured symbol catalog.
- Link PDF pages, VSDX pages, source map sections, and sheet continuation references.

### Phase 3 — Introduce versioned engineering rule profiles
- Add a project-scoped rule profile with provenance per parameter.
- Remove silent calculation defaults and numeric fallbacks.
- Make calculators require validated parameter snapshots.
- Return incomplete/review-required results when required values are missing.
- Record rule/profile and algorithm hashes in every result.

### Phase 4 — Separate model planning from deterministic tools
- Replace calculation-generation targets with structured operation-plan targets.
- Define stable tool contracts for geometry, cable/drum, topology, optics, BoQ, CAD and QA.
- Feed tool results back to the model for explanation and constrained next actions.
- Keep the same deterministic modules responsible for all numeric engineering outputs.

### Phase 5 — Add task-specific acceptance evaluators
- Add engineering validation for every task family.
- Test with separate real projects and retain PDF-rendered visual comparisons.
- Require all critical geometry/topology/quantity checks to pass and engineer approval before deployment.

### Phase 6 — Train only after dataset audit
- Show project counts, approved examples, source roles, task coverage, profile completeness, and split integrity before exporting.
- Train from v2 JSONL/multimodal records only.
- Keep validation/test projects outside training.
- Compare the adapter against the untuned base model on each held-out task family.

## 11. Non-negotiable acceptance gates

A v2 dataset export must fail when:
1. A generation example has no explicit design input or has no approved target output.
2. A target or rendered target has leaked into the model input.
3. Any task is auto-approved without its declared review scope.
4. Any required source/target relationship or provenance link is missing.
5. A geometry task has concatenated independent routes or lost original coordinate order.
6. A required engineering parameter is absent/unapproved but a calculation result was still emitted.
7. A calculation result lacks its rule profile and algorithm version.
8. The same project or derivative revision appears across train/validation/test.
9. A task family is represented only by empty placeholder targets.
10. A model acceptance report contains only structural JSON metrics without engineering checks.

**Primary principle:** FiberDraft learns how engineers interpret evidence, make design decisions, choose operations, compose drawings, and handle revisions. Deterministic, traceable engineering code produces and verifies the numbers and geometry. Human engineers approve the source truth and final deliverables.


## Deterministic engineering rule profiles

FiberDraft's LLM is a planner/interpreter, not the calculator of record. All construction, cable/drum, optical, topology and BoQ calculations must consume a versioned project `EngineeringRuleProfile`. Every required parameter has a unit and either source-artifact provenance or an explicit named-engineer approval record. Missing or candidate parameters block calculations; no silent default is permitted.

Manual joint placement is separately approved as an exact set of chamber IDs. Changing the set invalidates its prior approval. Calculation reports carry the rule profile ID/version and deterministic algorithm ID/version.

KMZ intake preserves supplied geometry and explicit assets. It does not auto-create chambers, infer joint-box spacing, assume ODFs at route endpoints, choose construction dimensions, or apply a fixed cable-length uplift. Route geometry, reviewed chambers, chainage, ODF associations, measured crossing lengths and approved profile values must be present before the relevant deterministic operations run.

The current source-reference entry in the profile editor is engineer-entered; it is not yet automatically resolved against the Training Studio artifact registry. That integration remains an explicit data-provenance task.
