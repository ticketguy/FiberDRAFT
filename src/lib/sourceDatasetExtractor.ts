import JSZip from 'jszip';
import type { ReferenceBlueprintRecord } from '../types/engineering';
import type { ExtractedSourceDocument, ScheduleFragment } from './routeSourceIngestion';
import { normalizeRouteEvidence } from './routeTopologyPipeline';
import type { StoredSourceProject } from './sourceIntakeStore';
import {
  type DatasetSplit,
  type DirectTrainingDataset,
  type GeneratedTrainingRow,
  type TrainingExportFormat,
  type TrainingProjectEntry,
  serializeDpoToJsonl,
  serializeSplitToJsonl,
} from './directTrainingExport';

export interface ExtractedReferencePdfRecord {
  blueprint: ReferenceBlueprintRecord;
  document: ExtractedSourceDocument;
  split: DatasetSplit;
  selected: boolean;
  siteIds: string[];
  detectedChambers: string[];
  detectedJoints: string[];
  detectedCrossings: string[];
  detectedCableSpecs: string[];
  fragmentCount: number;
}

export interface SourceProjectInsight {
  projectId: string;
  projectName: string;
  split: DatasetSplit;
  fileCounts: {
    vsdx: number;
    pdf: number;
    kmzKml: number;
    total: number;
  };
  siteIds: string[];
  alignmentCount: number;
  totalGeodesicMeters: number;
  fragmentCount: number;
  explicitPairs: Array<{ aEnd: string; bEnd: string; sourceText: string }>;
  detectedChambers: string[];
  detectedJoints: string[];
  detectedCrossings: string[];
  detectedCableSpecs: string[];
  warnings: string[];
}

export interface OriginalGoldBundleResult {
  format: TrainingExportFormat;
  splits: Record<DatasetSplit, GeneratedTrainingRow[]>;
  taskCounts: Record<string, number>;
  projectSplits: Record<DatasetSplit, string[]>;
  uploadedProjectCount: number;
  referenceProjectCount: number;
  extractedReferencePdfCount: number;
  totalRows: number;
  manifest: Record<string, unknown>;
}

const SOURCE_SYSTEM_INSTRUCTION =
  'You are FibreDraft OSP Engineering Model — an expert Telecom Outside Plant (OSP) Fibre Optic Engineer and As-Built/LLD CAD Drafter. Learn directly from real engineer-authored Visio (.vsdx), PDF drawings, and KMZ/KML route alignments. Extract ordered route topology, chamber/manhole/joint-box placement, crossing specifications, sheet structure, and QA gaps strictly from verifiable source evidence without inventing coordinates or fabricating unconfirmed links.';

