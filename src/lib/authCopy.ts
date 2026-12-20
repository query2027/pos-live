export type AuthErrorCode =
  | "invalid_credentials"
  | "email_not_confirmed"
  | "user_already_exists"
  | "over_request_rate_limit"
  | "over_email_send_rate_limit"
  | "weak_password"
  | "same_password"
  | "otp_expired"
  | "session_expired"
  | "signup_disabled"
  | "offline"
  | "network"
  | "unavailable"
  | "unknown";

export type AuthAction = "signInInstead" | "resendConfirmation" | "newLink" | "retry";

export interface AuthCopy {
  code: AuthErrorCode;
  message: string;
  action?: AuthAction;
  field?: "email" | "password";
  cooldown?: number;
  report: boolean;
}

export const AUTH_COPY: Record<AuthErrorCode, Omit<AuthCopy, "code">> = {
  invalid_credentials: {
    message: "That email and password don't match. Check them and try again, or reset your password.",
    field: "password",
    report: false,
  },
  email_not_confirmed: {
    message: "Your email isn't confirmed yet. Open the link we sent you, or we can send a new one.",
    action: "resendConfirmation",
    report: false,
  },
  user_already_exists: {
    message: "This email already has a pOS account. Sign in instead, or reset your password if you've forgotten it.",
    action: "signInInstead",
    field: "email",
    report: false,
  },
  over_request_rate_limit: {
    message: "Too many tries for now. Wait a minute, then try again.",
    cooldown: 60,
    report: false,
  },
  over_email_send_rate_limit: {
    message: "We've sent several emails to this address already. Wait a minute before asking for another.",
    cooldown: 60,
    report: false,
  },
  weak_password: {
    message: "Choose a stronger password: 8 or more characters that aren't easy to guess.",
    field: "password",
    report: false,
  },
  same_password: {
    message: "That's your current password. Choose a new one.",
    field: "password",
    report: false,
  },
  otp_expired: {
    message: "This link has expired or has already been used. We can send you a new one.",
    action: "newLink",
    report: false,
  },
  session_expired: {
    message: "This page has been open too long and your link has expired. We can send you a new one.",
    action: "newLink",
    report: false,
  },
  signup_disabled: {
    message: "New sign-ups are closed right now. If you were invited, open the invite link the owner sent you.",
    report: false,
  },
  offline: {
    message: "You're offline. Connect to the internet, then try again.",
    action: "retry",
    report: false,
  },
  network: {
    message: "Couldn't reach pOS. Check your connection and try again.",
    action: "retry",
    report: false,
  },
  unavailable: {
    message: "Sign-in isn't available right now. Try again in a few minutes.",
    action: "retry",
    report: false,
  },
  unknown: {
    message: "Something went wrong on our side. Try again in a moment.",
    action: "retry",
    report: true,
  },
};

const ALIASES: Record<string, AuthErrorCode> = {
  invalid_credentials: "invalid_credentials",
  invalid_grant: "invalid_credentials",
  email_not_confirmed: "email_not_confirmed",
  user_already_exists: "user_already_exists",
  email_exists: "user_already_exists",
  user_exists: "user_already_exists",
  over_request_rate_limit: "over_request_rate_limit",
  over_email_send_rate_limit: "over_email_send_rate_limit",
  over_sms_send_rate_limit: "over_email_send_rate_limit",
  weak_password: "weak_password",
  same_password: "same_password",
  otp_expired: "otp_expired",
  flow_state_expired: "otp_expired",
  flow_state_not_found: "otp_expired",
  bad_code_verifier: "otp_expired",
  session_not_found: "session_expired",
  session_expired: "session_expired",
  refresh_token_not_found: "session_expired",
  signup_disabled: "signup_disabled",
  email_provider_disabled: "signup_disabled",
  backend_unavailable: "unavailable",
  auth_unavailable: "unavailable",
};

export const AUTH_ACTION_LABEL: Record<AuthAction, string> = {
  signInInstead: "Sign in instead",
  resendConfirmation: "Send a new confirmation link",
  newLink: "Send me a new link",
  retry: "Try again",
};

export class AuthUnavailableError extends Error {
  code = "auth_unavailable";
  status = 503;
  constructor() {
    super("auth_unavailable");
    this.name = "AuthUnavailableError";
  }
}

const isOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;

export function authErrorCode(e: unknown, online = isOnline()): AuthErrorCode {
  if (!online) return "offline";
  if (!e || typeof e !== "object") return "unknown";
  const err = e as { code?: unknown; status?: unknown; name?: unknown };
  const code = typeof err.code === "string" ? err.code : "";
  const status = typeof err.status === "number" ? err.status : undefined;
  if (code && ALIASES[code]) return ALIASES[code];
  if (err.name === "AuthRetryableFetchError" || status === 0 || e instanceof TypeError) return "network";
  if (status === 429) return "over_request_rate_limit";
  if (status === 503 || status === 502 || status === 504) return "unavailable";
  return "unknown";
}

