import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_MODEL = 'gemini-4-hydrogen';

/**
 * Distilled engineering specification learned directly from the 9 real MTN / Bayobab /
 * Epath / ICHIEM Nigerian FTTS reference PDFs (Ogbaku, Umuahia, Obiaruku, Oko, Nkpor,
 * Agulu-Nanka, Asaba, Warri, Kwale).
 */
const NINE_REFERENCE_CALIBRATION_CONTEXT = `CALIBRATED FTTS OSP ENGINEERING CORPUS (9 REAL NIGERIAN BLUEPRINTS):
1. Title Block Standards:
   - MTN_BAYOBAB (Ogbaku 17-sheet, Umuahia 15-sheet): MTN Nigeria + Bayobab Nigeria, APPROVED BY, X/N numbering.
   - BAYOBAB_ICHIEM (Obiaruku 11-sheet, Oko 17-sheet, Nkpor 10-sheet, Agulu-Nanka 13-sheet, Asaba 15-sheet, Warri 11-sheet, Kwale 21-sheet): Bayobab Nigeria + ICHIEM Nigeria Limited, REVIEWED BY, PAGE X OF N numbering.
2. Drafting Styles & Insets:
   - VECTOR_URBAN (Ogbaku, Obiaruku, Oko, Nkpor, Agulu-Nanka, Asaba, Warri): double-line roads, perpendicular cross-streets, R1 Trench (300x>=900mm) + Thrustboring Figure 1 OR Drainage Crossing (Concrete Encasement + Ø110mm GI Pipe) / Culvert Crossing (110mm GI PIPE).
   - HIGHWAY_LONGHAUL (Umuahia 30.95km, Kwale 49.15km): dashed highway centerline, 1m road offset ticks, 3F roadside blocks, grass tufts, Longitudinal Road Crossing (X / X+2 / X+4 HDPE pipe*2, 1500mm depth), Section View of Pipe Occupation (OF. Cable), and STACKED_WITH_LENGTHS Sheet 4 (Route Length vs Optical Cable Length +10-12% slack).
3. Manhole Naming & Spacing Rules:
   - Prefixes: HH (Ogbaku, Umuahia, Oko), MH (Nkpor, Agulu-Nanka, Asaba, Kwale), EO- (Obiaruku), JE- (Warri Jeddo).
   - Urban spacing: 250m-500m; Suburban/Highway spacing: 900m-1,000m (long-haul up to 2,500m-4,000m).
   - Drum-length Joint Boxes (JO1..JOn with 3-digit serials e.g. 007, 013): every ~2,000m-3,000m or major splice junction.
   - Strip map pagination: 2 to 4 nodes per sheet so circular callout bubbles never collide.
4. Crossing Specifications:
   - THRUSTBORING: standard 10m-14m ("Ø110mm PVC 12m") or expressway 30m ("Ø110mm PVC 32m"), lead-in "3X Ø40mm HDPE pipe".
   - CULVERT: 8m-14m ("Ø110mm GI Pipe 12m" / "Culvert Crossing (with 110mm GI PIPE)").
   - DRAINAGE: 6m-10m ("Ø110mm GI Pipe 10m" / "Concrete Encasement").
   - ROAD_CROSSING (long-haul highway): 18m-51m ("HDPE pipe*2 · Ø110mm").
5. Real QA Defect Signatures Observed Across the 9 Reference PDFs (Always Check For):
   - Swapped °E/°N hemispheres on Cover Sheet table.
   - Regional coordinate paste errors (e.g., Lagos 3.43°E pasted into Asaba 6.7°E corridor).
   - Duplicate GPS coordinates on consecutive handholes (e.g., Umuahia Sheet 6).
   - Duplicate handhole numbers across sheet boundaries (e.g., Ogbaku Sheet 14 repeating HH26-28).
   - Stale cumulative chainage where cumulative != prevCumulative + intervalMeters.
   - Mid-corridor prefix switching (e.g., HH01-HH03 switching to MH04+).`;

