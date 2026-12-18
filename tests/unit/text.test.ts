import assert from "node:assert/strict";
import { test, describe } from "node:test";
import { parseRentAmount, activityLabel } from "../../src/lib/format.ts";
import { deviceInfo, deviceLabel } from "../../src/lib/device.ts";
import { firstName } from "../../shared/format.ts";
import { arrearsReminderText } from "../../src/lib/links.ts";
import {
  clip,
  cleanLine,
  cleanText,
  hasText,
  nameKey,
  unitKey,
  AMOUNT_INVALID,
  AMOUNT_ONE,
  AMOUNT_THOUSANDS,
  AMOUNT_TOO_LARGE,
  AMOUNT_TOO_SMALL,
  AMOUNT_WHOLE,
  parseAmount,
  parseReading,
  parseWhole,
  unusualRent,
} from "../../shared/validate.ts";
import { parseProof } from "../../server/domain/proofs.ts";
import { parseBill } from "../../server/domain/bills.ts";
import hi from "../../src/i18n/hi.json" with { type: "json" };
import { readdirSync, readFileSync } from "node:fs";
import { addDictionary, getLocale, intlLocale, setLocale, tr, proofWarningText } from "../../src/lib/i18n.ts";
import { completedFields } from "../../server/core/ai.ts";
import { locationLabel } from "../../server/core/util.ts";
import { dayForKey, weekAhead, daysIn, firstWeekday, monthCells, shiftDay, shiftDayByMonths, shiftMonth } from "../../src/lib/calendar.ts";
import { markOf, onTimeStreak, settledOn, type StreakRow } from "../../src/lib/streak.ts";

describe("format", () => {
  test("rent amounts accept Indian grouping and optional blanks without hiding invalid input", () => {
    assert.equal(parseRentAmount(" 1,25,000 "), 125000);
    assert.equal(parseRentAmount("1,25,000.00"), 125000);
    assert.equal(parseRentAmount(""), 0);
    assert.equal(parseRentAmount("", 1), null);
    assert.equal(parseRentAmount("0", 1), null);
    for (const value of ["12oops", "-", ",", "1e5", "-0.1", "100000001", "1,25,000.50", "10.000", "5000 6000"]) {
      assert.equal(parseRentAmount(value), null, value);
    }
  });

  test("dates and months follow the app language, and English stays as it was", async () => {
    const { addDictionary, setLocale } = await import("../../src/lib/i18n.ts");
    const { dateLabel, monthLabel, monthName, monthShort, longToday } = await import("../../src/lib/format.ts");
    const { termLine, leaseStatusText } = await import("../../src/lib/lease.ts");
    const hi = (await import("../../src/i18n/hi.json", { with: { type: "json" } })).default as Record<string, string>;
    addDictionary("hi", hi);
    assert.equal(dateLabel("2026-12-14"), "14 Dec");
    assert.equal(dateLabel("2026-09-03", true), "3 Sep 2026");
    assert.equal(monthLabel("2026-12"), "Dec 2026");
    assert.equal(monthLabel("2026-12", true), "December 2026");
    assert.equal(monthName("2026-02"), "February");
    assert.match(longToday(), /^[A-Z][a-z]+day, \d{1,2} [A-Z][a-z]+$/);
    setLocale("hi");
    try {
      assert.equal(dateLabel("2026-12-14"), "14 दिस॰");
      assert.equal(dateLabel("2026-03-01", true), "1 मार्च 2026");
      assert.equal(monthLabel("2026-12", true), "दिसंबर 2026");
      assert.equal(monthName("2026-02"), "फ़रवरी");
      assert.equal(monthShort("2026-08"), "अग॰");
      assert.match(longToday(), /^\p{Script=Devanagari}+, \d{1,2} \p{Script=Devanagari}+$/u);
      assert.equal(dateLabel("2026-12-14", true, "en"), "14 Dec 2026");
      assert.equal(termLine({ rent: 12000, startDate: "2026-01-01", endDate: "2026-11-30" }), "1 जन॰ 2026 से 30 नव॰ 2026 तक ₹12,000");
      assert.equal(leaseStatusText({ state: "active", endDate: "2027-03-31" }), "31 मार्च 2027 तक चलेगी।");
    } finally {
      setLocale("en");
    }
  });

  test("messages sent to tenants keep English dates when the app is in Hindi", async () => {
    const { setLocale } = await import("../../src/lib/i18n.ts");
    const { rentUpiNote, reminderText, arrearsReminderText } = await import("../../src/lib/links.ts");
    setLocale("hi");
    try {
      assert.equal(rentUpiNote("2026-12", "A-101"), "Rent Dec 2026 A-101");
      assert.match(
        reminderText({ tenantName: "Ravi Kumar", month: "2026-12", balance: 5000, dueDate: "2026-12-05", unitLabel: "A-101" }, "Asha"),
        /December 2026 .* 5 December\./,
      );
      assert.match(
        arrearsReminderText({ tenantName: "Ravi", unitLabel: "", months: ["2026-11", "2026-12"], total: 10000 }, "Asha"),
        /November and December 2026/,
      );
    } finally {
      setLocale("en");
    }
  });
});

