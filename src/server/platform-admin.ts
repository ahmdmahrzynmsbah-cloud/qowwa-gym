import crypto from 'node:crypto';
import type { Request } from 'express';

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const RATE_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_FAILED_ATTEMPTS = 8;

const signingKey =
  (process.env['PLATFORM_SESSION_SECRET'] ?? '').trim() ||
  crypto.randomBytes(32).toString('hex');

const failedAttemptsByIp = new Map<string, { count: number; resetAt: number }>();

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (keyBuf.length !== 64) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface PlatformAdminSession {
  username: string;
  version: number;
  exp: number;
}

export function signPlatformToken(username: string, version: number): string {
  const payload: PlatformAdminSession = {
    username,
    version,
    exp: Date.now() + SESSION_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', signingKey)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyPlatformToken(token: string): PlatformAdminSession | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', signingKey)
    .update(encoded)
    .digest('base64url');

  if (!constantTimeStringEqual(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as Partial<PlatformAdminSession>;
    if (
      typeof parsed.username !== 'string' ||
      typeof parsed.version !== 'number' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return { username: parsed.username, version: parsed.version, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function extractPlatformToken(req: Request): string | null {
  const authHeader = req.headers['authorization'];
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice(7).trim();
    return t || null;
  }
  return null;
}

export function checkLoginRateLimit(ip: string): boolean {
  const entry = failedAttemptsByIp.get(ip);
  if (!entry) return true;
  if (Date.now() > entry.resetAt) {
    failedAttemptsByIp.delete(ip);
    return true;
  }
  return entry.count < MAX_FAILED_ATTEMPTS;
}

export function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const entry = failedAttemptsByIp.get(ip);
  if (!entry || now > entry.resetAt) {
    failedAttemptsByIp.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function clearFailedLogins(ip: string): void {
  failedAttemptsByIp.delete(ip);
}
