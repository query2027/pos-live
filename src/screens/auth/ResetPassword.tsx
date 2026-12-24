import { useId, useRef, useState, type FormEvent } from "react";
import { api } from "../../lib/api";
import { requireSupabase, supabaseSignOut } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { AUTH_COPY, FIELD_COPY, type AuthAction, type AuthCopy } from "../../lib/authCopy";
import { Section, Spinner, useOnlineNow, useToast } from "../../components/kit";
import "../../styles/auth.css";
import { useT } from "../../lib/i18n";
import { AuthFailure, describeFailure, NewLinkForm, newPasswordProblem, usePasswordField } from "./AuthParts";

const OFFLINE: AuthCopy = { code: "offline", ...AUTH_COPY.offline };

export default function ResetPassword() {
  const t = useT();
  const { clearRecovery, signedIn } = useAuth();
  const toast = useToast();
  const online = useOnlineNow();
  const id = `rp${useId().replace(/[^\w-]/g, "")}`;
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [touched, setTouched] = useState({ pw: false, pw2: false });
  const [submitted, setSubmitted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<AuthCopy | null>(null);
  const [needsLink, setNeedsLink] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);

  const problem = newPasswordProblem(pw);
  const mismatch = pw2 && pw !== pw2 ? FIELD_COPY.passwordMismatch : !pw2 ? FIELD_COPY.confirmMissing : "";
  const shownFailure = !online ? OFFLINE : failure;

  const next = usePasswordField({
    id: `${id}-new`,
    label: "Password",
    value: pw,
    onChange: setPw,
    onBlur: () => setTouched((s) => ({ ...s, pw: true })),
    error: submitted || touched.pw ? problem : "",
    isNew: true,
    placeholder: "8+ characters",
    inputRef: first,
    autoFocus: true,
  });
  const again = usePasswordField({
    id: `${id}-again`,
    label: "Confirm password",
    value: pw2,
    onChange: setPw2,
    onBlur: () => setTouched((s) => ({ ...s, pw2: true })),
    error: submitted || touched.pw2 ? mismatch : "",
    isNew: true,
    showLength: false,
    placeholder: "Type it again",
    inputRef: second,
  });

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setSubmitted(true);
    setFailure(null);
    if (problem) return first.current?.focus();
    if (mismatch) return second.current?.focus();
    if (!navigator.onLine) return setFailure(OFFLINE);
    setBusy(true);
    try {
      const sb = await requireSupabase();
      const { data, error } = await sb.auth.updateUser({ password: pw });
      if (error) throw error;
      const { data: fresh } = await sb.auth.getSession();
      if (data.user && fresh.session)
        await api("/api/account/password", {
          body: { accessToken: fresh.session.access_token },
        });
      void supabaseSignOut();
      toast("Password updated");
      clearRecovery();
      await signedIn();
    } catch (err) {
      const copy = describeFailure(err, "new-password");
      setFailure(copy);
      if (copy.field === "password") first.current?.focus();
      setBusy(false);
    }
  };

  const act = (a: AuthAction) => {
    if (a === "newLink") setNeedsLink(true);
    else if (a === "retry" && navigator.onLine) void save();
  };

  return (
    <main className="page fade no-tabs intro-split" style={{ paddingTop: "calc(var(--safe-t) + 28px)" }}>
      <div className="large-title">
        <h1 className="t-large" style={{ margin: 0 }}>
          {t("New password")}
        </h1>
        <p className="t-sub c2" style={{ margin: "6px 0 0" }}>
          {t("Choose a new password for your pOS account.")}
        </p>
      </div>
      {needsLink ? (
        <div className="pad">
          <NewLinkForm kind="reset" />
        </div>
      ) : (
        <form noValidate onSubmit={save}>
          <Section>
            <div className="list">
              {next.field}
              {again.field}
            </div>
            {next.notes}
            {again.notes}
          </Section>
          <AuthFailure copy={shownFailure} onAction={act} busy={busy} />
          <div className="pad mt8">
            <button className="btn" type="submit" disabled={busy || !online} aria-busy={busy || undefined}>
              {busy ? <Spinner /> : !online ? t("You're offline") : t("Save password")}
            </button>
          </div>
        </form>
      )}
    </main>
  );
}
