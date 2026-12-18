import { test, afterEach, after, before, describe } from "node:test";
import assert from "node:assert/strict";
import {
  canCommentOnRequest,
  canReadLedger,
  canReadRequest,
  canReadTenant,
  canManage,
  canUpdateRequestStatus,
  canLogExpense,
  canViewUnits,
  type Actor,
} from "../../server/core/auth.ts";
import { setBindings } from "../../server/core/util.ts";
import { aiConfigured, CLOUDFLARE_DEFAULT_MODEL, DEFAULT_VISION_MODEL, defaultModel, reasoningField, resolveEndpoint } from "../../server/core/ai.ts";
import {
  acceptReminder,
  acceptReportAnswer,
  acceptRequestSummary,
  amountsIn,
  reminderStage,
  reminderTemplate,
  reportAnswerTemplate,
  reportPeriod,
  reportTopic,
  requestSummaryTemplate,
  type ReminderFacts,
  type ReportFacts,
  type RequestFacts,
} from "../../shared/assistant.ts";
import { buildInsights, daysBetween, daysLate, ordinal, prevMonth, tenantHistory } from "../../src/lib/insights.ts";
import { matchPeople, parseAmount, parseIntent } from "../../src/lib/intent.ts";
import type { LedgerRow, Payment } from "../../src/lib/types.ts";
import { builtinModules } from "node:module";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import {
  clearLaunch,
  hasAuthParams,
  isOld,
  keepStorage,
  MAX_AGE_MS,
  MAX_CHARS,
  OLD_AFTER_MS,
  PERSIST_RETRY_MS,
  readData,
  readMe,
  readSnapshot,
  writeData,
  writeMe,
  type PersistApi,
  type Store,
} from "../../src/lib/sync/launch.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createLocalAuth } from "../../server/node/localAuth.ts";
import { APP_PREVIEW, applyPreview, isPreviewPath, PAGE_HEADERS, previewFor, SHARE_IMAGES } from "../../server/preview.ts";
import { isPushEndpoint } from "../../server/core/webpush.ts";
import { spring, springTiming, springTo, springTransition } from "../../src/lib/ui/spring.ts";

describe("access", () => {
  const OWNER = "owner-1";
  const owner: Actor = {
    id: OWNER,
    role: "owner",
    ownerId: OWNER,
    name: "Owner",
    tenantIds: [],
  };
  const staff: Actor = {
    id: "staff-1",
    role: "staff",
    ownerId: OWNER,
    name: "Caretaker",
    tenantIds: [],
  };
  const asha: Actor = {
    id: "user-asha",
    role: "tenant",
    ownerId: OWNER,
    name: "Asha",
    tenantIds: [1],
  };
  const ravi: Actor = {
    id: "user-ravi",
    role: "tenant",
    ownerId: OWNER,
    name: "Ravi",
    tenantIds: [2],
  };
  const otherOwner: Actor = {
    id: "owner-2",
    role: "owner",
    ownerId: "owner-2",
    name: "Other",
    tenantIds: [],
  };

  const ashaLedger = { ownerId: OWNER, tenantId: 1 };
  const raviLedger = { ownerId: OWNER, tenantId: 2 };

  test("a tenant reads only their own charges and payments", () => {
    assert.equal(canReadLedger(asha, ashaLedger), true);
    assert.equal(canReadLedger(asha, raviLedger), false);
    assert.equal(canReadLedger(ravi, ashaLedger), false);
  });

  test("a tenant reads only their own tenant record", () => {
    assert.equal(canReadTenant(asha, ashaLedger), true);
    assert.equal(canReadTenant(asha, raviLedger), false);
  });

  test("a tenant sees requests they raised or for their own unit only", () => {
    const ashaUnit = { ownerId: OWNER, unitTenantIds: [1], raisedBy: OWNER };
    const raviUnit = {
      ownerId: OWNER,
      unitTenantIds: [2],
      raisedBy: "user-ravi",
    };
    assert.equal(canReadRequest(asha, ashaUnit), true);
    assert.equal(canReadRequest(asha, raviUnit), false);
    assert.equal(
      canReadRequest(asha, {
        ownerId: OWNER,
        unitTenantIds: [],
        raisedBy: "user-asha",
      }),
      true,
    );
  });

  test("tenants comment only on requests they raised; owner and staff on any", () => {
    const raisedByAsha = {
      ownerId: OWNER,
      unitTenantIds: [1],
      raisedBy: "user-asha",
    };
    const raisedByOwner = { ownerId: OWNER, unitTenantIds: [1], raisedBy: OWNER };
    assert.equal(canCommentOnRequest(asha, raisedByAsha), true);
    assert.equal(canReadRequest(asha, raisedByOwner), true);
    assert.equal(canCommentOnRequest(asha, raisedByOwner), false);
    assert.equal(canCommentOnRequest(ravi, raisedByAsha), false);
    assert.equal(canCommentOnRequest(owner, raisedByAsha), true);
    assert.equal(canCommentOnRequest(staff, raisedByOwner), true);
    assert.equal(canCommentOnRequest(otherOwner, raisedByAsha), false);
  });

  test("staff never see rent ledgers but can view tenants and requests", () => {
    assert.equal(canReadLedger(staff, ashaLedger), false);
    assert.equal(canReadTenant(staff, ashaLedger), true);
    assert.equal(
      canReadRequest(staff, {
        ownerId: OWNER,
        unitTenantIds: [2],
        raisedBy: null,
      }),
      true,
    );
  });

  test("nobody reads another owner's workspace", () => {
    assert.equal(canReadLedger(otherOwner, ashaLedger), false);
    assert.equal(canReadTenant(otherOwner, ashaLedger), false);
    assert.equal(
      canReadRequest(otherOwner, {
        ownerId: OWNER,
        unitTenantIds: [1],
        raisedBy: null,
      }),
      false,
    );
    const foreignTenant: Actor = { ...asha, ownerId: "owner-2" };
    assert.equal(canReadLedger(foreignTenant, ashaLedger), false);
  });

  test("role capabilities match the permissions table", () => {
    assert.deepEqual([canManage(owner), canManage(staff), canManage(asha)], [true, false, false]);
    assert.deepEqual([canUpdateRequestStatus(owner), canUpdateRequestStatus(staff), canUpdateRequestStatus(asha)], [true, true, false]);
    assert.deepEqual([canLogExpense(owner), canLogExpense(staff), canLogExpense(asha)], [true, true, false]);
    assert.deepEqual([canViewUnits(owner), canViewUnits(staff), canViewUnits(asha)], [true, true, false]);
  });
});

