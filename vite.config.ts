import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

function publicOrigin(): string | null {
  try {
    return process.env.APP_URL?.trim() ? new URL(process.env.APP_URL.trim()).origin : null;
  } catch {
    return null;
  }
}

const absoluteShareImage = (): Plugin => ({
  name: "pos-absolute-og-image",
  apply: "build",
  transformIndexHtml(html) {
    const origin = publicOrigin();
    if (!origin) return html;
    return html.replace(
      /(<meta\s+property="og:image"\s+content=")(\/[^"]*)("\s*\/?>)/,
      (_m, a: string, path: string, b: string) => `${a}${origin}${path}${b}\n    <meta property="og:url" content="${origin}/" />`,
    );
  },
});

const pinSupabaseOrigin = (): Plugin => {
  let file = "";
  return {
    name: "pos-pin-supabase-origin",
    apply: "build",
    configResolved(config) {
      file = resolve(config.root, config.build.outDir, "_headers");
    },
    closeBundle() {
      const url = process.env.SUPABASE_URL?.trim();
      if (!url || !URL.canParse(url) || !existsSync(file)) return;
      writeFileSync(file, readFileSync(file, "utf8").replace("https://*.supabase.co", new URL(url).origin));
    },
  };
};

const icon = (src: string, sizes: string, purpose: string, type = "image/png") => ({ src, sizes, type, purpose });
const shortcut = (name: string, short_name: string, url: string) => ({
  name,
  short_name,
  url,
  icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
});

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    tailwindcss(),
    absoluteShareImage(),
    pinSupabaseOrigin(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      includeAssets: ["favicon.ico", "icons/*.svg", "icons/apple-touch-icon.png", "theme-boot.js"],
      manifest: {
        id: "/",
        name: "pOS",
        short_name: "pOS",
        description: "The property operating system: rent, tenants, UPI payments, repairs and receipts for property owners, staff and tenants.",
        lang: "en-IN",
        dir: "ltr",
        start_url: "/?source=pwa",
        scope: "/",
        display: "standalone",
        display_override: ["window-controls-overlay", "fullscreen", "standalone"],
        orientation: "any",
        background_color: "#f2f2f2",
        theme_color: "#f2f2f2",
        categories: ["finance", "productivity", "business"],
        icons: [
          icon("/icons/icon-192.png", "192x192", "any"),
          icon("/icons/icon-512.png", "512x512", "any"),
          icon("/icons/maskable-192.png", "192x192", "maskable"),
          icon("/icons/maskable-512.png", "512x512", "maskable"),
          icon("/icons/monochrome-512.png", "512x512", "monochrome"),
          icon("/icons/icon.svg", "any", "any", "image/svg+xml"),
        ],
        shortcuts: [shortcut("Scan with AI", "Scan", "/scan"), shortcut("Share payment QR", "Share QR", "/?share=qr"), shortcut("Rent", "Rent", "/rent")],
        share_target: {
          action: "/share-target",
          method: "POST",
          enctype: "multipart/form-data",
          params: { title: "title", text: "text", files: [{ name: "file", accept: ["image/*"] }] },
        },
      },
      workbox: {
        importScripts: ["/sw/handlers.js"],
        globPatterns: ["**/*.{js,css,html,svg,png,webp,ico,woff2,webmanifest}"],
        globIgnores: ["img/og*.jpg", "sw/**", "**/noto-sans-devanagari-*.woff2"],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /\/assets\/noto-sans-devanagari-[^/]*\.woff2$/.test(url.pathname),
            handler: "CacheFirst",
            options: { cacheName: "pos-fonts", expiration: { maxEntries: 4 } },
          },
        ],
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api\//, /^\/share-target/],
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": { target: process.env.API_URL || "http://localhost:8787", changeOrigin: false },
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [{ name: "react", test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/ }],
        },
      },
    },
  },
});
