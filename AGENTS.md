# AGENTS.md

pOS is a React 19 + Vite 8 PWA (`src/`) with a Hono API (`server/`), Drizzle on Postgres and Supabase. It is hosted on **Cloudflare only**: Pages (`functions/[[path]].ts`, `wrangler.jsonc`) plus a Cron Worker (`cron/`). Do not move the hosting to another platform.

## Key directories

- `src/screens` (screens grouped by role), `src/components`, `src/lib`
- `src/styles/app.css` is the single stylesheet entry, imported from `src/main.tsx`
- `src/styles/system/*` holds the design tokens and core components; `src/styles/*.css` holds the per-screen sheets, which are imported by their screens
- `shared/` holds code used by both client and server, `tests/` uses `node --test` with PGlite

## Styling conventions

- Tailwind CSS v4 runs through `@tailwindcss/vite`. Utilities use the `tw:` prefix (`tw:flex`, `tw:bg-bg`, `tw:dark:text-label`) so they don't collide with existing class names like `.grow` or `.hidden`.
- Cascade layers set the order: `theme, base, components, utilities`. Every app stylesheet lives in `@layer components`. To change a component, edit its one rule. Don't add a later rule that overrides it, and don't add `!important`. The only places that use `!important` are reduced-motion, print and accessibility rules.
- Colours come from the tokens in `system/tokens.css`. The page background is `--bg`: `#f2f2f2` in light mode and `#000000` in dark mode. Keep `index.html`, `public/theme-boot.js` and `vite.config.ts` in sync with it.
- Dark mode follows `data-theme` on `<html>` when the user has chosen a theme, and the system preference otherwise. The `tw:dark:` variant follows the same rule.