describe("ai-endpoint", () => {
  const NONE = {
    AI_BASE_URL: "",
    AI_API_KEY: "",
    CF_ACCOUNT_ID: "",
    CF_AI_GATEWAY: "",
    CF_AI_GATEWAY_TOKEN: "",
    AI_REASONING: "",
    AI: "",
  };
  const use = (values: Record<string, string>) => setBindings({ ...NONE, ...values });

  afterEach(() => setBindings({}));

  test("nothing configured: no endpoint and AI stays off", () => {
    use({});
    assert.equal(resolveEndpoint(), null);
    assert.equal(aiConfigured(), false);
  });

  test("Cloudflare AI Gateway with a provider key and a gateway token", () => {
    use({
      CF_ACCOUNT_ID: "acc123",
      CF_AI_GATEWAY: "pos",
      AI_API_KEY: "provider-key",
      CF_AI_GATEWAY_TOKEN: "gw-token",
    });
    const ep = resolveEndpoint();
    assert.ok(ep);
    assert.equal(ep.gateway, "cloudflare");
    assert.equal(ep.url, "https://gateway.ai.cloudflare.com/v1/acc123/pos/compat/chat/completions");
    assert.equal(ep.headers.authorization, "Bearer provider-key");
    assert.equal(ep.headers["cf-aig-authorization"], "Bearer gw-token");
    assert.equal(defaultModel(), CLOUDFLARE_DEFAULT_MODEL);
    assert.deepEqual(reasoningField(ep.gateway), { reasoning_effort: "none" });
  });

  test("Cloudflare AI Gateway with stored keys (BYOK) needs only the gateway token", () => {
    use({ CF_ACCOUNT_ID: "acc", CF_AI_GATEWAY: "pos", CF_AI_GATEWAY_TOKEN: "t" });
    const ep = resolveEndpoint();
    assert.equal(ep?.gateway, "cloudflare");
    assert.equal(ep?.headers.authorization, undefined);
  });

  test("Cloudflare AI Gateway without any key is not configured", () => {
    use({ CF_ACCOUNT_ID: "acc", CF_AI_GATEWAY: "pos" });
    assert.equal(resolveEndpoint(), null);
  });

  test("AI_BASE_URL wins and only sends the reasoning switch when asked", () => {
    use({
      AI_BASE_URL: "https://api.example.com/v1/",
      AI_API_KEY: "k",
      CF_ACCOUNT_ID: "acc",
      CF_AI_GATEWAY: "pos",
    });
    const ep = resolveEndpoint();
    assert.equal(ep?.gateway, "custom");
    assert.equal(ep?.url, "https://api.example.com/v1/chat/completions");
    assert.deepEqual(reasoningField(ep?.gateway), {});
    use({ AI_BASE_URL: "https://api.example.com/v1", AI_API_KEY: "k", AI_REASONING: "off" });
    assert.deepEqual(reasoningField("custom"), { reasoning: { enabled: false } });
  });

  test("a custom endpoint uses the default model name", () => {
    use({ AI_BASE_URL: "https://api.example.com/v1", AI_API_KEY: "k" });
    assert.equal(defaultModel(), DEFAULT_VISION_MODEL);
  });

  test("an AI key alone, without an endpoint, is not configured", () => {
    use({ AI_API_KEY: "k" });
    assert.equal(resolveEndpoint(), null);
  });

  test("AI=off switches every feature off even with a key", () => {
    use({ CF_ACCOUNT_ID: "acc", CF_AI_GATEWAY: "pos", AI_API_KEY: "k", AI: "off" });
    assert.equal(aiConfigured(), false);
  });
});

