import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { Hono } from "hono";
import { rememberPassword, requirePassword, type Env } from "../../server/core/auth.ts";
import { setBindings } from "../../server/core/util.ts";
import { passwordJustTyped } from "../../server/routes/auth.ts";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const HTTPS = "https://pos.test";

const app = new Hono<Env>();
app.post("/confirm", async (c) => {
  await rememberPassword(c);
  return c.json({ ok: true });
});
app.get("/sensitive", requirePassword, (c) => c.json({ ok: true }));

beforeEach(() => setBindings({ SIGNING_SECRET: "s".repeat(40) }));

const session = (token: string) => `__Host-pos_session=${token}`;
const open = async (cookie: string) => await app.request(`${HTTPS}/sensitive`, { headers: { cookie } });

async function confirm(token: string) {
  const res = await app.request(`${HTTPS}/confirm`, { method: "POST", headers: { cookie: session(token) } });
  return res.headers.get("set-cookie") ?? "";
}

test("a sensitive action is refused until the password is typed, then allowed for five minutes", async () => {
  mock.timers.enable({ apis: ["Date"], now: NOW });
  try {
    const before = await open(session("mine"));
    assert.equal(before.status, 403);
    assert.equal(((await before.json()) as { code: string }).code, "password_needed");

    const set = await confirm("mine");
    assert.match(set, /^__Host-pos_confirm=/);
    for (const part of ["HttpOnly", "Secure", "SameSite=Strict", "Path=/"]) assert.ok(set.includes(part), part);

    const cookie = `${session("mine")}; ${set.split(";")[0]}`;
    assert.equal((await open(cookie)).status, 200);
    mock.timers.setTime(NOW + 5 * MINUTE - 1);
    assert.equal((await open(cookie)).status, 200);
    mock.timers.setTime(NOW + 5 * MINUTE);
    assert.equal((await open(cookie)).status, 403);
  } finally {
    mock.timers.reset();
  }
});

test("a confirmation can't be moved to another session, extended or used without one", async () => {
  const pair = (await confirm("mine")).split(";")[0];
  assert.equal((await open(`${session("mine")}; ${pair}`)).status, 200);
  assert.equal((await open(`${session("someone-else")}; ${pair}`)).status, 403);
  assert.equal((await open(pair)).status, 403);
  const [name, value] = pair.split("=");
  const [until, mac] = value.split(".");
  assert.equal((await open(`${session("mine")}; ${name}=${Number(until) + MINUTE}.${mac}`)).status, 403);
});

test("only a password typed in the last few minutes counts, not a renewed or emailed sign-in", () => {
  const token = (amr: unknown) => `h.${btoa(JSON.stringify({ amr }))}.s`;
  const secondsAgo = (s: number) => NOW / 1000 - s;
  assert.equal(passwordJustTyped(token([{ method: "password", timestamp: secondsAgo(10) }]), NOW), true);
  assert.equal(passwordJustTyped(token([{ method: "password", timestamp: secondsAgo(301) }]), NOW), false);
  assert.equal(passwordJustTyped(token([{ method: "otp", timestamp: secondsAgo(10) }]), NOW), false);
  assert.equal(passwordJustTyped(token(undefined), NOW), false);
  assert.equal(passwordJustTyped("not a token", NOW), false);
});
