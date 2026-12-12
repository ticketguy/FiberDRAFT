import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  DEFAULT_MODEL,
  getHttpErrorStatus,
  runDesignAudit,
  runDesignGenerate,
  runDesignRefine,
} from './server/aiHandlers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function handleApiError(res: express.Response, err: unknown) {
  console.error('[FibreDraft API Error]', err);
  const customStatus =
    err && typeof err === 'object' && 'statusCode' in err
      ? Number((err as { statusCode?: number }).statusCode)
      : undefined;
  const fallback = getHttpErrorStatus(err);
  res.status(customStatus || fallback.status).json({ error: fallback.error });
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, model: DEFAULT_MODEL, referenceCorpusCount: 9 });
  });

  app.post('/api/design/generate', async (req, res) => {
    try {
      const result = await runDesignGenerate(req.body);
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/design/refine', async (req, res) => {
    try {
      const result = await runDesignRefine(req.body);
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  app.post('/api/design/audit', async (req, res) => {
    try {
      const result = await runDesignAudit(req.body);
      res.json(result);
    } catch (err) {
      handleApiError(res, err);
    }
  });

  if (process.env.VERCEL) {
    // Vercel's Express adapter runs this app as a serverless function.
    // Include dist/** in the function bundle and serve built files directly;
    // do not rely on express.static() or build-time public/ staging here.
    const distDir = path.resolve(__dirname, 'dist');
    const sendBuiltFile = (
      relativePath: string,
      res: express.Response,
      next: express.NextFunction
    ) => {
      const filePath = path.resolve(distDir, relativePath);
      if (!filePath.startsWith(distDir + path.sep)) {
        res.status(400).json({ error: 'Invalid asset path.' });
        return;
      }
      res.sendFile(filePath, (err) => {
        if (err && !res.headersSent) next(err);
      });
    };

    app.get('*', (req, res, next) => {
      const relativePath = req.path.startsWith('/') ? req.path.slice(1) : req.path;
      if (relativePath === 'api' || relativePath.startsWith('api/')) {
        res.status(404).json({ error: 'API route not found.' });
        return;
      }

      const candidate = relativePath || 'index.html';
      const filePath = path.resolve(distDir, candidate);
      if (!filePath.startsWith(distDir + path.sep)) {
        res.status(400).json({ error: 'Invalid asset path.' });
        return;
      }

      res.sendFile(filePath, { dotfiles: 'deny' }, (err) => {
        if (err && !res.headersSent) {
          if (path.extname(candidate)) {
            res.status(404).end();
            return;
          }
          sendBuiltFile('index.html', res, next);
        }
      });
    });
  } else if (process.env.NODE_ENV !== 'production') {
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
