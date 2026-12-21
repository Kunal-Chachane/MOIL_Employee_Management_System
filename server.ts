import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import app from './server/app.ts';

// ---------------------------------------------------------------------------
// Mount Vite Middleware (Dev) or Static Dist (Prod) on 0.0.0.0:3000
// ---------------------------------------------------------------------------
async function startServer() {
  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  app.listen(port, '0.0.0.0', () => {
    console.log(`MOIL Employee 360 server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
