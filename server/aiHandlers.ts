/// <reference types="node" />
import { GoogleGenAI, Type } from '@google/genai';

export const DEFAULT_MODEL = 'gemini-4-hydrogen';

/**
 * Reusable OSP engineering rules learned from the 9 historical reference blueprints,
 * decoupled from any fixed client/contractor branding.
 */
const OSP_KNOWLEDGE_CONTEXT = `CALIBRATED FTTS OSP ENGINEERING KNOWLEDGE BASE (DISTILLED FROM 9 REFERENCE BLUEPRINTS):
1. Project-Agnostic Custom Branding:
   - Never assume or overwrite client/contractor names with MTN, Bayobab, or ICHIEM unless explicitly present in the active project metadata.
2. Field Chamber Spacing & Cable Drum Rules:
   - Realistic trench-to-cable spacing: 480m or 450m trench represents a 500m cable span; 950m trench represents a 1,000m cable span.
   - Drum-length Joint Boxes (JO1..JOn with 3-digit serials) are placed deterministically before cumulative cable consumption exceeds standard drum capacity (2,000m / 3,000m / 4,000m).
   - Strip map pagination: 2 to 4 chambers per sheet so callouts never collide.
3. Drafting Styles & Crossing Specs:
   - VECTOR_URBAN: double-line roads, R1 Trench (300x>=900mm), Thrustboring (Ø110mm PVC), Culvert/Drainage (Ø110mm GI Pipe + concrete encasement).
   - HIGHWAY_LONGHAUL: dashed highway centerline, longitudinal road crossings (X / X+2 / X+4 HDPE pipe*2, 1500mm depth), STACKED_WITH_LENGTHS Sheet 4.
4. Real QA Defect Signatures (Always Check For):
   - Swapped °E/°N hemispheres, out-of-region coordinate paste errors, duplicate GPS on consecutive chambers, duplicate chamber numbers across sheet boundaries, stale cumulative chainage, and mid-corridor prefix switching.`;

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

