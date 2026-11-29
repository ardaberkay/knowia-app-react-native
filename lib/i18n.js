import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import * as Localization from 'expo-localization';
import AsyncStorage from '@react-native-async-storage/async-storage';

import tr from '../locales/tr.json';
import en from '../locales/en.json';
import de from '../locales/de.json';
import es from '../locales/es.json';
import fr from '../locales/fr.json';
import pt from '../locales/pt.json';

const resources = {
  tr: { translation: tr },
  en: { translation: en },
  de: { translation: de },
  es: { translation: es },
  fr: { translation: fr },
  pt: { translation: pt },
};

// The app's own languages, in picker order, with the name each one shows
// under (language picker, Settings, login screen).
export const APP_LANGUAGES = [
  { code: 'tr', name: 'Türkçe' },
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'de', name: 'German' },
];
export const appLanguageName = (code) => APP_LANGUAGES.find((l) => l.code === code)?.name || '';

const languageDetector = {
  type: 'languageDetector',
  async: true,
  detect: async (cb) => {
    try {
      const savedLang = await AsyncStorage.getItem('user-language');
      if (savedLang) {
        cb(savedLang);
      } else {
        const locales = Localization.getLocales();
        const locale = locales && locales.length > 0 ? locales[0].languageCode : 'en';
        const detectedLanguage = APP_LANGUAGES.find(({ code }) => locale.startsWith(code))?.code || 'en';
        cb(detectedLanguage);
      }
    } catch (e) {
      cb('en');
    }
  },
  init: () => {},
  cacheUserLanguage: async (lng) => {
    await AsyncStorage.setItem('user-language', lng);
  },
};

i18n
  .use(languageDetector)
  .use(initReactI18next)
  .init({
    resources,
    fallbackLng: 'en',
    showSupportNotice: false,
    compatibilityJSON: 'v3',
    interpolation: { escapeValue: false },
  });

export default i18n; 