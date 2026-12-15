/// <reference types="node" />
import { GoogleGenAI } from '@google/genai';

export const DEFAULT_MODEL = 'gemini-4-hydrogen';

/**
 * Universal Outside Plant (OSP) Fiber Optic Engineering principles —
 * zero hardcoded client branding and zero legacy deleted blueprint bias.
 * When the engineer supplies their own Reference Design(s), those references
 * take precedence for style, naming, spacing, drum length, and drafting conventions.
 */
const UNIVERSAL_OSP_PRINCIPLES = `OSP FIBER OPTIC ENGINEERING PRINCIPLES:
1. Reference-First & Project-Agnostic:
   - Never assume or inject third-party client/contractor names (such as MTN, Bayobab, or ICHIEM) unless explicitly supplied by the engineer or clearly present in the engineer's uploaded Reference Design(s) and requested.
   - Whenever the engineer provides Reference Design file(s) (PDF, image, HTML, JSON, or CAD summary), carefully study their drafting style, node naming prefix (HH/MH/JB), chamber spacing, sheet pagination, drum capacity, crossing detail style, and cable/duct specs, and apply those exact conventions to the new KMZ corridor.
2. Geometry, Coordinates & Chamber Spacing:
   - Never invent fake landmarks, fake road names, or off-route GPS coordinates.
   - Strip Map readability requires 2 to 4 chambers per sheet so annotations and callouts never collide.
   - Standard underground OSP spacing is typically 450m–500m trench in urban/metro corridors and 900m–1,000m in highway long-haul corridors, unless the KMZ already supplies verified chambers or the engineer/reference specifies otherwise.
   - Joint closures (JO1..JOn) are placed deterministically before cumulative cable consumption (trench length + sag + slack loops) exceeds standard drum capacity (commonly 2,000m, 3,000m, or 4,000m).
3. Quality & Integrity:
   - Flag concrete engineering gaps: missing road names, long un-jointed spans, coordinate anomalies, duplicate chamber labels, or missing approvals.`;

export interface ReferenceDesignInput {
  id?: string;
  name?: string;
  region?: string;
  fibreCode?: string;
  stage?: string;
  notes?: string;
  designFileName?: string;
  kmzFileName?: string;
  mimeType?: string;
  inlineBase64?: string;
  textExcerpt?: string;
  cadSummary?: Record<string, unknown>;
}

type InteractionInputBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data: string }
  | { type: 'document'; mime_type: string; data: string };