export async function runDesignGenerate(body: {
  baselinePackage?: {
    meta?: Record<string, unknown>;
    routes?: unknown[];
    sites?: unknown[];
    nodes?: Array<Record<string, unknown>>;
    landmarks?: unknown[];
  };
  brief?: string;
  kmzSummary?: unknown;
  modelOverride?: unknown;
}) {
  const { baselinePackage, brief, kmzSummary, modelOverride } = body || {};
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
      slackMeters: n.slackMeters,
      roadName: n.roadName,
      sheetGroup: n.sheetGroup,
    })),
    existingLandmarks: baselinePackage.landmarks,
    kmzSummary: kmzSummary || null,
    engineerBrief:
      brief || 'Design OSP fiber LLD/As-Built drawing package using project-specific metadata.',
  };

  const systemInstruction = `You are FibreDraft OSP-CAD, a Principal Telecom Outside Plant (OSP) Fiber Design Model.
${OSP_KNOWLEDGE_CONTEXT}

STRICT DATA-FIRST RULES (MANDATORY):
1. NEVER invent a landmark name, road name, or GPS coordinate. Every road name MUST come strictly from supplied KMZ tracedRoadNames or existing node roadName values.
2. NEVER add new landmarks. You may ONLY shorten verbose labels in existingLandmarks via landmarkReviews.
3. Preserve every input node ID, lat, lon, cumulative chainage, and deterministic joint box allocation unless explicitly instructed otherwise.
4. Preserve custom client/contractor names in baselinePackage.meta — NEVER force MTN, Bayobab, or ICHIEM names onto custom projects.
5. Group nodes cleanly into 2 to 4 chambers per Strip Map sheet.
6. Flag genuine engineering QA gaps (missing road names, missing landmarks, long spans, missing approvals).
7. Populate modelUnderstanding (2-4 sentences explaining how you interpreted the corridor topology, KMZ geometry, sites, and brief) and designDecisions (3-6 concrete engineering rationale bullets explaining why you grouped sheets, allocated joint boxes, classified crossings, and structured the package).
Keep aiSummary crisp and practical in 2-3 sentences.`;

  const response = await ai.models.generateContent({
    model: activeModel,
    contents: JSON.stringify(compactInput),
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          aiSummary: { type: Type.STRING },
          modelUnderstanding: { type: Type.STRING },
          designDecisions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          projectTitle: { type: Type.STRING },
          region: { type: Type.STRING },
          fibreCode: { type: Type.STRING },
          cableSpec: { type: Type.STRING },
          routeUpdates: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                routeId: { type: Type.STRING },
                routeName: { type: Type.STRING },
                cableLengthMeters: { type: Type.INTEGER },
                cableType: { type: Type.STRING },
              },
              required: ['id', 'routeId', 'routeName', 'cableType'],
            },
          },
          nodeDesigns: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                roadName: { type: Type.STRING },
                sheetGroup: { type: Type.INTEGER },
                isJointBox: { type: Type.BOOLEAN },
                jointCode: { type: Type.STRING },
                jointSerial: { type: Type.STRING },
              },
              required: ['id', 'roadName', 'sheetGroup', 'isJointBox'],
            },
          },
          crossings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                afterNodeId: { type: Type.STRING },
                boreLengthMeters: { type: Type.INTEGER },
                pvcSpec: { type: Type.STRING },
                hdpeSpec: { type: Type.STRING },
                roadCrossingLabel: { type: Type.STRING },
                crossingKind: { type: Type.STRING },
              },
              required: ['afterNodeId', 'boreLengthMeters', 'pvcSpec', 'roadCrossingLabel'],
            },
          },
          landmarkReviews: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                shortLabel: { type: Type.STRING },
              },
              required: ['id', 'shortLabel'],
            },
          },
          qaIssues: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                severity: { type: Type.STRING },
                sheetRef: { type: Type.STRING },
                category: { type: Type.STRING },
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                suggestedFix: { type: Type.STRING },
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

  const rawText = (response.text ?? '{}').trim();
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
  modelOverride?: unknown;
}) {
  const { currentPackage, instruction, modelOverride } = body || {};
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
${OSP_KNOWLEDGE_CONTEXT}

An engineer is instructing you to modify an existing HLD / LLD / As-Built engineering package.
Interpret their instruction precisely and output structured patch actions.
Rules:
- NEVER invent a landmark or road name. Only populate addLandmarks if the engineer explicitly named a place in their instruction.
- Only change fields relevant to the instruction. Leave optional arrays empty when unchanged.
- Do not switch client branding unless explicitly asked.
- Always write a clear 1-2 sentence changeSummary confirming what was updated.
- Always populate modelUnderstanding (1-3 sentences explaining how you understood the engineer's request in the context of the active design) and designDecisions (2-5 concise bullets describing the exact design changes chosen and why).`;

  const response = await ai.models.generateContent({
    model: activeModel,
    contents: JSON.stringify({ currentPackage: compactState, instruction }),
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          changeSummary: { type: Type.STRING },
          modelUnderstanding: { type: Type.STRING },
          designDecisions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          resolveAllQaIssues: { type: Type.BOOLEAN },
          recalculateChainage: { type: Type.BOOLEAN },
          fixDuplicateIds: { type: Type.BOOLEAN },
          nodesPerSheet: { type: Type.INTEGER },
          metaPatch: {
            type: Type.OBJECT,
            properties: {
              projectTitle: { type: Type.STRING },
              stage: { type: Type.STRING },
              region: { type: Type.STRING },
              clearHeaderRegionOverride: { type: Type.BOOLEAN },
              fibreCode: { type: Type.STRING },
              clientName: { type: Type.STRING },
              partnerName: { type: Type.STRING },
              contractorName: { type: Type.STRING },
              drawnBy: { type: Type.STRING },
              checkedBy: { type: Type.STRING },
              dateLabel: { type: Type.STRING },
              cableSpec: { type: Type.STRING },
              trenchDepthMm: { type: Type.INTEGER },
              trenchWidthMm: { type: Type.INTEGER },
              titleBlockStyle: { type: Type.STRING },
              draftingStyle: { type: Type.STRING },
              distributionStyle: { type: Type.STRING },
              nodePrefix: { type: Type.STRING },
            },
          },
          nodePatches: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                roadName: { type: Type.STRING },
                isJointBox: { type: Type.BOOLEAN },
                jointCode: { type: Type.STRING },
                jointSerial: { type: Type.STRING },
                intervalMeters: { type: Type.INTEGER },
                sheetGroup: { type: Type.INTEGER },
              },
              required: ['id'],
            },
          },
          addCrossings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                afterNodeId: { type: Type.STRING },
                boreLengthMeters: { type: Type.INTEGER },
                pvcSpec: { type: Type.STRING },
                hdpeSpec: { type: Type.STRING },
                roadCrossingLabel: { type: Type.STRING },
                crossingKind: { type: Type.STRING },
              },
              required: ['afterNodeId', 'boreLengthMeters', 'pvcSpec'],
            },
          },
          addLandmarks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                category: { type: Type.STRING },
                nearNodeId: { type: Type.STRING },
                side: { type: Type.STRING },
              },
              required: ['name', 'category', 'nearNodeId', 'side'],
            },
          },
        },
        required: ['changeSummary', 'modelUnderstanding', 'designDecisions'],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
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

  const response = await ai.models.generateContent({
    model: activeModel,
    contents: JSON.stringify({
      meta: currentPackage.meta,
      routes: currentPackage.routes,
      sites: currentPackage.sites,
      nodes: currentPackage.nodes,
      crossings: currentPackage.crossings,
    }),
    config: {
      systemInstruction: `You are an OSP Fiber Optic Acceptance QA Auditor.
${OSP_KNOWLEDGE_CONTEXT}

Audit the supplied fiber optic design package for concrete, verifiable engineering defects:
1. Cover sheet / title block mismatches (region, site IDs, typos, missing approvals).
2. GPS coordinate issues (swapped N/E hemispheres, duplicate lat/lon across adjacent chambers, out-of-region paste outliers).
3. Chainage math errors (cumulative != previous cumulative + interval).
4. Chamber numbering duplicates, gaps, or mid-corridor prefix switching.
5. Drum-length joint closure spacing (flag spans exceeding drum capacity without a Joint Closure JO).
Return only concrete, verified findings based strictly on the provided data.`,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          auditSummary: { type: Type.STRING },
          issues: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                severity: { type: Type.STRING },
                sheetRef: { type: Type.STRING },
                category: { type: Type.STRING },
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                suggestedFix: { type: Type.STRING },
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

  const rawText = (response.text ?? '{}').trim();
  return { ...JSON.parse(rawText), modelUsed: activeModel };
}
