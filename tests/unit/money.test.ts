import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { allocate, monthSpan, upcomingMonths, type OpenMonth } from "../../server/domain/allocation.ts";
import {
  billFor,
  inReminderWindow,
  meterUsage,
  receiptNumber,
  reminderReason,
  rupeesInWords,
  tds194IB,
  TDS_194IB_RATE,
  TDS_194IB_RATE_NO_PAN,
} from "../../server/domain/billing.ts";
import { buildRound, summarize, type FollowUp } from "../../server/domain/collections.ts";
import type { LedgerRow, Workspace } from "../../server/domain/data.ts";
import { feesToAdd, graceEnd, lateFeeConfig, duePeriods, FREQUENCIES } from "../../server/domain/billingRules.ts";
import { extractReceiptCode, RECEIPT_CODE, telLink, upiLink, whatsappLink, rentUpiNote, upiRequestText } from "../../src/lib/links.ts";
import { appPayLink, appsFor, UPI_APPS, upiPlatform } from "../../src/lib/upiApps.ts";
import { phoneLabel } from "../../src/lib/format.ts";
import { stayCovers, type StayDates } from "../../server/domain/reports.ts";
import { cleanDetails, cleanProofDate, matchTenancies, parseProof, type ProofGuess } from "../../server/domain/proofs.ts";
import { todayIST, addMonths, chargeDueDate, detectImageMime, computeStatus, defaultLeaseEnd, dueDateFor, hashPin, verifyPin } from "../../server/core/util.ts";

describe("allocation", () => {
  const month = (m: string, balance: number, paid = 0, chargeId: number | null = 1): OpenMonth => ({
    chargeId,
    month: m,
    dueDate: `${m}-05`,
    amount: balance + paid,
    extra: 0,
    paid,
    balance,
  });

  const open = [month("2026-11", 10000), month("2026-09", 4000, 6000), month("2026-10", 10000)];

  test("a payment goes to the oldest month first, and the last month it reaches can be partial", () => {
    const r = allocate(open, { amount: 19000 }, "2026-11");
    assert.ok(r.ok);
    assert.deepEqual(
      r.lines.map((l) => [l.month, l.applied, l.balanceAfter]),
      [
        ["2026-09", 4000, 0],
        ["2026-10", 10000, 0],
        ["2026-11", 5000, 5000],
      ],
    );
    assert.equal(r.total, 19000);
    assert.equal(r.max, 24000);
  });

  test("throughMonth clears every month up to and including it", () => {
    const r = allocate(open, { throughMonth: "2026-10" }, "2026-11");
    assert.ok(r.ok);
    assert.deepEqual(
      r.lines.map((l) => l.month),
      ["2026-09", "2026-10"],
    );
    assert.equal(r.total, 14000);
  });

  test("more than every open month can take is refused, with the most that can be paid", () => {
    const r = allocate(open, { amount: 24001 }, "2026-11");
    assert.equal(r.ok, false);
    assert.ok(!r.ok && r.code === "over_max" && r.max === 24000 && r.maxMonth === "2026-11");
    const exact = allocate(open, { amount: 24000 }, "2026-11");
    assert.ok(exact.ok && exact.lines.every((l) => l.balanceAfter === 0));
  });

  test("bad amounts, months past the limit and nothing due are refused", () => {
    for (const amount of [0, -5, 1.5, Number.NaN]) {
      const r = allocate(open, { amount }, "2026-11");
      assert.ok(!r.ok && r.code === "bad_amount", String(amount));
    }
    const beyond = allocate(open, { throughMonth: "2027-01" }, "2026-11");
    assert.ok(!beyond.ok && beyond.code === "beyond_limit");
    const none = allocate([month("2026-11", 0, 10000)], { amount: 100 }, "2026-11");
    assert.ok(!none.ok && none.code === "nothing_due");
    const early = allocate(open, { throughMonth: "2026-08" }, "2026-11");
    assert.ok(!early.ok && early.code === "nothing_due");
  });

  test("months after the current one are marked as advance", () => {
    const r = allocate([...open, month("2026-12", 10000, 0, null)], { amount: 30000 }, "2026-11");
    assert.ok(r.ok);
    assert.deepEqual(
      r.lines.map((l) => [l.month, l.advance]),
      [
        ["2026-09", false],
        ["2026-10", false],
        ["2026-11", false],
        ["2026-12", true],
      ],
    );
    assert.equal(r.lines[3].balanceAfter, 4000);
  });

  const tenancy = {
    startDate: "2026-01-10",
    endDate: null,
    status: "active",
    rent: 12000,
    dueDay: 5,
  };

  test("upcoming months run from next month up to the advance limit, skipping months already billed", () => {
    const up = upcomingMonths(tenancy, ["2026-11", "2026-12"], "2026-11", 3);
    assert.deepEqual(
      up.map((u) => [u.month, u.balance, u.dueDate, u.chargeId]),
      [
        ["2027-01", 12000, "2027-01-05", null],
        ["2027-02", 12000, "2027-02-05", null],
      ],
    );
  });

  test("rent can't be paid past the lease end, ahead on an ended tenancy, or ahead when the limit is 0", () => {
    const ending = { ...tenancy, endDate: "2026-12-31" };
    assert.deepEqual(
      upcomingMonths(ending, [], "2026-11", 12).map((u) => u.month),
      ["2026-12"],
    );
    assert.deepEqual(upcomingMonths({ ...tenancy, status: "ended" }, [], "2026-11", 12), []);
    assert.deepEqual(upcomingMonths(tenancy, [], "2026-11", 0), []);
  });

  test("a tenancy that starts later is paid ahead from its first month, due no earlier than the move-in", () => {
    const later = { ...tenancy, startDate: "2027-01-20" };
    const up = upcomingMonths(later, [], "2026-11", 3);
    assert.deepEqual(
      up.map((u) => [u.month, u.dueDate]),
      [
        ["2027-01", "2027-01-20"],
        ["2027-02", "2027-02-05"],
      ],
    );
  });

  test("monthSpan gives the first and last month covered", () => {
    assert.deepEqual(monthSpan(["2026-12", "2026-10", "2026-11"]), {
      from: "2026-10",
      to: "2026-12",
    });
    assert.equal(monthSpan([]), null);
  });
});

describe("billing", () => {
  test("meter usage is the difference from the last reading", () => {
    assert.equal(meterUsage(4217.6, 4031.2), 186.4);
    assert.equal(meterUsage(120, 120), 0);
  });

  test("a first reading or a replaced meter bills nothing", () => {
    assert.equal(meterUsage(4031.2, null), 0);
    assert.equal(meterUsage(12, 4031.2, true), 0);
  });

  test("a reading lower than the last one is rejected unless the meter was reset", () => {
    assert.equal(meterUsage(3999, 4031.2), null);
  });

  test("bills are whole rupees at the rate per unit (in paise)", () => {
    assert.equal(billFor(186.4, 800), 1491);
    assert.equal(billFor(10, 750), 75);
    assert.equal(billFor(0, 800), 0);
    assert.equal(billFor(-5, 800), 0);
    assert.equal(billFor(50, 0), 0);
  });

  test("receipt numbers carry the payment month and a padded id", () => {
    assert.equal(receiptNumber(4, "2026-11-03"), "R-202611-0004");
    assert.equal(receiptNumber(12345, "2027-01-31"), "R-202701-12345");
  });

  test("amounts are written in Indian words on receipts", () => {
    assert.equal(rupeesInWords(0), "Rupees Zero Only");
    assert.equal(rupeesInWords(26500), "Rupees Twenty-Six Thousand Five Hundred Only");
    assert.equal(rupeesInWords(115000), "Rupees One Lakh Fifteen Thousand Only");
    assert.equal(rupeesInWords(12345678), "Rupees One Crore Twenty-Three Lakh Forty-Five Thousand Six Hundred Seventy-Eight Only");
    assert.equal(rupeesInWords(1491.2), "Rupees One Thousand Four Hundred Ninety-One Only");
  });

  test("reminders cover unpaid charges near or past the due date", () => {
    const due = { balance: 15000, status: "due", dueDate: "2026-11-05" };
    assert.equal(inReminderWindow(due, "2026-11-01", 2), false);
    assert.equal(inReminderWindow(due, "2026-11-03", 2), true);
    assert.equal(inReminderWindow({ ...due, status: "overdue" }, "2026-11-20", 2), true);
    assert.equal(inReminderWindow({ ...due, balance: 0, status: "paid" }, "2026-11-20", 2), false);
    assert.equal(inReminderWindow({ ...due, status: "awaiting" }, "2026-11-20", 2), false);
  });

  test("reminder reasons read naturally", () => {
    assert.equal(reminderReason("2026-11-05", "2026-11-03"), "Due in 2 days");
    assert.equal(reminderReason("2026-11-05", "2026-11-04"), "Due tomorrow");
    assert.equal(reminderReason("2026-11-05", "2026-11-05"), "Due today");
    assert.equal(reminderReason("2026-11-05", "2026-11-06"), "1 day late");
    assert.equal(reminderReason("2026-11-05", "2026-11-12"), "7 days late");
  });
});