describe("names", () => {
  test("firstName skips titles, with or without a full stop, in any case", () => {
    assert.equal(firstName("Ms. Annapoorna Iyer"), "Annapoorna");
    assert.equal(firstName("ms annapoorna"), "annapoorna");
    assert.equal(firstName("Shri Ramesh Kumar"), "Ramesh");
    assert.equal(firstName("SMT. Lakshmi Devi"), "Lakshmi");
    assert.equal(firstName("Dr. Prof. Meera Rao"), "Meera");
    assert.equal(firstName("M/s Balaji Stores"), "Balaji");
    assert.equal(firstName("Mr & Mrs Sharma"), "Sharma");
  });

  test("firstName keeps names that only look like titles, and plain names", () => {
    assert.equal(firstName("Ravi Kumar"), "Ravi");
    assert.equal(firstName("Msakshi Rao"), "Msakshi");
    assert.equal(firstName("Srinivas"), "Srinivas");
    assert.equal(firstName("  Priya   Nair "), "Priya");
    assert.equal(firstName("रमेश कुमार"), "रमेश");
  });

  test("firstName falls back to the first word when there is nothing but a title, and to '' when empty", () => {
    assert.equal(firstName("Mr."), "Mr.");
    assert.equal(firstName(""), "");
    assert.equal(firstName(undefined as unknown as string), "");
  });

  const pending = (text: string) => /is pending for (.*): ₹/.exec(text)?.[1];

  test("one open month is named with its year", () => {
    const text = arrearsReminderText({ tenantName: "Ms. Asha Verma", unitLabel: "G-02", months: ["2026-05"], total: 8750 }, "Ravi");
    assert.equal(
      text,
      'Hi Asha, a gentle reminder that rent for G-02 is pending for May 2026: ₹8,750 in all. You can pay by UPI from the pOS app and tap "I have paid". Thank you! – Ravi',
    );
  });

  test("months in one year share the year at the end, in calendar order whatever order they came in", () => {
    const text = arrearsReminderText({ tenantName: "Asha", unitLabel: "G-02", months: ["2026-07", "2026-05", "2026-06"], total: 26250 }, "Ravi");
    assert.equal(pending(text), "May, June and July 2026");
    assert.match(text, /₹26,250 in all/);
  });

  test("two months read 'X and Y', and a year change puts the year after the last month of each year", () => {
    const two = arrearsReminderText({ tenantName: "Asha", unitLabel: "G-02", months: ["2026-06", "2026-05"], total: 1 }, "R");
    assert.equal(pending(two), "May and June 2026");
    const across = arrearsReminderText({ tenantName: "Asha", unitLabel: "G-02", months: ["2026-01", "2025-12", "2026-02"], total: 1 }, "R");
    assert.equal(pending(across), "December 2025, January and February 2026");
    const split = arrearsReminderText({ tenantName: "Asha", unitLabel: "G-02", months: ["2025-11", "2025-12", "2026-01"], total: 1 }, "R");
    assert.equal(pending(split), "November, December 2025 and January 2026");
  });

  test("a month listed twice is named once, and a missing unit label leaves no gap", () => {
    const text = arrearsReminderText({ tenantName: "Shri Ramesh", unitLabel: "", months: ["2026-05", "2026-05"], total: 500 }, "R");
    assert.equal(pending(text), "May 2026");
    assert.match(text, /^Hi Ramesh, a gentle reminder that rent is pending for May 2026: ₹500 in all\./);
  });
});

