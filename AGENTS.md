# Agent notes

- Read PLAN.md for what's done and what remains.
- Frontend: `src/screens/{owner,tenant,staff,shared,tools,public,auth}`, shared UI in `src/components/kit.tsx`, styles mostly in `src/styles/global.css` (~9k lines; later rules override earlier ones — new fixes are appended at the end).
- Server: `server/` (Hono routes in `server/routes`, domain logic in `server/domain`, schema in `server/db/schema.ts`).
- Roles chosen in `src/App.tsx` (`Gate`). Tab bar becomes a side rail at ≥768px wide and ≥500px tall.
- Local demo: `node server/node/index.ts --local` (PGlite + fake auth). Auth is cookie-based; call APIs from within the page with header `x-pos-client: 1`.
- `netlify.toml` serves the SPA statically; `/api/*` returns 503 until the backend is moved to Netlify.
- Do not run builds in the repo; verify in a scratch copy under /tmp.
- Design system lives in `src/styles/system/` (tokens → components → motion), imported after `global.css` in `src/main.tsx`, so it wins. Put new shared styling there, not at the end of global.css. Animate only transform/opacity; use `--spring-snappy|smooth|bouncy`.
- Infrastructure is fixed: Cloudflare Pages + Supabase. Do not migrate the backend to Netlify or add Netlify dependencies.
- Settings screen styles live in `src/styles/system/settings.css` (imported last in `src/main.tsx`). Theme-preview and hero/tone colours are tokens in `tokens.css`.
- Data hooks: `useApi` (src/lib/api.ts) keeps showing cached/snapshot data when a refresh fails, so `error` is only set when there is nothing to show. Use `refreshError` for "couldn't refresh" notes, and skip them when the offline bar or `FreshNotice` already covers it (see owner Home).
- Owner Home holds its skeleton (max 900 ms) until ledger/reminders/tenants settle, so late sections don't shift the page. Keep new above-the-fold Home content inside that gate, or reserve its space.
- Remaining work: see "Remaining" at the end of PLAN.md (a confirming browser crawl for the session (4) fixes, then a 4x-CPU performance pass).
- `AppFrame` (src/App.tsx) re-creates the `.app` element when the session stops loading. This is on purpose: the next screen's frame (wide Welcome, rail, centred column) is unknown during the splash, and a new element isn't a layout shift. Don't remove the key. Screens outside the session (`/pay/…`, legal, What's new) are excluded so they don't remount.
- Loading placeholders should copy the loaded layout. For text-sized skeletons use `.sk sk-inline` after a zero-width space (see `PreviewSkeleton` in Statements), so flex parents keep the text line height.
- Run Prettier before finishing (CI runs `npm run format:check`).
- `useApi().restored` is true while data comes from the launch snapshot. Gate above-the-fold UI that a stale snapshot would flash.
- Grid containers holding cards should use `minmax(0, 1fr)` columns, so min-content can't overflow at 280px.
