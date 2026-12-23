# Agent notes

## Platform

Cloudflare (Pages, Hyperdrive, cron Worker) and Supabase (Postgres, Auth, Storage) only. Don't add another host's configuration, SDKs, functions or storage.

`README.md` covers setup and publishing. `PLAN.md` lists open work.

## Server

- `functions/[[path]].ts` hands every request to `server/handler.ts`, which runs the Hono app in `server/api.ts`. Endpoints are in `server/routes/`, business rules in `server/domain/`, shared plumbing in `server/core/`. `shared/` is used by the server and the browser.
- The browser never queries Supabase tables. Every table has row level security on with no policies. New migrations must enable it and revoke access from `anon` and `authenticated`.
- Workers can't share a database connection between requests. Use `db` from `server/db/index.ts`, which opens one client per request.
- Module-level caches hold finished values, never promises. Hand background work to `runAfterResponse`.
- Read JSON with `body(c)`, not `c.req.json()`: it caps the size and answers 413.
- Money rules (no overpayment, fees, meter bills) are enforced in code and by hand-written triggers at the end of `migration.sql`.
- `ensureCharges` runs on most reads, so keep it cheap.
- A notification is marked as pushed before it is sent, so two runs can't both send it.
- Every fixed server error message needs an entry in `src/i18n/hi.json`.
- After changing `server/db/schema.ts`, run `npm run db:generate` and commit the new folder in `drizzle/`. Never rename or edit `20270101000000_initial_schema`: databases recognise it by name. New folders must sort after it.

## App

- Screens are in `src/screens/<role>/`. Shared UI pieces are in `src/components/kit/`, exported from `src/components/kit.ts`.
- `src/styles/app.css` imports the fonts, `base/*.css` and `system/*.css`. `wide.css` is imported last (1680px and up). Welcome-page styles are in `welcome.css`.
- Desktop layout uses `--col`, `--side-w` and `--dock-w`.
- The page background `--bg` is `#f2f2f2` light and `#0d0d0d` dark. Change it together in `index.html`, `public/theme-boot.js` and `vite.config.ts`.
- Solid coloured buttons use `--clay-sheen`; `--sheen` is for light glass surfaces.
- Don't nest `:has()` inside `:has()`.
- Low-core machines get `data-perf="lite"`. Set `localStorage["pos.perf"]="full"` to see animations.
- Saves that work offline go through `sendOrQueue` in `src/lib/sync/outbox.ts`.
