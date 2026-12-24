---
name: knowia-release-check
description: >-
  Run a pre-release verification checklist for Knowia before creating an EAS
  build, publishing an EAS Update, or submitting to App Store / Google Play.
  Use when the user asks to prepare a release, check readiness before build or
  deploy, or verify release hygiene.
---

# Knowia Pre-Release Check

Run these checks before building or releasing a new Knowia version. Never run mutating EAS or Supabase commands without explicit user confirmation.

## Checklist

1. **Git & Workspace Hygiene**
   - Run `git status -sb` and check for unintended uncommitted edits, untracked stray files (such as temporary `.patch` files or build artifacts), or accidentally tracked secret files (`.env`, `apple-jwt.js`, `knowia_schema.sql`).
   - Verify the target branch matches the intended release branch.

2. **Version & EAS Alignment**
   - Inspect `app.config.js` (`expo.version`, `ios.runtimeVersion`, `android.runtimeVersion`, `updates.url`) and `eas.json` (`build.*`, `submit.production`).
   - Confirm whether this release needs a **native binary build** (native dependencies, `app.config.js` plugins/permissions, or `version` bump) vs. an **OTA `eas update`** (JS/asset-only changes matching the current `runtimeVersion`).

3. **Localization Integrity (32 Languages)**
   - Run:
     ```powershell
     node .agents/skills/knowia-i18n/scripts/check-locales.js
     ```
   - Report any invalid JSON, missing/extra keys, or mismatched `{{placeholder}}` variables across `locales/*.json` and `locales/native/*.json`.

4. **Config, Permissions & Crash Reporting Sanity**
   - Review `app.config.js` changes (permissions, `blockedPermissions`, Sentry plugin config, bundle/package IDs `com.arda.knowia`).
   - Confirm `babel.config.js` still strips non-error/warn `console.*` calls in production and keeps `react-native-reanimated/plugin` last.

5. **Backend / Force-Update Reminder**
   - Check if any new client code relies on Supabase RPCs/tables/columns not yet deployed to production.
   - If the release introduces a breaking backend change, remind the user whether `app_settings` (`ios_min_version` / `android_min_version`) needs updating — never modify it without explicit approval.

## Output Format

Report a short pass/warn/fail table covering all 5 sections with exact file links and clear next actions.
