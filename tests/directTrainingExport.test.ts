import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { OGBAKU_REFERENCE_PACKAGE } from '../src/data/ogbakuProject';
import {
  buildDirectTrainingDataset,
  diffEngineeringPackages,
  serializeDpoToJsonl,
  serializeSplitToJsonl,
  type ModelVsOriginalPair,
  type TrainingProjectEntry,
} from '../src/lib/directTrainingExport';
import {
  buildExtractedSourceProjectRows,
  buildModelWorkZipBlob,
  buildOriginalGoldDataset,
  summarizeSourceProject,
} from '../src/lib/sourceDatasetExtractor';
import type { StoredSourceProject } from '../src/lib/sourceIntakeStore';

test('directTrainingExport generates end-to-end OSP design, diagram blueprints, calculations, and domain knowledge rows', () => {
  const entries: TrainingProjectEntry[] = [
    {
      id: OGBAKU_REFERENCE_PACKAGE.id,
      source: 'reference',
      originKind: 'hand_original',
      pkg: OGBAKU_REFERENCE_PACKAGE,
      split: 'train',
      selected: true,
    },
  ];

  const dataset = buildDirectTrainingDataset(
    entries,
    {
      includeDesignAndAssets: true,
      includeCadDiagrams: true,
      includeEngineeringCalculations: true,
      includeDomainKnowledge: true,
    },
    'chat_jsonl'
  );

  assert.ok(dataset.totalRows >= 10, 'expected comprehensive task coverage');
  assert.equal(dataset.taskCounts.design_generate_api, 1);
  assert.equal(dataset.taskCounts.cad_diagram_blueprint, 1);
  assert.equal(dataset.taskCounts.cable_drum_plan, 1);
  assert.equal(dataset.taskCounts.osp_engineering_rules, 1);

  const diagramRow = dataset.splits.train.find((r) => r.taskType === 'cad_diagram_blueprint');
  assert.ok(diagramRow, 'diagram blueprint row should exist');
  assert.ok('sldCableDistributionDiagram' in diagramRow.target);
  assert.ok('trenchAndCrossingProfiles' in diagramRow.target);
  assert.ok('stripMapSceneGraphs' in diagramRow.target);

  const jsonl = serializeSplitToJsonl(dataset.splits.train);
  const firstParsed = JSON.parse(jsonl.trim().split('\n')[0]);
  assert.equal(firstParsed.messages[0].role, 'system');
  assert.equal(firstParsed.messages[1].role, 'user');
  assert.equal(firstParsed.messages[2].role, 'assistant');
});

test('Model Draft vs. Hand-Made Original comparison emits exact diffs, refinement SFT, and DPO preference pairs', () => {
  const modelDraft = JSON.parse(JSON.stringify(OGBAKU_REFERENCE_PACKAGE));
  // Simulate model mistakes compared to hand-made original
  modelDraft.nodes[0].roadName = 'Wrong Model Road';
  modelDraft.nodes[1].isJointBox = !modelDraft.nodes[1].isJointBox;
  modelDraft.crossings = modelDraft.crossings.slice(0, Math.max(0, modelDraft.crossings.length - 1));

  const diff = diffEngineeringPackages(modelDraft, OGBAKU_REFERENCE_PACKAGE);
  assert.ok(diff.totalDifferences >= 2, 'should detect node and crossing differences');
  assert.ok(diff.countsByArea.node >= 2);

  const pair: ModelVsOriginalPair = {
    id: 'ogbaku-model-vs-original',
    label: 'Ogbaku Model Draft vs. Hand-Made Original',
    autoCaptured: true,
    split: 'train',
    modelDraft,
    handOriginal: OGBAKU_REFERENCE_PACKAGE,
    modelSourceLabel: 'gemini-default',
    originalSourceLabel: 'Hand-Made Original',
  };

  const dataset = buildDirectTrainingDataset(
    [],
    {
      includeDesignAndAssets: false,
      includeCadDiagrams: false,
      includeEngineeringCalculations: false,
      includeDomainKnowledge: false,
    },
    'chat_jsonl',
    [pair]
  );

  assert.equal(dataset.comparisonRows.length, 1);
  assert.equal(dataset.taskCounts.model_vs_original_refinement, 1);

  const dpoJsonl = serializeDpoToJsonl(dataset.comparisonRows);
  const dpoObj = JSON.parse(dpoJsonl.trim());
  assert.ok(typeof dpoObj.prompt === 'string');
  assert.ok(typeof dpoObj.chosen === 'string');
  assert.ok(typeof dpoObj.rejected === 'string');
  assert.notEqual(dpoObj.chosen, dpoObj.rejected);
});

