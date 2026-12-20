import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Field, Spinner, useOnlineNow, useToast } from "../../components/kit";
import { I } from "../../components/icons";
import { useT } from "../../lib/i18n";
import { AUTH_ACTION_LABEL, authCopy, countdownLabel, FIELD_COPY, tidyEmail, type AuthAction, type AuthCopy } from "../../lib/authCopy";
import { reportAuthError, sendNewLink, type LinkKind } from "../../lib/supabase";
import { ApiError } from "../../lib/api";
import { normalizeEmail, passwordProblem } from "../../../shared/validate";
import "../../styles/auth-parts.css";

export function useCountdown() {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until <= Date.now()) return;
    const id = window.setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= until) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [until]);
  const start = useCallback((seconds: number) => {
    const n = Date.now();
    setNow(n);
    setUntil(n + seconds * 1000);
  }, []);
  return { left: Math.max(0, Math.ceil((until - now) / 1000)), start };
}

export function describeFailure(e: unknown, where: string): AuthCopy {
  const copy = authCopy(e);
  if (copy.code === "unknown" && e instanceof ApiError && e.status >= 400 && e.status < 500 && e.message) {
    return { ...copy, message: e.message, action: undefined, report: false };
  }
  if (copy.report) reportAuthError(e, where);
  return copy;
}

export function emailProblem(email: string): string {
  if (!email.trim()) return FIELD_COPY.emailMissing;
  return normalizeEmail(email).ok ? "" : FIELD_COPY.emailInvalid;
}

export function newPasswordProblem(pw: string): string {
  if ([...pw].length < 8) return FIELD_COPY.passwordShort;
  return passwordProblem(pw) ?? "";
}

export function FieldNote({ id, text, tone = "error" }: { id: string; text: string; tone?: "error" | "hint" }) {
  const t = useT();
  if (!text) return null;
  return (
    <p id={id} className={`field-note ${tone === "error" ? "is-error" : ""}`}>
      {t(text)}
    </p>
  );
}

export function AuthFailure({
  id,
  copy,
  onAction,
  busy,
  hideAction,
}: {
  id?: string;
  copy: { message: string; action?: AuthAction; vars?: Record<string, string | number> } | null;
  onAction?: (a: AuthAction) => void;
  busy?: boolean;
  hideAction?: AuthAction[];
}) {
  const t = useT();
  if (!copy) return null;
  const action = copy.action && onAction && !hideAction?.includes(copy.action) ? copy.action : undefined;
  return (
    <div id={id} className="form-error" role="alert">
      <span className="grow">
        {t(copy.message, copy.vars)}
        {action && (
          <button type="button" className="form-error-action" onClick={() => onAction?.(action)} disabled={busy} aria-busy={busy || undefined}>
            {busy ? <Spinner size={16} /> : action === "retry" ? <I.refresh aria-hidden="true" /> : null}
            {t(AUTH_ACTION_LABEL[action])}
          </button>
        )}
      </span>
    </div>
  );
}

export function usePasswordField({
  id,
  label = "Password",
  value,
  onChange,
  onBlur,
  error,
  isNew,
  placeholder,
  inputRef,
  autoFocus,
  showLength = isNew,
  failedBy,
}: {
  id: string;
  label?: string;
  value: string;
  onChange: (v: string) => void;
  onBlur?: () => void;
  error: string;
  isNew: boolean;
  placeholder?: string;
  inputRef?: React.Ref<HTMLInputElement>;
  autoFocus?: boolean;
  showLength?: boolean;
  failedBy?: string;
}) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const [caps, setCaps] = useState(false);
  const described = [error ? `${id}-error` : "", failedBy ?? "", showLength ? `${id}-hint` : "", caps ? `${id}-caps` : ""].filter(Boolean).join(" ");
  return {
    field: (
      <Field
        id={id}
        label={label}
        type={shown ? "text" : "password"}
        value={value}
        onChange={onChange}
        onBlur={() => {
          setCaps(false);
          onBlur?.();
        }}
        onKeyEvent={(e) => setCaps(e.getModifierState?.("CapsLock") ?? false)}
        placeholder={placeholder}
        autoComplete={isNew ? "new-password" : "current-password"}
        invalid={!!error || !!failedBy}
        describedBy={described}
        inputRef={inputRef}
        autoFocus={autoFocus}
        trailing={
          <button
            type="button"
            className="pw-toggle"
            aria-controls={id}
            aria-label={shown ? t("Hide password") : t("Show password")}
            onClick={() => setShown((s) => !s)}
          >
            {shown ? t("Hide") : t("Show")}
          </button>
        }
      />
    ),
    notes: (
      <>
        <FieldNote id={`${id}-error`} text={error} />
        {showLength && (
          <p id={`${id}-hint`} className={`field-note ${[...value].length >= 8 ? "is-met" : ""}`} aria-live="polite">
            {[...value].length >= 8 ? <I.check aria-hidden="true" /> : null}
            {t("8+ characters")}
            {[...value].length >= 8 && <span className="tw:sr-only"> {t("(done)")}</span>}
          </p>
        )}
        {caps && (
          <p id={`${id}-caps`} className="field-note" role="status">
            {t(FIELD_COPY.capsLock)}
          </p>
        )}
      </>
    ),
  };
}

