import { after, before, test, describe } from "node:test";
import assert from "node:assert/strict";
import { addDays, addMonths, todayIST } from "../../server/core/util.ts";
import { startApp, type Client, type TestApp, chargeFor, setupWorkspace } from "../helpers.ts";
import { previewFor } from "../../server/preview.ts";
import { MAX_PHOTO_BYTES } from "../../server/core/storage.ts";

describe("collections", () => {
  let app: TestApp;
  let owner: Client;
  let tenant: Client;
  let otherOwner: Client;
  let tenancyId = 0;
  let tenantId = 0;
  let cur = "";

  before(async () => {
    app = await startApp();
    const ws = await setupWorkspace(app, "col");
    ({ owner, tenant, tenancyId, tenantId, cur } = ws);
    otherOwner = app.signIn({
      id: "owner-other-col",
      email: "other-col@example.in",
      name: "Meena",
    });
    assert.equal((await otherOwner.post("/api/onboard", { fullName: "Meena" })).status, 200);
  });

  after(async () => {
    await app?.close();
  });

  test("follow-ups can be logged, read on charge/ledger/round, and deleted; roles and owners are isolated", async () => {
    const prevMonth = addMonths(cur, -1);
    const cPrev = await chargeFor(owner, tenancyId, prevMonth);
    const cCur = await chargeFor(owner, tenancyId, cur);
    const today = todayIST();
    const inThreeDays = addDays(today, 3);

    assert.equal((await tenant.get("/api/collections/round")).status, 403);
    assert.equal((await tenant.post(`/api/charges/${cPrev.id}/followups`, { kind: "call" })).status, 403);
    assert.equal((await otherOwner.get(`/api/charges/${cPrev.id}/followups`)).status, 404);
    assert.equal(
      (
        await otherOwner.post(`/api/charges/${cPrev.id}/followups`, {
          kind: "call",
          note: "nope",
        })
      ).status,
      404,
    );

    assert.equal(
      (
        await owner.post(`/api/charges/${cPrev.id}/followups`, {
          kind: "promise",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await owner.post(`/api/charges/${cPrev.id}/followups`, {
          kind: "promise",
          promiseOn: addDays(today, -1),
        })
      ).status,
      400,
    );
    assert.equal((await owner.post(`/api/charges/${cPrev.id}/followups`, { kind: "snooze" })).status, 400);
    assert.equal(
      (
        await owner.post(`/api/charges/${cPrev.id}/followups`, {
          kind: "note",
          note: "   ",
        })
      ).status,
      400,
    );

    const pRes = await owner.post(`/api/charges/${cPrev.id}/followups`, {
      kind: "promise",
      promiseOn: inThreeDays,
      promiseAmount: cPrev.balance,
      note: "Will UPI on Friday",
    });
    assert.equal(pRes.status, 200);
    assert.ok(pRes.body.id);

    const ownerCharge = await owner.get(`/api/charges/${cPrev.id}`);
    assert.equal(ownerCharge.status, 200);
    assert.equal(ownerCharge.body.charge.followUp.state, "promised");
    assert.equal(ownerCharge.body.charge.followUp.promiseOn, inThreeDays);

    const tenantCharge = await tenant.get(`/api/charges/${cPrev.id}`);
    assert.equal(tenantCharge.status, 200);
    assert.equal(tenantCharge.body.charge.followUp, undefined);

    const ledger = await owner.get("/api/ledger");
    const prevRow = ledger.body.rows.find((r: { id: number }) => r.id === cPrev.id);
    assert.equal(prevRow.followUp.state, "promised");

    const round = await owner.get("/api/collections/round");
    assert.equal(round.status, 200);
    assert.ok(round.body.later.some((r: { id: number }) => r.id === cPrev.id));
    assert.ok(!round.body.queue.some((r: { id: number }) => r.id === cPrev.id));

    const dash = await owner.get("/api/dashboard");
    assert.equal(dash.status, 200);
    assert.ok(dash.body.round.onHold >= 1);
    const dashOverdue = dash.body.overdue.find((r: { id: number }) => r.id === cPrev.id);
    assert.equal(dashOverdue?.followUp?.state, "promised");

    const tDetail = await owner.get(`/api/tenants/${tenantId}`);
    assert.equal(tDetail.status, 200);
    const tdRow = tDetail.body.ledger.find((r: { id: number }) => r.id === cPrev.id);
    assert.equal(tdRow?.followUp?.state, "promised");

    const rem = await owner.post("/api/charges/bulk/reminded", {
      ids: [cCur.id],
    });
    assert.equal(rem.status, 200);
    assert.equal(rem.body.count, 1);

    const roundAfterRem = await owner.get("/api/collections/round");
    assert.ok(roundAfterRem.body.done.reminded >= 1);
    const curRow = (await owner.get(`/api/charges/${cCur.id}`)).body.charge;
    assert.ok(curRow.followUp?.remindedAt);
    assert.equal(curRow.followUp?.lastKind, "remind");

    assert.equal((await otherOwner.del(`/api/followups/${pRes.body.id}`)).status, 404);
    assert.equal((await owner.del(`/api/followups/${pRes.body.id}`)).status, 200);

    const hist = await owner.get(`/api/charges/${cPrev.id}/followups`);
    assert.equal(hist.status, 200);
    assert.equal(hist.body.notes.length, 0);
  });

  test("bulk follow-ups and bulk cash settlement update charges, skip pending/paid, and enforce rules", async () => {
    const m2 = addMonths(cur, -2);
    const m1 = addMonths(cur, -1);
    const c2 = await chargeFor(owner, tenancyId, m2);
    const c1 = await chargeFor(owner, tenancyId, m1);
    const cCur = await chargeFor(owner, tenancyId, cur);
    const today = todayIST();

    const snoozeDate = addDays(today, 2);
    const bf = await owner.post("/api/charges/bulk/followups", {
      ids: [c2.id, c1.id],
      kind: "snooze",
      followUpOn: snoozeDate,
      note: "Travelling",
    });
    assert.equal(bf.status, 200);
    assert.equal(bf.body.count, 2);

    assert.equal((await otherOwner.post("/api/charges/bulk/paid", { ids: [c2.id] })).status, 404);
    assert.equal(
      (
        await owner.post("/api/charges/bulk/paid", {
          ids: [c2.id],
          paidOn: addDays(today, 1),
        })
      ).status,
      400,
    );

    const pend = await tenant.post(`/api/charges/${cCur.id}/payments`, {
      amount: cCur.balance,
      method: "upi",
      utr: "412345678901",
    });
    assert.equal(pend.status, 200);

    const paid = await owner.post("/api/charges/bulk/paid", {
      ids: [c2.id, c1.id, cCur.id],
      paidOn: today,
      note: "Cash collected together",
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.count, 2);
    assert.equal(paid.body.skipped, 1);
    assert.equal(paid.body.total, c2.balance + c1.balance);
    assert.equal(paid.body.paymentIds.length, 2);

    assert.equal((await owner.post("/api/charges/bulk/paid", { ids: [c2.id, cCur.id] })).status, 409);

    assert.equal((await owner.post(`/api/payments/${pend.body.paymentId}/confirm`)).status, 200);
    const cCurAfter = await chargeFor(owner, tenancyId, cur);
    assert.equal(cCurAfter.balance, 0);
    const round = await owner.get("/api/collections/round");
    assert.equal(round.status, 200);
    assert.ok(round.body.done.collected >= c2.balance + c1.balance);
    assert.ok(round.body.done.payments >= 2);
  });

  test("bulk waive-fees waives unwaived late fees across charges and skips fees already covered by payments", async () => {
    const ws2 = await setupWorkspace(app, "fee");
    const c1 = await chargeFor(ws2.owner, ws2.tenancyId, addMonths(ws2.cur, -1));
    const c2 = await chargeFor(ws2.owner, ws2.tenancyId, ws2.cur);
    const today = todayIST();

    await app.sql(
      "insert into charge_adjustments (owner_id, charge_id, kind, period, amount, created_at) values (?, ?, 'late_fee', 'once', 250, ?)",
      "owner-fee",
      c1.id,
      today,
    );
    await app.sql(
      "insert into charge_adjustments (owner_id, charge_id, kind, period, amount, created_at) values (?, ?, 'late_fee', 'once', 300, ?)",
      "owner-fee",
      c2.id,
      today,
    );

    assert.equal(
      (
        await ws2.owner.post("/api/charges/bulk/waive-fees", {
          ids: [c1.id],
          reason: " ",
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await otherOwner.post("/api/charges/bulk/waive-fees", {
          ids: [c1.id],
          reason: "x",
        })
      ).status,
      404,
    );

    const c1Live = await chargeFor(ws2.owner, ws2.tenancyId, addMonths(ws2.cur, -1));
    assert.equal(c1Live.balance, 10250);
    assert.equal(
      (
        await ws2.owner.post(`/api/charges/${c1.id}/payments`, {
          amount: c1Live.balance,
          method: "cash",
        })
      ).status,
      200,
    );

    const res = await ws2.owner.post("/api/charges/bulk/waive-fees", {
      ids: [c1.id, c2.id],
      reason: "Festival waiver",
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.waived, 1);
    assert.equal(res.body.skippedPaid, 1);
    assert.equal(res.body.amount, 300);
    assert.equal(res.body.charges, 1);

    const c2After = await chargeFor(ws2.owner, ws2.tenancyId, ws2.cur);
    assert.equal(c2After.balance, 10000);
  });
});

describe("meters", () => {
  let app: TestApp;
  let owner: Client;
  let unitId = 0;
  let tenancyId = 0;
  let cur = "";

  before(async () => {
    app = await startApp();
    const ws = await setupWorkspace(app);
    ({ owner, tenancyId, cur } = ws);
    unitId = ws.unitIds[0];
    const first = await owner.post("/api/meters", {
      unitId,
      kind: "electricity",
      reading: 1000,
      addToRent: false,
    });
    assert.equal(first.status, 200);
  });

  after(async () => {
    await app?.close();
  });

  async function newReading() {
    const [last] = await app.sql<{ m: number }>("select max(reading) as m from meter_readings where unit_id = ?", unitId);
    const meter = last.m + 100;
    const r = await owner.post("/api/meters", {
      unitId,
      kind: "electricity",
      reading: meter,
      addToRent: false,
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.amount, 800);
    assert.equal(r.body.applied, false);
    return r.body.id as number;
  }

  const charge = () => chargeFor(owner, tenancyId, cur);
  const statuses = (rs: { status: number }[]) => rs.map((r) => r.status).sort();

  async function linkedCharge(readingId: number) {
    const [r] = await app.sql<{ charge_id: number | null }>("select charge_id from meter_readings where id = ?", readingId);
    return r ? r.charge_id : undefined;
  }

  test("applying the same bill twice adds it once", async () => {
    const before = await charge();
    const id = await newReading();
    assert.equal((await owner.post(`/api/meters/${id}/apply`)).status, 200);
    assert.equal((await owner.post(`/api/meters/${id}/apply`)).status, 409);
    const after = await charge();
    assert.equal(after.amount, before.amount + 800);
    assert.equal(after.extra, before.extra + 800);
    assert.equal(await linkedCharge(id), after.id);
  });

  test("two applies at once add the bill once", async () => {
    const before = await charge();
    const id = await newReading();
    const rs = await Promise.all([owner.post(`/api/meters/${id}/apply`), owner.post(`/api/meters/${id}/apply`)]);
    assert.deepEqual(statuses(rs), [200, 409]);
    const after = await charge();
    assert.equal(after.amount, before.amount + 800);
    assert.equal(after.extra, before.extra + 800);
  });

  test("deleting a billed reading twice at once takes the bill off once", async () => {
    const id = await newReading();
    assert.equal((await owner.post(`/api/meters/${id}/apply`)).status, 200);
    const before = await charge();
    const rs = await Promise.all([owner.del(`/api/meters/${id}`), owner.del(`/api/meters/${id}`)]);
    assert.deepEqual(statuses(rs), [200, 404]);
    const after = await charge();
    assert.equal(after.amount, before.amount - 800);
    assert.equal(after.extra, before.extra - 800);
    assert.equal(await linkedCharge(id), undefined, "the reading is gone");
  });

  const FAIL_TRIGGER = `
  create or replace function pos_test_fail() returns trigger language plpgsql as $$
  begin raise exception 'boom'; end $$;
  create trigger pos_test_fail before update of amount on charges for each row execute function pos_test_fail();`;
  const DROP_FAIL = "drop trigger pos_test_fail on charges";

  test("a failure half-way through leaves no partial state", async (t) => {
    t.mock.method(console, "error", () => {});
    const id = await newReading();
    await app.run(FAIL_TRIGGER);
    try {
      const before = await charge();
      assert.equal((await owner.post(`/api/meters/${id}/apply`)).status, 500);
      assert.equal(await linkedCharge(id), null, "the link was rolled back");
      assert.equal((await charge()).amount, before.amount);
    } finally {
      await app.run(DROP_FAIL);
    }
    assert.equal((await owner.post(`/api/meters/${id}/apply`)).status, 200);
    const billed = await charge();
    await app.run(FAIL_TRIGGER);
    try {
      assert.equal((await owner.del(`/api/meters/${id}`)).status, 500);
      assert.equal(await linkedCharge(id), billed.id, "the reading and its link are still there");
      assert.equal((await charge()).amount, billed.amount);
    } finally {
      await app.run(DROP_FAIL);
    }
    assert.equal((await owner.del(`/api/meters/${id}`)).status, 200);
  });

  test("a bill can be removed after a partial payment that still fits", async () => {
    const id = await newReading();
    assert.equal((await owner.post(`/api/meters/${id}/apply`)).status, 200);
    const billed = await charge();
    const pay = await owner.post(`/api/charges/${billed.id}/payments`, {
      amount: 5000,
      method: "cash",
    });
    assert.equal(pay.status, 200);
    assert.equal((await owner.del(`/api/meters/${id}`)).status, 200);
    const after = await charge();
    assert.equal(after.amount, billed.amount - 800);
    assert.equal(after.paid, 5000);
  });

  test("a bill can't be removed when the rent would end up overpaid", async () => {
    const id = await newReading();
    assert.equal((await owner.post(`/api/meters/${id}/apply`)).status, 200);
    const billed = await charge();
    const pay = await owner.post(`/api/charges/${billed.id}/payments`, {
      amount: billed.balance,
      method: "bank",
    });
    assert.equal(pay.status, 200);
    const r = await owner.del(`/api/meters/${id}`);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /Void the payment first/);
    const after = await charge();
    assert.equal(after.amount, billed.amount, "nothing changed");
    assert.equal(after.extra, billed.extra);
    assert.equal(after.status, "paid");
    assert.equal(await linkedCharge(id), billed.id, "the reading is still on the rent");
  });
});

describe("multi-month-payments", () => {
  let app: TestApp;
  let n = 0;

  before(async () => {
    app = await startApp();
  });
  after(async () => {
    await app?.close();
  });

  const workspace = () => setupWorkspace(app, `mm${++n}`);

  async function confirmedTotals(tenancyId: number) {
    return app.sql<{ month: string; amount: number; paid: number }>(
      `select c.month, c.amount, coalesce((select sum(p.amount) from payments p where p.charge_id = c.id and p.status = 'confirmed'), 0) as paid
     from charges c where c.tenancy_id = ? order by c.month`,
      tenancyId,
    );
  }

  test("the owner records one payment for three months: one batch, one receipt with a month-wise breakdown", async () => {
    const w = await workspace();
    const r = await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
      amount: 30000,
      method: "bank",
      utr: "NEFT123",
      clientKey: "rec-three-months",
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.months, 3);
    assert.equal(r.body.amount, 30000);
    assert.equal(r.body.paymentIds.length, 3);
    for (const m of [addMonths(w.cur, -2), addMonths(w.cur, -1), w.cur]) {
      const c = await chargeFor(w.owner, w.tenancyId, m);
      assert.equal(c.status, "paid", m);
    }
    const docs = await app.sql("select id from documents where batch_id = ?", r.body.batchId);
    assert.equal(docs.length, 1);
    const numbers = new Set<string>();
    for (const id of r.body.paymentIds) {
      const issued = await w.owner.post(`/api/payments/${id}/receipt`);
      assert.equal(issued.status, 200);
      numbers.add(issued.body.number);
      const model = await w.owner.get(`/api/payments/${id}/receipt.json`);
      assert.equal(model.status, 200);
      assert.equal(model.body.amount, 30000);
      assert.equal(model.body.lines.length, 3);
      assert.equal(model.body.month, addMonths(w.cur, -2));
      assert.equal(model.body.monthTo, w.cur);
      assert.equal(model.body.balance, 0);
    }
    assert.equal(numbers.size, 1);
    const mine = await w.tenant.get("/api/receipts");
    assert.equal(mine.body.length, 1);
    assert.equal(mine.body[0].amount, 30000);
    assert.equal(mine.body[0].months, 3);
    const c = await chargeFor(w.owner, w.tenancyId, w.cur);
    const full = await w.owner.get(`/api/charges/${c.id}`);
    assert.equal(full.body.charge.payments[0].batch.amount, 30000);
    assert.equal(full.body.charge.payments[0].batch.months, 3);
  });

  test("a partial payment fills the oldest months and leaves the rest on the next one", async () => {
    const w = await workspace();
    const r = await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
      amount: 15000,
      method: "cash",
    });
    assert.equal(r.status, 200);
    const rows = await confirmedTotals(w.tenancyId);
    assert.deepEqual(
      rows.map((x) => x.paid),
      [10000, 5000, 0],
    );
    assert.equal((await chargeFor(w.owner, w.tenancyId, addMonths(w.cur, -1))).status, "partial");
  });

  test("advance rent creates the upcoming months, and they don't count as outstanding", async () => {
    const w = await workspace();
    const plan = await w.owner.get(`/api/tenancies/${w.tenancyId}/pay-plan?through=${addMonths(w.cur, 2)}`);
    assert.equal(plan.status, 200);
    assert.equal(plan.body.plan.total, 50000);
    assert.equal(plan.body.plan.lines.filter((l: { advance: boolean }) => l.advance).length, 2);
    assert.equal((await confirmedTotals(w.tenancyId)).length, 3);

    const r = await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
      throughMonth: addMonths(w.cur, 2),
      method: "upi",
    });
    assert.equal(r.status, 200);
    const rows = await confirmedTotals(w.tenancyId);
    assert.equal(rows.length, 5);
    assert.ok(rows.every((x) => x.paid === x.amount));
    const dash = await w.owner.get("/api/dashboard");
    assert.equal(dash.body.outstanding, 0);
    assert.equal(dash.body.advance, 20000);
    const home = await w.tenant.get("/api/tenant/home");
    assert.equal(home.body.outstanding.length, 0);
    assert.deepEqual(
      home.body.advance.map((x: { month: string }) => x.month),
      [addMonths(w.cur, 1), addMonths(w.cur, 2)],
    );
    assert.equal(
      (
        await app.call(null, "POST", "/api/cron/daily", undefined, {
          "x-cron-secret": "test-cron-secret",
        })
      ).status,
      200,
    );
    assert.equal((await confirmedTotals(w.tenancyId)).length, 5);
  });

  test("overpayment is refused with the most that can be paid; nothing is written", async () => {
    const w = await workspace();
    await w.owner.patch("/api/automations/advance_rent", {
      enabled: true,
      config: { maxMonthsAhead: 2 },
    });
    const r = await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
      amount: 50001,
      method: "cash",
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "over_max");
    assert.equal(r.body.max, 50000);
    assert.equal((await confirmedTotals(w.tenancyId)).length, 3);
    const none = await app.sql("select id from payment_batches where tenancy_id = ?", w.tenancyId);
    assert.equal(none.length, 0);
  });

  test("advance rent stops at the lease end", async () => {
    const w = await workspace();
    assert.equal(
      (
        await w.owner.patch(`/api/tenancies/${w.tenancyId}`, {
          endDate: `${addMonths(w.cur, 1)}-15`,
        })
      ).status,
      200,
    );
    const plan = await w.owner.get(`/api/tenancies/${w.tenancyId}/pay-plan`);
    assert.deepEqual(
      plan.body.months.map((m: { month: string }) => m.month),
      [addMonths(w.cur, -2), addMonths(w.cur, -1), w.cur, addMonths(w.cur, 1)],
    );
    const r = await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
      throughMonth: addMonths(w.cur, 2),
      method: "cash",
    });
    assert.equal(r.status, 400);
    assert.equal(r.body.code, "beyond_limit");
  });

  test("the same submission sent twice (or twice at once) is saved once", async () => {
    const w = await workspace();
    const send = () =>
      w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
        amount: 20000,
        method: "cash",
        clientKey: "tap-123456",
      });
    const [a, b] = await Promise.all([send(), send()]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal(a.body.batchId, b.body.batchId);
    assert.equal([a.body.duplicate, b.body.duplicate].filter(Boolean).length, 1);
    const later = await send();
    assert.equal(later.status, 200);
    assert.equal(later.body.duplicate, true);
    assert.equal(later.body.batchId, a.body.batchId);
    const rows = await confirmedTotals(w.tenancyId);
    assert.equal(
      rows.reduce((s, x) => s + x.paid, 0),
      20000,
    );
    const batches = await app.sql("select id from payment_batches where tenancy_id = ?", w.tenancyId);
    assert.equal(batches.length, 1);
  });

  test("two different payments for everything that's due, at once: one lands, nothing is overpaid", async () => {
    const w = await workspace();
    const pay = (k: string) =>
      w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
        throughMonth: w.cur,
        method: "cash",
        clientKey: k,
      });
    const rs = await Promise.all([pay("race-a-0001"), pay("race-b-0001"), pay("race-c-0001")]);
    assert.equal(rs.filter((r) => r.status === 200).length, 1, JSON.stringify(rs.map((r) => r.body)));
    for (const r of rs.filter((x) => x.status !== 200)) assert.ok([400, 409].includes(r.status));
    const rows = await confirmedTotals(w.tenancyId);
    assert.ok(rows.every((x) => x.paid <= x.amount));
    assert.equal(
      rows.reduce((s, x) => s + x.paid, 0),
      30000,
    );
    const orphan = await app.sql(
      "select b.id from payment_batches b where b.tenancy_id = ? and b.amount <> (select sum(amount) from payments where batch_id = b.id)",
      w.tenancyId,
    );
    assert.equal(orphan.length, 0);
  });

  test("a multi-month payment racing a single-month cash entry never overpays a month", async () => {
    const w = await workspace();
    const c = await chargeFor(w.owner, w.tenancyId, addMonths(w.cur, -2));
    const rs = await Promise.all([
      w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
        throughMonth: w.cur,
        method: "bank",
      }),
      w.owner.post(`/api/charges/${c.id}/payments`, {
        amount: 10000,
        method: "cash",
      }),
    ]);
    assert.ok(rs.some((r) => r.status === 200));
    const rows = await confirmedTotals(w.tenancyId);
    assert.ok(
      rows.every((x) => x.paid <= x.amount),
      JSON.stringify(rows),
    );
  });

  test("a tenant reports a multi-month payment; the owner confirms it once from any of its months", async () => {
    const w = await workspace();
    const r = await w.tenant.post(`/api/tenancies/${w.tenancyId}/payments`, {
      throughMonth: w.cur,
      utr: "533120984467",
      clientKey: "tenant-claim-1",
    });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.status, "pending");
    assert.equal((await chargeFor(w.owner, w.tenancyId, w.cur)).status, "awaiting");
    const twice = await w.tenant.post(`/api/tenancies/${w.tenancyId}/payments`, {
      throughMonth: w.cur,
    });
    assert.equal(twice.status, 409);
    const c = await chargeFor(w.owner, w.tenancyId, w.cur);
    assert.equal((await w.tenant.post(`/api/charges/${c.id}/payments`, {})).status, 409);

    const [first, second] = await Promise.all([
      w.owner.post(`/api/payments/${r.body.paymentIds[2]}/confirm`),
      w.owner.post(`/api/payments/${r.body.paymentIds[0]}/confirm`),
    ]);
    assert.deepEqual([first.status, second.status].sort(), [200, 409]);
    const rows = await confirmedTotals(w.tenancyId);
    assert.ok(rows.every((x) => x.paid === x.amount));
    const docs = await app.sql("select id from documents where batch_id = ?", r.body.batchId);
    assert.equal(docs.length, 1);
  });

  test("confirming a claim that no longer fits confirms none of its months", async () => {
    const w = await workspace();
    const r = await w.tenant.post(`/api/tenancies/${w.tenancyId}/payments`, {
      amount: 30000,
    });
    assert.equal(r.status, 200);
    const mid = await chargeFor(w.owner, w.tenancyId, addMonths(w.cur, -1));
    assert.equal(
      (
        await w.owner.post(`/api/charges/${mid.id}/payments`, {
          amount: 10000,
          method: "cash",
        })
      ).status,
      200,
    );
    const res = await w.owner.post(`/api/payments/${r.body.paymentIds[0]}/confirm`);
    assert.equal(res.status, 409);
    const statuses = await app.sql<{ status: string }>("select status from payments where batch_id = ?", r.body.batchId);
    assert.ok(statuses.every((s) => s.status === "pending"));
    assert.equal((await w.owner.post(`/api/payments/${r.body.paymentIds[1]}/reject`)).status, 200);
    const rejected = await app.sql<{ status: string }>("select status from payments where batch_id = ?", r.body.batchId);
    assert.ok(rejected.every((s) => s.status === "rejected"));
    assert.equal((await w.owner.del(`/api/payments/${r.body.paymentIds[0]}`)).status, 200);
    assert.equal((await app.sql("select id from payment_batches where id = ?", r.body.batchId)).length, 0);
    assert.equal((await app.sql("select id from payments where batch_id = ?", r.body.batchId)).length, 0);
  });

  test("voiding a multi-month payment voids every month and keeps the receipt, marked void", async () => {
    const w = await workspace();
    const r = await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
      amount: 25000,
      method: "cash",
    });
    assert.equal(r.status, 200);
    const paymentId = r.body.paymentIds[0];
    const original = await w.owner.get(`/api/payments/${paymentId}/receipt.json`);
    assert.equal(original.status, 200);
    const path = `/api${new URL(original.body.verifyUrl).pathname}`;
    const valid = await app.call(null, "GET", path);
    assert.equal(valid.status, 200);
    assert.match(valid.headers.get("cache-control") ?? "", /no-store/);
    assert.equal(valid.body.voided, false);
    assert.equal(valid.body.voidedOn, null);
    assert.equal(valid.body.amount, 25000);
    assert.equal(valid.body.method, "cash");
    assert.equal(valid.body.months, 3);
    assert.equal(valid.body.issuedOn, original.body.issuedOn);
    assert.ok(Number.isFinite(Date.parse(valid.body.checkedAt)));
    assert.equal(
      (
        await w.owner.post(`/api/payments/${r.body.paymentIds[1]}/void`, {
          reason: "",
        })
      ).status,
      400,
    );
    const v = await w.owner.post(`/api/payments/${r.body.paymentIds[1]}/void`, {
      reason: "Entered twice",
    });
    assert.equal(v.status, 200);
    const rows = await confirmedTotals(w.tenancyId);
    assert.ok(rows.every((x) => x.paid === 0));
    const voided = await app.sql<{ status: string; void_reason: string }>("select status, void_reason from payments where batch_id = ?", r.body.batchId);
    assert.ok(voided.every((x) => x.status === "void" && x.void_reason === "Entered twice"));
    const model = await w.owner.get(`/api/payments/${r.body.paymentIds[0]}/receipt.json`);
    assert.equal(model.status, 200);
    assert.equal(model.body.voided, true);
    const checkedAgain = await app.call(null, "GET", path);
    assert.equal(checkedAgain.status, 200);
    assert.equal(checkedAgain.body.voided, true);
    assert.ok(checkedAgain.body.voidedOn);
    assert.equal((await w.owner.del(`/api/payments/${r.body.paymentIds[0]}`)).status, 409);
    assert.equal(
      (
        await w.owner.post(`/api/payments/${r.body.paymentIds[0]}/void`, {
          reason: "x",
        })
      ).status,
      409,
    );
  });

  test("tenants can't pay ahead when the owner switches advance rent off; the owner still can", async () => {
    const w = await workspace();
    assert.equal((await w.owner.patch("/api/automations/advance_rent", { enabled: false })).status, 200);
    const plan = await w.tenant.get(`/api/tenancies/${w.tenancyId}/pay-plan`);
    assert.equal(plan.body.maxMonthsAhead, 0);
    assert.ok(plan.body.months.every((m: { advance: boolean }) => !m.advance));
    const t = await w.tenant.post(`/api/tenancies/${w.tenancyId}/payments`, {
      throughMonth: addMonths(w.cur, 1),
    });
    assert.equal(t.status, 400);
    const o = await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
      throughMonth: addMonths(w.cur, 1),
      method: "cash",
    });
    assert.equal(o.status, 200);
  });

  test("bad input is refused: no amount, a future date, an unknown method", async () => {
    const w = await workspace();
    const url = `/api/tenancies/${w.tenancyId}/payments`;
    assert.equal((await w.owner.post(url, { method: "cash" })).status, 400);
    assert.equal((await w.owner.post(url, { amount: "abc", method: "cash" })).status, 400);
    assert.equal((await w.owner.post(url, { amount: 100, method: "cheque" })).status, 400);
    assert.equal(
      (
        await w.owner.post(url, {
          amount: 100,
          method: "cash",
          paidOn: "2999-01-01",
        })
      ).status,
      400,
    );
    assert.equal((await w.owner.post(url, { throughMonth: "2026-13x", method: "cash" })).status, 400);
  });

  test("only the owner and the tenant on the tenancy can see or pay; other workspaces get nothing", async () => {
    const w = await workspace();
    const other = await workspace();
    const url = `/api/tenancies/${w.tenancyId}/payments`;
    assert.equal((await other.owner.get(`/api/tenancies/${w.tenancyId}/pay-plan`)).status, 404);
    assert.equal((await other.owner.post(url, { amount: 100, method: "cash" })).status, 404);
    assert.equal((await other.tenant.post(url, { amount: 100 })).status, 404);
    const t2 = await w.owner.post("/api/tenants", {
      fullName: "Meera",
      unitId: w.unitIds[1],
      rent: 8000,
      dueDay: 5,
      startDate: `${w.cur}-01`,
    });
    const inv = await w.owner.post("/api/invites", {
      role: "tenant",
      tenantId: t2.body.id,
    });
    const meera: Client = app.signIn({
      id: `meera-${n}`,
      email: `meera${n}@example.in`,
      name: "Meera",
    });
    assert.equal(
      (
        await meera.post(`/api/invites/${inv.body.token}/claim`, {
          pin: inv.body.pin,
        })
      ).status,
      200,
    );
    assert.equal((await meera.get(`/api/tenancies/${w.tenancyId}/pay-plan`)).status, 404);
    assert.equal((await meera.post(url, { amount: 100 })).status, 404);
    const inv2 = await w.owner.post("/api/invites", {
      role: "staff",
      name: "Raju",
    });
    const staff = app.signIn({
      id: `staff-${n}`,
      email: `staff${n}@example.in`,
      name: "Raju",
    });
    assert.equal(
      (
        await staff.post(`/api/invites/${inv2.body.token}/claim`, {
          pin: inv2.body.pin,
        })
      ).status,
      200,
    );
    assert.equal((await staff.get(`/api/tenancies/${w.tenancyId}/pay-plan`)).status, 403);
    assert.equal((await staff.post(url, { amount: 100, method: "cash" })).status, 403);
    const r = await w.owner.post(url, { amount: 20000, method: "cash" });
    assert.equal(
      (
        await other.owner.post(`/api/payments/${r.body.paymentIds[0]}/void`, {
          reason: "x",
        })
      ).status,
      404,
    );
    assert.equal((await other.owner.get(`/api/payments/${r.body.paymentIds[0]}/receipt.json`)).status, 404);
    assert.equal((await other.tenant.get(`/api/payments/${r.body.paymentIds[0]}/receipt.json`)).status, 404);
    const k = { amount: 1000, method: "cash", clientKey: "shared-key-1" };
    assert.equal((await w.owner.post(url, k)).status, 200);
    const mine = await other.owner.post(`/api/tenancies/${other.tenancyId}/payments`, k);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.duplicate, false);
  });

  test("the database itself refuses an overpaid month and a month from another tenancy", async () => {
    const w = await workspace();
    const c = await chargeFor(w.owner, w.tenancyId, w.cur);
    await assert.rejects(
      app.run(
        "insert into payments (charge_id, amount, method, status, paid_on, created_at) values (?, ?, 'cash', 'confirmed', '2026-01-01', now())",
        c.id,
        c.amount + 1,
      ),
      /pos:payment_exceeds_due/,
    );
    const pend = await app.sql<{ id: number }>(
      "insert into payments (charge_id, amount, method, status, paid_on, created_at) values (?, ?, 'cash', 'pending', '2026-01-01', now()) returning id",
      c.id,
      c.amount,
    );
    await app.run(
      "insert into payments (charge_id, amount, method, status, paid_on, created_at) values (?, 1, 'cash', 'confirmed', '2026-01-01', now())",
      c.id,
    );
    await assert.rejects(app.run("update payments set status = 'confirmed' where id = ?", pend[0].id), /pos:payment_exceeds_due/);
    const other = await workspace();
    const [b] = await app.sql<{ id: number }>(
      "insert into payment_batches (owner_id, tenancy_id, client_key, amount, months, method, paid_on, created_at) values (?, ?, 'k-x', 1, 1, 'cash', '2026-01-01', now()) returning id",
      `owner-mm${n}`,
      other.tenancyId,
    );
    await assert.rejects(
      app.run(
        "insert into payments (charge_id, amount, method, status, paid_on, created_at, batch_id) values (?, 1, 'cash', 'confirmed', '2026-01-01', now(), ?)",
        c.id,
        b.id,
      ),
      /pos:payment_wrong_tenancy/,
    );
  });

  test("removing a unit with multi-month payments on it still works (no dangling batch)", async () => {
    const w = await workspace();
    assert.equal(
      (
        await w.owner.post(`/api/tenancies/${w.tenancyId}/payments`, {
          amount: 20000,
          method: "cash",
        })
      ).status,
      200,
    );
    await app.run("delete from units where id = ?", w.unitIds[0]);
    assert.equal((await app.sql("select id from payment_batches where tenancy_id = ?", w.tenancyId)).length, 0);
  });
});

