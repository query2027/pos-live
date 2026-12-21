# pOS

pOS is a property operating system for rental owners, caretakers and tenants in India. It covers rent, tenants, UPI payments, repairs, expenses and receipts. It is an installable React PWA.

## Tech

React 19, React Router, Vite, Tailwind 4 with hand-written CSS in `src/styles`, a Hono API in `server/`, Drizzle with Postgres, and Supabase Auth. It was originally hosted on Cloudflare Pages.

## Run locally

```
npm ci
npm run dev          # frontend only
npm test             # unit/API tests (uses PGlite)
npm run test:e2e     # Playwright, needs a build in dist/
```

## Roadmap

- Regenerate the desktop visual-regression baselines after the wide-screen layout changes.
- Check the wide layouts in Safari/Firefox and on the caretaker screens.