describe("text", () => {
  test("NUL and other control characters are removed; tabs and line breaks are kept", () => {
    assert.equal(cleanText("Ravi\u0000 Kumar"), "Ravi Kumar");
    assert.equal(cleanText("a\u0007b\u001Bc\u007Fd\u0085e"), "abcde");
    assert.equal(cleanText("line one\r\nline two\rline three"), "line one\nline two\nline three");
    assert.equal(cleanText("col\tcol"), "col\tcol");
  });

  test("zero-width, bidi and other invisible characters are removed, but Hindi and emoji joiners stay", () => {
    assert.equal(cleanText("Lak\u200Bshmi\uFEFF"), "Lakshmi");
    assert.equal(cleanText("\u202Etxt.exe"), "txt.exe");
    assert.equal(cleanText("soft\u00ADhyphen"), "softhyphen");
    const hindi = "क्\u200Dष";
    assert.equal(cleanText(hindi), hindi);
    const family = "👨\u200D👩\u200D👧";
    assert.equal(cleanText(family), family);
  });

  test("text that is only spaces or invisible characters counts as empty", () => {
    assert.equal(cleanText("  \u200B \uFEFF "), "");
    assert.equal(hasText("\u200B\u200B"), false);
    assert.equal(hasText(" a "), true);
    assert.equal(cleanText(42), "");
    assert.equal(cleanText(null), "");
    assert.equal(cleanText({ toString: () => "x" }), "");
  });

  test("cutting to length never splits an emoji, and broken emoji are dropped", () => {
    assert.equal(clip("😀😀", 3), "😀");
    assert.equal(clip("abc", 5), "abc");
    assert.equal(cleanText(`${"a".repeat(9)}😀`, 10), "a".repeat(9));
    assert.equal(cleanText("half \uD83D emoji"), "half  emoji");
    assert.equal(cleanText("tail \uDE00"), "tail");
    assert.equal(cleanText("x".repeat(600)).length, 500, "the default limit is 500");
  });

  test("one-line fields have every run of spaces, tabs or line breaks made one space", () => {
    assert.equal(cleanLine("  Asha \n\t Verma  "), "Asha Verma");
    assert.equal(cleanLine("G -\u200B 1"), "G - 1");
    assert.equal(cleanLine("x".repeat(300)).length, 200, "the default limit is 200");
  });

  test("text is stored in one Unicode form, so the same name is the same text", () => {
    const composed = "Café";
    const decomposed = "Cafe\u0301";
    assert.equal(cleanText(decomposed), composed);
    assert.equal(nameKey(decomposed), nameKey(composed));
  });

  test("names and unit labels are compared without case, spacing, dashes or invisible characters", () => {
    assert.equal(nameKey("  LAKSHMI   NILAYA "), nameKey("Lakshmi Nilaya"));
    assert.equal(nameKey("Lakshmi Nil\u200Baya"), nameKey("Lakshmi Nilaya"));
    assert.notEqual(nameKey("Lakshmi Nilaya II"), nameKey("Lakshmi Nilaya"));
    for (const label of ["g1", "G 1", "G–1", "G_1", " g-1 ", "G\u200B-1"]) assert.equal(unitKey(label), unitKey("G-1"), JSON.stringify(label));
    assert.notEqual(unitKey("G-10"), unitKey("G-1"));
  });

  test("text read from a payment screenshot is cleaned before it is shown or saved", () => {
    const g = parseProof({
      amount: 12500,
      payerName: "Ravi\u0000 Kumar\u200B",
      payeeName: "  Asha\n\nVerma ",
      app: "Google\u0007 Pay",
      note: `${"a".repeat(119)}😀`,
    });
    assert.equal(g.payerName, "Ravi Kumar");
    assert.equal(g.payeeName, "Asha Verma");
    assert.equal(g.app, "Google Pay");
    assert.equal(g.note, "a".repeat(119), "cut without leaving half an emoji");
  });

  test("text read from a bill photo is cleaned before it is shown or saved", () => {
    const b = parseBill({ amount: 500, vendor: "BESCOM\u0000\uFEFF", note: "tap\u200B repair" });
    assert.equal(b.vendor, "BESCOM");
    assert.equal(b.note, "tap repair");
  });
});

