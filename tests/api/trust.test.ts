import { after, afterEach, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { startApp, setupWorkspace, type Client, type TestApp } from "../helpers.ts";
import { setBindings } from "../../server/core/util.ts";
import { setAuthUserDeleter } from "../../server/core/supabase.ts";
import { MAX_DELETION_ATTEMPTS, OWNER_GRACE_DAYS, processAccountDeletions } from "../../server/domain/dataRights.ts";
import { CLIENT_ERROR_RETENTION_DAYS, CLOSED_DELETION_REQUEST_RETENTION_DAYS, FEEDBACK_RETENTION_DAYS, pruneTrustData } from "../../server/domain/trust.ts";
import { pruneExpired } from "../../server/domain/daily.ts";
import { DATA_EXPORTS_PER_HOUR } from "../../server/routes/dataRights.ts";
import { aiBusyFor, AiBusyError, isAiBusy, markAiBusy, resetAiBusy, withAiSlot } from "../../server/core/ai.ts";
import { ipRateKey } from "../../server/core/http.ts";
import {
  CLIENT_ERROR_MAX_BYTES,
  CLIENT_ERRORS_PER_DAY,
  CLIENT_ERRORS_PER_IP_HOUR,
  FEEDBACK_PER_DAY,
  FEEDBACK_PER_DAY_ALL,
  FEEDBACK_PER_HOUR,
} from "../../server/routes/trust.ts";

const DAY = 24 * 60 * 60_000;
const BASE = { CRON_SECRET: "test-cron-secret", SIGNING_SECRET: "test-signing-secret" };

let app: TestApp;
let removed: string[] = [];
let deleterFails = false;

before(async () => {
  app = await startApp();
  setAuthUserDeleter(async (id) => {
    if (deleterFails) throw new Error("Supabase delete user answered 500");
    removed.push(id);
  });
});
beforeEach(() => {
  setBindings(BASE);
  removed = [];
  deleterFails = false;
});
after(async () => {
  setAuthUserDeleter(null);
  await app?.close();
});

async function addStaff(owner: Client, tag: string): Promise<Client> {
  const inv = await owner.post("/api/invites", { role: "staff", name: "Mohan" });
  assert.equal(inv.status, 200, JSON.stringify(inv.body));
  const staff = app.signIn({ id: `staff-${tag}`, email: `mohan${tag}@example.in`, name: "Mohan" });
  const claim = await staff.post(`/api/invites/${inv.body.token}/claim`, { pin: inv.body.pin });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  return staff;
}

const inbox = (userId: string) => app.sql<{ title: string; body: string }>("select title, body from notifications where recipient_id = ? order by id", userId);

describe("staff and tenants asking to delete their account", () => {
  let w: Awaited<ReturnType<typeof setupWorkspace>>;
  before(async () => {
    w = await setupWorkspace(app, "del");
  });

  test("nothing is asked yet, and owners see a 14-day grace period instead of a request", async () => {
    const mine = await w.tenant.get("/api/account/deletion");
    assert.equal(mine.status, 200);
    assert.deepEqual(mine.body, { role: "tenant", request: null, scheduled: null, graceDays: OWNER_GRACE_DAYS });
    const owner = await w.owner.get("/api/account/deletion");
    assert.deepEqual(owner.body, { role: "owner", request: null, scheduled: null, graceDays: OWNER_GRACE_DAYS });
  });

  test("a tenant's request waits for the owner, who is told, and asking twice is refused", async () => {
    const r = await w.tenant.post("/api/account/deletion", { reason: "  Moved out  " });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.request.status, "pending");
    assert.equal(r.body.request.reason, "Moved out");

    const again = await w.tenant.post("/api/account/deletion", { reason: "Again" });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "deletion_pending");

    const told = await inbox("owner-del");
    assert.ok(told.some((n) => n.title === "Ravi asked to delete their pOS account" && n.body === "Reason: Moved out"));

    const list = await w.owner.get("/api/deletion-requests");
    assert.equal(list.status, 200);
    const item = list.body.items.find((i: { status: string }) => i.status === "pending");
    assert.ok(item);
    assert.equal(item.name, "Ravi");
    assert.equal(item.role, "tenant");
  });

  test("only owners see the queue and answer requests", async () => {
    assert.equal((await w.tenant.get("/api/deletion-requests")).status, 403);
    const [row] = await app.sql<{ id: number }>("select id from deletion_requests where requester_id = 'tenant-del' and status = 'pending'");
    assert.equal((await w.tenant.post(`/api/deletion-requests/${row.id}/approve`)).status, 403);
  });

  test("another workspace's owner can't see or answer the request", async () => {
    const other = await setupWorkspace(app, "del-other");
    const [row] = await app.sql<{ id: number }>("select id from deletion_requests where requester_id = 'tenant-del' and status = 'pending'");
    const list = await other.owner.get("/api/deletion-requests");
    assert.deepEqual(list.body.items, []);
    const approve = await other.owner.post(`/api/deletion-requests/${row.id}/approve`);
    assert.equal(approve.status, 404);
    assert.equal(approve.body.code, "deletion_not_found");
    const decline = await other.owner.post(`/api/deletion-requests/${row.id}/decline`, { note: "No" });
    assert.equal(decline.status, 404);
    const [still] = await app.sql<{ status: string }>("select status from deletion_requests where id = ?", row.id);
    assert.equal(still.status, "pending");
  });

  test("the tenant can cancel an open request, and cancelling twice is a 404", async () => {
    const r = await w.tenant.del("/api/account/deletion");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.request, null);
    const again = await w.tenant.del("/api/account/deletion");
    assert.equal(again.status, 404);
    assert.equal(again.body.code, "deletion_none");
    const list = await w.owner.get("/api/deletion-requests");
    assert.equal(
      list.body.items.some((i: { status: string }) => i.status === "pending"),
      false,
    );
  });

  test("declining needs a reason, which reaches the tenant, and a declined request can't be answered again", async () => {
    const asked = await w.tenant.post("/api/account/deletion", {});
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    const id = asked.body.request.id as number;

    const silent = await w.owner.post(`/api/deletion-requests/${id}/decline`, { note: "   " });
    assert.equal(silent.status, 400);
    assert.equal(silent.body.code, "deletion_note_needed");

    const r = await w.owner.post(`/api/deletion-requests/${id}/decline`, { note: "The deposit isn't settled yet" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mine = await w.tenant.get("/api/account/deletion");
    assert.equal(mine.body.request.status, "declined");
    assert.ok(mine.body.request.decidedAt);
    const told = await inbox("tenant-del");
    assert.ok(told.some((n) => n.title === "Your account deletion request was declined" && n.body === "Asha: The deposit isn't settled yet"));

    const twice = await w.owner.post(`/api/deletion-requests/${id}/approve`);
    assert.equal(twice.status, 409);
    assert.equal(twice.body.code, "deletion_answered");
  });

  test("approving removes the sign-in and contact details at once and keeps the rent records under “Former tenant”", async () => {
    const raised = await w.tenant.post("/api/requests", { title: "Tap leaking" });
    assert.equal(raised.status, 200, JSON.stringify(raised.body));
    const requestId = raised.body.id as number;
    const commented = await w.tenant.post(`/api/requests/${requestId}/comments`, { body: "Still dripping" });
    assert.equal(commented.status, 200, JSON.stringify(commented.body));

    const asked = await w.tenant.post("/api/account/deletion", { reason: "Moved out" });
    assert.equal(asked.status, 200, JSON.stringify(asked.body));
    const id = asked.body.request.id as number;

    const r = await w.owner.post(`/api/deletion-requests/${id}/approve`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(removed, ["test-tenant-del"]);

    assert.equal((await w.tenant.get("/api/me")).status, 401);
    assert.deepEqual(await app.sql("select id from users where id = 'tenant-del'"), []);
    assert.deepEqual(await app.sql("select token_hash from sessions where user_id = 'tenant-del'"), []);
    assert.deepEqual(await app.sql("select id from notifications where recipient_id = 'tenant-del'"), []);
    assert.deepEqual(await app.sql("select user_id from account_deletions where user_id = 'tenant-del'"), []);

    const [p] = await app.sql<{ full_name: string; email: string; phone: string; deleted_at: Date | null }>(
      "select full_name, email, phone, deleted_at from profiles where id = 'tenant-del'",
    );
    assert.equal(p.full_name, "Former tenant");
    assert.equal(p.email, "");
    assert.equal(p.phone, "");
    assert.ok(p.deleted_at);

    const [t] = await app.sql<{ user_id: string | null }>("select user_id from tenants where id = ?", w.tenantId);
    assert.equal(t.user_id, null);
    assert.equal((await app.sql("select id from tenancies where id = ?", w.tenancyId)).length, 1);

    const [req] = await app.sql<{ raised_by_name: string }>("select raised_by_name from maintenance_requests where id = ?", requestId);
    assert.equal(req.raised_by_name, "Former tenant");
    const comments = await app.sql<{ author_name: string; body: string }>(
      "select author_name, body from request_comments where request_id = ? and author_id = 'tenant-del'",
      requestId,
    );
    assert.deepEqual(comments, [{ author_name: "Former tenant", body: "Still dripping" }]);

    const list = await w.owner.get("/api/deletion-requests");
    const done = list.body.items.find((i: { id: number }) => i.id === id);
    assert.equal(done.status, "approved");
    assert.equal(done.name, "Former tenant");
  });

  test("when Supabase can't remove the sign-in, the approval still stands and the daily queue retries it", async () => {
    const staff = await addStaff(w.owner, "del");
    const asked = await staff.post("/api/account/deletion", {});
    assert.equal(asked.status, 200, JSON.stringify(asked.body));

    deleterFails = true;
    const r = await w.owner.post(`/api/deletion-requests/${asked.body.request.id}/approve`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await staff.get("/api/me")).status, 401);
    const [queued] = await app.sql<{ attempts: number; last_error: string; auth_id: string }>(
      "select attempts, last_error, auth_id from account_deletions where user_id = 'staff-del'",
    );
    assert.equal(queued.attempts, 1);
    assert.match(queued.last_error, /500/);
    assert.equal(queued.auth_id, "test-staff-del");
    const [p] = await app.sql<{ full_name: string }>("select full_name from profiles where id = 'staff-del'");
    assert.equal(p.full_name, "Former staff member");

    deleterFails = false;
    assert.deepEqual(await processAccountDeletions(Date.now(), ["staff-del"]), { done: 1, failed: 0 });
    assert.deepEqual(removed, ["test-staff-del"]);
    assert.deepEqual(await app.sql("select user_id from account_deletions where user_id = 'staff-del'"), []);
  });

  test("a row that has failed too many times is left for the operator instead of retried forever", async () => {
    await app.run(
      "insert into account_deletions (user_id, requested_at, due_at, auth_id, attempts, last_error) values ('ghost-del', now(), now(), 'test-ghost', ?, 'gone')",
      MAX_DELETION_ATTEMPTS,
    );
    assert.deepEqual(await processAccountDeletions(Date.now(), ["ghost-del"]), { done: 0, failed: 0 });
    assert.deepEqual(removed, []);
    await app.run("delete from account_deletions where user_id = 'ghost-del'");
  });
});

