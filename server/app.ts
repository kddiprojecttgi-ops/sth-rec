import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { authRouter } from './routes/auth.ts';
import { ledgerRouter } from './routes/ledger.ts';
import { securityHeaders } from './middleware/auth.ts';
import { DomainError } from './services/db.ts';

export function createApiApp(options: { mountRootApi?: boolean } = {}): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(options.mountRootApi ? '/' : '/api', securityHeaders);
  app.use(express.json({ limit: '10mb' }));

  const healthPaths = options.mountRootApi ? ['/api/health', '/health'] : ['/api/health'];
  const authPaths = options.mountRootApi ? ['/api/auth', '/auth'] : ['/api/auth'];
  const ledgerPaths = options.mountRootApi ? ['/api', '/'] : ['/api'];

  app.get(healthPaths, (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use(authPaths, authRouter);
  app.use(ledgerPaths, ledgerRouter);

  // API error handler
  app.use(options.mountRootApi ? '/' : '/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error.';
    console.error('[API Error]', err);
    res.status(500).json({ error: message, code: 'INTERNAL_ERROR' });
  });

  return app;
}
