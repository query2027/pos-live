# Brand tiles

Rounded-square tiles for Google Pay, PhonePe, Paytm, BHIM, UPI, WhatsApp and Call.

- `*.svg`: vector originals (96 x 96 viewBox). The same artwork is inlined in `src/components/brandIcons.tsx`.
- `png/*-512.png`: raster copies for places that cannot use SVG (WhatsApp share cards, emails, PDFs).

These are simplified redraws made for this app. They are not the vendors' official files.
Google Pay, PhonePe, Paytm, BHIM, UPI and WhatsApp are trademarks of their owners. Before a public launch,
swap in the official assets from each brand's guidelines (same file names and the same 96 x 96 tile will drop straight in).

Illustration sources live in `design/art-src/`; the exported WebP files are in `public/img/art/`.
The `paid` and `upi-pay` illustrations embed these same tiles. If you swap a tile, update those two SVGs too and re-export (see `design/art-src/README.md`).
