import assert from "node:assert/strict";
import { test } from "node:test";
import { errorSummary, routeLabel } from "../../server/core/log.ts";
import { hashPin, UpstreamError, verifyPin } from "../../server/core/util.ts";
import { livingSince } from "../../server/domain/requestAccess.ts";
import { maskName } from "../../shared/mask.ts";

test("public receipts show only the first letter of each name", () => {
  assert.equal(maskName("  Asha   Verma "), "A••• V•••");
  assert.equal(maskName("आशा"), "आ•••");
  assert.equal(maskName(""), "");
});

test("logs keep an error's name and codes, never its message", () => {
  const refused = Object.assign(new Error("Key (email)=(asha@example.com) already exists"), { code: "23505", constraint_name: "users_email_uq" });
  const wrapped = new Error("Failed query with asha@example.com", { cause: refused });
  assert.equal(errorSummary(wrapped), "name=Error code=23505 constraint=users_email_uq");
  assert.equal(errorSummary(new UpstreamError("Supabase Auth", 500)), "name=UpstreamError status=500");
  assert.equal(errorSummary("asha@example.com"), "name=Error");
});

test("logged routes leave out ids, codes and tokens", () => {
  assert.equal(routeLabel("GET", "/api/verify/1a-Zz9_secret"), "GET /api/verify/:value");
  assert.equal(routeLabel("DELETE", "/api/members/u_abc123"), "DELETE /api/members/:value");
});

test("an invite PIN needs the server secret that made it", async () => {
  const stored = await hashPin("042917", "first secret");
  assert.ok(!stored.includes("042917"));
  assert.equal(await verifyPin("042917", stored, "first secret"), true);
  assert.equal(await verifyPin("042918", stored, "first secret"), false);
  assert.equal(await verifyPin("042917", stored, "second secret"), false);
});

test("a tenant's view of a unit starts on the day their tenancy began in India", () => {
  const since = livingSince(
    [7],
    [
      { unitId: 1, tenantId: 7, status: "active", startDate: "2026-04-01" },
      { unitId: 2, tenantId: 7, status: "ended", startDate: "2025-04-01" },
      { unitId: 3, tenantId: 8, status: "active", startDate: "2026-04-01" },
    ],
  );
  assert.deepEqual([...since], [[1, new Date("2026-03-31T18:30:00.000Z")]]);
});
