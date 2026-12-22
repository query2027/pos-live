import { test, expect } from "./support/fixtures.ts";

test.describe("UI guard", () => {
  test("Remind all leaves out a tenant who already said they paid", async ({ page, pos }) => {
    await pos.asOwner();
    await page.goto("/rent?view=overdue");
    await page.getByRole("button", { name: "Remind all" }).click();
    const list = page.getByRole("dialog").locator("a.row");
    await expect(list.filter({ hasText: "Farhan Qureshi" })).toBeVisible();
    await expect(list.filter({ hasText: "Rohit Deshmukh" })).toHaveCount(0);
  });

  test("Home and Rent agree on how many tenants are overdue", async ({ page, pos }) => {
    await pos.asOwner();
    await page.goto("/");
    await expect(page.locator(".stat-btn", { hasText: "Overdue" }).locator(".v")).toHaveText("3");
    await page.goto("/rent");
    await expect(page.getByRole("button", { name: "Overdue · 3" })).toBeVisible();
  });

  test("Rent tiles line up, and amounts sit level with the tenant's picture", async ({ page, pos }) => {
    await pos.asOwner();
    await page.goto("/rent");
    await expect(page.locator(".list.dense .row", { hasText: "Tenzin Dorjee" })).toBeVisible();
    const tops = await page.locator(".summary-strip .k").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    const row = page.locator(".list.dense .row", { hasText: "Tenzin Dorjee" });
    const middle = (el: Element) => {
      const r = el.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const amount = await row.locator(".money").evaluate((el) => el.getBoundingClientRect().top);
    const pill = await row.locator(".pill").evaluate((el) => el.getBoundingClientRect().bottom);
    expect(Math.abs((amount + pill) / 2 - (await row.locator(".avatar").evaluate(middle)))).toBeLessThanOrEqual(2);
  });

  test("More finds a tool by its Hindi name", async ({ page, pos }) => {
    const owner = await pos.asOwner();
    await pos.backend.must(owner.token, "PATCH", "/api/profile", { locale: "hi" });
    await page.goto("/more");
    await page.getByRole("searchbox").fill("सेटिंग्स");
    await expect(page.locator(".list.icons .title", { hasText: "सेटिंग्स" }).first()).toBeVisible();
  });

  test("a late fee has its own line in the tenant's pay sheet", async ({ page, pos }) => {
    const tenant = await pos.asTenant();
    const home = await pos.backend.must(tenant.token, "GET", "/api/tenant/home");
    await page.route("**/api/tenant/home", (route) => {
      const [first, ...rest] = home.outstanding;
      const charged = { ...first, amount: first.amount + 500, balance: first.balance + 500, fees: 500 };
      return route.fulfill({ json: { ...home, outstanding: [charged, ...rest] } });
    });
    await page.goto("/");
    await page.getByRole("button", { name: /^Pay ₹16,359/ }).click();
    const sheet = page.getByRole("dialog", { name: "Pay rent" });
    await expect(sheet.locator(".breakdown .row", { hasText: "Late fee" })).toContainText("₹500");
    await expect(sheet.locator(".breakdown .row").first()).toContainText("₹14,500");
  });

  test("staff see only staff tabs and are sent home from owner pages", async ({ page, pos }) => {
    const owner = await pos.backend.owner();
    const invite = await pos.backend.must(owner.token, "POST", "/api/invites", { role: "staff", name: "Ravi Kumar" });
    const staff = await pos.backend.person("u_e2e_staff", "staff@example.in", "Ravi Kumar");
    await pos.backend.must(staff.token, "POST", `/api/invites/${invite.token}/claim`, { pin: invite.pin });
    await page.context().addCookies([{ name: "pos_session", value: staff.token, domain: "localhost", path: "/" }]);
    await page.addInitScript((id) => localStorage.setItem("pos.tour.v1", JSON.stringify([id])), staff.id);
    for (const path of ["/rent", "/more", "/more/reports", "/collect"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: "Today", level: 1 })).toBeVisible();
    }
    await expect(page.locator(".tab-list a")).toHaveCount(5);
    expect((await pos.backend.call(staff.token, "GET", "/api/ledger")).status).toBe(403);
  });

  test("the main screens never scroll sideways on a 320px phone", async ({ page, pos }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await pos.asOwner();
    for (const path of ["/", "/rent", "/tenants", "/more"]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), path).toBeLessThanOrEqual(0);
    }
  });
});