describe("pay-links", () => {
  let app: TestApp;
  let owner: Client;
  let tenant: Client;
  let tenancyId = 0;
  let cur = "";

  before(async () => {
    app = await startApp();
    ({ owner, tenant, tenancyId, cur } = await setupWorkspace(app, "pay"));
    assert.equal((await owner.patch("/api/profile", { upiId: "asha@okhdfcbank" })).status, 200);
  });

  after(async () => {
    await app?.close();
  });

  const codeOf = (url: string) => new URL(url).pathname.split("/").pop() ?? "";

  test("the owner and the tenant get the same signed pay link for a charge", async () => {
    const c = await chargeFor(owner, tenancyId, cur);
    const a = await owner.get(`/api/charges/${c.id}/pay-link`);
    assert.equal(a.status, 200);
    assert.match(a.body.url, /\/pay\/[0-9a-z]+-[\w-]{12}$/);
    const b = await tenant.get(`/api/charges/${c.id}/pay-link`);
    assert.equal(b.status, 200);
    assert.equal(b.body.url, a.body.url);
  });

  test("anyone with the link sees the amount and the owner's UPI ID, without signing in", async () => {
    const c = await chargeFor(owner, tenancyId, cur);
    const { body } = await owner.get(`/api/charges/${c.id}/pay-link`);
    const r = await app.call(null, "GET", `/api/pay/${codeOf(body.url)}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.amount, c.balance);
    assert.equal(r.body.month, cur);
    assert.equal(r.body.unitLabel, "G-1");
    assert.equal(r.body.tenantFirstName, "Ravi");
    assert.deepEqual(r.body.payee, { name: "Asha", upiId: "asha@okhdfcbank" });
    assert.equal(r.headers.get("cache-control"), "no-store");
    const preview = await previewFor(`/pay/${codeOf(body.url)}`);
    assert.match(preview.title, /^Pay ₹10,000 rent to Asha$/);
  });

  test("a forged or tampered code is refused", async () => {
    const c = await chargeFor(owner, tenancyId, cur);
    const { body } = await owner.get(`/api/charges/${c.id}/pay-link`);
    const code = codeOf(body.url);
    const forged = `${(c.id + 1).toString(36)}-${code.split("-").slice(1).join("-")}`;
    assert.equal((await app.call(null, "GET", `/api/pay/${forged}`)).status, 404);
    assert.equal((await app.call(null, "GET", "/api/pay/nonsense")).status, 404);
    assert.match((await previewFor(`/pay/${forged}`)).title, /isn't valid/);
  });

  test("once the tenant reports a payment, the link shows it awaiting and asks for nothing more", async () => {
    const c = await chargeFor(owner, tenancyId, cur);
    const { body } = await tenant.get(`/api/charges/${c.id}/pay-link`);
    assert.equal((await tenant.post(`/api/charges/${c.id}/payments`, { utr: "533120984467" })).status, 200);
    const r = await app.call(null, "GET", `/api/pay/${codeOf(body.url)}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.status, "awaiting");
    assert.equal(r.body.amount, 0);
    assert.equal(r.body.pending, c.balance);
  });

  test("a tenant can't get a pay link for someone else's charge", async () => {
    const other = await setupWorkspace(app, "pay2");
    const c = await chargeFor(other.owner, other.tenancyId, other.cur);
    assert.equal((await tenant.get(`/api/charges/${c.id}/pay-link`)).status, 404);
    assert.equal((await owner.get(`/api/charges/${c.id}/pay-link`)).status, 404);
  });
});