describe("collections", () => {
  const TODAY = "2026-11-10";

  function makeNote(
    over: Partial<{
      id: number;
      ownerId: string;
      chargeId: number;
      kind: string;
      note: string;
      promiseOn: string | null;
      promiseAmount: number | null;
      followUpOn: string | null;
      createdBy: string;
      createdAt: Date;
    }> = {},
  ) {
    return {
      id: 1,
      ownerId: "owner-1",
      chargeId: 1,
      kind: "note",
      note: "",
      promiseOn: null,
      promiseAmount: null,
      followUpOn: null,
      createdBy: "owner-1",
      createdAt: new Date("2026-11-05T10:00:00Z"),
      ...over,
    };
  }

  function makeRow(over: Partial<LedgerRow> = {}): LedgerRow {
    return {
      id: 1,
      month: "2026-11",
      amount: 10000,
      extra: 0,
      fees: 0,
      rentPart: null,
      proratedDays: null,
      dueDate: "2026-11-05",
      status: "overdue",
      paid: 0,
      pending: 0,
      balance: 10000,
      overdue: true,
      tenancyId: 1,
      tenantId: 1,
      tenantName: "Asha",
      tenantPhone: "9876500001",
      unitId: 1,
      unitLabel: "G-1",
      propertyId: 1,
      propertyName: "Nilaya",
      payments: [],
      ...over,
    };
  }

  function makePayment(over: Partial<LedgerRow["payments"][number]> = {}): LedgerRow["payments"][number] {
    return {
      id: 1,
      amount: 10000,
      method: "cash",
      utr: "",
      status: "confirmed",
      paidOn: "2026-11-08",
      note: "",
      createdAt: "2026-11-08T10:00:00Z",
      voidReason: "",
      voidedAt: null,
      batchId: null,
      batch: null,
      proofUrl: null,
      ...over,
    };
  }

  test("summarize returns null state when there are no notes or reminders", () => {
    const f = summarize({ balance: 10000, pending: 0, payments: [] }, [], undefined, TODAY);
    assert.deepEqual(f, {
      state: null,
      promiseOn: null,
      promiseAmount: null,
      followUpOn: null,
      lastKind: null,
      lastNote: "",
      lastAt: null,
      remindedAt: null,
      count: 0,
      broken: 0,
    });
  });

  test("summarize marks future promises as promised and past unpaid promises as broken", () => {
    const future = makeNote({
      kind: "promise",
      promiseOn: "2026-11-12",
      promiseAmount: 10000,
      note: "Salary on Thursday",
    });
    const sFuture = summarize({ balance: 10000, pending: 0, payments: [] }, [future], undefined, TODAY);
    assert.equal(sFuture.state, "promised");
    assert.equal(sFuture.followUpOn, "2026-11-12");
    assert.equal(sFuture.broken, 0);

    const missed = makeNote({
      kind: "promise",
      promiseOn: "2026-11-08",
      promiseAmount: 10000,
    });
    const sBroken = summarize({ balance: 10000, pending: 0, payments: [] }, [missed], undefined, TODAY);
    assert.equal(sBroken.state, "broken");
    assert.equal(sBroken.broken, 1);
  });

  test("summarize treats a promise as kept when sufficient confirmed or pending payment arrives after it", () => {
    const missed = makeNote({
      kind: "promise",
      promiseOn: "2026-11-08",
      promiseAmount: 5000,
      createdAt: new Date("2026-11-06T10:00:00Z"),
    });
    const keptWithConfirmed = summarize(
      {
        balance: 5000,
        pending: 0,
        payments: [
          makePayment({
            amount: 5000,
            status: "confirmed",
            createdAt: "2026-11-07T10:00:00Z",
          }),
        ],
      },
      [missed],
      undefined,
      TODAY,
    );
    assert.equal(keptWithConfirmed.broken, 0);
    assert.equal(keptWithConfirmed.state, "follow_up");

    const settled = summarize(
      {
        balance: 0,
        pending: 0,
        payments: [
          makePayment({
            amount: 10000,
            status: "confirmed",
            createdAt: "2026-11-07T10:00:00Z",
          }),
        ],
      },
      [missed],
      undefined,
      TODAY,
    );
    assert.equal(settled.broken, 0);
    assert.equal(settled.state, null);

    const earlierPay = summarize(
      {
        balance: 5000,
        pending: 0,
        payments: [
          makePayment({
            amount: 5000,
            status: "confirmed",
            createdAt: "2026-11-05T10:00:00Z",
          }),
        ],
      },
      [missed],
      undefined,
      TODAY,
    );
    assert.equal(earlierPay.broken, 1);
    assert.equal(earlierPay.state, "broken");

    const withPending = summarize(
      {
        balance: 5000,
        pending: 5000,
        payments: [
          makePayment({
            amount: 5000,
            status: "pending",
            createdAt: "2026-11-07T10:00:00Z",
          }),
        ],
      },
      [missed],
      undefined,
      TODAY,
    );
    assert.equal(withPending.broken, 0);
    assert.equal(withPending.state, null);
  });

  test("summarize distinguishes waiting vs follow_up dates and newer WhatsApp reminders", () => {
    const snoozed = makeNote({
      id: 2,
      kind: "snooze",
      followUpOn: "2026-11-12",
      createdAt: new Date("2026-11-09T10:00:00Z"),
    });
    const sWait = summarize({ balance: 10000, pending: 0, payments: [] }, [snoozed], undefined, TODAY);
    assert.equal(sWait.state, "waiting");

    const dueFollowUp = makeNote({
      id: 3,
      kind: "no_answer",
      followUpOn: "2026-11-10",
      createdAt: new Date("2026-11-09T10:00:00Z"),
    });
    const newerRemind = new Date("2026-11-10T08:00:00Z");
    const sFollow = summarize({ balance: 10000, pending: 0, payments: [] }, [dueFollowUp], newerRemind, TODAY);
    assert.equal(sFollow.state, "follow_up");
    assert.equal(sFollow.lastKind, "remind");
    assert.equal(sFollow.remindedAt, newerRemind.toISOString());
  });

  test("buildRound sorts queue by urgency, puts future promises/snoozes in later, and excludes pending or paid rows", () => {
    const rows: LedgerRow[] = [
      makeRow({
        id: 1,
        tenantName: "DueSoon",
        dueDate: "2026-11-12",
        overdue: false,
      }),
      makeRow({
        id: 2,
        tenantName: "DueToday",
        dueDate: "2026-11-10",
        overdue: false,
      }),
      makeRow({
        id: 3,
        tenantName: "Overdue",
        dueDate: "2026-11-05",
        overdue: true,
      }),
      makeRow({
        id: 4,
        tenantName: "FollowUp",
        dueDate: "2026-11-06",
        overdue: true,
      }),
      makeRow({
        id: 5,
        tenantName: "PromiseToday",
        dueDate: "2026-11-07",
        overdue: true,
      }),
      makeRow({
        id: 6,
        tenantName: "Broken",
        dueDate: "2026-11-08",
        overdue: true,
      }),
      makeRow({
        id: 7,
        tenantName: "Waiting",
        dueDate: "2026-11-04",
        overdue: true,
      }),
      makeRow({
        id: 8,
        tenantName: "FuturePromise",
        dueDate: "2026-11-03",
        overdue: true,
      }),
      makeRow({
        id: 9,
        tenantName: "Pending",
        dueDate: "2026-11-01",
        overdue: true,
        pending: 10000,
      }),
      makeRow({
        id: 10,
        tenantName: "Paid",
        dueDate: "2026-11-01",
        overdue: false,
        balance: 0,
        status: "paid",
      }),
      makeRow({
        id: 11,
        tenantName: "FarFuture",
        dueDate: "2026-11-20",
        overdue: false,
      }),
    ];

    const baseFollow: FollowUp = {
      state: null,
      promiseOn: null,
      promiseAmount: null,
      followUpOn: null,
      lastKind: null,
      lastNote: "",
      lastAt: null,
      remindedAt: null,
      count: 1,
      broken: 0,
    };

    const follow = new Map<number, FollowUp>([
      [4, { ...baseFollow, state: "follow_up", followUpOn: TODAY }],
      [5, { ...baseFollow, state: "promised", promiseOn: TODAY, followUpOn: TODAY }],
      [
        6,
        {
          ...baseFollow,
          state: "broken",
          promiseOn: "2026-11-08",
          followUpOn: "2026-11-08",
          broken: 1,
        },
      ],
      [7, { ...baseFollow, state: "waiting", followUpOn: "2026-11-13" }],
      [
        8,
        {
          ...baseFollow,
          state: "promised",
          promiseOn: "2026-11-11",
          followUpOn: "2026-11-11",
        },
      ],
    ]);

    const { queue, later } = buildRound(rows, follow, TODAY);
    assert.deepEqual(
      queue.map((r) => `${r.reason}:${r.tenantName}`),
      ["broken:Broken", "promise_today:PromiseToday", "follow_up:FollowUp", "overdue:Overdue", "due_today:DueToday", "due_soon:DueSoon"],
    );
    assert.deepEqual(
      later.map((r) => `${r.followUp.followUpOn}:${r.tenantName}`),
      ["2026-11-11:FuturePromise", "2026-11-13:Waiting"],
    );
  });

  test("a whole-balance promise is not kept by a part payment", () => {
    const promise = makeNote({
      kind: "promise",
      promiseOn: "2026-11-12",
      promiseAmount: null,
      createdAt: new Date("2026-11-06T10:00:00Z"),
    });
    const part = makePayment({
      amount: 5000,
      status: "confirmed",
      createdAt: "2026-11-07T10:00:00Z",
    });
    const before = summarize({ balance: 5000, pending: 0, payments: [part] }, [promise], undefined, TODAY);
    assert.equal(before.state, "promised");
    const after = summarize({ balance: 5000, pending: 0, payments: [part] }, [promise], undefined, "2026-11-13");
    assert.equal(after.state, "broken");
    assert.equal(after.broken, 1);
  });
});