describe("amount", () => {
  const value = (input: unknown, opts?: Parameters<typeof parseAmount>[1]) => {
    const r = parseAmount(input, opts);
    assert.ok(r.ok, `${JSON.stringify(input)} should be accepted, got ${JSON.stringify(r)}`);
    return r.value;
  };
  const error = (input: unknown, opts?: Parameters<typeof parseAmount>[1]) => {
    const r = parseAmount(input, opts);
    assert.ok(!r.ok, `${JSON.stringify(input)} should be refused, got ${JSON.stringify(r)}`);
    return r.error;
  };

  test("amounts written the way people write them are read as whole rupees", () => {
    const cases: [string, number][] = [
      ["12500", 12500],
      ["12,500", 12500],
      ["1,25,000", 125000],
      ["125,000", 125000],
      ["₹12,500", 12500],
      ["₹ 12,500", 12500],
      ["Rs. 12500", 12500],
      ["Rs 12,500 /-", 12500],
      ["INR 12500", 12500],
      ["12500 rupees", 12500],
      ["12500.00", 12500],
      ["  12500  ", 12500],
      ["१२५००", 12500],
      ["१२,५००", 12500],
      ["１２５００", 12500],
      ["12\u200B500", 12500],
    ];
    for (const [input, expected] of cases) assert.equal(value(input), expected, JSON.stringify(input));
  });

  test("numbers from a calculation are accepted when they are whole", () => {
    assert.equal(value(12500), 12500);
    assert.equal(value(12500.0000000001), 12500, "float noise is still a whole number");
    assert.equal(error(12500.5), AMOUNT_WHOLE);
    assert.equal(error(Number.NaN), AMOUNT_INVALID);
    assert.equal(error(Number.POSITIVE_INFINITY), AMOUNT_INVALID);
  });

  test("thousands written with a dot are refused, not read as a small amount", () => {
    assert.equal(error("10.000"), AMOUNT_THOUSANDS);
    assert.equal(error("1.25.000"), AMOUNT_THOUSANDS);
    assert.equal(error("10.000.000"), AMOUNT_THOUSANDS);
  });

  test("two amounts in one field are refused, not run together", () => {
    assert.equal(error("5000 6000"), AMOUNT_ONE);
    assert.equal(error("5,000 6,000"), AMOUNT_ONE);
    assert.equal(error("5000 .50"), AMOUNT_ONE);
  });

  test("number formats nobody uses for money are refused", () => {
    for (const input of ["1e5", "1E5", "0x1F4", "0b101", "Infinity", "-500", "+500", "12,5", "1,2", "abc", "₹", "5k"])
      assert.equal(error(input), AMOUNT_INVALID, JSON.stringify(input));
    assert.equal(error(true), AMOUNT_INVALID);
    assert.equal(error({ amount: 5 }), AMOUNT_INVALID);
  });

  test("paise are refused instead of being rounded away", () => {
    assert.equal(error("12500.50"), AMOUNT_WHOLE);
    assert.equal(error("12500.5"), AMOUNT_WHOLE);
    assert.equal(value("12500.0"), 12500);
  });

  test("zero, blank and the upper limit", () => {
    assert.equal(error("0"), AMOUNT_TOO_SMALL);
    assert.equal(value("0", { min: 0 }), 0);
    assert.equal(error(""), AMOUNT_INVALID);
    assert.equal(error("   "), AMOUNT_INVALID);
    assert.equal(error(null), AMOUNT_INVALID);
    assert.equal(error(undefined), AMOUNT_INVALID);
    assert.equal(value("", { blank: 0 }), 0, "an optional deposit left blank is 0");
    assert.equal(value(null, { blank: 0 }), 0);
    assert.equal(value("100000000"), 100_000_000);
    assert.equal(error("100000001"), AMOUNT_TOO_LARGE);
    assert.equal(error("99999999999999999999"), AMOUNT_TOO_LARGE);
    assert.equal(error("600", { max: 500 }), AMOUNT_TOO_LARGE);
  });

  test("whole numbers that aren't money use the same strict reading", () => {
    assert.equal(parseWhole("5", 1, 28), 5);
    assert.equal(parseWhole(5, 1, 28), 5);
    assert.equal(parseWhole("0", 0, 10), 0);
    assert.equal(parseWhole("29", 1, 28), null);
    assert.equal(parseWhole("0", 1, 28), null);
    assert.equal(parseWhole("5.5", 1, 28), null);
    assert.equal(parseWhole("1e1", 1, 28), null);
    assert.equal(parseWhole("0x5", 1, 28), null);
    assert.equal(parseWhole("1 2", 1, 28), null);
    assert.equal(parseWhole("", 1, 28), null);
  });

  test("meter readings allow decimals but refuse the same mistakes as amounts", () => {
    const ok: [unknown, number][] = [
      ["12345", 12345],
      ["12,345", 12345],
      ["12345.6", 12345.6],
      ["12345.65", 12345.65],
      [" 12345 ", 12345],
      ["१२३४५", 12345],
      [1234, 1234],
      [1234.5, 1234.5],
      [0, 0],
      ["0", 0],
    ];
    for (const [input, expected] of ok) assert.equal(parseReading(input), expected, JSON.stringify(input));
    for (const input of ["", "1e5", "0x1F4", "5000 6000", "10.000", "-5", "12.3.4", "abc", "1,000,000,001", null, undefined, -1, Number.NaN, 2e9])
      assert.equal(parseReading(input), null, JSON.stringify(input));
  });

  test("an unusual rent or deposit is flagged for a second look", () => {
    assert.equal(unusualRent(400, 0), "rent_low");
    assert.equal(unusualRent(2_000_000, 0), "rent_high");
    assert.equal(unusualRent(10_000, 300_000), "deposit_high");
    assert.equal(unusualRent(10_000, 240_000), null, "24 months' rent is fine");
    assert.equal(unusualRent(12_500, 50_000), null);
    assert.equal(unusualRent(0, 5_000), null, "no rent yet is not a warning");
  });
});

