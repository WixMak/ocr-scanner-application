import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import enCommon from '../locales/en/common.json';
import enExtraction from '../locales/en/extraction.json';
import enTemplates from '../locales/en/templates.json';

const APP_LANGUAGE = 'en';
export const NAMESPACES = ['common', 'templates', 'extraction'] as const;

export const resources = {
  en: { common: enCommon, templates: enTemplates, extraction: enExtraction },
} as const;

export const initI18n = () =>
  i18next.use(initReactI18next).init({
    resources,
    lng: APP_LANGUAGE,
    fallbackLng: APP_LANGUAGE,
    ns: NAMESPACES,
    defaultNS: 'common',
    interpolation: { escapeValue: false },
    returnNull: false,
  });
