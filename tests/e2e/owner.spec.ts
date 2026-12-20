import { test, expect } from "./support/fixtures.ts";

test.describe("owner", () => {
  test("Home greets the owner and shows this month's rent", async ({ page, pos }) => {
    await pos.asOwner();
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Good morning, Asha" })).toBeVisible();
    await expect(page.getByText("January rent collected")).toBeVisible();
    await expect(page.getByRole("link", { name: /^Rent/ }).first()).toBeVisible();
  });

  test("recording a payment marks the month paid and offers the receipt", async ({ page, pos }) => {
    await pos.asOwner();
    await page.goto("/rent");
    await page
      .getByRole("button", { name: /Tenzin Dorjee/ })
      .first()
      .click();
    const sheet = page.getByRole("dialog");
    await sheet.getByRole("button", { name: "Record payment" }).click();
    await expect(sheet.getByLabel("Amount")).toHaveValue("21426");
    await sheet.getByRole("button", { name: "Save", exact: true }).click();
    const toast = page.locator(".toast");
    await expect(toast).toContainText("Marked as paid");
    const download = page.waitForEvent("download");
    await toast.getByRole("button", { name: "Share receipt" }).click();
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
  });

  test("a receipt can be shared again from the payment list", async ({ page, pos }) => {
    await pos.asOwner();
    await page.goto("/rent");
    await page
      .getByRole("button", { name: /Ananya Raghavan/ })
      .first()
      .click();
    const sheet = page.getByRole("dialog");
    const download = page.waitForEvent("download");
    await sheet.getByRole("button", { name: "Share rent receipt" }).first().click();
    expect((await download).suggestedFilename()).toMatch(/^.+\.pdf$/);
    await expect(page.locator(".toast")).toContainText("Receipt downloaded");
  });
});
