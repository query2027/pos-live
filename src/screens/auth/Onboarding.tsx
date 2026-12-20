import { useId, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import {
  firstProblem,
  ONBOARDING_COPY,
  ONBOARDING_NAME_MAX,
  onboardingName,
  onboardingProblems,
  type OnboardingField,
  type OnboardingProblems,
} from "../../lib/onboarding";
import { errorText, Field, FormError, Section, Spinner, useOnlineNow, useToast } from "../../components/kit";
import { I } from "../../components/icons";
import { FieldNote } from "./AuthParts";
import "../../styles/auth.css";
import { useT } from "../../lib/i18n";

type FieldKey = OnboardingField;

export default function Onboarding() {
  const t = useT();
  const toast = useToast();
  const online = useOnlineNow();
  const { me, refresh, signOut } = useAuth();
  const [fullName, setFullName] = useState(me?.user.name ?? "");
  const [phone, setPhone] = useState("");
  const [upiId, setUpiId] = useState("");
  const [seed, setSeed] = useState(true);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [problems, setProblems] = useState<OnboardingProblems>({});
  const [error, setError] = useState("");
  const id = `onb${useId().replace(/[^\w-]/g, "")}`;
  const refs = { name: useRef<HTMLInputElement>(null), phone: useRef<HTMLInputElement>(null), upi: useRef<HTMLInputElement>(null) };

  const edit = (key: FieldKey, set: (v: string) => void) => (v: string) => {
    set(v);
    if (problems[key]) setProblems((p) => ({ ...p, [key]: undefined }));
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (sending.current) return;
    setError("");
    const found = onboardingProblems({ fullName, phone, upiId });
    setProblems(found);
    const first = firstProblem(found);
    if (first) return refs[first].current?.focus();
    if (!navigator.onLine) return setError(ONBOARDING_COPY.offline);
    sending.current = true;
    setBusy(true);
    try {
      const r = await api<{ ok: true; seeded?: boolean }>("/api/onboard", {
        body: { fullName: onboardingName(fullName), phone: phone.trim(), upiId: upiId.trim(), seed },
      });
      if (seed && r.seeded === false) toast(ONBOARDING_COPY.sampleFailed, "alert");
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) return void (await refresh());
      setError(errorText(e, ONBOARDING_COPY.failed));
      sending.current = false;
      setBusy(false);
    }
  };

  const note = (key: FieldKey) => (problems[key] ? `${id}-${key}-error` : undefined);

  return (
    <main className="page fade no-tabs intro-split onboarding" style={{ paddingTop: "calc(var(--safe-t) + 28px)" }}>
      <div className="large-title">
        <div className="onb-brand">
          <img src="/icons/icon.svg" alt="" width={32} height={32} />
          <span>{t("Welcome to pOS")}</span>
        </div>
        <h1 className="t-large" style={{ margin: 0 }}>
          {t("Set up your workspace")}
        </h1>
        <p className="t-sub c2" style={{ margin: "6px 0 0" }}>
          {t("You'll be the owner. You can invite tenants and a caretaker next.")}
        </p>
      </div>
      <form onSubmit={submit} noValidate>
        <Section title="About you" footer="Tenants pay rent to this UPI ID. You can change it any time in Settings.">
          <div className="list">
            <Field
              id={`${id}-name`}
              label="Name"
              value={fullName}
              onChange={edit("name", setFullName)}
              placeholder="Your full name"
              autoComplete="name"
              maxLength={ONBOARDING_NAME_MAX}
              invalid={!!problems.name}
              describedBy={note("name")}
              inputRef={refs.name}
            />
            <Field
              id={`${id}-phone`}
              label="Phone"
              type="tel"
              inputMode="tel"
              value={phone}
              onChange={edit("phone", setPhone)}
              placeholder="98450 12345"
              autoComplete="tel"
              maxLength={20}
              invalid={!!problems.phone}
              describedBy={note("phone")}
              inputRef={refs.phone}
            />
            <Field
              id={`${id}-upi`}
              label="UPI ID"
              value={upiId}
              onChange={edit("upi", setUpiId)}
              placeholder="name@okhdfcbank"
              autoComplete="off"
              maxLength={128}
              enterKeyHint="done"
              invalid={!!problems.upi}
              describedBy={note("upi")}
              inputRef={refs.upi}
            />
          </div>
          <FieldNote id={`${id}-name-error`} text={problems.name ?? ""} />
          <FieldNote id={`${id}-phone-error`} text={problems.phone ?? ""} />
          <FieldNote id={`${id}-upi-error`} text={problems.upi ?? ""} />
        </Section>
        <Section title="How do you want to start?">
          <div className="stack-8">
            <button type="button" className="choice" aria-pressed={seed} onClick={() => setSeed(true)}>
              <span className="icon-sq" style={{ background: "var(--indigo)" }}>
                <I.sparkle />
              </span>
              <span className="grow">
                <b>{t("Explore with sample data")}</b>
                <span>{t("Two properties, six tenants, rent in every state and a few requests. Edit or delete anything later.")}</span>
              </span>
              <span className="radio">{seed && <I.check />}</span>
            </button>
            <button type="button" className="choice" aria-pressed={!seed} onClick={() => setSeed(false)}>
              <span className="icon-sq" style={{ background: "var(--green)" }}>
                <I.building />
              </span>
              <span className="grow">
                <b>{t("Start empty")}</b>
                <span>{t("Add your own properties, units and tenants.")}</span>
              </span>
              <span className="radio">{!seed && <I.check />}</span>
            </button>
          </div>
        </Section>
        <FormError text={error} />
        <div className="pad mt16">
          <button className="btn" type="submit" disabled={busy || !online} aria-busy={busy || undefined}>
            {busy ? <Spinner /> : online ? t("Continue") : t("You're offline")}
          </button>
          <button className="onb-switch" onClick={signOut} type="button">
            {t("Use a different account")}
          </button>
          <p className="legal">{t("Here to pay rent or help as staff? Open the invite link the owner sent you instead.")}</p>
          <p className="legal">{t("By continuing you agree to the Terms of use and the Privacy policy.")}</p>
          <nav className="legal-inline" aria-label={t("Legal")}>
            <Link to="/privacy">{t("Privacy policy")}</Link>
            <Link to="/terms">{t("Terms of use")}</Link>
          </nav>
        </div>
      </form>
    </main>
  );
}
