import assert from "node:assert/strict";
import { test } from "node:test";
import { handle, type PagesEnv } from "../../server/handler.ts";

const env: PagesEnv = { ASSETS: { fetch: async () => new Response("asset") } };
const send = (path: string, init?: RequestInit) => handle(new Request(`https://pos.test${path}`, init), env, () => {});

test("every API reply carries the security headers", async () => {
  const res = await send("/api/me");
  assert.equal(res.status, 401);
  assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'.*sandbox/);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
});

test("a change sent from another site is refused", async () => {
  assert.equal((await send("/api/properties", { method: "POST" })).status, 403);
  assert.equal((await send("/api/auth/signout", { method: "POST" })).status, 403);
});

test("over HTTPS, only the protected session cookie signs anyone in", async () => {
  assert.equal((await send("/api/me", { headers: { cookie: "pos_session=abc" } })).status, 401);
  assert.equal((await send("/api/me", { headers: { authorization: "Bearer abc" } })).status, 401);
});
