# FiberDraft route-topology v3 preparation and evaluation

The v3 utilities add source-only Visio/KMZ evidence normalization, target-to-source
completeness auditing, and engineering-aware model evaluation. They do not
automatically approve ambiguous source matches or authorize model deployment.

The current preparation version deliberately separates model reasoning from
deterministic QA: the LLM predicts ordered topology and source-linked route
attributes; the engineering engine calculates geographic lengths, discrepancy
deltas, review flags, and QA observations. Those derived QA fields are removed
from the assistant training target and retained in metadata for audit only.

## 1. Unit tests

From the repository root:

~~~bash
python -m unittest discover -s ml/training -p "test_engineering_eval.py" -v
~~~

## 2. Prepare the existing pilot without changing project splits

The v3 builder preserves the v2 train/validation/test project assignments,
retains the original source evidence, and adds a conservative normalized
evidence object to each user prompt.

~~~bash
python ml/training/prepare_route_topology_v3.py \
  --input-dir /content/drive/MyDrive/FiberDraftTraining/prepared/route_topology_pilot_v2 \
  --output-dir /content/drive/MyDrive/FiberDraftTraining/prepared/route_topology_v3
~~~

The builder fails closed if a target has a malformed ordered site chain,
incorrect node roles, an incorrect intermediate-site list, route endpoints
that do not connect adjacent sites, invalid sequence numbers, missing
alignment provenance, or malformed observations.

The normalizer:
- extracts site-ID mentions from string or structured Visio records in source order;
- exposes adjacent site-pair candidates without asserting A-end/B-end direction;
- distinguishes explicit TO/arrow pairs from dash-delimited sequences whose
  direction still needs schedule confirmation;
- preserves schedule-level route names/length fields and alignment filename aliases;
- retains measured/geodesic length attributes only when the source explicitly provides them;
- marks alignments without explicit source endpoint pairs as unresolved;
- identifies schedule site IDs absent from geographic named-site records;
- never uses the assistant target to construct the normalized source evidence.

Original evidence is retained unchanged alongside the normalized block. Each
example also receives a source_evidence_audit in metadata, and the output
directory contains source_evidence_audit.json. This identifies whether target
site IDs, directed endpoint pairs, route names, alignment names/files, and
scheduled lengths are actually present in the user prompt. The audit never
copies target facts into the prompt.

To stop incomplete reference labels from being mistaken for model failures, run
the strict evidence gate when the source prompts have been repaired:

~~~bash
python ml/training/prepare_route_topology_v3.py \
  --input-dir /path/to/route_topology_pilot_v2 \
  --output-dir /path/to/route_topology_v3_strict \
  --require-complete-evidence
~~~

Do not enable this gate until every target field is explicitly represented in
the source prompt or in a separately reviewed source-evidence overlay.

## 3. Run the engineering evaluator on an existing generation run

~~~bash
python ml/training/evaluate_engineering.py \
  --test-uri /content/drive/MyDrive/FiberDraftTraining/prepared/route_topology_pilot_v2/test.jsonl \
  --predictions-uri /content/drive/MyDrive/FiberDraftTraining/artifacts/route_topology_pilot_v2_20261211_032746/evaluation/predictions.jsonl \
  --output-dir /content/drive/MyDrive/FiberDraftTraining/artifacts/route_topology_pilot_v2_20261211_032746/evaluation/engineering
~~~

The evaluator reports granular scores for site identities/order, node roles,
intermediate sites, route sequence/count, directed endpoints, route names,
alignment references, and scheduled lengths. It separately reports reference
source-evidence completeness. Length-review flags and engineering observations
remain visible as QA reference diagnostics but are not included in model pass/fail,
because they require deterministic comparison of geographic and scheduled
measurements. Qualitative source findings remain model targets, while their
exact-string observation metrics are diagnostic until a structured issue taxonomy
is adopted. A benchmark pass requires both a correct model response and a
source-complete reference target. This is not a substitute for independent OSP review.

