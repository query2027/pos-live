# pOS

A property operating system for rental owners, caretakers and tenants in India: rent, tenants, UPI payments, repairs, expenses and receipts. It is an installable web app in English and Hindi.

Hosted on Cloudflare and Supabase.

## Stack

| Part           | Technology                                      |
| -------------- | ----------------------------------------------- |
| App            | React 19, React Router, Vite, Tailwind 4        |
| API            | Hono on Cloudflare Pages Functions              |
| Database       | Supabase Postgres with Drizzle, over Hyperdrive |
| Sign-in, files | Supabase Auth and Supabase Storage              |
| Daily job      | Cloudflare Worker with a cron trigger (`cron/`) |

## Run locally

Needs Node 26.

```
npm ci
cp .env.example .dev.vars   # fill in the Supabase values
npm run dev:api             # app and API on port 8787
npm run dev                 # optional live reload, using the API on 8787
```

`npm run dev:api` also needs `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` set to a development database, never the live one.

## Check

```
npm run format:check
npm run typecheck
npm run build
```

## Set up Supabase

1. Create a project and copy the values named in `.env.example`. `DATABASE_URL_UNPOOLED` is the session pooler address (port 5432).
2. Set `DATABASE_URL_UNPOOLED` in `.dev.vars` and run `npm run db:migrate`.
3. Under Authentication, URL Configuration, set the site URL to the app's address and add `<address>/**` to the redirect URLs.

The private `photos` bucket is created on the first upload.

## Set up Cloudflare

1. Create the Hyperdrive connection and put its ID in `wrangler.jsonc`:
   `npx wrangler hyperdrive create pos --connection-string="<DATABASE_URL_UNPOOLED>"`
2. Create the Pages project: `npx wrangler pages project create pos-live --production-branch main`
3. Add secrets with `npx wrangler pages secret put <NAME>`: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_URL`, `CRON_SECRET`, `SIGNING_SECRET`. The other names in `.env.example` are optional. Plain-text variables go in `vars` in `wrangler.jsonc`.
4. Give the daily job the same `CRON_SECRET`: `npx wrangler secret put CRON_SECRET -c cron/wrangler.jsonc`. Check `APP_URL` in `cron/wrangler.jsonc`.

On a live app, never add or change `SIGNING_SECRET`: shared QR codes, pay links and receipt links would stop working.

## Publish

A push to `main` runs the checks, migrates the database, deploys Pages and the cron Worker, and calls the health check.

Set these in GitHub under Settings, Secrets and variables, Actions:

- Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `DATABASE_URL_UNPOOLED`
- Variable: `APP_URL` (deployment stays off until it is set)

To deploy by hand:

```
npm run db:migrate
npm run deploy
npm run deploy:cron
```