describe("payments-concurrency", () => {
  let app: TestApp;
  let owner: Client;
  let tenant: Client;
  let tenancyId = 0;
  let cur = "";

  before(async () => {
    app = await startApp();
    ({ owner, tenant, tenancyId, cur } = await setupWorkspace(app));
  });

  after(async () => {
    await app?.close();
  });

  async function confirmedTotal(chargeId: number) {
    const [r] = await app.sql<{ s: number }>("select coalesce(sum(amount), 0) as s from payments where charge_id = ? and status = 'confirmed'", chargeId);
    return r.s;
  }

  async function pendingPayment(chargeId: number, amount: number) {
    const [r] = await app.sql<{ id: number }>(
      "insert into payments (charge_id, amount, method, status, paid_on, created_at) values (?, ?, 'upi', 'pending', current_date::text, ?) returning id",
      chargeId,
      amount,
      new Date(),
    );
    return r.id;
  }

  const statuses = (rs: { status: number }[]) => rs.map((r) => r.status).sort();

  test("two pending payments for the full balance confirmed at once: exactly one succeeds", async () => {
    const charge = await chargeFor(owner, tenancyId, addMonths(cur, -2));
    const a = await pendingPayment(charge.id, charge.balance);
    const b = await pendingPayment(charge.id, charge.balance);
    const rs = await Promise.all([owner.post(`/api/payments/${a}/confirm`), owner.post(`/api/payments/${b}/confirm`)]);
    assert.deepEqual(statuses(rs), [200, 409]);
    assert.equal(await confirmedTotal(charge.id), charge.amount);
    const after = await chargeFor(owner, tenancyId, charge.month);
    assert.equal(after.status, "paid");
  });

  test("the same payment confirmed twice at once is confirmed (and receipted) once", async () => {
    const charge = await chargeFor(owner, tenancyId, addMonths(cur, -1));
    const id = await pendingPayment(charge.id, 4000);
    const rs = await Promise.all([owner.post(`/api/payments/${id}/confirm`), owner.post(`/api/payments/${id}/confirm`)]);
    assert.deepEqual(statuses(rs), [200, 409]);
    assert.equal(await confirmedTotal(charge.id), 4000);
    const docs = await app.sql("select id from documents where payment_id = ?", id);
    assert.equal(docs.length, 1);
  });

  test("two owner-recorded payments for the full balance at once: exactly one succeeds", async () => {
    const charge = await chargeFor(owner, tenancyId, addMonths(cur, -1));
    assert.equal(charge.balance, 6000);
    const pay = () =>
      owner.post(`/api/charges/${charge.id}/payments`, {
        amount: charge.balance,
        method: "cash",
      });
    const rs = await Promise.all([pay(), pay()]);
    assert.deepEqual(statuses(rs), [200, 409]);
    assert.equal(await confirmedTotal(charge.id), charge.amount);
    assert.ok((await confirmedTotal(charge.id)) <= charge.amount);
  });

  test("two tenant 'I paid' taps at once leave one pending payment", async () => {
    const charge = await chargeFor(owner, tenancyId, cur);
    const tap = () => tenant.post(`/api/charges/${charge.id}/payments`, { utr: "123456789012" });
    const rs = await Promise.all([tap(), tap()]);
    assert.deepEqual(statuses(rs), [200, 409]);
    const pend = await app.sql("select id from payments where charge_id = ? and status = 'pending'", charge.id);
    assert.equal(pend.length, 1);
  });

  test("a confirmation racing an owner cash payment never counts the rent twice", async () => {
    const charge = await chargeFor(owner, tenancyId, cur);
    const [pending] = (await owner.get(`/api/charges/${charge.id}`)).body.charge.payments.filter((p: { status: string }) => p.status === "pending");
    assert.ok(pending);
    const rs = await Promise.all([
      owner.post(`/api/payments/${pending.id}/confirm`),
      owner.post(`/api/charges/${charge.id}/payments`, {
        amount: charge.balance,
        method: "cash",
      }),
    ]);
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.ok((await confirmedTotal(charge.id)) <= charge.amount);
  });
});

