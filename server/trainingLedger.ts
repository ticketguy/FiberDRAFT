import express from 'express';
import { Storage } from '@google-cloud/storage';
import { createHash, randomUUID, timingSafeEqual } from 'crypto';

const bucketName = process.env.FIBREDRAFT_TRAINING_BUCKET || '';
const storage = new Storage({
  projectId: process.env.GCP_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || undefined,
});

function safeSegment(value: unknown, fieldName: string): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}$/.test(value)) {
    throw new Error(\`Invalid \${fieldName}.\`);
  }
  return value;
}

const requireTrainingWriteAccess: express.RequestHandler = (req, res, next) => {
  const expected = process.env.FIBREDRAFT_TRAINING_WRITE_TOKEN || '';
  const supplied = (req.header('authorization') || '').replace(/^Bearer\s+/i, '');

  if (!bucketName) {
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
  if (
    expectedBuffer.length !== suppliedBuffer.length ||
    !timingSafeEqual(expectedBuffer, suppliedBuffer)
  ) {
    res.status(403).json({ error: 'Training write authorization failed.' });
    return;
  }
  next();
};

async function saveJson(
  objectName: string,
  value: unknown,
  metadata: Record<string, string> = {}
) {
  const body = Buffer.from(JSON.stringify(value, null, 2) + '\n', 'utf8');
  const file = storage.bucket(bucketName).file(objectName);
  await file.save(body, {
    resumable: false,
    preconditionOpts: { ifGenerationMatch: 0 },
    metadata: {
      contentType: 'application/json; charset=utf-8',
      metadata: { ...metadata, sha256: createHash('sha256').update(body).digest('hex') },
    },
  });
  return {
    objectUri: \`gs://\${bucketName}/\${objectName}\`,
    sha256: createHash('sha256').update(body).digest('hex'),
  };
}

function buildGenerationSupervisedOutput(targetPackage: any) {
  return {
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
  };
}

function buildRefinementSupervisedOutput(inputPackage: any, targetPackage: any) {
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

  const inputNodes = new Map(
    (Array.isArray(input.nodes) ? input.nodes : []).map((node: any) => [node.id, node])
  );
  const targetNodes = Array.isArray(target.nodes) ? target.nodes : [];
  const nodePatches = targetNodes.flatMap((node: any) => {
    const previous: any = inputNodes.get(node.id);
    if (!previous) return [];
    const patch: Record<string, unknown> = { id: node.id };
    for (const key of ['roadName', 'sheetGroup', 'isJointBox', 'jointCode', 'jointSerial', 'intervalMeters']) {
      if (JSON.stringify(previous[key]) !== JSON.stringify(node[key])) patch[key] = node[key];
    }
    return Object.keys(patch).length > 1 ? [patch] : [];
  });

  const inputNodeList = Array.isArray(input.nodes) ? input.nodes : [];
  const orderedIdsChanged =
    inputNodeList.length > 0 &&
    inputNodeList.length === targetNodes.length &&
    inputNodeList.some((node: any, index: number) => node.id !== targetNodes[index]?.id);
  const targetPrefix = target.meta?.nodePrefix || 'HH';
  const idsAreSequential = targetNodes.every(
    (node: any, index: number) => node.id === \`\${targetPrefix}\${String(index + 1).padStart(2, '0')}\`
  );
  const fixDuplicateIds = orderedIdsChanged && idsAreSequential;

  const chainageChanged =
    inputNodeList.length === targetNodes.length &&
    inputNodeList.some(
      (node: any, index: number) =>
        Number(node.cumulativeMeters) !== Number(targetNodes[index]?.cumulativeMeters)
    );
  let chainageIsRecalculated = targetNodes.length > 0;
  let runningChainage = 0;
  for (const node of targetNodes) {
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
}

function resolveSupervisedOutput(revision: any, parent: any, taskType: string) {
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
}

export function registerTrainingLedgerRoutes(app: express.Express) {
  app.get('/api/training/status', async (_req, res) => {
    let bucketAccessible = false;
    if (bucketName) {
      try {
        const [exists] = await storage.bucket(bucketName).exists();
        bucketAccessible = exists;
      } catch (err) {
        console.warn('[FiberDraft Training Status] Bucket access check failed:', err);
      }
    }
    const configured = Boolean(bucketName && bucketAccessible);
    const writeEnabled = Boolean(configured && process.env.FIBREDRAFT_TRAINING_WRITE_TOKEN);
    res.json({
      configured,
      bucket: bucketName || undefined,
      region: process.env.GOOGLE_CLOUD_LOCATION || 'europe-west1',
      writeEnabled,
      message: !bucketName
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
          res.status(400).json({ error: 'Upload an original drawing file.' });
          return;
        }
        if (req.body.length > 100 * 1024 * 1024) {
          res.status(413).json({ error: 'Original drawing exceeds the 100 MB upload limit.' });
          return;
        }

        let sourceFileName = req.header('x-fibredraft-filename') || 'manual-reference.bin';
        try { sourceFileName = decodeURIComponent(sourceFileName); } catch { /* keep raw filename */ }
        sourceFileName = sourceFileName.split(/[\\/]/).pop() || 'manual-reference.bin';
        sourceFileName = sourceFileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 160);
        const contentType = (req.header('x-fibredraft-content-type') || 'application/octet-stream').slice(0, 120);
        const sha256 = createHash('sha256').update(req.body).digest('hex');
        const rootReferenceId = \`root-\${sha256.slice(0, 24)}\`;
        const objectName = \`projects/\${projectId}/references/\${rootReferenceId}/source/\${sourceFileName}\`;
        const sourceFile = storage.bucket(bucketName).file(objectName);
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

        const manifestName = \`projects/\${projectId}/references/\${rootReferenceId}/manifest.json\`;
        const manifestFile = storage.bucket(bucketName).file(manifestName);
        const [manifestExists] = await manifestFile.exists();
        if (manifestExists) {
          const [existingManifest] = await manifestFile.download();
          res.status(200).json(JSON.parse(existingManifest.toString('utf8')));
          return;
        }

        const reference = {
          rootReferenceId,
          projectId,
          sourceFileName,
          sourceFileUri: \`gs://\${bucketName}/\${objectName}\`,
          sha256,
          sizeBytes: req.body.length,
          contentType,
          locked: true,
          createdAt: new Date().toISOString(),
        };
        await saveJson(manifestName, reference, { rootReferenceId, projectId, locked: 'true' });
        res.status(201).json(reference);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to store original drawing.';
        if (message.includes('412') || message.includes('Precondition')) {
          res.status(409).json({ error: 'An object already exists at this immutable reference path.' });
          return;
        }
        console.error('[FiberDraft Training Reference Error]', err);
        res.status(500).json({ error: message });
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
          revisionId, parentRevisionId, rootReferenceId, revisionKind,
          instruction, modelContext, supervisedOutput, engineeringPackage, createdAt,
        } = req.body || {};
        const safeRevisionId = safeSegment(revisionId, 'revisionId');
        if (!engineeringPackage || typeof engineeringPackage !== 'object' || Array.isArray(engineeringPackage)) {
          res.status(400).json({ error: 'A complete engineeringPackage snapshot is required.' });
          return;
        }
        const allowedKinds = new Set([
          'manual_reference', 'hld_kmz', 'deterministic_baseline', 'gemini_edit',
          'human_edit', 'qa_corrected', 'qa_audit', 'model_inference', 'fibredraft_output',
        ]);
        if (!allowedKinds.has(revisionKind)) {
          res.status(400).json({ error: 'Unsupported revisionKind.' });
          return;
        }
        const safeParent = parentRevisionId ? safeSegment(parentRevisionId, 'parentRevisionId') : null;
        const safeRoot = rootReferenceId ? safeSegment(rootReferenceId, 'rootReferenceId') : null;
        if ((revisionKind === 'manual_reference' || revisionKind === 'hld_kmz') && (safeParent || !safeRoot)) {
          res.status(400).json({ error: 'A project root source revision must have no parent and must link to a registered source file.' });
          return;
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
        const objectName = \`projects/\${projectId}/revisions/\${safeRevisionId}.json\`;
        const saved = await saveJson(objectName, record, {
          projectId, revisionId: safeRevisionId, revisionKind, rootReferenceId: safeRoot || '',
        });
        res.status(201).json({ ...record, ...saved });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to save training revision.';
        if (message.includes('412') || message.includes('Precondition')) {
          res.status(409).json({ error: 'Revision IDs are immutable and this revision already exists.' });
          return;
        }
        console.error('[FiberDraft Training Revision Error]', err);
        res.status(500).json({ error: message });
      }
    }
  );

  app.get(
    '/api/training/projects/:projectId/revisions',
    requireTrainingWriteAccess,
    async (req, res) => {
      try {
        const projectId = safeSegment(req.params.projectId, 'projectId');
        const bucket = storage.bucket(bucketName);
        const [revisionFiles] = await bucket.getFiles({ prefix: \`projects/\${projectId}/revisions/\` });
        const [approvalFiles] = await bucket.getFiles({ prefix: \`projects/\${projectId}/approvals/\` });
        const readStoredJson = async (file: any) => {
          const [buffer] = await file.download();
          return JSON.parse(buffer.toString('utf8'));
        };
        const revisions = await Promise.all(
          revisionFiles.filter((file: any) => file.name.endsWith('.json')).map(readStoredJson)
        );
        const approvals = await Promise.all(
          approvalFiles.filter((file: any) => file.name.endsWith('.json')).map(readStoredJson)
        );
        revisions.sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)));
        approvals.sort((a: any, b: any) => String(a.createdAt).localeCompare(String(b.createdAt)));
        res.json({ revisions, approvals });
      } catch (err) {
        console.error('[FiberDraft Training History Error]', err);
        res.status(500).json({ error: 'Unable to load training revision history.' });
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
        if (!approvedBy) {
          res.status(400).json({ error: 'Reviewer name or ID is required.' });
          return;
        }
        if (status !== 'approved' && status !== 'rejected') {
          res.status(400).json({ error: 'status must be approved or rejected.' });
          return;
        }

        const bucket = storage.bucket(bucketName);
        const revisionPath = \`projects/\${projectId}/revisions/\${revisionId}.json\`;
        const [revisionExists] = await bucket.file(revisionPath).exists();
        if (!revisionExists) {
          res.status(404).json({ error: 'Revision not found.' });
          return;
        }

        const record = {
          eventId: randomUUID(),
          projectId,
          revisionId,
          status,
          approvedBy,
          createdAt: new Date().toISOString(),
          qaSummary: typeof req.body?.qaSummary === 'string' ? req.body.qaSummary.slice(0, 4000) : '',
        };
        const objectName = \`projects/\${projectId}/approvals/\${revisionId}/\${record.eventId}.json\`;
        const saved = await saveJson(objectName, record, {
          projectId, revisionId, approvalStatus: status, approvedBy,
        });

        let pairCreated = false;
        let pairObjectUri: string | undefined;
        let pairReason: string | undefined;

        if (status === 'approved') {
          const [revisionBuffer] = await bucket.file(revisionPath).download();
          const revision = JSON.parse(revisionBuffer.toString('utf8'));
          if (!revision.rootReferenceId) {
            pairReason = 'This revision has no registered root source file yet.';
          } else if (!revision.parentRevisionId) {
            pairReason = 'A training pair needs a parent input revision.';
          } else {
            const parentPath = \`projects/\${projectId}/revisions/\${revision.parentRevisionId}.json\`;
            const referencePath = \`projects/\${projectId}/references/\${revision.rootReferenceId}/manifest.json\`;
            const [parentExists, referenceExists] = await Promise.all([
              bucket.file(parentPath).exists(),
              bucket.file(referencePath).exists(),
            ]);
            if (!parentExists[0]) {
              pairReason = 'The input parent revision is missing.';
            } else if (!referenceExists[0]) {
              pairReason = 'The locked root source manifest is missing.';
            } else {
              const [[parentBuffer], [referenceBuffer]] = await Promise.all([
                bucket.file(parentPath).download(),
                bucket.file(referencePath).download(),
              ]);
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
                  pair_id: \`\${projectId}-\${revisionId}\`,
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
                    artifact_uri: \`gs://\${bucketName}/\${revisionPath}\`,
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

                const pairObjectName = \`training-pairs/\${projectId}/\${revisionId}.json\`;
                const pairFile = bucket.file(pairObjectName);
                const [pairExists] = await pairFile.exists();
                if (pairExists) {
                  pairCreated = true;
                  pairObjectUri = \`gs://\${bucketName}/\${pairObjectName}\`;
                } else {
                  const pairSave = await saveJson(pairObjectName, pair, {
                    projectId, pairId: pair.pair_id, approvalStatus: 'approved',
                  });
                  pairCreated = true;
                  pairObjectUri = pairSave.objectUri;
                }
              }
            }
          }
        }

        res.status(201).json({
          ...record,
          objectUri: saved.objectUri,
          pairCreated,
          pairObjectUri,
          pairReason,
        });
      } catch (err) {
        console.error('[FiberDraft Training Approval Error]', err);
        res.status(500).json({ error: 'Unable to record engineer approval.' });
      }
    }
  );

  app.get(
    '/api/training/dataset.jsonl',
    requireTrainingWriteAccess,
    async (_req, res) => {
      try {
        const bucket = storage.bucket(bucketName);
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
              prefix: \`projects/\${projectId}/approvals/\${revisionId}/\`,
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
        res.send(rows.map((row: any) => JSON.stringify(row)).join('\n') + (rows.length ? '\n' : ''));
      } catch (err) {
        console.error('[FiberDraft Training Dataset Error]', err);
        res.status(500).json({ error: 'Unable to export approved FiberDraft training pairs.' });
      }
    }
  );
}
