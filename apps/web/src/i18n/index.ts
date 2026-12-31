import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import fr from './locales/fr.json';
import es from './locales/es.json';
import de from './locales/de.json';

function detectInitialLang(): string {
  try {
    const saved = localStorage.getItem('snow_bam_lang');
    if (saved && ['en', 'fr', 'es', 'de'].includes(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return 'en';
}

i18n.on('languageChanged', (lang) => {
  document.documentElement.lang = lang;
});

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    fr: { translation: fr },
    es: { translation: es },
    de: { translation: de },
  },
  lng: detectInitialLang(),
  fallbackLng: 'en',
  interpolation: {
    escapeValue: false,
  },
});

export function changeAppLanguage(lang: 'en' | 'fr' | 'es' | 'de') {
  void i18n.changeLanguage(lang);
  try {
    localStorage.setItem('snow_bam_lang', lang);
  } catch {
    // ignore
  }
}

export default i18n;
