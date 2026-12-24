import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { authConfig, requireSupabase, returnUrl, sendNewLink, startSession, supabaseSignOut, type AuthConfig, type LinkKind } from "../../lib/supabase";
import { AUTH_COPY, countdownLabel, FIELD_COPY, tidyEmail, type AuthAction, type AuthCopy } from "../../lib/authCopy";
import { Field, Segmented, Spinner, useOnlineNow, useToast } from "../../components/kit";
import { useT } from "../../lib/i18n";
import { AuthFailure, describeFailure, EmailSent, emailProblem, FieldNote, newPasswordProblem, useCountdown, usePasswordField } from "./AuthParts";

type Mode = "signin" | "signup";
type Busy = "" | "submit" | "forgot" | "resend";
type FieldName = "name" | "email" | "password";

const OFFLINE: AuthCopy = { code: "offline", ...AUTH_COPY.offline };
const RESEND_SECONDS = 60;

export default function AuthForm(props: { initialMode?: Mode; defaultName?: string; hint?: string }) {
  const [cfg, setCfg] = useState<AuthConfig | null>(null);
  useEffect(() => {
    authConfig()
      .then(setCfg)
      .catch(() => setCfg(null));
  }, []);
  return <SupabaseSignIn {...props} cfg={cfg} />;
}

