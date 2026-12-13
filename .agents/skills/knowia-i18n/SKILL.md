---
name: knowia-i18n
description: >-
  Audit, add, or synchronize UI translations across all 32 Knowia app locales
  (locales/*.json and locales/native/*.json). Use when adding new UI text,
  editing translation keys, or checking locale files for missing keys, broken
  JSON, or mismatched {{placeholder}} tokens.
---

# Knowia i18n Workflow

Knowia ships 32 languages defined in `lib/i18n.js` (`APP_LANGUAGES`) and `app.config.js` (`APP_LANGUAGES`), with app strings in `locales/<code >.json` and native OS strings in `locales/native/<code>.json`.

## Steps

1. **Audit all locale files** before or after editing translations:
   Run the validation script from the repository root:
   ```powershell
   node .agents/skills/knowia-i18n/scripts/check-locales.js
   ```
   The script verifies:
   - `lib/i18n.js` and `app.config.js` declare the exact same language list.
   - Every `locales/<code>.json` and `locales/native/<code>.json` exists and parses cleanly as JSON.
   - Key parity against the base locale (`tr.json` and `en.json`), listing missing and extra keys.
   - Interpolation placeholder parity (`{{...}}`) so variables like `{{count}}` or `{{name}}` are never dropped or renamed in translations.

2. **When adding or changing UI strings:**
   - Add the new key to `locales/tr.json` and `locales/en.json` first with clear, concise phrasing and matching `{{placeholders}}`.
   - Propagate the key to all remaining 30 files in `locales/*.json` with natural translations in each language (keep `pt` as Brazilian Portuguese, `pt-PT` as European Portuguese, `zh-Hans` as Simplified Chinese, `zh-Hant` as Traditional Chinese).
   - If a native iOS/Android string (permission text, display name, or iOS `Localizable.strings`) changed, update all 32 files in `locales/native/*.json`.

3. **Verify:**
   - Re-run `node .agents/skills/knowia-i18n/scripts/check-locales.js` and confirm exit code `0` with zero missing keys or placeholder mismatches.
