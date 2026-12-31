import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { canAccessAdminSettings, canAccessGovernancePage, type AuthUser } from '@snow-bam/shared';
import { apiFetch } from './lib/api';
import { Layout } from './components/Layout';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginPage } from './pages/LoginPage';

const CatalogPage = lazy(() =>
  import('./pages/CatalogPage').then((m) => ({ default: m.CatalogPage })),
);
const DomainsPage = lazy(() =>
  import('./pages/DomainsPage').then((m) => ({ default: m.DomainsPage })),
);
const ApplicationDetailPage = lazy(() =>
  import('./pages/ApplicationDetailPage').then((m) => ({ default: m.ApplicationDetailPage })),
);
const EnvironmentCanvasPage = lazy(() =>
  import('./pages/EnvironmentCanvasPage').then((m) => ({ default: m.EnvironmentCanvasPage })),
);
const DowntimePage = lazy(() =>
  import('./pages/DowntimePage').then((m) => ({ default: m.DowntimePage })),
);
const GovernancePage = lazy(() =>
  import('./pages/GovernancePage').then((m) => ({ default: m.GovernancePage })),
);
const AdminSettingsPage = lazy(() =>
  import('./pages/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage })),
);
const HelpCenterPage = lazy(() =>
  import('./pages/HelpCenterPage').then((m) => ({ default: m.HelpCenterPage })),
);

function RouteLoadingFallback() {
  const { t } = useTranslation();
  return (
    <div className="min-h-[40vh] flex items-center justify-center text-sm text-[var(--text-secondary)]">
      {t('common.loading')}
    </div>
  );
}

export function App() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ user: AuthUser | null }>('/api/v1/auth/me'),
    retry: false,
  });

  if (meQuery.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-app)] text-sm text-[var(--text-secondary)]">
        {t('common.loading')}
      </div>
    );
  }

  const user = meQuery.data?.user ?? null;

  const handleLogout = async () => {
    await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    queryClient.setQueryData(['auth-me'], { user: null });
    queryClient.clear();
  };

  return (
    <BrowserRouter>
      {!user ? (
        <Routes>
          <Route
            path="*"
            element={
              <LoginPage
                onSuccess={(loggedInUser) => {
                  queryClient.setQueryData(['auth-me'], { user: loggedInUser });
                }}
              />
            }
          />
        </Routes>
      ) : (
        <Layout user={user} onLogout={handleLogout}>
          <ErrorBoundary>
            <Suspense fallback={<RouteLoadingFallback />}>
              <Routes>
                <Route path="/domains" element={<DomainsPage user={user} />} />
                <Route path="/" element={<CatalogPage user={user} />} />
                <Route path="/applications/:id" element={<ApplicationDetailPage />} />
                <Route path="/environments/:envId" element={<EnvironmentCanvasPage />} />
                <Route path="/downtime" element={<DowntimePage />} />
                <Route path="/help" element={<HelpCenterPage />} />
                <Route
                  path="/governance"
                  element={
                    canAccessGovernancePage(user) ? (
                      <GovernancePage user={user} />
                    ) : (
                      <Navigate to="/" replace />
                    )
                  }
                />
                <Route
                  path="/admin"
                  element={
                    canAccessAdminSettings(user) ? (
                      <AdminSettingsPage />
                    ) : (
                      <Navigate to="/" replace />
                    )
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </Layout>
      )}
    </BrowserRouter>
  );
}
