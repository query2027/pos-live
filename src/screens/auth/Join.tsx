import { useEffect, useId, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api, clearCache, useApi } from "../../lib/api";
import { useAuth, clearPendingInvite, readPendingInvite, savePendingInvite } from "../../lib/auth";
import { firstName } from "../../lib/format";
import type { InviteInfo } from "../../lib/types";
import { Empty, Spinner, useOnlineNow } from "../../components/kit";
import { I } from "../../components/icons";
import AuthForm from "./AuthForm";
import { AuthFailure, describeFailure, useCountdown } from "./AuthParts";
import { AUTH_COPY, countdownLabel, JOIN_COPY, joinCopy, type AuthAction, type JoinCopy } from "../../lib/authCopy";
import "../../styles/auth.css";
import { useT } from "../../lib/i18n";

function pinFromHash(): string {
  const m = /(?:^#|&)pin=(\d{6})(?:&|$)/.exec(location.hash);
  return m?.[1] ?? "";
}

export default function Join() {
  const t = useT();
  const { token = "" } = useParams();
  const nav = useNavigate();
  const { status, me, refresh, signOut } = useAuth();
  const info = useApi<InviteInfo>(`/api/invites/${encodeURIComponent(token)}/info`);
  const pending = readPendingInvite();
  const scannedPin = useRef(pinFromHash());
  const autoChecked = useRef(false);
  const [pin, setPin] = useState(pending?.token === token ? pending.pin : scannedPin.current);
  const [unlocked, setUnlocked] = useState(pending?.token === token);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<JoinCopy | null>(null);
  const claiming = useRef(false);
  const pinInput = useRef<HTMLInputElement>(null);
  const online = useOnlineNow();
  const wait = useCountdown();
  const id = `join${useId().replace(/[^\w-]/g, "")}`;

  const fail = (e: unknown, where: string) => {
    const copy = joinCopy(e, (err) => describeFailure(err, where));
    if (copy.cooldown) wait.start(copy.cooldown);
    setFailure(copy);
    if (copy.final) void info.reload();
    if (copy.field === "pin") requestAnimationFrame(() => pinInput.current?.focus());
  };

  const signedIn = status === "setup" || status === "ready";

  useEffect(() => {
    document.title = "Join · pOS";
    if (scannedPin.current) history.replaceState(history.state, "", location.pathname + location.search);
  }, []);

  useEffect(() => {
    if (!scannedPin.current || autoChecked.current || unlocked || info.data?.state !== "valid") return;
    autoChecked.current = true;
    void check();
  }, [info.data?.state]);

  useEffect(() => {
    if (!unlocked || !signedIn || claiming.current) return;
    claiming.current = true;
    setBusy(true);
    setFailure(null);
    api<{ ok: true; role: string }>(`/api/invites/${encodeURIComponent(token)}/claim`, {
      body: { pin, fullName: info.data?.name ?? "" },
    })
      .then(async () => {
        clearPendingInvite();
        clearCache();
        await refresh();
        nav("/", { replace: true });
      })
      .catch((e: unknown) => {
        clearPendingInvite();
        fail(e, "join-claim");
        setBusy(false);
      });
  }, [unlocked, signedIn]);

  const check = async () => {
    if (busy || wait.left > 0) return;
    setFailure(null);
    const p = pin.replace(/\D/g, "");
    if (p.length !== 6) {
      setFailure({ code: "pin_missing", ...JOIN_COPY.pin_missing });
      return pinInput.current?.focus();
    }
    if (!navigator.onLine) return setFailure({ code: "offline", message: AUTH_COPY.offline.message, action: AUTH_COPY.offline.action });
    setBusy(true);
    try {
      await api(`/api/invites/${encodeURIComponent(token)}/check`, {
        body: { pin: p },
      });
      savePendingInvite(token, p);
      setPin(p);
      setUnlocked(true);
    } catch (e) {
      fail(e, "join-check");
    } finally {
      setBusy(false);
    }
  };

  const act = (a: AuthAction) => {
    if (a === "retry" && navigator.onLine) void check();
  };
  const pinError = failure?.field === "pin" ? failure : null;
  const formFailure = failure && !pinError ? failure : null;
  const inv = info.data;
  const roleText =
    inv?.role === "staff"
      ? t("as staff")
      : inv?.unitLabel
        ? t("for {place}", { place: [inv.unitLabel, inv.propertyName].filter(Boolean).join(", ") })
        : t("as a tenant");

  let body;
  if (info.loading) {
    body = (
      <div className="center-text mt24">
        <Spinner size={28} />
      </div>
    );
  } else if (info.error || !inv) {
    const missing = !info.error || info.error.status === 404;
    body = missing ? (
      <Empty icon="link" art="link" title="This link isn't valid" text="Check that you opened the full link the owner sent you." />
    ) : (
      <Empty
        icon="link"
        art="link"
        title="Couldn't open your invite"
        text={describeFailure(info.error, "join-info").message}
        action={
          <button className="btn md auto" onClick={() => void info.reload()}>
            {t("Try again")}
          </button>
        }
      />
    );
  } else if (inv.state !== "valid" && !(signedIn && unlocked)) {
    const copy = {
      claimed: ["Already used", "This invite has been accepted. If that was you, just sign in."],
      expired: ["This invite has expired", "Invites last 7 days. Ask the owner to send you a new one."],
      locked: ["Too many wrong PINs", "For your safety this invite is locked. Ask the owner for a new one."],
      valid: ["", ""],
    }[inv.state];
    body = (
      <Empty
        icon="lock"
        art={inv.state === "claimed" ? "invites" : inv.state === "locked" ? "locked" : "link"}
        title={copy[0]}
        text={copy[1]}
        action={
          <button className="btn md auto" onClick={() => nav("/", { replace: true })}>
            {t("Go to sign in")}
          </button>
        }
      />
    );
  } else if (!unlocked) {
    body = (
      <form
        className="stack-12"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void check();
        }}
      >
        <input
          ref={pinInput}
          id={`${id}-pin`}
          className="input-solo pin"
          aria-label={t("6-digit PIN")}
          aria-invalid={pinError ? true : undefined}
          aria-describedby={pinError ? `${id}-pin-error` : undefined}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="••••••"
          value={pin}
          onChange={(e) => {
            setPin(e.target.value.replace(/\D/g, "").slice(0, 6));
            if (pinError) setFailure(null);
          }}
          enterKeyHint="go"
          autoFocus
          style={{ height: 72 }}
        />
        {pinError && (
          <p id={`${id}-pin-error`} className="field-note is-error" role="alert">
            {t(pinError.message, pinError.vars)}
          </p>
        )}
        <AuthFailure copy={formFailure} onAction={act} busy={busy} />
        <button className="btn" type="submit" disabled={busy || pin.length !== 6 || wait.left > 0 || !online} aria-busy={busy || undefined}>
          {busy ? <Spinner /> : !online ? t("You're offline") : wait.left > 0 ? t("Try again in {time}", { time: countdownLabel(wait.left) }) : t("Continue")}
        </button>
        <p className="legal" style={{ marginTop: 8 }}>
          {t("The owner shares the PIN separately from the link, by phone or in person.")}
        </p>
      </form>
    );
  } else if (!signedIn) {
    body = <AuthForm initialMode="signup" defaultName={inv.name} hint="PIN accepted. Now create your account, or sign in if you already have one." />;
  } else {
    body = (
      <div className="stack-12 center-text">
        {busy ? (
          <>
            <Spinner size={28} />
            <p className="t-sub c2">{t("Setting up your account…")}</p>
          </>
        ) : (
          <>
            <AuthFailure copy={failure} />
            {me?.profile && <p className="t-sub c2">{t("You're signed in as {email}.", { email: me.user.email })}</p>}
            <button className="btn gray" onClick={signOut}>
              {t("Sign in with a different account")}
            </button>
            {me?.profile && (
              <button className="btn tinted" onClick={() => nav("/", { replace: true })}>
                {t("Back to pOS")}
              </button>
            )}
          </>
        )}
      </div>
    );
  }

  return (
    <main className="welcome join page fade" style={{ paddingTop: "calc(var(--safe-t) + 40px)" }}>
      <div className="welcome-hero" style={{ paddingBottom: 22 }}>
        <img className="app-icon" src="/icons/icon.svg" alt="" width={76} height={76} style={{ width: 76, height: 76 }} />
        <h1 className="t-title1" style={{ margin: 0 }}>
          {inv?.name
            ? t("Hi {value}", { value: firstName(inv.name) })
            : inv
              ? t("You're invited")
              : info.loading
                ? t("Opening your invite…")
                : t("Invite link")}
        </h1>
        {inv && (
          <p className="t-callout c2">
            {t("{value} invited you to pOS {roleText}.", {
              value: inv.ownerName || "The owner",
              roleText,
            })}
          </p>
        )}
      </div>
      <div className="join-panel">
        {inv && !unlocked && inv.state === "valid" && (
          <div className="hstack mb16" style={{ justifyContent: "center", color: "var(--label-2)" }}>
            <I.lock width={16} height={16} />
            <span className="t-foot">{t("Enter your invite PIN")}</span>
          </div>
        )}
        {body}
      </div>
    </main>
  );
}