describe("owners deleting their workspace", () => {
  let w: Awaited<ReturnType<typeof setupWorkspace>>;
  let staff: Client;
  before(async () => {
    w = await setupWorkspace(app, "close");
    staff = await addStaff(w.owner, "close");
  });

  test("owners confirm by typing DELETE, and staff and tenants can't schedule a workspace deletion", async () => {
    const r = await w.owner.post("/api/account/deletion", { confirm: "delete please" });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "deletion_confirm_needed");
    const tenant = await w.tenant.post("/api/account/deletion", { confirm: "DELETE" });
    assert.equal(tenant.status, 200);
    assert.equal(tenant.body.scheduled, null);
    assert.equal(tenant.body.request.status, "pending");
    assert.equal((await w.tenant.del("/api/account/deletion")).status, 200);
    assert.deepEqual(await app.sql("select user_id from account_deletions where user_id = 'owner-close'"), []);
  });

  test("scheduling sets the date 14 days ahead, tells the team once, and cancelling tells them it is staying open", async () => {
    const before = Date.now();
    const r = await w.owner.post("/api/account/deletion", { confirm: "DELETE" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const due = Date.parse(r.body.scheduled.dueAt);
    assert.ok(Math.abs(due - (before + OWNER_GRACE_DAYS * DAY)) < 60_000, r.body.scheduled.dueAt);

    const again = await w.owner.post("/api/account/deletion", { confirm: "DELETE" });
    assert.equal(again.status, 200);
    assert.equal(again.body.scheduled.dueAt, r.body.scheduled.dueAt);
    for (const id of ["tenant-close", "staff-close"]) {
      const closing = (await inbox(id)).filter((n) => n.title === "This pOS workspace is closing");
      assert.equal(closing.length, 1, id);
    }

    const cancel = await w.owner.del("/api/account/deletion");
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    assert.equal(cancel.body.scheduled, null);
    assert.ok((await inbox("tenant-close")).some((n) => n.title === "This pOS workspace is staying open"));
    const twice = await w.owner.del("/api/account/deletion");
    assert.equal(twice.status, 404);
    assert.equal(twice.body.code, "deletion_none");
  });

  test("the queue waits for the date, then erases the workspace and keeps staff and tenant sign-ins", async () => {
    const r = await w.owner.post("/api/account/deletion", { confirm: "DELETE" });
    assert.equal(r.status, 200, JSON.stringify(r.body));

    assert.deepEqual(await processAccountDeletions(Date.now(), ["owner-close"]), { done: 0, failed: 0 });
    assert.equal((await w.owner.get("/api/tenants")).status, 200);

    const later = Date.now() + (OWNER_GRACE_DAYS + 1) * DAY;
    assert.deepEqual(await processAccountDeletions(later, ["owner-close"]), { done: 1, failed: 0 });
    assert.deepEqual(removed, ["test-owner-close"]);

    for (const table of ["properties", "tenants", "invites", "notifications"])
      assert.deepEqual(await app.sql(`select 1 from ${table} where owner_id = 'owner-close'`), [], table);
    assert.deepEqual(await app.sql("select id from profiles where owner_id = 'owner-close'"), []);
    assert.deepEqual(await app.sql("select id from users where id = 'owner-close'"), []);
    assert.deepEqual(await app.sql("select user_id from account_deletions where user_id = 'owner-close'"), []);

    assert.equal((await w.owner.get("/api/me")).status, 401);
    for (const member of [w.tenant, staff]) {
      const me = await member.get("/api/me");
      assert.equal(me.status, 200);
      assert.equal(me.body.profile, null);
    }

    const other = await app.sql("select id from profiles where id = 'owner-del'");
    assert.equal(other.length, 1);
  });
});

describe("Download my data", () => {
  let w: Awaited<ReturnType<typeof setupWorkspace>>;
  before(async () => {
    w = await setupWorkspace(app, "data");
  });

  test("a tenant gets their profile, devices and rent records, with no secrets, and it is never cached", async () => {
    assert.equal((await w.tenant.post("/api/feedback", { message: "The rent screen is great" })).status, 200);
    const r = await w.tenant.get("/api/account/data.json");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.headers.get("cache-control"), "private, no-store");
    assert.equal(r.body.kind, "personal-data");
    assert.equal(r.body.role, "tenant");
    assert.equal(r.body.account.email, "ravidata@example.in");
    assert.equal(r.body.profile.role, "tenant");
    assert.ok(r.body.devices.length >= 1);
    assert.deepEqual(
      r.body.feedback.map((f: { message: string }) => f.message),
      ["The rent screen is great"],
    );
    assert.equal(r.body.tenant.records[0].fullName, "Ravi");
    assert.ok(r.body.tenant.tenancies.length >= 1);
    assert.equal(r.body.workspace, undefined);
    assert.ok(r.body.exportedOn);

    const text = JSON.stringify(r.body);
    for (const secret of ["tokenHash", "token_hash", "pinHash", "pin_hash", "p256dh", "authId", "auth_id"]) assert.ok(!text.includes(secret), secret);
  });

  test("an owner also gets the full workspace backup", async () => {
    const r = await w.owner.get("/api/account/data.json");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.role, "owner");
    assert.equal(r.body.workspace.app, "pOS");
    assert.ok(r.body.workspace.properties.some((p: { name: string }) => p.name === "Lakshmi Nilaya"));
    assert.equal(r.body.tenant, undefined);
  });

  test("a tenant's export holds nothing from another workspace", async () => {
    const other = await setupWorkspace(app, "data-other");
    const r = await other.tenant.get("/api/account/data.json");
    assert.equal(r.status, 200);
    assert.ok(!JSON.stringify(r.body).includes("ravidata@example.in"));
    assert.deepEqual(r.body.feedback, []);
  });

  test(`downloads are limited to ${DATA_EXPORTS_PER_HOUR} an hour per person`, async () => {
    const staff = await addStaff(w.owner, "data");
    for (let i = 0; i < DATA_EXPORTS_PER_HOUR; i++) assert.equal((await staff.get("/api/account/data.json")).status, 200, `download ${i + 1}`);
    const r = await staff.get("/api/account/data.json");
    assert.equal(r.status, 429);
    assert.equal(r.body.code, "data_export_limited");
    assert.equal((await w.owner.get("/api/account/data.json")).status, 200);
  });
});

