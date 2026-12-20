import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { firstProblem, ONBOARDING_COPY, ONBOARDING_FIELDS, ONBOARDING_NAME_MAX, onboardingName, onboardingProblems } from "../../src/lib/onboarding.ts";
import { PHONE_INVALID, PHONE_ONE } from "../../shared/validate.ts";
import hi from "../../src/i18n/hi.json" with { type: "json" };

const dict = hi as Record<string, string>;
const ok = { fullName: "Asha Rao", phone: "", upiId: "" };

describe("first-run setup checks", () => {
  test("a name alone is enough: phone and UPI ID can be added later", () => {
    assert.deepEqual(onboardingProblems(ok), {});
    assert.deepEqual(onboardingProblems({ fullName: "Asha", phone: "98450 12345", upiId: "asha@okhdfcbank" }), {});
  });

  test("a missing name, or one made only of spaces and invisible characters, is a problem under the name", () => {
    for (const fullName of ["", "   ", "\u200B\u200B", "\u0007 \t"])
      assert.deepEqual(onboardingProblems({ ...ok, fullName }), { name: ONBOARDING_COPY.nameMissing }, JSON.stringify(fullName));
  });

  test("phone problems use the same words as the server", () => {
    assert.deepEqual(onboardingProblems({ ...ok, phone: "12345" }), { phone: PHONE_INVALID });
    assert.deepEqual(onboardingProblems({ ...ok, phone: "98450 12345 / 98450 12346" }), { phone: PHONE_ONE });
    assert.deepEqual(onboardingProblems({ ...ok, phone: "+91 98450 12345" }), {});
  });

  test("a UPI ID without a handle is a problem, and capitals are fine", () => {
    assert.ok(onboardingProblems({ ...ok, upiId: "asha" }).upi);
    assert.ok(onboardingProblems({ ...ok, upiId: "asha@" }).upi);
    assert.deepEqual(onboardingProblems({ ...ok, upiId: "Asha.Rao@OKHDFCBANK" }), {});
  });

  test("every problem is reported at once, and focus goes to the first field on screen", () => {
    const all = onboardingProblems({ fullName: "", phone: "12", upiId: "x" });
    assert.deepEqual(Object.keys(all).sort(), ["name", "phone", "upi"]);
    assert.equal(firstProblem(all), "name");
    assert.equal(firstProblem({ upi: "x", phone: "y" }), "phone");
    assert.equal(firstProblem({ upi: "x" }), "upi");
    assert.equal(firstProblem({}), undefined);
    assert.deepEqual([...ONBOARDING_FIELDS], ["name", "phone", "upi"]);
  });

  test("the name is cleaned the way the server stores it", () => {
    assert.equal(onboardingName("  Asha   Rao  "), "Asha Rao");
    assert.equal(onboardingName("As\u200Bha"), "Asha");
    assert.equal(onboardingName("A".repeat(120)).length, ONBOARDING_NAME_MAX);
  });

  test("every setup message has Hindi", () => {
    for (const text of Object.values(ONBOARDING_COPY)) assert.ok(dict[text], `no Hindi for "${text}"`);
  });
});
