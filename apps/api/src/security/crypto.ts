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
}

export function encryptSecret(plaintext: string, masterKeyRaw: string): EncryptedBlob {
  const key = parseEncryptionKey(masterKeyRaw);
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

export function decryptSecret(blob: EncryptedBlob, masterKeyRaw: string): string {
  const key = parseEncryptionKey(masterKeyRaw);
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