export function authReportMessage(e: unknown, where: string): string {
  const err = (e ?? {}) as { name?: unknown; code?: unknown; status?: unknown };
  const word = (v: unknown) => (typeof v === "string" ? v.replace(/[^\w.-]/g, "").slice(0, 60) : "");
  const parts = [word(err.name) || "Error", word(err.code), typeof err.status === "number" ? String(err.status) : ""];
  return `auth: ${word(where) || "auth"}: ${parts.filter(Boolean).join(" ")}`;
}

export function authCopy(e: unknown, online = isOnline()): AuthCopy {
  const code = authErrorCode(e, online);
  return { code, ...AUTH_COPY[code] };
}

export function linkErrorCode(params: URLSearchParams): AuthErrorCode | null {
  if (!params.get("error") && !params.get("error_code") && !params.get("error_description")) return null;
  const code = params.get("error_code") ?? "";
  const mapped = ALIASES[code];
  if (mapped) return mapped;
  return params.get("error") === "access_denied" ? "otp_expired" : "unknown";
}

export const FIELD_COPY = {
  nameMissing: "Enter your name.",
  emailMissing: "Enter your email address.",
  emailInvalid: "Enter a valid email address, like name@example.com.",
  emailForForgot: "Enter your email above, then tap Forgot password.",
  passwordMissing: "Enter your password.",
  passwordShort: "Use at least 8 characters.",
  passwordMismatch: "The two passwords don't match.",
  confirmMissing: "Type your new password again.",
  capsLock: "Caps Lock is on.",
} as const;

export const tidyEmail = (v: string) => v.trim().toLowerCase();

export function countdownLabel(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const PASSWORD_CHANGE_COPY = {
  currentMissing: "Enter your current password.",
  currentWrong: "That isn't your current password. Check it and try again.",
  confirmMismatch: "The new passwords don't match.",
} as const;

export type JoinErrorCode =
  "pin_missing" | "pin_wrong" | "pin_locked" | "invite_invalid" | "invite_used" | "invite_expired" | "invite_unlinked" | "account_in_use" | "tenant_joined";

export interface JoinCopy {
  code: JoinErrorCode | AuthErrorCode;
  message: string;
  vars?: Record<string, string | number>;
  action?: AuthAction;
  field?: "pin";
  cooldown?: number;
  final?: boolean;
}

export const JOIN_COPY: Record<JoinErrorCode, { message: string; field?: "pin"; final?: boolean }> = {
  pin_missing: { message: "Enter the 6-digit PIN the owner gave you.", field: "pin" },
  pin_wrong: { message: "That PIN doesn't match. Check it with the owner and try again.", field: "pin" },
  pin_locked: { message: "This invite is locked after too many wrong PINs. Ask the owner for a new one.", final: true },
  invite_invalid: { message: "This invite link isn't valid. Check that you opened the full link the owner sent you.", final: true },
  invite_used: { message: "This invite has already been used. If that was you, sign in.", final: true },
  invite_expired: { message: "This invite has expired. Ask the owner to send you a new one.", final: true },
  invite_unlinked: { message: "This invite isn't linked to a tenant yet. Ask the owner to send you a new one." },
  account_in_use: { message: "This account is already set up in pOS. Sign in with a different email to accept this invite." },
  tenant_joined: { message: "Someone has already joined as this tenant. Ask the owner for help." },
};

export const PIN_TRIES_LEFT = { one: "That PIN doesn't match. 1 try left.", other: "That PIN doesn't match. {n} tries left." } as const;

const isJoinCode = (c: unknown): c is JoinErrorCode => typeof c === "string" && Object.hasOwn(JOIN_COPY, c);

export function joinCopy(e: unknown, fallback: (e: unknown) => AuthCopy): JoinCopy {
  const err = (e ?? {}) as { code?: unknown; data?: { left?: unknown } };
  if (isJoinCode(err.code)) {
    const c = JOIN_COPY[err.code];
    const left = typeof err.data?.left === "number" && err.data.left > 0 ? err.data.left : 0;
    if (err.code === "pin_wrong" && left) return { code: err.code, ...c, message: left === 1 ? PIN_TRIES_LEFT.one : PIN_TRIES_LEFT.other, vars: { n: left } };
    return { code: err.code, ...c };
  }
  const { code, message, action, cooldown } = fallback(e);
  return { code, message, action, cooldown };
}