describe("assistant", () => {
  const reminder = (p: Partial<ReminderFacts> = {}): ReminderFacts => ({
    tenantName: "Ravi Kumar",
    unitLabel: "A-101",
    month: "2026-11",
    balance: 12_500,
    dueDate: "2026-11-05",
    today: "2026-11-09",
    owner: "Anita Sharma",
    upiId: "anita@upi",
    ...p,
  });

  test("reminder stage follows the due date", () => {
    assert.equal(reminderStage({ dueDate: "2026-11-05", today: "2026-11-03" }), "upcoming");
    assert.equal(reminderStage({ dueDate: "2026-11-05", today: "2026-11-05" }), "today");
    assert.equal(reminderStage({ dueDate: "2026-11-05", today: "2026-11-06" }), "overdue");
  });

  test("reminder templates carry the amount, the home and the sign-off in both languages", () => {
    const en = reminderTemplate(reminder(), "en", "firm");
    assert.match(en, /^Hi Ravi,/);
    assert.match(en, /₹12,500/);
    assert.match(en, /4 days overdue/);
    assert.match(en, /anita@upi/);
    assert.match(en, /– Anita Sharma$/);
    const friendly = reminderTemplate(reminder({ today: "2026-11-03" }), "en", "friendly");
    assert.match(friendly, /due on 5 Nov/);
    const hi = reminderTemplate(reminder(), "hi", "friendly");
    assert.match(hi, /नमस्ते Ravi जी/);
    assert.match(hi, /नवंबर 2026/);
    assert.match(hi, /₹12,500/);
  });

  test("amounts are read from ₹, Rs and INR", () => {
    assert.deepEqual(amountsIn("Pay ₹12,500 now, not Rs 500 or INR 1,00,000"), [12_500, 500, 100_000]);
  });

  test("an AI reminder is accepted only with the right amount, the right script and no links", () => {
    const f = reminder();
    const good = "Hi Ravi, your rent of ₹12,500 for A-101 is overdue. Please pay today via the pOS app.";
    assert.equal(acceptReminder(good, f, "en"), `${good} – Anita Sharma`);
    assert.equal(acceptReminder(`${good} – Anita`, f, "en"), `${good} – Anita`);
    assert.equal(acceptReminder(good.replace("12,500", "13,000"), f, "en"), null, "wrong amount");
    assert.equal(acceptReminder(`${good} Plus ₹200 late fee.`, f, "en"), null, "invented amount");
    assert.equal(acceptReminder(`${good} https://pay.example`, f, "en"), null, "link");
    assert.equal(acceptReminder(good, f, "hi"), null, "English text for a Hindi draft");
    assert.equal(acceptReminder("Pay ₹12,500", f, "en"), null, "too short");
    assert.equal(acceptReminder(null, f, "en"), null);
  });

  const request = (p: Partial<RequestFacts> = {}): RequestFacts => ({
    title: "Kitchen tap leaking",
    description: "Water drips all night",
    status: "in_progress",
    priority: "high",
    createdOn: "2026-11-20",
    updatedOn: "2026-11-24",
    today: "2026-11-30",
    unitLabel: "A-101",
    propertyName: "Green View",
    raisedByName: "Ravi",
    assignedName: "Suresh Yadav",
    comments: [
      { authorName: "Suresh", body: "Washer ordered", on: "2026-11-24" },
      { authorName: "Suresh", body: "Marked in progress.", on: "2026-11-24" },
    ],
    ...p,
  });

  test("request summaries quote the latest real update and suggest the next step", () => {
    const r = requestSummaryTemplate(request(), "en");
    assert.match(r.summary, /“Kitchen tap leaking” is in progress \(urgent\)/);
    assert.match(r.summary, /Latest update from Suresh: “Washer ordered”/);
    assert.equal(r.next, "No update for 6 days. Check in with Suresh.");
    assert.equal(requestSummaryTemplate(request({ assignedName: "", status: "open" }), "en").next, "Urgent: assign it to a staff member today.");
    assert.match(requestSummaryTemplate(request({ status: "done" }), "hi").next, /दोबारा खोलें/);
  });

  test("an AI request summary must be JSON with both fields", () => {
    assert.deepEqual(acceptRequestSummary('```json\n{"summary":"Tap leaks; washer ordered.","next":"Fit it."}\n```', "en"), {
      summary: "Tap leaks; washer ordered.",
      next: "Fit it.",
    });
    assert.equal(acceptRequestSummary("The tap leaks.", "en"), null);
    assert.equal(acceptRequestSummary('{"summary":"Tap leaks; washer ordered."}', "en"), null);
    assert.equal(acceptRequestSummary('{"summary":"Tap leaks; washer ordered.","next":"Fit it."}', "hi"), null);
  });

  test("report questions are sorted into topics, in English, Hinglish and Hindi", () => {
    assert.equal(reportTopic("How much did I earn last month?"), "income");
    assert.equal(reportTopic("Who pays late?"), "late");
    assert.equal(reportTopic("What is my taxable rent this year?"), "tax");
    assert.equal(reportTopic("TDS for FY?"), "tax");
    assert.equal(reportTopic("kitna kharcha hua repairs pe"), "expenses");
    assert.equal(reportTopic("कौन सा फ्लैट खाली है"), "occupancy");
    assert.equal(reportTopic("munafa kitna"), "profit");
    assert.equal(reportTopic("How am I doing?"), "overview");
  });

  test("report periods: financial year, last month, a named month, or the last 12 months", () => {
    const today = "2026-11-30";
    assert.deepEqual(reportPeriod("income this year", today), { kind: "fy" });
    assert.deepEqual(reportPeriod("expenses last month", today), {
      kind: "lastMonth",
    });
    assert.deepEqual(reportPeriod("rent in October", today), {
      kind: "month",
      month: "2026-10",
    });
    assert.deepEqual(reportPeriod("rent in dec", today), {
      kind: "month",
      month: "2025-12",
    });
    assert.deepEqual(reportPeriod("what may I claim", today), { kind: "year" });
    assert.deepEqual(reportPeriod("spent in may", today), {
      kind: "month",
      month: "2026-05",
    });
  });

  const facts: ReportFacts = {
    period: "FY 2026–27",
    scope: "All properties",
    income: 3_60_000,
    expenses: 45_000,
    profit: 3_15_000,
    billed: 4_00_000,
    collected: 3_60_000,
    collectionRate: 90,
    occupancy: 95,
    units: 4,
    topCategories: [{ category: "Repairs", amount: 30_000 }],
    latePayers: [{ name: "Ravi Kumar", lateMonths: 3, months: 8, avgDaysLate: 9 }],
    vacancy: [{ unit: "B-2", vacantMonths: 1 }],
    tax: {
      rentReceived: 3_60_000,
      municipalTax: 6_000,
      standardDeduction: 1_06_200,
      taxable: 2_47_800,
    },
    tds: [],
    months: [{ month: "2026-04", income: 45_000, expenses: 5_000 }],
  };

  test("report templates answer from the numbers", () => {
    assert.equal(reportAnswerTemplate(facts, "profit", "en"), "FY 2026–27: income ₹3,60,000 less expenses ₹45,000 leaves a profit of ₹3,15,000.");
    assert.match(reportAnswerTemplate(facts, "late", "en"), /Ravi Kumar \(3 of 8 months\)/);
    assert.match(reportAnswerTemplate(facts, "tax", "en"), /about ₹2,47,800\. Check with your CA\.$/);
    assert.match(reportAnswerTemplate(facts, "expenses", "hi"), /Repairs पर: ₹30,000/);
  });

  test("an AI report answer may only quote numbers from the facts", () => {
    assert.equal(acceptReportAnswer("**You earned ₹3,60,000** in FY 2026–27.", facts, "en"), "You earned ₹3,60,000 in FY 2026–27.");
    assert.equal(acceptReportAnswer("You earned ₹3,70,000 in FY 2026–27.", facts, "en"), null);
    assert.equal(acceptReportAnswer("See https://example.com for ₹3,60,000.", facts, "en"), null);
    assert.equal(acceptReportAnswer("You earned ₹3,60,000.", facts, "hi"), null);
  });
});

