import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { test, expect } from "./support/fixtures.ts";
import { BINDINGS } from "./support/backend.ts";
import { setBindings } from "../../server/core/util.ts";
import { markAiBusy, resetAiBusy } from "../../server/core/ai.ts";

const PHOTO = { name: "scan.png", mimeType: "image/png", buffer: readFileSync(new URL("../../public/icons/icon-512.png", import.meta.url)) };

test.beforeEach(({ pos: _pos }) => {
  setBindings({ ...BINDINGS, GROQ_API_KEY: "e2e-not-a-real-key" });
  markAiBusy(60_000);
});
test.afterEach(() => resetAiBusy());

const filePicker = (page: Page) => page.locator('input[type="file"]').first();

test("a payment screenshot scan says the reader is busy and keeps manual entry", async ({ page, pos }) => {
  await pos.asOwner();
  await page.goto("/scan");
  await filePicker(page).setInputFiles(PHOTO);
  await expect(page.getByText("The screenshot reader is busy right now. Fill in the details yourself.")).toBeVisible();
});

test("a bill scan says the reader is busy and leaves the expense form to fill in", async ({ page, pos }) => {
  await pos.asOwner();
  await page.goto("/expenses");
  await page.getByRole("button", { name: "Add expense" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.locator('input[type="file"]').setInputFiles(PHOTO);
  await expect(sheet.getByText("The bill reader is busy right now. Fill in the details yourself.")).toBeVisible();
  await expect(sheet.getByLabel("Amount")).toBeEditable();
});

test("a meter scan says the reader is busy and asks for the number", async ({ page, pos }) => {
  await pos.asOwner();
  await page.goto("/more/meters");
  await page.getByRole("button", { name: "Scan a meter" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.locator('input[type="file"]').setInputFiles(PHOTO);
  await expect(sheet.getByText("The photo reader is busy right now. Type the number from the meter.")).toBeVisible();
});