export function resolveModel(modelOverride?: unknown): string {
  if (typeof modelOverride === 'string') {
    const trimmed = modelOverride.trim();
    if (
      trimmed.length > 0 &&
      trimmed.length <= 160 &&
      /^[a-zA-Z0-9._:/-]+$/.test(trimmed)
    ) {
      return trimmed;
    }
  }
  return DEFAULT_MODEL;
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your key in Environment Variables / Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getHttpErrorStatus(err: unknown): { status: number; error: string } {
  const message =
    err instanceof Error ? err.message : 'Unexpected server error while calling Gemini API.';
  const status = message.includes('GEMINI_API_KEY')
    ? 500
    : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
      ? 429
      : message.includes('403') || message.includes('PERMISSION_DENIED')
        ? 403
        : 500;
  return { status, error: message };
}

function buildReferenceInputBlocks(
  referenceDesigns?: ReferenceDesignInput[]
): InteractionInputBlock[] {
  if (!Array.isArray(referenceDesigns) || referenceDesigns.length === 0) {
    return [];
  }

  const blocks: InteractionInputBlock[] = [];
  for (const ref of referenceDesigns.slice(0, 3)) {
    const headerSummary = {
      name: ref.name,
      region: ref.region,
      fibreCode: ref.fibreCode,
      stage: ref.stage,
      designFileName: ref.designFileName,
      kmzFileName: ref.kmzFileName,
      notes: ref.notes,
      cadSummary: ref.cadSummary,
    };
    blocks.push({
      type: 'text',
      text: `USER-UPLOADED REFERENCE DESIGN (READ-ONLY STANDARD TO STUDY AND FOLLOW):\n${JSON.stringify(headerSummary)}`,
    });

    if (ref.inlineBase64 && ref.mimeType) {
      if (ref.mimeType === 'application/pdf') {
        blocks.push({
          type: 'document',
          mime_type: 'application/pdf',
          data: ref.inlineBase64,
        });
      } else if (ref.mimeType.startsWith('image/')) {
        blocks.push({
          type: 'image',
          mime_type: ref.mimeType,
          data: ref.inlineBase64,
        });
      }
    } else if (ref.textExcerpt) {
      blocks.push({
        type: 'text',
        text: `REFERENCE DESIGN FILE EXCERPT (${ref.designFileName || ref.name || 'reference'}):\n${ref.textExcerpt.slice(0, 16000)}`,
      });
    }
  }

  return blocks;
}

/**
 * PHASE 1: Analyze an uploaded KMZ + user-selected Reference Design(s) + brief
 * BEFORE building CAD sheets. Returns a clear, editable Engineering Design Plan.
 */
export async function runKmzAnalyzePlan(body: {
  kmzInventory?: Record<string, unknown>;
  userMetadata?: Record<string, unknown>;
  brief?: string;
  referenceDesigns?: ReferenceDesignInput[];
  modelOverride?: unknown;
}) {
  const { kmzInventory, userMetadata, brief, referenceDesigns, modelOverride } = body || {};
  if (!kmzInventory) {
    throw Object.assign(new Error('Missing kmzInventory payload.'), { statusCode: 400 });
  }

  const ai = getGeminiClient();
  const activeModel = resolveModel(modelOverride);

  const systemInstruction = `You are FibreDraft OSP-CAD, a Principal Telecom Outside Plant (OSP) Fiber Design Engineer.
${UNIVERSAL_OSP_PRINCIPLES}

TASK:
You are reviewing a newly uploaded Google Earth KMZ/KML file BEFORE any CAD sheets are generated.
Study the KMZ inventory (route legs, lengths, sites, existing manholes, traced roads, pinned crossings, pinned landmarks) AND any attached user Reference Design(s) and engineer instructions.

Produce an intelligent, practical Engineering Design Plan for the engineer to review and approve:
1. corridorUnderstanding (2–4 clear sentences): explain exactly what you found in the KMZ (routes, sites, roads, chambers, crossings) and how you will design the corridor.
2. referencePatternsApplied: list concrete patterns learned from the attached Reference Design(s) (empty array if no reference designs were attached).
3. questionsOrWarnings: list real gaps or engineering checks the engineer should verify (e.g., missing road names, no supplied manholes so auto-spacing is proposed, missing client/region metadata).
4. Recommend concrete chamber strategy:
   - "keep-supplied" if the KMZ already provides complete manholes along the route.
   - "auto-space" if the KMZ has 0–1 manholes and needs full engineered chamber placement along the route.
   - "hybrid" if the KMZ has some manholes with long gaps that need intermediate chambers filled in.
5. Recommend realistic targetSpacingMeters (e.g., 450, 480, 500, 950, 1000), chambersPerSheet (2 to 4), drumCapacityMeters (e.g., 2000, 3000, 4000), slackLoopMeters (e.g., 30), jointSpliceSlackMeters (e.g., 40), cableSpec, fiberCount, hdpeSpec, hdpeDuctCount, trenchDepthMm, trenchWidthMm, draftingStyle ("VECTOR_URBAN" or "HIGHWAY_LONGHAUL"), and nodePrefix ("HH" or "MH").
6. Never invent fake landmarks or fake client names. Preserve whatever projectTitle/clientName/contractorName/region the engineer entered (or clean values derived from the KMZ document name).`;

  const inputBlocks: InteractionInputBlock[] = [
    ...buildReferenceInputBlocks(referenceDesigns),
    {
      type: 'text',
      text: JSON.stringify({
        kmzInventory,
        userMetadata: userMetadata || {},
        engineerBrief:
          brief || 'Analyze this KMZ corridor and propose a clean, complete OSP fiber design plan.',
      }),
    },
  ];

  const interaction = await ai.interactions.create({
    model: activeModel,
    input: inputBlocks,
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          corridorUnderstanding: { type: 'string' },
          referencePatternsApplied: {
            type: 'array',
            items: { type: 'string' },
          },
          questionsOrWarnings: {
            type: 'array',
            items: { type: 'string' },
          },
          projectTitle: { type: 'string' },
          region: { type: 'string' },
          fibreCode: { type: 'string' },
          stage: { type: 'string' },
          draftingStyle: { type: 'string' },
          nodePrefix: { type: 'string' },
          cableSpec: { type: 'string' },
          fiberCount: { type: 'integer' },
          hdpeSpec: { type: 'string' },
          hdpeDuctCount: { type: 'integer' },
          trenchDepthMm: { type: 'integer' },
          trenchWidthMm: { type: 'integer' },
          chamberStrategy: { type: 'string' },
          targetSpacingMeters: { type: 'integer' },
          chambersPerSheet: { type: 'integer' },
          drumCapacityMeters: { type: 'integer' },
          slackLoopMeters: { type: 'integer' },
          jointSpliceSlackMeters: { type: 'integer' },
          plannedCrossings: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                afterChainageMeters: { type: 'integer' },
                boreLengthMeters: { type: 'integer' },
                pvcSpec: { type: 'string' },
                hdpeSpec: { type: 'string' },
                roadCrossingLabel: { type: 'string' },
                crossingKind: { type: 'string' },
              },
              required: ['afterChainageMeters', 'boreLengthMeters', 'pvcSpec', 'roadCrossingLabel'],
            },
          },
        },
        required: [
          'corridorUnderstanding',
          'referencePatternsApplied',
          'questionsOrWarnings',
          'projectTitle',
          'stage',
          'draftingStyle',
          'nodePrefix',
          'cableSpec',
          'fiberCount',
          'hdpeSpec',
          'hdpeDuctCount',
          'trenchDepthMm',
          'trenchWidthMm',
          'chamberStrategy',
          'targetSpacingMeters',
          'chambersPerSheet',
          'drumCapacityMeters',
          'slackLoopMeters',
          'jointSpliceSlackMeters',
        ],
      },
    },
  });

  const rawText = (interaction.output_text ?? '{}').trim();
  return { plan: JSON.parse(rawText), modelUsed: activeModel };
}

