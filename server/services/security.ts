import crypto from 'node:crypto';

const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 8 * 60 * 60 * 1000; // 8 hours max server token lifetime

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    return crypto.createHash('sha256').update(`daily-expense-session:${serviceKey}`).digest('hex');
  }
  return EPHEMERAL_SESSION_SECRET;
}

export function isValidPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && /^\d{4,8}$/.test(pin);
}

export function hashPin(pin: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPinHash(pin: string, storedHash: string, storedSalt: string): boolean {
  if (!isValidPinFormat(pin) || !storedHash || !storedSalt) return false;
  try {
    const derivedBuf = crypto.scryptSync(pin, storedSalt, 64);
    const storedBuf = Buffer.from(storedHash, 'hex');
    if (derivedBuf.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, storedBuf);
  } catch {
    return false;
  }
}

export function verifyPlainPinConstantTime(inputPin: string, targetPin: string): boolean {
  if (!isValidPinFormat(inputPin)) return false;
  const a = Buffer.from(inputPin, 'utf8');
  const b = Buffer.from(targetPin, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface SessionPayload {
  sub: 'owner';
  ver: number;
  iat: number;
  exp: number;
  jti: string;
}

export function createSessionToken(tokenVersion: number): { token: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + TOKEN_TTL_MS;
  const payload: SessionPayload = {
    sub: 'owner',
    ver: tokenVersion,
    iat: now,
    exp: expiresAt,
    jti: crypto.randomUUID(),
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt,
  };
}

export function verifySessionToken(token: string, expectedVersion: number): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encodedPayload, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', getSessionSecret())
      .update(encodedPayload)
      .digest('base64url');

    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const parsed: unknown = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    const payload = parsed as SessionPayload;
    if (payload.sub !== 'owner') return null;
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) || Date.now() > payload.exp) return null;
    if (typeof payload.ver !== 'number' || !Number.isInteger(payload.ver) || payload.ver !== expectedVersion) return null;
    if (typeof payload.jti !== 'string' || !payload.jti) return null;
    return payload;
  } catch {
    return null;
  }
}

// Brute-force / rate-limit state per IP
interface AttemptWindow {
  failures: number;
  firstAttemptAt: number;
  lockedUntil: number;
}

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60 * 1000;
const LOCKOUT_MS = 15 * 60 * 1000;
const MAX_TRACKED_IPS = 5000;
const attemptsByIp = new Map<string, AttemptWindow>();

function pruneRateLimitEntries(now: number): void {
  if (attemptsByIp.size < MAX_TRACKED_IPS) return;
  for (const [key, val] of attemptsByIp) {
    if (val.lockedUntil <= now && now - val.firstAttemptAt > WINDOW_MS) {
      attemptsByIp.delete(key);
    }
  }
  if (attemptsByIp.size >= MAX_TRACKED_IPS) {
    const oldestKey = attemptsByIp.keys().next().value;
    if (oldestKey !== undefined) attemptsByIp.delete(oldestKey);
  }
}

export function checkPinRateLimit(clientKey: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const record = attemptsByIp.get(clientKey);
  if (!record) return { allowed: true, retryAfterSeconds: 0 };

  if (record.lockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((record.lockedUntil - now) / 1000),
    };
  }

  if (now - record.firstAttemptAt > WINDOW_MS) {
    attemptsByIp.delete(clientKey);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordPinFailure(clientKey: string): { locked: boolean; remainingAttempts: number; retryAfterSeconds: number } {
  const now = Date.now();
  pruneRateLimitEntries(now);
  let record = attemptsByIp.get(clientKey);
  if (!record || now - record.firstAttemptAt > WINDOW_MS) {
    record = { failures: 1, firstAttemptAt: now, lockedUntil: 0 };
    attemptsByIp.set(clientKey, record);
    return { locked: false, remainingAttempts: MAX_ATTEMPTS - 1, retryAfterSeconds: 0 };
  }

  record.failures += 1;
  if (record.failures >= MAX_ATTEMPTS) {
    record.lockedUntil = now + LOCKOUT_MS;
    attemptsByIp.set(clientKey, record);
    return {
      locked: true,
      remainingAttempts: 0,
      retryAfterSeconds: Math.ceil(LOCKOUT_MS / 1000),
    };
  }

  attemptsByIp.set(clientKey, record);
  return {
    locked: false,
    remainingAttempts: MAX_ATTEMPTS - record.failures,
    retryAfterSeconds: 0,
  };
}

export function clearPinFailures(clientKey: string): void {
  attemptsByIp.delete(clientKey);
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function sanitizeText(value: unknown, maxLength = 500): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLength);
}

export function isValidIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

const VALID_TZ_CACHE = new Map<string, boolean>();
export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64) return false;
  const cached = VALID_TZ_CACHE.get(value);
  if (cached !== undefined) return cached;
  let valid = false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: value });
    valid = true;
  } catch {
    valid = false;
  }
  if (VALID_TZ_CACHE.size < 200) {
    VALID_TZ_CACHE.set(value, valid);
  }
  return valid;
}
