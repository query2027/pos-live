import type { Page } from "@playwright/test";
import { test, expect, type Pos } from "./support/fixtures.ts";

const submit = (page: Page) => page.locator('button[type="submit"]');
const password = (page: Page) => page.getByLabel("Password", { exact: true });
const alert = (page: Page) => page.getByRole("alert");

async function linkedOwner(pos: Pos) {
  await pos.backend.owner();
  pos.auth.addAccount("asha@example.in", "correct-horse-9", { id: "u_e2e_owner" });
  await pos.backend.sql`update users set auth_id = 'supabase:u_e2e_owner' where id = 'u_e2e_owner'`;
}

async function startSignUp(page: Page, email: string, pw = "a-long-password-1") {
  await page.goto("/");
  await page.getByRole("button", { name: "Create account" }).first().click();
  await page.getByLabel("Name").fill("Priya Nair");
  await page.getByLabel("Email").fill(email);
  await password(page).fill(pw);
  await submit(page).click();
}

test.describe("sign in", () => {
  test("an existing owner signs in with email and password", async ({ page, pos }) => {
    await linkedOwner(pos);
    await page.goto("/");
    await page.getByLabel("Email").fill("asha@example.in");
    await password(page).fill("correct-horse-9");
    await submit(page).click();
    await expect(page.getByRole("heading", { name: "Good morning, Asha" })).toBeVisible();
  });

  test("a new owner creates an account and is asked to confirm their email", async ({ page, pos }) => {
    await startSignUp(page, "priya@example.in");
    await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
    expect(pos.auth.count("signup")).toBe(1);
  });

  test("forgot password sends a reset link without saying whether the account exists", async ({ page, pos }) => {
    await page.goto("/");
    await page.getByLabel("Email").fill("someone@example.in");
    await page.getByRole("button", { name: "Forgot password?" }).click();
    await expect(page.getByText("If someone@example.in has a pOS account, we've sent it a link to choose a new password.")).toBeVisible();
    expect(pos.auth.count("recover")).toBe(1);
  });

  test("a wrong password says so plainly, marks the password field and keeps provider text off the screen", async ({ page, pos }) => {
    await linkedOwner(pos);
    await page.goto("/");
    await page.getByLabel("Email").fill("asha@example.in");
    await password(page).fill("not-my-password");
    await submit(page).click();
    await expect(alert(page)).toContainText("That email and password don't match. Check them and try again, or reset your password.");
    await expect(password(page)).toBeFocused();
    await expect(password(page)).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText("Invalid login credentials")).toHaveCount(0);
  });

  test("a password the provider calls weak is explained at the password field", async ({ page, pos }) => {
    pos.auth.failNext("signup", { status: 422, code: "weak_password" });
    await startSignUp(page, "priya@example.in", "passwordpassword");
    await expect(alert(page)).toContainText("Choose a stronger password: 8 or more characters that aren't easy to guess.");
    await expect(password(page)).toBeFocused();
    await expect(page.getByText(/Raw provider text/)).toHaveCount(0);
  });

  test("an email that already has an account offers Sign in instead", async ({ page, pos }) => {
    pos.auth.addAccount("asha@example.in", "correct-horse-9");
    await startSignUp(page, "asha@example.in");
    await expect(alert(page)).toContainText("This email already has a pOS account.");
    await page.getByRole("button", { name: "Sign in instead" }).click();
    await expect(submit(page)).toHaveText("Sign in");
    await expect(password(page)).toBeFocused();
    await expect(password(page)).toHaveValue("");
    await expect(page.getByLabel("Email")).toHaveValue("asha@example.in");
  });

  test("Resend waits out its cooldown, then sends another email", async ({ page, pos }) => {
    await startSignUp(page, "priya@example.in");
    const resend = page.getByRole("button", { name: /^Resend/ });
    await expect(resend).toBeDisabled();
    await expect(resend).toHaveText(/Resend in 1:00|Resend in 0:5\d/);
    await page.clock.fastForward(61_000);
    await expect(resend).toHaveText("Resend email");
    await resend.click();
    await expect(page.getByText("We sent another email")).toBeVisible();
    expect(pos.auth.count("resend")).toBe(1);
    await expect(resend).toBeDisabled();
  });

  test("a rate limit disables the button with a countdown", async ({ page, pos }) => {
    await linkedOwner(pos);
    pos.auth.failNext("signin", { status: 429, code: "over_request_rate_limit" });
    await page.goto("/");
    await page.getByLabel("Email").fill("asha@example.in");
    await password(page).fill("correct-horse-9");
    await submit(page).click();
    await expect(alert(page)).toContainText("Too many tries for now. Wait a minute, then try again.");
    await expect(submit(page)).toBeDisabled();
    await expect(submit(page)).toHaveText(/Try again in (1:00|0:5\d)/);
    await page.clock.fastForward(61_000);
    await expect(submit(page)).toHaveText("Sign in");
    await submit(page).click();
    await expect(page.getByRole("heading", { name: "Good morning, Asha" })).toBeVisible();
  });

  test("a dropped connection and being offline are told apart, and nothing is sent while offline", async ({ page, pos }) => {
    await linkedOwner(pos);
    pos.auth.dropNext("signin");
    await page.goto("/");
    await page.getByLabel("Email").fill("asha@example.in");
    await password(page).fill("correct-horse-9");
    await submit(page).click();
    await expect(alert(page)).toContainText("Couldn't reach pOS. Check your connection and try again.");

    await page.context().setOffline(true);
    await expect(alert(page)).toContainText("You're offline. Connect to the internet, then try again.");
    await expect(submit(page)).toBeDisabled();
    await expect(submit(page)).toHaveText("You're offline");
    const before = pos.auth.count("signin");

    await page.context().setOffline(false);
    await expect(submit(page)).toHaveText("Sign in");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "Good morning, Asha" })).toBeVisible();
    expect(pos.auth.count("signin")).toBe(before + 1);
  });

  test("an expired reset link explains itself and offers a new one in place", async ({ page, pos }) => {
    await page.goto("/?reset=expired");
    await expect(page.getByText("This link has expired or has already been used. We can send you a new one.")).toBeVisible();
    await page.getByLabel("Email").fill("asha@example.in");
    await submit(page).click();
    await expect(page.getByText("If asha@example.in has a pOS account, a new link is on its way.")).toBeVisible();
    expect(pos.auth.count("recover")).toBe(1);
    await expect(page).not.toHaveURL(/reset=/);
  });
});

test.describe("invite PIN", () => {
  test("a wrong PIN is explained under the PIN box with the tries left", async ({ page, pos }) => {
    const owner = await pos.backend.owner();
    const inv = await pos.backend.must<{ token: string; pin: string }>(owner.token, "POST", "/api/invites", { role: "staff", name: "Ravi Kumar" });
    const wrong = inv.pin === "000000" ? "111111" : "000000";
    await page.goto(`/join/${inv.token}`);
    const pin = page.getByLabel("6-digit PIN");
    await pin.fill(wrong);
    await submit(page).click();
    await expect(page.getByText("That PIN doesn't match. 4 tries left.")).toBeVisible();
    await expect(pin).toBeFocused();
    await expect(pin).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByText(/That PIN is incorrect/)).toHaveCount(0);

    await pin.fill(inv.pin);
    await expect(pin).not.toHaveAttribute("aria-invalid", "true");
    await submit(page).click();
    await expect(page.getByText("PIN accepted. Now create your account, or sign in if you already have one.")).toBeVisible();
  });
});
