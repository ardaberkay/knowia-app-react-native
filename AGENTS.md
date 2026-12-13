# Knowia (`knowia-ap`) Project Rules

## Tech Stack & Language
- The mobile app is written in **JavaScript (`.js`)** with Expo SDK 58, React 19, and React Native 0.88.
- **Do NOT convert existing files to TypeScript** and **do NOT create `.ts`/`.tsx` files** for app code (`screens/`, `components/`, `services/`, `contexts/`, `lib/`, `navigation/`, `theme/`, `widgets/`, `plugins/`). Only Supabase Edge Functions under `supabase/functions/` use Deno TypeScript.

## UI, Styling & Localization
- Use `Text` from `components/ui/AppText.js` instead of raw `react-native` `Text` so OS font scaling caps stay consistent.
- All user-facing strings must go through `i18next` (`t(...)`) and be kept in sync across the 32 app languages defined in `lib/i18n.js` (`locales/*.json`).
- Theme is currently **dark-mode only** (`LIGHT_MODE_ENABLED = false` in `theme/theme.js`); style components using `useTheme().colors`.

## Data Fetching, TanStack Query & Cache
- Follow the existing TanStack Query + `AsyncStorage` persistence architecture in `lib/queryClient.js` and `services/CacheService.js` (`cachedQuery`, `peekCachedQuery`, `patchCachedQueries`, `markCachedQueriesStale`, `invalidateCache`).
- Respect the freshness tiers in `lib/queryClient.js` (`STALE.OWN`, `STALE.SHARED`, `STALE.STATIC`).
- Whenever adding a new cache prefix or mutation, update `QUERIES_BY_CACHE_PREFIX` in `lib/queryClient.js` instead of creating ad-hoc `AsyncStorage` list caches or bypassing invalidation.
- Supabase Realtime is intentionally disabled in `lib/supabase.js`; do not introduce realtime subscriptions unless explicitly asked.

## Code Hygiene & Commit Conventions
- Keep code organization clean: prefer updating existing files instead of creating new files unnecessarily; only create a new file when separation is genuinely needed.
- Never mention or reference automated tools, models, or assistant names in code, comments, commit messages, or user-facing text.

## Supabase Safety (Strict)
- **Never execute any mutating operation on Supabase without explicit user confirmation first.** This includes `apply_migration`, `execute_sql`, `deploy_edge_function`, `create_edge_function_secret`, branch/project mutations, and mutating Supabase CLI commands (`supabase db push`, `supabase functions deploy`, etc.).
- Before asking to run any database change, show the exact SQL or diff and summarize its impact (tables, RPCs, RLS policies, client cache invalidation).
- Read-only inspection (`list_tables`, `list_migrations`, `query_logs`, `get_advisors`, `search_docs`, etc.) is allowed when needed to answer questions or debug.
