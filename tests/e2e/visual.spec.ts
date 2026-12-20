import { existsSync } from "node:fs";
import type { Page, TestInfo } from "@playwright/test";
import { test, expect, type Pos } from "./support/fixtures.ts";

const VIEWPORTS = [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 800 },
] as const;
const SCHEMES = ["light", "dark"] as const;

const SCREENS: { name: string; path: string; as?: (pos: Pos) => Promise<unknown>; ready: (page: Page) => Promise<void> }[] = [
  {
    name: "welcome",
    path: "/",
    ready: async (page) => {
      await expect(page.locator('button[type="submit"]')).toBeVisible();
    },
  },
  {
    name: "owner-home",
    path: "/",
    as: (pos) => pos.asOwner(),
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: "Good morning, Asha" })).toBeVisible();
    },
  },
  {
    name: "owner-rent",
    path: "/rent",
    as: (pos) => pos.asOwner(),
    ready: async (page) => {
      await expect(page.getByRole("button", { name: /Tenzin Dorjee/ }).first()).toBeVisible();
    },
  },
  {
    name: "tenant-home",
    path: "/",
    as: (pos) => pos.asTenant(),
    ready: async (page) => {
      await expect(page.getByRole("heading", { name: /^Good morning,/ })).toBeVisible();
    },
  },
];

function skipWithoutBaseline(testInfo: TestInfo, file: string) {
  const updating = testInfo.config.updateSnapshots === "all" || testInfo.config.updateSnapshots === "changed";
  test.skip(!updating && !existsSync(testInfo.snapshotPath(file)), `No baseline for ${file} yet. Generate it with npm run test:e2e:update.`);
}

for (const vp of VIEWPORTS) {
  for (const scheme of SCHEMES) {
    test.describe(`${vp.name} ${scheme}`, () => {
      test.use({ viewport: { width: vp.width, height: vp.height }, colorScheme: scheme });
      for (const screen of SCREENS) {
        const file = `${screen.name}-${vp.name}-${scheme}.png`;
        test(`${screen.name} matches its baseline`, async ({ page, pos }, testInfo) => {
          skipWithoutBaseline(testInfo, file);
          if (screen.as) await screen.as(pos);
          await page.goto(screen.path);
          await screen.ready(page);
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(file, { fullPage: true });
        });
      }
    });
  }
}
