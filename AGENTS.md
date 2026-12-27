# Working on pOS

## Layout

- `src/` interface: `screens/<role>`, `components/kit` (shared UI), `lib`, `styles`
- `server/` Hono API: `routes` (HTTP), `domain` (logic), `core` (auth, storage, AI), `db`
- `shared/` code used by both sides
- `functions/`, `cron/` Cloudflare entry points
- `drizzle/` migrations
- `tests/unit` no database, run by every build; `tests/integration` in-memory Postgres, run by `npm test`

## Conventions

- Prettier, 160 columns; CI checks it.
- Wrap interface text in `t()`; the English string is the key in `src/i18n/hi.json`.
- Use the CSS variables in `src/styles/system/tokens.css`.
- Scope every query by `ownerId` and guard routes with `roles()`.
- In `server/`, log with `logError(what, e)` or `logWarn(what, e)` from `core/log.ts`, never `console`. `what` is fixed text; pass the error second. Throw `UpstreamError` with a `status` for failed outside services.

- Tests use `node:test` and run TypeScript directly, so they can import `server/` and `shared/` but not `src/`, whose imports have no file extensions.
- Add new sensitive routes to the list in `tests/integration/security.test.ts`.

## Decisions

- Export ZIPs are built in the browser (`src/lib/share/zip.ts`, uncompressed). `/api/export/photos` returns signed links, limited by role.
- Restore has two steps. `/api/restore` loads the records in one transaction and lists the photos they need in `restore_photos`. The browser then sends each photo from the ZIP to `/api/restore/photos/:key`, which saves it under a new key, links it and removes it from the list. An interrupted restore continues from that list.
- `photos/photo-index.json` in the ZIP maps each old photo key to its file. A ZIP without it restores records only.
- Never reuse a key from a backup: it can belong to another account on the same host. Keys already uploaded by the same owner are kept.
- A tenant's own profile photo is restored as the photo the owner set for them, because tenants join again. Staff photos are not restored.
- `/api/restore/photos` is excluded from live sync; it signals other devices once, when the list is empty.
- The backup format stays at version 1. `paymentProofs` and `peoplePhotos` are additional and optional.
- Deleting a reading, unit or property leaves its photo files in storage. Restoring a `.json` backup into the same account relies on them.
- Migration folders are dated 2027-01-01 onwards. Name new ones so they sort last.
- `src/lib/ui/shareQr.ts` holds the QR sheet's open state so search can open it without a circular import.
- Cloudflare Pages is the only host for the API.
- Pass `tenantId` to `Avatar` and `Row` whenever the data has one. Matching by name is the fallback, and it gives no photo when two people share a name.
- Profile photos are cropped in the browser (`PhotoCropSheet`, geometry in `shared/crop.ts`) and saved as a JPEG of up to 512 px. A person's own photo (`u:<id>`) wins over the one their owner set (`t:<id>`); `meOwn` tells the client which one `me` is.
- `Avatar` asks for new links when a photo fails to load, because signed links expire. `renewPhotoLinks` limits that to once a minute.
- A payment covering several months keeps its screenshot on the first payment row; exports label it with the batch amount.
- `shareUpiRequest` opens a WhatsApp chat and needs a phone number. Without one, use `shareQrCard`, which shares the picture.
- Sensitive routes call `requirePassword` (`server/core/auth.ts`), which answers 403 `password_needed` without a recent password. `api()` then opens `PasswordPrompt`, `POST /api/account/confirm` sets the five-minute cookie, and the request is sent again. Screens need no code for it, but must close any `Alert` first: alerts sit above sheets and would cover the prompt.
- Supabase is used only to prove who someone is. Its tokens stay in memory (`tokenStore` in `src/lib/supabase.ts`); call `supabaseSignOut()` once pOS has exchanged one. Never put them in browser storage.
- Read repair requests for tenants through `readableRequests` in `server/domain/requestAccess.ts`.
- Public receipts mask names with `maskName` (`shared/mask.ts`) and never return a unit or property.
- The API must answer every 404 in JSON: `src/lib/api.ts` reads any other 404 as "this host has no API" and shows the welcome screen.
- Invite PIN hashes include `SIGNING_SECRET`; changing it cancels outstanding PINs.
