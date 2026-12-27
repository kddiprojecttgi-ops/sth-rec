import type { NextFunction, Request, Response } from 'express';
import { db } from '../services/db.ts';
import { verifySessionToken } from '../services/security.ts';

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const security = await db.getAppSecurity();
    const payload = verifySessionToken(token, security.token_version);
    if (!payload) {
      res.status(401).json({ error: 'Session expired or invalid.', code: 'SESSION_EXPIRED' });
      return;
    }

    res.locals.appSecurity = security;
    next();
  } catch (err) {
    next(err);
  }
}

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'no-store');
  next();
}