const CHAMBER_RE = /\b(?:HH|MH|CH|CHAMBER|HANDHOLE|MANHOLE)\s*[-#:]?\s*\d+[A-Z]?\b/gi;
const JOINT_RE = /\b(?:JO|JB|JC|SPLICE|JOINT\s*BOX)\s*[-#:]?\s*\d*[A-Z]?\b/gi;
const CROSSING_RE =
  /\b(?:ROAD\s+CROSSING|CULVERT\s+CROSSING|DRAINAGE\s+CROSSING|BRIDGE\s+CROSSING|RAIL\s+CROSSING|THRUST\s+BORING|HDD|OPEN\s+CUT|X\s*\+\s*[24]|GI\s+PIPE|GALVANIZED\s+PIPE|SLEEVE)\b/gi;
const CABLE_SPEC_RE =
  /\b(?:\d{1,3}\s*(?:F|CORE|CORES)\b(?:\s*(?:SM|ADSS|ARMOU?RED|DUCT|OF|FIBER|FIBRE))?|\d{2,3}\s*MM\s*HDPE|HDPE\s*\d{2,3}\s*MM)\b/gi;

function slugify(value: string): string {
  const cleaned = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned.slice(0, 48) || 'original_project';
}

function uniqueStrings(values: string[], limit = 120): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const key = cleaned.toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function messageText(content: string | Array<Record<string, unknown>>): string {
  if (typeof content === 'string') return content;
  return content.filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => String(block.text)).join("\\n");
}

function formatSourceRowRecord(
  format: TrainingExportFormat,
  promptPayload: Record<string, unknown>,
  targetPayload: Record<string, unknown>,
  metadata: Record<string, unknown>
): Record<string, unknown> {
  const userContent = JSON.stringify(promptPayload);
  const assistantContent = JSON.stringify(targetPayload);

  if (format === 'gemini_sft') {
    return {
      systemInstruction: {
        role: 'system',
        parts: [{ text: SOURCE_SYSTEM_INSTRUCTION }],
      },
      contents: [
        { role: 'user', parts: [{ text: userContent }] },
        { role: 'model', parts: [{ text: assistantContent }] },
      ],
    };
  }

  return {
    messages: [
      { role: 'system', content: SOURCE_SYSTEM_INSTRUCTION },
      { role: 'user', content: userContent },
      { role: 'assistant', content: assistantContent },
    ],
    metadata,
  };
}

function buildNormalizedEvidenceForProject(project: StoredSourceProject): Record<string, unknown> {
  const scheduleDocs = project.source_documents.filter((doc) => doc.schedules.length > 0);
  const kmzDocs = project.source_documents.filter((doc) => doc.format === 'kmz' || doc.format === 'kml');

  const visioRouteSchedules = scheduleDocs.map((doc) => ({
    drawing: doc.name,
    source_format: doc.format,
    text_fragments: doc.schedules.slice(0, 260).map((frag) => ({
      text: frag.text,
      page: frag.page,
      row_index: frag.row_index,
      shape_id: frag.shape_id,
      shape_name: frag.shape_name,
    })),
  }));

  if (project.manual_evidence.length > 0) {
    visioRouteSchedules.push({
      drawing: 'engineer_manual_transcriptions',
      source_format: 'pdf',
      text_fragments: project.manual_evidence.map((frag) => ({
        text: frag.text,
        page: frag.page,
        row_index: frag.row_index,
        shape_id: frag.shape_id,
        shape_name: frag.shape_name,
      })),
    });
  }

  const allAlignments = kmzDocs.flatMap((doc) =>
    doc.alignments.map((align) => ({
      name: align.name,
      source_file: align.source_file,
      folder: align.folder_path.join(' / '),
      geodesic_length_m: Math.round(align.length_m),
      a_end_site_id: align.explicit_endpoint_pair?.a_end_site_id,
      b_end_site_id: align.explicit_endpoint_pair?.b_end_site_id,
      start_site_candidates: align.start_site_candidates.slice(0, 3),
      end_site_candidates: align.end_site_candidates.slice(0, 3),
    }))
  );

  const geoNamedSiteIds = uniqueStrings(
    kmzDocs.flatMap((doc) => doc.named_site_ids),
    200
  );

  return normalizeRouteEvidence({
    project_id: project.project_id,
    source_evidence: {
      visio_route_schedules: visioRouteSchedules,
      geographic_sources: {
        named_site_ids: geoNamedSiteIds,
        alignments: allAlignments,
      },
    },
  });
}

function groupFragmentsByPage(
  docs: Array<Omit<ExtractedSourceDocument, 'original_file'>>,
  manualEvidence: ScheduleFragment[]
): Array<{
  source_file: string;
  format: string;
  page: number;
  schedule_rows: string[];
  engineering_notes: string[];
}> {
  const pages: Array<{
    source_file: string;
    format: string;
    page: number;
    schedule_rows: string[];
    engineering_notes: string[];
  }> = [];

  for (const doc of docs) {
    if (doc.schedules.length === 0) continue;
    const byPage = new Map<number, ScheduleFragment[]>();
    for (const frag of doc.schedules) {
      const pageNum = frag.page ?? 1;
      const list = byPage.get(pageNum) ?? [];
      list.push(frag);
      byPage.set(pageNum, list);
    }

    for (const [page, frags] of [...byPage.entries()].sort((a, b) => a[0] - b[0])) {
      const scheduleRows = uniqueStrings(
        frags
          .filter((f) => f.row_index !== undefined || f.text.includes('|'))
          .map((f) => f.text),
        40
      );
      const otherNotes = uniqueStrings(
        frags
          .filter((f) => f.row_index === undefined && !f.text.includes('|') && f.text.length >= 4)
          .map((f) => f.text),
        40
      );
      pages.push({
        source_file: doc.name,
        format: doc.format,
        page,
        schedule_rows: scheduleRows,
        engineering_notes: otherNotes,
      });
    }
  }

  if (manualEvidence.length > 0) {
    pages.push({
      source_file: 'engineer_manual_transcriptions',
      format: 'manual_transcription',
      page: 1,
      schedule_rows: uniqueStrings(manualEvidence.map((m) => m.text), 50),
      engineering_notes: [],
    });
  }

  return pages.slice(0, 24);
}

export function summarizeSourceProject(project: StoredSourceProject): SourceProjectInsight {
  const vsdxDocs = project.source_documents.filter((d) => d.format === 'vsdx');
  const pdfDocs = project.source_documents.filter((d) => d.format === 'pdf');
  const kmzDocs = project.source_documents.filter((d) => d.format === 'kmz' || d.format === 'kml');

  const allFragments: ScheduleFragment[] = [
    ...project.source_documents.flatMap((d) => d.schedules),
    ...project.manual_evidence,
  ];
  const combinedText = allFragments.map((f) => f.text).join('\n');

  const normalized = buildNormalizedEvidenceForProject(project) as {
    visio_schedules?: Array<{
      explicit_directed_pairs?: Array<{
        a_end_site_id: string;
        b_end_site_id: string;
        source_text: string;
      }>;
    }>;
  };

  const explicitPairs: Array<{ aEnd: string; bEnd: string; sourceText: string }> = [];
  const seenPairKeys = new Set<string>();
  for (const sched of normalized.visio_schedules ?? []) {
    for (const pair of sched.explicit_directed_pairs ?? []) {
      const key = `${pair.a_end_site_id}->${pair.b_end_site_id}`;
      if (seenPairKeys.has(key)) continue;
      seenPairKeys.add(key);
      explicitPairs.push({
        aEnd: pair.a_end_site_id,
        bEnd: pair.b_end_site_id,
        sourceText: pair.source_text.slice(0, 140),
      });
    }
  }

  for (const doc of kmzDocs) {
    for (const align of doc.alignments) {
      if (!align.explicit_endpoint_pair) continue;
      const key = `${align.explicit_endpoint_pair.a_end_site_id}->${align.explicit_endpoint_pair.b_end_site_id}`;
      if (seenPairKeys.has(key)) continue;
      seenPairKeys.add(key);
      explicitPairs.push({
        aEnd: align.explicit_endpoint_pair.a_end_site_id,
        bEnd: align.explicit_endpoint_pair.b_end_site_id,
        sourceText: `${align.name} (${align.source_file})`,
      });
    }
  }

  const allAlignments = kmzDocs.flatMap((d) => d.alignments);
  const totalGeodesicMeters = Math.round(
    allAlignments.reduce((sum, item) => sum + (Number.isFinite(item.length_m) ? item.length_m : 0), 0)
  );

  return {
    projectId: project.project_id,
    projectName: project.project_name || project.project_id,
    split: project.split,
    fileCounts: {
      vsdx: vsdxDocs.length,
      pdf: pdfDocs.length,
      kmzKml: kmzDocs.length,
      total: project.source_documents.length,
    },
    siteIds: uniqueStrings(
      project.source_documents.flatMap((d) => d.named_site_ids),
      200
    ),
    alignmentCount: allAlignments.length,
    totalGeodesicMeters,
    fragmentCount: allFragments.length,
    explicitPairs,
    detectedChambers: uniqueStrings([...combinedText.matchAll(CHAMBER_RE)].map((m) => m[0]), 80),
    detectedJoints: uniqueStrings([...combinedText.matchAll(JOINT_RE)].map((m) => m[0]), 40),
    detectedCrossings: uniqueStrings([...combinedText.matchAll(CROSSING_RE)].map((m) => m[0]), 40),
    detectedCableSpecs: uniqueStrings([...combinedText.matchAll(CABLE_SPEC_RE)].map((m) => m[0]), 24),
    warnings: uniqueStrings(project.source_documents.flatMap((d) => d.warnings), 20),
  };
}

/**
 * Extracts clean, high-signal telecom training examples directly from a user's
 * real uploaded original files (.vsdx, .pdf, .kmz, .kml) without requiring tedious
 * manual segment-by-segment forms.
 */
export function buildExtractedSourceProjectRows(
  project: StoredSourceProject,
  format: TrainingExportFormat
): GeneratedTrainingRow[] {
  if (!project.source_documents.length && !project.manual_evidence.length && !project.approved_examples.length) {
    return [];
  }

  const rows: GeneratedTrainingRow[] = [];
  const projectSlug = slugify(project.project_id || project.project_name);
  const projectTitle = project.project_name || project.project_id;
  const insight = summarizeSourceProject(project);
  const normalizedEvidence = buildNormalizedEvidenceForProject(project) as Record<string, any>;

  const drawingDocs = project.source_documents.filter((d) => d.format === 'vsdx' || d.format === 'pdf') as unknown as Array<Omit<ExtractedSourceDocument, 'original_file'>>;
  const kmzDocs = project.source_documents.filter((d) => d.format === 'kmz' || d.format === 'kml');
  const pageBreakdown = groupFragmentsByPage(drawingDocs, project.manual_evidence);

  const kmzInputSummary = kmzDocs.flatMap((doc) =>
    doc.alignments.slice(0, 60).map((align) => ({
      alignment_name: align.name,
      source_file: align.source_file,
      folder_path: align.folder_path,
      geodesic_length_m: Math.round(align.length_m),
      explicit_endpoint_pair: align.explicit_endpoint_pair ?? null,
      nearest_start_sites: align.start_site_candidates.slice(0, 3),
      nearest_end_sites: align.end_site_candidates.slice(0, 3),
    }))
  );

  const sourceManifestSummary = project.source_documents.map((doc) => ({
    name: doc.name,
    format: doc.format,
    sha256: doc.sha256,
    page_count: doc.page_count ?? null,
    fragment_count: doc.schedules.length,
    alignment_count: doc.alignments.length,
  }));

  const pushRow = (
    taskType: string,
    prompt: Record<string, unknown>,
    target: Record<string, unknown>
  ) => {
    const pairId = `src_${projectSlug}__${taskType}`;
    const metadata = {
      pair_id: pairId,
      project_id: projectSlug,
      project_title: projectTitle,
      task_type: taskType,
      split: project.split,
      dataset_track: 'original_hand_made_gold',
      origin_kind: 'hand_original',
      source_origin: 'uploaded_original_files',
      source_files: sourceManifestSummary,
    };
    rows.push({
      pairId,
      projectId: projectSlug,
      projectTitle,
      taskType,
      split: project.split,
      prompt,
      target,
      jsonlRecord: formatSourceRowRecord(format, prompt, target, metadata),
    });
  };

  // 1. KMZ/KML -> Real Engineer As-Built / Visio Drawing Translation (Highest-value telecom task!)
  if (kmzDocs.length > 0 && (drawingDocs.length > 0 || project.manual_evidence.length > 0)) {
    const prompt = {
      task_type: 'source_kmz_to_asbuilt_schedule',
      instruction:
        'Given the raw field KMZ/KML route alignments, folder structure, and site pins for this original telecom project, produce the engineer-grade As-Built/LLD drawing structure: explicit directed route links, chamber/manhole and joint-box inventory, crossing callouts, cable/duct specifications, and sheet schedule organization.',
      input: {
        project_name: projectTitle,
        kmz_named_site_ids: uniqueStrings(kmzDocs.flatMap((d) => d.named_site_ids), 120),
        kmz_alignments: kmzInputSummary,
        total_geodesic_length_m: insight.totalGeodesicMeters,
      },
    };
    const target = {
      project_name: projectTitle,
      drawing_files: drawingDocs.map((d) => ({ name: d.name, format: d.format, pages: d.page_count ?? null })),
      verified_site_ids: insight.siteIds,
      explicit_directed_routes: insight.explicitPairs,
      detected_cable_and_duct_specs: insight.detectedCableSpecs,
      chamber_and_manhole_markers: insight.detectedChambers,
      joint_box_markers: insight.detectedJoints,
      crossing_callouts: insight.detectedCrossings,
      sheet_schedules: pageBreakdown,
    };
    pushRow('source_kmz_to_asbuilt_schedule', prompt, target);
  }

  // 2. Original Visio (.vsdx) / PDF Drafting & Sheet Structure Extraction
  if (pageBreakdown.length > 0) {
    const rawPreviewFragments = drawingDocs
      .flatMap((doc) =>
        doc.schedules.slice(0, 120).map((frag) => ({
          file: doc.name,
          page: frag.page ?? 1,
          shape_name: frag.shape_name ?? null,
          text: frag.text,
        }))
      )
      .slice(0, 160);

    const prompt = {
      task_type: 'source_drawing_structure_extraction',
      instruction:
        'Read the extracted text and shape fragments from this engineer-authored Visio (.vsdx) or PDF telecom drawing. Organize them into a structured As-Built/LLD engineering index: site IDs, explicit A-to-B links, chambers/manholes, joint boxes, crossings, cable/duct specifications, and page-by-page schedule tables.',
      input: {
        project_name: projectTitle,
        source_drawings: drawingDocs.map((d) => ({
          name: d.name,
          format: d.format,
          page_count: d.page_count ?? null,
        })),
        extracted_fragments: rawPreviewFragments,
      },
    };
    const target = {
      project_name: projectTitle,
      site_ids: insight.siteIds,
      explicit_directed_routes: insight.explicitPairs,
      cable_and_duct_specs: insight.detectedCableSpecs,
      chambers_and_manholes: insight.detectedChambers,
      joint_boxes: insight.detectedJoints,
      crossings: insight.detectedCrossings,
      pages: pageBreakdown,
      source_warnings: insight.warnings,
    };
    pushRow('source_drawing_structure_extraction', prompt, target);
  }

  // 3. Source-Backed Route Topology & Evidence QA Reconciliation
  if (kmzDocs.length > 0 || insight.explicitPairs.length > 0) {
    const coverage = normalizedEvidence.site_id_coverage ?? {
      visio_site_ids_in_first_appearance_order: [],
      geographic_named_site_ids: [],
      schedule_ids_not_named_in_geographic_sources: [],
    };
    const unresolvedAlignments = kmzInputSummary
      .filter((a) => !a.explicit_endpoint_pair)
      .map((a) => ({
        alignment_name: a.alignment_name,
        source_file: a.source_file,
        nearest_start_sites: a.nearest_start_sites,
        nearest_end_sites: a.nearest_end_sites,
      }));

    const prompt = {
      task_type: 'source_route_evidence_reconciliation',
      instruction:
        'Audit the telecom source evidence for this project. Report verified site IDs, explicit A-to-B links confirmed by source text or KMZ metadata, site IDs present in drawings but missing from KMZ, and KMZ alignments that still require engineer confirmation before locking endpoint direction. Never guess unverified endpoint pairs from proximity alone.',
      input: {
        project_name: projectTitle,
        normalized_route_evidence: normalizedEvidence,
      },
    };
    const target = {
      project_name: projectTitle,
      verified_explicit_links: insight.explicitPairs,
      site_id_coverage: coverage,
      alignments_requiring_endpoint_confirmation: unresolvedAlignments,
      qualitative_observations: [
        ...(project.engineering_observations
          ? project.engineering_observations
              .split(/\r?\n/)
              .map((line) => line.trim())
              .filter(Boolean)
          : []),
        ...insight.warnings,
      ],
    };
    pushRow('source_route_evidence_reconciliation', prompt, target);
  }

  // 4. Include any strictly audited Route-Topology examples the engineer approved for this project
  for (const approved of project.approved_examples ?? []) {
    const userMsg = approved.messages?.find((m) => m.role === 'user')?.content;
    const assistantMsg = approved.messages?.find((m) => m.role === 'assistant')?.content;
    if (!userMsg || !assistantMsg) continue;
    try {
      const parsedPrompt = JSON.parse(messageText(userMsg)) as Record<string, unknown>;
      const parsedTarget = JSON.parse(messageText(assistantMsg)) as Record<string, unknown>;
      const pairId = String(approved.metadata?.pair_id || `src_${projectSlug}__approved_route`);
      const taskType = String(approved.metadata?.task_type || 'approved_route_topology');
      rows.push({
        pairId,
        projectId: projectSlug,
        projectTitle,
        taskType,
        split: project.split,
        prompt: parsedPrompt,
        target: parsedTarget,
        jsonlRecord: formatSourceRowRecord(format, parsedPrompt, parsedTarget, {
          ...approved.metadata,
          dataset_track: 'original_hand_made_gold',
          origin_kind: 'hand_original',
        }),
      });
    } catch {
      // Skip malformed legacy rows safely
    }
  }

  return rows;
}

/**
 * Summarizes an auto-extracted built-in reference PDF (from /assets/aistudio/*.pdf)
 * into clean, model-ready telecom insight fields.
 */
export function summarizeExtractedReferencePdf(
  blueprint: ReferenceBlueprintRecord,
  document: ExtractedSourceDocument,
  split: DatasetSplit,
  selected = true
): ExtractedReferencePdfRecord {
  const combinedText = document.schedules.map((f) => f.text).join('\n');
  return {
    blueprint,
    document,
    split,
    selected,
    siteIds: uniqueStrings(document.named_site_ids, 200),
    detectedChambers: uniqueStrings([...combinedText.matchAll(CHAMBER_RE)].map((m) => m[0]), 120),
    detectedJoints: uniqueStrings([...combinedText.matchAll(JOINT_RE)].map((m) => m[0]), 60),
    detectedCrossings: uniqueStrings([...combinedText.matchAll(CROSSING_RE)].map((m) => m[0]), 60),
    detectedCableSpecs: uniqueStrings([...combinedText.matchAll(CABLE_SPEC_RE)].map((m) => m[0]), 30),
    fragmentCount: document.schedules.length,
  };
}

/**
 * Turns an auto-extracted built-in reference PDF into structured, clean, well-arranged
 * Original Hand-Made Gold training rows (so ALL 9 uploaded reference PDFs teach the model directly).
 */
export function buildReferencePdfTrainingRows(
  record: ExtractedReferencePdfRecord,
  format: TrainingExportFormat
): GeneratedTrainingRow[] {
  const { blueprint, document, split } = record;
  const projectSlug = slugify(blueprint.id || blueprint.fibreCode || blueprint.name);
  const pages = groupFragmentsByPage([document], []);
  const rows: GeneratedTrainingRow[] = [];

  const pushRefRow = (
    taskType: string,
    prompt: Record<string, unknown>,
    target: Record<string, unknown>
  ) => {
    const pairId = `refpdf_${projectSlug}__${taskType}`;
    const metadata = {
      pair_id: pairId,
      project_id: projectSlug,
      project_title: blueprint.name,
      fibre_code: blueprint.fibreCode,
      stage: blueprint.stage,
      task_type: taskType,
      split,
      dataset_track: 'original_hand_made_gold',
      origin_kind: 'hand_original',
      source_origin: 'builtin_reference_pdf',
      source_pdf: document.name,
      source_sha256: document.sha256,
    };
    rows.push({
      pairId,
      projectId: projectSlug,
      projectTitle: blueprint.name,
      taskType,
      split,
      prompt,
      target,
      jsonlRecord: formatSourceRowRecord(format, prompt, target, metadata),
    });
  };

  // 1. Original PDF Drawing -> Structured Telecom Engineering Design & QA Index
  const rawPreviewFragments = document.schedules.slice(0, 180).map((frag) => ({
    page: frag.page ?? 1,
    text: frag.text,
  }));

  pushRefRow(
    'reference_pdf_drawing_extraction',
    {
      task_type: 'reference_pdf_drawing_extraction',
      instruction:
        'Analyze the extracted text fragments from this real engineer-authored Telecom As-Built / LLD PDF drawing. Organize the drawing into a complete, structured telecom specification: route code, stage, drafting template, site IDs, chamber/manhole inventory, joint closures, crossings, cable/duct specs, page-by-page schedules, and QA findings.',
      input: {
        pdf_file: document.name,
        page_count: document.page_count ?? blueprint.sheetCount,
        extracted_fragments: rawPreviewFragments,
      },
    },
    {
      drawing_identity: {
        name: blueprint.name,
        fibre_code: blueprint.fibreCode,
        region: blueprint.region,
        stage: blueprint.stage,
        total_route_meters: blueprint.totalRouteMeters,
        expected_node_count: blueprint.nodeCount,
        sheet_count: blueprint.sheetCount,
      },
      drafting_conventions: {
        title_block_style: blueprint.titleBlockStyle,
        drafting_style: blueprint.draftingStyle,
        node_prefix: blueprint.nodePrefix,
        distribution_style: blueprint.distributionStyle,
        key_patterns: blueprint.keyPatterns,
      },
      extracted_inventory: {
        site_ids: record.siteIds,
        chambers_and_manholes: record.detectedChambers,
        joint_boxes: record.detectedJoints,
        crossings: record.detectedCrossings,
        cable_and_duct_specs: record.detectedCableSpecs,
      },
      sheet_by_sheet_schedules: pages,
      known_qa_signature: blueprint.qaSignature,
    }
  );

  // 2. Telecom Drawing Specification -> Full Sheet Organization & Drafting Plan
  pushRefRow(
    'reference_pdf_design_synthesis',
    {
      task_type: 'reference_pdf_design_synthesis',
      instruction:
        'Given the route code, region, stage, site IDs, and length of this original telecom corridor, specify the complete As-Built/LLD drawing set structure, sheet count, chamber prefixing, crossing callout standards, and QA checklist learned from real field drawings.',
      input: {
        fibre_code: blueprint.fibreCode,
        region: blueprint.region,
        stage: blueprint.stage,
        total_route_meters: blueprint.totalRouteMeters,
        site_ids: record.siteIds,
      },
    },
    {
      recommended_sheet_count: blueprint.sheetCount,
      expected_chambers: blueprint.nodeCount,
      node_prefix: blueprint.nodePrefix,
      title_block_style: blueprint.titleBlockStyle,
      drafting_style: blueprint.draftingStyle,
      distribution_style: blueprint.distributionStyle,
      cable_and_duct_specs: record.detectedCableSpecs,
      crossing_patterns: record.detectedCrossings,
      key_drafting_patterns: blueprint.keyPatterns,
      qa_audit_watchlist: blueprint.qaSignature,
      page_structure_summary: pages.map((p) => ({
        page: p.page,
        schedule_row_count: p.schedule_rows.length,
        note_count: p.engineering_notes.length,
        sample_rows: p.schedule_rows.slice(0, 6),
      })),
    }
  );

  return rows;
}

/**
 * Combines pure Original Hand-Made Gold datasets:
 *  - Uploaded real telecom files (.vsdx, .pdf, .kmz, .kml)
 *  - Auto-extracted Built-In Original Reference PDFs (all 9 real uploaded PDFs)
 *  - Built-in Original Structured Reference Drawings (ONLY hand_original, NEVER model_generated drafts)
 */
export function buildOriginalGoldDataset(
  uploadedProjects: StoredSourceProject[],
  selectedUploadedIds: Set<string>,
  referenceDataset: DirectTrainingDataset,
  format: TrainingExportFormat,
  extractedReferencePdfs: ExtractedReferencePdfRecord[] = []
): OriginalGoldBundleResult {
  const splits: Record<DatasetSplit, GeneratedTrainingRow[]> = {
    train: [...referenceDataset.splits.train],
    validation: [...referenceDataset.splits.validation],
    test: [...referenceDataset.splits.test],
  };

  const projectSplits: Record<DatasetSplit, string[]> = {
    train: [...referenceDataset.projectSplits.train],
    validation: [...referenceDataset.projectSplits.validation],
    test: [...referenceDataset.projectSplits.test],
  };

  const taskCounts: Record<string, number> = { ...referenceDataset.taskCounts };
  let uploadedProjectCount = 0;
  let extractedReferencePdfCount = 0;

  for (const project of uploadedProjects) {
    if (!selectedUploadedIds.has(project.project_id)) continue;
    const rows = buildExtractedSourceProjectRows(project, format);
    if (!rows.length) continue;

    uploadedProjectCount += 1;
    const slug = slugify(project.project_id || project.project_name);
    if (!projectSplits[project.split].includes(slug)) {
      projectSplits[project.split].push(slug);
    }
    for (const row of rows) {
      splits[row.split].push(row);
      taskCounts[row.taskType] = (taskCounts[row.taskType] ?? 0) + 1;
    }
  }

  for (const refPdf of extractedReferencePdfs) {
    if (!refPdf.selected) continue;
    const rows = buildReferencePdfTrainingRows(refPdf, format);
    if (!rows.length) continue;

    extractedReferencePdfCount += 1;
    const slug = slugify(refPdf.blueprint.id || refPdf.blueprint.fibreCode);
    if (!projectSplits[refPdf.split].includes(slug)) {
      projectSplits[refPdf.split].push(slug);
    }
    for (const row of rows) {
      splits[row.split].push(row);
      taskCounts[row.taskType] = (taskCounts[row.taskType] ?? 0) + 1;
    }
  }

  const totalRows = splits.train.length + splits.validation.length + splits.test.length;
  const referenceProjectCount =
    referenceDataset.projectSplits.train.length +
    referenceDataset.projectSplits.validation.length +
    referenceDataset.projectSplits.test.length;

  const manifest = {
    schema: 'fibredraft.original_hand_made_gold_dataset.v2',
    dataset_track: 'original_hand_made_gold',
    contains_ai_model_outputs: false,
    generated_at: new Date().toISOString(),
    format,
    purpose:
      'Pure engineer-authored original telecom As-Built/LLD training dataset extracted from real .vsdx, .pdf, .kmz/.kml files, all 9 built-in reference PDFs, and structured original reference drawings (strictly isolated from FibreDraft AI model outputs).',
    total_examples: totalRows,
    uploaded_original_projects: uploadedProjectCount,
    reference_original_projects: referenceProjectCount,
    extracted_reference_pdfs: extractedReferencePdfCount,
    split_counts: {
      train: splits.train.length,
      validation: splits.validation.length,
      test: splits.test.length,
    },
    project_splits: projectSplits,
    project_leakage_prevented: true,
    task_counts: taskCounts,
  };

  return {
    format,
    splits,
    taskCounts,
    projectSplits,
    uploadedProjectCount,
    referenceProjectCount,
    extractedReferencePdfCount,
    totalRows,
    manifest,
  };
}

export async function buildOriginalGoldZipBlob(
  goldDataset: OriginalGoldBundleResult,
  selectedUploadedProjects: StoredSourceProject[],
  sourceFileBlobsByProjectId: Map<string, Map<string, File>>,
  selectedReferenceEntries: TrainingProjectEntry[],
  extractedReferencePdfs: ExtractedReferencePdfRecord[] = []
): Promise<Blob> {
  const zip = new JSZip();

  for (const split of ['train', 'validation', 'test'] as const) {
    zip.file(`${split}.jsonl`, serializeSplitToJsonl(goldDataset.splits[split]));
  }
  zip.file('manifest.json', JSON.stringify(goldDataset.manifest, null, 2) + '\n');

  const sourceRoot = zip.folder('source_files');
  for (const project of selectedUploadedProjects) {
    const fileMap = sourceFileBlobsByProjectId.get(project.project_id);
    if (!fileMap || fileMap.size === 0) continue;
    const projectFolder = sourceRoot?.folder(slugify(project.project_id || project.project_name));
    for (const doc of project.source_documents) {
      const file = fileMap.get(doc.id);
      if (file) {
        projectFolder?.file(file.name, file);
      }
    }
  }

  const selectedRefPdfs = extractedReferencePdfs.filter(
    (r) => r.selected && Boolean(r.document.original_file)
  );
  if (selectedRefPdfs.length > 0) {
    const refPdfFolder = sourceRoot?.folder('builtin_reference_pdfs');
    for (const refPdf of selectedRefPdfs) {
      refPdfFolder?.file(refPdf.document.original_file.name, refPdf.document.original_file);
    }
  }

  for (const entry of selectedReferenceEntries) {
    if (!entry.selected || !entry.attachedFiles?.length) continue;
    const folder = sourceRoot?.folder(slugify(entry.pkg.id || entry.pkg.meta.projectTitle));
    for (const file of entry.attachedFiles) {
      folder?.file(file.name, file);
    }
  }

  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}

/**
 * Exports FibreDraft Model Work & Comparisons in its OWN completely separate archive
 * so AI-generated drafts and refinement/DPO pairs never mix with Original Hand-Made Gold data.
 */
export async function buildModelWorkZipBlob(
  modelDataset: DirectTrainingDataset,
  modelEntries: TrainingProjectEntry[]
): Promise<Blob> {
  const zip = new JSZip();

  // Separate pure model-generated workspace rows from refinement SFT rows
  const refinementIds = new Set(modelDataset.comparisonRows.map((c) => c.refinementSftRow.pairId));
  for (const split of ['train', 'validation', 'test'] as const) {
    const pureModelRows = modelDataset.splits[split].filter((row) => !refinementIds.has(row.pairId));
    if (pureModelRows.length > 0) {
      zip.file(`model_work_${split}.jsonl`, serializeSplitToJsonl(pureModelRows));
    }
  }

  if (modelDataset.comparisonRows.length > 0) {
    zip.file(
      'refinement_sft.jsonl',
      serializeSplitToJsonl(modelDataset.comparisonRows.map((c) => c.refinementSftRow))
    );
    zip.file('preference_dpo.jsonl', serializeDpoToJsonl(modelDataset.comparisonRows));
  }

  const manifest = {
    schema: 'fibredraft.model_work_and_comparisons.v1',
    dataset_track: 'fibredraft_model_work_and_comparisons',
    isolated_from_original_gold: true,
    generated_at: new Date().toISOString(),
    format: modelDataset.format,
    purpose:
      'Work generated inside FibreDraft by AI models plus Model-vs-Original refinement and DPO preference pairs. Kept strictly separate from pure hand-made Original Gold training data.',
    selected_model_projects: modelEntries
      .filter((e) => e.selected)
      .map((e) => ({
        id: e.id,
        title: e.pkg.meta.projectTitle || e.id,
        origin_kind: e.originKind,
        split: e.split,
      })),
    model_work_split_counts: {
      train: modelDataset.splits.train.filter((r) => !refinementIds.has(r.pairId)).length,
      validation: modelDataset.splits.validation.filter((r) => !refinementIds.has(r.pairId)).length,
      test: modelDataset.splits.test.filter((r) => !refinementIds.has(r.pairId)).length,
    },
    comparison_pairs_count: modelDataset.comparisonRows.length,
    task_counts: modelDataset.taskCounts,
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
}
