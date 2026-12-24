import { afterEach, describe, expect, it } from 'vitest';
import type { AuthUser } from '@snow-bam/shared';
import { ApiError } from './api';
import { consumeSessionExpiredNotice, createAppQueryClient } from './session';

const signedIn = { user: { id: 'u1' } as AuthUser };

describe('session expiry handling', () => {
  afterEach(() => sessionStorage.clear());

  it('signs out and flags the login page when a query gets a 401 while signed in', async () => {
    const client = createAppQueryClient();
    client.setQueryData(['auth-me'], signedIn);
    client.setQueryData(['applications'], []);

    await client
      .fetchQuery({
        queryKey: ['notifications'],
        queryFn: () => Promise.reject(new ApiError(401, 'Unauthorized')),
        retry: false,
      })
      .catch(() => undefined);

    expect(client.getQueryData(['auth-me'])).toEqual({ user: null });
    expect(client.getQueryData(['applications'])).toBeUndefined();
    expect(consumeSessionExpiredNotice()).toBe(true);
    expect(consumeSessionExpiredNotice()).toBe(false);
  });

  it('ignores 401 when signed out (failed login) and other errors', async () => {
    const client = createAppQueryClient();
    client.setQueryData(['auth-me'], { user: null });
    await client
      .getMutationCache()
      .build(client, { mutationFn: () => Promise.reject(new ApiError(401, 'Invalid')) })
      .execute(undefined)
      .catch(() => undefined);
    expect(consumeSessionExpiredNotice()).toBe(false);

    client.setQueryData(['auth-me'], signedIn);
    await client
      .fetchQuery({
        queryKey: ['x'],
        queryFn: () => Promise.reject(new ApiError(500, 'boom')),
        retry: false,
      })
      .catch(() => undefined);
    expect(client.getQueryData(['auth-me'])).toEqual(signedIn);
  });
});