describe("i18n", () => {
  addDictionary("hi", hi as Record<string, string>);

  const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

  test("English is the default and text without a translation falls back to it", () => {
    assert.equal(getLocale(), "en");
    assert.equal(tr("Waiting to sync"), "Waiting to sync");
    assert.equal(tr("Not in the dictionary", undefined, "hi"), "Not in the dictionary");
  });

  test("placeholders are filled in, and unknown ones are left as they are", () => {
    assert.equal(tr("{n} entries on this phone", { n: 3 }), "3 entries on this phone");
    assert.equal(tr("{n} entries on this phone", { n: 3 }, "hi"), "इस फ़ोन पर 3 एंट्री");
    assert.equal(tr("Hello {name}", {}), "Hello {name}");
  });

  test("switching language changes tr() and the Intl locale; unknown values are ignored", () => {
    setLocale("hi");
    assert.equal(getLocale(), "hi");
    assert.equal(tr("Send now"), "अभी भेजें");
    assert.equal(intlLocale(), "hi-IN");
    setLocale("fr");
    assert.equal(getLocale(), "hi");
    setLocale("en");
    assert.equal(tr("Send now"), "Send now");
    assert.equal(intlLocale(), "en-IN");
  });

  test("every Hindi string is filled in and keeps the English placeholders", () => {
    for (const [en, value] of Object.entries(hi as Record<string, string>)) {
      assert.ok(value.trim(), `empty translation for "${en}"`);
      assert.deepEqual(placeholders(value), placeholders(en), `placeholders differ for "${en}"`);
    }
  });

  test("plain Confirm means confirming a payment; the password field has its own label", () => {
    assert.equal(tr("Confirm", undefined, "hi"), "पुष्टि करें");
    assert.equal(tr("Confirm password", undefined, "hi"), "पासवर्ड दोबारा लिखें");
  });

  const source = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const quoted = (s: string) => [...s.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]);
  const dict = hi as Record<string, string>;
  const keyOf = (w: string) => proofWarningText(w, (k) => k);

  test("warnings with a value in them are translated with the value kept", () => {
    const t = (k: string, vars?: Record<string, string>) => tr(k, vars, "hi");
    assert.equal(
      proofWarningText("This UTR was already used for a payment on 2026-11-02. It may be a duplicate.", t),
      "यह UTR 2026-11-02 के एक भुगतान में पहले ही इस्तेमाल हो चुका है। यह दोहराया हुआ हो सकता है।",
    );
    assert.equal(proofWarningText("Paid to ravi@ybl, not your UPI ID asha@oksbi.", t), "भुगतान ravi@ybl को हुआ, आपकी UPI ID asha@oksbi को नहीं।");
    assert.equal(proofWarningText("₹25,000 is more than the ₹12,500 due now.", t), "₹25,000 अभी के ₹12,500 बकाया से ज़्यादा है।");
    assert.equal(proofWarningText("This payment is more than 45 days old.", t), "यह भुगतान 45 दिन से ज़्यादा पुराना है।");
    assert.equal(proofWarningText("Something new from the server.", t), "Something new from the server.");
  });

  test("every match reason and warning the server can send has a Hindi translation", () => {
    const texts: string[] = [];
    for (const m of source("server/domain/proofs.ts").matchAll(/\b(?:reasons|w)\.push\(([^;]*)\);/g)) {
      const arg = m[1].trim().replace(/,$/, "");
      if (arg.startsWith("`")) texts.push(arg.slice(1, -1).replace(/(₹?)\$\{[^}]*\}/g, (_, r) => (r ? "₹1,000" : "x@y")));
      else texts.push(...quoted(arg));
    }
    assert.ok(texts.length >= 12, `found only ${texts.length} reasons and warnings`);
    for (const w of texts) assert.ok(dict[keyOf(w)], `no Hindi for "${w}" (key "${keyOf(w)}")`);
  });

  test("the scan notes and errors the server can send have a Hindi translation", () => {
    const routes = source("server/routes/proofs.ts");
    const texts = [
      ...[...routes.matchAll(/\bnote\s*[=:]\s*"([^"]+)"/g)].map((m) => m[1]),
      ...[...routes.matchAll(/\berror:\s*"([^"]+)"/g)].map((m) => m[1]),
      ...[...source("server/domain/proofs.ts").matchAll(/\bnote:\s*"([^"]+)"/g)].map((m) => m[1]),
    ];
    assert.ok(texts.length >= 8, `found only ${texts.length} notes and errors`);
    for (const s of texts) assert.ok(dict[s], `no Hindi for "${s}"`);
  });

  test("every fixed error message the server can send has a Hindi translation", () => {
    const OPS_ONLY = new Set([
      "Forbidden",
      "Unknown workspace",
      "Missing client header.",
      "Supabase Auth (SUPABASE_URL, SUPABASE_ANON_KEY)",
      "DATABASE_URL (the Postgres connection string)",
    ]);
    const STR = String.raw`"((?:[^"\\]|\\.)*)"`;
    const files = [
      ...readdirSync(new URL("../../server/", import.meta.url), { recursive: true })
        .map(String)
        .filter((f) => f.endsWith(".ts"))
        .map((f) => `server/${f}`),
      "shared/validate.ts",
    ];
    const constants = new Map<string, string>();
    const texts = new Map<string, string>();
    for (const f of files)
      for (const m of source(f).matchAll(new RegExp(String.raw`\bconst\s+([A-Z][A-Z0-9_]+)\s*=\s*${STR}\s*;`, "g"))) constants.set(m[1], m[2]);
    const sentence = (s: string) => /^[A-Z]/.test(s) && /[.?!]$/.test(s);
    for (const f of files) {
      const s = source(f);
      for (const re of [
        new RegExp(String.raw`\berror:\s*\(?\s*${STR}`, "g"),
        new RegExp(String.raw`\bnew\s+[A-Z]\w*Error\(\s*${STR}`, "g"),
        new RegExp(String.raw`\breturn\s+"([A-Z][^"\\]{8,}[.?!])"\s*;`, "g"),
      ])
        for (const m of s.matchAll(re)) texts.set(m[1], f);
      for (const m of s.matchAll(/\berror:\s*([A-Z][A-Z0-9_]+)\b/g)) {
        const v = constants.get(m[1]);
        if (v) texts.set(v, `${f} (${m[1]})`);
      }
      if (f === "shared/validate.ts")
        for (const m of s.matchAll(new RegExp(String.raw`\bconst\s+([A-Z][A-Z0-9_]+)\s*=\s*${STR}\s*;`, "g")))
          if (sentence(m[2])) texts.set(m[2], `${f} (${m[1]})`);
    }
    assert.ok(texts.size >= 150, `found only ${texts.size} server messages`);
    const missing = [...texts].filter(([s]) => !OPS_ONLY.has(s) && !dict[s]).map(([s, where]) => `${where}: "${s}"`);
    assert.deepEqual(missing, [], `no Hindi for ${missing.length} server messages`);
  });

  test("the owner dashboard tiles, setup steps and lease countdown have Hindi text", () => {
    const home = source("src/screens/owner/Home.tsx");
    const steps = [...home.matchAll(/\b(?:label|sub):\s*"([^"]+)"/g)].map((m) => m[1]);
    assert.ok(steps.length >= 14, `found only ${steps.length} setup step texts`);
    for (const k of [...steps, "At a glance", "Occupancy", "Open requests", "All units let", "{n} vacant", "Needs attention", "All clear", "Ended", "Today"])
      assert.ok(dict[k], `no Hindi for "${k}"`);
    assert.equal(tr("{n}d", { n: 12 }, "hi"), "12 दिन");
    assert.equal(tr("{n} vacant", { n: 2 }, "hi"), "2 खाली");
  });
});

