import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { authRouter } from './routes/auth.ts';
import { ledgerRouter } from './routes/ledger.ts';
import { securityHeaders } from './middleware/auth.ts';
import { DomainError } from './services/db.ts';

export function createApiApp(options: { mountRootApi?: boolean } = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(options.mountRootApi ? '/' : '/api', securityHeaders);

  const restorePaths = options.mountRootApi ? ['/api/restore', '/restore'] : ['/api/restore'];
  const defaultJsonParser = express.json({ limit: '256kb' });
  const restoreJsonParser = express.json({ limit: '10mb' });
  app.use(restorePaths, restoreJsonParser);
  app.use(defaultJsonParser);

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
      if (err.status >= 500) {
        console.error('[API Error]', err);
        res.status(err.status).json({ error: 'Database operation failed. Please try again.', code: err.code });
        return;
      }
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    const status = (err as { status?: number })?.status;
    if (status === 413) {
      res.status(413).json({ error: 'Request payload is too large.', code: 'PAYLOAD_TOO_LARGE' });
      return;
    }
    if (err instanceof SyntaxError && status === 400) {
      res.status(400).json({ error: 'Invalid JSON payload.', code: 'INVALID_JSON' });
      return;
    }
    console.error('[API Error]', err);
    res.status(500).json({ error: 'Internal server error.', code: 'INTERNAL_ERROR' });
  });

  return app;
}