describe("insights", () => {
  let nextId = 1;
  function pay(amount: number, paidOn: string, status = "confirmed"): Payment {
    return {
      id: nextId++,
      amount,
      method: "upi",
      utr: "",
      status,
      paidOn,
      note: "",
      createdAt: `${paidOn}T10:00:00Z`,
    };
  }
  function row(p: Partial<LedgerRow> & { month: string }): LedgerRow {
    const amount = p.amount ?? 10_000;
    const payments = p.payments ?? [];
    const paid = payments.filter((x) => x.status === "confirmed").reduce((s, x) => s + x.amount, 0);
    const pending = payments.filter((x) => x.status === "pending").reduce((s, x) => s + x.amount, 0);
    const balance = Math.max(0, amount - paid);
    return {
      id: nextId++,
      amount,
      dueDate: `${p.month}-05`,
      status: balance <= 0 ? "paid" : paid > 0 ? "partial" : "due",
      paid,
      pending,
      balance,
      overdue: false,
      tenancyId: 1,
      tenantId: 1,
      tenantName: "Ravi Kumar",
      tenantPhone: "9876543210",
      unitId: 1,
      unitLabel: "A-101",
      propertyId: 1,
      propertyName: "Green View",
      ...p,
      payments,
    };
  }

  test("date helpers: day counts, the previous month and ordinals", () => {
    assert.equal(daysBetween("2026-11-01", "2026-11-05"), 4);
    assert.equal(daysBetween("2026-11-05", "2026-11-01"), -4);
    assert.equal(prevMonth("2026-01"), "2025-12");
    assert.equal(prevMonth("2026-11"), "2026-10");
    assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal), [
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "23rd",
      "101st",
      "111th",
    ]);
  });

  test("daysLate: paid months count from the last confirmed payment, open months from today", () => {
    const paidLate = row({
      month: "2026-09",
      payments: [pay(4000, "2026-09-03"), pay(6000, "2026-09-15")],
    });
    assert.equal(daysLate(paidLate, "2026-11-20"), 10);
    const paidEarly = row({
      month: "2026-10",
      payments: [pay(10_000, "2026-10-02")],
    });
    assert.equal(daysLate(paidEarly, "2026-11-20"), -3);
    const open = row({ month: "2026-11" });
    assert.equal(daysLate(open, "2026-11-12"), 7);
    assert.equal(daysLate(open, "2026-11-04"), null, "not due yet");
    assert.equal(daysLate(row({ month: "2026-11", amount: 0 }), "2026-11-12"), null, "nothing to pay");
    const rejected = row({
      month: "2026-08",
      payments: [pay(10_000, "2026-08-01", "rejected")],
    });
    assert.equal(daysLate(rejected, "2026-08-10"), 5);
  });

  test("tenantHistory looks at up to six earlier months and finds the usual pay day", () => {
    const rows = [
      row({ month: "2026-04", payments: [pay(10_000, "2026-04-04")] }),
      row({ month: "2026-05", payments: [pay(10_000, "2026-05-20")] }),
      row({ month: "2026-06", payments: [pay(10_000, "2026-06-05")] }),
      row({ month: "2026-07", payments: [pay(10_000, "2026-07-15")] }),
      row({ month: "2026-08", payments: [pay(10_000, "2026-08-06")] }),
      row({ month: "2026-09", payments: [pay(10_000, "2026-09-05")] }),
      row({ month: "2026-10", payments: [pay(10_000, "2026-10-05")] }),
      row({ month: "2026-11" }),
      row({
        month: "2026-10",
        tenancyId: 2,
        payments: [pay(10_000, "2026-10-30")],
      }),
    ];
    const h = tenantHistory(rows, 1, "2026-11", "2026-11-02");
    assert.equal(h.months, 6, "April falls outside the six-month window");
    assert.equal(h.paidInFull, 6);
    assert.equal(h.late, 2);
    assert.equal(h.avgLate, 13);
    assert.equal(h.usualDay, 6);
    assert.deepEqual(tenantHistory(rows, 3, "2026-11", "2026-11-02"), {
      months: 0,
      paidInFull: 0,
      late: 0,
      avgLate: 0,
      usualDay: null,
    });
  });

  test("no rent this month means no cards", () => {
    assert.deepEqual(buildInsights([row({ month: "2026-10" })], "2026-11", "2026-11-03"), []);
  });

  test("rent due tomorrow gets a heads-up card with the usual pay day", () => {
    const rows = [
      row({ month: "2026-09", payments: [pay(10_000, "2026-09-04")] }),
      row({ month: "2026-10", payments: [pay(10_000, "2026-10-04")] }),
      row({ month: "2026-11" }),
    ];
    const cards = buildInsights(rows, "2026-11", "2026-11-04");
    const soon = cards.find((c) => c.kind === "dueSoon");
    assert.ok(soon);
    assert.equal(soon.title, "{name}'s rent is due tomorrow");
    assert.deepEqual(soon.titleVars, { name: "Ravi", n: 1 });
    assert.equal(soon.textVars?.day, "4th");
    assert.equal(soon.rows?.length, 1);
    assert.match(soon.id, /^dueSoon:2026-11:/);
  });

  test("several rents due soon are counted, and a claimed payment is left out", () => {
    const rows = [
      row({
        month: "2026-11",
        tenancyId: 1,
        tenantName: "Ravi Kumar",
        dueDate: "2026-11-05",
      }),
      row({
        month: "2026-11",
        tenancyId: 2,
        tenantName: "Asha Rao",
        dueDate: "2026-11-06",
      }),
      row({
        month: "2026-11",
        tenancyId: 3,
        tenantName: "Meera",
        dueDate: "2026-11-05",
        payments: [pay(10_000, "2026-11-03", "pending")],
      }),
      row({
        month: "2026-11",
        tenancyId: 4,
        tenantName: "Farhan",
        dueDate: "2026-11-20",
      }),
    ];
    const soon = buildInsights(rows, "2026-11", "2026-11-03").find((c) => c.kind === "dueSoon");
    assert.ok(soon);
    assert.equal(soon.title, "{n} rents due in the next 3 days");
    assert.deepEqual(soon.titleVars, { n: 2 });
    assert.equal(soon.textVars?.amount, "₹20,000");
  });

  test("a tenant late twice in recent months who still owes gets a 'often pays late' card", () => {
    const rows = [
      row({ month: "2026-08", payments: [pay(10_000, "2026-08-20")] }),
      row({ month: "2026-09", payments: [pay(10_000, "2026-09-04")] }),
      row({ month: "2026-10", payments: [pay(10_000, "2026-10-25")] }),
      row({ month: "2026-11", overdue: true }),
    ];
    const late = buildInsights(rows, "2026-11", "2026-11-12").find((c) => c.kind === "late");
    assert.ok(late);
    assert.equal(late.title, "{name} often pays late");
    assert.deepEqual(late.textVars, { late: 2, months: 3, days: 18 });
    assert.equal(late.to, "/tenants/1");
  });

  test("everything paid shows the celebration instead of a forecast", () => {
    const rows = [
      row({
        month: "2026-11",
        tenancyId: 1,
        payments: [pay(10_000, "2026-11-02")],
      }),
      row({
        month: "2026-11",
        tenancyId: 2,
        payments: [pay(10_000, "2026-11-03")],
      }),
    ];
    const cards = buildInsights(rows, "2026-11", "2026-11-10");
    assert.ok(cards.some((c) => c.kind === "allPaid" && c.textVars?.n === 2));
    assert.ok(!cards.some((c) => c.kind === "forecast"));
  });

  test("the forecast stays between what is in and what is due, rounded to ₹100", () => {
    const rows = [
      row({
        month: "2026-10",
        tenancyId: 1,
        payments: [pay(10_000, "2026-10-05")],
      }),
      row({ month: "2026-10", tenancyId: 2 }),
      row({
        month: "2026-11",
        tenancyId: 1,
        payments: [pay(10_000, "2026-11-04")],
      }),
      row({ month: "2026-11", tenancyId: 2, tenantName: "Asha Rao" }),
    ];
    const f = buildInsights(rows, "2026-11", "2026-11-20").find((c) => c.kind === "forecast");
    assert.ok(f?.meter);
    assert.equal(f.meter.now, 0.5);
    assert.ok(f.meter.expected > 0.5 && f.meter.expected < 1, `expected ${f.meter.expected}`);
    const expected = Number(String(f.titleVars?.expected).replace(/[₹,]/g, ""));
    assert.equal(expected % 100, 0);
    assert.equal(f.titleVars?.due, "₹20,000");
    assert.equal(f.text, "1 tenant still to pay. Forecast from how each tenant paid in recent months.");
  });

  test("part-paid rent and pace against last month", () => {
    const rows = [
      row({
        month: "2026-10",
        tenancyId: 1,
        payments: [pay(10_000, "2026-10-04")],
      }),
      row({
        month: "2026-10",
        tenancyId: 2,
        payments: [pay(10_000, "2026-10-05")],
      }),
      row({
        month: "2026-11",
        tenancyId: 1,
        payments: [pay(4_000, "2026-11-04")],
      }),
      row({ month: "2026-11", tenancyId: 2, tenantName: "Asha Rao" }),
    ];
    const cards = buildInsights(rows, "2026-11", "2026-11-10", 10);
    const partial = cards.find((c) => c.kind === "partial");
    assert.ok(partial);
    assert.equal(partial.textVars?.amount, "₹6,000");
    const pace = cards.find((c) => c.kind === "pace");
    assert.ok(pace);
    assert.equal(pace.title, "Collections are behind last month");
    assert.deepEqual(pace.textVars, { pts: 80 });
    assert.equal(pace.to, "/rent?view=overdue");
  });

  test("the card list is capped and every card text has its placeholders filled", () => {
    const rows = [
      row({
        month: "2026-10",
        tenancyId: 1,
        payments: [pay(10_000, "2026-10-04")],
      }),
      row({
        month: "2026-11",
        tenancyId: 1,
        payments: [pay(4_000, "2026-11-04")],
      }),
      row({
        month: "2026-11",
        tenancyId: 2,
        dueDate: "2026-11-11",
        tenantName: "Asha Rao",
      }),
    ];
    const all = buildInsights(rows, "2026-11", "2026-11-10", 10);
    assert.ok(all.length >= 3);
    assert.equal(buildInsights(rows, "2026-11", "2026-11-10", 2).length, 2);
    for (const c of all) {
      for (const [text, vars] of [
        [c.title, c.titleVars],
        [c.text, c.textVars],
      ] as const) {
        for (const m of text.matchAll(/\{(\w+)\}/g)) assert.ok(vars && m[1] in vars, `${c.kind}: {${m[1]}} has no value`);
      }
    }
  });
});

