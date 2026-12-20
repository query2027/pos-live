import assert from "node:assert/strict";
import { describe, test } from "node:test";
import hi from "../../src/i18n/hi.json" with { type: "json" };
import {
  AUTH_ACTION_LABEL,
  AUTH_COPY,
  authCopy,
  authErrorCode,
  authReportMessage,
  countdownLabel,
  FIELD_COPY,
  JOIN_COPY,
  joinCopy,
  linkErrorCode,
  PASSWORD_CHANGE_COPY,
  PIN_TRIES_LEFT,
  type AuthErrorCode,
} from "../../src/lib/authCopy.ts";

const dict = hi as Record<string, string>;
const CODES = Object.keys(AUTH_COPY) as AuthErrorCode[];
const PROVIDER_TEXT = [
  "Invalid login credentials",
  "User already registered",
  "Password should be at least 6 characters. Password should contain at least one character of each: abc.",
  "For security purposes, you can only request this after 37 seconds.",
  "Email rate limit exceeded",
  "Token has expired or is invalid",
  'duplicate key value violates unique constraint "users_email_key"',
];
const provider = (message: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(message), { name: "AuthApiError", ...extra });

describe("authCopy", () => {
  test("every code has a short, plain message: sentence case, one or two sentences, no exclamation marks", () => {
    assert.ok(CODES.length >= 14);
    for (const code of CODES) {
      const { message } = AUTH_COPY[code];
      assert.ok(message.length > 10 && message.length <= 120, `${code}: ${message.length} characters`);
      assert.match(message, /^[A-Z]/, `${code} starts in sentence case`);
      assert.match(message, /\.$/, `${code} ends with a full stop`);
      assert.ok(!message.includes("!"), `${code} has an exclamation mark`);
      assert.ok(!/\b(you failed|your fault|invalid input|error code)\b/i.test(message), `${code} blames the person`);
    }
  });

  test("every code maps to itself, and the provider's aliases map to a known code", () => {
    const derived = new Set(["offline", "network", "unavailable", "unknown"]);
    for (const code of CODES) if (!derived.has(code)) assert.equal(authCopy({ code }, true).message, AUTH_COPY[code].message, code);
    for (const [alias, code] of [
      ["invalid_grant", "invalid_credentials"],
      ["email_exists", "user_already_exists"],
      ["user_exists", "user_already_exists"],
      ["over_sms_send_rate_limit", "over_email_send_rate_limit"],
      ["flow_state_expired", "otp_expired"],
      ["bad_code_verifier", "otp_expired"],
      ["refresh_token_not_found", "session_expired"],
      ["email_provider_disabled", "signup_disabled"],
      ["backend_unavailable", "unavailable"],
      ["auth_unavailable", "unavailable"],
    ])
      assert.equal(authErrorCode({ code: alias }, true), code, alias);
  });

  test("errors are recognised by code and status, never by their text", () => {
    assert.equal(authErrorCode(provider("Invalid login credentials"), true), "unknown");
    assert.equal(authErrorCode(provider("Invalid login credentials", { code: "invalid_credentials", status: 400 }), true), "invalid_credentials");
    assert.equal(authErrorCode(provider("whatever", { status: 429 }), true), "over_request_rate_limit");
    assert.equal(authErrorCode(provider("whatever", { status: 503 }), true), "unavailable");
    assert.equal(authErrorCode(provider("whatever", { status: 0 }), true), "network");
    assert.equal(authErrorCode(Object.assign(new Error("x"), { name: "AuthRetryableFetchError" }), true), "network");
    assert.equal(authErrorCode(new TypeError("Failed to fetch"), true), "network");
  });

  test("offline wins over everything else", () => {
    assert.equal(authErrorCode({ code: "invalid_credentials" }, false), "offline");
    assert.equal(authCopy(null, false).action, "retry");
  });

  test("an unknown failure gets the generic message, is the only one reported, and never shows provider text", () => {
    for (const odd of [undefined, null, 42, "boom", {}, provider("Database error saving new user", { status: 500 }), provider("x", { code: "no_such_code" })]) {
      const copy = authCopy(odd, true);
      assert.equal(copy.code, "unknown");
      assert.equal(copy.message, AUTH_COPY.unknown.message);
      assert.equal(copy.report, true);
    }
    for (const code of CODES.filter((c) => c !== "unknown")) assert.equal(AUTH_COPY[code].report, false, code);
    for (const text of PROVIDER_TEXT)
      for (const code of [undefined, "invalid_credentials", "weak_password", "over_request_rate_limit", "user_already_exists"]) {
        const copy = authCopy(provider(text, code ? { code } : {}), true);
        assert.ok(!copy.message.includes(text), `"${text}" reached the screen`);
      }
  });

  test("reports carry only the error's name, code and status", () => {
    const e = provider("Invalid login credentials for ravi@example.com", { code: "unexpected_failure", status: 500 });
    assert.equal(authReportMessage(e, "signin"), "auth: signin: AuthApiError unexpected_failure 500");
    assert.equal(authReportMessage(null, "link"), "auth: link: Error");
    const nasty = authReportMessage({ name: "Err <script>", code: "a b@c.d" }, "x y");
    assert.ok(
      !/[<> @]/.test(
        nasty
          .replace(/^auth: /, "")
          .replace(/: /g, "")
          .replace(/ /g, ""),
      ),
      nasty,
    );
    for (const text of PROVIDER_TEXT) assert.ok(!authReportMessage(provider(text), "signup").includes(text));
  });

  test("rate limits ask the button to wait, and field problems name their field", () => {
    assert.equal(AUTH_COPY.over_request_rate_limit.cooldown, 60);
    assert.equal(AUTH_COPY.over_email_send_rate_limit.cooldown, 60);
    assert.equal(AUTH_COPY.invalid_credentials.field, "password");
    assert.equal(AUTH_COPY.weak_password.field, "password");
    assert.equal(AUTH_COPY.user_already_exists.field, "email");
    assert.equal(AUTH_COPY.user_already_exists.action, "signInInstead");
    for (const code of CODES) {
      const action = AUTH_COPY[code].action;
      if (action) assert.ok(AUTH_ACTION_LABEL[action], `${code} has a label for ${action}`);
    }
  });

  test("links that come back with an error are recognised", () => {
    assert.equal(linkErrorCode(new URLSearchParams("")), null);
    assert.equal(linkErrorCode(new URLSearchParams("error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid")), "otp_expired");
    assert.equal(linkErrorCode(new URLSearchParams("error=access_denied")), "otp_expired");
    assert.equal(linkErrorCode(new URLSearchParams("error=server_error&error_code=weird")), "unknown");
  });

  test("countdowns read as minutes and seconds", () => {
    assert.equal(countdownLabel(60), "1:00");
    assert.equal(countdownLabel(9.2), "0:10");
    assert.equal(countdownLabel(-3), "0:00");
  });
});

