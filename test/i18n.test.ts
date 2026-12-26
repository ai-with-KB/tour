import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dictionaries } from '../public/i18n.js';
import { detectLanguage, language } from '../public/languages.js';

test('every interface language has every text', () => {
  const keys = Object.keys(dictionaries.en).sort();
  for (const [code, texts] of Object.entries(dictionaries)) {
    assert.ok(language(code), code);
    assert.deepEqual(Object.keys(texts).sort(), keys, code);
  }
});

test('browser languages map to the right choice', () => {
  const cases = { 'es-MX': 'es', 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant', 'zh-HK': 'yue', 'nb-NO': 'no', 'pt-PT': 'pt', 'xx': 'en' };
  for (const [tag, code] of Object.entries(cases)) assert.equal(detectLanguage([tag]), code);
  assert.equal(detectLanguage(['xx', 'fr-CA']), 'fr');
});