describe("fees", () => {
  const charge = {
    amount: 15000,
    extra: 0,
    fees: 0,
    rentPart: null,
    dueDate: "2026-11-05",
  };
  const flat = lateFeeConfig({ graceDays: 5, mode: 0, amount: 500 });
  const perDay = lateFeeConfig({ graceDays: 5, mode: 2, amount: 50 });

  test("an empty config uses the defaults the Automations screen shows", () => {
    assert.deepEqual(lateFeeConfig({}), {
      graceDays: 5,
      mode: 0,
      amount: 500,
      cap: 0,
    });
  });

  test("a missing, null or blank grace period means the default 5 days, not zero", () => {
    for (const graceDays of [undefined, null, "", "  "]) {
      assert.equal(lateFeeConfig({ graceDays }).graceDays, 5, `graceDays: ${JSON.stringify(graceDays)}`);
    }
    assert.deepEqual(feesToAdd(charge, [], lateFeeConfig({ graceDays: null, mode: 0, amount: 500 }), "2026-11-06"), []);
  });

  test("an explicit zero-day grace period is kept", () => {
    const cfg = lateFeeConfig({ graceDays: 0, amount: 500 });
    assert.equal(cfg.graceDays, 0);
    assert.deepEqual(feesToAdd(charge, [], cfg, "2026-11-06"), [{ period: "once", amount: 500 }]);
  });

  test("stored values are rounded and kept in range, and junk falls back to the default", () => {
    assert.equal(lateFeeConfig({ graceDays: 99 }).graceDays, 60);
    assert.equal(lateFeeConfig({ graceDays: -3 }).graceDays, 0);
    assert.equal(lateFeeConfig({ graceDays: "7" }).graceDays, 7);
    assert.equal(lateFeeConfig({ graceDays: 2.6 }).graceDays, 3);
    assert.equal(lateFeeConfig({ graceDays: "abc" }).graceDays, 5);
    assert.equal(lateFeeConfig({ mode: "x" }).mode, 0);
    assert.equal(lateFeeConfig({ cap: -100 }).cap, 0);
    assert.equal(lateFeeConfig({ amount: 5_000_000 }).amount, 100_000);
  });

  test("a percent fee defaults to 2% and can't exceed 100%", () => {
    assert.equal(lateFeeConfig({ mode: 1 }).amount, 2);
    assert.equal(lateFeeConfig({ mode: 1, amount: 250 }).amount, 100);
  });

  test("the grace period ends graceDays after the due date", () => {
    assert.equal(graceEnd("2026-11-05", 5), "2026-11-10");
    assert.equal(graceEnd("2026-11-28", 5), "2026-12-03");
    assert.equal(graceEnd("2026-11-05", 0), "2026-11-05");
  });

  test("no fee until the grace period is over, then a flat fee once", () => {
    assert.deepEqual(feesToAdd(charge, [], flat, "2026-11-05"), []);
    assert.deepEqual(feesToAdd(charge, [], flat, "2026-11-10"), []);
    assert.deepEqual(feesToAdd(charge, [], flat, "2026-11-11"), [{ period: "once", amount: 500 }]);
    assert.deepEqual(feesToAdd(charge, [{ period: "once", amount: 500, waived: false }], flat, "2026-11-20"), []);
  });

  test("a percent fee is worked out on the rent part only", () => {
    const cfg = lateFeeConfig({ graceDays: 5, mode: 1, amount: 2 });
    const withBills = { ...charge, amount: 16500, extra: 1000, fees: 500 };
    assert.deepEqual(feesToAdd(withBills, [], cfg, "2026-11-11"), [{ period: "once", amount: 300 }]);
    assert.deepEqual(feesToAdd({ ...withBills, rentPart: 7500 }, [], cfg, "2026-11-11"), [{ period: "once", amount: 150 }]);
  });

  test("a per-day fee adds one row per late day and skips days already charged", () => {
    assert.deepEqual(feesToAdd(charge, [], perDay, "2026-11-13"), [
      { period: "2026-11-11", amount: 50 },
      { period: "2026-11-12", amount: 50 },
      { period: "2026-11-13", amount: 50 },
    ]);
    const existing = [
      { period: "2026-11-11", amount: 50, waived: false },
      { period: "2026-11-12", amount: 50, waived: false },
    ];
    assert.deepEqual(feesToAdd(charge, existing, perDay, "2026-11-13"), [{ period: "2026-11-13", amount: 50 }]);
  });

  test("a per-day fee catches up at most 31 days in one run", () => {
    const rows = feesToAdd(charge, [], perDay, "2027-03-01");
    assert.equal(rows.length, 31);
    assert.equal(rows[0].period, "2026-11-11");
    assert.equal(rows[30].period, "2026-12-11");
  });

  test("the cap limits the total, counting waived and earlier fees", () => {
    const capped = lateFeeConfig({ graceDays: 5, mode: 2, amount: 50, cap: 120 });
    assert.deepEqual(feesToAdd(charge, [], capped, "2026-11-20"), [
      { period: "2026-11-11", amount: 50 },
      { period: "2026-11-12", amount: 50 },
      { period: "2026-11-13", amount: 20 },
    ]);
    const full = [{ period: "once", amount: 120, waived: false }];
    assert.deepEqual(feesToAdd(charge, full, lateFeeConfig({ graceDays: 5, amount: 500, cap: 120 }), "2026-11-20"), []);
  });

  test("once any fee on a month is waived, or the amount is zero, no more fees are added", () => {
    const waived = [{ period: "2026-11-11", amount: 50, waived: true }];
    assert.deepEqual(feesToAdd(charge, waived, perDay, "2026-11-20"), []);
    assert.deepEqual(feesToAdd(charge, [], lateFeeConfig({ graceDays: 5, amount: 0 }), "2026-11-20"), []);
  });
});

