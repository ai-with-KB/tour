// The languages people can choose. Shared by the browser and the server.
// `code` identifies the language, `speech` is the default voice/recognition locale,
// `name` is what its speakers call it, `english` is used in the translation prompt.

/** @typedef {{ code: string, speech: string, name: string, english: string, rtl?: boolean }} Language */

/** @type {Language[]} */
export const LANGUAGES = [
  { code: 'ar', speech: 'ar-SA', name: 'العربية', english: 'Arabic', rtl: true },
  { code: 'bn', speech: 'bn-BD', name: 'বাংলা', english: 'Bengali' },
  { code: 'bg', speech: 'bg-BG', name: 'Български', english: 'Bulgarian' },
  { code: 'yue', speech: 'zh-HK', name: '廣東話', english: 'Cantonese (written in Traditional Chinese characters)' },
  { code: 'ca', speech: 'ca-ES', name: 'Català', english: 'Catalan' },
  { code: 'cs', speech: 'cs-CZ', name: 'Čeština', english: 'Czech' },
  { code: 'da', speech: 'da-DK', name: 'Dansk', english: 'Danish' },
  { code: 'de', speech: 'de-DE', name: 'Deutsch', english: 'German' },
  { code: 'en', speech: 'en-US', name: 'English', english: 'English' },
  { code: 'es', speech: 'es-ES', name: 'Español', english: 'Spanish' },
  { code: 'et', speech: 'et-EE', name: 'Eesti', english: 'Estonian' },
  { code: 'el', speech: 'el-GR', name: 'Ελληνικά', english: 'Greek' },
  { code: 'fa', speech: 'fa-IR', name: 'فارسی', english: 'Persian', rtl: true },
  { code: 'fi', speech: 'fi-FI', name: 'Suomi', english: 'Finnish' },
  { code: 'fil', speech: 'fil-PH', name: 'Filipino', english: 'Filipino' },
  { code: 'fr', speech: 'fr-FR', name: 'Français', english: 'French' },
  { code: 'gu', speech: 'gu-IN', name: 'ગુજરાતી', english: 'Gujarati' },
  { code: 'he', speech: 'he-IL', name: 'עברית', english: 'Hebrew', rtl: true },
  { code: 'hi', speech: 'hi-IN', name: 'हिन्दी', english: 'Hindi' },
  { code: 'hr', speech: 'hr-HR', name: 'Hrvatski', english: 'Croatian' },
  { code: 'hu', speech: 'hu-HU', name: 'Magyar', english: 'Hungarian' },
  { code: 'id', speech: 'id-ID', name: 'Bahasa Indonesia', english: 'Indonesian' },
  { code: 'it', speech: 'it-IT', name: 'Italiano', english: 'Italian' },
  { code: 'ja', speech: 'ja-JP', name: '日本語', english: 'Japanese' },
  { code: 'kn', speech: 'kn-IN', name: 'ಕನ್ನಡ', english: 'Kannada' },
  { code: 'ko', speech: 'ko-KR', name: '한국어', english: 'Korean' },
  { code: 'lv', speech: 'lv-LV', name: 'Latviešu', english: 'Latvian' },
  { code: 'lt', speech: 'lt-LT', name: 'Lietuvių', english: 'Lithuanian' },
  { code: 'ml', speech: 'ml-IN', name: 'മലയാളം', english: 'Malayalam' },
  { code: 'mr', speech: 'mr-IN', name: 'मराठी', english: 'Marathi' },
  { code: 'ms', speech: 'ms-MY', name: 'Bahasa Melayu', english: 'Malay' },
  { code: 'nl', speech: 'nl-NL', name: 'Nederlands', english: 'Dutch' },
  { code: 'no', speech: 'nb-NO', name: 'Norsk', english: 'Norwegian' },
  { code: 'pa', speech: 'pa-IN', name: 'ਪੰਜਾਬੀ', english: 'Punjabi (Gurmukhi script)' },
  { code: 'pl', speech: 'pl-PL', name: 'Polski', english: 'Polish' },
  { code: 'pt', speech: 'pt-BR', name: 'Português', english: 'Portuguese' },
  { code: 'ro', speech: 'ro-RO', name: 'Română', english: 'Romanian' },
  { code: 'ru', speech: 'ru-RU', name: 'Русский', english: 'Russian' },
  { code: 'sk', speech: 'sk-SK', name: 'Slovenčina', english: 'Slovak' },
  { code: 'sl', speech: 'sl-SI', name: 'Slovenščina', english: 'Slovenian' },
  { code: 'sr', speech: 'sr-RS', name: 'Српски', english: 'Serbian' },
  { code: 'sv', speech: 'sv-SE', name: 'Svenska', english: 'Swedish' },
  { code: 'sw', speech: 'sw-KE', name: 'Kiswahili', english: 'Swahili' },
  { code: 'ta', speech: 'ta-IN', name: 'தமிழ்', english: 'Tamil' },
  { code: 'te', speech: 'te-IN', name: 'తెలుగు', english: 'Telugu' },
  { code: 'th', speech: 'th-TH', name: 'ไทย', english: 'Thai' },
  { code: 'tr', speech: 'tr-TR', name: 'Türkçe', english: 'Turkish' },
  { code: 'uk', speech: 'uk-UA', name: 'Українська', english: 'Ukrainian' },
  { code: 'ur', speech: 'ur-PK', name: 'اردو', english: 'Urdu', rtl: true },
  { code: 'vi', speech: 'vi-VN', name: 'Tiếng Việt', english: 'Vietnamese' },
  { code: 'zh-Hans', speech: 'zh-CN', name: '简体中文', english: 'Simplified Chinese (Mandarin)' },
  { code: 'zh-Hant', speech: 'zh-TW', name: '繁體中文', english: 'Traditional Chinese (Mandarin, Taiwan)' },
];

const byCode = new Map(LANGUAGES.map((l) => [l.code, l]));

/** @param {string} code */
export const language = (code) => byCode.get(code);

/**
 * Best match for a browser's language list, falling back to English.
 * @param {readonly string[]} preferred
 */
export function detectLanguage(preferred) {
  for (const tag of preferred) {
    const lower = tag.toLowerCase();
    if (/^zh-(hk|mo)|^yue/.test(lower)) return 'yue';
    if (/^zh-(tw|hant)/.test(lower)) return 'zh-Hant';
    if (lower.startsWith('zh')) return 'zh-Hans';
    if (/^(nb|nn)/.test(lower)) return 'no';
    if (/^tl/.test(lower)) return 'fil';
    const base = lower.split('-')[0];
    if (byCode.has(base)) return base;
  }
  return 'en';
}
