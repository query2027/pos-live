# pOS: property operating system

Rent, tenants, UPI payments, repairs and receipts for property owners, staff and tenants in India. React 19 PWA built with Vite; backend is a Hono API with Drizzle and Postgres (currently Supabase auth, Cloudflare Pages target).

## Run locally

```
npm ci
npx vite build
PORT=8790 node server/node/index.ts --local   # embedded PGlite + local auth
```

Open http://localhost:8790, create an account and choose sample data. Tenant/staff accounts join via invite links + 6-digit PIN.

## Roadmap

See PLAN.md. The iOS design system, Settings redesign, token audit and the layout-shift fixes (owner Home, More, Statements, cold desktop sign-in) are in place. What remains is a confirming browser crawl across roles, devices and display modes, and a performance pass. Hosting stays on Cloudflare Pages + Supabase (this static site serves the web app; `/api` answers 503 here).