describe("links", () => {
  const wa = (p: string) => whatsappLink(p, "hi").split("?")[0];

  test("every stored shape of an Indian mobile gives the same WhatsApp, tel and label", () => {
    for (const p of ["9876543210", "09876543210", "+919876543210", "919876543210", "+91 98765 43210", "+91+919876543210", "0091 98765 43210", "९८७६५४३२१०"]) {
      assert.equal(wa(p), "https://wa.me/919876543210", p);
      assert.equal(telLink(p), "tel:+919876543210", p);
      assert.equal(phoneLabel(p), "+91 98765 43210", p);
    }
  });

  test("foreign numbers keep their country code", () => {
    assert.equal(wa("+14155552671"), "https://wa.me/14155552671");
    assert.equal(telLink("+1 415 555 2671"), "tel:+14155552671");
  });

  const params = (link: string) => new URLSearchParams(link.slice("upi://pay?".length));

  test("a UPI ID typed with spaces or capitals goes into the link as a clean VPA", () => {
    const q = params(upiLink({ upiId: " Asha.Verma@OKSBI ", name: "Asha" }));
    assert.equal(q.get("pa"), "asha.verma@oksbi");
  });

  test("& and ? in any field can't add or change link parameters", () => {
    const link = upiLink({
      upiId: "a@b&am=1",
      name: "A&B?pa=evil@x",
      amount: 10,
      note: "Rent & more?am=1",
    });
    const q = params(link);
    assert.equal(q.getAll("pa").length, 1);
    assert.equal(q.getAll("am").length, 1);
    assert.equal(q.get("am"), "10");
    assert.equal(q.get("pn"), "A&B?pa=evil@x");
  });

  test("verification accepts a printed code or pasted link and rejects malformed encoding", () => {
    const code = "1a-AbcD12_zz-xy";
    assert.match(code, RECEIPT_CODE);
    assert.equal(extractReceiptCode(`  ${code}  `), code);
    assert.equal(extractReceiptCode("https://pos.example.test/verify/1a-AbcD12%5Fzz-xy?src=qr#receipt"), code);
    assert.doesNotMatch(extractReceiptCode("https://pos.example.test/verify/%ZZ"), RECEIPT_CODE);
    assert.doesNotMatch(extractReceiptCode("R-202610-0030"), RECEIPT_CODE);
  });
});