describe("retention", () => {
  before(async () => {
    await setupWorkspace(app, "keep");
  });
  afterEach(async () => {
    await app.run("delete from client_errors");
    await app.run("delete from feedback");
    await app.run("delete from deletion_requests where owner_id = 'owner-keep'");
  });

  async function seed(now: number) {
    const ago = (days: number) => new Date(now - days * DAY);
    await app.run(
      "insert into client_errors (kind, message, created_at) values ('error', 'old', ?), ('error', 'new', ?)",
      ago(CLIENT_ERROR_RETENTION_DAYS + 1),
      ago(CLIENT_ERROR_RETENTION_DAYS - 1),
    );
    await app.run(
      "insert into feedback (user_id, owner_id, message, created_at) values ('tenant-keep', 'owner-keep', 'old', ?), ('tenant-keep', 'owner-keep', 'new', ?)",
      ago(FEEDBACK_RETENTION_DAYS + 1),
      ago(FEEDBACK_RETENTION_DAYS - 1),
    );
    const old = ago(CLOSED_DELETION_REQUEST_RETENTION_DAYS + 1);
    const recent = ago(CLOSED_DELETION_REQUEST_RETENTION_DAYS - 1);
    await app.run(
      `insert into deletion_requests (requester_id, owner_id, role, status, reason, created_at) values
        ('tenant-keep', 'owner-keep', 'tenant', 'declined', 'old declined', ?),
        ('tenant-keep', 'owner-keep', 'tenant', 'cancelled', 'old cancelled', ?),
        ('tenant-keep', 'owner-keep', 'tenant', 'approved', 'recent approved', ?),
        ('tenant-keep', 'owner-keep', 'tenant', 'pending', 'old pending', ?)`,
      old,
      old,
      recent,
      old,
    );
  }

  test("error reports go after 30 days, feedback and answered deletion requests after 12 months, open requests never", async () => {
    const now = Date.now();
    await seed(now);
    assert.deepEqual(await pruneTrustData(now), { clientErrors: 1, feedback: 1, deletionRequests: 2 });
    assert.deepEqual(
      (await app.sql<{ message: string }>("select message from client_errors")).map((r) => r.message),
      ["new"],
    );
    assert.deepEqual(
      (await app.sql<{ message: string }>("select message from feedback where owner_id = 'owner-keep'")).map((r) => r.message),
      ["new"],
    );
    assert.deepEqual(
      (await app.sql<{ reason: string }>("select reason from deletion_requests where owner_id = 'owner-keep' order by id")).map((r) => r.reason),
      ["recent approved", "old pending"],
    );
    assert.deepEqual(await pruneTrustData(now), { clientErrors: 0, feedback: 0, deletionRequests: 0 });
  });

  test("the daily cycle's pruning step runs the same retention", async () => {
    const now = Date.now();
    await seed(now);
    const r = await pruneExpired(now);
    assert.deepEqual(r.trust, { clientErrors: 1, feedback: 1, deletionRequests: 2 });
  });
});

