import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { canAccessAdminSettings, canAccessGovernancePage, type AuthUser } from '@snow-bam/shared';
import { apiFetch } from './lib/api';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { CatalogPage } from './pages/CatalogPage';
import { DomainsPage } from './pages/DomainsPage';
import { ApplicationDetailPage } from './pages/ApplicationDetailPage';
import { EnvironmentCanvasPage } from './pages/EnvironmentCanvasPage';
import { DowntimePage } from './pages/DowntimePage';
import { GovernancePage } from './pages/GovernancePage';
import { AdminSettingsPage } from './pages/AdminSettingsPage';
import { HelpCenterPage } from './pages/HelpCenterPage';

export function App() {
  const queryClient = useQueryClient();

  const meQuery = useQuery({
    queryKey: ['auth-me'],
    queryFn: () => apiFetch<{ user: AuthUser | null }>('/api/v1/auth/me'),
    retry: false,
  });

  if (meQuery.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--bg-app)] text-sm text-[var(--text-secondary)]">
        Loading Snow-BAM...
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
                canAccessAdminSettings(user) ? <AdminSettingsPage /> : <Navigate to="/" replace />
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Layout>
      )}
    </BrowserRouter>
  );
}