describe("occupancy", () => {
  const stay = (s: Partial<StayDates>): StayDates => ({
    startDate: "2026-01-10",
    endDate: null,
    moveOutDate: null,
    status: "active",
    ...s,
  });
  const months = (t: StayDates, list: string[]) => list.filter((m) => stayCovers(t, m));
  const YEAR = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, "0")}`);

  test("an active stay covers every month from the month it started, the first month included", () => {
    assert.deepEqual(months(stay({}), ["2025-12", "2026-01", "2026-06", "2027-03"]), ["2026-01", "2026-06", "2027-03"]);
  });

  test("after a move-out the unit is vacant from the month after the move-out month", () => {
    const t = stay({ status: "ended", moveOutDate: "2026-05-20" });
    assert.deepEqual(months(t, YEAR), ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05"]);
  });

  test("the move-out date wins over a later lease end date", () => {
    const t = stay({ status: "ended", moveOutDate: "2026-03-31", endDate: "2026-12-31" });
    assert.deepEqual(months(t, YEAR), ["2026-01", "2026-02", "2026-03"]);
  });

  test("a scheduled move-out on an active stay ends occupancy in that month too", () => {
    const t = stay({ moveOutDate: "2026-04-15" });
    assert.equal(stayCovers(t, "2026-04"), true);
    assert.equal(stayCovers(t, "2026-05"), false);
  });

  test("an ended stay without a move-out date ends with its lease", () => {
    const t = stay({ status: "ended", endDate: "2026-02-28" });
    assert.deepEqual(months(t, YEAR), ["2026-01", "2026-02"]);
  });

  test("an active holdover past its lease end still counts as occupied", () => {
    const t = stay({ endDate: "2026-03-31" });
    assert.deepEqual(months(t, YEAR), YEAR);
  });

  test("an ended stay with neither date covers nothing, and no stay covers months before it started", () => {
    assert.deepEqual(months(stay({ status: "ended" }), YEAR), []);
    assert.deepEqual(months(stay({ startDate: "2026-08-01" }), ["2026-06", "2026-07"]), []);
  });
});

describe("proofs", () => {
  const UNREADABLE: ProofGuess = {
    amount: null,
    paidOn: null,
    payerName: "",
    payerUpi: "",
    payerPhone: "",
    payeeName: "",
    payeeUpi: "",
    utr: "",
    app: "",
    method: null,
    status: "unknown",
    chatContact: "",
    remark: "",
    confidence: 0,
    note: "Couldn't read this picture. Fill in the details yourself.",
  };

  const gpay = {
    amount: "₹12,500.00",
    paidOn: "28/10/2025",
    payerName: "  Ravi Kumar ",
    payerUpi: "Ravi.Kumar@OKSBI",
    payerPhone: "+91 98765-43210",
    payeeName: "Asha",
    payeeUpi: "asha@ybl",
    utr: "5301 2345 6789",
    app: "Google Pay",
    method: "UPI",
    status: "Payment Successful",
    chatContact: "",
    confidence: 0.92,
    note: "Clear screenshot",
  };

  const gpayGuess: ProofGuess = {
    amount: 12500,
    paidOn: "2025-10-28",
    payerName: "Ravi Kumar",
    payerUpi: "ravi.kumar@oksbi",
    payerPhone: "9876543210",
    payeeName: "Asha",
    payeeUpi: "asha@ybl",
    utr: "530123456789",
    app: "Google Pay",
    method: "upi",
    status: "success",
    chatContact: "",
    remark: "",
    confidence: 0.92,
    note: "Clear screenshot",
  };

  test("a model reply object is normalised: rupee amount, Indian date, lower-case UPI, 10-digit phone, bare UTR", () => {
    assert.deepEqual(parseProof(gpay), gpayGuess);
  });

  test("a text reply is read from the JSON inside it, code fences and chatter included", () => {
    const text = `Sure! Here is what I found:\n\`\`\`json\n${JSON.stringify(gpay, null, 2)}\n\`\`\`\nLet me know.`;
    assert.deepEqual(parseProof(text), gpayGuess);
    assert.deepEqual(parseProof(JSON.stringify(gpay)), gpayGuess);
  });

  test("amounts: rupee signs, Rs., INR, commas and paise are handled and rounded to whole rupees", () => {
    const amount = (v: unknown) => parseProof({ amount: v }).amount;
    assert.equal(amount("₹12,500.00"), 12500);
    assert.equal(amount("₹ 1,00,000"), 100000);
    assert.equal(amount("Rs. 1,500"), 1500);
    assert.equal(amount("rs 750"), 750);
    assert.equal(amount("INR 2500"), 2500);
    assert.equal(amount("12,500.75"), 12501);
    assert.equal(amount(4999.6), 5000);
    assert.equal(amount(8000), 8000);
  });

  test("amounts that aren't a believable payment are dropped", () => {
    for (const v of [0, -500, "-500", "", "abc", "12.5.0", null, undefined, 1e8, Infinity, Number.NaN, true]) {
      assert.equal(parseProof({ amount: v }).amount, null, `amount ${String(v)}`);
    }
  });

  test("status words from apps and banks map to success, pending or failed", () => {
    const status = (v: unknown) => parseProof({ status: v }).status;
    for (const v of ["SUCCESS", "Payment Successful", "Paid", "Completed", "Sent", "Received", "Credited", "Debited"]) assert.equal(status(v), "success", v);
    for (const v of ["Pending", "Processing", "in process"]) assert.equal(status(v), "pending", v);
    for (const v of ["Failed", "Payment failed", "Declined", "Reversed"]) assert.equal(status(v), "failed", v);
    for (const v of ["", "maybe", null, 1]) assert.equal(status(v), "unknown", String(v));
  });

  test("method is read from the label, else inferred as UPI from a UTR or UPI handle", () => {
    const method = (j: Record<string, unknown>) => parseProof(j).method;
    assert.equal(method({ method: "UPI" }), "upi");
    assert.equal(method({ method: "NEFT" }), "bank");
    assert.equal(method({ method: "IMPS" }), "bank");
    assert.equal(method({ method: "RTGS" }), "bank");
    assert.equal(method({ method: "Bank transfer" }), "bank");
    assert.equal(method({ method: "Cash receipt" }), "cash");
    assert.equal(method({ utr: "530123456789" }), "upi");
    assert.equal(method({ payerUpi: "ravi@oksbi" }), "upi");
    assert.equal(method({ payeeUpi: "asha@ybl" }), "upi");
    assert.equal(method({ method: "Cheque" }), null);
    assert.equal(method({}), null);
  });

  test("UTRs keep only letters and digits, and anything shorter than 6 characters is dropped", () => {
    const utr = (v: unknown) => parseProof({ utr: v }).utr;
    assert.equal(utr("5301 2345 6789"), "530123456789");
    assert.equal(utr("T2611-2812-3456"), "T261128123456");
    assert.equal(utr(" #AXIS/0098765 "), "AXIS0098765");
    assert.equal(utr("12345"), "");
    assert.equal(utr("--"), "");
    assert.equal(utr(530123456789), "");
  });

  test("payer phones keep the last 10 digits; anything shorter is dropped", () => {
    const phone = (v: unknown) => parseProof({ payerPhone: v }).payerPhone;
    assert.equal(phone("+91 98765 43210"), "9876543210");
    assert.equal(phone("09876543210"), "9876543210");
    assert.equal(phone("98765"), "");
    assert.equal(phone(9876543210), "");
  });

  test("confidence is clamped to 0..1, and capped at 0.3 when no amount could be read", () => {
    assert.equal(parseProof({ amount: 500, confidence: 3 }).confidence, 1);
    assert.equal(parseProof({ amount: 500, confidence: -1 }).confidence, 0);
    assert.equal(parseProof({ amount: 500, confidence: "high" }).confidence, 0);
    assert.equal(parseProof({ amount: null, confidence: 0.9 }).confidence, 0.3);
    assert.equal(parseProof({ amount: "abc", confidence: 0.1 }).confidence, 0.1);
  });

  test("text fields are trimmed and cut to length; non-strings become empty", () => {
    const g = parseProof({
      payerName: "a".repeat(100),
      app: "b".repeat(50),
      note: "c".repeat(200),
      payeeName: 42,
    });
    assert.equal(g.payerName.length, 80);
    assert.equal(g.app.length, 30);
    assert.equal(g.note.length, 120);
    assert.equal(g.payeeName, "");
    assert.equal(parseProof({ chatContact: "  Ravi (G-1)  " }).chatContact, "Ravi (G-1)");
  });

  test("junk, empty and unparseable replies give an empty guess that asks the person to fill it in", () => {
    for (const raw of [null, undefined, "", "   ", "I can't read this image.", "{not json}", "{amount: }", 42, true]) {
      assert.deepEqual(parseProof(raw), UNREADABLE, `reply ${JSON.stringify(raw)}`);
    }
  });

  test("an empty object is read as nothing found, without the unreadable note", () => {
    assert.deepEqual(parseProof({}), { ...UNREADABLE, note: "" });
  });

  test("cleanDetails keeps only the fields that were read (and never the note)", () => {
    assert.deepEqual(cleanDetails(null), {});
    assert.deepEqual(cleanDetails("₹500"), {});
    assert.deepEqual(
      cleanDetails({
        amount: "₹500",
        utr: "123456",
        note: "blurry",
        payerName: "",
      }),
      {
        amount: 500,
        utr: "123456",
        method: "upi",
        status: "unknown",
        confidence: 0,
      },
    );
  });

  test("ISO dates, with or without a time, become YYYY-MM-DD", () => {
    assert.equal(cleanProofDate("2025-03-07"), "2025-03-07");
    assert.equal(cleanProofDate("2025-3-7"), "2025-03-07");
    assert.equal(cleanProofDate("2025-03-07T10:15:00+05:30"), "2025-03-07");
    assert.equal(cleanProofDate("  2025-03-07  "), "2025-03-07");
  });

  test("numeric dates are day first (Indian style), with /, - or . and two- or four-digit years", () => {
    assert.equal(cleanProofDate("07/03/2025"), "2025-03-07");
    assert.equal(cleanProofDate("7/3/2025"), "2025-03-07");
    assert.equal(cleanProofDate("07-03-2025"), "2025-03-07");
    assert.equal(cleanProofDate("7.3.25"), "2025-03-07");
    assert.equal(cleanProofDate("03/07/2025"), "2025-07-03");
    assert.equal(cleanProofDate("28/10/2025, 10:42 pm"), "2025-10-28");
  });

  test("dates with month names, day first or month first", () => {
    assert.equal(cleanProofDate("7 Mar 2025"), "2025-03-07");
    assert.equal(cleanProofDate("07 March, 2025"), "2025-03-07");
    assert.equal(cleanProofDate("7Mar25"), "2025-03-07");
    assert.equal(cleanProofDate("28 Oct 2025 at 10:42 PM"), "2025-10-28");
    assert.equal(cleanProofDate("Mar 7, 2025"), "2025-03-07");
    assert.equal(cleanProofDate("March 7 2025"), "2025-03-07");
    assert.equal(cleanProofDate("oct 28, 25"), "2025-10-28");
  });

  test("impossible dates, unknown months, years before 2000 and non-dates are refused", () => {
    for (const v of [
      "31/02/2025",
      "29/02/2025",
      "2025-13-01",
      "2025-04-31",
      "00/01/2025",
      "15 Foo 2025",
      "1999-12-31",
      "yesterday",
      "",
      "   ",
      null,
      undefined,
      20250307,
    ]) {
      assert.equal(cleanProofDate(v), null, `date ${String(v)}`);
    }
    assert.equal(cleanProofDate("29/02/2024"), "2024-02-29");
  });

  test("a date in the future is refused; today is fine", () => {
    assert.equal(cleanProofDate("2099-01-01"), null);
    assert.equal(cleanProofDate("01/01/2099"), null);
    const today = todayIST();
    assert.equal(cleanProofDate(today), today);
  });

  type Property = Workspace["props"][number];
  type Unit = Workspace["unitRows"][number];
  type Tenant = Workspace["tenantRows"][number];
  type Tenancy = Workspace["tenancyRows"][number];

  const created = new Date("2025-01-01T00:00:00Z");
  const property = (id: number, name: string): Property => ({
    id,
    name,
    address: "",
    ownerId: "owner-1",
    electricityRate: null,
    waterRate: null,
    createdAt: created,
    nameKey: name.toLowerCase(),
  });
  const unit = (id: number, label: string, propertyId = 1): Unit => ({
    id,
    propertyId,
    label,
    labelKey: label.toLowerCase(),
    type: "2BHK",
    baseRent: 10000,
  });
  const tenant = (id: number, fullName: string, phone: string): Tenant => ({
    id,
    ownerId: "owner-1",
    userId: null,
    fullName,
    phone,
    email: "",
    idNote: "",
    emergencyContact: "",
    moveInDate: null,
    deposit: 0,
    createdAt: created,
    pan: "",
    clientKey: null,
  });
  const tenancy = (id: number, unitId: number, tenantId: number, rent: number, status = "active"): Tenancy => ({
    id,
    unitId,
    tenantId,
    rent,
    dueDay: 5,
    deposit: 0,
    startDate: "2025-01-01",
    endDate: null,
    status,
    moveOutDate: null,
    escalationType: "none",
    escalationValue: 0,
    escalationEveryMonths: 12,
    escalationRound: 1,
    nextEscalationDate: null,
    lockInMonths: 0,
    noticeDays: 30,
    noticeGivenOn: null,
    rentGstRate: 0,
  });
  const charge = (id: number, tenancyId: number, month: string, balance: number, amount = balance): LedgerRow => ({
    id,
    month,
    amount,
    extra: 0,
    fees: 0,
    rentPart: null,
    proratedDays: null,
    dueDate: `${month}-05`,
    status: balance > 0 ? "due" : "paid",
    paid: amount - balance,
    pending: 0,
    balance,
    overdue: false,
    tenancyId,
    tenantId: 0,
    tenantName: "",
    tenantPhone: "",
    unitId: 0,
    unitLabel: "",
    propertyId: 1,
    propertyName: "",
    payments: [],
  });

  const ws: Workspace = {
    props: [property(1, "Lakshmi Nilaya")],
    unitRows: [unit(10, "G-1"), unit(11, "F-1"), unit(12, "S-1")],
    tenantRows: [
      tenant(100, "Ravi Kumar", "+91 98765 43210"),
      tenant(101, "Priya Sharma", "9123456780"),
      tenant(102, "Mohan Das", ""),
      tenant(103, "Old Tenant", "9000000001"),
    ],
    tenancyRows: [
      tenancy(1, 10, 100, 10000),
      tenancy(2, 11, 101, 12500),
      tenancy(3, 12, 102, 8000),
      tenancy(4, 12, 103, 8000, "ended"),
      tenancy(5, 11, 999, 9000),
    ],
  };
  const ledger: LedgerRow[] = [
    charge(502, 1, "2026-11", 10000),
    charge(500, 1, "2026-09", 0, 10000),
    charge(501, 1, "2026-10", 10000),
    charge(503, 2, "2026-11", 12500),
    charge(504, 3, "2026-11", 0, 8000),
    charge(505, 4, "2026-11", 8000),
  ];

  const guess = (g: Partial<ProofGuess>): ProofGuess => ({
    ...UNREADABLE,
    note: "",
    ...g,
  });
  const ranked = (g: Partial<ProofGuess>) => matchTenancies(ws, ledger, guess(g)).map((m) => [m.tenantName, m.score, m.reasons]);

  test("with nothing read, every current tenancy is listed, those with something due first", () => {
    const out = matchTenancies(ws, ledger, guess({}));
    assert.deepEqual(
      out.map((m) => [m.tenancyId, m.score, m.due]),
      [
        [1, 3, 20000],
        [2, 3, 12500],
        [3, 0, 0],
      ],
    );
    assert.deepEqual(out[0], {
      tenancyId: 1,
      tenantId: 100,
      tenantName: "Ravi Kumar",
      tenantPhone: "+91 98765 43210",
      unitLabel: "G-1",
      propertyName: "Lakshmi Nilaya",
      chargeId: 501,
      month: "2026-10",
      due: 20000,
      score: 3,
      reasons: [],
    });
    assert.equal(out[2].chargeId, null);
    assert.equal(out[2].month, null);
  });

  test("a pOS payment reference in the note picks the tenancy and the month it was for", async () => {
    const { payRef } = await import("../../shared/payRef.ts");
    const month = matchTenancies(ws, ledger, guess({ remark: `Rent Nov 2026 G-1 Ref ${payRef("R", 503)}` }))[0];
    assert.equal(month.tenantName, "Priya Sharma");
    assert.equal(month.chargeId, 503);
    assert.ok(month.score >= 90);
    assert.deepEqual(month.reasons, [`Payment reference ${payRef("R", 503)}`]);
    const later = matchTenancies(ws, ledger, guess({ remark: `rent ${payRef("T", 1).toLowerCase()}` }))[0];
    assert.equal(later.tenantName, "Ravi Kumar");
    assert.equal(later.chargeId, 501);
    const deposit = matchTenancies(ws, ledger, guess({ remark: `Deposit S-1 Ref ${payRef("D", 12)}` }))[0];
    assert.equal(deposit.tenantName, "Mohan Das");
    assert.deepEqual(deposit.reasons, [`Deposit reference ${payRef("D", 12)}`]);
    assert.equal(matchTenancies(ws, ledger, guess({ remark: "Rent R26JF" }))[0].reasons.length, 0);
  });

  test("the payer's phone number is near-certain, whatever format the tenant's number was saved in", () => {
    assert.deepEqual(ranked({ payerPhone: "9876543210" })[0], ["Ravi Kumar", 73, ["Payer's phone number"]]);
  });

  test("a phone number inside the UPI handle matches too", () => {
    assert.deepEqual(ranked({ payerUpi: "9123456780@ybl" })[0], ["Priya Sharma", 73, ["Phone number matches"]]);
  });

  test("the payer's name matches, the first name counting most", () => {
    assert.deepEqual(ranked({ payerName: "RAVI KUMAR" })[0], ["Ravi Kumar", 48, ["Payer name"]]);
    assert.deepEqual(ranked({ payerName: "Mr. Ravi" })[0], ["Ravi Kumar", 33, ["Payer name"]]);
    assert.deepEqual(ranked({ payerName: "Kumar" })[0], ["Ravi Kumar", 18, ["Payer name"]]);
    assert.deepEqual(ranked({ payerName: "Suresh" })[0], ["Ravi Kumar", 3, []]);
  });

  test("a name in the UPI handle is read with dots, underscores and digits as spaces", () => {
    assert.deepEqual(ranked({ payerUpi: "priya.sharma_91@okhdfc" })[0], ["Priya Sharma", 48, ["Payer name"]]);
  });

  test("the WhatsApp chat header counts: a contact name, or a phone number", () => {
    assert.deepEqual(ranked({ chatContact: "Priya Sharma F-1" })[0], ["Priya Sharma", 48, ["WhatsApp chat name"]]);
    assert.deepEqual(ranked({ chatContact: "+91 98765 43210" })[0], ["Ravi Kumar", 73, ["Phone number matches"]]);
  });

  test("the amount due, or the rent, breaks ties", () => {
    assert.deepEqual(ranked({ amount: 12500 })[0], ["Priya Sharma", 23, ["Amount matches what's due"]]);
    assert.deepEqual(ranked({ amount: 20000 })[0], ["Ravi Kumar", 23, ["Amount matches what's due"]]);
    assert.deepEqual(ranked({ amount: 10000 })[0], ["Ravi Kumar", 23, ["Amount matches what's due"]]);
    assert.deepEqual(ranked({ amount: 8040 }), [
      ["Mohan Das", 12, ["Amount matches the rent"]],
      ["Ravi Kumar", 3, []],
      ["Priya Sharma", 3, []],
    ]);
  });

  test("phone, name and amount together are capped at 100", () => {
    assert.deepEqual(
      ranked({
        payerPhone: "9876543210",
        payerName: "Ravi Kumar",
        amount: 20000,
      })[0],
      ["Ravi Kumar", 100, ["Payer's phone number", "Payer name", "Amount matches what's due"]],
    );
  });

  test("ended tenancies and tenancies without a tenant record are never suggested", () => {
    const out = matchTenancies(ws, ledger, guess({ payerPhone: "9000000001", payerName: "Old Tenant", amount: 8000 }));
    assert.deepEqual(out.map((m) => m.tenancyId).sort(), [1, 2, 3]);
    assert.ok(out.every((m) => m.tenantName !== "Old Tenant"));
    assert.deepEqual(matchTenancies({ ...ws, tenancyRows: [] }, ledger, guess({ payerPhone: "9876543210" })), []);
  });
});