describe("photos", () => {
  let app: TestApp;
  let owner: Client;
  let other: Client;

  function fakeJpeg(size: number): Uint8Array {
    const b = new Uint8Array(size);
    b.set([0xff, 0xd8, 0xff, 0xe0]);
    for (let i = 4; i < size; i++) b[i] = i % 256;
    return b;
  }

  before(async () => {
    app = await startApp();
    owner = app.signIn({
      id: "owner-photos",
      email: "owner-photos@example.in",
      name: "Asha",
    });
    other = app.signIn({
      id: "owner-photos-2",
      email: "other-photos@example.in",
      name: "Dev",
    });
    assert.equal((await owner.post("/api/onboard", { fullName: "Asha" })).status, 200);
    assert.equal((await other.post("/api/onboard", { fullName: "Dev" })).status, 200);
  });

  after(async () => {
    await app?.close();
  });

  test("a photo is stored in Postgres and served back byte for byte through its signed link", async () => {
    const bytes = fakeJpeg(300_000);
    const up = await owner.upload("/api/photos", bytes, "image/jpeg");
    assert.equal(up.status, 200);
    assert.match(up.body.key, /^p_.+\.jpg$/);

    const [row] = await app.sql<{ size: number }>("select size from photo_data where key = ?", up.body.key);
    assert.equal(row.size, bytes.length);

    const res = await app.api.request(up.body.url, {
      headers: { "x-pos-client": "1" },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/jpeg");
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes);
  });

  test("a photo link with a bad signature is refused", async () => {
    const up = await owner.upload("/api/photos", fakeJpeg(2_000), "image/jpeg");
    const res = await app.api.request(up.body.url.replace(/sig=.*/, "sig=nope"), {
      headers: { "x-pos-client": "1" },
    });
    assert.equal(res.status, 403);
  });

  test("a photo at the size cap is accepted and one over it is refused", async () => {
    const ok = await owner.upload("/api/photos", fakeJpeg(MAX_PHOTO_BYTES), "image/jpeg");
    assert.equal(ok.status, 200);
    const big = await owner.upload("/api/photos", fakeJpeg(MAX_PHOTO_BYTES + 1), "image/jpeg");
    assert.equal(big.status, 413);
    const [count] = await app.sql<{ n: number }>("select count(*) as n from photo_data where size > ?", MAX_PHOTO_BYTES);
    assert.equal(count.n, 0);
  });

  test("someone else's photo key cannot be attached to your request", async () => {
    const up = await owner.upload("/api/photos", fakeJpeg(5_000), "image/jpeg");
    const [{ ownerId }] = await app.sql<{ ownerId: string }>('select owner_id as "ownerId" from photo_uploads where key = ?', up.body.key);
    assert.equal(ownerId, "owner-photos");
    const [mine] = await app.sql<{ n: number }>("select count(*) as n from photo_uploads where owner_id = ?", "owner-photos-2");
    assert.equal(mine.n, 0);
  });
});

describe("restore", () => {
  let app: TestApp;
  let source: Client;
  let backup: any;

  before(async () => {
    app = await startApp();
    source = app.signIn({
      id: "owner-src",
      email: "src@example.in",
      name: "Asha",
    });
    assert.equal(
      (
        await source.post("/api/onboard", {
          fullName: "Asha",
          seed: true,
          upiId: "asha@upi",
        })
      ).status,
      200,
    );
    const [c1, c2] = await app.sql<{ id: number }>(
      "select c.id from charges c join tenancies t on t.id = c.tenancy_id join units u on u.id = t.unit_id join properties p on p.id = u.property_id where p.owner_id = 'owner-src' order by c.id limit 2",
    );
    const now = new Date();
    await app.run(
      "insert into charge_adjustments (owner_id, charge_id, kind, period, amount, created_at) values ('owner-src', ?, 'late_fee', 'once', 250, ?)",
      c1.id,
      now,
    );
    await app.run(
      "insert into charge_adjustments (owner_id, charge_id, kind, period, amount, created_at) values ('owner-src', ?, 'late_fee', 'once', 100, ?)",
      c2.id,
      now,
    );
    await app.run("update charge_adjustments set waived_at = ?, waive_reason = 'first time' where charge_id = ?", now, c2.id);
    const r = await source.get("/api/backup.json");
    assert.equal(r.status, 200);
    backup = r.body;
    assert.ok(backup.payments.length > 0 && backup.chargeAdjustments.length === 2 && backup.meterReadings.length > 0);
  });

  after(async () => {
    await app?.close();
  });

  async function freshOwner(id: string, extra: Record<string, unknown> = {}) {
    const owner = app.signIn({ id, email: `${id}@example.in`, name: "Meera" });
    assert.equal((await owner.post("/api/onboard", { fullName: "Meera", ...extra })).status, 200);
    return owner;
  }

  const copyOfBackup = (): any => structuredClone(backup);

  async function ledgerView(owner: Client) {
    const r = await owner.get("/api/ledger");
    assert.equal(r.status, 200);
    type LedgerRow = Record<"month" | "status" | "unitLabel" | "tenantName", string> &
      Record<"amount" | "extra" | "fees" | "paid" | "balance", number> & {
        payments: unknown[];
      };
    return (r.body.rows as LedgerRow[])
      .map(
        (x) =>
          `${x.unitLabel} ${x.tenantName} ${x.month} amount=${x.amount} extra=${x.extra} fees=${x.fees} ` +
          `paid=${x.paid} balance=${x.balance} payments=${x.payments.length} ${x.status}`,
      )
      .sort();
  }

  test("a backup comes back whole in a new, empty account", async () => {
    const owner = await freshOwner("owner-new");
    const status = await owner.get("/api/backup/status");
    assert.equal(status.body.canRestore, true);
    assert.equal(status.body.lastBackupAt, null);

    const r = await owner.post("/api/restore", backup);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.restored.payments, backup.payments.length);
    assert.equal(r.body.restored.charges, backup.charges.length);

    assert.deepEqual(await ledgerView(owner), await ledgerView(source));

    const copy = (await owner.get("/api/backup.json")).body;
    for (const k of ["properties", "units", "tenants", "tenancies", "charges", "payments", "documents", "expenses"])
      assert.equal(copy[k].length, backup[k].length, k);
    const oldIds = new Set(backup.charges.map((c: { id: number }) => c.id));
    assert.ok(copy.charges.every((c: { id: number }) => !oldIds.has(c.id)));
    const sum = (rows: { amount: number; fees?: number }[], f: "amount" | "fees" = "amount") => rows.reduce((s, x) => s + (x[f] ?? 0), 0);
    assert.equal(sum(copy.charges), sum(backup.charges));
    assert.equal(sum(copy.charges, "fees"), sum(backup.charges, "fees"));
    assert.ok(copy.tenants.every((t: { userId: string | null }) => t.userId === null));
    assert.equal(copy.owner.upiId, "asha@upi", "an empty UPI ID is filled in from the backup");

    assert.equal((await owner.get("/api/backup/status")).body.canRestore, false);
    const again = await owner.post("/api/restore", backup);
    assert.equal(again.status, 409, "a second restore would duplicate everything");
  });

  test("a workspace that already has data is never restored into", async () => {
    const r = await source.post("/api/restore", backup);
    assert.equal(r.status, 409);
    assert.match(r.body.error, /empty account/);
  });

  test("a damaged or tampered backup is refused and changes nothing", async () => {
    const owner = await freshOwner("owner-bad");
    const tries: [string, unknown][] = [
      ["not a backup", { hello: "world" }],
      ["newer version", { ...backup, version: 2 }],
      [
        "missing link",
        {
          ...backup,
          units: backup.units.map((u: object) => ({ ...u, propertyId: 999999 })),
        },
      ],
      [
        "bad value",
        {
          ...backup,
          charges: backup.charges.map((c: object) => ({ ...c, amount: "lots" })),
        },
      ],
      ["repeated id", { ...backup, properties: [backup.properties[0], backup.properties[0]] }],
      [
        "overpaid month",
        {
          ...backup,
          charges: backup.charges.map((c: object) => ({
            ...c,
            amount: 1,
            fees: 0,
            extra: 0,
          })),
        },
      ],
    ];
    for (const [what, doc] of tries) {
      const r = await owner.post("/api/restore", doc);
      assert.equal(r.status, 400, what);
      assert.equal(typeof r.body.error, "string", what);
    }
    assert.equal((await owner.get("/api/backup/status")).body.canRestore, true, "still empty after every refusal");
    const [{ n }] = await app.sql<{ n: number }>("select count(*) as n from properties where owner_id = 'owner-bad'");
    assert.equal(n, 0);
  });

  test("only owners can restore", async () => {
    const staffInvite = await source.post("/api/invites", {
      role: "staff",
      name: "Raju",
    });
    const staff = app.signIn({
      id: "staff-r",
      email: "raju@example.in",
      name: "Raju",
    });
    assert.equal(
      (
        await staff.post(`/api/invites/${staffInvite.body.token}/claim`, {
          pin: staffInvite.body.pin,
        })
      ).status,
      200,
    );
    assert.equal((await staff.post("/api/restore", backup)).status, 403);
    assert.equal((await staff.get("/api/backup/status")).status, 403);
  });

  test("NUL characters in text are stripped and the rest of the backup restores", async () => {
    const owner = await freshOwner("owner-nul-text");
    const doc = copyOfBackup();
    const names = doc.properties.map((p: { name: string }) => p.name).sort();
    doc.properties[0].name = `${doc.properties[0].name.slice(0, 2)}\u0000${doc.properties[0].name.slice(2)}`;
    doc.payments[0].paidOn = `${doc.payments[0].paidOn}\u0000`;
    const r = await owner.post("/api/restore", doc);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.restored.payments, backup.payments.length);
    const copy = (await owner.get("/api/backup.json")).body;
    assert.deepEqual(copy.properties.map((p: { name: string }) => p.name).sort(), names);
    assert.ok(!JSON.stringify(copy).includes("\\u0000"), "no NUL is stored");
    assert.deepEqual(copy.payments.map((p: { paidOn: string }) => p.paidOn).sort(), backup.payments.map((p: { paidOn: string }) => p.paidOn).sort());
  });

  test("a NUL inside a JSON value is refused and nothing is restored", async () => {
    const owner = await freshOwner("owner-nul-json");
    const doc = copyOfBackup();
    doc.charges[0].lines = [{ label: "Parking\u0000", amount: 0 }];
    const r = await owner.post("/api/restore", doc);
    assert.equal(r.status, 400);
    assert.match(r.body.error, /charges\.lines/);
    assert.equal((await owner.get("/api/backup/status")).body.canRestore, true, "still empty after the refusal");
    const [{ n }] = await app.sql<{ n: number }>("select count(*) as n from properties where owner_id = 'owner-nul-json'");
    assert.equal(n, 0);
  });

  test("an invalid UPI ID in the backup is left out while everything else restores", async () => {
    const owner = await freshOwner("owner-bad-upi");
    const doc = copyOfBackup();
    doc.owner.upiId = "pay me on gpay";
    const r = await owner.post("/api/restore", doc);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.restored.payments, backup.payments.length);
    const copy = (await owner.get("/api/backup.json")).body;
    assert.ok(!copy.owner.upiId, "a bad UPI ID never reaches payment links");
    assert.equal(copy.properties.length, backup.properties.length);
  });

  test("a UPI ID from an older backup is cleaned up the way Settings would save it", async () => {
    const owner = await freshOwner("owner-old-upi");
    const doc = copyOfBackup();
    doc.owner.upiId = "  Asha@UPI ";
    assert.equal((await owner.post("/api/restore", doc)).status, 200);
    const copy = (await owner.get("/api/backup.json")).body;
    assert.equal(copy.owner.upiId, "asha@upi");
  });

  test("a UPI ID entered before the restore is never overwritten", async () => {
    const owner = await freshOwner("owner-has-upi", { upiId: "meera@okaxis" });
    const r = await owner.post("/api/restore", copyOfBackup());
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const copy = (await owner.get("/api/backup.json")).body;
    assert.equal(copy.owner.upiId, "meera@okaxis");
  });
});