describe("intent", () => {
  test("amounts: plain, grouped, rupee sign, thousands and lakhs", () => {
    assert.equal(parseAmount("12000"), 12000);
    assert.equal(parseAmount("12,000"), 12000);
    assert.equal(parseAmount("1,25,000"), 125000);
    assert.equal(parseAmount("₹8500"), 8500);
    assert.equal(parseAmount("12k"), 12000);
    assert.equal(parseAmount("1.5k"), 1500);
    assert.equal(parseAmount("1L"), 100000);
    assert.equal(parseAmount("2lakh"), 200000);
    for (const bad of ["ravi", "0", "-500", "12kk", "", "1e5", "999999999"]) assert.equal(parseAmount(bad), null, bad);
  });

  test("English commands in either order", () => {
    assert.deepEqual(parseIntent("call ravi"), {
      verb: "call",
      name: "ravi",
      amount: null,
    });
    assert.deepEqual(parseIntent("Ravi call"), {
      verb: "call",
      name: "ravi",
      amount: null,
    });
    assert.deepEqual(parseIntent("whatsapp Asha Rao"), {
      verb: "whatsapp",
      name: "asha rao",
      amount: null,
    });
    assert.deepEqual(parseIntent("remind asha please"), {
      verb: "remind",
      name: "asha",
      amount: null,
    });
    assert.deepEqual(parseIntent("paid 12000 ravi"), {
      verb: "record",
      name: "ravi",
      amount: 12000,
    });
    assert.deepEqual(parseIntent("received ₹ 9,500 rent from Meera"), {
      verb: "record",
      name: "meera",
      amount: 9500,
    });
    assert.deepEqual(parseIntent("promise ravi"), {
      verb: "promise",
      name: "ravi",
      amount: null,
    });
    assert.deepEqual(parseIntent("later Asha"), {
      verb: "snooze",
      name: "asha",
      amount: null,
    });
  });

  test("Hindi and Hinglish commands", () => {
    assert.deepEqual(parseIntent("ravi ko call karo"), {
      verb: "call",
      name: "ravi",
      amount: null,
    });
    assert.deepEqual(parseIntent("asha ko yaad dilao"), {
      verb: "remind",
      name: "asha",
      amount: null,
    });
    assert.deepEqual(parseIntent("ravi ka vaada"), {
      verb: "promise",
      name: "ravi",
      amount: null,
    });
    assert.deepEqual(parseIntent("रवि को कॉल करो"), {
      verb: "call",
      name: "रवि",
      amount: null,
    });
    assert.deepEqual(parseIntent("रवि से 12000 मिले"), {
      verb: "record",
      name: "रवि",
      amount: 12000,
    });
    assert.deepEqual(parseIntent("ravi 12k jama"), {
      verb: "record",
      name: "ravi",
      amount: 12000,
    });
  });

  test("a name with an amount and no verb means a payment came in", () => {
    assert.deepEqual(parseIntent("ravi 12000"), {
      verb: "record",
      name: "ravi",
      amount: 12000,
    });
    assert.deepEqual(parseIntent("call ravi 12000"), {
      verb: "call",
      name: "ravi",
      amount: null,
    });
  });

  test("anything that is not a command is left to the normal search", () => {
    for (const q of ["", "ravi", "call", "call please", "12000", "green view a-101"]) assert.equal(parseIntent(q), null, q);
  });

  test("matchPeople ranks the start of the full name above a later word, above anywhere", () => {
    const people = [
      { fullName: "Asha Ravindran" },
      { fullName: "Ravi Kumar" },
      { fullName: "Suravi Das" },
      { fullName: "Meera & Ravi Iyer" },
      { fullName: "Tenzin Dorjee" },
    ];
    assert.deepEqual(
      matchPeople("ravi", people, 5).map((p) => p.fullName),
      ["Ravi Kumar", "Asha Ravindran", "Meera & Ravi Iyer", "Suravi Das"],
    );
    assert.equal(matchPeople("ravi", people).length, 3, "three by default");
    assert.deepEqual(matchPeople("zzz", people), []);
    assert.deepEqual(
      matchPeople("TEN", people).map((p) => p.fullName),
      ["Tenzin Dorjee"],
    );
  });
});