describe("recurring", () => {
  test("the supported frequencies", () => {
    assert.deepEqual([...FREQUENCIES], ["monthly", "quarterly", "half_yearly", "yearly"]);
  });

  test("nothing is due before the next date", () => {
    assert.deepEqual(duePeriods("2026-12-01", "monthly", "2026-11-30"), {
      dates: [],
      next: "2026-12-01",
    });
  });

  test("an expense is due on its next date and moves on a month", () => {
    assert.deepEqual(duePeriods("2026-11-30", "monthly", "2026-11-30"), {
      dates: ["2026-11-30"],
      next: "2026-12-30",
    });
  });

  test("missed months are caught up in order", () => {
    assert.deepEqual(duePeriods("2026-09-15", "monthly", "2026-11-30"), {
      dates: ["2026-09-15", "2026-10-15", "2026-11-15"],
      next: "2026-12-15",
    });
  });

  test("quarterly, half-yearly and yearly expenses step 3, 6 and 12 months, across year ends", () => {
    assert.equal(duePeriods("2026-11-10", "quarterly", "2026-11-30").next, "2027-02-10");
    assert.equal(duePeriods("2026-11-10", "half_yearly", "2026-11-30").next, "2027-05-10");
    assert.equal(duePeriods("2026-11-10", "yearly", "2026-11-30").next, "2027-11-10");
    assert.deepEqual(duePeriods("2026-01-10", "quarterly", "2026-11-30").dates, ["2026-01-10", "2026-04-10", "2026-07-10", "2026-10-10"]);
  });

  test("a bill on the 31st lands on the last day of short months and goes back to the 31st", () => {
    assert.deepEqual(duePeriods("2027-01-31", "monthly", "2027-04-30"), {
      dates: ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"],
      next: "2027-05-31",
    });
  });

  test("the anchor day survives a rule whose next date is already in a short month", () => {
    assert.deepEqual(duePeriods("2027-02-28", "monthly", "2027-03-31", 31), {
      dates: ["2027-02-28", "2027-03-31"],
      next: "2027-04-30",
    });
    assert.equal(duePeriods("2027-02-28", "monthly", "2027-03-31").next, "2027-04-28");
  });

  test("leap years: 29 February when the year has it", () => {
    assert.equal(duePeriods("2028-01-31", "monthly", "2028-01-31").next, "2028-02-29");
    assert.deepEqual(duePeriods("2028-02-29", "yearly", "2032-03-01", 29).dates, ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]);
  });

  test("an old start date catches up at most 12 periods in one run", () => {
    const { dates, next } = duePeriods("2025-01-01", "monthly", "2026-11-30");
    assert.equal(dates.length, 12);
    assert.equal(dates[11], "2025-12-01");
    assert.equal(next, "2026-01-01");
  });

  test("the per-run limit can be set", () => {
    assert.deepEqual(duePeriods("2026-01-05", "monthly", "2026-11-30", 5, 2), {
      dates: ["2026-01-05", "2026-02-05"],
      next: "2026-03-05",
    });
  });
});