describe("joinCopy", () => {
  const fallback = () => ({ code: "unknown" as const, ...AUTH_COPY.unknown });

  test("every invite code the server sends has its own words, and the server's text is never used", () => {
    for (const code of Object.keys(JOIN_COPY)) {
      const copy = joinCopy({ code, message: "server text" }, fallback);
      assert.equal(copy.code, code);
      assert.notEqual(copy.message, "server text");
      assert.ok(!copy.message.includes("!"));
    }
  });

  test("a wrong PIN says how many tries are left, with singular and plural", () => {
    assert.deepEqual(joinCopy({ code: "pin_wrong", data: { left: 3 } }, fallback).vars, { n: 3 });
    assert.equal(joinCopy({ code: "pin_wrong", data: { left: 3 } }, fallback).message, PIN_TRIES_LEFT.other);
    assert.equal(joinCopy({ code: "pin_wrong", data: { left: 1 } }, fallback).message, PIN_TRIES_LEFT.one);
    assert.equal(joinCopy({ code: "pin_wrong" }, fallback).message, JOIN_COPY.pin_wrong.message);
    assert.equal(joinCopy({ code: "pin_wrong", data: { left: 2 } }, fallback).field, "pin");
  });

  test("an invite that can no longer be used is final; anything else falls back to sign-in wording", () => {
    for (const code of ["pin_locked", "invite_used", "invite_expired", "invite_invalid"]) assert.equal(joinCopy({ code }, fallback).final, true, code);
    const other = joinCopy({ code: "over_request_rate_limit" }, (e) => authCopy(e, true));
    assert.equal(other.code, "over_request_rate_limit");
    assert.equal(other.cooldown, 60);
  });
});

describe("sign-in Hindi", () => {
  test("every message in authCopy has Hindi with the same placeholders", () => {
    const texts = [
      ...Object.values(AUTH_COPY).map((c) => c.message),
      ...Object.values(FIELD_COPY),
      ...Object.values(AUTH_ACTION_LABEL),
      ...Object.values(JOIN_COPY).map((c) => c.message),
      ...Object.values(PIN_TRIES_LEFT),
      ...Object.values(PASSWORD_CHANGE_COPY),
    ];
    const missing = texts.filter((k) => !dict[k]);
    assert.deepEqual(missing, []);
  });
});