describe("dependencies", () => {
  const root = join(import.meta.dirname, "../..");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})]);
  const builtins = new Set(builtinModules);

  const SOURCE_DIRS = ["src", "server", "functions", "cron", "shared", "tests"];
  const SOURCE_FILES = ["vite.config.ts", "drizzle/drizzle.config.ts", "index.html"];
  const EXTENSIONS = new Set([".ts", ".tsx", ".js", ".mjs", ".css", ".html"]);

  function* walk(dir: string): Generator<string> {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) yield* walk(path);
      else if (EXTENSIONS.has(extname(name))) yield path;
    }
  }

  function specifiers(text: string): string[] {
    const found: string[] = [];
    const patterns = [
      /^\s*(?:import|export)\s[^'"`;]*?\sfrom\s*["']([^"']+)["']/gm,
      /^\s*import\s*["']([^"']+)["']/gm,
      /\bimport\(\s*["']([^"']+)["']\s*\)/g,
      /\brequire\(\s*["']([^"']+)["']\s*\)/g,
      /^\s*@import\s+(?:url\()?["']([^"']+)["']/gm,
    ];
    for (const re of patterns) for (const m of text.matchAll(re)) found.push(m[1]);
    return found;
  }

  function packageOf(spec: string): string | null {
    if (spec.startsWith(".") || spec.startsWith("/") || spec.startsWith("#")) return null;
    if (/^(node|virtual|data|https?):/.test(spec)) return null;
    const parts = spec.split("/");
    const name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
    return builtins.has(name) ? null : name;
  }

  test("every imported package is declared in package.json", () => {
    const files = [...SOURCE_DIRS.flatMap((d) => [...walk(join(root, d))]), ...SOURCE_FILES.map((f) => join(root, f))];
    const missing = new Map<string, string>();
    for (const file of files) {
      if (file === import.meta.filename) continue;
      for (const spec of specifiers(readFileSync(file, "utf8"))) {
        const name = packageOf(spec);
        if (name && !declared.has(name) && !missing.has(name)) missing.set(name, file.slice(root.length + 1));
      }
    }
    assert.deepEqual(
      [...missing].map(([name, file]) => `${name} (imported in ${file})`),
      [],
      "add these to package.json: npm install <name>",
    );
  });

  test("the scanner sees the imports it is meant to see", () => {
    assert.deepEqual(specifiers(`import a from "x";\nimport "y";\nconst z = await import("w");\n@import "q";`), ["x", "y", "w", "q"]);
    assert.deepEqual(specifiers(`@import "@fontsource-variable/inter/wght.css";`), ["@fontsource-variable/inter/wght.css"]);
    assert.equal(packageOf("@fontsource-variable/inter/wght.css"), "@fontsource-variable/inter");
    assert.equal(packageOf("node:fs"), null);
    assert.equal(packageOf("fs/promises"), null);
    assert.equal(packageOf("./local.ts"), null);
  });
});

describe("launch", () => {
  function memoryStore(): Store & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    };
  }

  const me = {
    user: { id: "u1", email: "a@example.com", name: "A" },
    profile: { role: "owner" },
  };
  const NOW = Date.UTC(2026, 10, 24);
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;

  test("a remembered account comes back, and only while it is fresh", () => {
    const s = memoryStore();
    assert.equal(readMe(s, NOW), null);
    writeMe(s, me, NOW);
    assert.deepEqual(readMe(s, NOW + 1000), me);
    assert.deepEqual(readMe(s, NOW + MAX_AGE_MS), me);
    assert.equal(readMe(s, NOW + MAX_AGE_MS + 1), null);
  });

  test("the remembered session lasts as long as a sign-in does", () => {
    const auth = readFileSync(new URL("../../server/core/auth.ts", import.meta.url), "utf8");
    const days = Number(auth.match(/const SESSION_DAYS = (\d+);/)?.[1]);
    assert.equal(days, 30);
    assert.equal(MAX_AGE_MS, days * DAY);
  });

  test("after a few days away the app still opens into the last screens", () => {
    const s = memoryStore();
    writeMe(s, me, NOW);
    writeData(s, "u1", { "/api/dashboard": { due: 100 } }, NOW);
    const later = NOW + 3 * DAY;
    assert.deepEqual(readMe(s, later), me);
    assert.deepEqual(readData(s, "u1", later), {
      "/api/dashboard": { due: 100 },
    });
    assert.equal(readMe(s, NOW + 31 * DAY), null);
    assert.deepEqual(readData(s, "u1", NOW + 31 * DAY), {});
  });

  test("figures from more than an hour ago count as old", () => {
    assert.equal(isOld(NOW, NOW + OLD_AFTER_MS), false);
    assert.equal(isOld(NOW, NOW + OLD_AFTER_MS + 1), true);
    assert.equal(isOld(NOW - 3 * DAY, NOW), true);
  });

  test("each reply keeps the time it was fetched, not the time the snapshot was saved", () => {
    const s = memoryStore();
    writeData(s, "u1", { "/api/dashboard": { n: 2 }, "/api/tenants": [1] }, NOW, {
      "/api/tenants": NOW - 5 * DAY,
    });
    const snap = readSnapshot(s, "u1", NOW + HOUR);
    assert.deepEqual(snap?.data, {
      "/api/dashboard": { n: 2 },
      "/api/tenants": [1],
    });
    assert.deepEqual(snap?.times, {
      "/api/dashboard": NOW,
      "/api/tenants": NOW - 5 * DAY,
    });
    assert.deepEqual(Object.keys(readSnapshot(s, "u1", NOW + 26 * DAY)?.data ?? {}), ["/api/dashboard"]);
  });

  test("a snapshot saved before per-reply times existed is read with the save time", () => {
    const s = memoryStore();
    s.setItem("pos.launch.data.v1", JSON.stringify({ at: NOW, uid: "u1", value: { "/api/ledger": 2 } }));
    assert.deepEqual(readSnapshot(s, "u1", NOW + DAY), {
      data: { "/api/ledger": 2 },
      times: { "/api/ledger": NOW },
    });
    assert.equal(readSnapshot(s, "u2", NOW), null);
  });

  test("damaged or mismatched records are ignored instead of throwing", () => {
    const s = memoryStore();
    s.setItem("pos.launch.me.v1", "{not json");
    assert.equal(readMe(s, NOW), null);
    s.setItem("pos.launch.me.v1", JSON.stringify({ at: NOW, uid: "someone-else", value: me }));
    assert.equal(readMe(s, NOW), null);
    s.setItem("pos.launch.me.v1", JSON.stringify({ at: "yesterday", uid: "u1", value: me }));
    assert.equal(readMe(s, NOW), null);
  });

  test("remembered screens are only handed to the person they belong to", () => {
    const s = memoryStore();
    writeData(s, "u1", { "/api/dashboard": { due: 100 } }, NOW);
    assert.deepEqual(readData(s, "u1", NOW), { "/api/dashboard": { due: 100 } });
    assert.deepEqual(readData(s, "u2", NOW), {});
    assert.deepEqual(readData(s, "u1", NOW + MAX_AGE_MS + 1), {});
  });

  test("only the known endpoints are stored", () => {
    const s = memoryStore();
    writeData(
      s,
      "u1",
      {
        "/api/dashboard": { ok: 1 },
        "/api/tenants/7": { secret: 1 },
        "/api/photos/x": "signed",
      },
      NOW,
    );
    assert.deepEqual(Object.keys(readData(s, "u1", NOW)), ["/api/dashboard"]);
    s.setItem(
      "pos.launch.data.v1",
      JSON.stringify({
        at: NOW,
        uid: "u1",
        value: { "/api/anything": 1, "/api/ledger": 2 },
      }),
    );
    assert.deepEqual(readData(s, "u1", NOW), { "/api/ledger": 2 });
  });

  test("an oversized snapshot is skipped and the old one is dropped", () => {
    const s = memoryStore();
    assert.equal(writeData(s, "u1", { "/api/dashboard": { n: 1 } }, NOW), true);
    assert.equal(writeData(s, "u1", { "/api/ledger": "x".repeat(MAX_CHARS) }, NOW), false);
    assert.deepEqual(readData(s, "u1", NOW), {});
  });

  test("the meter and expense screens are dropped first when the snapshot would be too big", () => {
    const s = memoryStore();
    const big = "x".repeat(MAX_CHARS);
    assert.equal(writeData(s, "u1", { "/api/dashboard": { n: 1 }, "/api/meters": big }, NOW), true);
    assert.deepEqual(readData(s, "u1", NOW), { "/api/dashboard": { n: 1 } });
    assert.equal(writeData(s, "u1", { "/api/dashboard": { n: 2 }, "/api/expenses": { rows: [] } }, NOW), true);
    assert.deepEqual(readData(s, "u1", NOW), {
      "/api/dashboard": { n: 2 },
      "/api/expenses": { rows: [] },
    });
  });

  test("signing out forgets the account and the screens", () => {
    const s = memoryStore();
    writeMe(s, me, NOW);
    writeData(s, "u1", { "/api/dashboard": { due: 1 } }, NOW);
    clearLaunch(s);
    assert.equal(readMe(s, NOW), null);
    assert.deepEqual(readData(s, "u1", NOW), {});
    assert.equal(s.map.size, 0);
  });

  test("auth links take the normal sign-in path", () => {
    assert.equal(hasAuthParams("", ""), false);
    assert.equal(hasAuthParams("", "?new=1"), false);
    assert.equal(hasAuthParams("#/", "?view=overdue"), false);
    assert.equal(hasAuthParams("#access_token=abc&type=recovery", ""), true);
    assert.equal(hasAuthParams("", "?code=abc123"), true);
    assert.equal(hasAuthParams("#error=access_denied&error_description=expired", ""), true);
    assert.equal(hasAuthParams("", "?type=signup"), true);
  });

  function storage(answer: boolean | Error, persisted = false) {
    const calls = { persist: 0 };
    const api: PersistApi = {
      persisted: async () => persisted,
      persist: async () => {
        calls.persist++;
        if (answer instanceof Error) throw answer;
        return answer;
      },
    };
    return { api, calls };
  }

  test("persistent storage is asked for once, and a refusal in the browser is respected for a week", async () => {
    const s = memoryStore();
    const no = storage(false);
    assert.equal(await keepStorage(no.api, s, false, NOW), false);
    assert.equal(await keepStorage(no.api, s, false, NOW + DAY), false);
    assert.equal(no.calls.persist, 1);
    assert.equal(await keepStorage(no.api, s, false, NOW + PERSIST_RETRY_MS + 1), false);
    assert.equal(no.calls.persist, 2);
  });

  test("the installed app asks on every launch until storage is kept, then stops asking", async () => {
    const s = memoryStore();
    const no = storage(false);
    await keepStorage(no.api, s, true, NOW);
    await keepStorage(no.api, s, true, NOW + HOUR);
    assert.equal(no.calls.persist, 2);
    const yes = storage(true);
    assert.equal(await keepStorage(yes.api, s, true, NOW + 2 * HOUR), true);
    const kept = storage(true, true);
    assert.equal(await keepStorage(kept.api, s, true, NOW + 3 * HOUR), true);
    assert.equal(kept.calls.persist, 0);
  });

  test("browsers without persistent storage, or that throw, never break the launch", async () => {
    const s = memoryStore();
    assert.equal(await keepStorage(undefined, s, true, NOW), false);
    assert.equal(await keepStorage({}, s, true, NOW), false);
    assert.equal(await keepStorage(storage(new Error("SecurityError")).api, s, true, NOW), false);
  });
});

