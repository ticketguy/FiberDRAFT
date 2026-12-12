  if (process.env.VERCEL) {
    // Vercel serves committed public/** files through its CDN, but generated
    // Vite output is bundled with this function. Serve the generated app shell
    // and any hashed assets that are not present in the committed public tree.
    const distDir = path.resolve(__dirname, 'dist');
    const sendBuiltFile = (
      relativePath: string,
      res: express.Response,
      next: express.NextFunction
    ) => {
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
    app.get('/assets/*', (req, res, next) => {
      sendBuiltFile(path.join('assets', req.params[0]), res, next);
    });
    app.get('/src/assets/*', (req, res, next) => {
      sendBuiltFile(path.join('src', 'assets', req.params[0]), res, next);
    });
    app.get('*', (_req, res) => {
      res.status(404).json({ error: 'Route not found.' });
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
