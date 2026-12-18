# pOS screen polish plan

1. ✅ Crawl every screen for owner, tenant, staff and signed-out views on 9 device sizes, light and dark, with contact sheets.
2. ✅ Import the uploaded source into the project root.
3. ✅ Add the missing `.date-pill` styles (formatted label visible, native date input invisible on top).
4. ✅ Align the Join screen columns on screens ≥768px.
5. ✅ Neutral "Invite link" heading when an invite is invalid.
6. ✅ 280px fixes: composer box shrinks, Units actions stack under the name, tab labels hidden below 320px.
7. ✅ Owner Settings phone formatted with `phoneLabel`.
8. ✅ Reports chart: tap or drag anywhere on the plot picks a month; bars now sit on the ₹0 baseline.
9. ✅ Re-crawl (1,368 captures incl. sheets, search, shortcuts, tour, expired/used/locked invites, onboarding): no script errors, no horizontal overflow.
10. ✅ Small follow-ups (done: row phone links get 44px tap targets; date fields wrap under their label ≤340px; Move-out form validates the date and blocks double submits): staff/tenant Settings phone still shows "98450 12345" without +91; phone links on Tenant detail are short tap targets at 280px; re-check the Move-out sheet on 280px (crawl click timed out).
11. ❌ Dropped: the API stays on Cloudflare Pages + Supabase. No Netlify migration.

## iOS redesign

12. ✅ Design system foundation in `src/styles/system/`: `tokens.css` (palette, radii, spacing, elevation, materials, spring curves, dark/contrast/lite variants), `components.css` (nav bar, tab bar, cards, rows, buttons, toggles, segmented, fields, sheets, alerts, toasts, empty/error/loading states, disclosure panels), `motion.css` (single page-transition, sheet, toast, tab-lens and press choreography; Reduce Motion = crossfades). Three duplicated page-transition systems removed from `global.css`.
13. ✅ Scroll-linked nav bar (material + compact title; `data-scrolled` fallback in `chrome.ts`), static ambient halo replacing the animated aurora, opaque sheets/alerts/toasts (less blur).
14. ✅ Settings redesign: replace the long list in `src/screens/shared/Settings.tsx` with a profile hero, an "Appearance" widget (theme swatches, text size, motion/contrast chips), and grouped cards for Account & security, Notifications, Feedback (sounds + gestures), App & help. New icons (`sun`, `moon`, `speaker`, `motion`, `contrast`, `hand`, `sliders`) are already in `icons.tsx`; class names `.set-hero`, `.set-grid`, `.set-tile`, `.set-chip`, `.theme-swatch` already have press motion in `motion.css`.
15. ✅ Use `.empty.is-error` / `.is-offline` in `ErrorState` (kit.tsx) and `.state-note` / `details.disclose` where screens show inline status or long optional sections (More, Tenant detail, Automations).
16. ✅ Screen-by-screen audit of owner.css / tenant.css / ops.css against the new tokens (hard-coded radii, shadows, blurs). See session 2026-12-18 (2).
17. ✅ (session 2026-12-18 (3)) Re-crawl all roles on phone, tablet and desktop, light/dark, Reduce Motion and Lite mode.

## Premium polish pass (in progress)

18. ✅ Dark mode retuned to deep graphite (`#0d0e11` background, lifted `#18191d` cards), brighter separators, softer halo and accent glow; boot script and HTML shell match.
19. ✅ Type scale, control-height, icon-tile, focus-ring, press/selected-fill and segmented-thumb tokens in `tokens.css`.
20. ✅ Component refinement layer in `components.css`: rows (pressed/focused/disabled/selected), icon tiles, buttons (sizes, icons, disabled), chips, fields, toggles, segmented control, tab bar and side rail states, skeleton rows, error/offline cards, inline error line, long-list `content-visibility`, Lite mode removes every backdrop filter.
21. ✅ Navigation: page-cloning tab "card switch" removed (light slide/fade only); Back falls back to the parent path when the app was opened directly; scroll position remembered per history entry and per tab root; browser scroll restoration set to manual.
22. ✅ States: `RouteFallback` (delayed skeleton with page frame) for lazy routes; `ErrorState` now distinguishes offline / connection / access / not found / server errors, auto-retries when back online and has a busy retry button; new `InlineError`, `useRetry`, `useOnlineNow` in kit.tsx.
23. ✅ Settings redesign (item 14) — profile hero, Appearance widget (Light / Dark / System swatches), grouped cards.
24. ✅ Adopt `InlineError` in Settings devices list and other inline failures; use `details.disclose` for long optional sections (items 15–16).
25. ✅ Screen-by-screen audit of owner.css / tenant.css / public.css hardcoded colors and radii (done with item 16).
26. ✅ (session 2026-12-18 (3)) Re-crawl all roles on phone, tablet, desktop; light/dark; Reduce Motion; Lite (item 17). Verify the scroll-memory and back-fallback behaviour on real navigation paths.