describe("partial-json", () => {
  test("a field counts once the comma or closing brace after it has arrived", () => {
    assert.deepEqual(completedFields(""), {});
    assert.deepEqual(completedFields('{"reading": 123'), {});
    assert.deepEqual(completedFields('{"reading": 1234.5,'), { reading: 1234.5 });
    assert.deepEqual(completedFields('{"reading": 1234.5, "confidence": 0.9'), {
      reading: 1234.5,
    });
    assert.deepEqual(completedFields('{"reading": 1234.5, "confidence": 0.9, "note": "ok"}'), {
      reading: 1234.5,
      confidence: 0.9,
      note: "ok",
    });
  });

  test("strings are never cut short, even with commas and braces inside", () => {
    assert.deepEqual(completedFields('{"payerName": "Sharma, R'), {});
    assert.deepEqual(completedFields('{"payerName": "Sharma, R.", "utr": "41'), {
      payerName: "Sharma, R.",
    });
    assert.deepEqual(completedFields('{"note": "a } b", "amount": 5}'), {
      note: "a } b",
      amount: 5,
    });
    assert.deepEqual(completedFields('{"note": "say \\"hi\\"", "x": 1}'), {
      note: 'say "hi"',
      x: 1,
    });
  });

  test("text before the object (a code fence) is skipped; nested values come whole", () => {
    assert.deepEqual(completedFields('```json\n{"amount": 12000, "paidOn"'), {
      amount: 12000,
    });
    assert.deepEqual(completedFields('{"a": [1, 2'), {});
    assert.deepEqual(completedFields('{"a": [1, 2], "b": {"c": 1}, "d"'), {
      a: [1, 2],
      b: { c: 1 },
    });
  });
});

describe("device", () => {
  const UA = {
    iphoneSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    iphoneChrome:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    androidChrome: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    androidSamsung:
      "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
    windowsEdge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    macFirefox: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:132.0) Gecko/20100101 Firefox/132.0",
  };

  test("phones are named with their browser, and Chrome-based browsers aren't all called Chrome", () => {
    assert.equal(deviceLabel(UA.iphoneSafari), "iPhone · Safari");
    assert.equal(deviceLabel(UA.iphoneChrome), "iPhone · Chrome");
    assert.equal(deviceLabel(UA.androidChrome), "Android phone · Chrome");
    assert.equal(deviceLabel(UA.androidSamsung), "Android phone · Samsung Internet");
    assert.equal(deviceLabel(UA.windowsEdge), "Windows PC · Edge");
    assert.equal(deviceLabel(UA.macFirefox), "Mac · Firefox");
  });

  test("phones and tablets count as mobile, computers don't", () => {
    assert.equal(deviceInfo(UA.iphoneSafari).mobile, true);
    assert.equal(deviceInfo(UA.androidChrome).mobile, true);
    assert.equal(deviceInfo(UA.windowsEdge).mobile, false);
  });

  test("an empty or unknown user agent still gets a name", () => {
    assert.equal(deviceLabel(""), "Unknown device");
    assert.equal(deviceLabel(null), "Unknown device");
    assert.equal(deviceLabel("curl/8.5.0"), "Script");
  });
});

