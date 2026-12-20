import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { requestTimeline, SYSTEM_UPDATE, type TimelineStep } from "../../src/lib/requestTimeline.ts";
import { isConfirmed, payFeedback } from "../../src/lib/ui/payFeedback.ts";
import { compactRupees, niceMax, stepIndex } from "../../src/lib/chartScale.ts";
import hi from "../../src/i18n/hi.json" with { type: "json" };
import { addDictionary, tr } from "../../src/lib/i18n.ts";
import { AUTH_ACTION_LABEL, AUTH_COPY, FIELD_COPY } from "../../src/lib/authCopy.ts";
import { RELEASES } from "../../src/lib/releases.ts";
import { OWNER_GRACE_DAYS } from "../../server/domain/dataRights.ts";

const dict = hi as Record<string, string>;
addDictionary("hi", dict);
const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const states = (steps: TimelineStep[]) => steps.map((s) => `${s.key}:${s.state}`);
const at = (steps: TimelineStep[]) => Object.fromEntries(steps.map((s) => [s.key, s.at]));
const note = (body: string, createdAt: string, photo: string | null = null) => ({ body, createdAt, photo });
const created = "2026-12-01T04:30:00.000Z";

describe("request timeline", () => {
  test("a new unassigned request is submitted and waits to be assigned", () => {
    const steps = requestTimeline({ status: "open", assignedTo: null, createdAt: created }, []);
    assert.deepEqual(states(steps), ["submitted:done", "assigned:now", "in_progress:todo", "done:todo"]);
    assert.deepEqual(at(steps), { submitted: created, assigned: null, in_progress: null, done: null });
  });

  test("an assigned open request waits for work to start", () => {
    const steps = requestTimeline({ status: "open", assignedTo: "staff-1", createdAt: created }, []);
    assert.deepEqual(states(steps), ["submitted:done", "assigned:done", "in_progress:now", "done:todo"]);
  });

  test("work in progress takes its time from the latest system update", () => {
    const steps = requestTimeline({ status: "in_progress", assignedTo: "staff-1", createdAt: created }, [
      note("Marked in progress.", "2026-12-02T05:00:00.000Z"),
      note("On my way", "2026-12-02T06:00:00.000Z"),
      note("Marked in progress.", "2026-12-03T05:00:00.000Z"),
    ]);
    assert.deepEqual(states(steps), ["submitted:done", "assigned:done", "in_progress:done", "done:now"]);
    assert.equal(at(steps).in_progress, "2026-12-03T05:00:00.000Z");
  });

  test("a finished request has no next step, even if nobody was assigned", () => {
    const steps = requestTimeline({ status: "done", assignedTo: null, createdAt: created }, [note("Marked done.", "2026-12-04T09:15:00.000Z")]);
    assert.deepEqual(states(steps), ["submitted:done", "assigned:todo", "in_progress:done", "done:done"]);
    assert.equal(at(steps).done, "2026-12-04T09:15:00.000Z");
    assert.ok(!steps.some((s) => s.state === "now"));
  });

  test("progress from before a reopen is not shown as the current start time", () => {
    const comments = [note("Marked in progress.", "2026-12-02T05:00:00.000Z"), note("Reopened.", "2026-12-03T05:00:00.000Z")];
    const reopened = requestTimeline({ status: "open", assignedTo: "staff-1", createdAt: created }, comments);
    assert.deepEqual(states(reopened), ["submitted:done", "assigned:done", "in_progress:now", "done:todo"]);
    assert.equal(at(reopened).in_progress, null);
    const stale = requestTimeline({ status: "in_progress", assignedTo: "staff-1", createdAt: created }, comments);
    assert.equal(at(stale).in_progress, null);
    const restarted = requestTimeline({ status: "in_progress", assignedTo: "staff-1", createdAt: created }, [
      ...comments,
      note("Marked in progress.", "2026-12-04T05:00:00.000Z"),
    ]);
    assert.equal(at(restarted).in_progress, "2026-12-04T05:00:00.000Z");
  });

  test("photo comments and look-alike text never count as system updates", () => {
    const steps = requestTimeline({ status: "done", assignedTo: "staff-1", createdAt: created }, [
      note("Marked done.", "2026-12-05T05:00:00.000Z", "photo.jpg"),
      note("Marked done", "2026-12-06T05:00:00.000Z"),
      note("Marked done.", "not a date"),
    ]);
    assert.equal(at(steps).done, null);
    assert.ok(SYSTEM_UPDATE.test("Reopened."));
    assert.ok(SYSTEM_UPDATE.test("Marked in progress."));
    assert.ok(SYSTEM_UPDATE.test("Marked done."));
    assert.ok(!SYSTEM_UPDATE.test("Marked done"));
    assert.ok(!SYSTEM_UPDATE.test("Marked done. Thanks!"));
  });

  test("every step label, system update and timeline text has Hindi", () => {
    const labels = requestTimeline({ status: "open", assignedTo: null, createdAt: created }, []).map((s) => s.label);
    const detail = source("src/screens/shared/RequestDetail.tsx");
    const updates = [...detail.matchAll(/"(\{who\} [^"]+)"/g)].map((m) => m[1]);
    assert.equal(updates.length, 3);
    for (const k of [...labels, ...updates, "Progress", "Repair progress", "Next", "{date} at {time}"]) assert.ok(dict[k], `no Hindi for "${k}"`);
  });

  test("the New request quick picks have Hindi", () => {
    const block = /REQUEST_QUICK_PICKS = \[([^\]]+)\]/.exec(source("src/screens/shared/Requests.tsx"));
    assert.ok(block, "quick picks not found");
    const picks = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(picks.length >= 4);
    for (const k of [...picks, "Common problems"]) assert.ok(dict[k], `no Hindi for "${k}"`);
  });
});

