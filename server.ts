import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { Storage } from '@google-cloud/storage';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';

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
  app.use(express.json({ limit: '30mb' }));


  // ---------------------------------------------------------------------------
  // FiberDraft immutable training-data ledger (Google Cloud Storage)
  // Writes require a server-side token configured as
  // FIBREDRAFT_TRAINING_WRITE_TOKEN. The browser only holds the token in memory.
  // ---------------------------------------------------------------------------
  const trainingBucketName = process.env.FIBREDRAFT_TRAINING_BUCKET || '';
  const trainingStorage = new Storage({
    projectId: process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || undefined,
  });
  const safeSegment = (value: unknown, fieldName: string): string => {
    if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(value)) {
      throw new Error(`Invalid ${fieldName}.`);
    }
    return value;
  };
  const requireTrainingWriteAccess: express.RequestHandler = (req, res, next) => {
    const expected = process.env.FIBREDRAFT_TRAINING_WRITE_TOKEN || '';
    const supplied = (req.header('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!trainingBucketName) {
      res.status(503).json({ error: 'Training Cloud Storage is not configured. Set FIBREDRAFT_TRAINING_BUCKET.' });
      return;
    }
    if (!expected) {
      res.status(503).json({ error: 'Training writes are disabled. Configure FIBREDRAFT_TRAINING_WRITE_TOKEN on the server.' });
      return;
    }
    if (!supplied) {
      res.status(401).json({ error: 'Training write authorization is required.' });
      return;
    }
    const expectedBuffer = Buffer.from(expected);
    const suppliedBuffer = Buffer.from(supplied);
    if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer)) {
      res.status(403).json({ error: 'Training write authorization failed.' });
      return;
    }
    next();
  };
  const saveTrainingJson = async (
    objectName: string,
    value: unknown,
    metadata: Record<string, string> = {}
  ) => {
    const body = Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
    const file = trainingStorage.bucket(trainingBucketName).file(objectName);
    await file.save(body, {
      resumable: false,
      preconditionOpts: { ifGenerationMatch: 0 },
      metadata: {
        contentType: 'application/json; charset=utf-8',
        metadata: { ...metadata, sha256: createHash('sha256').update(body).digest('hex') },
      },
    });
    return {
      objectUri: `gs://${trainingBucketName}/${objectName}`,
      sha256: createHash('sha256').update(body).digest('hex'),
    };
  };


  const buildGenerationSupervisedOutput = (targetPackage: any) => ({
    aiSummary: targetPackage.aiSummary || 'Engineer-approved FTTS engineering decisions.',
    projectTitle: targetPackage.meta?.projectTitle || '',
    region: targetPackage.meta?.region || '',
    fibreCode: targetPackage.meta?.fibreCode || '',
    cableSpec: targetPackage.meta?.cableSpec || '',
    routeUpdates: (Array.isArray(targetPackage.routes) ? targetPackage.routes : []).map((route: any) => ({
      id: route.id,
      routeId: route.routeId,
      routeName: route.routeName,
      cableLengthMeters: route.cableLengthMeters,
      cableType: route.cableType,
    })),
    nodeDesigns: (Array.isArray(targetPackage.nodes) ? targetPackage.nodes : []).map((node: any) => ({
      id: node.id,
      roadName: node.roadName,
      sheetGroup: node.sheetGroup,
      isJointBox: Boolean(node.isJointBox),
      jointCode: node.jointCode,
      jointSerial: node.jointSerial,
    })),
    crossings: (Array.isArray(targetPackage.crossings) ? targetPackage.crossings : []).map((crossing: any) => ({
      afterNodeId: crossing.afterNodeId,
      boreLengthMeters: crossing.boreLengthMeters,
      pvcSpec: crossing.pvcSpec,
      hdpeSpec: crossing.hdpeSpec,
      roadCrossingLabel: crossing.roadCrossingLabel,
      crossingKind: crossing.crossingKind,
    })),
    landmarkReviews: (Array.isArray(targetPackage.landmarks) ? targetPackage.landmarks : []).map((landmark: any) => ({
      id: landmark.id,
      shortLabel: landmark.name,
    })),
    qaIssues: (Array.isArray(targetPackage.qaIssues) ? targetPackage.qaIssues : []).map((issue: any) => ({
      severity: issue.severity,
      sheetRef: issue.sheetRef,
      category: issue.category,
      title: issue.title,
      description: issue.description,
      suggestedFix: issue.suggestedFix,
    })),
  });

  const buildRefinementSupervisedOutput = (inputPackage: any, targetPackage: any) => {
    const input = inputPackage && typeof inputPackage === 'object' ? inputPackage : {};
    const target = targetPackage && typeof targetPackage === 'object' ? targetPackage : {};
    const metaPatch: Record<string, unknown> = {};
    const allowedMetaKeys = [
      'projectTitle', 'stage', 'region', 'fibreCode', 'clientName', 'partnerName',
      'contractorName', 'drawnBy', 'checkedBy', 'dateLabel', 'cableSpec',
      'trenchDepthMm', 'trenchWidthMm', 'titleBlockStyle', 'draftingStyle',
      'distributionStyle', 'nodePrefix',
    ];
    for (const key of allowedMetaKeys) {
      if (JSON.stringify(input.meta?.[key]) !== JSON.stringify(target.meta?.[key]) &&
          target.meta?.[key] !== undefined) {
        metaPatch[key] = target.meta[key];
      }
    }
    if (input.meta?.headerRegionOverride && !target.meta?.headerRegionOverride) {
      metaPatch.clearHeaderRegionOverride = true;
    }

    const inputNodeList = Array.isArray(input.nodes) ? input.nodes : [];
    const targetNodeList = Array.isArray(target.nodes) ? target.nodes : [];
    const inputNodes = new Map(inputNodeList.map((node: any) => [node.id, node]));
    const nodePatches = targetNodeList.flatMap((node: any) => {
      const previous: any = inputNodes.get(node.id);
      if (!previous) return [];
      const patch: Record<string, unknown> = { id: node.id };
      for (const key of ['roadName', 'sheetGroup', 'isJointBox', 'jointCode', 'jointSerial', 'intervalMeters']) {
        if (JSON.stringify(previous[key]) !== JSON.stringify(node[key])) {
          patch[key] = node[key];
        }
      }
      return Object.keys(patch).length > 1 ? [patch] : [];
    });

    const orderedIdsChanged =
      inputNodeList.length > 0 &&
      inputNodeList.length === targetNodeList.length &&
      inputNodeList.some((node: any, index: number) => node.id !== targetNodeList[index]?.id);
    const targetPrefix = target.meta?.nodePrefix || 'HH';
    const idsAreSequential = targetNodeList.every(
      (node: any, index: number) => node.id === `${targetPrefix}${String(index + 1).padStart(2, '0')}`
    );
    const fixDuplicateIds = orderedIdsChanged && idsAreSequential;

    const chainageChanged =
      inputNodeList.length === targetNodeList.length &&
      inputNodeList.some(
        (node: any, index: number) =>
          Number(node.cumulativeMeters) !== Number(targetNodeList[index]?.cumulativeMeters)
      );
    let chainageIsRecalculated = targetNodeList.length > 0;
    let runningChainage = 0;
    for (const node of targetNodeList) {
      runningChainage += Number(node.intervalMeters) || 0;
      if (Math.abs(runningChainage - Number(node.cumulativeMeters)) > 1) {
        chainageIsRecalculated = false;
        break;
      }
    }
    const recalculateChainage = chainageChanged && chainageIsRecalculated;

    const inputRoutes = new Map(
      (Array.isArray(input.routes) ? input.routes : []).map((route: any) => [route.id, route])
    );
    const routePatches = (Array.isArray(target.routes) ? target.routes : []).flatMap((route: any) => {
      const previous: any = inputRoutes.get(route.id);
      if (!previous) return [];
      const patch: Record<string, unknown> = { id: route.id };
      for (const key of ['routeId', 'routeName', 'cableLengthMeters', 'cableType']) {
        if (JSON.stringify(previous[key]) !== JSON.stringify(route[key]) && route[key] !== undefined) {
          patch[key] = route[key];
        }
      }
      return Object.keys(patch).length > 1 ? [patch] : [];
    });

    const inputCrossingIds = new Set(
      (Array.isArray(input.crossings) ? input.crossings : []).map((crossing: any) => crossing.id)
    );
    const addCrossings = (Array.isArray(target.crossings) ? target.crossings : [])
      .filter((crossing: any) => !inputCrossingIds.has(crossing.id))
      .map((crossing: any) => ({
        afterNodeId: crossing.afterNodeId,
        boreLengthMeters: crossing.boreLengthMeters,
        pvcSpec: crossing.pvcSpec,
        hdpeSpec: crossing.hdpeSpec,
        roadCrossingLabel: crossing.roadCrossingLabel,
        crossingKind: crossing.crossingKind,
      }));

    const inputLandmarkIds = new Set(
      (Array.isArray(input.landmarks) ? input.landmarks : []).map((landmark: any) => landmark.id)
    );
    const addLandmarks = (Array.isArray(target.landmarks) ? target.landmarks : [])
      .filter((landmark: any) => !inputLandmarkIds.has(landmark.id))
      .map((landmark: any) => ({
        name: landmark.name,
        category: landmark.category,
        nearNodeId: landmark.nearNodeId,
        side: landmark.side,
      }));

    const hasChanges =
      Object.keys(metaPatch).length > 0 ||
      nodePatches.length > 0 ||
      routePatches.length > 0 ||
      addCrossings.length > 0 ||
      addLandmarks.length > 0 ||
      fixDuplicateIds ||
      recalculateChainage;
    if (!hasChanges) return null;

    const patch: Record<string, unknown> = {
      changeSummary: target.aiSummary || 'Engineer-approved FiberDraft engineering edits.',
    };
    if (Object.keys(metaPatch).length > 0) patch.metaPatch = metaPatch;
    if (nodePatches.length > 0) patch.nodePatches = nodePatches;
    if (routePatches.length > 0) patch.routePatches = routePatches;
    if (fixDuplicateIds) patch.fixDuplicateIds = true;
    if (recalculateChainage) patch.recalculateChainage = true;
    if (addCrossings.length > 0) patch.addCrossings = addCrossings;
    if (addLandmarks.length > 0) patch.addLandmarks = addLandmarks;
    return patch;
  };

  const resolveSupervisedOutput = (revision: any, parent: any, taskType: string) => {
    if (
      revision.supervisedOutput &&
      typeof revision.supervisedOutput === 'object' &&
      !Array.isArray(revision.supervisedOutput) &&
      Object.keys(revision.supervisedOutput).length > 0
    ) {
      return revision.supervisedOutput;
    }
    if (taskType === 'hld_to_lld' || taskType === 'model_inference_review') {
      return buildGenerationSupervisedOutput(revision.engineeringPackage);
    }
    if (taskType === 'qa_audit') {
      const targetPackage = revision.engineeringPackage || {};
      return {
        auditSummary: targetPackage.aiSummary || 'Engineer-approved QA audit.',
        issues: (Array.isArray(targetPackage.qaIssues) ? targetPackage.qaIssues : []).map((issue: any) => ({
          severity: issue.severity,
          sheetRef: issue.sheetRef,
          category: issue.category,
          title: issue.title,
          description: issue.description,
          suggestedFix: issue.suggestedFix,
        })),
      };
    }
    return buildRefinementSupervisedOutput(parent.engineeringPackage, revision.engineeringPackage);
  };

  app.get('/api/training/status', async (_req, res) => {
    let bucketAccessible = false;
    if (trainingBucketName) {
      try {
        const [exists] = await trainingStorage.bucket(trainingBucketName).exists();
        bucketAccessible = exists;
      } catch (err) {
        console.warn('[FiberDraft Training Status] Bucket access check failed:', err);
      }
    }
    const configured = Boolean(trainingBucketName && bucketAccessible);
    const writeEnabled = Boolean(configured && process.env.FIBREDRAFT_TRAINING_WRITE_TOKEN);
    res.json({
      configured,
      bucket: trainingBucketName || undefined,
      region: process.env.GOOGLE_CLOUD_LOCATION || 'europe-west1',
      writeEnabled,
      message: !trainingBucketName
        ? 'Set FIBREDRAFT_TRAINING_BUCKET to enable cloud-backed revision history.'
        : !bucketAccessible
          ? 'The bucket is missing or the server runtime identity cannot access it.'
          : writeEnabled
            ? 'Cloud Storage is accessible and training writes are enabled.'
            : 'Cloud Storage is accessible; configure FIBREDRAFT_TRAINING_WRITE_TOKEN to enable writes.',
    });
  });

  app.post(
    '/api/training/projects/:projectId/reference',
    requireTrainingWriteAccess,
    express.raw({ type: 'application/octet-stream', limit: '100mb' }),
    async (req, res) => {
      try {
        const projectId = safeSegment(req.params.projectId, 'projectId');
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
          return res.status(400).json({ error: 'Upload an original drawing file.' });
        }
        if (req.body.length > 100 * 1024 * 1024) {
          return res.status(413).json({ error: 'Original drawing exceeds the 100 MB upload limit.' });
        }
        let sourceFileName = req.header('x-fibredraft-filename') || 'manual-reference.bin';
        try { sourceFileName = decodeURIComponent(sourceFileName); } catch { /* keep raw filename */ }
        sourceFileName = sourceFileName.split(/[\\/]/).pop() || 'manual-reference.bin';
        sourceFileName = sourceFileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160);
        const contentType = (req.header('x-fibredraft-content-type') || 'application/octet-stream').slice(0, 120);
        const sha256 = createHash('sha256').update(req.body).digest('hex');
        const rootReferenceId = `root-${sha256.slice(0, 24)}`;
        const objectName = `projects/${projectId}/references/${rootReferenceId}/source/${sourceFileName}`;
        const sourceFile = trainingStorage.bucket(trainingBucketName).file(objectName);
        const [sourceExists] = await sourceFile.exists();
        if (!sourceExists) {
          await sourceFile.save(req.body, {
            resumable: false,
            preconditionOpts: { ifGenerationMatch: 0 },
            metadata: {
              contentType,
              metadata: { sha256, rootReferenceId, projectId, locked: 'true', source: 'project-root-source' },
            },
          });
        }
        const manifestFile = trainingStorage.bucket(trainingBucketName).file(
          `projects/${projectId}/references/${rootReferenceId}/manifest.json`
        );
        const [manifestExists] = await manifestFile.exists();
        if (manifestExists) {
          const [existingManifest] = await manifestFile.download();
          return res.status(200).json(JSON.parse(existingManifest.toString('utf8')));
        }
        const createdAt = new Date().toISOString();
        const reference = {
          rootReferenceId,
          projectId,
          sourceFileName,
          sourceFileUri: `gs://${trainingBucketName}/${objectName}`,
          sha256,
          sizeBytes: req.body.length,
          contentType,
          locked: true,
          createdAt,
        };
        await saveTrainingJson(
          `projects/${projectId}/references/${rootReferenceId}/manifest.json`,
          reference,
          { rootReferenceId, projectId, locked: 'true' }
        );
        return res.status(201).json(reference);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to store original drawing.';
        if (message.includes('412') || message.includes('Precondition')) {
          return res.status(409).json({ error: 'An object already exists at this immutable reference path.' });
        }
        console.error('[FiberDraft Training Reference Error]', err);
        return res.status(500).json({ error: message });
      }
    }
  );

  app.post(
    '/api/training/projects/:projectId/revisions',
    requireTrainingWriteAccess,
    async (req, res) => {
      try {
        const projectId = safeSegment(req.params.projectId, 'projectId');
        const {
          revisionId,
          parentRevisionId,
          rootReferenceId,
          revisionKind,
          instruction,
          modelContext,
          supervisedOutput,
          engineeringPackage,
          createdAt,
        } = req.body || {};
        const safeRevisionId = safeSegment(revisionId, 'revisionId');
        if (!engineeringPackage || typeof engineeringPackage !== 'object' || Array.isArray(engineeringPackage)) {
          return res.status(400).json({ error: 'A complete engineeringPackage snapshot is required.' });
        }
        const allowedKinds = new Set([
          'manual_reference',
          'hld_kmz',
          'deterministic_baseline',
          'gemini_edit',
          'human_edit',
          'qa_corrected',
          'qa_audit',
          'model_inference',
          'fibredraft_output',
        ]);
        if (!allowedKinds.has(revisionKind)) {
          return res.status(400).json({ error: 'Unsupported revisionKind.' });
        }
        const safeParent = parentRevisionId ? safeSegment(parentRevisionId, 'parentRevisionId') : null;
        const safeRoot = rootReferenceId ? safeSegment(rootReferenceId, 'rootReferenceId') : null;
        if ((revisionKind === 'manual_reference' || revisionKind === 'hld_kmz') && (safeParent || !safeRoot)) {
          return res.status(400).json({ error: 'A project root source revision must have no parent and must link to a registered source file.' });
        }
        const record = {
          projectId,
          revisionId: safeRevisionId,
          parentRevisionId: safeParent,
          rootReferenceId: safeRoot,
          revisionKind,
          instruction: typeof instruction === 'string' ? instruction.slice(0, 12000) : '',
          modelContext: modelContext && typeof modelContext === 'object' ? modelContext : {},
          supervisedOutput:
            supervisedOutput && typeof supervisedOutput === 'object' && !Array.isArray(supervisedOutput)
              ? supervisedOutput
              : null,
          engineeringPackage,
          createdAt: typeof createdAt === 'string' ? createdAt : new Date().toISOString(),
        };
        const objectName = `projects/${projectId}/revisions/${safeRevisionId}.json`;
        const saved = await saveTrainingJson(objectName, record, {
          projectId,
          revisionId: safeRevisionId,
          revisionKind,
          rootReferenceId: safeRoot || '',
        });
        return res.status(201).json({ ...record, ...saved });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to save training revision.';
        if (message.includes('412') || message.includes('Precondition')) {
          return res.status(409).json({ error: 'Revision IDs are immutable and this revision already exists.' });
        }
        console.error('[FiberDraft Training Revision Error]', err);
        return res.status(500).json({ error: message });
      }
    }
  );

  app.get(
    '/api/training/projects/:projectId/revisions',
    requireTrainingWriteAccess,
    async (req, res) => {
      try {
        const projectId = safeSegment(req.params.projectId, 'projectId');
        const bucket = trainingStorage.bucket(trainingBucketName);
        const [revisionFiles] = await bucket.getFiles({ prefix: `projects/${projectId}/revisions/` });
        const [approvalFiles] = await bucket.getFiles({ prefix: `projects/${projectId}/approvals/` });
        const readJson = async (file: any) => {
          const [buffer] = await file.download();
          return JSON.parse(buffer.toString('utf8'));
        };
        const revisions = await Promise.all(revisionFiles.filter((file: any) => file.name.endsWith('.json')).map(readJson));
        const approvals = await Promise.all(approvalFiles.filter((file: any) => file.name.endsWith('.json')).map(readJson));
        revisions.sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)));
        approvals.sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)));
        return res.json({ revisions, approvals });
      } catch (err) {
        console.error('[FiberDraft Training History Error]', err);
        return res.status(500).json({ error: 'Unable to load training revision history.' });
      }
    }
  );

  app.post(
    '/api/training/projects/:projectId/approvals',
    requireTrainingWriteAccess,
    async (req, res) => {
      try {
        const projectId = safeSegment(req.params.projectId, 'projectId');
        const revisionId = safeSegment(req.body?.revisionId, 'revisionId');
        const approvedBy = typeof req.body?.approvedBy === 'string' ? req.body.approvedBy.trim().slice(0, 160) : '';
        const status = req.body?.status;
        if (!approvedBy) return res.status(400).json({ error: 'Reviewer name or ID is required.' });
        if (status !== 'approved' && status !== 'rejected') {
          return res.status(400).json({ error: 'status must be approved or rejected.' });
        }
        const revisionPath = `projects/${projectId}/revisions/${revisionId}.json`;
        const [revisionExists] = await trainingStorage.bucket(trainingBucketName).file(revisionPath).exists();
        if (!revisionExists) return res.status(404).json({ error: 'Revision not found.' });
        const record = {
          eventId: randomUUID(),
          projectId,
          revisionId,
          status,
          approvedBy,
          createdAt: new Date().toISOString(),
          qaSummary: typeof req.body?.qaSummary === 'string' ? req.body.qaSummary.slice(0, 4000) : '',
        };
        const objectName = `projects/${projectId}/approvals/${revisionId}/${record.eventId}.json`;
        const saved = await saveTrainingJson(objectName, record, {
          projectId,
          revisionId,
          approvalStatus: status,
          approvedBy,
        });

        let pairCreated = false;
        let pairObjectUri: string | undefined;
        let pairReason: string | undefined;
        if (status === 'approved') {
          const bucket = trainingStorage.bucket(trainingBucketName);
          const [revisionBuffer] = await bucket.file(revisionPath).download();
          const revision = JSON.parse(revisionBuffer.toString('utf8'));
          if (!revision.rootReferenceId) {
            pairReason = 'This revision has no registered root source file yet.';
          } else if (!revision.parentRevisionId) {
            pairReason = 'A training pair needs a parent input revision.';
          } else {
            const parentPath = `projects/${projectId}/revisions/${revision.parentRevisionId}.json`;
            const [parentExists] = await bucket.file(parentPath).exists();
            const referencePath = `projects/${projectId}/references/${revision.rootReferenceId}/manifest.json`;
            const [referenceExists] = await bucket.file(referencePath).exists();
            if (!parentExists) {
              pairReason = 'The input parent revision is missing.';
            } else if (!referenceExists) {
              pairReason = 'The locked root source manifest is missing.';
            } else {
              const [parentBuffer] = await bucket.file(parentPath).download();
              const [referenceBuffer] = await bucket.file(referencePath).download();
              const parent = JSON.parse(parentBuffer.toString('utf8'));
              const reference = JSON.parse(referenceBuffer.toString('utf8'));
              const taskType =
                revision.revisionKind === 'qa_audit'
                  ? 'qa_audit'
                  : revision.revisionKind === 'qa_corrected'
                    ? 'qa_correction'
                    : parent.revisionKind === 'hld_kmz' || parent.revisionKind === 'deterministic_baseline'
                      ? 'hld_to_lld'
                      : revision.revisionKind === 'model_inference'
                        ? 'model_inference_review'
                        : 'instructional_edit';
              const supervisedOutput = resolveSupervisedOutput(revision, parent, taskType);
              if (!supervisedOutput) {
                pairReason = 'No supported model decision/patch could be derived from this revision. CAD-only scene layout edits are retained in history but excluded from this SFT task.';
              } else {
                const pair = {
                  schema_version: '1.0',
                  pair_id: `${projectId}-${revisionId}`,
                  project_id: projectId,
                  task_type: taskType,
                  root_reference: {
                    revision_id: reference.rootReferenceId,
                    source_file_name: reference.sourceFileName,
                    source_file_uri: reference.sourceFileUri,
                    sha256: reference.sha256,
                    locked: true,
                    author_label: 'Original project source',
                  },
                  input: {
                    revision_id: parent.revisionId,
                    revision_kind: parent.revisionKind,
                    artifact_uri: parent.objectUri,
                    engineering_package: parent.engineeringPackage,
                  },
                  target: {
                    revision_id: revision.revisionId,
                    revision_kind: revision.revisionKind,
                    artifact_uri: `gs://${trainingBucketName}/${revisionPath}`,
                    engineering_package: revision.engineeringPackage,
                    approval_status: 'approved',
                    approved_by: record.approvedBy,
                    approved_at: record.createdAt,
                  },
                  supervised_output: supervisedOutput,
                  approval_evidence: {
                    decision: 'approved',
                    reviewed_by: record.approvedBy,
                    reviewed_at: record.createdAt,
                    qa_summary: record.qaSummary,
                  },
                  instruction: revision.instruction || 'Review and approve the FiberDraft engineering revision.',
                  model_context: {
                    provider: revision.modelContext?.provider,
                    model_id: revision.modelContext?.modelId,
                    generation_id: revision.modelContext?.generationId,
                  },
                  created_at: record.createdAt,
                  application: {
                    name: 'FiberDraft',
                    version: process.env.npm_package_version || 'unknown',
                    git_commit: process.env.GITHUB_SHA || '',
                  },
                };
              const pairObjectName = `training-pairs/${projectId}/${revisionId}.json`;
              const pairFile = bucket.file(pairObjectName);
              const [pairExists] = await pairFile.exists();
              if (pairExists) {
                pairCreated = true;
                pairObjectUri = `gs://${trainingBucketName}/${pairObjectName}`;
              } else {
                const pairSave = await saveTrainingJson(
                  pairObjectName,
                  pair,
                  { projectId, pairId: pair.pair_id, approvalStatus: 'approved' }
                );
                pairCreated = true;
                pairObjectUri = pairSave.objectUri;
              }
              }
            }
          }
        }
        return res.status(201).json({
          ...record,
          objectUri: saved.objectUri,
          pairCreated,
          pairObjectUri,
          pairReason,
        });
      } catch (err) {
        console.error('[FiberDraft Training Approval Error]', err);
        return res.status(500).json({ error: 'Unable to record engineer approval.' });
      }
    }
  );


  app.get(
    '/api/training/dataset.jsonl',
    requireTrainingWriteAccess,
    async (_req, res) => {
      try {
        const bucket = trainingStorage.bucket(trainingBucketName);
        const [files] = await bucket.getFiles({ prefix: 'training-pairs/' });
        const pairFiles = files.filter((file: any) => file.name.endsWith('.json'));
        const storedPairs = await Promise.all(
          pairFiles.map(async (file: any) => {
            const [buffer] = await file.download();
            return JSON.parse(buffer.toString('utf8'));
          })
        );
        // A later rejection supersedes an earlier approval without mutating either event or pair object.
        const eligibility = await Promise.all(
          storedPairs.map(async (pair: any) => {
            const projectId = safeSegment(pair.project_id, 'project_id');
            const revisionId = safeSegment(pair.target?.revision_id, 'target revision_id');
            const [events] = await bucket.getFiles({
              prefix: `projects/${projectId}/approvals/${revisionId}/`,
            });
            const eventFiles = events.filter((file: any) => file.name.endsWith('.json'));
            if (eventFiles.length === 0) return null;
            const eventRows = await Promise.all(
              eventFiles.map(async (file: any) => {
                const [buffer] = await file.download();
                return JSON.parse(buffer.toString('utf8'));
              })
            );
            eventRows.sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)));
            const latest = eventRows[eventRows.length - 1];
            if (latest?.status !== 'approved') return null;
            // Keep the pair object immutable while reflecting the latest valid approval event.
            return {
              ...pair,
              target: {
                ...pair.target,
                approved_by: latest.approvedBy,
                approved_at: latest.createdAt,
              },
              approval_evidence: {
                decision: 'approved',
                reviewed_by: latest.approvedBy,
                reviewed_at: latest.createdAt,
                qa_summary: latest.qaSummary || '',
              },
            };
          })
        );
        const rows = eligibility.filter((pair: any) => pair !== null);
        rows.sort((a: any, b: any) => String(a.pair_id).localeCompare(String(b.pair_id)));
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="fibredraft-approved-training-pairs.jsonl"');
        return res.send(rows.map((row: any) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''));
      } catch (err) {
        console.error('[FiberDraft Training Dataset Error]', err);
        return res.status(500).json({ error: 'Unable to export approved FiberDraft training pairs.' });
      }
    }
  );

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
- If asked to modify route names, cable type, or optical cable length, return routePatches keyed by existing route id; do not invent route IDs.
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
              routePatches: {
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

  if (process.env.VERCEL) {
    // Vercel's Express adapter sends requests without a matching public/** asset
    // to this function. Bundle dist/** into the function and serve the Vite build
    // explicitly so the SPA shell and hashed JS/CSS never fall through to a 404.
    const distDir = path.resolve(__dirname, 'dist');
    const sendBuiltFile = (relativePath: string, res: express.Response, next: express.NextFunction) => {
      const filePath = path.resolve(distDir, relativePath);
      if (!filePath.startsWith(distDir + path.sep)) {
        return res.status(400).json({ error: 'Invalid asset path.' });
      }
      res.sendFile(filePath, (err) => {
        if (err && !res.headersSent) next();
      });
    };

    app.get('/', (_req, res, next) => sendBuiltFile('index.html', res, next));
    app.get('/index.html', (_req, res, next) => sendBuiltFile('index.html', res, next));
    app.get(/^\\/assets\\/.+$/, (req, res, next) => {
      sendBuiltFile(req.path.replace(/^\\//, ''), res, next);
    });
    app.get(/^\\/src\\/assets\\/.+$/, (req, res, next) => {
      sendBuiltFile(req.path.replace(/^\\//, ''), res, next);
    });
    app.get('*', (_req, res) => {
      res.status(404).json({ error: 'Route not found.' });
    });
else if (process.env.NODE_ENV !== 'production') {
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
