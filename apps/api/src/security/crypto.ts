import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify<string, string, number, Buffer>(crypto.scrypt);

const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

/**
 * Parses a 32-byte master key from either a 64-character hex string or a base64 string.
 * Falls back to SHA-256 derivation only if the input is not exact hex/base64 of length 32 bytes
 * (so production keys generated with `openssl rand -hex 32` or `openssl rand -base64 32` are used directly).
 */
export function parseEncryptionKey(rawKey: string): Buffer {
  const trimmed = rawKey.trim();
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }
  const b64 = Buffer.from(trimmed, 'base64');
  if (b64.length === 32) {
    return b64;
  }
  if (trimmed.length < 32) {
    throw new Error('APP_ENCRYPTION_KEY must represent at least 32 bytes of entropy');
  }
  return crypto.createHash('sha256').update(trimmed, 'utf8').digest();
}

export interface EncryptedBlob {
  ciphertext: string;
  iv: string;
  tag: string;
  kid?: string;
}

export interface EncryptionKeyring {
  primaryKid: string;
  keys: Map<string, Buffer>;
}

/**
 * Builds a keyring from the primary encryption key and optional comma-separated previous keys.
 * Each previous key entry may be `kid:rawKey` or bare `rawKey` (assigned `legacy-0`, `legacy-1`, ...).
 */
export function parseKeyring(
  primaryRaw: string,
  previousRaw?: string,
  primaryKeyId = 'v1',
): EncryptionKeyring {
  const primaryKid = primaryKeyId.trim() || 'v1';
  const keys = new Map<string, Buffer>([[primaryKid, parseEncryptionKey(primaryRaw)]]);
  if (previousRaw?.trim()) {
    const entries = previousRaw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    entries.forEach((entry, idx) => {
      const colonIdx = entry.indexOf(':');
      const hasKid =
        colonIdx > 0 && colonIdx <= 32 && /^[A-Za-z0-9_.-]+$/.test(entry.slice(0, colonIdx));
      const kid = hasKid ? entry.slice(0, colonIdx) : `legacy-${idx}`;
      const rawKey = hasKid ? entry.slice(colonIdx + 1) : entry;
      if (!keys.has(kid)) {
        keys.set(kid, parseEncryptionKey(rawKey));
      }
    });
  }
  return { primaryKid, keys };
}

function encryptWithParsedKey(plaintext: string, key: Buffer): EncryptedBlob {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
  };
}

function decryptWithParsedKey(blob: EncryptedBlob, key: Buffer): string {
  const iv = Buffer.from(blob.iv, 'base64');
  const tag = Buffer.from(blob.tag, 'base64');
  const ciphertext = Buffer.from(blob.ciphertext, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}

export function encryptSecret(plaintext: string, masterKeyRaw: string): EncryptedBlob {
  return encryptWithParsedKey(plaintext, parseEncryptionKey(masterKeyRaw));
}

export function decryptSecret(blob: EncryptedBlob, masterKeyRaw: string): string {
  return decryptWithParsedKey(blob, parseEncryptionKey(masterKeyRaw));
}

export function encryptSecretWithKeyring(
  plaintext: string,
  keyring: EncryptionKeyring,
): EncryptedBlob & { kid: string } {
  const primaryKey = keyring.keys.get(keyring.primaryKid);
  if (!primaryKey) {
    throw new Error(`Primary encryption key "${keyring.primaryKid}" is missing from keyring`);
  }
  return {
    ...encryptWithParsedKey(plaintext, primaryKey),
    kid: keyring.primaryKid,
  };
}

export function decryptSecretWithKeyring(
  blob: EncryptedBlob,
  keyring: EncryptionKeyring,
): { plaintext: string; usedKid: string; needsReencrypt: boolean } {
  const ordered: Array<[string, Buffer]> = [];
  const tried = new Set<string>();
  const addCandidate = (kid: string | undefined) => {
    if (!kid || tried.has(kid)) return;
    const key = keyring.keys.get(kid);
    if (!key) return;
    tried.add(kid);
    ordered.push([kid, key]);
  };

  addCandidate(blob.kid);
  addCandidate(keyring.primaryKid);
  for (const kid of keyring.keys.keys()) {
    addCandidate(kid);
  }

  let lastErr: unknown;
  for (const [kid, key] of ordered) {
    try {
      const plaintext = decryptWithParsedKey(blob, key);
      return {
        plaintext,
        usedKid: kid,
        needsReencrypt: kid !== keyring.primaryKid || !blob.kid,
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error
    ? lastErr
    : new Error('Unable to decrypt secret with any key in the configured keyring');
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const salt = parts[1];
  const expectedHex = parts[2];
  if (!salt || !expectedHex) return false;
  const derived = await scryptAsync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

let dummyPasswordHash: Promise<string> | null = null;

/**
 * Spends the same scrypt cost as a real verification and always fails, so a login attempt for
 * an unknown or non-local account cannot be distinguished from a wrong password by its timing.
 */
export async function verifyPasswordForMissingAccount(password: string): Promise<false> {
  dummyPasswordHash ??= hashPassword(generateOpaqueToken(16));
  await verifyPassword(password, await dummyPasswordHash);
  return false;
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generatePkceVerifier(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function derivePkceChallenge(verifier: string): string {
  return crypto.createHash('sha256').update(verifier, 'ascii').digest('base64url');
}
