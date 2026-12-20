import { test, expect } from "./support/fixtures.ts";

test.describe("tenant", () => {
  test("the pay sheet shows the UPI payment and sends “I have paid” to the owner", async ({ page, pos }) => {
    await pos.asTenant();
    await page.goto("/");
    await page.getByRole("button", { name: /^Pay ₹15,859/ }).click();
    const sheet = page.getByRole("dialog", { name: "Pay rent" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText("How much are you paying?")).toBeVisible();
    await sheet.getByRole("button", { name: "I have paid" }).first().click();
    await expect(page.getByRole("dialog", { name: "I have paid" })).toBeVisible();
    await page.getByRole("button", { name: "Send to Asha" }).click();
    await expect(page.getByRole("dialog", { name: "Sent" })).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByText("Waiting for Asha to confirm").first()).toBeVisible();
    const rows = await pos.backend.sql`select status from payments where status = 'pending' and recorded_by = 'u_e2e_tenant'`;
    expect(rows.length).toBe(1);
  });
});
