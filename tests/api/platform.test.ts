import { after, before, beforeEach, test, describe } from "node:test";
import assert from "node:assert/strict";
import { startApp, type TestApp, setupWorkspace, type Client, startLocalPg } from "../helpers.ts";
import { setBindings, addMonths, monthOf, todayIST, addDays } from "../../server/core/util.ts";
import { setSupabaseUserLookup } from "../../server/core/supabase.ts";
import postgres from "postgres";
import { setClient, db, withRequestClient } from "../../server/db/index.ts";
import pkg from "../../package.json" with { type: "json" };
import { Hono } from "hono";
import { sql } from "drizzle-orm";
import type { Env } from "../../server/core/auth.ts";
import { scanReply } from "../../server/core/stream.ts";

describe("account", () => {
  const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const LAPTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  let app: TestApp;
  const BASE = {
    CRON_SECRET: "test-cron-secret",
    SIGNING_SECRET: "test-signing-secret",
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_ANON_KEY: "anon-test-key",
  };

  before(async () => {
    app = await startApp();
    setSupabaseUserLookup(async (token) => {
      const [tag, id, email, confirmed] = token.split(":");
      if (tag !== "sb" || !id || !email) return null;
      return {
        id,
        email: email.trim().toLowerCase(),
        emailConfirmed: confirmed !== "0",
        name: "",
      };
    });
  });

  beforeEach(() => setBindings(BASE));

  after(async () => {
    setSupabaseUserLookup(null);
    await app?.close();
  });

  const sbToken = (id: string, email: string, confirmed = true) => `sb:${id}:${email}:${confirmed ? 1 : 0}`;

  function session(token: string, extra: Record<string, unknown> = {}, ua = PHONE) {
    return app.call(null, "POST", "/api/auth/session", { accessToken: token, name: "Asha", ...extra }, { "user-agent": ua });
  }
  async function signIn(id: string, email: string, ua = PHONE) {
    const r = await session(sbToken(id, email), {}, ua);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return app.sessionToken(r);
  }
  const me = (token: string) => app.call(token, "GET", "/api/me");

  test("the config hands the browser the Supabase URL and public key, never the service key", async () => {
    setBindings({ ...BASE, SUPABASE_SERVICE_ROLE_KEY: "secret-service-key" });
    const r = await app.call(null, "GET", "/api/auth/config");
    assert.equal(r.status, 200);
    assert.equal(r.body.configured, true);
    assert.equal(r.body.supabaseUrl, "https://example.supabase.co");
    assert.equal(r.body.supabaseAnonKey, "anon-test-key");
    assert.equal(JSON.stringify(r.body).includes("secret-service-key"), false);
  });

  test("a Supabase token starts a session for one pOS account, the same one every time", async () => {
    const first = await signIn("11111111-aaaa", "Asha@Example.IN");
    const meFirst = await me(first);
    assert.equal(meFirst.status, 200);
    assert.equal(meFirst.body.user.email, "asha@example.in");
    assert.equal(meFirst.body.user.name, "Asha");
    const second = await signIn("11111111-aaaa", "asha@example.in", LAPTOP);
    assert.equal((await me(second)).body.user.id, meFirst.body.user.id);
    const rows = await app.sql("select id from users where email = ?", "asha@example.in");
    assert.equal(rows.length, 1);
  });

  test("bad, missing or unconfigured tokens start nothing", async () => {
    assert.equal((await session("not-a-token")).status, 401);
    assert.equal((await session("")).status, 401);
    setBindings({ CRON_SECRET: "x" });
    assert.equal((await session(sbToken("22", "x@example.in"))).status, 503);
  });

  test("an email that already has an account can't be taken by another Supabase user", async () => {
    await signIn("33", "taken@example.in");
    const r = await session(sbToken("44", "taken@example.in"));
    assert.equal(r.status, 409);
    assert.equal(r.body.code, "user_exists");
    const rows = await app.sql<{ auth_id: string }>("select auth_id from users where email = ?", "taken@example.in");
    assert.deepEqual(
      rows.map((x) => x.auth_id),
      ["supabase:33"],
    );
  });

  test("closed sign-ups refuse new owners but let invitees and existing accounts in", async () => {
    await signIn("55", "before-close@example.in");
    setBindings({ ...BASE, SIGNUPS: "closed" });
    const r = await session(sbToken("66", "new-owner@example.in"));
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "signup_disabled");
    assert.equal((await session(sbToken("66", "new-owner@example.in"), { invite: "abc123" })).status, 403, "a made-up invite token doesn't open sign-ups");
    const { owner } = await setupWorkspace(app, "closed");
    const inv = await owner.post("/api/invites", { role: "staff", name: "Meena" });
    assert.equal(inv.status, 200);
    assert.equal((await session(sbToken("66", "new-owner@example.in"), { invite: inv.body.token })).status, 200);
    assert.equal((await session(sbToken("55", "before-close@example.in"))).status, 200);
  });

  test("the password hand-off signs out other devices, keeps this one, and needs this account's token", async () => {
    const phone = await signIn("77", "pw@example.in");
    const laptop = await signIn("77", "pw@example.in", LAPTOP);
    const other = sbToken("88", "someone@example.in");
    assert.equal((await app.call(phone, "POST", "/api/account/password", { accessToken: other })).status, 403);
    assert.equal((await me(laptop)).status, 200, "a refused hand-off signs nobody out");
    const ok = await app.call(phone, "POST", "/api/account/password", {
      accessToken: sbToken("77", "pw@example.in"),
    });
    assert.equal(ok.status, 200);
    const fresh = app.sessionToken(ok);
    assert.equal((await me(laptop)).status, 401);
    assert.equal((await me(phone)).status, 401);
    assert.equal((await me(fresh)).status, 200);
  });

  test("a session started before the last password change is refused", async () => {
    const token = await signIn("99", "cutoff@example.in");
    assert.equal((await me(token)).status, 200);
    await app.run("update users set password_changed_at = ? where email = ?", new Date(Date.now() + 60_000), "cutoff@example.in");
    assert.equal((await me(token)).status, 401);
  });

  test("the device list puts this device first and signs out other devices, but not this one", async () => {
    const phone = await signIn("d1", "devices@example.in");
    const laptop = await signIn("d1", "devices@example.in", LAPTOP);

    const list = await app.call(phone, "GET", "/api/account/sessions");
    assert.equal(list.status, 200);
    assert.equal(list.body.length, 2);
    const [here, there] = list.body;
    assert.equal(here.current, true);
    assert.equal(here.userAgent, PHONE);
    assert.equal(there.userAgent, LAPTOP);
    assert.equal(here.location, "", "no Cloudflare geolocation in tests");
    for (const d of list.body) assert.match(d.id, /^[0-9a-f]{16}$/);

    assert.equal((await app.call(phone, "DELETE", `/api/account/sessions/${here.id}`)).status, 400);
    const stranger = await signIn("d2", "stranger@example.in");
    assert.equal((await app.call(stranger, "DELETE", `/api/account/sessions/${there.id}`)).status, 404);
    assert.equal((await app.call(phone, "DELETE", `/api/account/sessions/${there.id}`)).status, 200);
    assert.equal((await me(laptop)).status, 401);
    assert.equal((await me(phone)).status, 200);
  });

  test("sign out everywhere ends every session, this one included", async () => {
    const phone = await signIn("e1", "everywhere@example.in");
    const laptop = await signIn("e1", "everywhere@example.in", LAPTOP);
    assert.equal((await app.call(phone, "POST", "/api/account/signout-all")).status, 200);
    assert.equal((await me(phone)).status, 401);
    assert.equal((await me(laptop)).status, 401);
  });

  test("only owners make reset links, for their own people, and only with the service key set", async () => {
    const ws = await setupWorkspace(app, "r");
    const other = await setupWorkspace(app, "o");
    assert.equal((await ws.tenant.post("/api/members/owner-r/reset-link")).status, 403);
    assert.equal((await ws.owner.post("/api/members/owner-r/reset-link")).status, 404);
    assert.equal((await other.owner.post("/api/members/tenant-r/reset-link")).status, 404);
    assert.equal((await ws.owner.post("/api/members/nobody/reset-link")).status, 404);
    assert.equal((await ws.owner.post("/api/members/tenant-r/reset-link")).status, 501, "no SUPABASE_SERVICE_ROLE_KEY");
  });
});