## 4. Add more projects safely

Additional rows must already be source-linked and engineer-approved. Each
additional row must include metadata.approval_status='approved',
metadata.approved_by, and metadata.source_files[]. Put them
in a JSONL file using the same two-message normalized chat structure and
metadata fields (pair_id, project_id). Assign the entire new project batch
to exactly one split explicitly:

~~~bash
python ml/training/prepare_route_topology_v3.py \
  --input-dir /path/to/approved-existing-splits \
  --additional-jsonl /path/to/new-approved-projects.jsonl \
  --additional-split train \
  --output-dir /path/to/route_topology_v3
~~~

Use --additional-split validation or test only for genuinely independent
projects. The builder rejects project leakage and duplicate pair IDs. It does
not permit moving an existing held-out project across splits.

Do not add the Ebedei–Obiaruku–Amai–Ushie/Kwale test project to training merely
because its first model evaluation was poor. Keep it held out for comparison
against the v2 baseline.

## 5. Before another training run

- Inspect the normalized evidence output for every project.
- Resolve ambiguous Visio schedule rows and geographic endpoint associations.
- Confirm scheduled lengths against Visio and calculate geographic lengths and QA discrepancy flags in the deterministic engineering layer.
- Keep measurement-derived observations and review flags out of LLM supervision; calculate them after model inference. Retain qualitative source findings as model targets only when their supporting evidence is present.
- Add several independent multi-intermediate-site projects.
- Re-run the generation evaluator and engineering evaluator on new held-out
  projects before considering deployment.

The current five-project pilot is too small to establish production
generalization.


## Deterministic scheduled-versus-geographic length QA

`route_qa.py` uses the WGS-84 ellipsoidal inverse geodesic calculation and can
read a named `LineString` directly from a `.kml` or `.kmz` source file. The
route-sequence-to-alignment mapping must already be explicit and reviewed; the
utility will not associate a road alignment with a segment by guessing.

Create a small JSON input such as:

~~~json
{
  "routeUpdates": [
    {
      "sequence": 1,
      "aEndSiteId": "T2778",
      "bEndSiteId": "T2678",
      "routeName": "Obiaruku",
      "scheduledLengthM": 10400
    }
  ],
  "alignmentBySequence": {
    "1": {
      "name": "Abraka 1",
      "source_file": "/absolute/path/T2678 As_built Ebedei.kmz"
    }
  }
}
~~~

Run:

~~~bash
python ml/training/route_qa.py route-qa-input.json route-qa-output.json
~~~

The output retains Visio scheduled length and calculated KMZ/KML geodesic
length separately, plus signed/absolute difference and percentage. Without an
approved threshold, `review_required` stays null and status is
`threshold_not_configured`. Supply `--review-tolerance-m` only after the
engineering team has set the allowable tolerance for that workflow.


## 6. Run the pipeline in FiberDraft Training Studio

The FiberDraft Training tab now includes a browser-side **Route Topology Data Pipeline**. It implements the preparation and evaluation workflow without requiring the user to edit Python configuration cells:

1. Import the existing `train.jsonl`, `validation.jsonl`, and `test.jsonl` split files.
2. Optionally add one batch of new examples carrying `metadata.approval_status="approved"`, `metadata.approved_by`, and `metadata.source_files[]`; assign the entire project batch to one explicit split.
3. Run the pipeline. It validates ordered nodes/roles, intermediate sites, directed adjacent route endpoints, alignment provenance, and scheduled lengths; normalizes source-only evidence; and separates measurement-derived QA from the assistant target.
4. Inspect `source_evidence_audit.json` in the UI. A target may be structurally valid but not supported by the evidence in its original prompt. The strict evidence gate blocks the training JSONL export while the training split has incomplete source evidence.
5. Export the diagnostic ZIP bundle, or export `train.jsonl` separately for Little Fig / Outerflow. Keep validation and test files separate.
6. After training, import a `predictions.jsonl` file containing `pair_id` and a JSON `prediction` object to score the held-out test split. Export the engineering report.

