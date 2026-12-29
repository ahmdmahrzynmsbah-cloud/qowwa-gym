import express from 'express';
import path from 'node:path';
import dotenv from 'dotenv';
import { createServer as createViteServer } from 'vite';
import workspaceRoutes, { syncExpiringNotificationsAllTenants } from './src/server/workspace-routes.ts';
import aiRoutes from './src/server/ai-routes.ts';

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = Number(process.env['PORT'] ?? 3000);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Baseline security headers (CSP-friendly for AI Studio iframe)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api', workspaceRoutes);
  app.use('/api', aiRoutes);
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'المسار المطلوب غير موجود.' });
  });
  app.use('/api', (err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.code === 'LIMIT_FILE_SIZE') {
      res.status(413).json({ error: 'حجم الملف أكبر من الحد المسموح به.' });
      return;
    }
    res.status(err?.status && Number.isInteger(err.status) ? err.status : 500).json({
      error: 'حدث خطأ أثناء معالجة الطلب على الخادم.',
    });
  });

  if (process.env['NODE_ENV'] === 'production') {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Gym platform server running on http://0.0.0.0:${PORT}`);
  });
  // Keep sockets open longer than upstream proxy/load-balancer idle timeouts (60s)
  // to avoid intermittent 502 Bad Gateway HTML responses on reused keep-alive connections.
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  // Automatically check expiring subscriptions (next 7 days) and alert supervisors
  const startupSweep = setTimeout(() => {
    void syncExpiringNotificationsAllTenants();
  }, 10_000);
  startupSweep.unref();

  const periodicSweep = setInterval(() => {
    void syncExpiringNotificationsAllTenants();
  }, 30 * 60 * 1000);
  periodicSweep.unref();
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