describe("health", () => {
  let app: TestApp;
  before(async () => {
    app = await startApp();
  });
  after(async () => {
    await app.close();
  });

  test("health is 200, says the database answered and reports the app version", async () => {
    const r = await app.call(null, "GET", "/api/health");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, db: true, version: pkg.version });
  });

  test("health is 503 when the database is unreachable, and recovers when it is back", async (t) => {
    t.mock.method(console, "error", () => {});
    const down = postgres("postgres://postgres:postgres@127.0.0.1:1/postgres", {
      max: 1,
      connect_timeout: 2,
      onnotice: () => {},
    });
    setClient(down);
    try {
      const r = await app.call(null, "GET", "/api/health");
      assert.equal(r.status, 503);
      assert.deepEqual(r.body, { ok: false, db: false, version: pkg.version });
    } finally {
      setClient(app.pg.sql);
      await down.end({ timeout: 1 }).catch(() => {});
    }
    assert.equal((await app.call(null, "GET", "/api/health")).status, 200);
  });
});

describe("invites", () => {
  let app: TestApp;
  let owner: Client;
  let tenant: Client;

  before(async () => {
    app = await startApp();
    ({ owner, tenant } = await setupWorkspace(app, "inv"));
  });

  after(async () => {
    await app?.close();
  });

  const claim = (who: Client, token: string, pin: string) => who.post(`/api/invites/${token}/claim`, { pin });

  test("renewing keeps the link, replaces the PIN and extends the expiry", async () => {
    const inv = await owner.post("/api/invites", { role: "staff", name: "Raju" });
    assert.equal(inv.status, 200);
    await app.run("update invites set expires_at = ? where id = ?", new Date(Date.now() - 1000), inv.body.id);

    const r = await owner.post(`/api/invites/${inv.body.id}/renew`);
    assert.equal(r.status, 200);
    assert.equal(r.body.token, inv.body.token, "same link, so a printed QR card still works");
    assert.match(r.body.pin, /^\d{6}$/);
    assert.ok(new Date(r.body.expiresAt).getTime() > Date.now() + 6 * 86400000);
    const [row] = await app.sql<{ pin_hash: string }>("select pin_hash from invites where id = ?", inv.body.id);
    assert.ok(!row.pin_hash.includes(r.body.pin), "the PIN is stored only as a hash");

    const staff = app.signIn({
      id: "staff-renew",
      email: "raju@example.in",
      name: "Raju",
    });
    if (r.body.pin !== inv.body.pin) assert.notEqual((await claim(staff, inv.body.token, inv.body.pin)).status, 200);
    assert.equal((await claim(staff, inv.body.token, r.body.pin)).status, 200);

    const used = await owner.post(`/api/invites/${inv.body.id}/renew`);
    assert.equal(used.status, 409, "a used invite can't be renewed");
  });

  test("renewing unlocks an invite that was locked by wrong PINs", async () => {
    const inv = await owner.post("/api/invites", { role: "staff", name: "Sita" });
    await app.run("update invites set attempts = 99 where id = ?", inv.body.id);
    const r = await owner.post(`/api/invites/${inv.body.id}/renew`);
    assert.equal(r.status, 200);
    const [row] = await app.sql<{ attempts: number }>("select attempts from invites where id = ?", inv.body.id);
    assert.equal(row.attempts, 0);
  });

  test("only the workspace owner can renew, and a joined tenant's invite can't be renewed", async () => {
    const inv = await owner.post("/api/invites", {
      role: "staff",
      name: "Gopal",
    });
    const other = app.signIn({
      id: "owner-other",
      email: "other@example.in",
      name: "Kiran",
    });
    assert.equal((await other.post("/api/onboard", { fullName: "Kiran" })).status, 200);
    assert.equal((await other.post(`/api/invites/${inv.body.id}/renew`)).status, 404);
    assert.equal((await tenant.post(`/api/invites/${inv.body.id}/renew`)).status, 403);
    assert.equal((await owner.post("/api/invites/999999/renew")).status, 404);

    const [t] = await app.sql<{ id: number }>("select id from tenants where user_id is not null limit 1");
    const pin = "$test";
    await app.run(
      "insert into invites (owner_id, role, tenant_id, name, token, pin_hash, expires_at, created_at) values ('owner-inv', 'tenant', ?, 'Ravi', 'stale-token', ?, ?, ?)",
      t.id,
      pin,
      new Date(Date.now() + 86400000),
      new Date(),
    );
    const [stale] = await app.sql<{ id: number }>("select id from invites where token = 'stale-token'");
    assert.equal((await owner.post(`/api/invites/${stale.id}/renew`)).status, 409);
  });
});

