import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { test, expect, type Pos } from "./support/fixtures.ts";
import type { Person } from "./support/backend.ts";

const toast = (page: Page) => page.locator(".toast");
const confirmDialog = (page: Page) => page.getByRole("alertdialog");

async function signIn(page: Page, who: Person) {
  await page.context().addCookies([{ name: "pos_session", value: who.token, domain: "localhost", path: "/" }]);
  await page.addInitScript((id) => localStorage.setItem("pos.tour.v1", JSON.stringify([id])), who.id);
}

async function staffOf(pos: Pos, owner: Person): Promise<Person> {
  const inv = await pos.backend.must<{ token: string; pin: string }>(owner.token, "POST", "/api/invites", { role: "staff", name: "Ravi Kumar" });
  const staff = await pos.backend.person("u_e2e_staff", "ravi@example.in", "Ravi Kumar");
  await pos.backend.must(staff.token, "POST", `/api/invites/${inv.token}/claim`, { pin: inv.pin });
  return staff;
}

async function downloadFromSettings(page: Page) {
  await page.goto("/settings");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Download my data/ }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("pOS-my-data-2027-01-12.json");
  await expect(toast(page)).toContainText("Your data is downloaded");
  return JSON.parse(await readFile((await file.path())!, "utf8")) as Record<string, any>;
}

test.describe("Download my data", () => {
  test("a tenant gets their own profile and rent records", async ({ page, pos }) => {
    const tenant = await pos.asTenant();
    const doc = await downloadFromSettings(page);
    expect(doc.kind).toBe("personal-data");
    expect(doc.role).toBe("tenant");
    expect(doc.profile.fullName).toBe(tenant.tenantName);
    expect(doc.tenant.charges.length).toBeGreaterThan(0);
    expect(doc.workspace).toBeUndefined();
  });

  test("an owner also gets the workspace backup", async ({ page, pos }) => {
    await pos.asOwner();
    const doc = await downloadFromSettings(page);
    expect(doc.role).toBe("owner");
    expect(doc.workspace).toBeTruthy();
  });

  test("staff can download theirs too", async ({ page, pos }) => {
    const owner = await pos.backend.owner();
    await signIn(page, await staffOf(pos, owner));
    const doc = await downloadFromSettings(page);
    expect(doc.role).toBe("staff");
    expect(doc.staff).toBeTruthy();
  });
});

test.describe("Delete account", () => {
  test("owners find it in Settings → Privacy & security, as the server's message says", async ({ page, pos }) => {
    await pos.asOwner();
    await page.goto("/settings");
    const privacy = page.locator("section", { has: page.getByRole("heading", { name: "Privacy & security" }) });
    await privacy.getByRole("button", { name: /^Delete account/ }).click();
    await expect(page).toHaveURL(/\/settings\/delete-account$/);
    await expect(page.getByRole("heading", { name: "Delete account", level: 1 })).toBeVisible();
  });

  test("an owner types DELETE, confirms, sees the date and can keep the workspace", async ({ page, pos }) => {
    const owner = await pos.asOwner();
    await pos.backend.tenant(owner.token);
    await page.goto("/settings/delete-account");
    const go = page.getByRole("button", { name: "Delete my workspace" });
    await expect(go).toBeDisabled();
    await page.getByLabel("Type DELETE to confirm").fill("delete");
    await expect(go).toBeEnabled();
    await go.click();
    await expect(confirmDialog(page)).toContainText("pOS deletes it in 14 days. Until then you can cancel from this screen.");
    await confirmDialog(page).getByRole("button", { name: "Delete" }).click();
    await expect(toast(page)).toContainText("Deletion scheduled");
    await expect(page.getByText("Your workspace and everything in it will be deleted on 26 Jan 2027.")).toBeVisible();
    const told = await pos.backend.sql<{ title: string }[]>`select title from notifications where recipient_id = 'u_e2e_tenant'`;
    expect(told.map((n) => n.title)).toContain("This pOS workspace is closing");

    await page.getByRole("button", { name: "Keep my workspace" }).click();
    await expect(toast(page)).toContainText("Your workspace is staying open");
    await expect(page.getByRole("button", { name: "Delete my workspace" })).toBeVisible();
    expect(await pos.backend.sql`select user_id from account_deletions`).toEqual([]);
  });

  test("a tenant asks the owner, sees it waiting and can cancel", async ({ page, pos }) => {
    await pos.asTenant();
    await page.goto("/settings/delete-account");
    await page.getByLabel("Reason (optional)").fill("Moved out to Pune");
    await page.getByRole("button", { name: "Ask to delete my account" }).click();
    await expect(confirmDialog(page)).toContainText("When they approve, you're signed out everywhere and can't undo it.");
    await confirmDialog(page).getByRole("button", { name: "Send to owner" }).click();
    await expect(toast(page)).toContainText("Request sent to your owner");
    await expect(page.getByText("You asked on 12 Jan 2027. Your owner hasn't answered yet.")).toBeVisible();

    await page.getByRole("button", { name: "Cancel request" }).click();
    await expect(toast(page)).toContainText("Request cancelled");
    await expect(page.getByRole("button", { name: "Ask to delete my account" })).toBeVisible();
  });

  test("a staff member's request, declined with a reason, shows on their screen", async ({ page, pos }) => {
    const owner = await pos.backend.owner();
    const staff = await staffOf(pos, owner);
    const r = await pos.backend.must(staff.token, "POST", "/api/account/deletion", {});
    await pos.backend.must(owner.token, "POST", `/api/deletion-requests/${r.request.id}/decline`, { note: "Hand back the keys first" });
    await signIn(page, staff);
    await page.goto("/settings/delete-account");
    await expect(page.getByText("Your owner declined your last request on 12 Jan 2027. Their reason is in your notifications.")).toBeVisible();
    await expect(page.getByText("Your owner keeps repair, expense and meter records, so they stay with your owner under “Former staff member”.")).toBeVisible();
  });
});