## Production-readiness phase

### Completed

27. ✅ Token consolidation: ~290 duplicated `:root` theme declarations removed from `global.css`; `system/tokens.css` is now the only source for palette, radii, shadows, materials, wallet/bubble surfaces, chart series and responsive layout tokens (`--gap`, `--tabbar-h`).
28. ✅ Hardcoded colours replaced with semantic tokens in owner/tenant/ops/upi/auth/quicksearch CSS and in TSX (WhatsApp, toast, overlays, meter/scanner viewfinder, chart series, swipe actions). New tokens: `--on-tint`, `--overlay*`, `--device-*`, `--toast-*`, `--brand-whatsapp*`, `--bg-sheet-card`, `--series-1/2`.
29. ✅ Shared error kit in `kit.tsx`: `errorKind` (offline / network / permission / validation / notFound / server), `errorText`, `InlineError` (title + short detail, retry with busy state, auto-retry on reconnect, no retry for permission/validation), `useSubmit` (blocks double submits, keeps input on failure), `useUnsavedChanges`. Existing `ErrorState`/`InlineError` call sites stay compatible.

### Currently working

30. ✅ Settings redesign (items 14/23): profile hero, Light/Dark/System swatches with live preview, grouped cards (Account, Notifications, Privacy & security, App preferences, Help & support, About + version). `Settings.tsx` uses the new layout.

### Remaining

31. ✅ Style the new `InlineError` parts (`.inline-state-ic`, `.inline-state-title`, `.inline-state-text`, `.is-<kind>` tones) in `system/components.css`.
32. ✅ (done: Settings devices, Automations reminders, Documents tabs, Home ledger/reminders, Notifications "Show older") Adopt `InlineError` for sub-sections (Settings devices, Automations reminders, Documents tabs, Home ledger/reminders, Notifications "Show older") instead of full-screen `ErrorState`.
33. ✅ Done: TenantDetail (edit + tenancy/move-out), Expenses, Settlement, Meters, Recurring, ChargeSheet, Rent bulk settle use `useSubmit` or a re-entry lock; `useUnsavedChanges` added to those plus AddTenant, NewRequest, MultiPay, PaySheet. Was: Done in Settings (profile sheet, PAN, password, with `useUnsavedChanges`). Remaining: ChargeSheet, Expenses, TenantDetail, Settlement, Meters, Rent, Recurring and other sheet forms; `useUnsavedChanges` on long forms.
34. ✅ (radius audit finished in session 2026-12-18) Receipt palette (`--v-*`) moved to tokens.css with dark variants. Remaining: literal radii in screen CSS (~140, mostly 10–16px) → `--r-*` tokens. Was: global.css hex values cut from 78 to 4 (masks/print only) via new tokens; upi.css brand tokenised. Remaining: public.css receipt palette and radius/spacing audit. Was: (`--tone` tile palette, hero overrides, paid-check gradients) → tokens; radius/spacing audit.
35. 🟡 Accessibility pass (touch targets via `--target-min`, labels, contrast), performance pass, screen composition review. Code review done (session 2026-12-18 (2)); visual composition review waits for the re-crawl (38).
36. ✅ Item 10 follow-ups (staff/tenant phone +91, 280px tap targets, Move-out sheet).

### Testing and verification

37. ✅ Typecheck, build and 250 unit tests pass in a scratch copy under /tmp.
38. ✅ (session 2026-12-18 (3); a confirming crawl for session (4) is still open) Re-crawl all roles on phone/tablet/desktop, portrait/landscape, light/dark/system, Reduce Motion, Lite, offline and slow network (item 17/26).

### Next session

- Item 33 remaining forms, 34 radius audit, 35 accessibility/performance, 36 follow-ups.
- Item 38 full re-crawl. So far only the new Settings screen was checked in a browser (390px, light and dark); the InlineError adoptions in Home/Automations/Documents/Notifications are typechecked but not yet viewed in a failure state.

### Session 2026-12-17

