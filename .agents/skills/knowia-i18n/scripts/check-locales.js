'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
const LOCALES_DIR = path.join(ROOT, 'locales');
const NATIVE_DIR = path.join(LOCALES_DIR, 'native');
const I18N_FILE = path.join(ROOT, 'lib', 'i18n.js');
const APP_CONFIG_FILE = path.join(ROOT, 'app.config.js');
const PLURAL_SUFFIX_RE = /_(zero|one|two|few|many|other)$/;

function extractI18nCodes() {
  const src = fs.readFileSync(I18N_FILE, 'utf8');
  const match = src.match(/export const APP_LANGUAGES\s*=\s*\[([\s\S]*?)\];/);
  if (!match) throw new Error('Could not find APP_LANGUAGES in lib/i18n.js');
  return Array.from(match[1].matchAll(/code:\s*['"]([^'"]+)['"]/g), (m) => m[1]);
}

function extractAppConfigCodes() {
  const src = fs.readFileSync(APP_CONFIG_FILE, 'utf8');
  const match = src.match(/const APP_LANGUAGES\s*=\s*\[([\s\S]*?)\];/);
  if (!match) throw new Error('Could not find APP_LANGUAGES in app.config.js');
  return Array.from(match[1].matchAll(/['"]([^'"]+)['"]/g), (m) => m[1]);
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      flatten(v, key, out);
    } else {
      out[key] = v;
    }
  }
  return out;
}

function canonicalKey(key) {
  return key.replace(PLURAL_SUFFIX_RE, '');
}

function groupByCanonical(flat) {
  const map = new Map();
  for (const [k, v] of Object.entries(flat)) {
    const canon = canonicalKey(k);
    if (!map.has(canon)) map.set(canon, []);
    map.get(canon).push([k, v]);
  }
  return map;
}

function placeholders(str) {
  if (typeof str !== 'string') return [];
  return Array.from(new Set(Array.from(str.matchAll(/\{\{\s*([^}\s]+)\s*\}\}/g), (m) => m[1]))).sort();
}

function sameList(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

let issues = 0;

const i18nCodes = extractI18nCodes();
const configCodes = extractAppConfigCodes();
const i18nSet = new Set(i18nCodes);
const configSet = new Set(configCodes);

const onlyInI18n = i18nCodes.filter((c) => !configSet.has(c));
const onlyInConfig = configCodes.filter((c) => !i18nSet.has(c));
if (onlyInI18n.length || onlyInConfig.length) {
  issues++;
  console.log('[MISMATCH] APP_LANGUAGES differs between lib/i18n.js and app.config.js:');
  if (onlyInI18n.length) console.log('  Only in lib/i18n.js:', onlyInI18n.join(', '));
  if (onlyInConfig.length) console.log('  Only in app.config.js:', onlyInConfig.join(', '));
}

function checkDirectory(dir, label, baseCode, pluralAware) {
  const basePath = path.join(dir, `${baseCode}.json`);
  if (!fs.existsSync(basePath)) {
    issues++;
    console.log(`[ERROR] Base file missing: ${basePath}`);
    return;
  }

  let baseFlat;
  try {
    baseFlat = flatten(JSON.parse(fs.readFileSync(basePath, 'utf8')));
  } catch (err) {
    issues++;
    console.log(`[ERROR] Invalid JSON in ${basePath}: ${err.message}`);
    return;
  }

  const baseGroups = pluralAware ? groupByCanonical(baseFlat) : new Map(Object.entries(baseFlat).map(([k, v]) => [k, [[k, v]]]));
  const baseCanonKeys = Array.from(baseGroups.keys());
  const perLocaleSummary = [];

  for (const code of i18nCodes) {
    const filePath = path.join(dir, `${code}.json`);
    if (!fs.existsSync(filePath)) {
      issues++;
      console.log(`[MISSING FILE] ${label}/${code}.json`);
      continue;
    }

    let flat;
    try {
      flat = flatten(JSON.parse(fs.readFileSync(filePath, 'utf8')));
    } catch (err) {
      issues++;
      console.log(`[INVALID JSON] ${label}/${code}.json: ${err.message}`);
      continue;
    }

    const groups = pluralAware ? groupByCanonical(flat) : new Map(Object.entries(flat).map(([k, v]) => [k, [[k, v]]]));
    const missing = baseCanonKeys.filter((k) => !groups.has(k));
    const extra = Array.from(groups.keys()).filter((k) => !baseGroups.has(k));
    const badPlaceholders = [];

    for (const canon of baseCanonKeys) {
      if (!groups.has(canon)) continue;
      // Union of placeholders from base variants (handles e.g. _one omitting {{count}} if base doesn't)
      const baseVariants = baseGroups.get(canon).map(([, v]) => placeholders(v));
      for (const [k, v] of groups.get(canon)) {
        const actual = placeholders(v);
        const matchesAnyBase = baseVariants.some((expected) => sameList(expected, actual));
        // For _one singular variants, allow omitting {{count}} if other placeholders match
        const isOneVariant = k.endsWith('_one');
        const matchesWithoutCount = isOneVariant && baseVariants.some(
          (expected) => sameList(expected.filter((p) => p !== 'count'), actual.filter((p) => p !== 'count'))
        );
        if (!matchesAnyBase && !matchesWithoutCount) {
          badPlaceholders.push(`${k} (expected: ${baseVariants[0].join(',') || 'none'}; got: ${actual.join(',') || 'none'})`);
        }
      }
    }

    if (missing.length || extra.length || badPlaceholders.length) {
      issues++;
      perLocaleSummary.push({ code, missing, extra, badPlaceholders });
    }
  }

  if (perLocaleSummary.length === 0) {
    console.log(`[OK] ${label}: all ${i18nCodes.length} locales valid (${baseCanonKeys.length} logical keys, placeholders matched).`);
  } else {
    console.log(`[ISSUES] ${label} (base: ${baseCode}.json, ${baseCanonKeys.length} logical keys):`);
    for (const item of perLocaleSummary) {
      const parts = [];
      if (item.missing.length) parts.push(`missing=${item.missing.length}`);
      if (item.extra.length) parts.push(`extra=${item.extra.length}`);
      if (item.badPlaceholders.length) parts.push(`placeholders=${item.badPlaceholders.length}`);
      console.log(`  - ${item.code}.json: ${parts.join(', ')}`);
      if (item.missing.length) console.log(`      missing: ${item.missing.slice(0, 10).join(', ')}${item.missing.length > 10 ? ' ...' : ''}`);
      if (item.extra.length) console.log(`      extra: ${item.extra.slice(0, 10).join(', ')}${item.extra.length > 10 ? ' ...' : ''}`);
      if (item.badPlaceholders.length) console.log(`      placeholders: ${item.badPlaceholders.slice(0, 5).join('; ')}${item.badPlaceholders.length > 5 ? ' ...' : ''}`);
    }
  }
}

checkDirectory(LOCALES_DIR, 'locales', 'tr', true);
checkDirectory(NATIVE_DIR, 'locales/native', 'tr', false);

if (issues > 0) {
  process.exit(1);
}