describe("abuse limits on error reports and feedback", () => {
  const report = (ip: string, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
    app.call(null, "POST", "/api/client-errors", { kind: "error", path: "/rent", version: "1.0.0", ...body }, { "cf-connecting-ip": ip, ...extra });
  const stored = async () => (await app.sql<{ message: string }>("select message from client_errors order by id")).map((r) => r.message);
  const fill = (key: string, windowMs: number, count: number) =>
    app.run(
      "insert into rate_limits (key, bucket, count, updated_at) values (?, ?, ?, now()) on conflict (key, bucket) do update set count = excluded.count",
      key,
      String(Math.floor(Date.now() / windowMs)),
      count,
    );
  let w: Awaited<ReturnType<typeof setupWorkspace>>;
  before(async () => {
    w = await setupWorkspace(app, "abuse");
  });
  afterEach(async () => {
    await app.run("delete from client_errors");
    await app.run("delete from feedback where owner_id = 'owner-abuse'");
    await app.run("delete from rate_limits where key like 'client-errors%' or key like 'feedback%'");
  });

  test("an error report needs the client header, a known kind and a small body, and is scrubbed before it is kept", async () => {
    assert.equal((await report("198.51.100.1", { message: "x" }, { "x-pos-client": "0" })).status, 403);
    assert.equal((await report("198.51.100.1", { kind: "virus", message: "x" })).status, 400);
    assert.equal((await report("198.51.100.1", { message: "x".repeat(CLIENT_ERROR_MAX_BYTES) })).status, 413);
    const ok = await report("198.51.100.1", { message: "TypeError: asha@example.in paid via asha@okaxis, call 98765 43210" });
    assert.equal(ok.status, 204);
    assert.deepEqual(await stored(), ["TypeError: [email] paid via [upi], call [number]"]);
  });

  test("the same error is kept once an hour, however many people hit it", async () => {
    for (const ip of ["198.51.100.2", "198.51.100.3", "198.51.100.4"]) assert.equal((await report(ip, { message: "TypeError: boom" })).status, 204);
    assert.deepEqual(await stored(), ["TypeError: boom"]);
  });

  test(`one address can send ${CLIENT_ERRORS_PER_IP_HOUR} reports an hour, and every answer looks the same`, async () => {
    for (let i = 0; i <= CLIENT_ERRORS_PER_IP_HOUR; i++) assert.equal((await report("198.51.100.5", { message: `Error ${i}` })).status, 204);
    assert.equal((await stored()).length, CLIENT_ERRORS_PER_IP_HOUR);
    assert.equal((await report("198.51.100.6", { message: "Error from a neighbour" })).status, 204);
    assert.equal((await stored()).length, CLIENT_ERRORS_PER_IP_HOUR + 1);
  });

  test("IPv6 addresses in the same /64 share one budget, so rotating the last half doesn't get around it", async () => {
    for (let i = 0; i < CLIENT_ERRORS_PER_IP_HOUR; i++) await report(`2001:db8:1:2::${(i + 1).toString(16)}`, { message: `v6 error ${i}` });
    await report("2001:db8:1:2:ffff:ffff:ffff:ffff", { message: "one more" });
    assert.equal((await stored()).length, CLIENT_ERRORS_PER_IP_HOUR);
    await report("2001:db8:1:3::1", { message: "next network" });
    assert.equal((await stored()).length, CLIENT_ERRORS_PER_IP_HOUR + 1);
  });

  test("public receipt and pay-link checks count by the real address, so a forged x-real-ip doesn't reset the limit", async () => {
    const hour = 60 * 60_000;
    await fill("verify:203.0.113.9", hour, 60);
    await fill("pay:203.0.113.9", hour, 120);
    const as = (path: string, forged: string) => app.call(null, "GET", path, undefined, { "cf-connecting-ip": "203.0.113.9", "x-real-ip": forged });
    assert.equal((await as("/api/verify/1-aaaaaaaaaaaa", "10.0.0.1")).status, 429);
    assert.equal((await as("/api/pay/1-aaaaaaaaaaaa", "10.0.0.2")).status, 429);
    assert.equal((await as("/api/pay/u/1-aaaaaaaaaaaa", "10.0.0.3")).status, 429);
    await app.run("delete from rate_limits where key like 'verify:%' or key like 'pay:%'");
  });

  test("the whole site keeps at most a day's worth of reports", async () => {
    await fill("client-errors-global", DAY, CLIENT_ERRORS_PER_DAY);
    assert.equal((await report("198.51.100.7", { message: "Error past the daily cap" })).status, 204);
    assert.deepEqual(await stored(), []);
  });

  test("addresses are grouped for limits without trusting odd header values", () => {
    assert.equal(ipRateKey("203.0.113.9"), "203.0.113.9");
    assert.equal(ipRateKey("::ffff:203.0.113.9"), "203.0.113.9");
    assert.equal(ipRateKey("2001:DB8:0001:0002:aaaa:bbbb:cccc:dddd"), "2001:db8:1:2::/64");
    assert.equal(ipRateKey("2001:db8::1"), "2001:db8:0:0::/64");
    assert.equal(ipRateKey("::1"), "0:0:0:0::/64");
    assert.equal(ipRateKey("1::2::3"), "1::2::3");
    assert.equal(ipRateKey("x".repeat(500)).length, 64);
  });

  test("feedback must have words and fit in 2,000 characters", async () => {
    assert.equal((await w.tenant.post("/api/feedback", { message: "   " })).body.code, "feedback_empty");
    assert.equal((await w.tenant.post("/api/feedback", { message: "a".repeat(2_001) })).body.code, "feedback_long");
  });

  test(`feedback is limited to ${FEEDBACK_PER_HOUR} an hour per person, and others can still send`, async () => {
    for (let i = 0; i < FEEDBACK_PER_HOUR; i++) assert.equal((await w.tenant.post("/api/feedback", { message: `Idea ${i}` })).status, 200);
    const r = await w.tenant.post("/api/feedback", { message: "One more idea" });
    assert.equal(r.status, 429);
    assert.equal(r.body.code, "feedback_limited");
    assert.equal((await w.owner.post("/api/feedback", { message: "From the owner" })).status, 200);
  });

  test(`feedback is limited to ${FEEDBACK_PER_DAY} a day per person`, async () => {
    await fill("feedback-day:tenant-abuse", DAY, FEEDBACK_PER_DAY);
    const r = await w.tenant.post("/api/feedback", { message: "Tomorrow's idea" });
    assert.equal(r.status, 429);
    assert.equal(r.body.error, "Thanks, we've had a lot of messages from you today. Try again tomorrow.");
  });

  test("the same feedback sent twice is kept once, and the person isn't told off for it", async () => {
    assert.equal((await w.tenant.post("/api/feedback", { message: "The PDF is blank" })).status, 200);
    assert.equal((await w.tenant.post("/api/feedback", { message: "  the pdf   is BLANK " })).status, 200);
    const rows = await app.sql("select id from feedback where user_id = 'tenant-abuse'");
    assert.equal(rows.length, 1);
  });

  test(`after ${FEEDBACK_PER_DAY_ALL} messages in a day from everyone, feedback says to try later and keeps nothing`, async () => {
    await fill("feedback-all", DAY, FEEDBACK_PER_DAY_ALL);
    const r = await w.owner.post("/api/feedback", { message: "Past the site's cap" });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "feedback_unavailable");
    assert.deepEqual(await app.sql("select id from feedback where owner_id = 'owner-abuse'"), []);
  });
});