export function EmailSent({
  what,
  email,
  cooldown,
  onResend,
  busy,
  failure,
  onChangeEmail,
  onBack,
}: {
  what: LinkKind;
  email: string;
  cooldown: number;
  onResend: () => void;
  busy: boolean;
  failure: AuthCopy | null;
  onChangeEmail: () => void;
  onBack?: () => void;
}) {
  const t = useT();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="stack-12 email-sent">
      <div role="status">
        <h3 ref={heading} tabIndex={-1} className="t-title3 email-sent-title">
          {t("Check your email")}
        </h3>
        <p className="t-sub">
          {what === "confirm"
            ? t("We sent a confirmation link to {email}. Open it to finish creating your account.", { email })
            : t("If {email} has a pOS account, we've sent it a link to choose a new password.", { email })}
        </p>
        <p className="t-foot c2">{t("It can take a minute to arrive. Not there? Check your spam or promotions folder.")}</p>
      </div>
      <AuthFailure copy={failure} hideAction={["retry"]} />
      <button type="button" className="btn tinted" onClick={onResend} disabled={busy || cooldown > 0} aria-busy={busy || undefined}>
        {busy ? <Spinner /> : cooldown > 0 ? t("Resend in {time}", { time: countdownLabel(cooldown) }) : t("Resend email")}
      </button>
      <button type="button" className="btn gray" onClick={onChangeEmail}>
        {what === "confirm" ? t("Change email") : t("Use a different email")}
      </button>
      {onBack && (
        <button type="button" className="t-sub c-accent auth-link" onClick={onBack}>
          {t("Back to sign in")}
        </button>
      )}
    </div>
  );
}

export function NewLinkForm({ kind, intro }: { kind: LinkKind; intro?: ReactNode }) {
  const t = useT();
  const toast = useToast();
  const online = useOnlineNow();
  const id = `nl${useId().replace(/[^\w-]/g, "")}`;
  const [email, setEmail] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthCopy | null>(null);
  const [sentTo, setSentTo] = useState("");
  const cooldown = useCountdown();
  const input = useRef<HTMLInputElement>(null);
  const problem = touched ? emailProblem(email) : "";

  const send = async () => {
    setTouched(true);
    setFailure(null);
    if (emailProblem(email)) return input.current?.focus();
    const addr = tidyEmail(email);
    setEmail(addr);
    setBusy(true);
    try {
      await sendNewLink(kind, addr);
      if (sentTo) toast("We sent another email");
      setSentTo(addr);
      cooldown.start(60);
    } catch (e) {
      const copy = describeFailure(e, "new-link");
      if (copy.cooldown) cooldown.start(copy.cooldown);
      setFailure(copy);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="stack-12 new-link"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {intro}
      {sentTo ? (
        <div role="status">
          <p className="t-sub">{t("If {email} has a pOS account, a new link is on its way.", { email: sentTo })}</p>
          <p className="t-foot c2">{t("It can take a minute to arrive. Not there? Check your spam or promotions folder.")}</p>
        </div>
      ) : (
        <>
          <div className="list">
            <Field
              id={`${id}-email`}
              label="Email"
              type="email"
              inputMode="email"
              value={email}
              onChange={setEmail}
              onBlur={() => {
                setTouched(true);
                setEmail((v) => tidyEmail(v));
              }}
              placeholder="you@example.com"
              autoComplete="email"
              invalid={!!problem}
              describedBy={problem ? `${id}-email-error` : undefined}
              inputRef={input}
              enterKeyHint="send"
            />
          </div>
          <FieldNote id={`${id}-email-error`} text={problem} />
        </>
      )}
      <AuthFailure copy={failure} hideAction={["newLink", "retry"]} />
      <button className="btn" type="submit" disabled={busy || cooldown.left > 0 || !online} aria-busy={busy || undefined}>
        {busy ? (
          <Spinner />
        ) : !online ? (
          t("You're offline")
        ) : cooldown.left > 0 ? (
          t("Resend in {time}", { time: countdownLabel(cooldown.left) })
        ) : sentTo ? (
          t("Resend email")
        ) : (
          t("Send me a new link")
        )}
      </button>
      {sentTo && (
        <button
          type="button"
          className="btn gray"
          onClick={() => {
            setSentTo("");
            setFailure(null);
            requestAnimationFrame(() => input.current?.focus());
          }}
        >
          {t("Use a different email")}
        </button>
      )}
    </form>
  );
}