function resolveModel(modelOverride?: unknown): string {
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

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please add your key in Settings > Secrets.'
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

function handleApiError(res: express.Response, err: unknown) {
  const message =
    err instanceof Error ? err.message : 'Unexpected server error while calling Gemini API.';
  console.error('[FibreDraft API Error]', err);
  const status =
    message.includes('GEMINI_API_KEY')
      ? 500
      : message.includes('429') || message.includes('RESOURCE_EXHAUSTED')
        ? 429
        : message.includes('403') || message.includes('PERMISSION_DENIED')
          ? 403
          : 500;
  res.status(status).json({ error: message });
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, model: DEFAULT_MODEL, referenceCorpusCount: 9 });
  });

  /**
   * POST /api/design/generate
   * Takes a parsed KMZ baseline + engineering brief + optional tuned modelOverride
   * and designs the complete LLD / As-Built package grounded in the 9 reference blueprints.
   */
  app.post('/api/design/generate', async (req, res) => {
    try {
      const { baselinePackage, brief, kmzSummary, modelOverride } = req.body;
      if (!baselinePackage || !Array.isArray(baselinePackage.nodes)) {
        return res.status(400).json({ error: 'Missing baselinePackage payload.' });
      }

      const ai = getGeminiClient();
      const activeModel = resolveModel(modelOverride);

      const compactInput = {
        meta: baselinePackage.meta,
        routes: baselinePackage.routes,
        sites: baselinePackage.sites,
        nodes: baselinePackage.nodes.map((n: Record<string, unknown>) => ({
          id: n.id,
          intervalMeters: n.intervalMeters,
          cumulativeMeters: n.cumulativeMeters,
          lat: n.lat,
          lon: n.lon,
          isJointBox: n.isJointBox,
          roadName: n.roadName,
          sheetGroup: n.sheetGroup,
        })),
        existingLandmarks: baselinePackage.landmarks,
        kmzSummary: kmzSummary || null,
        engineerBrief:
          brief || 'Design standard Nigerian FTTS LLD/As-Built drawing package matching selected template.',
      };

      const systemInstruction = `You are FibreDraft OSP-CAD, a Principal Telecom Outside Plant (OSP) Fiber Design Model calibrated on 9 real Nigerian FTTS CAD blueprints.
${NINE_REFERENCE_CALIBRATION_CONTEXT}

STRICT DATA-FIRST RULES (MANDATORY — VIOLATIONS ARE FORBIDDEN):
1. NEVER invent a landmark name, road name, or GPS coordinate. Every road name MUST come strictly from the supplied KMZ tracedRoadNames or existing node roadName values; if no road name is present in the data, leave it unchanged and flag the gap in qaIssues.
2. NEVER add new landmarks. You may ONLY review existing landmarks in existingLandmarks to shorten verbose labels (e.g. "Saint Peter Primary School, Ojemekuru" -> "St. Peter Pri. Sch.") via landmarkReviews.
3. Keep every input node ID, lat, lon, and cumulative chainage intact — geometry is computed deterministically in UTM by code.
4. Assign drum-length joint closures (JO1, JO2, ...) roughly every 2,000m-3,000m with 3-digit serials.
5. Group nodes into clean Strip Map sheets (sheetGroup starting at 1, 2 to 4 nodes per sheet).
6. Compute optical cableLengthMeters (~10-12% above route lengthMeters for slack & joint coils).
7. Flag any genuine engineering QA gaps (e.g. missing road names in KMZ Roads folder, strip sheets with no landmark within 300m, long spans, missing approvals).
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
      const parsed = JSON.parse(rawText);
      res.json({ design: parsed, modelUsed: activeModel });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  /**
   * POST /api/design/refine
   * Applies natural-language engineering instructions (including template/style/crossing switches)
   * to an existing EngineeringPackage.
   */
  app.post('/api/design/refine', async (req, res) => {
    try {
      const { currentPackage, instruction, modelOverride } = req.body;
      if (!currentPackage || !instruction || typeof instruction !== 'string') {
        return res.status(400).json({ error: 'Both currentPackage and instruction are required.' });
      }

      const ai = getGeminiClient();
      const activeModel = resolveModel(modelOverride);

      const compactState = {
        meta: currentPackage.meta,
        routes: currentPackage.routes,
        sites: currentPackage.sites,
        nodes: currentPackage.nodes.map((n: Record<string, unknown>) => ({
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
        openQaIssues: (currentPackage.qaIssues || []).filter(
          (q: { resolved?: boolean }) => !q.resolved
        ),
      };

      const systemInstruction = `You are FibreDraft OSP-CAD, a Senior FTTS Fiber Optic OSP Design Model calibrated on 9 Nigerian FTTS reference blueprints.
${NINE_REFERENCE_CALIBRATION_CONTEXT}

An engineer is instructing you to modify an existing HLD / LLD / As-Built engineering package.
Interpret their instruction precisely and output structured patch actions.
Rules:
- NEVER invent a landmark or road name. Only populate addLandmarks if the engineer explicitly named a place in their instruction.
- Only change fields relevant to the instruction. Leave optional arrays empty when unchanged.
- If asked to switch template to ICHIEM or MTN-Bayobab, set metaPatch.titleBlockStyle to "BAYOBAB_ICHIEM" or "MTN_BAYOBAB".
- If asked to switch to Highway Long-Haul or Urban Vector style, set metaPatch.draftingStyle to "HIGHWAY_LONGHAUL" or "VECTOR_URBAN" (and optionally metaPatch.distributionStyle to "STACKED_WITH_LENGTHS" or "INLINE").
- If asked to change manhole prefix (HH, MH, EO-, JE-), set metaPatch.nodePrefix.
- If asked to fix QA issues, set resolveAllQaIssues = true.
- If asked to re-paginate sheets (e.g. "3 handholes per sheet"), set nodesPerSheet.
- If asked to add thrustboring, culvert, drainage, or road crossings, return addCrossings with appropriate crossingKind ("THRUSTBORING" | "CULVERT" | "DRAINAGE" | "ROAD_CROSSING").
- Always write a clear 1-2 sentence changeSummary confirming exactly what was engineered.`;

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
            required: ['changeSummary'],
          },
        },
      });

      const rawText = (response.text ?? '{}').trim();
      const patch = JSON.parse(rawText);
      res.json({ patch, modelUsed: activeModel });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  /**
   * POST /api/design/audit
   * Runs a calibrated AI QA & Acceptance Audit checking all 9 reference defect signatures.
   */
  app.post('/api/design/audit', async (req, res) => {
    try {
      const { currentPackage, modelOverride } = req.body;
      if (!currentPackage) {
        return res.status(400).json({ error: 'currentPackage is required.' });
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
          systemInstruction: `You are an MTN / Bayobab / ICHIEM FTTS As-Built Acceptance Auditor calibrated on 9 real Nigerian CAD blueprints.
${NINE_REFERENCE_CALIBRATION_CONTEXT}

Audit the supplied fiber optic design package for concrete, verifiable engineering defects:
1. Cover sheet / title block mismatches (region, site IDs, typos like "Routh Length", missing approvals).
2. GPS coordinate issues (swapped N/E hemispheres, duplicate lat/lon across adjacent HHs like Umuahia p.6, out-of-region paste outliers like Lagos 3.43°E in Delta/Anambra like Asaba p.6/9).
3. Chainage math errors (cumulative != previous cumulative + interval).
4. Handhole numbering duplicates, gaps, or mid-corridor prefix switching (HH -> MH).
5. Drum-length joint closure spacing (flag spans > 3,500m without a Joint Closure JO).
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
      const result = JSON.parse(rawText);
      res.json({ ...result, modelUsed: activeModel });
    } catch (err) {
      handleApiError(res, err);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`FibreDraft AI server listening on http://localhost:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start FibreDraft AI server:', err);
  process.exit(1);
});