describe("geo", () => {
  test("a sign-in is named by city and country, falling back to region, then country", () => {
    assert.equal(locationLabel({ city: "Pune", region: "Maharashtra", country: "IN" }), "Pune, India");
    assert.equal(locationLabel({ region: "Maharashtra", country: "IN" }), "Maharashtra, India");
    assert.equal(locationLabel({ country: "in" }), "India");
    assert.equal(locationLabel({ city: "  Navi   Mumbai ", country: "IN" }), "Navi Mumbai, India");
    assert.equal(locationLabel({ city: "Singapore", country: "SG" }), "Singapore", "no 'Singapore, Singapore'");
  });

  test("unknown, Tor and missing geolocation give no place name", () => {
    assert.equal(locationLabel(undefined), "");
    assert.equal(locationLabel({}), "");
    assert.equal(locationLabel({ country: "XX" }), "");
    assert.equal(locationLabel({ country: "T1" }), "");
    assert.equal(locationLabel({ city: 42, country: null }), "");
  });

  test("the people list says how recently someone was active and whether they're still signed in", () => {
    const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
    assert.equal(activityLabel(ago(5_000), 1), "Active just now");
    assert.equal(activityLabel(ago(3 * 3_600_000 + 60_000), 2), "Active 3h ago");
    assert.equal(activityLabel(ago(2 * 86_400_000 + 60_000), 0), "Active 2d ago · signed out");
    assert.match(activityLabel(ago(40 * 86_400_000), 1), /^Last active \d{1,2} [A-Z][a-z]{2} \d{4}$/);
    assert.equal(activityLabel(null, 0), "Not signed in");
  });
});

describe("calendar", () => {
  test("months shift across year ends in both directions", () => {
    assert.equal(shiftMonth("2026-12", 1), "2027-01");
    assert.equal(shiftMonth("2026-01", -1), "2025-12");
    assert.equal(shiftMonth("2026-06", 0), "2026-06");
    assert.equal(shiftMonth("2026-06", -18), "2024-12");
  });

  test("days in a month include leap Februaries", () => {
    assert.equal(daysIn("2026-01"), 31);
    assert.equal(daysIn("2026-02"), 28);
    assert.equal(daysIn("2028-02"), 29);
    assert.equal(daysIn("2026-11"), 30);
  });

  test("weeks start on Sunday", () => {
    assert.equal(firstWeekday("2026-11"), 0);
    assert.equal(firstWeekday("2026-12"), 2);
  });

  test("the grid pads to whole weeks with blanks before the 1st and after the last day", () => {
    const dec = monthCells("2026-12");
    assert.equal(dec.length % 7, 0);
    assert.deepEqual(dec.slice(0, 3), [null, null, "2026-12-01"]);
    assert.equal(dec.filter(Boolean).length, 31);
    assert.equal(dec.at(-1), null);
    const nov = monthCells("2026-11");
    assert.equal(nov[0], "2026-11-01");
    assert.equal(nov.length, 35);
    assert.equal(monthCells("2026-02").length, 28);
    assert.ok(monthCells("2026-02").every(Boolean));
  });

  test("days shift across month and year edges", () => {
    assert.equal(shiftDay("2026-12-31", 1), "2027-01-01");
    assert.equal(shiftDay("2026-03-01", -1), "2026-02-28");
    assert.equal(shiftDay("2026-12-05", -7), "2026-11-28");
  });

  test("moving by months keeps the day number, clamped to the shorter month", () => {
    assert.equal(shiftDayByMonths("2026-01-31", 1), "2026-02-28");
    assert.equal(shiftDayByMonths("2028-01-31", 1), "2028-02-29");
    assert.equal(shiftDayByMonths("2026-03-15", -1), "2026-02-15");
    assert.equal(shiftDayByMonths("2026-12-10", 12), "2027-12-10");
  });

  test("keys move the selected day like a wall calendar", () => {
    const d = "2026-12-09";
    assert.equal(dayForKey(d, "ArrowLeft"), "2026-12-08");
    assert.equal(dayForKey(d, "ArrowRight"), "2026-12-10");
    assert.equal(dayForKey(d, "ArrowUp"), "2026-12-02");
    assert.equal(dayForKey(d, "ArrowDown"), "2026-12-16");
    assert.equal(dayForKey(d, "Home"), "2026-12-06");
    assert.equal(dayForKey(d, "End"), "2026-12-12");
    assert.equal(dayForKey(d, "PageUp"), "2026-11-09");
    assert.equal(dayForKey(d, "PageDown"), "2027-01-09");
    assert.equal(dayForKey(d, "PageUp", true), "2025-12-09");
    assert.equal(dayForKey(d, "PageDown", true), "2027-12-09");
    assert.equal(dayForKey(d, "Enter"), null);
    assert.equal(dayForKey(d, "a"), null);
  });

  test("arrow keys turn the page at the edges of the month", () => {
    assert.equal(dayForKey("2026-12-01", "ArrowLeft"), "2026-11-30");
    assert.equal(dayForKey("2026-12-29", "ArrowDown"), "2027-01-05");
  });

  test("the week ahead starts today, places charges on their due day and promises on their promise day", () => {
    const row = (id: number, dueDate: string, status: string, balance: number, promiseOn: string | null = null) => ({
      id,
      dueDate,
      status,
      amount: 10000,
      balance,
      followUp: promiseOn ? { promiseOn } : null,
    });
    const week = weekAhead(
      [
        row(1, "2026-12-05", "due", 10000),
        row(2, "2026-12-05", "overdue", 4000),
        row(3, "2026-12-09", "upcoming", 10000),
        row(4, "2026-11-05", "overdue", 6000, "2026-12-07"),
        row(5, "2026-12-11", "paid", 0),
        row(6, "2026-12-15", "upcoming", 10000),
        row(7, "2026-11-05", "paid", 0, "2026-12-06"),
        row(8, "2026-12-08", "due", 5000, "2026-12-08"),
      ],
      "2026-12-05",
    );
    assert.equal(week.length, 7);
    assert.equal(week[0].day, "2026-12-05");
    assert.equal(week[6].day, "2026-12-11");
    assert.deepEqual(
      week[0].due.map((r) => r.id),
      [2, 1],
    );
    assert.equal(week[0].top, "overdue");
    assert.equal(week[0].amount, 14000);
    assert.equal(week[1].promised.length, 0);
    assert.deepEqual(
      week[2].promised.map((r) => r.id),
      [4],
    );
    assert.equal(week[2].amount, 6000);
    assert.equal(week[3].amount, 5000);
    assert.equal(week[6].top, "paid");
    assert.equal(week[6].amount, 0);
    assert.equal(weekAhead([], "2026-12-29").at(-1)?.day, "2027-01-04");
  });
});