- New kit components: `StateNote` (inline ok/warn/info line) and `Disclosure` (collapsible row card). Used in Automations (workflow settings, older activity), Tenant detail (older requests, past tenancies), More (stale-backup note), Settings.
- Next: item 34 radius audit, 35 accessibility/performance, 38 re-crawl (none of this session's UI changes have been viewed in a browser yet).

### Session 2026-12-18

- 34 ✅ Radius audit: every literal `border-radius` in screen and system CSS now uses the `--r-*` scale (new `--r-3xs: 3px`, `--r-2xs: 6px`); fixed-height buttons/chips use `--r-pill`. Only bubble tails and chart-bar tops keep literal shapes on purpose. Inline TSX radii tokenised (Properties, Units, PhotoPicker, Rent, RentCalendar).
- 35 🟡 Accessibility: shared touch-target rule in `system/components.css` grows compact controls (segmented, circle buttons, chips, mini/stepper buttons, small buttons, tab utilities, section links, verify header links) to a 44px hit area via invisible `::after`; skip link is 44px tall. Light `--label-3-text` raised to 0.64 alpha (≥4.5:1). Warning-note actions take the note's orange tone (fixes dark-mode contrast). Remaining: re-read crawl 2 results to confirm, screen composition review.
- Performance: heavy chunks (Supabase client, PDF writer, Hindi strings) already lazy. Measured at 4x CPU: LCP 0.17–0.98s, TBT ≤280ms; owner Home has CLS 0.37 — **fix next**.
- Resilience: lazy screens now retry failed chunk loads, wait for reconnect when offline (route skeleton shows an offline note) and reload once for stale deploys. Previously going offline then back online left "Something went wrong" until a manual reload. Needs a browser re-check.
- 38 🟡 Crawl run: 864 captures (owner/tenant/staff/signed-out × 7 viewports × light/dark + system-dark, Reduce Motion, Lite): no script errors, no horizontal overflow, no unnamed controls. Still to verify: Home ledger/reminders inline errors did not appear when the API was forced to fail (likely cached data hides them — investigate), scroll memory / back fallback check.

### Session 2026-12-18 (2)

1. ✅ Owner Home layout shift (CLS 0.37). Cause: Home rendered as soon as `/api/dashboard` answered and only then requested `/api/ledger`, so the setup checklist (top of page), per-property progress and forecast (inside the hero) and the week strip were inserted afterwards and pushed everything down. Fix: ledger, reminders and (while setup is unfinished) tenants are requested together with the dashboard; the Home skeleton stays up until they settle, capped at 900 ms. A finished setup is remembered per account (`pos.setupDone.<uid>`; the old device-wide `pos.setupDone` from "Hide" is still honoured) so later launches never wait on the checklist. **Needs a Lighthouse/CLS re-measure.**
2. ✅ Home ledger/reminders InlineError under forced failure. Cause confirmed: `useApi` clears `error` whenever any data exists (in memory or restored from the launch snapshot), so a failed refresh under an hour old showed nothing. `useApi` now also returns `refreshError`; Home shows "Couldn't refresh this month's rent lines" / "Couldn't refresh reminders to send" with Retry, unless the offline bar or the "Couldn't refresh · updated …" notice already covers it.
3. 🟡 Offline → online recovery (code review). Bug fixed: the lazy-screen loader touched `sessionStorage` inside the import `try`, so where storage throws (blocked site data, some private modes) every lazy screen failed into the error screen; storage access is now guarded and a reload only happens when the loop guard could be stored. Touch-target rule reviewed: no conflicting `::after` content or absolute positioning on the targeted controls. **Still needs the browser re-check.**
4. 🟡 Scroll memory and Back fallback (code review). Logic is correct for push, Back/POP, tab roots and direct opens (`location.key === "default"` → parent path). Change: when the remembered content comes back shorter, restore now lands as close as the page allows after 1.6 s (unless a skeleton is still showing) instead of staying at the top. **Still needs the browser check.**
5. ✅ Items 16/25: last literal shadows/blurs in screen CSS moved to tokens (`--tint-hilite`, `--on-tint-veil`, `--device-rim`, `--blur-chip`, `--app-icon-shadow`, `--receipt-shadow`, the last two with dark variants). Remaining literals are intentional shapes (`50%`, `inherit`, chart bars, mask colours).
6. ✅ Item 35 code pass: every input and icon-only control has an accessible name; the only clickable `div`s are scrims and the Scan drop zone, which have keyboard alternatives.

### Next

1. Re-crawl (items 17/26/38) in a browser: all roles × phone/tablet/desktop, light/dark/system, Reduce Motion, Lite, offline and slow network. Specifically check: owner Home CLS (target < 0.1), the new refresh InlineErrors on Home, offline → online recovery of lazy screens, the scroll-memory partial restore, and screen composition (item 35).

### Session 2026-12-18 (3): browser re-crawl (items 17/26/38)

- ✅ Re-crawl ran in a scratch copy: 900 captures (owner/tenant/staff/signed-out × 9 viewports × light/dark) plus 450 more (system-dark, Reduce Motion, Lite). It found no script errors and no unnamed controls.
- ✅ Owner Home CLS went from 0.37 to under 0.01. Cause: the launch snapshot's tenant list was out of date, so the setup checklist drew for one frame and then vanished. Home now also waits for fresh tenants (`useApi` returns `restored`).
- ✅ Signed-out Welcome on desktop had CLS of 0.15–0.25 (the app frame jumped from 720px to full width). The splash now spans the window when there's no saved session. Warm starts measure 0 for every role.
- ✅ 280px overflow fixed: `.stack`/`.stack-group` grids use `minmax(0,1fr)`, and the Rent calendar totals stack below 360px.
- ✅ The static host now shows "pOS isn't connected yet": `api-offline.json` carries `code: backend_unavailable`. The brand eyebrow became "Server".
- ✅ Checked in the browser: offline→online recovery of lazy screens, Back fallback on direct opens, scroll restore after Back and per tab, and the Home refresh InlineErrors plus Retry.

### Session 2026-12-18 (4): layout-shift and hit-area fixes

1. ✅ More screen backup note (CLS 0.13 at 280px): `/api/backup/status` is now part of the launch snapshot (`SNAPSHOT_KEYS` in `src/lib/sync/launch.ts`), so warm launches draw the "back up now" note in the first frame.
2. ✅ Owner Statements `.stats` block (CLS 0.12 at 768px): while a statement loads, `PreviewSkeleton` draws the same frame (section title, four stat cards, PDF button) with text-sized `.sk-inline` placeholders, so the numbers drop in without moving the page.
3. ✅ Cold first sign-in on desktop (CLS ≈ 0.21): the frame's next shape (wide Welcome, rail, centred onboarding) can't be known while `/me` is pending. `AppFrame` in `src/App.tsx` rebuilds the `.app` element once the session stops loading, and a new element isn't counted as a layout shift. Screens that never wait on the session (`/pay/…`, legal, What's new) are left alone, so they aren't remounted.
4. ✅ Small hit areas: the hidden checkbox inside `.switch` kept its native ~13px box. It now covers the whole switch and is at least 44px tall (`system/components.css`, touch-target section). Every `Toggle` uses it, including the Settings sound/gesture switches and the Automations feature switches.
5. ✅ `npm run format:check` passes again. 16 files had drifted from Prettier style; they were reformatted, with no code changes.
6. ⬜ Not run this session: the confirming browser crawl and the 4x-CPU performance pass. All the changes above were checked by reading the code only.

