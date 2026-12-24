import { useCallback, useEffect, useRef, useState } from "react";
import { onPasswordNeeded } from "../lib/api";
import { useAuth } from "../lib/auth";
import { AUTH_COPY, countdownLabel, FIELD_COPY, PASSWORD_CHANGE_COPY, type AuthCopy } from "../lib/authCopy";
import { useT } from "../lib/i18n";
import { confirmPassword } from "../lib/supabase";
import { AuthFailure, describeFailure, useCountdown, usePasswordField } from "../screens/auth/AuthParts";
import { Section, Sheet, Spinner } from "./kit";

export function PasswordPrompt() {
  const t = useT();
  const { me, status } = useAuth();
  const email = me?.user.email ?? "";
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState("");
  const [failure, setFailure] = useState<AuthCopy | null>(null);
  const [busy, setBusy] = useState(false);
  const answer = useRef<((ok: boolean) => void) | null>(null);
  const turn = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const wait = useCountdown();

  const finish = useCallback((ok: boolean) => {
    turn.current++;
    answer.current?.(ok);
    answer.current = null;
    setOpen(false);
    setPassword("");
    setProblem("");
    setFailure(null);
    setBusy(false);
  }, []);

  useEffect(() => {
    onPasswordNeeded(
      () =>
        new Promise<boolean>((resolve) => {
          answer.current = resolve;
          setOpen(true);
        }),
    );
    return () => {
      onPasswordNeeded(null);
      finish(false);
    };
  }, [finish]);

  useEffect(() => {
    if (status !== "ready") finish(false);
  }, [status, finish]);

  const pw = usePasswordField({
    id: "confirm-password",
    value: password,
    onChange: (v) => {
      setPassword(v);
      setProblem("");
    },
    error: problem,
    isNew: false,
    placeholder: "Required",
    inputRef: input,
    autoFocus: true,
  });

  async function submit() {
    if (busy || wait.left > 0) return;
    setFailure(null);
    if (!password) {
      setProblem(FIELD_COPY.passwordMissing);
      return input.current?.focus();
    }
    if (!navigator.onLine) return setFailure({ code: "offline", ...AUTH_COPY.offline });
    const mine = turn.current;
    setBusy(true);
    try {
      await confirmPassword(email, password);
      if (mine === turn.current) finish(true);
    } catch (e) {
      if (mine !== turn.current) return;
      const copy = describeFailure(e, "confirm-password");
      if (copy.cooldown) wait.start(copy.cooldown);
      if (copy.code === "invalid_credentials") {
        setProblem(PASSWORD_CHANGE_COPY.currentWrong);
        input.current?.focus();
      } else setFailure(copy);
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={() => finish(false)} title="Enter your password">
      <Section footer="Forgot it? Sign out, then choose Forgot password on the sign-in screen.">
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="t-sub c2" style={{ margin: "0 4px 12px", overflowWrap: "anywhere" }}>
            {t("This is a sensitive action, so confirm it's you, {email}. You won't be asked again for 5 minutes.", { email })}
          </p>
          <input className="vh" type="email" autoComplete="username" value={email} readOnly tabIndex={-1} aria-hidden="true" />
          <div className="list">{pw.field}</div>
          {pw.notes}
          <AuthFailure copy={failure} onAction={(a) => a === "retry" && void submit()} busy={busy} />
          <button className="btn mt12" type="submit" disabled={busy || wait.left > 0} aria-busy={busy || undefined}>
            {busy ? <Spinner /> : wait.left > 0 ? t("Try again in {time}", { time: countdownLabel(wait.left) }) : t("Continue")}
          </button>
        </form>
      </Section>
    </Sheet>
  );
}
