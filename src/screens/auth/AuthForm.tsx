import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../../lib/auth";
import { ApiError } from "../../lib/api";
import { normalizeEmail, passwordProblem } from "../../../shared/validate";
import { authConfig, authMessage, requireSupabase, returnUrl, startSession, type AuthConfig } from "../../lib/supabase";
import { Field, FormError, Segmented, Spinner } from "../../components/kit";
import { useT } from "../../lib/i18n";

type Mode = "signin" | "signup";

function message(e: unknown): string {
  if (e instanceof ApiError) return e.message || "Something went wrong. Please try again.";
  return authMessage(e);
}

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
  const { signedIn } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");
    setInfo("");
    if (!email.includes("@")) return setError("Enter your email address.");
    const checked = normalizeEmail(email);
    if (mode === "signup" && !checked.ok) return setError(checked.error);
    if (mode === "signin" && !password) return setError("Enter your password.");
    const weak = mode === "signup" ? passwordProblem(password) : null;
    if (weak) return setError(weak);
    if (mode === "signup" && !name.trim()) return setError("Enter your name.");
    setBusy(true);
    try {
      const sb = await requireSupabase();
      if (mode === "signin") {
        const { data, error } = await sb.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (error) throw error;
        await startSession(data.session);
      } else {
        const { data, error } = await sb.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: { name: name.trim() },
            emailRedirectTo: returnUrl(),
          },
        });
        if (error) throw error;
        if (!data.session) {
          setInfo("Check your email: open the link we sent to confirm your account, and you're in.");
          return;
        }
        await startSession(data.session, { name: name.trim() });
      }
      await signedIn();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const forgot = async () => {
    setError("");
    if (!email.includes("@")) return setError("Enter your email above, then tap Forgot password.");
    try {
      const sb = await requireSupabase();
      const { error } = await sb.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: returnUrl("recovery"),
      });
      if (error) throw error;
      setInfo("If that email has a pOS account, a reset link is on its way.");
    } catch (err) {
      setError(message(err));
    }
  };

  return (
    <form onSubmit={submit} noValidate className="stack-12">
      {hint && (
        <p className="t-sub c2 center-text" style={{ margin: "0 0 4px" }}>
          {hint}
        </p>
      )}
      <Segmented
        label="Sign in or create account"
        value={mode}
        onChange={(m) => {
          setMode(m);
          setError("");
          setInfo("");
        }}
        options={[
          { value: "signin", label: "Sign in" },
          { value: "signup", label: "Create account" },
        ]}
      />
      <div className="list">
        {mode === "signup" && <Field label="Name" value={name} onChange={setName} placeholder="Your full name" autoComplete="name" />}
        <Field label="Email" type="email" inputMode="email" value={email} onChange={setEmail} placeholder="you@example.com" autoComplete="email" />
        <Field
          label="Password"
          type="password"
          value={password}
          onChange={setPassword}
          placeholder={mode === "signup" ? t("8+ characters") : t("Required")}
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
        />
      </div>
      <FormError text={error} />
      {info && (
        <div className="banner blue" role="status">
          <span className="grow" style={{ fontSize: 15 }}>
            {info}
          </span>
        </div>
      )}
      <button className="btn" type="submit" disabled={busy}>
        {busy ? <Spinner /> : mode === "signin" ? t("Sign in") : t("Create account")}
      </button>
      {mode === "signin" && cfg?.email && (
        <button type="button" className="t-sub c-accent" style={{ display: "block", margin: "14px auto 0", minHeight: 44 }} onClick={forgot}>
          {t("Forgot password?")}
        </button>
      )}
    </form>
  );
}
