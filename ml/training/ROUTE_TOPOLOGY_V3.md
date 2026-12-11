# FiberDraft route-topology v3 preparation and evaluation

The v3 utilities add a source-only evidence normalization layer and a strict
engineering comparison. They do not automatically approve source matches,
create engineering labels, or authorize model deployment.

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
- extracts site-ID mentions from source Visio schedule text in source order;
- distinguishes explicit TO/arrow pairs from multi-site text sequences whose
  direction still needs schedule confirmation;
- preserves alignment names and source filenames;
- marks alignments without explicit source endpoint pairs as unresolved;
- identifies schedule site IDs absent from geographic named-site records;
- never uses the assistant target to construct the normalized source evidence.

Original evidence is retained unchanged alongside the normalized block.

## 3. Run the engineering evaluator on an existing generation run

~~~bash
python ml/training/evaluate_engineering.py \
  --test-uri /content/drive/MyDrive/FiberDraftTraining/prepared/route_topology_pilot_v2/test.jsonl \
  --predictions-uri /content/drive/MyDrive/FiberDraftTraining/artifacts/route_topology_pilot_v2_20261211_032746/evaluation/predictions.jsonl \
  --output-dir /content/drive/MyDrive/FiberDraftTraining/artifacts/route_topology_pilot_v2_20261211_032746/evaluation/engineering
~~~

The evaluator reports granular scores for site identities/order, node roles,
intermediate sites, route sequence/count, directed endpoints, route names,
alignment references, scheduled lengths, length-review flags and engineering
observations. A strict engineering pass requires all target decisions to match.
This is a reference-comparison gate, not a substitute for independent OSP review.

## 4. Add more projects safely

Additional rows must already be source-linked and engineer-approved. Put them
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
- Confirm that route lengths and QA discrepancy flags remain source-derived.
- Add several independent multi-intermediate-site projects.
- Re-run the generation evaluator and engineering evaluator on new held-out
  projects before considering deployment.

The current five-project pilot is too small to establish production
generalization.
