import crypto from 'crypto';

export interface OfficerCredentialRecord {
  email: string;
  password_hash: string;
  created_at: string;
}

export interface OfficerSessionRecord {
  token_hash: string;
  email: string;
  role: 'officer';
  expires_at: string;
  created_at: string;
}

interface SessionRecord {
  email: string;
  role: 'officer';
  expiresAtMs: number;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const sessions = new Map<string, SessionRecord>();

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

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
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(keyHex, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

export function loadPersistedOfficerSessions(records: OfficerSessionRecord[]): void {
  sessions.clear();
  const now = Date.now();
  for (const rec of records) {
    const expiresAtMs = Date.parse(rec.expires_at);
    if (!rec.token_hash || !rec.email || !Number.isFinite(expiresAtMs) || expiresAtMs <= now) {
      continue;
    }
    sessions.set(rec.token_hash, {
      email: rec.email,
      role: 'officer',
      expiresAtMs,
    });
  }
}

export function createOfficerSession(email: string): {
  token: string;
  expiresAt: string;
  record: OfficerSessionRecord;
} {
  const now = Date.now();
  for (const [key, sess] of sessions.entries()) {
    if (sess.expiresAtMs <= now) sessions.delete(key);
  }
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const expiresAtMs = now + SESSION_TTL_MS;
  const expiresAt = new Date(expiresAtMs).toISOString();
  const createdAt = new Date(now).toISOString();
  sessions.set(tokenHash, { email, role: 'officer', expiresAtMs });
  return {
    token,
    expiresAt,
    record: {
      token_hash: tokenHash,
      email,
      role: 'officer',
      expires_at: expiresAt,
      created_at: createdAt,
    },
  };
}

export function verifyOfficerSession(authHeader?: string): { email: string; role: 'officer' } | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const record = sessions.get(tokenHash);
  if (!record) return null;
  if (record.expiresAtMs <= Date.now()) {
    sessions.delete(tokenHash);
    return null;
  }
  return { email: record.email, role: record.role };
}

export function revokeOfficerSession(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  sessions.delete(tokenHash);
  return tokenHash;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateTrackingCode(): string {
  const bytes = crypto.randomBytes(8);
  let chars = '';
  for (let i = 0; i < 8; i++) {
    chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `JS-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}

export function normalizeTrackingCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashTrackingCode(code: string): string {
  return sha256Hex(normalizeTrackingCode(code));
}

export function verifyTrackingCode(providedCode: string, storedHash?: string): boolean {
  if (!providedCode || !storedHash) return false;
  const computed = hashTrackingCode(providedCode);
  return timingSafeEqualHex(computed, storedHash);
}
