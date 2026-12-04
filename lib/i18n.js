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
import ptPT from '../locales/pt-PT.json';
import it from '../locales/it.json';
import nl from '../locales/nl.json';
import pl from '../locales/pl.json';
import cs from '../locales/cs.json';
import sk from '../locales/sk.json';
import ro from '../locales/ro.json';
import hu from '../locales/hu.json';
import sv from '../locales/sv.json';
import fi from '../locales/fi.json';
import el from '../locales/el.json';
import ru from '../locales/ru.json';
import uk from '../locales/uk.json';
import uz from '../locales/uz.json';
import vi from '../locales/vi.json';
import id from '../locales/id.json';
import th from '../locales/th.json';
import ja from '../locales/ja.json';
import ko from '../locales/ko.json';
import zhHans from '../locales/zh-Hans.json';
import zhHant from '../locales/zh-Hant.json';
import hi from '../locales/hi.json';
import bn from '../locales/bn.json';
import mr from '../locales/mr.json';
import te from '../locales/te.json';
import ta from '../locales/ta.json';

const resources = {
  tr: { translation: tr },
  en: { translation: en },
  de: { translation: de },
  es: { translation: es },
  fr: { translation: fr },
  pt: { translation: pt },
  'pt-PT': { translation: ptPT },
  it: { translation: it },
  nl: { translation: nl },
  pl: { translation: pl },
  cs: { translation: cs },
  sk: { translation: sk },
  ro: { translation: ro },
  hu: { translation: hu },
  sv: { translation: sv },
  fi: { translation: fi },
  el: { translation: el },
  ru: { translation: ru },
  uk: { translation: uk },
  uz: { translation: uz },
  vi: { translation: vi },
  id: { translation: id },
  th: { translation: th },
  ja: { translation: ja },
  ko: { translation: ko },
  'zh-Hans': { translation: zhHans },
  'zh-Hant': { translation: zhHant },
  hi: { translation: hi },
  bn: { translation: bn },
  mr: { translation: mr },
  te: { translation: te },
  ta: { translation: ta },
};

// The app's own languages, in picker order. `name` is the language's own name
// (shown in the language picker, Settings and the login screen); `badge` is the
// short code in the picker's left column, when the plain code would be too wide.
export const APP_LANGUAGES = [
  { code: 'tr', name: 'Türkçe' },
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch' },
  { code: 'es', name: 'Español' },
  { code: 'fr', name: 'Français' },
  { code: 'pt', name: 'Português (Brasil)', badge: 'BR' },
  { code: 'pt-PT', name: 'Português (Portugal)', badge: 'PT' },
  { code: 'it', name: 'Italiano' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'pl', name: 'Polski' },
  { code: 'cs', name: 'Čeština' },
  { code: 'sk', name: 'Slovenčina' },
  { code: 'ro', name: 'Română' },
  { code: 'hu', name: 'Magyar' },
  { code: 'sv', name: 'Svenska' },
  { code: 'fi', name: 'Suomi' },
  { code: 'el', name: 'Ελληνικά' },
  { code: 'ru', name: 'Русский' },
  { code: 'uk', name: 'Українська' },
  { code: 'uz', name: 'Oʻzbekcha' },
  { code: 'vi', name: 'Tiếng Việt' },
  { code: 'id', name: 'Bahasa Indonesia' },
  { code: 'th', name: 'ไทย' },
  { code: 'ja', name: '日本語' },
  { code: 'ko', name: '한국어' },
  { code: 'zh-Hans', name: '简体中文', badge: '简' },
  { code: 'zh-Hant', name: '繁體中文', badge: '繁' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'bn', name: 'বাংলা' },
  { code: 'mr', name: 'मराठी' },
  { code: 'te', name: 'తెలుగు' },
  { code: 'ta', name: 'தமிழ்' },
];
const SUPPORTED = APP_LANGUAGES.map((l) => l.code);
export const appLanguageName = (code) => APP_LANGUAGES.find((l) => l.code === code)?.name || '';

// Chinese is picked by script: an explicit script code first, otherwise by
// region (Taiwan, Hong Kong and Macau use Traditional characters).
const TRADITIONAL_REGIONS = ['TW', 'HK', 'MO'];
// Portuguese: European spelling outside Brazil (Portugal and the African
// Portuguese-speaking countries, Timor-Leste, Macau); Brazilian everywhere else.
const EUROPEAN_PT_REGIONS = ['PT', 'AO', 'MZ', 'CV', 'GW', 'ST', 'TL', 'MO'];
const matchLocale = (locale) => {
  const lang = (locale?.languageCode || '').toLowerCase();
  if (!lang) return null;
  if (lang === 'zh') {
    const script = locale.languageScriptCode
      || (locale.languageTag || '').match(/-(Hans|Hant)\b/i)?.[1];
    if (script) return script.toLowerCase() === 'hant' ? 'zh-Hant' : 'zh-Hans';
    return TRADITIONAL_REGIONS.includes((locale.regionCode || '').toUpperCase()) ? 'zh-Hant' : 'zh-Hans';
  }
  if (lang === 'pt') {
    const region = (locale.regionCode || (locale.languageTag || '').split(/[-_]/)[1] || '').toUpperCase();
    return EUROPEAN_PT_REGIONS.includes(region) ? 'pt-PT' : 'pt';
  }
  // Older Android versions report Indonesian as "in".
  const code = lang === 'in' ? 'id' : lang;
  return SUPPORTED.includes(code) ? code : null;
};

const languageDetector = {
  type: 'languageDetector',
  async: true,
  detect: async (cb) => {
    try {
      const savedLang = await AsyncStorage.getItem('user-language');
      if (savedLang && SUPPORTED.includes(savedLang)) {
        cb(savedLang);
        return;
      }
      // First of the user's preferred device languages that the app supports.
      const locales = Localization.getLocales() || [];
      const detected = locales.map(matchLocale).find(Boolean);
      cb(detected || 'en');
    } catch {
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
    supportedLngs: SUPPORTED,
    fallbackLng: 'en',
    showSupportNotice: false,
    interpolation: { escapeValue: false },
  });

export default i18n;
