# Illustration sources

Every file in `public/img/art/` is a 480 x 360 transparent WebP, shown at 240 x 180 by `<Empty art="…">` and the public pay-page notices (`artSrc()` in `src/components/kit.tsx`).

| Source                                                | Kind                             | Exported to                  |
| ----------------------------------------------------- | -------------------------------- | ---------------------------- |
| `paid.svg`, `upi-pay.svg`, `whatsapp.svg`, `call.svg` | Vector scenes                    | `public/img/art/<name>.webp` |
| `raster/*.jpg`                                        | 3D masters on white (1152 x 864) | `public/img/art/<name>.webp` |

The other illustrations (`calendar`, `rent`, `tenants` and so on) shipped as WebP only; no source files exist for them.

## Brand tiles

`paid.svg` and `upi-pay.svg` use the same Google Pay, PhonePe, Paytm, BHIM and UPI tiles as `public/img/brand/*.svg` and `src/components/brandIcons.tsx`, copied verbatim, so the art matches the pay buttons. If you replace a brand file with the vendor's official asset, paste it into the matching tile group in both SVGs and re-export.

## Exporting

```bash
npm i --no-save sharp
node scripts/export-art.mjs              # everything
node scripts/export-art.mjs paid upi-pay # only these
```

SVGs are rendered at 2x and downsampled. For raster masters, the white background touching the edge is removed; white areas inside the art (paper, cards) are kept. The art is then trimmed and centred with a 14 px margin.

## Where each illustration is used

| Art                 | Screen                                                                                       |
| ------------------- | -------------------------------------------------------------------------------------------- |
| `paid`              | Owner home "Nothing left to collect", Rent "Nothing here" (settled), pay link "Rent is paid" |
| `upi-pay`           | Rent → To confirm "Nothing to confirm"                                                       |
| `offline` / `error` | Every `ErrorState` (offline/network vs other errors), pay link / unit QR load errors         |
| `locked`            | Join "Too many wrong PINs", Scan unit "Not one of your units"                                |
| `statement`         | Match statement "No money received found"                                                    |
| `full-house`        | New tenant sheet "No vacant units"                                                           |
| `call`              | Tenant detail "Nothing more to show"                                                         |
| `waiting`           | Tenant home "No active tenancy", pay link "Waiting for owner to confirm"                     |
| `whatsapp`          | Not used on any screen yet; kept for a future reminders screen                               |