/**
 * PHASE 2: Refine & finalize the designed EngineeringPackage using Gemini +
 * user-selected Reference Design(s) + approved design plan.
 */
export async function runDesignGenerate(body: {
  baselinePackage?: {
    meta?: Record<string, unknown>;
    routes?: unknown[];
    sites?: unknown[];
    nodes?: Array<Record<string, unknown>>;
    landmarks?: unknown[];
    crossings?: unknown[];
  };
  brief?: string;
  kmzSummary?: unknown;
  designPlan?: Record<string, unknown>;
  referenceDesigns?: ReferenceDesignInput[];
  modelOverride?: unknown;
}) {
  const { baselinePackage, brief, kmzSummary, designPlan, referenceDesigns, modelOverride } =
    body || {};
  if (!baselinePackage || !Array.isArray(baselinePackage.nodes)) {
    throw Object.assign(new Error('Missing baselinePackage payload.'), { statusCode: 400 });
  }

  const ai = getGeminiClient();
  const activeModel = resolveModel(modelOverride);

  const compactInput = {
    meta: baselinePackage.meta,
    routes: baselinePackage.routes,
    sites: baselinePackage.sites,
    nodes: baselinePackage.nodes.map((n) => ({
      id: n.id,
      intervalMeters: n.intervalMeters,
      cumulativeMeters: n.cumulativeMeters,
      lat: n.lat,
      lon: n.lon,
      isJointBox: n.isJointBox,
      jointCode: n.jointCode,
      jointSerial: n.jointSerial,
      slackMeters: n.slackMeters,
      roadName: n.roadName,
      sheetGroup: n.sheetGroup,
    })),
    existingCrossings: baselinePackage.crossings || [],
    existingLandmarks: baselinePackage.landmarks || [],
    kmzSummary: kmzSummary || null,
    approvedDesignPlan: designPlan || null,
    engineerBrief:
      brief || 'Finalize this OSP fiber engineering design cleanly following the approved plan and any attached Reference Designs.',
  };

  const systemInstruction = `You are FibreDraft OSP-CAD, a Principal Telecom Outside Plant (OSP) Fiber Design Model.
${UNIVERSAL_OSP_PRINCIPLES}

STRICT DATA-FIRST RULES (MANDATORY):
1. NEVER invent a landmark name, road name, or GPS coordinate. Every road name MUST come strictly from supplied KMZ tracedRoadNames or existing node roadName values.
2. NEVER add new landmarks. You may ONLY shorten verbose labels in existingLandmarks via landmarkReviews.
3. Preserve every input node ID, lat, lon, and cumulative chainage. Respect the approved chamber pagination (2 to 4 chambers per Strip Map sheet) and deterministic joint box placement unless the brief or reference design requires adjusting a joint box or pagination grouping.
4. Preserve custom client/contractor names in baselinePackage.meta — NEVER inject third-party names unless explicitly requested.
5. Study any attached Reference Design(s) and mirror their terminology, crossing detail specs, cable specs, and engineering notes.
6. Flag genuine engineering QA gaps (missing road names, missing landmarks, long spans, missing approvals).
7. Populate modelUnderstanding (2–4 clear sentences explaining how you understood the KMZ corridor, sites, chamber layout, and any attached Reference Designs) and designDecisions (3–6 concrete engineering rationale bullets).
Keep aiSummary crisp and practical in 2–3 sentences.`;

  const inputBlocks: InteractionInputBlock[] = [
    ...buildReferenceInputBlocks(referenceDesigns),
    {
      type: 'text',
      text: JSON.stringify(compactInput),
    },
  ];

  const interaction = await ai.interactions.create({
    model: activeModel,
    input: inputBlocks,
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          aiSummary: { type: 'string' },
          modelUnderstanding: { type: 'string' },
          designDecisions: {
            type: 'array',
            items: { type: 'string' },
          },
          projectTitle: { type: 'string' },
          region: { type: 'string' },
          fibreCode: { type: 'string' },
          cableSpec: { type: 'string' },
          routeUpdates: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                routeId: { type: 'string' },
                routeName: { type: 'string' },
                cableLengthMeters: { type: 'integer' },
                cableType: { type: 'string' },
              },
              required: ['id', 'routeId', 'routeName', 'cableType'],
            },
          },
          nodeDesigns: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                roadName: { type: 'string' },
                sheetGroup: { type: 'integer' },
                isJointBox: { type: 'boolean' },
                jointCode: { type: 'string' },
                jointSerial: { type: 'string' },
              },
              required: ['id', 'roadName', 'sheetGroup', 'isJointBox'],
            },
          },
          crossings: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                afterNodeId: { type: 'string' },
                boreLengthMeters: { type: 'integer' },
                pvcSpec: { type: 'string' },
                hdpeSpec: { type: 'string' },
                roadCrossingLabel: { type: 'string' },
                crossingKind: { type: 'string' },
              },
              required: ['afterNodeId', 'boreLengthMeters', 'pvcSpec', 'roadCrossingLabel'],
            },
          },
          landmarkReviews: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                shortLabel: { type: 'string' },
              },
              required: ['id', 'shortLabel'],
            },
          },
          qaIssues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                severity: { type: 'string' },
                sheetRef: { type: 'string' },
                category: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                suggestedFix: { type: 'string' },
              },
              required: ['severity', 'sheetRef', 'category', 'title', 'description', 'suggestedFix'],
            },
          },
        },
        required: [
          'aiSummary',
          'modelUnderstanding',
          'designDecisions',
          'projectTitle',
          'region',
          'fibreCode',
          'cableSpec',
          'routeUpdates',
          'nodeDesigns',
          'crossings',
          'landmarkReviews',
          'qaIssues',
        ],
      },
    },
  });

  const rawText = (interaction.output_text ?? '{}').trim();
  return { design: JSON.parse(rawText), modelUsed: activeModel };
}

