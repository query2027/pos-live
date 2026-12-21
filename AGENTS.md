# Agent notes

- `src/screens/<role>/` holds the screens for each role: owner, tenant, staff, auth, public, shared and tools. `src/components/kit.tsx` holds the shared UI pieces.
- Styles live in `src/styles`. `app.css` imports `global.css` (large; contains the base desktop rules) followed by `system/*.css`, all in the `components` layer. `wide.css` is imported last and holds the refinements for 1680px+ monitors. Welcome-page styles are in `welcome.css`, and its wide-screen block sits at the end of that file.
- Desktop layout is driven by the CSS variables `--col` (content width), `--side-w` (sidebar width) and `--dock-w` (docked side panel width). Docked sheets and the FAB position themselves from `--col`, so change it through those variables.
- Don't nest `:has()` inside `:has()`. Browsers drop the whole rule.
- The app switches itself to `data-perf="lite"` on low-core machines, including headless Chrome. Set `localStorage["pos.perf"]="full"` to see the animations.
- `tests/e2e/support` provides an in-process API plus a PGlite backend. It can be reused to screenshot signed-in screens with seeded data.
