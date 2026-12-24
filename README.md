# pOS

A property operating system for owners, staff and tenants in India: rent, UPI payments, receipts, repairs, meters and expenses in one installable app.

## Technology

React 19, React Router, Vite and Tailwind; a Hono API on Cloudflare Pages Functions; Supabase Postgres, auth and storage through Drizzle; a Cloudflare Worker for the daily job.

## Run locally

Needs Node 26 or later.

```sh
npm ci
cp .env.example .dev.vars   # fill in your own values
npm run db:migrate          # needs DATABASE_URL_UNPOOLED in the environment
npm run dev:api             # builds, then serves app and API on port 8787
```

`npm run dev` serves the interface with live reload and sends `/api` to port 8787.

Before pushing: `npm run format && npm run build && npm test`.

## Tests

- `npm run build` runs the type check and unit tests, then builds. It stops at the first failure.
- `npm test` runs everything in `tests/`. The integration tests start their own in-memory Postgres on port 54329 and need no accounts or keys.

## Export and restore

More → Export & backup makes one ZIP with every record, spreadsheets and photos. In an account with no properties or tenants, the same screen restores that ZIP: records first, then photos. ZIPs made before photo restore was added bring back records only.

## Publishing

`.github/workflows/ci.yml` checks each push. On `main` it also migrates the database and deploys to Cloudflare when the `APP_URL` variable and the Cloudflare and database secrets are set in GitHub.

## Local API

`npm run dev:api` needs `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE` set to a local Postgres address.