test.describe("Account deletion requests", () => {
  async function withRequests(pos: Pos) {
    const owner = await pos.asOwner();
    const tenant = await pos.backend.tenant(owner.token);
    const staff = await staffOf(pos, owner);
    await pos.backend.must(tenant.token, "POST", "/api/account/deletion", { reason: "Moved out to Pune" });
    await pos.backend.must(staff.token, "POST", "/api/account/deletion", {});
    return { owner, tenant, staff };
  }

  test("the owner finds it under More", async ({ page, pos }) => {
    await withRequests(pos);
    await page.goto("/more");
    await page.getByRole("button", { name: /^Account deletion requests/ }).click();
    await expect(page.getByRole("heading", { name: "Account deletion requests", level: 1 })).toBeVisible();
    await expect(page.getByText("“Moved out to Pune”")).toBeVisible();
  });

  test("declining needs a reason, which reaches the person", async ({ page, pos }) => {
    await withRequests(pos);
    await page.goto("/more/deletion-requests");
    const row = page.locator(".row", { hasText: "Ravi Kumar" });
    await row.getByRole("button", { name: "Decline" }).click();
    const sheet = page.getByRole("dialog", { name: "Decline request" });
    await sheet.getByRole("button", { name: "Send" }).last().click();
    await expect(sheet.getByRole("alert")).toContainText("Say why, so they know what to do next.");
    await sheet.getByLabel("Reason").fill("Hand back the keys first");
    await sheet.getByRole("button", { name: "Send" }).last().click();
    await expect(toast(page)).toContainText("Request declined");
    await expect(page.locator(".row", { hasText: "Ravi Kumar" })).toContainText("Declined");
    const told = await pos.backend.sql<{ body: string }[]>`select body from notifications where recipient_id = 'u_e2e_staff'`;
    expect(told.map((n) => n.body)).toContain("Asha Rao: Hand back the keys first");
  });

  test("approving deletes the account and keeps the row as “Former tenant”", async ({ page, pos }) => {
    const { tenant } = await withRequests(pos);
    await page.goto("/more/deletion-requests");
    const row = page.locator(".row", { hasText: tenant.tenantName });
    await row.getByRole("button", { name: "Delete account" }).click();
    await expect(confirmDialog(page)).toContainText(`Delete ${tenant.tenantName}'s account?`);
    await confirmDialog(page).getByRole("button", { name: "Delete" }).click();
    await expect(toast(page)).toContainText("Account deleted");
    const answered = page.locator("section", { has: page.getByRole("heading", { name: "Answered" }) });
    await expect(answered.locator(".row", { hasText: "Former tenant" })).toContainText("Deleted");
    expect(await pos.backend.sql`select id from users where id = 'u_e2e_tenant'`).toEqual([]);
    expect(pos.backend.removedSignIns).toEqual(["u_e2e_tenant"]);
    expect(await pos.backend.sql`select user_id from account_deletions`).toEqual([]);
  });
});

test.describe("Send feedback", () => {
  test("an empty message is refused; a sent one is stored without contact details", async ({ page, pos }) => {
    await pos.asTenant();
    await page.goto("/settings");
    await page.getByRole("button", { name: /^Send feedback/ }).click();
    const sheet = page.getByRole("dialog", { name: "Send feedback" });
    await sheet.getByRole("button", { name: "Send" }).last().click();
    await expect(sheet.getByRole("alert")).toContainText("Write a few words first.");
    await sheet.getByLabel("Your feedback").fill("The pay button froze. Call me on 98450 12345 or mail priya@example.in");
    await expect(sheet.getByRole("alert")).toHaveCount(1);
    await sheet.getByRole("button", { name: "Send" }).last().click();
    await expect(toast(page)).toContainText("Thanks, your feedback was sent");
    await expect(sheet).toHaveCount(0);
    const [row] = await pos.backend.sql<{ message: string; role: string }[]>`select message, role from feedback`;
    expect(row.role).toBe("tenant");
    expect(row.message).toBe("The pay button froze. Call me on [number] or mail [email]");
  });
});