describe("streak", () => {
  let id = 0;
  function row(month: string, status: string, paidOn: (number | string)[] = [], extra: Partial<StreakRow> = {}): StreakRow {
    return {
      id: ++id,
      month,
      dueDate: `${month}-05`,
      status,
      overdue: status === "overdue",
      payments: paidOn.map((d) => ({
        status: "confirmed",
        paidOn: typeof d === "number" ? `${month}-${String(d).padStart(2, "0")}T10:00:00Z` : d,
      })),
      ...extra,
    };
  }

  test("a paid month is on time when its latest confirmed payment is on or before the due date", () => {
    assert.equal(markOf(row("2026-10", "paid", [5])), "ontime");
    assert.equal(markOf(row("2026-10", "paid", [1, 3])), "ontime");
    assert.equal(markOf(row("2026-10", "paid", [2, 9])), "late");
    assert.equal(markOf(row("2026-10", "paid")), "ontime");
  });

  test("rejected or pending payments don't settle a month", () => {
    const r = row("2026-10", "paid", [4]);
    r.payments.push({ status: "rejected", paidOn: "2026-10-20" });
    r.payments.push({ status: "pending", paidOn: "2026-10-21" });
    assert.equal(settledOn(r), "2026-10-04");
    assert.equal(markOf(r), "ontime");
  });

  test("unpaid months are overdue, awaiting confirmation or not due yet", () => {
    assert.equal(markOf(row("2026-10", "overdue")), "overdue");
    assert.equal(markOf(row("2026-10", "partial", [], { overdue: true })), "overdue");
    assert.equal(markOf(row("2026-10", "awaiting")), "awaiting");
    assert.equal(markOf(row("2026-12", "upcoming")), "open");
    assert.equal(markOf(row("2026-12", "due")), "open");
  });

  test("the streak counts back from the newest settled month and stops at the first late one", () => {
    const s = onTimeStreak([
      row("2026-07", "paid", [3]),
      row("2026-08", "paid", [12]),
      row("2026-09", "paid", [4]),
      row("2026-10", "paid", [5]),
      row("2026-11", "paid", [1]),
    ]);
    assert.equal(s.streak, 3);
    assert.equal(s.onTime, 4);
    assert.equal(s.settled, 5);
    assert.deepEqual(
      s.recent.map((x) => x.r.month),
      ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11"],
    );
  });

  test("months not due yet or awaiting confirmation at the newest end don't break the streak", () => {
    const s = onTimeStreak([row("2026-12", "upcoming"), row("2026-11", "awaiting"), row("2026-10", "paid", [5]), row("2026-09", "paid", [2])]);
    assert.equal(s.streak, 2);
  });

  test("an overdue month ends the streak, even before older on-time months", () => {
    const s = onTimeStreak([row("2026-11", "overdue"), row("2026-10", "paid", [1]), row("2026-09", "paid", [1])]);
    assert.equal(s.streak, 0);
    assert.equal(s.onTime, 2);
  });

  test("only the last twelve months are in the strip, oldest first, and input order doesn't matter", () => {
    const ledger = Array.from({ length: 15 }, (_, i) => {
      const m = `2026-${String((i % 12) + 1).padStart(2, "0")}`;
      return row(i < 12 ? m : m.replace("2026", "2027"), "paid", [1]);
    });
    const s = onTimeStreak(ledger.reverse());
    assert.equal(s.recent.length, 12);
    assert.equal(s.recent[0].r.month, "2026-04");
    assert.equal(s.recent.at(-1)?.r.month, "2027-03");
    assert.equal(s.streak, 15);
  });

  test("an empty ledger has no streak", () => {
    const s = onTimeStreak([]);
    assert.equal(s.streak, 0);
    assert.equal(s.recent.length, 0);
    assert.equal(s.settled, 0);
  });
});
