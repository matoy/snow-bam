import { beforeEach, describe, expect, it, vi } from 'vitest';

const KEY_V1 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const KEY_V2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

interface StoredRow {
  key: string;
  valueJson: unknown;
  secretCiphertext: string | null;
  secretIv: string | null;
  secretTag: string | null;
  secretKeyId: string | null;
  updatedBy: string | null;
  updatedAt: Date;
}

const store = new Map<string, StoredRow>();
const env: {
  APP_ENCRYPTION_KEY: string;
  APP_ENCRYPTION_KEY_ID: string;
  APP_ENCRYPTION_PREVIOUS_KEYS?: string;
} = {
  APP_ENCRYPTION_KEY: KEY_V1,
  APP_ENCRYPTION_KEY_ID: 'v1',
};

let lastQueriedKey: string | null = null;

function extractKeyFromWhere(cond: unknown): string | null {
  const seen = new WeakSet<object>();
  const walk = (node: unknown): string | null => {
    if (typeof node === 'string') {
      return node.startsWith('secret.') && !node.includes('%') ? node : null;
    }
    if (!node || typeof node !== 'object') return null;
    if (seen.has(node)) return null;
    seen.add(node);
    const values = Array.isArray(node) ? node : Object.values(node as Record<string, unknown>);
    for (const val of values) {
      const hit = walk(val);
      if (hit) return hit;
    }
    return null;
  };
  return walk(cond);
}

vi.mock('../config.js', () => ({ getEnv: () => env }));
vi.mock('../security/oidc.js', () => ({
  getOidcRedirectUri: () => 'http://localhost:8080/api/v1/auth/oidc/callback',
}));
vi.mock('../db/client.js', () => ({
  getDb: () => ({
    select: () => ({
      from: () => ({
        where: (cond: unknown) => {
          lastQueriedKey = extractKeyFromWhere(cond);
          const allRows = () => {
            if (lastQueriedKey) {
              const row = store.get(lastQueriedKey);
              return row ? [row] : [];
            }
            return Array.from(store.values()).filter(
              (r) => r.key.startsWith('secret.') && r.secretCiphertext !== null,
            );
          };
          return {
            limit: async () => allRows().slice(0, 1),
            then: (resolve: (v: StoredRow[]) => void, reject?: (e: unknown) => void) =>
              Promise.resolve(allRows()).then(resolve, reject),
          };
        },
      }),
    }),
    insert: () => ({
      values: (vals: StoredRow) => ({
        onConflictDoUpdate: async ({ set }: { set: Partial<StoredRow> }) => {
          const existing = store.get(vals.key);
          store.set(vals.key, existing ? { ...existing, ...set } : vals);
        },
      }),
    }),
    update: () => ({
      set: (patch: Partial<StoredRow>) => ({
        where: async (cond: unknown) => {
          const key = extractKeyFromWhere(cond);
          if (key) {
            const existing = store.get(key);
            if (existing) store.set(key, { ...existing, ...patch });
          }
        },
      }),
    }),
  }),
}));

const { getMaskedSecret, getSecret, reencryptAllSecrets, setSecret, SETTING_KEYS } =
  await import('./settings.service.js');

describe('settings.service secret rotation', () => {
  beforeEach(() => {
    store.clear();
    lastQueriedKey = null;
    env.APP_ENCRYPTION_KEY = KEY_V1;
    env.APP_ENCRYPTION_KEY_ID = 'v1';
    delete env.APP_ENCRYPTION_PREVIOUS_KEYS;
  });

  it('encrypts with active kid, decrypts after rotation, and re-encrypts idempotently', async () => {
    await setSecret(SETTING_KEYS.secretCentreonApiToken, 'super-secret-token-value');
    const savedV1 = store.get(SETTING_KEYS.secretCentreonApiToken);
    expect(savedV1?.secretKeyId).toBe('v1');
    expect(await getSecret(SETTING_KEYS.secretCentreonApiToken)).toBe('super-secret-token-value');
    expect((await getMaskedSecret(SETTING_KEYS.secretCentreonApiToken)).hasValue).toBe(true);

    // Rotate active key to v2 while keeping v1 in previous keys
    env.APP_ENCRYPTION_KEY = KEY_V2;
    env.APP_ENCRYPTION_KEY_ID = 'v2';
    env.APP_ENCRYPTION_PREVIOUS_KEYS = `v1:${KEY_V1}`;

    expect(await getSecret(SETTING_KEYS.secretCentreonApiToken)).toBe('super-secret-token-value');

    const firstPass = await reencryptAllSecrets();
    expect(firstPass).toEqual({ total: 1, reencrypted: 1, alreadyCurrent: 0 });
    expect(store.get(SETTING_KEYS.secretCentreonApiToken)?.secretKeyId).toBe('v2');

    // Second pass is a no-op
    const secondPass = await reencryptAllSecrets();
    expect(secondPass).toEqual({ total: 1, reencrypted: 0, alreadyCurrent: 1 });

    // Remove old key completely — secret must still decrypt with v2 alone
    delete env.APP_ENCRYPTION_PREVIOUS_KEYS;
    expect(await getSecret(SETTING_KEYS.secretCentreonApiToken)).toBe('super-secret-token-value');
  });
});