describe("rent", () => {
  test("photo MIME types come from magic bytes", () => {
    assert.equal(detectImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
    assert.equal(detectImageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
    assert.equal(detectImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])), "image/webp");
    assert.equal(detectImageMime(new Uint8Array([0, 1, 2, 3])), null);
  });

  const charge = { amount: 15000, dueDate: "2026-11-05" };

  test("charge status follows payments and the due date", () => {
    assert.equal(computeStatus(charge, [], "2026-10-20").status, "upcoming");
    assert.equal(computeStatus(charge, [], "2026-11-01").status, "due");
    assert.equal(computeStatus(charge, [], "2026-11-06").status, "overdue");
    assert.equal(computeStatus(charge, [{ amount: 5000, status: "confirmed" }], "2026-11-06").status, "partial");
    assert.equal(computeStatus(charge, [{ amount: 15000, status: "pending" }], "2026-11-06").status, "awaiting");
    assert.equal(
      computeStatus(
        charge,
        [
          { amount: 10000, status: "confirmed" },
          { amount: 5000, status: "confirmed" },
        ],
        "2026-11-30",
      ).status,
      "paid",
    );
    assert.equal(computeStatus(charge, [{ amount: 15000, status: "rejected" }], "2026-11-06").status, "overdue");
  });

  test("partial payments leave the right balance", () => {
    const s = computeStatus(charge, [{ amount: 4000, status: "confirmed" }], "2026-11-02");
    assert.equal(s.paid, 4000);
    assert.equal(s.balance, 11000);
  });

  test("due day clamps to the end of short months", () => {
    assert.equal(dueDateFor("2026-02", 31), "2026-02-28");
    assert.equal(dueDateFor("2026-11", 5), "2026-11-05");
    assert.equal(addMonths("2026-12", 1), "2027-01");
    assert.equal(addMonths("2026-01", -1), "2025-12");
  });

  test("invite PINs are stored as hashes and verified", async () => {
    const stored = await hashPin("482913");
    assert.ok(!stored.includes("482913"));
    assert.equal(await verifyPin("482913", stored), true);
    assert.equal(await verifyPin("000000", stored), false);
  });

  test("the move-in month is never due before the tenancy starts", () => {
    assert.equal(chargeDueDate("2026-11", 5, "2026-11-20"), "2026-11-20");
    assert.equal(chargeDueDate("2026-11", 25, "2026-11-20"), "2026-11-25");
    assert.equal(chargeDueDate("2026-12", 5, "2026-11-20"), "2026-12-05");
    assert.equal(chargeDueDate("2026-11", 5, "2026-11-01"), "2026-11-05");
  });

  test("the default 11-month lease end clamps month-end start dates instead of rolling into the next month", () => {
    assert.equal(defaultLeaseEnd("2026-01-01"), "2026-11-30");
    assert.equal(defaultLeaseEnd("2026-03-31"), "2027-02-27");
    assert.equal(defaultLeaseEnd("2026-07-31"), "2027-06-29");
    assert.equal(defaultLeaseEnd("2026-01-31"), "2026-12-30");
  });
});

describe("tds", () => {
  function months(from: string, to: string, rent: number) {
    const out: { month: string; rent: number }[] = [];
    let [y, m] = from.split("-").map(Number);
    for (;;) {
      const month = `${y}-${String(m).padStart(2, "0")}`;
      if (month > to) break;
      out.push({ month, rent });
      m++;
      if (m > 12) {
        m = 1;
        y++;
      }
    }
    return out;
  }

  test("rates", () => {
    assert.equal(TDS_194IB_RATE, 0.02);
    assert.equal(TDS_194IB_RATE_NO_PAN, 0.2);
  });

  test("rent over ₹50,000 a month: 2% of the year's rent, deducted in March, Form 26QC 30 days later", () => {
    const r = tds194IB({
      months: months("2026-04", "2027-03", 60_000),
      fy: 2026,
      landlordHasPan: true,
    });
    assert.deepEqual(r, {
      applies: true,
      rentForYear: 7_20_000,
      rate: 0.02,
      tds: 14_400,
      deductIn: "2027-03",
      form26qcBy: "2027-04-30",
    });
  });

  test("rent of ₹50,000 or less never needs TDS", () => {
    const r = tds194IB({
      months: months("2026-04", "2027-03", 50_000),
      fy: 2026,
      landlordHasPan: true,
    });
    assert.equal(r.applies, false);
    assert.equal(r.tds, 0);
    assert.equal(r.rentForYear, 6_00_000);
  });

  test("one month over the threshold is enough", () => {
    const list = months("2026-04", "2027-03", 40_000);
    list[11] = { month: "2027-03", rent: 55_000 };
    const r = tds194IB({ months: list, fy: 2026, landlordHasPan: true });
    assert.equal(r.applies, true);
    assert.equal(r.tds, Math.round((40_000 * 11 + 55_000) * 0.02));
  });

  test("no PAN: 20%, but never more than the last month's rent", () => {
    const r = tds194IB({
      months: months("2026-04", "2027-03", 60_000),
      fy: 2026,
      landlordHasPan: false,
    });
    assert.equal(r.rate, 0.2);
    assert.equal(r.tds, 60_000);
  });

  test("a tenancy ending mid-year deducts in its last month", () => {
    const r = tds194IB({
      months: months("2026-04", "2026-09", 60_000),
      endMonth: "2026-09",
      fy: 2026,
      landlordHasPan: true,
    });
    assert.equal(r.deductIn, "2026-09");
    assert.equal(r.rentForYear, 3_60_000);
    assert.equal(r.tds, 7_200);
    assert.equal(r.form26qcBy, "2026-10-30");
  });

  test("months outside the financial year and unbilled months are ignored", () => {
    const r = tds194IB({
      months: [...months("2026-01", "2026-03", 90_000), ...months("2026-04", "2026-06", 0)],
      fy: 2026,
      landlordHasPan: true,
    });
    assert.equal(r.applies, false);
    assert.equal(r.rentForYear, 0);
    assert.equal(r.tds, 0);
  });
});

describe("upi-apps", () => {
  const link = upiLink({ upiId: "asha@okhdfcbank", name: "Asha Sharma", amount: 12000, note: "Rent Dec 2026 G-1" });
  const gpay = UPI_APPS.find((a) => a.id === "gpay")!;
  const bhim = UPI_APPS.find((a) => a.id === "bhim")!;

  test("the platform comes from the user agent, and iPads that claim to be Macs count as iOS", () => {
    assert.equal(upiPlatform("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari/537.36"), "android");
    assert.equal(upiPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)"), "ios");
    assert.equal(upiPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 5), "ios");
    assert.equal(upiPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0), "desktop");
    assert.equal(upiPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)"), "desktop");
  });

  test("Android opens the chosen app directly with the same payment details", () => {
    const out = appPayLink(link, gpay, "android");
    assert.ok(out.startsWith("intent://pay?"));
    assert.ok(out.endsWith("#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end"));
    const q = new URLSearchParams(out.slice("intent://pay?".length, out.indexOf("#")));
    assert.equal(q.get("pa"), "asha@okhdfcbank");
    assert.equal(q.get("am"), "12000");
    assert.equal(q.get("tn"), "Rent Dec 2026 G-1");
  });

  test("iOS uses each app's own scheme, and apps without one aren't offered", () => {
    assert.ok(appPayLink(link, gpay, "ios").startsWith("gpay://upi/pay?pa=asha%40okhdfcbank"));
    assert.equal(appPayLink(link, bhim, "ios"), link);
    assert.ok(!appsFor("ios").some((a) => a.id === "bhim"));
    assert.equal(appsFor("android").length, UPI_APPS.length);
    assert.deepEqual(appsFor("desktop"), []);
  });

  test("anything that isn't a UPI pay link is left alone", () => {
    assert.equal(appPayLink("https://example.in/pay", gpay, "android"), "https://example.in/pay");
  });
});

