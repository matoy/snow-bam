import { useState, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Palette, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import {
  UI_BRANDING_PRESETS,
  UiBrandingConfigSchema,
  type UiBrandingConfig,
  type UiBrandingPresetOption,
} from '@snow-bam/shared';
import { apiFetch } from '../lib/api';
import { useTheme } from '../lib/theme-context';

interface Props {
  initialConfig: UiBrandingConfig;
  onSaved: (next: UiBrandingConfig) => void;
  onMessage: (ok: boolean, text: string) => void;
}

export function AppearanceSettingsTab({ initialConfig, onSaved, onMessage }: Props) {
  const { t } = useTranslation();
  const { applyBranding, theme } = useTheme();
  const [draft, setDraft] = useState<UiBrandingConfig>(initialConfig);
  const [prevInitial, setPrevInitial] = useState<UiBrandingConfig>(initialConfig);
  const [saving, setSaving] = useState(false);

  if (initialConfig !== prevInitial) {
    setPrevInitial(initialConfig);
    setDraft(initialConfig);
  }

  const applyDraft = (next: UiBrandingConfig) => {
    setDraft(next);
    applyBranding(next);
  };

  const selectPreset = (preset: UiBrandingPresetOption) => {
    applyDraft({
      ...draft,
      preset: preset.id,
      primaryColor: preset.primaryColor,
      primaryHoverColor: preset.primaryHoverColor,
      darkPrimaryColor: preset.darkPrimaryColor,
      darkPrimaryHoverColor: preset.darkPrimaryHoverColor,
      accentSecondaryColor: preset.accentSecondaryColor,
    });
  };

  const handleLogoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 250 * 1024) {
      onMessage(false, t('admin.logoTooLarge'));
      return;
    }
    const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!allowed.includes(file.type)) {
      onMessage(false, t('admin.logoInvalidType'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        applyDraft({ ...draft, logoDataUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await apiFetch<UiBrandingConfig>('/api/v1/admin/settings/branding', {
        method: 'PUT',
        body: JSON.stringify(draft),
      });
      applyBranding(updated);
      onSaved(updated);
      onMessage(true, t('admin.appearanceSaved'));
    } catch (err) {
      onMessage(false, err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    const defaults = UiBrandingConfigSchema.parse({});
    applyDraft(defaults);
  };

  return (
    <div className="surface-card p-6 space-y-6">
      <div>
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Palette size={16} />
          {t('admin.appearanceTitle')}
        </h2>
        <p className="text-xs text-[var(--text-secondary)] mt-1">{t('admin.appearanceSubtitle')}</p>
      </div>

      {/* Preset Themes */}
      <div className="space-y-2">
        <div className="text-xs font-semibold">{t('admin.presetThemes')}</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {UI_BRANDING_PRESETS.map((preset) => {
            const active = draft.preset === preset.id;
            const swatch = theme === 'dark' ? preset.darkPrimaryColor : preset.primaryColor;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => selectPreset(preset)}
                className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-color)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold">{preset.label}</span>
                  <span className="inline-flex items-center gap-1">
                    <span
                      className="w-4 h-4 rounded-full border border-black/10"
                      style={{ backgroundColor: swatch }}
                    />
                    {preset.accentSecondaryColor && (
                      <span
                        className="w-3 h-3 rounded-full border border-black/10"
                        style={{ backgroundColor: preset.accentSecondaryColor }}
                      />
                    )}
                  </span>
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-1">
                  {preset.description}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* App Title & Custom Colors */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-[var(--border-color)]">
        <div className="md:col-span-2">
          <label
            className="block text-xs font-medium mb-1"
            htmlFor="appearance-settings-tab-appTitleLabel"
          >
            {t('admin.appTitleLabel')}
          </label>
          <input
            id="appearance-settings-tab-appTitleLabel"
            type="text"
            maxLength={48}
            value={draft.appTitle}
            onChange={(e) => applyDraft({ ...draft, appTitle: e.target.value })}
            className="input-field w-full max-w-sm text-sm"
          />
        </div>

        <label className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--border-color)] text-xs">
          <span>{t('admin.primaryColorLight')}</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={draft.primaryColor}
              onChange={(e) =>
                applyDraft({ ...draft, preset: 'custom', primaryColor: e.target.value })
              }
              className="w-8 h-7 rounded cursor-pointer border-0 bg-transparent"
            />
            <code className="font-mono text-[11px]">{draft.primaryColor}</code>
          </div>
        </label>

        <label className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--border-color)] text-xs">
          <span>{t('admin.primaryHoverLight')}</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={draft.primaryHoverColor}
              onChange={(e) =>
                applyDraft({ ...draft, preset: 'custom', primaryHoverColor: e.target.value })
              }
              className="w-8 h-7 rounded cursor-pointer border-0 bg-transparent"
            />
            <code className="font-mono text-[11px]">{draft.primaryHoverColor}</code>
          </div>
        </label>

        <label className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--border-color)] text-xs">
          <span>{t('admin.primaryColorDark')}</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={draft.darkPrimaryColor}
              onChange={(e) =>
                applyDraft({ ...draft, preset: 'custom', darkPrimaryColor: e.target.value })
              }
              className="w-8 h-7 rounded cursor-pointer border-0 bg-transparent"
            />
            <code className="font-mono text-[11px]">{draft.darkPrimaryColor}</code>
          </div>
        </label>

        <label className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[var(--border-color)] text-xs">
          <span>{t('admin.primaryHoverDark')}</span>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={draft.darkPrimaryHoverColor}
              onChange={(e) =>
                applyDraft({ ...draft, preset: 'custom', darkPrimaryHoverColor: e.target.value })
              }
              className="w-8 h-7 rounded cursor-pointer border-0 bg-transparent"
            />
            <code className="font-mono text-[11px]">{draft.darkPrimaryHoverColor}</code>
          </div>
        </label>
      </div>

      {/* Custom Logo */}
      <div className="pt-4 border-t border-[var(--border-color)] space-y-3">
        <div className="text-xs font-semibold">{t('admin.customLogo')}</div>
        <div className="flex flex-wrap items-center gap-4">
          <div className="w-12 h-12 rounded-xl border border-[var(--border-color)] bg-[var(--bg-subtle)] flex items-center justify-center overflow-hidden">
            {draft.logoDataUrl ? (
              <img src={draft.logoDataUrl} alt="" className="w-full h-full object-contain p-1" />
            ) : (
              <span
                className="w-full h-full flex items-center justify-center text-white font-extrabold text-sm"
                style={{ backgroundColor: 'var(--accent)' }}
              >
                {(draft.appTitle || 'SB').slice(0, 2).toUpperCase()}
              </span>
            )}
          </div>
          <label className="btn-secondary text-xs inline-flex items-center gap-1.5 cursor-pointer">
            <Upload size={13} />
            {t('admin.uploadLogo')}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={handleLogoUpload}
              className="hidden"
            />
          </label>
          {draft.logoDataUrl && (
            <button
              type="button"
              onClick={() => applyDraft({ ...draft, logoDataUrl: '' })}
              className="btn-secondary text-xs text-red-600 inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 size={13} />
              {t('admin.removeLogo')}
            </button>
          )}
        </div>
        <p className="text-[11px] text-[var(--text-secondary)]">{t('admin.logoHint')}</p>
      </div>

      <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border-color)]">
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="btn-primary text-sm inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Save size={14} />
          {t('common.save')}
        </button>
        <button
          type="button"
          onClick={handleReset}
          className="btn-secondary text-sm inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw size={14} />
          {t('admin.resetDefaults')}
        </button>
      </div>
    </div>
  );
}
