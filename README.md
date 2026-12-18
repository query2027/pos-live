# pOS — property operating system

Rent, tenants, UPI payments, repairs and receipts for property owners, staff and tenants in India.

- **Frontend:** React 19 PWA built with Vite (`src/`), installable and offline-capable.
- **Backend:** Hono API (`server/`) with Drizzle ORM on Postgres; Supabase for auth and photo storage.
- **Hosting:** Cloudflare only. Cloudflare Pages serves the app and API (`functions/[[path]].ts`), and a Cloudflare Cron Worker (`cron/`) runs the daily cycle. Production lives at https://pos-live.pages.dev.

## Version

This is pOS **1.0.0**, the public launch release (1 January 2027). The database starts from the two migrations in `drizzle/`.

## Local development

```sh
npm ci
cp .env.example .dev.vars   # fill in Postgres and Supabase values
npm run dev:api             # builds and serves the app and API on http://localhost:8787 with wrangler
npm run dev                 # optional: Vite dev server on :5173, proxying /api to :8787
```

Wrangler needs a local Postgres for the `HYPERDRIVE` binding: export `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` with your `DATABASE_URL` before `npm run dev:api`.

## Configuration

Set these as Cloudflare Pages environment variables (secrets for keys) on the `pos-live` project, or in `.dev.vars` locally.

| Variable                                                         | Purpose                                                                             |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                   | Postgres connection, used when the `HYPERDRIVE` binding is absent                   |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Auth and storage                                                                    |
| `SIGNING_SECRET`                                                 | HMAC key for signed photo URLs and QR codes                                         |
| `CRON_SECRET`                                                    | Protects `/api/cron/daily`; set the same value as a secret on the `pos-cron` Worker |
| `APP_URL`                                                        | Public origin for links and share images (defaults to the request origin)           |

The database connection comes from the `HYPERDRIVE` binding in `wrangler.jsonc`. Optional: web push (`VAPID_*`), AI features (see [AI with Groq](#ai-with-groq); alternatives are `AI_BASE_URL` + `AI_API_KEY` or `CF_AI_GATEWAY*`), `SIGNUPS` (`open` or `closed`), `DAILY_CONCURRENCY`, `DATABASE_POOL_MAX`. If the database or auth settings are missing, the API answers `503` with code `backend_unavailable` and the app shows "pOS isn't connected yet".

## AI with Groq

All AI features run on [Groq](https://groq.com) when the `GROQ_API_KEY` secret is set on the `pos-live` Pages project (`npx wrangler pages secret put GROQ_API_KEY --project-name pos-live`, or add it in `.dev.vars` locally). Nothing else is required.

| Feature                                                      | Default Groq model    | Override with                                       |
| ------------------------------------------------------------ | --------------------- | --------------------------------------------------- |
| Assistant: rent reminders, request summaries, report answers | `openai/gpt-oss-120b` | `ASSISTANT_AI_MODEL`                                |
| Photo scans: payment proofs, meter readings, bills           | `qwen/qwen3.8-27b`    | `PROOF_AI_MODEL`, `METER_AI_MODEL`, `BILL_AI_MODEL` |

`AI_MODEL` overrides every feature at once. Photo scans need a model that reads images, so on Groq a text-only model such as `openai/gpt-oss-120b` is replaced by the vision default for scans. gpt-oss runs with low reasoning effort and extra token headroom so answers are never cut short; set `AI_REASONING=on` to let it use its default effort. Groq takes priority over `CF_AI_GATEWAY`; `AI_BASE_URL=https://api.groq.com/openai/v1` with `AI_API_KEY` works too. Turn features off with `AI=off`, `ASSISTANT_AI=off`, `PROOF_AI=off`, `METER_AI=off` or `BILL_AI=off`. When AI is off or a call fails, pOS falls back to its built-in templates and manual entry.

Groq's free tier limits each model by tokens per minute, so a few photo scans a minute is the ceiling there. pOS retries once when Groq asks it to wait five seconds or less; a paid Groq tier raises the limits for real use.

## Scripts

| Command                                                 | Does                                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `npm run dev`                                           | Vite dev server (proxies `/api` to `API_URL`, default `:8787`)               |
| `npm run dev:api` / `npm run preview`                   | Build, then run the Pages app locally with wrangler on `:8787`               |
| `npm run build`                                         | Production build into `dist/`                                                |
| `npm run typecheck`, `npm test`, `npm run format:check` | Quality checks (all run in CI)                                               |
| `npm run db:generate`, `npm run db:migrate`             | Drizzle migrations in `drizzle/` (`db:migrate` uses `DATABASE_URL_UNPOOLED`) |
| `npm run deploy`, `npm run deploy:cron`                 | Deploy to Cloudflare Pages and the Cron Worker                               |

## Deployment

CI (`.github/workflows/ci.yml`) audits, checks formatting, typechecks, tests and builds on every push and pull request. On `main` it applies migrations and deploys to Cloudflare Pages and the Cron Worker.

GitHub repository settings:

- **Secrets:** `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_URL_UNPOOLED`
- **Variables:** `APP_URL` (optional, defaults to `https://pos-live.pages.dev`), `VITE_CONTACT_EMAIL` (contact address shown on the legal page)

Before launch, set the Pages variables above on the `pos-live` project, update the Hyperdrive id in `wrangler.jsonc` to your own Hyperdrive config, and set `CRON_SECRET` on the Worker with `npx wrangler secret put CRON_SECRET -c cron/wrangler.jsonc`.

## Project layout

```
src/        React app (screens by role, components, styles/system design tokens)
server/     API routes, domain logic, DB schema
shared/     Code used by both client and server (formatting, PDFs, payment refs)
functions/  Cloudflare Pages entry
cron/       Daily Cron Worker
drizzle/    SQL migrations
tests/      Unit and API tests (node --test, embedded PGlite database)
```
