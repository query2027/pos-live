import type { Page, Route } from "@playwright/test";
import { test, expect, type Pos } from "./support/fixtures.ts";
import { ONBOARDING_COPY, onboardingProblems } from "../../src/lib/onboarding.ts";

const name = (page: Page) => page.getByLabel("Name");
const phone = (page: Page) => page.getByLabel("Phone");
const upi = (page: Page) => page.getByLabel("UPI ID");
const submit = (page: Page) => page.locator('button[type="submit"]');
const home = (page: Page) => page.getByRole("heading", { name: /^Good morning, Priya/ });

async function open(page: Page, pos: Pos) {
  const who = await pos.asNewUser();
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Set up your workspace" })).toBeVisible();
  return who;
}

async function watchOnboard(page: Page, opts: { hold?: boolean } = {}) {
  const calls: Route[] = [];
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/onboard", async (route) => {
    calls.push(route);
    if (opts.hold) await held;
    await route.fallback();
  });
  return { count: () => calls.length, release };
}

test.describe("first-run setup", () => {
  test("the name is required, and the note sits under the field with focus on it", async ({ page, pos }) => {
    await open(page, pos);
    const onboard = await watchOnboard(page);
    await name(page).fill("   ");
    await submit(page).click();
    await expect(name(page)).toBeFocused();
    await expect(name(page)).toHaveAttribute("aria-invalid", "true");
    await expect(name(page)).toHaveAccessibleDescription(ONBOARDING_COPY.nameMissing);
    expect(onboard.count()).toBe(0);

    await name(page).fill("Priya Nair");
    await expect(name(page)).not.toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(ONBOARDING_COPY.nameMissing)).toHaveCount(0);
  });

  test("every invalid field gets its own note, and focus goes to the first one", async ({ page, pos }) => {
    await open(page, pos);
    const onboard = await watchOnboard(page);
    const values = { fullName: "Priya Nair", phone: "12345", upiId: "priya-at-bank" };
    const expected = onboardingProblems(values);
    expect(expected.name).toBeUndefined();
    expect(expected.phone).toBeTruthy();
    expect(expected.upi).toBeTruthy();

    await name(page).fill(values.fullName);
    await phone(page).fill(values.phone);
    await upi(page).fill(values.upiId);
    await submit(page).click();
    await expect(phone(page)).toBeFocused();
    await expect(phone(page)).toHaveAttribute("aria-invalid", "true");
    await expect(phone(page)).toHaveAccessibleDescription(expected.phone!);
    await expect(upi(page)).toHaveAttribute("aria-invalid", "true");
    await expect(upi(page)).toHaveAccessibleDescription(expected.upi!);
    await expect(name(page)).not.toHaveAttribute("aria-invalid", "true");
    expect(onboard.count()).toBe(0);

    const two = onboardingProblems({ ...values, phone: "98450 12345 / 98450 54321" });
    expect(two.phone).not.toBe(expected.phone);
    await phone(page).fill("98450 12345 / 98450 54321");
    await submit(page).click();
    await expect(phone(page)).toHaveAccessibleDescription(two.phone!);
    await expect(upi(page)).toHaveAccessibleDescription(expected.upi!);
  });

  test("an empty phone and UPI ID are fine, and the workspace starts empty when asked", async ({ page, pos }) => {
    await open(page, pos);
    expect(onboardingProblems({ fullName: "Priya Nair", phone: "", upiId: "" })).toEqual({});
    await name(page).fill("Priya Nair");
    await page.getByRole("button", { name: /Start empty/ }).click();
    await expect(page.getByRole("button", { name: /Start empty/ })).toHaveAttribute("aria-pressed", "true");
    await submit(page).click();
    await expect(home(page)).toBeVisible();
    const [profile] = await pos.backend.sql<{ phone: string; upi_id: string }[]>`select phone, upi_id from profiles where id = 'u_e2e_new'`;
    expect(profile).toEqual({ phone: "", upi_id: "" });
    const [{ n }] = await pos.backend.sql<{ n: number }[]>`select count(*)::int as n from properties where owner_id = 'u_e2e_new'`;
    expect(n).toBe(0);
  });

  test("valid details set up the sample workspace and open Home", async ({ page, pos }) => {
    await open(page, pos);
    await name(page).fill("  Priya   Nair ");
    await phone(page).fill("098450 12345");
    await upi(page).fill("Priya@OKHDFCBANK");
    await submit(page).click();
    await expect(home(page)).toBeVisible();
    const [profile] = await pos.backend.sql<
      { full_name: string; phone: string; upi_id: string }[]
    >`select full_name, phone, upi_id from profiles where id = 'u_e2e_new'`;
    expect(profile).toEqual({ full_name: "Priya Nair", phone: "+919845012345", upi_id: "priya@okhdfcbank" });
    const [{ n }] = await pos.backend.sql<{ n: number }[]>`select count(*)::int as n from properties where owner_id = 'u_e2e_new'`;
    expect(n).toBeGreaterThan(0);
  });

  test("offline, the button says so and nothing is sent; back online it works", async ({ page, pos }) => {
    await open(page, pos);
    const onboard = await watchOnboard(page);
    await name(page).fill("Priya Nair");
    await page.context().setOffline(true);
    await expect(submit(page)).toHaveText("You're offline");
    await expect(submit(page)).toBeDisabled();
    await name(page).press("Enter");
    expect(onboard.count()).toBe(0);

    await page.context().setOffline(false);
    await expect(submit(page)).toHaveText("Continue");
    await submit(page).click();
    await expect(home(page)).toBeVisible();
    expect(onboard.count()).toBe(1);
  });

  test("a 409 (set up already, in another tab) just loads the workspace", async ({ page, pos }) => {
    const who = await open(page, pos);
    await pos.backend.must(who.token, "POST", "/api/onboard", { fullName: "Priya Nair", seed: false });
    await name(page).fill("Priya Nair");
    await submit(page).click();
    await expect(home(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("when the sample data can't be added, a toast says the workspace starts empty", async ({ page, pos }) => {
    const who = await open(page, pos);
    await page.route("**/api/onboard", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      expect(body.seed).toBe(true);
      await pos.backend.must(who.token, "POST", "/api/onboard", { ...body, seed: false });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, seeded: false }) });
    });
    await name(page).fill("Priya Nair");
    await submit(page).click();
    await expect(page.locator(".toast")).toContainText(ONBOARDING_COPY.sampleFailed);
    await expect(home(page)).toBeVisible();
  });

  test("a double submit sends one request", async ({ page, pos }) => {
    await open(page, pos);
    const onboard = await watchOnboard(page, { hold: true });
    await name(page).fill("Priya Nair");
    await page.evaluate(() => {
      const form = document.querySelector("form")!;
      form.requestSubmit();
      form.requestSubmit();
    });
    await expect(submit(page)).toBeDisabled();
    await expect(submit(page)).toHaveAttribute("aria-busy", "true");
    await submit(page).click({ force: true });
    expect(onboard.count()).toBe(1);
    onboard.release();
    await expect(home(page)).toBeVisible();
    expect(onboard.count()).toBe(1);
  });

  test("the Privacy policy and Terms of use links open and come back", async ({ page, pos }) => {
    await open(page, pos);
    const legal = page.getByRole("navigation", { name: "Legal" });
    await legal.getByRole("link", { name: "Privacy policy" }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole("heading", { level: 1, name: "Privacy policy" })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Set up your workspace" })).toBeVisible();
    await legal.getByRole("link", { name: "Terms of use" }).click();
    await expect(page).toHaveURL(/\/terms$/);
    await expect(page.getByRole("heading", { level: 1, name: "Terms of use" })).toBeVisible();
  });
});