test('sourceDatasetExtractor auto-extracts telecom training examples from uploaded .vsdx + .kmz files and isolates Original Gold from Model Work', async () => {
  const uploadedOriginal: StoredSourceProject = {
    project_id: 'asaba-asbuilt-original',
    project_name: 'Asaba As-Built Original',
    split: 'train',
    reviewer: 'Engineer',
    example_slug: 'full_topology',
    engineering_observations: '',
    length_review_tolerance_m: '',
    manual_evidence: [],
    segments: [],
    approved_examples: [],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    source_documents: [
      {
        id: 'doc-vsdx-1',
        name: 'Asaba_AsBuilt.vsdx',
        format: 'vsdx',
        size_bytes: 120000,
        sha256: 'abc123',
        extracted_at: '2026-01-01T00:00:00.000Z',
        page_count: 3,
        named_site_ids: ['DL0401', 'DL0402'],
        alignments: [],
        supporting_text: [],
        warnings: [],
        schedules: [
          {
            text: 'DL0401 TO DL0402 | Nnebisi Road | 48F ADSS | 40mm HDPE | HH1 | HH2 | JO1 | ROAD CROSSING X+4',
            page: 1,
            row_index: 1,
            source_file: 'Asaba_AsBuilt.vsdx',
            source_format: 'vsdx',
          },
        ],
      },
      {
        id: 'doc-kmz-1',
        name: 'Asaba_Route.kmz',
        format: 'kmz',
        size_bytes: 45000,
        sha256: 'def456',
        extracted_at: '2026-01-01T00:00:00.000Z',
        named_site_ids: ['DL0401', 'DL0402'],
        schedules: [],
        supporting_text: [],
        warnings: [],
        alignments: [
          {
            id: 'align-1',
            name: 'Nnebisi Road Main Corridor',
            source_file: 'Asaba_Route.kmz',
            source_format: 'kmz',
            folder_path: ['Asaba', 'Main Route'],
            length_m: 1920,
            coordinate_parts: [[[6.71, 6.2], [6.72, 6.21]]],
            start_site_candidates: [{ site_id: 'DL0401', distance_m: 12 }],
            end_site_candidates: [{ site_id: 'DL0402', distance_m: 18 }],
            explicit_endpoint_pair: { a_end_site_id: 'DL0401', b_end_site_id: 'DL0402' },
          },
        ],
      },
    ],
  };

  const insight = summarizeSourceProject(uploadedOriginal);
  assert.equal(insight.fileCounts.vsdx, 1);
  assert.equal(insight.fileCounts.kmzKml, 1);
  assert.deepEqual(insight.explicitPairs.map((p) => `${p.aEnd}->${p.bEnd}`), ['DL0401->DL0402']);
  assert.ok(insight.detectedChambers.includes('HH1'));
  assert.ok(insight.detectedJoints.includes('JO1'));
  assert.ok(insight.detectedCrossings.some((c) => /ROAD CROSSING/i.test(c)));

  const extractedRows = buildExtractedSourceProjectRows(uploadedOriginal, 'chat_jsonl');
  assert.equal(extractedRows.length, 3);
  assert.ok(extractedRows.some((r) => r.taskType === 'source_kmz_to_asbuilt_schedule'));
  assert.ok(extractedRows.some((r) => r.taskType === 'source_drawing_structure_extraction'));
  assert.ok(extractedRows.some((r) => r.taskType === 'source_route_evidence_reconciliation'));

  const emptyRefDataset = buildDirectTrainingDataset(
    [],
    {
      includeDesignAndAssets: false,
      includeCadDiagrams: false,
      includeEngineeringCalculations: false,
      includeDomainKnowledge: false,
    },
    'chat_jsonl'
  );
  const gold = buildOriginalGoldDataset(
    [uploadedOriginal],
    new Set([uploadedOriginal.project_id]),
    emptyRefDataset,
    'chat_jsonl'
  );
  assert.equal(gold.manifest.dataset_track, 'original_hand_made_gold');
  assert.equal(gold.manifest.contains_ai_model_outputs, false);
  assert.equal(gold.totalRows, 3);

  // Verify Model Work zip is cleanly separated into model_work_*.jsonl + refinement_sft.jsonl + preference_dpo.jsonl
  const modelDraft = JSON.parse(JSON.stringify(OGBAKU_REFERENCE_PACKAGE));
  modelDraft.nodes[0].roadName = 'AI Draft Road';
  const modelDataset = buildDirectTrainingDataset(
    [
      {
        id: 'ai-project-1',
        source: 'active',
        originKind: 'model_generated',
        pkg: modelDraft,
        split: 'train',
        selected: true,
      },
    ],
    {
      includeDesignAndAssets: true,
      includeCadDiagrams: false,
      includeEngineeringCalculations: false,
      includeDomainKnowledge: false,
    },
    'chat_jsonl',
    [
      {
        id: 'pair-1',
        label: 'AI vs Original',
        autoCaptured: false,
        split: 'train',
        modelDraft,
        handOriginal: OGBAKU_REFERENCE_PACKAGE,
        modelSourceLabel: 'gemini',
        originalSourceLabel: 'Hand Original',
      },
    ]
  );

  const modelZipBlob = await buildModelWorkZipBlob(modelDataset, []);
  const loadedZip = await JSZip.loadAsync(await modelZipBlob.arrayBuffer());
  assert.ok(loadedZip.file('model_work_train.jsonl'), 'should have isolated model_work_train.jsonl');
  assert.ok(loadedZip.file('refinement_sft.jsonl'), 'should have refinement_sft.jsonl');
  assert.ok(loadedZip.file('preference_dpo.jsonl'), 'should have preference_dpo.jsonl');
  const manifestJson = JSON.parse(await loadedZip.file('manifest.json')!.async('string'));
  assert.equal(manifestJson.dataset_track, 'fibredraft_model_work_and_comparisons');
  assert.equal(manifestJson.isolated_from_original_gold, true);
});