describe("pay feedback", () => {
  test("only a confirmed payment celebrates; everything else is a calm notice", () => {
    assert.equal(payFeedback("confirmed"), "money");
    for (const s of ["pending", "reported", "rejected", "", null, undefined]) assert.equal(payFeedback(s), "notify");
  });

  test("isConfirmed agrees with payFeedback", () => {
    for (const s of ["confirmed", "pending", "rejected", null, undefined]) assert.equal(isConfirmed(s), payFeedback(s) === "money");
  });
});

describe("chart scale", () => {
  test("axis labels use thousands, lakhs and crores", () => {
    assert.equal(compactRupees(0), "₹0");
    assert.equal(compactRupees(850), "₹850");
    assert.equal(compactRupees(1250), "₹1.3k");
    assert.equal(compactRupees(2000), "₹2k");
    assert.equal(compactRupees(25000), "₹25k");
    assert.equal(compactRupees(150000), "₹1.5L");
    assert.equal(compactRupees(2500000), "₹25L");
    assert.equal(compactRupees(12500000), "₹1.3Cr");
    assert.equal(compactRupees(-45000), "−₹45k");
  });

  test("the axis top is a round number at or above the largest bar", () => {
    assert.equal(niceMax(0), 1000);
    assert.equal(niceMax(-5), 1000);
    assert.equal(niceMax(Number.NaN), 1000);
    assert.equal(niceMax(18500), 20000);
    assert.equal(niceMax(22000), 25000);
    assert.equal(niceMax(41000), 50000);
    assert.equal(niceMax(100000), 100000);
    assert.equal(niceMax(730000), 1000000);
    for (const n of [1, 7, 99, 1234, 56789, 987654]) assert.ok(niceMax(n) >= n);
  });

  test("arrow keys move one bar and stop at the ends", () => {
    assert.equal(stepIndex("ArrowRight", 2, 6), 3);
    assert.equal(stepIndex("ArrowLeft", 2, 6), 1);
    assert.equal(stepIndex("ArrowLeft", 0, 6), 0);
    assert.equal(stepIndex("ArrowRight", 5, 6), 5);
    assert.equal(stepIndex("Home", 3, 6), 0);
    assert.equal(stepIndex("End", 0, 6), 5);
    assert.equal(stepIndex("Enter", 2, 6), null);
    assert.equal(stepIndex("ArrowRight", 0, 0), null);
  });
});