describe("AI busy limiter", () => {
  beforeEach(() => resetAiBusy());
  after(() => resetAiBusy());

  const minute = Date.UTC(2031, 0, 1, 0, 0, 0);

  test("a call with a free slot runs and returns its result", async () => {
    assert.equal(await withAiSlot(async () => 42, minute + 1_000), 42);
  });

  test("after the provider says it is busy, calls are refused straight away without reaching it", async () => {
    const now = minute + 61_000;
    markAiBusy(10_000, now);
    assert.equal(aiBusyFor(now), 10_000);
    let ran = false;
    await assert.rejects(
      withAiSlot(async () => {
        ran = true;
      }, now + 1_000),
      (e: unknown) => isAiBusy(e) && (e as AiBusyError).retryAfterMs === 9_000,
    );
    assert.equal(ran, false);
    assert.equal(aiBusyFor(now + 10_000), 0);
    assert.equal(await withAiSlot(async () => "ok", now + 10_000), "ok");
  });

  test("the busy window defaults to 20 seconds, is kept between 1 and 60 seconds and never shortened", () => {
    const now = minute;
    markAiBusy(null, now);
    assert.equal(aiBusyFor(now), 20_000);
    resetAiBusy();
    markAiBusy(10, now);
    assert.equal(aiBusyFor(now), 1_000);
    resetAiBusy();
    markAiBusy(10 * 60_000, now);
    assert.equal(aiBusyFor(now), 60_000);
    markAiBusy(1_000, now);
    assert.equal(aiBusyFor(now), 60_000);
  });

  test("calls that start together can't all pass the in-flight cap while they wait for the database", async () => {
    setBindings({ ...BASE, AI_MAX_IN_FLIGHT: "2" });
    const now = minute + 2 * 60_000;
    const gates: (() => void)[] = [];
    const slow = () =>
      withAiSlot(
        () =>
          new Promise<string>((resolve) => {
            gates.push(() => resolve("done"));
          }),
        now,
      );
    const calls = [slow(), slow(), slow()];
    const third = calls[2];
    await assert.rejects(third, (e: unknown) => isAiBusy(e) && (e as AiBusyError).retryAfterMs === 5_000);
    while (gates.length < 2) await new Promise((r) => setTimeout(r, 5));
    gates.forEach((open) => open());
    assert.deepEqual(await Promise.all(calls.slice(0, 2)), ["done", "done"]);
    assert.equal(await withAiSlot(async () => "next", now), "next");
  });

  test("a failed call gives its slot back", async () => {
    setBindings({ ...BASE, AI_MAX_IN_FLIGHT: "1" });
    const now = minute + 3 * 60_000;
    await assert.rejects(
      withAiSlot(async () => {
        throw new Error("provider timeout");
      }, now),
      /provider timeout/,
    );
    assert.equal(await withAiSlot(async () => "free", now), "free");
  });

  test("the per-minute cap is shared through the database and makes the rest of the minute busy", async () => {
    setBindings({ ...BASE, AI_PER_MINUTE: "2" });
    const now = minute + 4 * 60_000 + 10_000;
    assert.equal(await withAiSlot(async () => 1, now), 1);
    assert.equal(await withAiSlot(async () => 2, now), 2);
    let ran = false;
    await assert.rejects(
      withAiSlot(async () => {
        ran = true;
      }, now),
      (e: unknown) => isAiBusy(e) && (e as AiBusyError).retryAfterMs === 50_000,
    );
    assert.equal(ran, false);
    assert.equal(aiBusyFor(now), 50_000);
  });

  test("only AiBusyError counts as busy", () => {
    assert.equal(isAiBusy(new AiBusyError(1_000)), true);
    assert.equal(isAiBusy(new Error("AI is busy")), false);
    assert.equal(isAiBusy(null), false);
  });
});