export async function runDesignRefine(body: {
  currentPackage?: {
    meta?: Record<string, unknown>;
    routes?: unknown[];
    sites?: unknown[];
    nodes?: Array<Record<string, unknown>>;
    crossings?: unknown[];
    landmarks?: unknown[];
    qaIssues?: Array<{ resolved?: boolean }>;
  };
  instruction?: string;
  referenceDesigns?: ReferenceDesignInput[];
  modelOverride?: unknown;
}) {
  const { currentPackage, instruction, referenceDesigns, modelOverride } = body || {};
  if (!currentPackage || !instruction || typeof instruction !== 'string') {
    throw Object.assign(new Error('Both currentPackage and instruction are required.'), {
      statusCode: 400,
    });
  }

  const ai = getGeminiClient();
  const activeModel = resolveModel(modelOverride);

  const compactState = {
    meta: currentPackage.meta,
    routes: currentPackage.routes,
    sites: currentPackage.sites,
    nodes: (currentPackage.nodes || []).map((n) => ({
      id: n.id,
      printedLabel: n.printedLabel,
      intervalMeters: n.intervalMeters,
      cumulativeMeters: n.cumulativeMeters,
      isJointBox: n.isJointBox,
      jointCode: n.jointCode,
      jointSerial: n.jointSerial,
      roadName: n.roadName,
      sheetGroup: n.sheetGroup,
    })),
    crossings: currentPackage.crossings,
    landmarks: currentPackage.landmarks,
    openQaIssues: (currentPackage.qaIssues || []).filter((q) => !q.resolved),
  };

  const systemInstruction = `You are FibreDraft OSP-CAD, a Senior FTTS Fiber Optic OSP Design Model.
${UNIVERSAL_OSP_PRINCIPLES}

An engineer is instructing you to modify an existing HLD / LLD / As-Built engineering package.
Interpret their instruction precisely and output structured patch actions.
Rules:
- NEVER invent a landmark or road name. Only populate addLandmarks if the engineer explicitly named a place in their instruction.
- Only change fields relevant to the instruction. Leave optional arrays empty when unchanged.
- Do not switch client branding unless explicitly asked.
- Always write a clear 1-2 sentence changeSummary confirming what was updated.
- Always populate modelUnderstanding (1-3 sentences explaining how you understood the engineer's request in the context of the active design) and designDecisions (2-5 concise bullets describing the exact design changes chosen and why).`;

  const inputBlocks: InteractionInputBlock[] = [
    ...buildReferenceInputBlocks(referenceDesigns),
    {
      type: 'text',
      text: JSON.stringify({ currentPackage: compactState, instruction }),
    },
  ];

  const interaction = await ai.interactions.create({
    model: activeModel,
    input: inputBlocks,
    system_instruction: systemInstruction,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          changeSummary: { type: 'string' },
          modelUnderstanding: { type: 'string' },
          designDecisions: {
            type: 'array',
            items: { type: 'string' },
          },
          resolveAllQaIssues: { type: 'boolean' },
          recalculateChainage: { type: 'boolean' },
          fixDuplicateIds: { type: 'boolean' },
          nodesPerSheet: { type: 'integer' },
          metaPatch: {
            type: 'object',
            properties: {
              projectTitle: { type: 'string' },
              stage: { type: 'string' },
              region: { type: 'string' },
              clearHeaderRegionOverride: { type: 'boolean' },
              fibreCode: { type: 'string' },
              clientName: { type: 'string' },
              partnerName: { type: 'string' },
              contractorName: { type: 'string' },
              drawnBy: { type: 'string' },
              checkedBy: { type: 'string' },
              dateLabel: { type: 'string' },
              cableSpec: { type: 'string' },
              trenchDepthMm: { type: 'integer' },
              trenchWidthMm: { type: 'integer' },
              titleBlockStyle: { type: 'string' },
              draftingStyle: { type: 'string' },
              distributionStyle: { type: 'string' },
              nodePrefix: { type: 'string' },
            },
          },
          nodePatches: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                roadName: { type: 'string' },
                isJointBox: { type: 'boolean' },
                jointCode: { type: 'string' },
                jointSerial: { type: 'string' },
                intervalMeters: { type: 'integer' },
                sheetGroup: { type: 'integer' },
              },
              required: ['id'],
            },
          },
          addCrossings: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                afterNodeId: { type: 'string' },
                boreLengthMeters: { type: 'integer' },
                pvcSpec: { type: 'string' },
                hdpeSpec: { type: 'string' },
                roadCrossingLabel: { type: 'string' },
                crossingKind: { type: 'string' },
              },
              required: ['afterNodeId', 'boreLengthMeters', 'pvcSpec'],
            },
          },
          addLandmarks: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                category: { type: 'string' },
                nearNodeId: { type: 'string' },
                side: { type: 'string' },
              },
              required: ['name', 'category', 'nearNodeId', 'side'],
            },
          },
        },
        required: ['changeSummary', 'modelUnderstanding', 'designDecisions'],
      },
    },
  });

  const rawText = (interaction.output_text ?? '{}').trim();
  return { patch: JSON.parse(rawText), modelUsed: activeModel };
}