describe("rate-limits", () => {
  let app: TestApp;
  let owner: Client;

  before(async () => {
    app = await startApp();
    owner = app.signIn({
      id: "owner-rate-limit",
      email: "owner@example.in",
      name: "Asha",
    });
    assert.equal((await owner.post("/api/onboard", { fullName: "Asha" })).status, 200);
  });

  after(async () => {
    await app?.close();
  });

  test("invite PIN limits persist per valid invite without storing invalid tokens", async () => {
    assert.equal(
      (
        await app.call(null, "POST", "/api/invites/not-a-real-token/check", {
          pin: "123456",
        })
      ).status,
      404,
    );
    const [none] = await app.sql<{ count: number }>("select count(*) as count from rate_limits where key like 'invite-pin:%'");
    assert.equal(none.count, 0);

    const invite = await owner.post("/api/invites", {
      role: "staff",
      name: "Ravi",
    });
    assert.equal(invite.status, 200);
    const path = `/api/invites/${invite.body.token}/check`;
    assert.equal((await app.call(null, "POST", path, { pin: invite.body.pin })).status, 200);
    assert.equal((await app.call(null, "POST", path, { pin: invite.body.pin })).status, 200);

    const [counter] = await app.sql<{ key: string; count: number }>("select key, count from rate_limits where key like 'invite-pin:%'");
    assert.deepEqual(counter, { key: `invite-pin:${invite.body.id}`, count: 2 });
  });

  test("photo uploads reject declared types that do not match their bytes", async () => {
    const response = await owner.upload("/api/photos", new Uint8Array([0xff, 0xd8, 0xff]), "image/png");
    assert.equal(response.status, 415);
  });
});

