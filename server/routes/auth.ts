import { Router } from 'express';
import { db } from '../services/db.ts';
import {
  checkPinRateLimit,
  clearPinFailures,
  createSessionToken,
  hashPin,
  isValidPinFormat,
  recordPinFailure,
  verifyPinHash,
  verifyPlainPinConstantTime,
  verifySessionToken,
} from '../services/security.ts';
import { requireAuth } from '../middleware/auth.ts';

export const authRouter = Router();

function getClientKey(req: { ip?: string; headers: Record<string, string | string[] | undefined> }): string {
  const fwd = req.headers['x-forwarded-for'];
  const firstFwd = Array.isArray(fwd) ? fwd[0] : fwd?.split(',')[0]?.trim();
  return firstFwd || req.ip || 'unknown';
}

function getEnvPin(): string | null {
  const raw = process.env.APP_PIN?.trim();
  return raw && raw.length > 0 ? raw : null;
}

authRouter.get('/status', async (req, res, next) => {
  try {
    const security = await db.getAppSecurity();
    const envPin = getEnvPin();
    const pinConfigured = Boolean(envPin || security.pin_hash);

    let authenticated = false;
    let expiresAt: number | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      const payload = verifySessionToken(token, security.token_version);
      if (payload) {
        authenticated = true;
        expiresAt = payload.exp;
      }
    }

    const pinLength = envPin ? envPin.length : (security.preferences?.pinLength ?? undefined);

    res.json({
      pinConfigured,
      pinLength,
      envPinActive: Boolean(envPin),
      authenticated,
      dbMode: db.dbMode,
      expiresAt,
      language: security.preferences.language,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/setup-pin', async (req, res, next) => {
  try {
    const envPin = getEnvPin();
    if (envPin) {
      res.status(409).json({ error: 'PIN is managed by server environment configuration.', code: 'ENV_PIN_ACTIVE' });
      return;
    }

    const { pin, confirmPin } = req.body ?? {};
    if (!isValidPinFormat(pin)) {
      res.status(400).json({ error: 'PIN must be 4 to 8 numeric digits.', code: 'INVALID_PIN_FORMAT' });
      return;
    }
    if (pin !== confirmPin) {
      res.status(400).json({ error: 'PIN confirmation does not match.', code: 'PIN_MISMATCH' });
      return;
    }

    const { hash, salt } = hashPin(pin);
    const tokenVersion = await db.setInitialPinIfUnset(hash, salt, pin.length);
    const session = createSessionToken(tokenVersion);
    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/verify', async (req, res, next) => {
  try {
    const clientKey = getClientKey(req);
    const limit = checkPinRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: 'Too many failed attempts. Please wait before trying again.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: limit.retryAfterSeconds,
      });
      return;
    }

    const { pin } = req.body ?? {};
    if (!isValidPinFormat(pin)) {
      const failure = recordPinFailure(clientKey);
      res.status(failure.locked ? 429 : 401).json({
        error: 'Invalid PIN.',
        code: failure.locked ? 'RATE_LIMITED' : 'INVALID_PIN',
        remainingAttempts: failure.remainingAttempts,
        retryAfterSeconds: failure.retryAfterSeconds,
      });
      return;
    }

    const security = await db.getAppSecurity();
    const envPin = getEnvPin();

    let valid = false;
    if (envPin) {
      valid = verifyPlainPinConstantTime(pin, envPin);
    } else if (security.pin_hash && security.pin_salt) {
      valid = verifyPinHash(pin, security.pin_hash, security.pin_salt);
    } else {
      res.status(400).json({ error: 'PIN has not been set up yet.', code: 'PIN_NOT_CONFIGURED' });
      return;
    }

    if (!valid) {
      const failure = recordPinFailure(clientKey);
      res.status(failure.locked ? 429 : 401).json({
        error: failure.locked
          ? 'Too many failed attempts. Account temporarily locked.'
          : 'Incorrect PIN.',
        code: failure.locked ? 'RATE_LIMITED' : 'INVALID_PIN',
        remainingAttempts: failure.remainingAttempts,
        retryAfterSeconds: failure.retryAfterSeconds,
      });
      return;
    }

    clearPinFailures(clientKey);
    if (!envPin && !security.preferences?.pinLength) {
      await db.updatePreferences({ pinLength: pin.length }).catch(() => {});
    }
    const session = createSessionToken(security.token_version);
    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', requireAuth, async (_req, res, next) => {
  try {
    await db.bumpTokenVersion();
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/change-pin', requireAuth, async (req, res, next) => {
  try {
    const envPin = getEnvPin();
    if (envPin) {
      res.status(409).json({ error: 'PIN is managed by APP_PIN environment variable.', code: 'ENV_PIN_ACTIVE' });
      return;
    }

    const clientKey = `change:${getClientKey(req)}`;
    const limit = checkPinRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: 'Too many failed attempts. Please wait before trying again.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: limit.retryAfterSeconds,
      });
      return;
    }

    const { currentPin, newPin, confirmPin } = req.body ?? {};
    if (!isValidPinFormat(currentPin) || !isValidPinFormat(newPin)) {
      res.status(400).json({ error: 'PIN must be 4 to 8 numeric digits.', code: 'INVALID_PIN_FORMAT' });
      return;
    }
    if (newPin !== confirmPin) {
      res.status(400).json({ error: 'New PIN confirmation does not match.', code: 'PIN_MISMATCH' });
      return;
    }

    const security = await db.getAppSecurity();
    if (!security.pin_hash || !security.pin_salt) {
      res.status(400).json({ error: 'PIN not configured.', code: 'PIN_NOT_CONFIGURED' });
      return;
    }

    const matches = verifyPinHash(currentPin, security.pin_hash, security.pin_salt);
    if (!matches) {
      const failure = recordPinFailure(clientKey);
      res.status(failure.locked ? 429 : 401).json({
        error: 'Current PIN is incorrect.',
        code: failure.locked ? 'RATE_LIMITED' : 'INVALID_PIN',
        remainingAttempts: failure.remainingAttempts,
        retryAfterSeconds: failure.retryAfterSeconds,
      });
      return;
    }

    clearPinFailures(clientKey);
    const { hash, salt } = hashPin(newPin);
    const nextVersion = await db.updatePinAndBumpVersion(hash, salt, newPin.length);
    const session = createSessionToken(nextVersion);

    res.json({
      token: session.token,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    next(err);
  }
});
