import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { authRouter } from './routes/auth.ts';
import { ledgerRouter } from './routes/ledger.ts';
import { securityHeaders } from './middleware/auth.ts';
import { DomainError } from './services/db.ts';

export function createApiApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(securityHeaders);
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api', ledgerRouter);

  // API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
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
