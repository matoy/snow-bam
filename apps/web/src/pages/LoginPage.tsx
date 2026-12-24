import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck, Moon, Sun, Globe } from 'lucide-react';
import type { AuthUser, SupportedLocale } from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { consumeSessionExpiredNotice } from '../lib/session';
import { useTheme } from '../lib/theme-context';
import { changeAppLanguage } from '../i18n';

interface LoginPageProps {
  onSuccess: (user: AuthUser) => void;
}

export function LoginPage({ onSuccess }: LoginPageProps) {
  const { t, i18n } = useTranslation();
  const { theme, toggleTheme, branding } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sessionExpired] = useState(consumeSessionExpiredNotice);
  const [submitting, setSubmitting] = useState(false);

  const providersQuery = useQuery({
    queryKey: ['auth-providers'],
    queryFn: () =>
      apiFetch<{ oidcEnabled: boolean; breakGlassLocalEnabled: boolean }>('/api/v1/auth/providers'),
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('login.error'));
    } finally {
      setSubmitting(false);
    }
  };

  const currentLang = (
    ['en', 'fr', 'es', 'de'].includes(i18n.language) ? i18n.language : 'en'
  ) as SupportedLocale;

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 bg-[var(--bg-app)]">
      <div className="fixed top-4 right-4 flex items-center gap-2">
        <div className="inline-flex items-center gap-1 border border-[var(--border-color)] rounded-lg px-2 py-1 bg-[var(--bg-surface)]">
          <Globe size={14} className="text-[var(--text-secondary)]" />
          <select
            aria-label={t('nav.language')}
            value={currentLang}
            onChange={(e) => changeAppLanguage(e.target.value as SupportedLocale)}
            className="bg-transparent text-xs font-semibold outline-none cursor-pointer"
          >
            <option value="en">EN</option>
            <option value="fr">FR</option>
            <option value="es">ES</option>
            <option value="de">DE</option>
          </select>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          className="p-2 rounded-lg border border-[var(--border-color)] bg-[var(--bg-surface)]"
          aria-label={t('nav.darkMode')}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>

      <div className="surface-card w-full max-w-md p-8 shadow-lg space-y-6">
        <div className="text-center space-y-2">
          {branding.logoDataUrl ? (
            <img
              src={branding.logoDataUrl}
              alt={branding.appTitle}
              className="w-12 h-12 mx-auto rounded-xl object-contain bg-[var(--bg-surface)] border border-[var(--border-color)] p-1"
            />
          ) : (
            <div
              className="inline-flex items-center justify-center w-12 h-12 rounded-xl text-white font-extrabold text-lg"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              {(branding.appTitle || 'SB').slice(0, 2).toUpperCase()}
            </div>
          )}
          <h1 className="text-2xl font-bold">{branding.appTitle || t('login.title')}</h1>
          <p className="text-sm text-[var(--text-secondary)]">{t('login.subtitle')}</p>
        </div>

        {sessionExpired && (
          <div
            role="status"
            className="text-xs bg-[var(--status-warning-bg)] border border-[var(--status-warning)]/30 rounded-lg px-3 py-2"
          >
            {t('login.sessionExpired')}
          </div>
        )}

        {providersQuery.data?.oidcEnabled && (
          <a
            href="/api/v1/auth/oidc/login"
            className="btn-primary w-full flex items-center justify-center gap-2 py-2.5 text-sm"
          >
            <ShieldCheck size={18} />
            {t('login.ssoButton')}
          </a>
        )}

        {(providersQuery.data?.breakGlassLocalEnabled ?? true) && (
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {providersQuery.data?.oidcEnabled && (
              <div className="relative text-center my-2">
                <hr className="border-[var(--border-color)]" />
                <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-secondary)]">
                  {t('login.localTitle')}
                </span>
              </div>
            )}

            <div>
              <label htmlFor="login-email" className="block text-xs font-medium mb-1">
                {t('login.email')}
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input-field w-full"
                placeholder="admin@example.com"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-medium mb-1">
                {t('login.password')}
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-field w-full"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="text-xs text-[var(--status-critical)] bg-[var(--status-critical-bg)] border border-[var(--status-critical)]/30 rounded-lg px-3 py-2"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="btn-primary w-full py-2.5 text-sm cursor-pointer"
            >
              {submitting ? t('common.loading') : t('login.submit')}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
