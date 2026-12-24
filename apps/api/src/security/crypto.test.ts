import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  derivePkceChallenge,
  encryptSecret,
  generatePkceVerifier,
  hashPassword,
  parseEncryptionKey,
  sha256Hex,
  verifyPassword,
} from './crypto.js';
import { sanitizeExternalUrl } from './url.js';

const TEST_HEX_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('Crypto & Security helpers', () => {
  it('encrypts and decrypts secrets using AES-256-GCM with random IVs', () => {
    const plain = 'super-secret-centreon-token-26.10';
    const a = encryptSecret(plain, TEST_HEX_KEY);
    const b = encryptSecret(plain, TEST_HEX_KEY);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(plain);
    expect(decryptSecret(a, TEST_HEX_KEY)).toBe(plain);
    expect(decryptSecret(b, TEST_HEX_KEY)).toBe(plain);
  });

  it('rejects tampered ciphertexts or wrong key', () => {
    const blob = encryptSecret('secret-value', TEST_HEX_KEY);
    const wrongKey = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
    expect(() => decryptSecret(blob, wrongKey)).toThrow();
    const tampered = { ...blob, tag: Buffer.from('0123456789abcdef').toString('base64') };
    expect(() => decryptSecret(tampered, TEST_HEX_KEY)).toThrow();
  });

  it('parses base64 and passphrase encryption keys safely', () => {
    const b64Key = Buffer.alloc(32, 7).toString('base64');
    expect(parseEncryptionKey(b64Key).length).toBe(32);
    expect(parseEncryptionKey('a-long-passphrase-with-at-least-32-chars').length).toBe(32);
    expect(() => parseEncryptionKey('short')).toThrow();
  });

  it('hashes and verifies passwords using scrypt timing-safe comparison', async () => {
    const hash = await hashPassword('MyStrongPassword!2026');
    expect(await verifyPassword('MyStrongPassword!2026', hash)).toBe(true);
    expect(await verifyPassword('wrong-password', hash)).toBe(false);
    expect(await verifyPassword('anything', 'invalid-hash')).toBe(false);
  });

  it('generates PKCE S256 verifier/challenge pairs and hashes tokens', () => {
    const verifier = generatePkceVerifier();
    const challenge = derivePkceChallenge(verifier);
    expect(verifier.length).toBeGreaterThanOrEqual(40);
    expect(challenge.length).toBe(43);
    expect(sha256Hex('abc')).toHaveLength(64);
  });

  it('sanitizes external deep-link URLs to prevent script/data URI injection', () => {
    expect(sanitizeExternalUrl('https://servicenow.example.com/nav_to.do?uri=x')).toBe(
      'https://servicenow.example.com/nav_to.do?uri=x',
    );
    expect(sanitizeExternalUrl('http://localhost:8080/test')).toBe('http://localhost:8080/test');
    expect(sanitizeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(sanitizeExternalUrl('')).toBeNull();
  });
});