describe("motion and language audit", () => {
  const files = (dir: string): string[] =>
    readdirSync(new URL(`../../${dir}/`, import.meta.url), { recursive: true })
      .map(String)
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => `${dir}/${f}`);

  test("every smooth scroll in the app falls back to an instant jump when motion is reduced", () => {
    const smooth = files("src").flatMap((f) =>
      source(f)
        .split("\n")
        .map((line, i) => ({ line, at: `${f}:${i + 1}` }))
        .filter(({ line }) => /behavior:\s*"smooth"/.test(line)),
    );
    assert.deepEqual(
      smooth.map((s) => s.at),
      [],
      "smooth scrolls that ignore reduced motion",
    );
  });

  test("every text the screens pass to t(), tr() or tx() has Hindi", () => {
    const STR = String.raw`"((?:[^"\\]|\\.)*)"`;
    const missing: string[] = [];
    for (const f of files("src").filter((f) => !f.startsWith("src/i18n/")))
      for (const m of source(f).matchAll(new RegExp(String.raw`\bt[rx]?\(\s*${STR}`, "g"))) {
        const text = JSON.parse(`"${m[1]}"`) as string;
        if (!dict[text]) missing.push(`${f}: "${text}"`);
      }
    assert.deepEqual(missing, [], `no Hindi for ${missing.length} strings`);
  });

  test("every sign-in message, field note and action label in authCopy has Hindi", () => {
    const texts = [...Object.values(AUTH_COPY).map((c) => c.message), ...Object.values(FIELD_COPY), ...Object.values(AUTH_ACTION_LABEL)];
    assert.ok(texts.length >= 20);
    const missing = texts.filter((k) => !dict[k]);
    assert.deepEqual(missing, [], `no Hindi for ${missing.length} sign-in strings`);
  });

  test("every release note title, summary and item has Hindi, and the deletion wait matches the server", () => {
    const texts = RELEASES.flatMap((r) => [r.title, r.summary, ...r.items.flatMap((i) => [i.title, i.text])]);
    const missing = texts.filter((k) => !dict[k]);
    assert.deepEqual(missing, [], `no Hindi for ${missing.length} release note strings`);
    const deletion = RELEASES[0].items.find((i) => i.title === "Delete your account");
    assert.ok(deletion, "the release notes mention account deletion");
    assert.ok(deletion.text.includes(`${OWNER_GRACE_DAYS} days`));
    assert.ok(dict[deletion.text].includes(`${OWNER_GRACE_DAYS} दिन`));
  });

  test("every Hindi string keeps exactly the same {placeholders} as its English source", () => {
    const names = (s: string) =>
      [...s.matchAll(/\{(\w+)\}/g)]
        .map((m) => m[1])
        .sort()
        .join(",");
    const wrong = Object.entries(dict)
      .filter(([en, hi]) => names(en) !== names(hi))
      .map(([en, hi]) => `"${en}" → "${hi}"`);
    assert.deepEqual(wrong, [], `${wrong.length} Hindi strings change their placeholders`);
  });

  test("the payment, QR and settings screens translate their fixed labels", () => {
    for (const k of [
      "Open amount",
      "Unit access",
      "QR code type",
      "Cheque",
      "Cheque no.",
      "Payment for",
      "Amount (optional)",
      "System",
      "Lite mode",
      "Match bank statement",
    ])
      assert.ok(dict[k], `no Hindi for "${k}"`);
    assert.equal(tr("{on} of 4 on", { on: 3 }, "hi"), "4 में से 3 चालू");
    assert.equal(tr("Record {amount}", { amount: "₹12,000" }, "hi"), "₹12,000 दर्ज करें");
  });
});
