import { useState } from "react";
import { api, ApiError } from "../../lib/api";
import { authMessage, requireSupabase } from "../../lib/supabase";
import { passwordProblem } from "../../../shared/validate";
import { useAuth } from "../../lib/auth";
import { Field, FormError, Section, Spinner, useToast } from "../../components/kit";
import "../../styles/auth.css";
import { useT } from "../../lib/i18n";

export default function ResetPassword() {
  const t = useT();
  const { clearRecovery, signedIn } = useAuth();
  const toast = useToast();
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setError("");
    const weak = passwordProblem(pw);
    if (weak) return setError(weak);
    if (pw !== pw2) return setError("The two passwords don't match.");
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
      toast("Password updated");
      clearRecovery();
      await signedIn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : authMessage(e));
      setBusy(false);
    }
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
      <Section>
        <div className="list">
          <Field label="Password" type="password" value={pw} onChange={setPw} placeholder="8+ characters" autoComplete="new-password" autoFocus />
          <Field label="Confirm password" type="password" value={pw2} onChange={setPw2} placeholder="Type it again" autoComplete="new-password" />
        </div>
      </Section>
      <FormError text={error} />
      <div className="pad mt8">
        <button className="btn" onClick={save} disabled={busy}>
          {busy ? <Spinner /> : t("Save password")}
        </button>
      </div>
    </main>
  );
}