### Remaining

1. Re-run the crawl to confirm session (4): More at 280px, Statements at 768px, cold first sign-in on desktop (sign in through an email link on a device with no saved session; target CLS < 0.1), and the switch hit areas (≥44px tall).
2. 4x-CPU performance pass (`/tmp/pw/perf.mjs` pattern: LCP, TBT, tab-tap latency), then close item 35 with the screen composition review.
3. Statements still adds the "No landlord PAN" banner and the month list after loading. Both sit below the stats, so they shouldn't count toward CLS, but check them in the crawl.

### Session 2026-12-18 (5): confirming crawl

- ✅ Typecheck fixed (lazy `Legal` screen takes a `kind` prop); typecheck and 395 tests pass in a scratch copy.
- ✅ Confirmed in Chromium against the local demo: More at 280px and Statements at 280/390/768px have CLS 0 (light and dark); a cold email-link sign-in on desktop/tablet has CLS 0; every switch input is ≥44px tall.
- ✅ New password / Onboarding split layout on ≥768px: the right column now centres as a group next to the title card (it was pinned top-right with the title floating below).
- ⬜ Onboarding on a cold first sign-in at desktop width still shifts the `.app` frame (CLS 0.22 at 1280px, 0.04 at 820px). Pre-existing; next fix.
- ⬜ 4x-CPU performance pass and composition review (item 35) not run.