test('Globe field notes, rich BoQ, and built-in reference PDF extraction flow cleanly into Original Gold dataset', async () => {
  const { REFERENCE_BLUEPRINTS } = await import('../src/data/referenceCorpus');
  const { summarizeExtractedReferencePdf } = await import('../src/lib/sourceDatasetExtractor');

  const pkgWithGlobeNotes = {
    ...JSON.parse(JSON.stringify(OGBAKU_REFERENCE_PACKAGE)),
    globeNotes: [
      {
        id: 'gn-1',
        title: 'Dual carriageway crossing',
        category: 'crossing' as const,
        body: 'Requires 24m HDD thrustbore under asphalt expressway',
        lat: 5.56012,
        lon: 6.95234,
        nearNodeId: 'HH03',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        source: 'user-edit' as const,
      },
    ],
  };

  const direct = buildDirectTrainingDataset(
    [
      {
        id: pkgWithGlobeNotes.id,
        source: 'reference',
        originKind: 'hand_original',
        pkg: pkgWithGlobeNotes,
        split: 'train',
        selected: true,
      },
    ],
    {
      includeDesignAndAssets: true,
      includeCadDiagrams: false,
      includeEngineeringCalculations: true,
      includeDomainKnowledge: false,
    },
    'chat_jsonl'
  );

  assert.equal(direct.taskCounts.globe_field_observations, 1, 'Expected globe_field_observations training row');
  const boqRow = direct.splits.train.find((r) => r.taskType === 'boq_generation');
  assert.ok(boqRow, 'Expected boq_generation row');
  const boqReport = (boqRow.target as { boqReport: { items: unknown[]; categorySummary: unknown[] } }).boqReport;
  assert.ok(boqReport.items.length >= 20, 'Expected rich multi-section BoQ in training export');
  assert.ok(boqReport.categorySummary.length >= 8);

  const asabaBp = REFERENCE_BLUEPRINTS.find((bp) => bp.id === 'ref-asaba')!;
  const mockPdfFile = new File(['%PDF-1.4'], 'DL0082_As_Built_Drawing__Asaba__6bdb69cc.pdf', {
    type: 'application/pdf',
  });
  const refPdfRecord = summarizeExtractedReferencePdf(
    asabaBp,
    {
      id: 'pdf-asaba',
      name: mockPdfFile.name,
      format: 'pdf',
      size_bytes: 12000,
      sha256: 'asaba123',
      extracted_at: '2026-01-01T00:00:00.000Z',
      page_count: 15,
      named_site_ids: ['DL2783', 'DL0082', 'T2605'],
      alignments: [],
      supporting_text: [],
      warnings: [],
      original_file: mockPdfFile,
      schedules: [
        {
          text: 'DL2783 TO DL0082 | 96F | MH01 | MH02 | JB1 | ROAD CROSSING',
          page: 1,
          row_index: 1,
          source_file: mockPdfFile.name,
          source_format: 'pdf',
        },
      ],
    },
    'test',
    true
  );

  const gold = buildOriginalGoldDataset([], new Set(), direct, 'chat_jsonl', [refPdfRecord]);
  assert.equal(gold.extractedReferencePdfCount, 1);
  assert.equal(gold.taskCounts.reference_pdf_drawing_extraction, 1);
  assert.equal(gold.taskCounts.reference_pdf_design_synthesis, 1);
  assert.equal(gold.splits.test.length, 2);
});


