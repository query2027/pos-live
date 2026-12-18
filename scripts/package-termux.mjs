import { build } from "esbuild";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const out = join(root, "release", `pos-v${pkg.version}-termux`);

if (!existsSync(join(root, "dist/index.html"))) throw new Error("dist/ is missing. Run `npm run build` first.");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

await build({
  entryPoints: [join(root, "server/node/index.ts")],
  outfile: join(out, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  minify: true,
  legalComments: "none",
  banner: { js: 'import { createRequire as __cr } from "node:module"; const require = __cr(import.meta.url);' },
  logLevel: "warning",
});

cpSync(join(root, "dist"), join(out, "dist"), { recursive: true });
for (const f of ["pglite.wasm", "pglite.data", "initdb.wasm"]) copyFileSync(join(root, "node_modules/@electric-sql/pglite/dist", f), join(out, f));
cpSync(join(root, "drizzle"), join(out, "drizzle"), { recursive: true, filter: (src) => !src.endsWith("snapshot.json") && !src.endsWith("drizzle.config.ts") });
writeFileSync(
  join(out, "package.json"),
  JSON.stringify(
    { name: "pos-termux", version: pkg.version, private: true, type: "module", engines: pkg.engines, scripts: { start: "node server.mjs" } },
    null,
    2,
  ) + "\n",
);
copyFileSync(join(root, ".env.example"), join(out, ".env.example"));
copyFileSync(join(root, "scripts/termux-start.sh"), join(out, "start.sh"));
chmodSync(join(out, "start.sh"), 0o755);
console.log(`Built ${out}`);