The pipeline does not create or approve labels and does not promote adjacent source appearances into directed A-end/B-end pairs. It operates on existing prepared route-topology chat examples; it does not yet extract a complete training prompt/target pair from raw VSDX or PDF drawings. Raw-source extraction and engineer-reviewed evidence overlays remain a separate ingestion-stage task.

Training hyperparameters and model selection stay in Little Fig or Outerflow. FiberDraft owns evidence lineage, dataset preparation, split integrity, and engineering evaluation.


## 7. Import original sources and build approved examples inside FiberDraft

The Training Studio now presents **FiberDraft Source-to-Training Pipeline** as the primary route-topology intake workflow.

### Source extraction
- **VSDX:** reads the Visio page XML from the archive, extracts shape text and selected shape properties (route/length/site A/site B), retains page and shape identity, and groups same-row text-bearing shapes into schedule rows.
- **PDF:** PDF.js extracts selectable text by page and groups positioned text into rows. Image-only/scanned pages are explicitly flagged; transcribe the visible source record in the manual-evidence area and preserve the original PDF. The importer does not claim OCR accuracy or silently guess scanned table values.
- **KMZ/KML:** the existing FiberDraft geospatial parser reads named site placemarks and named LineStrings, keeps file/folder provenance, geographic line coordinates and lengths, and lists nearest endpoint site candidates. Those candidates are not accepted as engineering associations by proximity alone.

Each source receives a SHA-256 fingerprint. Original files and extracted records are stored in the browser's IndexedDB project archive. The user can export an offline source bundle containing the exact originals, extracted evidence, source manifest, evidence audit, prepared splits and dataset manifest. Browser storage is local to the browser profile; export the bundle for durable transfer/backup.

### Human-reviewed source relationships
For each route segment, the engineer must select a schedule row/page and a named geographic alignment. The selected schedule record must contain both endpoint IDs, the route name and the numeric scheduled length. If A→B direction is not explicit in the source row, the engineer must record a separate direction approval with reviewer identity and a review note. If KMZ/KML endpoint metadata does not prove the alignment pair, the engineer must inspect the geographic alignment and record a separate association approval. Nearest-site candidates are shown for assistance only.

Reviewed schedule and alignment relationships are kept as explicit evidence overlays with reviewer, timestamp, source identity and note. They do not rewrite the original file. Approval fails closed when the selected evidence does not support the target fields.

### Deterministic route-length QA
The source review panel calculates a WGS-84 ellipsoidal length from the selected LineString geometry and compares it to the Visio/PDF scheduled value. It preserves scheduled length, geodesic length, signed/absolute difference and percentage separately in `metadata.deterministic_qa_reference`. Review tolerance is optional and has no default. Without an engineer-configured tolerance the result remains `threshold_not_configured`; the app does not invent a pass/fail threshold. These measurements and flags are excluded from the assistant target.

### Project approval and export
An approved example contains the ordered site chain, route segments, source files and hashes, exact schedule-row references, geographic alignment identity, reviewed association evidence, reviewer identity, timestamp, split and target-to-source audit. The pipeline checks ordered topology, adjacent segment endpoints, role/intermediate-site correctness, source completeness and project-level split leakage.

The project split becomes locked once its first example is approved. Exporting the complete source bundle includes:
- `train.jsonl`, `validation.jsonl`, `test.jsonl`
- dataset `manifest.json` and `source_evidence_audit.json`
- per-project extracted evidence records and original VSDX/PDF/KMZ/KML files
- a source manifest with SHA-256 hashes and archive paths
- deterministic QA stored outside the supervised assistant responses

Upload the training JSONL through the Little Fig UI or Outerflow Model Development workspace. Keep model choice and training hyperparameters there, not in FiberDraft or a Colab notebook. After training, bring back a prediction JSONL and run the held-out engineering evaluator inside FiberDraft.