describe("upi-links", () => {
  const params = (link: string) => new URLSearchParams(link.slice("upi://pay?".length));

  test("a payment link carries payee, rounded amount, note and currency", () => {
    const link = upiLink({
      upiId: " asha@okhdfcbank ",
      name: "Asha Sharma",
      amount: 27500.4,
      note: "Rent Dec 2026 First floor",
    });
    assert.ok(link.startsWith("upi://pay?"));
    assert.ok(!link.includes("+"), "spaces are %20, not +");
    const q = params(link);
    assert.equal(q.get("pa"), "asha@okhdfcbank");
    assert.equal(q.get("pn"), "Asha Sharma");
    assert.equal(q.get("am"), "27500");
    assert.equal(q.get("tn"), "Rent Dec 2026 First floor");
    assert.equal(q.get("cu"), "INR");
  });

  test("no amount means the payer types it in", () => {
    assert.equal(params(upiLink({ upiId: "a@b", name: "A", amount: 0 })).get("am"), null);
  });

  test("the rent note matches the Pay sheet's", () => {
    assert.equal(rentUpiNote("2026-12", "G-1"), "Rent Dec 2026 G-1");
    assert.equal(rentUpiNote("2026-12", ""), "Rent Dec 2026");
  });

  test("a UPI request names the tenant, month and amount and spells out the UPI ID and link", () => {
    const text = upiRequestText(
      {
        tenantName: "Farhan Qureshi",
        month: "2026-12",
        amount: 27500,
        unitLabel: "First floor",
      },
      { name: "Asha Sharma", upiId: "asha@okhdfcbank" },
    );
    const lines = text.split("\n");
    assert.match(lines[0], /^Hi Farhan, /);
    assert.match(lines[0], /First floor, December 2026: ₹27,500\.$/);
    assert.equal(lines[1], "UPI ID: asha@okhdfcbank");
    const link = lines[2].replace(/^Pay: /, "");
    assert.equal(params(link).get("am"), "27500");
    assert.equal(params(link).get("tn"), "Rent Dec 2026 First floor");
    assert.match(lines[3], /– Asha Sharma$/);
  });

  test("with a pay page link, the request points at it, because chat apps don't open upi:// links", () => {
    const text = upiRequestText(
      { tenantName: "Farhan", month: "2026-12", amount: 27500, unitLabel: "F-1" },
      { name: "Asha", upiId: "asha@okhdfcbank" },
      "https://pos.example.in/pay/a1-AbcDefGhIjKl",
    );
    assert.equal(text.split("\n")[2], "Pay: https://pos.example.in/pay/a1-AbcDefGhIjKl");
  });
});

describe("payment references", () => {
  test("every kind round-trips, case-insensitively, and survives O/0 and I/1 mix-ups", async () => {
    const { payRef, parsePayRef } = await import("../../shared/payRef.ts");
    for (const kind of ["R", "T", "D", "M", "X"] as const)
      for (const id of [1, 31, 1234, 999_999, 2_147_483_647]) {
        const code = payRef(kind, id);
        assert.ok(code.length >= 5, code);
        assert.deepEqual(parsePayRef(code), { kind, id, code });
        assert.equal(parsePayRef(code.toLowerCase())?.id, id);
      }
    assert.equal(payRef("R", 0), "");
    assert.equal(payRef("R", -4), "");
  });

  test("words and numbers that happen to look like a reference are rejected by the check character", async () => {
    const { parsePayRef, findPayRef } = await import("../../shared/payRef.ts");
    for (const w of ["RENT", "MAINT", "DEPOSIT", "R2026", "D1011", "X12345", "TAX"]) assert.equal(parsePayRef(w), null, w);
    assert.equal(findPayRef("UPI Ref No. 533120984467"), null);
    assert.equal(findPayRef(""), null);
  });

  test("the UPI note keeps the reference when the description is long", async () => {
    const { noteWithRef, payRef, findPayRef } = await import("../../shared/payRef.ts");
    const ref = payRef("R", 1234);
    const note = noteWithRef("Rent December 2026 Flat A-101 Sunrise Apartments Block B", ref);
    assert.ok(note.length <= 50);
    assert.ok(note.endsWith(`Ref ${ref}`));
    assert.equal(findPayRef(note)?.id, 1234);
    assert.equal(noteWithRef("Rent Dec 2026 A-101", ""), "Rent Dec 2026 A-101");
    const link = upiLink({ upiId: "asha@ybl", name: "Asha", amount: 500, note: "Rent", ref });
    assert.equal(new URLSearchParams(link.slice("upi://pay?".length)).get("tn"), `Rent Ref ${ref}`);
  });
});

describe("bank statement matching", () => {
  test("finds a reference squeezed into a bank narration", async () => {
    const { findPayRef, payRef } = await import("../../shared/payRef.ts");
    const code = payRef("R", 812);
    assert.equal(findPayRef(`RENTDEC2026G1REF${code}ASHA`)?.code, code);
    assert.equal(findPayRef("REFUND FOR ORDER 12345"), null);
  });

  test("reads credits and references from a CSV export with a header row", async () => {
    const { parseStatement } = await import("../../shared/statement.ts");
    const { payRef } = await import("../../shared/payRef.ts");
    const rent = payRef("R", 812);
    const deposit = payRef("D", 7);
    const csv = [
      "Statement of account",
      "Date,Narration,Chq./Ref.No.,Value Dt,Withdrawal Amt.,Deposit Amt.,Closing Balance",
      `12/12/26,"UPI-ASHA RAO-asha@okaxis-412345678901-Rent Dec 2026 G-1 Ref ${rent}",0000412345678901,12/12/26,,"10,000.00","55,000.00"`,
      `13/12/26,UPI-SHOP-shop@icici-498765432101-food,0000498765432101,13/12/26,450.00,,"54,550.00"`,
      `14/12/26,NEFT CR-RAVI KUMAR-DEPOSIT REF ${deposit},N348260123456789,14/12/26,,"20,000.00","74,550.00"`,
    ].join("\n");
    const { lines, columns } = parseStatement(csv);
    assert.equal(columns, true);
    assert.equal(lines.length, 2, "the debit is skipped");
    assert.deepEqual(
      lines.map((l) => [l.date, l.amount, l.utr, l.method, l.ref?.code]),
      [
        ["2026-12-12", 10000, "412345678901", "upi", rent],
        ["2026-12-14", 20000, "N348260123456789", "bank", deposit],
      ],
    );
  });

  test("reads tab-separated rows and credit SMS without a header", async () => {
    const { parseStatement } = await import("../../shared/statement.ts");
    const { payRef } = await import("../../shared/payRef.ts");
    const t = payRef("T", 33);
    const tsv = `Txn Date\tValue Date\tDescription\tRef No./Cheque No.\tDebit\tCredit\tBalance\n1 Dec 2026\t1 Dec 2026\tBY TRANSFER-UPI/CR/412399998888/MEERA/Ref ${t}\tTRANSFER FROM 412399998888\t\t25,500.00\t1,00,000.00`;
    const [row] = parseStatement(tsv).lines;
    assert.deepEqual([row.date, row.amount, row.utr, row.ref?.code], ["2026-12-01", 25500, "412399998888", t]);

    const sms = `Rs.10,000.00 credited to a/c XX1234 on 12-12-26 by VPA asha@okaxis (UPI Ref No 412345678901). Ref ${payRef("R", 9)}\nYour a/c XX1234 debited for Rs 500 on 12-12-26`;
    const lines = parseStatement(sms).lines;
    assert.equal(lines.length, 1);
    assert.deepEqual([lines[0].amount, lines[0].date, lines[0].utr], [10000, "2026-12-12", "412345678901"]);
  });

  test("parses Indian dates and amounts", async () => {
    const { parseMoney, parseStatementDate } = await import("../../shared/statement.ts");
    assert.equal(parseMoney("1,00,000.50"), 100001);
    assert.equal(parseMoney("₹ 2,500"), 2500);
    assert.equal(parseMoney("500.00 Dr"), -500);
    assert.equal(parseMoney("abc"), null);
    assert.equal(parseStatementDate("05-Jan-27"), "2027-01-05");
    assert.equal(parseStatementDate("Dec 3, 2026"), "2026-12-03");
    assert.equal(parseStatementDate("31/02/2026"), null);
  });
});