describe("local-auth", () => {
  let dir: string;
  let auth: ReturnType<typeof createLocalAuth>;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "pos-local-auth-"));
    auth = createLocalAuth({ dir, jwtSecret: "jwt", serviceKey: "service", anonKey: "anon" });
  });
  after(() => rm(dir, { recursive: true, force: true }));

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await auth.handle(
      new Request(`http://x/_supabase${path}`, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    return { status: res.status, body: res.status === 204 ? null : ((await res.json()) as any) };
  };

  test("local sign-up, sign-in, user lookup and refresh work; wrong and forged credentials do not", async () => {
    const up = await call("POST", "/auth/v1/signup", { email: "A@Example.com", password: "long-enough-1", data: { name: "Asha" } });
    assert.equal(up.status, 200);
    assert.equal(up.body.user.email, "a@example.com");
    assert.equal(up.body.user.user_metadata.name, "Asha");

    assert.equal((await call("POST", "/auth/v1/signup", { email: "a@example.com", password: "long-enough-1" })).status, 422);
    assert.equal((await call("POST", "/auth/v1/signup", { email: "b@example.com", password: "short" })).status, 422);
    assert.equal((await call("POST", "/auth/v1/token?grant_type=password", { email: "a@example.com", password: "nope-nope-1" })).status, 400);

    const login = await call("POST", "/auth/v1/token?grant_type=password", { email: "a@example.com", password: "long-enough-1" });
    assert.equal(login.status, 200);
    const token = login.body.access_token as string;
    assert.equal((await call("GET", "/auth/v1/user", undefined, { authorization: `Bearer ${token}` })).body.email, "a@example.com");
    assert.equal((await call("GET", "/auth/v1/user", undefined, { authorization: `Bearer ${token.slice(0, -2)}xx` })).status, 401);
    assert.equal((await call("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: login.body.refresh_token })).status, 200);
  });

  test("changing the password revokes old refresh tokens and recovery links", async () => {
    const login = await call("POST", "/auth/v1/token?grant_type=password", { email: "a@example.com", password: "long-enough-1" });
    const link = await call("POST", "/auth/v1/admin/generate_link", { type: "recovery", email: "a@example.com" }, { apikey: "service" });
    assert.equal(link.status, 200);
    assert.equal((await call("POST", "/auth/v1/admin/generate_link", { type: "recovery", email: "a@example.com" }, { apikey: "wrong" })).status, 401);

    const put = await call("PUT", "/auth/v1/user", { password: "brand-new-pass-2" }, { authorization: `Bearer ${login.body.access_token}` });
    assert.equal(put.status, 200);
    assert.equal((await call("POST", "/auth/v1/token?grant_type=refresh_token", { refresh_token: login.body.refresh_token })).status, 400);
    assert.equal((await call("POST", "/auth/v1/verify", { type: "recovery", token_hash: link.body.hashed_token })).status, 403);
    assert.equal((await call("POST", "/auth/v1/token?grant_type=password", { email: "a@example.com", password: "brand-new-pass-2" })).status, 200);
  });
});

describe("preview", () => {
  const root = join(import.meta.dirname, "../..");

  function headersRule(path: string): Record<string, string> {
    const out: Record<string, string> = {};
    let inBlock = false;
    for (const line of readFileSync(join(root, "public/_headers"), "utf8").split(/\r?\n/)) {
      if (!line.trim() || line.trimStart().startsWith("#")) continue;
      if (!/^\s/.test(line)) {
        inBlock = line.trim() === path;
        continue;
      }
      if (!inBlock) continue;
      const i = line.indexOf(":");
      out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
    assert.ok(Object.keys(out).length, `no ${path} block`);
    return out;
  }

  const functionRoutes = (): string[] => JSON.parse(readFileSync(join(root, "public/_routes.json"), "utf8")).include;

  test("page security headers match the /* block in public/_headers", () => {
    assert.deepEqual(headersRule("/*"), PAGE_HEADERS);
  });

  test("every preview path and the API reach Functions (public/_routes.json)", () => {
    const patterns = functionRoutes().map((p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`));
    const runsFunctions = (p: string) => patterns.some((r) => r.test(p));
    for (const p of ["/", "/join/abc", "/verify/1a-AbcD12", "/u/xyz", "/u/xyz/", "/pay/1a-AbcD12", "/api/me", "/api/cron/daily"])
      assert.ok(runsFunctions(p), p);
    for (const p of ["/assets/index.js", "/settings", "/join", "/img/og.jpg", "/sw.js"]) assert.ok(!runsFunctions(p), p);
  });

  test("only the app root and single-segment join, verify, unit and pay links get a preview", () => {
    for (const p of ["/", "/join/abcdefgh123", "/verify/1a-AbcD12", "/u/xyz", "/u/xyz/", "/pay/1a-AbcD12"]) assert.ok(isPreviewPath(p), p);
    for (const p of ["/api/me", "/join", "/join/", "/join/a/b", "/settings", "/verify", "/pay", "/pay/a/b"]) assert.ok(!isPreviewPath(p), p);
  });

  test("the app root and unit links never need the database", async () => {
    assert.deepEqual(await previewFor("/"), APP_PREVIEW);
    assert.deepEqual(await previewFor("/settings"), APP_PREVIEW);
    const unit = await previewFor("/u/some-code");
    assert.match(unit.title, /Unit QR code/);
    assert.equal(unit.image, SHARE_IMAGES.app);
  });

  test("a broken percent-encoding falls back to the app card instead of throwing", async () => {
    assert.deepEqual(await previewFor("/join/%E0%A4"), APP_PREVIEW);
  });

  test("the tags are replaced once, escaped and made absolute", () => {
    const html = readFileSync(join(root, "index.html"), "utf8");
    const out = applyPreview(
      html,
      {
        title: `Asha & "Co" <invite>`,
        description: "x".repeat(300),
        image: "/img/og-invite.jpg",
        imageAlt: "Card",
      },
      "https://pos.example.in",
      "https://pos.example.in/join/abc",
    );
    assert.equal(out.match(/<title>/g)?.length, 1);
    assert.equal(out.match(/property="og:title"/g)?.length, 1);
    assert.equal(out.match(/property="og:image"/g)?.length, 1);
    assert.equal(out.match(/name="description"/g)?.length, 1);
    assert.match(out, /<title>Asha &amp; &quot;Co&quot; &lt;invite&gt;<\/title>/);
    assert.match(out, /property="og:image" content="https:\/\/pos\.example\.in\/img\/og-invite\.jpg"/);
    assert.match(out, /property="og:image:secure_url"/);
    assert.match(out, /property="og:url" content="https:\/\/pos\.example\.in\/join\/abc"/);
    const description = /name="description" content="([^"]*)"/.exec(out)?.[1] ?? "";
    assert.ok(description.length <= 240 && description.endsWith("…"));
    assert.match(out, /<script type="module" src="\/src\/main\.tsx"><\/script>/);
    assert.match(out, /class="splash"/);
  });

  test("an http origin gets no og:image:secure_url tag", () => {
    const out = applyPreview("<html><head></head></html>", APP_PREVIEW, "http://localhost:8787", "http://localhost:8787/");
    assert.doesNotMatch(out, /secure_url/);
    assert.match(out, /content="http:\/\/localhost:8787\/img\/og\.jpg"/);
  });
});

describe("push-endpoint", () => {
  test("accepts the endpoints real browsers produce", () => {
    for (const url of [
      "https://fcm.googleapis.com/fcm/send/abc:APA91b",
      "https://fcm.googleapis.com/wp/abc",
      "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
      "https://wns2-pn1p.notify.windows.com/w/?token=abc",
      "https://web.push.apple.com/QGxyz",
    ])
      assert.equal(isPushEndpoint(url), true, url);
  });

  test("rejects anything that is not https on a known push service", () => {
    for (const url of [
      "http://fcm.googleapis.com/fcm/send/abc",
      "https://example.com/push",
      "https://evil.com/fcm.googleapis.com",
      "https://fcm.googleapis.com.evil.com/x",
      "https://notfcm.googleapis.com.example/x",
      "https://evilnotify.windows.com/x",
      "https://user:pass@fcm.googleapis.com/x",
      "https://fcm.googleapis.com:8443/x",
      "https://127.0.0.1/x",
      "https://localhost/x",
      "https://[::1]/x",
      "javascript:alert(1)",
      "not a url",
      "",
    ])
      assert.equal(isPushEndpoint(url), false, url);
  });
});

describe("spring", () => {
  (globalThis as { CSS?: unknown }).CSS = { supports: () => true };

  const FRAME = 1000 / 60;
  const points = (easing: string) => easing.slice("linear(".length, -1).split(", ").map(Number);

  test("spring() returns a linear() easing that starts at 0 and ends at rest", () => {
    const s = spring("snappy", 0);
    assert.match(s.easing, /^linear\(0, .*, 1\)$/);
    const p = points(s.easing);
    assert.ok(p.every(Number.isFinite));
    assert.equal(p[0], 0);
    assert.equal(p.at(-1), 1);
  });

  test("duration matches the evenly spaced sample points", () => {
    for (const preset of ["snappy", "bouncy", "gentle", "glide"] as const) {
      const s = spring(preset, 3);
      const p = points(s.easing);
      assert.equal(s.duration, Math.round((p.length - 1) * FRAME), preset);
    }
  });

  test("presets overshoot as designed", () => {
    const max = (preset: Parameters<typeof spring>[0]) => Math.max(...points(spring(preset, 0).easing));
    assert.ok(max("bouncy") > 1.03 && max("bouncy") < 1.1, `bouncy ${max("bouncy")}`);
    assert.ok(max("snappy") < 1.01, `snappy ${max("snappy")}`);
    assert.ok(max("glide") <= 1.001, `glide ${max("glide")}`);
  });

  test("release velocity carries into the first frame", () => {
    const first = (v: number) => points(spring("snappy", v).easing)[1];
    assert.ok(first(8) > first(2));
    assert.ok(first(2) > first(0));
    assert.ok(Math.min(...points(spring("gentle", -3).easing)) < 0);
  });

  test("velocity is clamped and invalid input falls back to rest", () => {
    assert.deepEqual(spring("snappy", 1000), spring("snappy", 24));
    assert.deepEqual(spring("snappy", Number.NaN), spring("snappy", 0));
    assert.deepEqual(springTo(0, 100, Number.NaN), spring("snappy", 0));
  });

  test("springTo() normalises px/ms velocity by the distance", () => {
    assert.deepEqual(springTo(0, 100, 0.5, "bouncy"), spring("bouncy", 5));
    assert.deepEqual(springTo(100, 0, -0.5, "bouncy"), spring("bouncy", 5));
    assert.deepEqual(springTo(50, 50.2, 3), spring("snappy", 0));
  });

  test("transition helpers format duration and easing", () => {
    const s = spring("glide", 0);
    assert.equal(springTiming(s), `${s.duration}ms ${s.easing}`);
    assert.equal(springTransition("transform", s), `transform ${s.duration}ms ${s.easing}`);
  });
});