export async function runDesignAudit(body: {
  currentPackage?: Record<string, unknown>;
  modelOverride?: unknown;
}) {
  const { currentPackage, modelOverride } = body || {};
  if (!currentPackage) {
    throw Object.assign(new Error('currentPackage is required.'), { statusCode: 400 });
  }

  const ai = getGeminiClient();
  const activeModel = resolveModel(modelOverride);

  const interaction = await ai.interactions.create({
    model: activeModel,
    input: JSON.stringify({
      meta: currentPackage.meta,
      routes: currentPackage.routes,
      sites: currentPackage.sites,
      nodes: currentPackage.nodes,
      crossings: currentPackage.crossings,
    }),
    system_instruction: `You are an OSP Fiber Optic Acceptance QA Auditor.
${UNIVERSAL_OSP_PRINCIPLES}

Audit the supplied fiber optic design package for concrete, verifiable engineering defects:
1. Cover sheet / title block mismatches (region, site IDs, typos, missing approvals).
2. GPS coordinate issues (swapped N/E hemispheres, duplicate lat/lon across adjacent chambers, out-of-region paste outliers).
3. Chainage math errors (cumulative != previous cumulative + interval).
4. Chamber numbering duplicates, gaps, or mid-corridor prefix switching.
5. Drum-length joint closure spacing (flag spans exceeding drum capacity without a Joint Closure JO).
Return only concrete, verified findings based strictly on the provided data.`,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          auditSummary: { type: 'string' },
          issues: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                severity: { type: 'string' },
                sheetRef: { type: 'string' },
                category: { type: 'string' },
                title: { type: 'string' },
                description: { type: 'string' },
                suggestedFix: { type: 'string' },
              },
              required: [
                'severity',
                'sheetRef',
                'category',
                'title',
                'description',
                'suggestedFix',
              ],
            },
          },
        },
        required: ['auditSummary', 'issues'],
      },
    },
  });

  const rawText = (interaction.output_text ?? '{}').trim();
  return { ...JSON.parse(rawText), modelUsed: activeModel };
}