describe("request-adoption", () => {
  let app: TestApp;
  let owner: Client;
  let tenant: Client;
  const ids: Record<string, number> = {};

  async function addRequest(unitId: number, title: string, raisedBy: string | null, raisedByName: string) {
    const now = new Date();
    await app.run(
      "insert into maintenance_requests (unit_id, raised_by, raised_by_name, title, created_at, updated_at) values (?, ?, ?, ?, ?, ?)",
      unitId,
      raisedBy,
      raisedByName,
      title,
      now,
      now,
    );
    const [row] = await app.sql<{ id: number }>("select id from maintenance_requests where title = ?", title);
    return row.id;
  }

  async function addComment(requestId: number, authorId: string | null, authorName: string, body: string) {
    await app.run(
      "insert into request_comments (request_id, author_id, author_name, body, created_at) values (?, ?, ?, ?, ?)",
      requestId,
      authorId,
      authorName,
      body,
      new Date(),
    );
  }

  before(async () => {
    app = await startApp();
    owner = app.signIn({
      id: "owner-adopt",
      email: "owner-adopt@example.in",
      name: "Asha",
    });
    assert.equal((await owner.post("/api/onboard", { fullName: "Asha" })).status, 200);
    const p = await owner.post("/api/properties", { name: "Ganga Residency" });
    const unitIds: number[] = [];
    for (const label of ["A-1", "A-2"]) {
      const u = await owner.post("/api/units", {
        propertyId: p.body.id,
        label,
        baseRent: 9000,
      });
      assert.equal(u.status, 200);
      unitIds.push(u.body.id);
    }
    const startDate = `${addMonths(monthOf(todayIST()), -1)}-01`;
    const meera = await owner.post("/api/tenants", {
      fullName: "Meera",
      unitId: unitIds[0],
      rent: 9000,
      startDate,
    });
    assert.equal(meera.status, 200);
    const other = await owner.post("/api/tenants", {
      fullName: "Meera",
      unitId: unitIds[1],
      rent: 9000,
      startDate,
    });
    assert.equal(other.status, 200, "a second tenant with the same name, on another unit");

    ids.own = await addRequest(unitIds[0], "Leaking tap", null, "Meera");
    ids.otherName = await addRequest(unitIds[0], "Broken fan", null, "Suresh");
    ids.byOwner = await addRequest(unitIds[0], "Repaint", "owner-adopt", "Meera");
    ids.otherUnit = await addRequest(unitIds[1], "Door lock", null, "Meera");
    await addComment(ids.own, null, "Meera", "It drips all night");
    await addComment(ids.own, "owner-adopt", "Asha", "Plumber on Monday");
    await addComment(ids.otherName, null, "Meera", "Mine is broken too");
    await addComment(ids.otherUnit, null, "Meera", "Key is stuck");

    const inv = await owner.post("/api/invites", {
      role: "tenant",
      tenantId: meera.body.id,
    });
    assert.equal(inv.status, 200);
    tenant = app.signIn({
      id: "tenant-adopt",
      email: "meera@example.in",
      name: "Meera",
    });
    const claimed = await tenant.post(`/api/invites/${inv.body.token}/claim`, {
      pin: inv.body.pin,
    });
    assert.equal(claimed.status, 200);
  });

  after(async () => {
    await app?.close();
  });

  const raisedBy = async (id: number) =>
    (await app.sql<{ raised_by: string | null }>("select raised_by from maintenance_requests where id = ?", id))[0].raised_by;

  test("a request recorded under the tenant's name on their unit becomes theirs", async () => {
    assert.equal(await raisedBy(ids.own), "tenant-adopt");
  });

  test("requests under another name, already linked to an account, or on another unit are left alone", async () => {
    assert.equal(await raisedBy(ids.otherName), null);
    assert.equal(await raisedBy(ids.byOwner), "owner-adopt");
    assert.equal(await raisedBy(ids.otherUnit), null, "the other Meera's request is not taken over");
  });

  test("only the tenant's own unattributed comments on their unit's requests are adopted", async () => {
    const rows = await app.sql<{
      request_id: number;
      author_id: string | null;
      body: string;
    }>("select request_id, author_id, body from request_comments order by id");
    const by = (body: string) => rows.find((r) => r.body === body)?.author_id;
    assert.equal(by("It drips all night"), "tenant-adopt");
    assert.equal(by("Plumber on Monday"), "owner-adopt");
    assert.equal(by("Mine is broken too"), "tenant-adopt", "a comment on a request for their own unit");
    assert.equal(by("Key is stuck"), null, "a comment on another unit's request");
  });

  test("the tenant can now comment on the adopted request, but not on one someone else raised", async () => {
    assert.equal(
      (
        await tenant.post(`/api/requests/${ids.own}/comments`, {
          body: "Thank you",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await tenant.post(`/api/requests/${ids.otherName}/comments`, {
          body: "Hello",
        })
      ).status,
      403,
    );
    assert.equal((await tenant.get(`/api/requests/${ids.otherUnit}`)).status, 404);
  });
});

describe("routes", () => {
  let app: TestApp;
  let owner: Client;
  let tenant: Client;
  let unitIds: number[] = [];
  let tenantId = 0;
  let tenancyId = 0;
  const today = todayIST();
  const cur = monthOf(today);

  async function tenancyOf(tid: number) {
    const r = await owner.get(`/api/tenants/${tid}`);
    assert.equal(r.status, 200);
    return r.body.tenancies[0] as {
      id: number;
      status: string;
      endDate: string | null;
      moveOutDate: string | null;
    };
  }

  before(async () => {
    app = await startApp();
    owner = app.signIn({
      id: "owner-1",
      email: "owner@example.in",
      name: "Asha",
    });
    assert.equal((await owner.post("/api/onboard", { fullName: "Asha" })).status, 200);
    const p = await owner.post("/api/properties", { name: "Lakshmi Nilaya" });
    for (const label of ["G-1", "F-1", "T-1"]) {
      const u = await owner.post("/api/units", {
        propertyId: p.body.id,
        label,
        baseRent: 10000,
      });
      unitIds.push(u.body.id);
    }
    const t = await owner.post("/api/tenants", {
      fullName: "Ravi",
      unitId: unitIds[0],
      rent: 10000,
      dueDay: 5,
      startDate: `${addMonths(cur, -2)}-01`,
    });
    assert.equal(t.status, 200);
    tenantId = t.body.id;
    tenancyId = (await tenancyOf(tenantId)).id;
  });

  after(async () => {
    await app?.close();
  });

  test("onboarding twice is refused instead of creating a second workspace", async () => {
    const r = await owner.post("/api/onboard", { fullName: "Asha", seed: true });
    assert.equal(r.status, 409);
  });

  test("an older unused invite can't move a tenant record to someone else", async () => {
    const first = await owner.post("/api/invites", { role: "tenant", tenantId });
    const second = await owner.post("/api/invites", { role: "tenant", tenantId });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    tenant = app.signIn({
      id: "tenant-1",
      email: "ravi@example.in",
      name: "Ravi",
    });
    assert.equal(
      (
        await tenant.post(`/api/invites/${first.body.token}/claim`, {
          pin: first.body.pin,
        })
      ).status,
      200,
    );
    const intruder = app.signIn({
      id: "intruder-1",
      email: "x@example.in",
      name: "X",
    });
    const r = await intruder.post(`/api/invites/${second.body.token}/claim`, {
      pin: second.body.pin,
    });
    assert.equal(r.status, 409);
    const home = await tenant.get("/api/tenant/home");
    assert.equal(home.status, 200);
    assert.equal(home.body.tenant.id, tenantId);
  });

  test("a confirmation can't count the same rent twice", async () => {
    const home = await tenant.get("/api/tenant/home");
    const charge = home.body.ledger.find((r: { month: string }) => r.month === cur);
    assert.ok(charge);
    assert.equal(
      (
        await tenant.post(`/api/charges/${charge.id}/payments`, {
          utr: "123456789012",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await owner.post(`/api/charges/${charge.id}/payments`, {
          amount: charge.balance,
          method: "cash",
        })
      ).status,
      200,
    );
    const detail = await owner.get(`/api/charges/${charge.id}`);
    const pending = detail.body.charge.payments.find((p: { status: string }) => p.status === "pending");
    assert.ok(pending);
    assert.equal((await owner.post(`/api/payments/${pending.id}/confirm`)).status, 409);
    assert.equal((await owner.post(`/api/payments/${pending.id}/reject`)).status, 200);
    assert.equal((await owner.post(`/api/payments/${pending.id}/reject`)).status, 409);
  });

  test("another workspace can't read this workspace's charges", async () => {
    const other = app.signIn({
      id: "owner-2",
      email: "other@example.in",
      name: "Other",
    });
    assert.equal((await other.post("/api/onboard", { fullName: "Other" })).status, 200);
    const ledger = await owner.get("/api/ledger");
    const any = ledger.body.rows[0];
    assert.ok(any);
    assert.equal((await other.get(`/api/charges/${any.id}`)).status, 404);
  });

  test("invalid unit and tenancy amounts cannot silently save defaults or partial edits", async () => {
    const [unit] = await app.sql<{ property_id: number }>("SELECT property_id FROM units WHERE id = ?", unitIds[0]);
    const base = { propertyId: unit.property_id, label: "Invalid amount" };
    for (const baseRent of ["12oops", -1, 100_000_001]) {
      assert.equal((await owner.post("/api/units", { ...base, baseRent })).status, 400);
      assert.equal(
        (
          await owner.patch(`/api/units/${unitIds[0]}`, {
            baseRent,
            label: "Changed",
          })
        ).status,
        400,
      );
    }
    assert.deepEqual(await app.sql("SELECT label, base_rent FROM units WHERE id = ?", unitIds[0]), [{ label: "G-1", base_rent: 10000 }]);
    assert.equal((await owner.post("/api/units", { ...base, label: "Optional rent" })).body.baseRent, 0);
    assert.equal(
      (
        await owner.post("/api/tenants", {
          fullName: "Invalid deposit",
          unitId: unitIds[1],
          startDate: today,
          rent: 9000,
          deposit: "typo",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await owner.patch(`/api/tenancies/${tenancyId}`, {
          rent: "typo",
          deposit: 4000,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await owner.patch(`/api/tenancies/${tenancyId}`, {
          rent: 9000,
          deposit: -100,
        })
      ).status,
      400,
    );
    assert.deepEqual(await app.sql("SELECT rent, deposit FROM tenancies WHERE id = ?", tenancyId), [{ rent: 10000, deposit: 0 }]);
  });

  test("a nonexistent date is rejected while a leap day is accepted", async () => {
    const path = `/api/tenancies/${tenancyId}`;
    const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    let leapYear = Number(today.slice(0, 4));
    while (!isLeap(leapYear) || `${leapYear}-02-29` <= today) leapYear++;
    const missing = await owner.patch(path, { endDate: `${leapYear + 1}-02-29` });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error, "Enter a valid end date.");
    assert.equal((await owner.patch(path, { endDate: `${leapYear}-02-29` })).status, 200);
    assert.equal((await tenancyOf(tenantId)).endDate, `${leapYear}-02-29`);
    assert.equal((await owner.patch(path, { endDate: null })).status, 200);
  });

  test("a malformed end date is rejected instead of clearing the lease end", async () => {
    assert.equal((await owner.patch(`/api/tenancies/${tenancyId}`, { endDate: "soon" })).status, 400);
    assert.equal(
      (
        await owner.patch(`/api/tenancies/${tenancyId}`, {
          endDate: "2000-01-01",
        })
      ).status,
      400,
    );
  });

  test("a future move-out keeps the tenancy running until then", async () => {
    const end = addDays(today, 10);
    const r = await owner.post(`/api/tenancies/${tenancyId}/end`, {
      endDate: end,
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.scheduled, true);
    const tn = await tenancyOf(tenantId);
    assert.equal(tn.status, "active");
    assert.equal(tn.moveOutDate, end);
    assert.equal(tn.endDate, null);
  });

  test("a past move-out removes untouched charges for the months after it", async () => {
    const t = await owner.post("/api/tenants", {
      fullName: "Meera",
      unitId: unitIds[1],
      rent: 8000,
      dueDay: 5,
      startDate: `${addMonths(cur, -3)}-01`,
    });
    const tn = await tenancyOf(t.body.id);
    const r = await owner.post(`/api/tenancies/${tn.id}/end`, {
      endDate: `${addMonths(cur, -2)}-15`,
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.removedCharges, 2);
    const detail = await owner.get(`/api/tenants/${t.body.id}`);
    const months = detail.body.ledger.map((x: { month: string }) => x.month).sort();
    assert.deepEqual(months, [addMonths(cur, -3), addMonths(cur, -2)]);
    assert.equal((await owner.post(`/api/tenancies/${tn.id}/end`, {})).status, 409);
  });

  test("rent for the move-in month isn't due before the tenancy starts", async () => {
    const t = await owner.post("/api/tenants", {
      fullName: "Tenzin",
      unitId: unitIds[2],
      rent: 9000,
      dueDay: 1,
      startDate: today,
    });
    const detail = await owner.get(`/api/tenants/${t.body.id}`);
    const charge = detail.body.ledger.find((x: { month: string }) => x.month === cur);
    assert.ok(charge);
    assert.equal(charge.dueDate, today);
    assert.equal(charge.overdue, false);
  });

  test("an unknown automation name is a 404, including names that exist on every JS object", async () => {
    for (const name of ["nope", "constructor", "toString", "__proto__"]) {
      assert.equal((await owner.patch(`/api/automations/${name}`, { enabled: false })).status, 404, name);
    }
    assert.equal((await owner.patch("/api/automations/rent_reminders", { enabled: true })).status, 200);
  });

  test("0 or false is not an end date, and only null or an empty string clears it", async () => {
    const end = addDays(today, 200);
    assert.equal((await owner.patch(`/api/tenancies/${tenancyId}`, { endDate: end })).status, 200);
    assert.equal((await owner.patch(`/api/tenancies/${tenancyId}`, { endDate: 0 })).status, 400);
    assert.equal((await owner.patch(`/api/tenancies/${tenancyId}`, { endDate: false })).status, 400);
    assert.equal((await tenancyOf(tenantId)).endDate, end, "the lease end date is still there");
    assert.equal((await owner.patch(`/api/tenancies/${tenancyId}`, { endDate: null })).status, 200);
    assert.equal((await tenancyOf(tenantId)).endDate, null);
  });

  test("a tenant's unusable payment amount is refused instead of paying the whole balance", async () => {
    const home = await tenant.get("/api/tenant/home");
    const charge = home.body.outstanding.find((r: { pending: number }) => r.pending === 0);
    assert.ok(charge);
    for (const amount of [0, -5, "abc"]) {
      assert.equal((await tenant.post(`/api/charges/${charge.id}/payments`, { amount })).status, 400, String(amount));
    }
    assert.equal((await tenant.post(`/api/charges/${charge.id}/payments`, {})).status, 200);
  });

  test("an occupied unit is refused before any tenant record is written", async () => {
    const before = (await owner.get("/api/tenants")).body.length;
    const r = await owner.post("/api/tenants", {
      fullName: "Ghost",
      unitId: unitIds[0],
      rent: 5000,
      startDate: today,
    });
    assert.equal(r.status, 409);
    assert.equal((await owner.get("/api/tenants")).body.length, before);
  });
});

describe("stream-lifetime", () => {
  let pg: Awaited<ReturnType<typeof startLocalPg>>;

  before(async () => {
    pg = await startLocalPg();
    setBindings({ DATABASE_URL: pg.url });
  });

  after(async () => {
    await pg.stop();
  });

  test("a streamed scan can keep using the database after the handler has returned", async () => {
    const app = new Hono<Env>();
    app.get("/scan", (c) =>
      scanReply(c, async () => {
        await db.execute(sql`select 1`);
        await new Promise((resolve) => setTimeout(resolve, 100));
        const rows = await db.execute(sql`select 2 as n`);
        return { body: { n: Number((rows as unknown as { n: number }[])[0].n) } };
      }),
    );
    const deferred: Promise<unknown>[] = [];
    const res = await withRequestClient(
      undefined,
      async () => app.request("/scan?stream=1"),
      (work) => deferred.push(work),
    );
    const lines = (await res.text())
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    await Promise.all(deferred);
    assert.deepEqual(lines.at(-1), { done: { n: 2 } });
  });
});

describe("sync", () => {
  let app: TestApp;
  let w: Awaited<ReturnType<typeof setupWorkspace>>;
  let other: Client;

  before(async () => {
    app = await startApp();
    w = await setupWorkspace(app, "sync");
    other = app.signIn({
      id: "owner-sync-2",
      email: "owner-sync-2@example.in",
      name: "Dev",
    });
    assert.equal((await other.post("/api/onboard", { fullName: "Dev" })).status, 200);
  });

  after(async () => {
    await app?.close();
  });

  const version = async (who: Client) => {
    const r = await who.get("/api/sync");
    assert.equal(r.status, 200);
    assert.equal(typeof r.body.v, "number");
    return r.body.v as number;
  };

  const fakeJpeg = () => {
    const b = new Uint8Array(2_000);
    b.set([0xff, 0xd8, 0xff, 0xe0]);
    return b;
  };

  test("owner and tenant read the same counter, which setting up the workspace already moved", async () => {
    const r = await w.owner.get("/api/sync");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.ok(r.body.v > 0);
    assert.equal(await version(w.tenant), r.body.v);
  });

  test("signing in is required to read the counter", async () => {
    assert.equal((await app.call(null, "GET", "/api/sync")).status, 401);
  });

  test("reads leave the counter alone", async () => {
    const v = await version(w.owner);
    await w.owner.get("/api/dashboard");
    await w.owner.get("/api/ledger");
    await w.tenant.get("/api/tenant/home");
    assert.equal(await version(w.owner), v);
  });

  test("an owner's change moves the counter by one for everyone in the workspace", async () => {
    const v = await version(w.owner);
    assert.equal(
      (
        await w.owner.patch(`/api/properties/${w.propertyId}`, {
          name: "Lakshmi Nilaya II",
        })
      ).status,
      200,
    );
    assert.equal(await version(w.owner), v + 1);
    assert.equal(await version(w.tenant), v + 1);
  });

  test("a tenant's change moves the owner's counter", async () => {
    const v = await version(w.owner);
    const r = await w.tenant.post("/api/requests", {
      unitId: w.unitIds[0],
      title: "Kitchen tap is leaking",
    });
    assert.equal(r.status, 200);
    assert.equal(await version(w.owner), v + 1);
  });

  test("a refused change does not move the counter", async () => {
    const v = await version(w.owner);
    const r = await w.tenant.post("/api/requests", {
      unitId: w.unitIds[0],
      title: "   ",
    });
    assert.equal(r.status, 400);
    assert.equal((await w.tenant.post("/api/properties", { name: "Not mine" })).status, 403);
    assert.equal(await version(w.owner), v);
  });

  test("uploading a photo changes nothing anyone sees, so it does not move the counter", async () => {
    const v = await version(w.owner);
    const up = await w.owner.upload("/api/photos", fakeJpeg(), "image/jpeg");
    assert.equal(up.status, 200);
    assert.equal(await version(w.owner), v);
  });

  test("each workspace has its own counter", async () => {
    const mine = await version(w.owner);
    const theirs = await version(other);
    assert.equal((await other.post("/api/properties", { name: "Dev Residency" })).status, 200);
    assert.equal(await version(other), theirs + 1);
    assert.equal(await version(w.owner), mine);
  });

  test("the daily rent cycle moves the counter, so new charges show up in open apps", async () => {
    const v = await version(w.owner);
    const r = await app.call(null, "POST", "/api/cron/daily", undefined, {
      "x-cron-secret": "test-cron-secret",
    });
    assert.equal(r.status, 200);
    assert.ok((await version(w.owner)) > v);
  });
});