function SupabaseSignIn({
  initialMode = "signin",
  defaultName = "",
  hint,
  cfg,
}: {
  initialMode?: Mode;
  defaultName?: string;
  hint?: string;
  cfg: AuthConfig | null;
}) {
  const t = useT();
  const toast = useToast();
  const online = useOnlineNow();
  const { signedIn } = useAuth();
  const id = `auth${useId().replace(/[^\w-]/g, "")}`;
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [forgotAsked, setForgotAsked] = useState(false);
  const [busy, setBusy] = useState<Busy>("");
  const [failure, setFailure] = useState<AuthCopy | null>(null);
  const [sent, setSent] = useState<{ what: LinkKind; email: string } | null>(null);
  const [sentFailure, setSentFailure] = useState<AuthCopy | null>(null);
  const wait = useCountdown();
  const resendWait = useCountdown();
  const refs = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };

  const problems: Record<FieldName, string> = {
    name: mode === "signup" && !name.trim() ? FIELD_COPY.nameMissing : "",
    email: !email.trim() && forgotAsked ? FIELD_COPY.emailForForgot : emailProblem(email),
    password: mode === "signup" ? newPasswordProblem(password) : password ? "" : FIELD_COPY.passwordMissing,
  };
  const shownProblem = (f: FieldName) => (submitted || touched[f] ? problems[f] : "");
  const touch = (f: FieldName) => setTouched((s) => ({ ...s, [f]: true }));
  const focus = (f: FieldName) => requestAnimationFrame(() => refs[f].current?.focus());

  const shownFailure = !online ? OFFLINE : failure;
  const failureId = `${id}-failure`;
  const describe = (f: FieldName, own: string) => [own, shownFailure?.field === f ? failureId : ""].filter(Boolean).join(" ");

  const pw = usePasswordField({
    id: `${id}-password`,
    value: password,
    onChange: setPassword,
    onBlur: () => touch("password"),
    error: shownProblem("password"),
    isNew: mode === "signup",
    placeholder: mode === "signup" ? "8+ characters" : "Required",
    inputRef: refs.password,
    failedBy: shownFailure?.field === "password" ? failureId : undefined,
  });

  const fail = (e: unknown, where: string) => {
    const copy = describeFailure(e, where);
    if (copy.cooldown) wait.start(copy.cooldown);
    setFailure(copy);
    if (copy.field) focus(copy.field);
  };

  const switchMode = (m: Mode) => {
    setMode(m);
    setFailure(null);
    setSubmitted(false);
    setTouched({});
    setForgotAsked(false);
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy || wait.left > 0) return;
    setSubmitted(true);
    setForgotAsked(false);
    setFailure(null);
    const first = (["name", "email", "password"] as const).find((f) => problems[f]);
    if (first) return focus(first);
    if (!navigator.onLine) return setFailure(OFFLINE);
    const addr = tidyEmail(email);
    setEmail(addr);
    setBusy("submit");
    try {
      const sb = await requireSupabase();
      if (mode === "signin") {
        const { data, error } = await sb.auth.signInWithPassword({ email: addr, password });
        if (error) throw error;
        await startSession(data.session);
      } else {
        const { data, error } = await sb.auth.signUp({
          email: addr,
          password,
          options: { data: { name: name.trim() }, emailRedirectTo: returnUrl() },
        });
        if (error) throw error;
        if (!data.session) {
          setSent({ what: "confirm", email: addr });
          setSentFailure(null);
          resendWait.start(RESEND_SECONDS);
          return;
        }
        await startSession(data.session, { name: name.trim() });
      }
      void supabaseSignOut();
      await signedIn();
    } catch (err) {
      fail(err, mode);
    } finally {
      setBusy("");
    }
  };

  const sendLink = async (what: LinkKind, where: string) => {
    const addr = tidyEmail(email);
    setEmail(addr);
    setBusy("forgot");
    try {
      await sendNewLink(what, addr);
      setSent({ what, email: addr });
      setSentFailure(null);
      resendWait.start(RESEND_SECONDS);
    } catch (err) {
      const copy = describeFailure(err, where);
      if (copy.cooldown) resendWait.start(copy.cooldown);
      setFailure(copy);
    } finally {
      setBusy("");
    }
  };

  const forgot = async () => {
    if (busy || resendWait.left > 0) return;
    setFailure(null);
    setForgotAsked(true);
    touch("email");
    if (emailProblem(email)) return focus("email");
    if (!navigator.onLine) return setFailure(OFFLINE);
    await sendLink("reset", "forgot");
  };

  const act = (a: AuthAction) => {
    if (a === "signInInstead") {
      switchMode("signin");
      setPassword("");
      return focus("password");
    }
    if (a === "resendConfirmation") return void sendLink("confirm", "resend-confirmation");
    if (a === "retry" && navigator.onLine) return void submit();
  };

  const resend = async () => {
    if (!sent || busy || resendWait.left > 0) return;
    setSentFailure(null);
    if (!navigator.onLine) return setSentFailure(OFFLINE);
    setBusy("resend");
    try {
      await sendNewLink(sent.what, sent.email);
      toast("We sent another email");
      resendWait.start(RESEND_SECONDS);
    } catch (err) {
      const copy = describeFailure(err, "resend");
      if (copy.cooldown) resendWait.start(copy.cooldown);
      setSentFailure(copy);
    } finally {
      setBusy("");
    }
  };

  const leaveSent = () => {
    setSent(null);
    setSentFailure(null);
    setFailure(null);
    setSubmitted(false);
    setTouched({});
    setForgotAsked(false);
  };
  const changeEmail = () => {
    leaveSent();
    focus("email");
  };
  const backToSignIn = () => {
    leaveSent();
    focus("password");
  };

  if (sent) {
    return (
      <EmailSent
        what={sent.what}
        email={sent.email}
        cooldown={resendWait.left}
        onResend={() => void resend()}
        busy={busy === "resend"}
        failure={sentFailure}
        onChangeEmail={changeEmail}
        onBack={sent.what === "reset" ? backToSignIn : undefined}
      />
    );
  }

  const emailError = shownProblem("email");
  const nameError = shownProblem("name");
  const submitLabel = !online
    ? t("You're offline")
    : wait.left > 0
      ? t("Try again in {time}", { time: countdownLabel(wait.left) })
      : mode === "signin"
        ? t("Sign in")
        : t("Create account");

  return (
    <form onSubmit={submit} noValidate className="stack-12">
      {hint && (
        <p className="t-sub c2 center-text" style={{ margin: "0 0 4px" }}>
          {t(hint)}
        </p>
      )}
      <Segmented
        label="Sign in or create account"
        value={mode}
        onChange={switchMode}
        options={[
          { value: "signin", label: "Sign in" },
          { value: "signup", label: "Create account" },
        ]}
      />
      <div className="list">
        {mode === "signup" && (
          <Field
            id={`${id}-name`}
            label="Name"
            value={name}
            onChange={setName}
            onBlur={() => touch("name")}
            placeholder="Your full name"
            autoComplete="name"
            invalid={!!nameError}
            describedBy={nameError ? `${id}-name-error` : undefined}
            inputRef={refs.name}
          />
        )}
        <Field
          id={`${id}-email`}
          label="Email"
          type="email"
          inputMode="email"
          value={email}
          onChange={setEmail}
          onBlur={() => {
            touch("email");
            setEmail((v) => tidyEmail(v));
          }}
          placeholder="you@example.com"
          autoComplete="email"
          invalid={!!emailError || shownFailure?.field === "email"}
          describedBy={describe("email", emailError ? `${id}-email-error` : "") || undefined}
          inputRef={refs.email}
        />
        {pw.field}
      </div>
      <FieldNote id={`${id}-name-error`} text={nameError} />
      <FieldNote id={`${id}-email-error`} text={emailError} />
      {pw.notes}
      <AuthFailure id={failureId} copy={shownFailure} onAction={act} busy={!!busy} />
      <button className="btn" type="submit" disabled={!!busy || wait.left > 0 || !online} aria-busy={busy === "submit" || undefined}>
        {busy === "submit" ? <Spinner /> : submitLabel}
      </button>
      {mode === "signin" && cfg?.email && (
        <button
          type="button"
          className="t-sub c-accent"
          style={{ display: "block", margin: "14px auto 0", minHeight: 44 }}
          onClick={() => void forgot()}
          disabled={busy === "forgot" || resendWait.left > 0}
          aria-busy={busy === "forgot" || undefined}
        >
          {busy === "forgot" ? (
            <Spinner size={16} />
          ) : resendWait.left > 0 ? (
            t("Forgot password? Resend in {time}", { time: countdownLabel(resendWait.left) })
          ) : (
            t("Forgot password?")
          )}
        </button>
      )}
    </form>
  );
}
