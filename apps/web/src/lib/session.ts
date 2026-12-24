import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import type { AuthUser } from '@snow-bam/shared';
import { ApiError } from './api';

const SESSION_EXPIRED_KEY = 'snow-bam.session-expired';

export function consumeSessionExpiredNotice(): boolean {
  const expired = sessionStorage.getItem(SESSION_EXPIRED_KEY) === '1';
  sessionStorage.removeItem(SESSION_EXPIRED_KEY);
  return expired;
}

// A 401 while signed in means the session expired (idle or absolute): return to the login page.
function handleUnauthorized(queryClient: QueryClient, error: unknown): void {
  if (!(error instanceof ApiError) || error.status !== 401) return;
  const me = queryClient.getQueryData<{ user: AuthUser | null }>(['auth-me']);
  if (!me?.user) return;
  sessionStorage.setItem(SESSION_EXPIRED_KEY, '1');
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth-me' });
  queryClient.setQueryData(['auth-me'], { user: null });
}

export function createAppQueryClient(): QueryClient {
  const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (error) => handleUnauthorized(queryClient, error) }),
    mutationCache: new MutationCache({
      onError: (error) => handleUnauthorized(queryClient, error),
    }),
    defaultOptions: {
      queries: {
        staleTime: 15_000,
        refetchOnWindowFocus: false,
      },
    },
  });
  return queryClient;
}
