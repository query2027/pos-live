import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../lib/auth";
import { api, ApiError, invalidate, useApi } from "../../lib/api";
import { requireSupabase, supabaseSignOut } from "../../lib/supabase";
import { AUTH_COPY, FIELD_COPY, PASSWORD_CHANGE_COPY, type AuthCopy } from "../../lib/authCopy";
import { AuthFailure, describeFailure, newPasswordProblem, usePasswordField } from "../auth/AuthParts";
import { phoneLabel, relTime } from "../../lib/format";
import { phoneE164 } from "../../../shared/validate";
import { deviceInfo, deviceLabel } from "../../lib/device";
import { validUpiId } from "../../lib/links";
import { disablePush, enablePush, needsInstallForPush, pushState, type PushState } from "../../lib/push";
import type { PanResponse } from "../../lib/types";
import { useInstall } from "../../lib/ui/install";
import { getPerfPref, setPerfPref, type PerfPref } from "../../lib/ui/perf";
import { getDisplay, setDisplay, type DisplayPrefs, getImmersivePref, immersiveSupported, setImmersivePref, type ImmersivePref } from "../../lib/ui/chrome";
import { getGestures, setGestures, useGestures, type GesturePrefs } from "../../lib/ui/gestures";
import { getSound, play, setSound, type SoundPrefs, type SoundStyle, type SoundVolume } from "../../lib/ui/sound";
import { getLocale, LOCALES, setLocale, tr, useLocale, useT, type Locale } from "../../lib/i18n";
import {
  Disclosure,
  errorText,
  Field,
  FormError,
  InlineError,
  Page,
  Row,
  Section,
  Segmented,
  Sheet,
  Spinner,
  Toggle,
  useSubmit,
  useToast,
  useUnsavedChanges,
} from "../../components/kit";
import { I, Icon, type IconName } from "../../components/icons";
import { IconTile } from "../../components/ClayIcon";
import { Alert } from "../../components/Alert";
import { openQuickSearch } from "../../components/QuickSearch";
import { UpdateStatusCard } from "../../components/UpdateCards";
import { AvatarEditor } from "../../components/AvatarEditor";
import { useMyPhoto } from "../../lib/people";
import { DownloadMyDataRow } from "../../components/DownloadMyDataRow";

const samePhone = (input: string, saved: string | null | undefined) => {
  const a = input.trim();
  const b = (saved ?? "").trim();
  return a === b || (!!a && phoneE164(a) === phoneE164(b) && phoneE164(a) !== null);
};

const ROLE_LABEL = {
  owner: "Owner",
  staff: "Staff",
  tenant: "Tenant",
} as const;

export default function Settings() {
  const t = useT();
  const { me, signOut } = useAuth();
  const toast = useToast();
  const profile = me?.profile;
  const photo = useMyPhoto();
  const role = profile?.role ?? "owner";
  const [perf, setPerfState] = useState<PerfPref>(getPerfPref());
  const [signingOut, setSigningOut] = useState(false);
  const [pwOpen, setPwOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [everywhere, setEverywhere] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [bars, setBars] = useState<ImmersivePref>(getImmersivePref);
  const changePerf = (v: PerfPref) => {
    setPerfState(v);
    setPerfPref(v);
  };

  async function doSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  }

  async function signOutEverywhere() {
    setSigningOut(true);
    try {
      await api("/api/account/signout-all", { method: "POST" });
      await signOut();
    } catch (e) {
      toast(errorText(e, "Couldn't sign out your devices."), "alert");
      setSigningOut(false);
      setEverywhere(false);
    }
  }

  const name = profile?.fullName || me?.user.name || me?.user.email || "You";
  const email = profile?.email || me?.user.email;
  const phone = profile?.phone ? phoneLabel(profile.phone) : "";

  return (
    <Page title="Settings" back tabs={false} grouped>
      <section className="set-hero" aria-label={t("Your profile")}>
        <AvatarEditor name={name} photo={photo.url} removable={photo.own} />
        <div className="set-hero-text">
          <h2 className="set-hero-name">{name}</h2>
          {email && <p className="set-hero-sub">{email}</p>}
          <div className="set-hero-meta">
            <span className={`pill ${role === "owner" ? "blue" : role === "staff" ? "orange" : "green"}`}>{t(ROLE_LABEL[role])}</span>
            {phone && (
              <span className="set-hero-fact">
                <I.phone aria-hidden="true" />
                {phone}
              </span>
            )}
            {role === "owner" && profile?.upiId && (
              <span className="set-hero-fact">
                <I.bank aria-hidden="true" />
                {profile.upiId}
              </span>
            )}
          </div>
        </div>
        <button type="button" className="btn tinted sm set-hero-edit" onClick={() => setEditOpen(true)}>
          <I.pencil aria-hidden="true" />
          {t("Edit profile")}
        </button>
        {role === "owner" && !profile?.upiId && (
          <button type="button" className="set-hero-nudge" onClick={() => setEditOpen(true)}>
            <I.alert aria-hidden="true" />
            <span className="grow">{t("Add your UPI ID so tenants can pay you from the Pay screen.")}</span>
            <I.chevR className="chev" aria-hidden="true" />
          </button>
        )}
      </section>

      <AppearanceWidget perf={perf} onPerf={changePerf} />

      <Section title="Account" className="set-card">
        <div className="list icons">
          <Row
            icon="person"
            iconBg="var(--accent)"
            title="Profile"
            sub={[name, phone, role === "owner" ? profile?.upiId : ""].filter(Boolean).join(" · ")}
            chevron
            onClick={() => setEditOpen(true)}
          />
        </div>
        <LanguageSection />
        <PanSection />
      </Section>

      <NotificationSection />

      <Section title="Privacy & security" className="set-card" footer="Don't recognise a device? Sign it out, then change your password.">
        <div className="list icons">
          <Row icon="key" iconBg="var(--orange)" title="Change password" sub="Signs you out on your other devices" chevron onClick={() => setPwOpen(true)} />
        </div>
        <DevicesSection />
        <div className="list icons mt12">
          <Row icon="lock" iconBg="var(--label-2)" title="Your data" sub="Only people in your workspace can see it" />
          <DownloadMyDataRow sub="A ZIP with everything pOS holds about you, photos included" />
          <Row icon="out" iconBg="var(--red)" title="Sign out everywhere" danger onClick={() => setEverywhere(true)} />
          <Row
            icon="trash"
            iconBg="var(--red)"
            title="Delete account"
            sub={role === "owner" ? "Close your workspace, with 14 days to change your mind" : "Ask your owner to delete your account"}
            danger
            chevron
            to="/settings/delete-account"
          />
        </div>
        <Alert
          open={everywhere}
          title="Sign out everywhere?"
          message="Every phone and computer is signed out, including this one. Each needs your password to get back in."
          onClose={() => setEverywhere(false)}
          actions={[
            { label: "Cancel", tone: "cancel", run: () => setEverywhere(false) },
            { label: "Sign out", tone: "destructive", busy: signingOut, run: () => void signOutEverywhere() },
          ]}
        />
      </Section>

      <Section title="App preferences" className="set-card" footer="Saved on this device. Every gesture also has a button, so nothing needs one.">
        <div className="set-pref">
          <span className="set-pref-label">
            <I.bolt aria-hidden="true" />
            {t("Performance")}
          </span>
          <Segmented
            label="Performance"
            value={perf}
            onChange={changePerf}
            options={[
              { value: "auto", label: "Auto" },
              { value: "lite", label: "Lite" },
              { value: "full", label: "Full" },
            ]}
          />
          <span className="set-pref-hint">{t("Lite turns off the frosted-glass blur for smoother scrolling on older phones. Auto picks it for you.")}</span>
        </div>
        {immersiveSupported() && (
          <div className="set-pref">
            <span className="set-pref-label">
              <I.device aria-hidden="true" />
              {t("Android navigation bar")}
            </span>
            <Segmented
              label="Android navigation bar"
              value={bars}
              onChange={(v) => {
                setBars(v);
                setImmersivePref(v);
              }}
              options={[
                { value: "auto", label: "Auto" },
                { value: "on", label: "Hide" },
                { value: "off", label: "Show" },
              ]}
            />
            <span className="set-pref-hint">
              {t("Auto and Show keep Android's navigation bar on screen. Hide removes it; swipe up from the bottom edge to bring it back for a moment.")}
            </span>
          </div>
        )}
        <div className="set-disclosures">
          <GestureSection />
          <SoundSection />
        </div>
      </Section>

      <Section title="Help & support" className="set-card" footer="pOS updates itself in the background and switches when you're not using it.">
        <div className="list icons">
          <Row
            icon="compass"
            iconBg="var(--teal)"
            title="Take the platform tour"
            sub="A one-minute look at rent, requests, search and settings"
            chevron
            to="/?tour=1"
          />
          <Row
            icon="search"
            iconBg="var(--accent)"
            title="Search & commands"
            sub="Jump to any tenant, request or screen"
            chevron
            onClick={() => openQuickSearch()}
          />
          <Row
            icon="chat"
            iconBg="var(--green)"
            title="Send feedback"
            sub="Tell us what's confusing, broken or missing"
            chevron
            onClick={() => setFeedbackOpen(true)}
          />
          <InstallRow />
          <Row icon="gift" iconBg="var(--purple-fill)" title="What's new" sub="What's in this version" value={`v${__APP_VERSION__}`} chevron to="/whats-new" />
        </div>
        <div className="mt12">
          <UpdateStatusCard layout="compact" />
        </div>
      </Section>

      <Section title="About" className="set-card">
        <div className="list icons">
          <Row icon="tag" iconBg="var(--teal)" title="Version" value={`v${__APP_VERSION__}`} />
          <Row icon="shield" iconBg="var(--indigo)" title="Privacy policy" chevron to="/privacy" />
          <Row icon="receipt" iconBg="var(--gray-text)" title="Terms of use" chevron to="/terms" />
        </div>
      </Section>

      <Section className="set-card">
        <div className="list">
          {signingOut ? (
            <div className="row center" role="status" aria-label={t("Signing out…")}>
              <Spinner />
            </div>
          ) : (
            <Row title="Sign out" danger center onClick={doSignOut} />
          )}
        </div>
        <p className="set-colophon">
          pOS v{__APP_VERSION__} · {t("Rent, tenants and repairs in one place")}
        </p>
      </Section>
      <ProfileSheet open={editOpen} onClose={() => setEditOpen(false)} />
      <PasswordSheet open={pwOpen} onClose={() => setPwOpen(false)} />
      <FeedbackSheet open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </Page>
  );
}

function InstallRow() {
  const t = useT();
  const install = useInstall();
  if (install.standalone) return <Row icon="checkCircle" iconBg="var(--green)" title="Installed" sub="pOS is on your Home Screen" />;
  if (install.canPrompt)
    return <Row icon="install" title="Install pOS" sub="Opens full screen, no app store needed" chevron onClick={() => install.prompt()} />;
  return (
    <div className="row">
      <IconTile icon="install" bg="var(--accent)" />
      <span className="grow">
        <span className="title" style={{ display: "block" }}>
          {t(install.ios ? "Add to Home Screen" : "Install pOS")}
        </span>
        <span className="sub" style={{ display: "block", whiteSpace: "normal" }}>
          {install.ios ? (
            <>
              {t("In Safari, tap")} <I.share className="inline-glyph" aria-label={t("Share")} /> {t("Share, then")} <b>{t("Add to Home Screen")}</b>.
            </>
          ) : (
            <>
              {t("In Chrome, open the ⋮ menu and choose")} <b>{t("Install app")}</b> {t("or")} <b>{t("Add to Home screen")}</b>.
            </>
          )}
        </span>
      </span>
    </div>
  );
}

const THEMES: { value: DisplayPrefs["theme"]; label: string; icon: IconName }[] = [
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "auto", label: "System", icon: "sliders" },
];

function SwatchScene({ half = false }: { half?: boolean }) {
  return (
    <span className={`sw-scene${half ? " sw-half" : ""}`}>
      <span className="sw-title" />
      <span className="sw-card">
        <span className="sw-dot" />
        <span className="sw-line" />
        <span className="sw-line short" />
      </span>
      <span className="sw-tab" />
    </span>
  );
}

function AppearanceWidget({ perf, onPerf }: { perf: PerfPref; onPerf: (v: PerfPref) => void }) {
  const t = useT();
  const [p, setP] = useState<DisplayPrefs>(getDisplay);
  const set = (patch: Partial<DisplayPrefs>) => setP(setDisplay(patch));
  const chips: { key: string; label: string; icon: IconName; on: boolean; toggle: () => void }[] = [
    { key: "motion", label: "Reduce motion", icon: "motion", on: p.reduceMotion, toggle: () => set({ reduceMotion: !p.reduceMotion }) },
    { key: "contrast", label: "Higher contrast", icon: "contrast", on: p.contrast, toggle: () => set({ contrast: !p.contrast }) },
    { key: "lite", label: "Lite mode", icon: "bolt", on: perf === "lite", toggle: () => onPerf(perf === "lite" ? "auto" : "lite") },
  ];
  return (
    <section className="set-grid" aria-labelledby="set-appearance">
      <div className="set-grid-head">
        <h2 id="set-appearance">{t("Appearance")}</h2>
        <span>{t("Saved on this device")}</span>
      </div>
      <div className="theme-swatches" role="radiogroup" aria-label={t("Theme")}>
        {THEMES.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={p.theme === o.value}
            className={`theme-swatch is-${o.value}`}
            onClick={() => p.theme !== o.value && set({ theme: o.value })}
          >
            <span className="sw-art" aria-hidden="true">
              <SwatchScene />
              {o.value === "auto" && <SwatchScene half />}
            </span>
            <span className="sw-label">
              <Icon name={o.icon} aria-hidden="true" />
              {t(o.label)}
              {p.theme === o.value && <I.check className="sw-check" aria-hidden="true" />}
            </span>
          </button>
        ))}
      </div>
      <div className="set-tile set-text">
        <div className="set-text-head">
          <span className="set-pref-label">{t("Text size")}</span>
          <span className="set-text-sample" aria-hidden="true">
            <b>Aa</b> {t("Rent of ₹18,500 is due on 5 Jan")}
          </span>
        </div>
        <Segmented
          label="Text size"
          value={p.text}
          onChange={(text) => set({ text })}
          options={[
            { value: "default", label: "Default" },
            { value: "large", label: "Large" },
            { value: "larger", label: "Larger" },
          ]}
        />
      </div>
      <div className="set-chips" role="group" aria-label={t("Accessibility")}>
        {chips.map((c) => (
          <button key={c.key} type="button" className="set-chip" aria-pressed={c.on} onClick={c.toggle}>
            <Icon name={c.on ? "check" : c.icon} aria-hidden="true" />
            {t(c.label)}
          </button>
        ))}
      </div>
    </section>
  );
}

function ProfileSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { me, refresh } = useAuth();
  const profile = me?.profile;
  const role = profile?.role ?? "owner";
  const [fullName, setFullName] = useState(profile?.fullName ?? "");
  const [phone, setPhone] = useState(phoneLabel(profile?.phone));
  const [upiId, setUpiId] = useState(profile?.upiId ?? "");
  const submit = useSubmit(async () => {
    await api("/api/profile", {
      method: "PATCH",
      body: { fullName: fullName.trim(), phone: phone.trim(), ...(role === "owner" ? { upiId: upiId.trim() } : {}) },
    });
    await refresh();
  }, "Couldn't save your profile.");

  const reset = () => {
    setFullName(profile?.fullName ?? "");
    setPhone(phoneLabel(profile?.phone));
    setUpiId(profile?.upiId ?? "");
    submit.setError("");
  };
  useEffect(() => {
    if (open) reset();
  }, [open, profile?.fullName, profile?.phone, profile?.upiId]);

  const dirty =
    fullName.trim() !== (profile?.fullName ?? "") || !samePhone(phone, profile?.phone) || (role === "owner" && upiId.trim() !== (profile?.upiId ?? ""));
  useUnsavedChanges(open && dirty);

  async function save() {
    if (!dirty) return onClose();
    if (!fullName.trim()) return submit.setError("Enter your name.");
    if (role === "owner" && upiId.trim() && !validUpiId(upiId)) return submit.setError("That UPI ID doesn't look right. It should look like name@bank.");
    if (await submit.run()) {
      toast("Profile saved");
      onClose();
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Edit profile" onDone={save} doneLabel={dirty ? "Save" : "Done"} busy={submit.busy}>
      <Section
        footer={
          role === "owner"
            ? "Tenants pay rent to this UPI ID. It appears in their Pay screen as a UPI link and QR code."
            : "Your owner sees this name and phone number."
        }
      >
        <div className="list">
          <Field label="Name" value={fullName} onChange={setFullName} autoComplete="name" maxLength={80} />
          <Field label="Phone" value={phone} onChange={setPhone} type="tel" inputMode="tel" placeholder="+91 98450 12345" autoComplete="tel" maxLength={20} />
          {role === "owner" && <Field label="UPI ID" value={upiId} onChange={setUpiId} placeholder="yourname@okhdfcbank" autoComplete="off" maxLength={80} />}
        </div>
        <FormError text={submit.error} />
        <button className="btn mt12" onClick={save} disabled={submit.busy || !dirty} aria-busy={submit.busy || undefined}>
          {submit.busy ? <Spinner /> : t("Save changes")}
        </button>
      </Section>
    </Sheet>
  );
}

const FEEDBACK_MAX = 2000;

function FeedbackSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [message, setMessage] = useState("");
  const submit = useSubmit(async () => {
    await api("/api/feedback", { body: { message: message.trim(), version: __APP_VERSION__ } });
  }, "Couldn't send your feedback. Try again.");
  const dirty = message.trim() !== "";
  useUnsavedChanges(open && dirty && !submit.busy);
  useEffect(() => {
    if (open) submit.setError("");
  }, [open]);

  async function send() {
    if (!dirty) return submit.setError("Write a few words first.");
    if (await submit.run()) {
      setMessage("");
      toast("Thanks, your feedback was sent");
      onClose();
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Send feedback" onDone={send} doneLabel="Send" busy={submit.busy}>
      <Section footer="It goes to the team that runs this pOS site, with the app version and device type. Don't include passwords or bank details. Feedback is kept for 12 months.">
        <div className="list">
          <Field
            label="Your feedback"
            type="textarea"
            value={message}
            onChange={setMessage}
            placeholder="What were you trying to do, and what happened?"
            maxLength={FEEDBACK_MAX}
            stack
          />
        </div>
        <FormError text={submit.error} />
        <button type="button" className="btn mt12" onClick={send} disabled={submit.busy} aria-busy={submit.busy || undefined}>
          {submit.busy ? <Spinner /> : t("Send")}
        </button>
      </Section>
    </Sheet>
  );
}

interface DeviceSession {
  id: string;
  current: boolean;
  userAgent: string;
  location: string;
  createdAt: string;
  seenAt: string;
}

const SESSIONS_KEY = "/api/account/sessions";
const ago = (t: string) => (Date.now() - Date.parse(t) < 60_000 ? tr("just now") : relTime(t));

function DevicesSection() {
  const tx = useT();
  const toast = useToast();
  const { data, error, loading, reload } = useApi<DeviceSession[]>(SESSIONS_KEY);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const asking = data?.find((d) => d.id === confirming) ?? null;
  const lastAsked = useRef<DeviceSession | null>(null);
  if (asking) lastAsked.current = asking;
  const shown = asking ?? lastAsked.current;

  async function signOutDevice(d: DeviceSession) {
    setBusy(d.id);
    try {
      await api(`${SESSIONS_KEY}/${encodeURIComponent(d.id)}`, {
        method: "DELETE",
      });
      toast(tr("Signed out {device}", { device: tr(deviceInfo(d.userAgent).device) }));
      invalidate(SESSIONS_KEY);
    } catch (e) {
      toast(errorText(e, "Couldn't sign out that device."), "alert");
    } finally {
      setBusy(null);
      setConfirming(null);
    }
  }

  return (
    <div className="set-devices mt12">
      <div className="set-sub-head">{tx("Signed-in devices")}</div>
      {error && !data ? (
        <InlineError text="Couldn't load your devices" error={error} retry={reload} />
      ) : (
        <div className="list icons">
          {loading && !data ? (
            <div className="row center" role="status" aria-label={tx("Loading devices")}>
              <Spinner />
            </div>
          ) : (
            (data ?? []).map((d) => {
              const info = deviceInfo(d.userAgent);
              const when = d.current ? tx("This device") : tx("Last active {when}", { when: ago(d.seenAt) });
              return (
                <Row
                  key={d.id}
                  icon={info.mobile ? "device" : "laptop"}
                  iconBg={d.current ? "var(--green)" : "var(--label-2)"}
                  title={deviceLabel(d.userAgent)}
                  sub={[when, d.location, tx("signed in {when}", { when: ago(d.createdAt) })].filter(Boolean).join(" · ")}
                  end={busy === d.id ? <Spinner /> : d.current ? undefined : <span className="value">{tx("Sign out")}</span>}
                  onClick={d.current || busy ? undefined : () => setConfirming(d.id)}
                />
              );
            })
          )}
        </div>
      )}
      <Alert
        open={!!asking}
        title={shown ? tx("Sign out {device}?", { device: deviceLabel(shown.userAgent) }) : ""}
        message="It will need your password to get back in."
        onClose={() => setConfirming(null)}
        actions={[
          { label: "Cancel", tone: "cancel", run: () => setConfirming(null) },
          { label: "Sign out", tone: "destructive", busy: !!asking && busy === asking.id, run: () => asking && void signOutDevice(asking) },
        ]}
      />
    </div>
  );
}

type PwField = "current" | "next" | "confirm";

function PasswordSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tx = useT();
  const toast = useToast();
  const { me } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [fieldFailure, setFieldFailure] = useState<{ field: PwField; message: string } | null>(null);
  const [failure, setFailure] = useState<AuthCopy | null>(null);
  const refs = { current: useRef<HTMLInputElement>(null), next: useRef<HTMLInputElement>(null), confirm: useRef<HTMLInputElement>(null) };
  const focus = (f: PwField) => requestAnimationFrame(() => refs[f].current?.focus());
  useUnsavedChanges(open && !!(current || next || confirm));

  const problems: Record<PwField, string> = {
    current: current ? "" : PASSWORD_CHANGE_COPY.currentMissing,
    next: newPasswordProblem(next),
    confirm: !confirm ? FIELD_COPY.confirmMissing : confirm !== next ? PASSWORD_CHANGE_COPY.confirmMismatch : "",
  };
  const shown = (f: PwField) => (fieldFailure?.field === f ? fieldFailure.message : submitted ? problems[f] : "");
  const edit = (f: PwField, set: (v: string) => void) => (v: string) => {
    set(v);
    if (fieldFailure?.field === f) setFieldFailure(null);
  };

  const fields = {
    current: usePasswordField({
      id: "pw-current",
      label: "Current",
      value: current,
      onChange: edit("current", setCurrent),
      error: shown("current"),
      isNew: false,
      inputRef: refs.current,
      autoFocus: true,
    }),
    next: usePasswordField({
      id: "pw-next",
      label: "New",
      value: next,
      onChange: edit("next", setNext),
      error: shown("next"),
      isNew: true,
      placeholder: "8+ characters",
      inputRef: refs.next,
    }),
    confirm: usePasswordField({
      id: "pw-confirm",
      label: "Confirm password",
      value: confirm,
      onChange: edit("confirm", setConfirm),
      error: shown("confirm"),
      isNew: true,
      showLength: false,
      inputRef: refs.confirm,
    }),
  };

  function close() {
    onClose();
    setTimeout(() => {
      setCurrent("");
      setNext("");
      setConfirm("");
      setSubmitted(false);
      setFieldFailure(null);
      setFailure(null);
    }, 300);
  }

  async function save() {
    if (busy) return;
    setSubmitted(true);
    setFieldFailure(null);
    setFailure(null);
    const first = (["current", "next", "confirm"] as const).find((f) => problems[f]);
    if (first) return focus(first);
    if (!navigator.onLine) return setFailure({ code: "offline", ...AUTH_COPY.offline });
    setBusy(true);
    let step: "verify" | "update" | "session" = "verify";
    try {
      const sb = await requireSupabase();
      const signedIn = await sb.auth.signInWithPassword({ email: me?.user.email ?? "", password: current });
      if (signedIn.error) throw signedIn.error;
      step = "update";
      const updated = await sb.auth.updateUser({ password: next });
      if (updated.error) throw updated.error;
      step = "session";
      const { data } = await sb.auth.getSession();
      await api("/api/account/password", { method: "POST", body: { accessToken: data.session?.access_token ?? "" } });
      void supabaseSignOut();
      toast("Password changed. Other devices were signed out.");
      invalidate(SESSIONS_KEY);
      close();
    } catch (e) {
      const copy = describeFailure(e, `change-password-${step}`);
      if (step === "verify" && copy.code === "invalid_credentials") {
        setFieldFailure({ field: "current", message: PASSWORD_CHANGE_COPY.currentWrong });
        focus("current");
      } else if (copy.code === "weak_password" || copy.code === "same_password") {
        setFieldFailure({ field: "next", message: copy.message });
        focus("next");
      } else setFailure(copy);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={close} title="Change password" onDone={save} doneLabel="Save" busy={busy}>
      <Section footer="Changing your password signs you out on every other device.">
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="list">
            {fields.current.field}
            {fields.next.field}
            {fields.confirm.field}
          </div>
          {fields.current.notes}
          {fields.next.notes}
          {fields.confirm.notes}
          <AuthFailure copy={failure} onAction={(a) => a === "retry" && void save()} busy={busy} />
          <button className="btn mt12" type="submit" disabled={busy} aria-busy={busy || undefined}>
            {busy ? <Spinner /> : tx("Change password")}
          </button>
        </form>
      </Section>
    </Sheet>
  );
}

const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

function PanSection() {
  const t = useT();
  const { me } = useAuth();
  const role = me?.profile?.role;
  const allowed = role === "owner" || role === "tenant";
  const { data } = useApi<PanResponse>(allowed ? "/api/pan" : null);
  const toast = useToast();
  const [pan, setPan] = useState("");
  const clean = pan.toUpperCase().replace(/\s/g, "");
  const submit = useSubmit(async () => {
    await api("/api/pan", { method: "PATCH", body: { pan: clean } });
    invalidate("/api/pan");
  }, "Couldn't save the PAN.");
  useEffect(() => {
    if (data) setPan(data.pan);
  }, [data]);
  const dirty = !!data && clean !== data.pan;
  useUnsavedChanges(dirty);
  if (!allowed || !data) return null;

  async function save() {
    if (clean && !PAN_RE.test(clean)) return submit.setError("Enter a valid PAN, like ABCDE1234F.");
    if (await submit.run()) toast(clean ? "PAN saved" : "PAN removed");
  }

  return (
    <div className="set-pref">
      <span className="set-pref-label">
        <I.receipt aria-hidden="true" />
        {t("PAN for HRA")}
      </span>
      <div className="list">
        <Field label="PAN" value={pan} onChange={(v) => setPan(v.toUpperCase())} placeholder="ABCDE1234F" maxLength={10} autoComplete="off" />
      </div>
      <FormError text={submit.error} />
      {dirty && (
        <button className="btn mt12" onClick={save} disabled={submit.busy} aria-busy={submit.busy || undefined}>
          {submit.busy ? <Spinner /> : t("Save PAN")}
        </button>
      )}
      <span className="set-pref-hint">
        {role === "owner"
          ? t("Printed on rent receipts and statements. Tenants paying more than ₹1 lakh a year need the landlord's PAN to claim HRA.")
          : t("Printed on your rent statements. Only you and your owner can see it.")}
      </span>
    </div>
  );
}

function NotificationSection() {
  const t = useT();
  const toast = useToast();
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState<"" | "toggle" | "test">("");

  useEffect(() => {
    let alive = true;
    pushState().then((s) => alive && setState(s));
    return () => {
      alive = false;
    };
  }, []);

  async function toggle(on: boolean) {
    setBusy("toggle");
    try {
      const s = on ? await enablePush() : await disablePush();
      setState(s);
      if (on && s === "on") toast("Notifications are on for this device");
      else if (on && s === "denied") toast("Notifications are blocked in this browser's settings.", "alert");
      else if (!on) toast("Notifications are off for this device");
    } catch (e) {
      toast(e instanceof ApiError || e instanceof Error ? e.message : "Couldn't change notifications.", "alert");
    } finally {
      setBusy("");
    }
  }

  async function test() {
    setBusy("test");
    try {
      const r = await api<{ devices: number; sent: number }>("/api/push/test", {
        method: "POST",
      });
      toast(r.sent ? "Test sent. It should arrive in a moment." : "Added to your inbox. Push isn't on for any device yet.");
    } catch (e) {
      toast(errorText(e, "Couldn't send a test."), "alert");
    } finally {
      setBusy("");
    }
  }

  const footer =
    state === "unsupported"
      ? needsInstallForPush()
        ? "On iPhone and iPad, add pOS to your Home Screen first (Share → Add to Home Screen), then turn notifications on from there."
        : "This browser can't show push notifications. Everything still arrives in your inbox."
      : state === "denied"
        ? "Notifications are blocked for pOS in this browser. Allow them in the browser's site settings, then come back."
        : "Payments, requests, lease reminders and settlements. Each device you turn this on for gets them.";

  return (
    <Section title="Notifications" className="set-card" footer={footer}>
      <div className="list icons">
        <Row icon="inbox" iconBg="var(--accent)" title="Inbox" sub="Everything pOS has told you, newest first" chevron to="/notifications" />
        {state === null ? (
          <div className="row" role="status">
            <IconTile icon="bell" bg="var(--red)" />
            <span className="grow">
              <span className="title">{t("Push on this device")}</span>
            </span>
            <span className="end">
              <Spinner size={18} />
            </span>
          </div>
        ) : (
          <Toggle
            label="Push on this device"
            sub={
              busy === "toggle"
                ? t("Working…")
                : state === "on"
                  ? t("On")
                  : state === "denied"
                    ? t("Blocked")
                    : state === "unsupported"
                      ? t("Not available")
                      : t("Off")
            }
            checked={state === "on"}
            disabled={busy === "toggle" || state === "unsupported" || state === "denied"}
            onChange={(v) => {
              if (busy || state === "unsupported" || state === "denied") return;
              void toggle(v);
            }}
          />
        )}
        {state === "on" && (
          <button type="button" className="row" onClick={test} disabled={!!busy}>
            <span className="grow">
              <span className="title" style={{ color: "var(--accent-press)" }}>
                {t("Send a test notification")}
              </span>
            </span>
            <span className="end">{busy === "test" && <Spinner size={18} />}</span>
          </button>
        )}
      </div>
    </Section>
  );
}

function LanguageSection() {
  const { me, refresh } = useAuth();
  const locale = useLocale();
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!me?.profile) return null;

  async function choose(next: Locale) {
    const before = getLocale();
    if (next === before || busy) return;
    setLocale(next);
    setBusy(true);
    try {
      await api("/api/profile", { method: "PATCH", body: { locale: next } });
      await refresh();
    } catch (e) {
      setLocale(before);
      toast(
        e instanceof ApiError && e.status === 0 ? "You're offline. Try again when you're back online." : "Couldn't change the language. Try again.",
        "alert",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="set-pref">
      <span className="set-pref-label">
        <I.chat aria-hidden="true" />
        {t("Language")}
      </span>
      <Segmented label={t("Language")} value={locale} onChange={choose} options={LOCALES} />
      <span className="set-pref-hint">{t("Screens, buttons and messages use this language. Receipts and statements stay in English.")}</span>
    </div>
  );
}

function SoundSection() {
  const t = useT();
  const [p, setP] = useState<SoundPrefs>(getSound);
  const set = (patch: Partial<SoundPrefs>) => setP(setSound(patch));
  const volume = { soft: "Soft", medium: "Medium", loud: "Loud" }[p.volume];
  return (
    <Disclosure className="set-disclose" icon="speaker" tone="var(--pink)" title="Sounds" summary={p.on ? t("On · {volume}", { volume: t(volume) }) : t("Off")}>
      <div className="list">
        <Toggle
          label="UI sounds"
          sub="Soft clicks, a chime when something is saved and a cash-register ding when rent comes in"
          checked={p.on}
          onChange={(on) => {
            set({ on });
            if (on) play("success");
          }}
        />
      </div>
      {p.on && (
        <>
          <div className="display-group">
            <span className="display-label">{t("Sound style")}</span>
            <Segmented<SoundStyle>
              label="Sound style"
              value={p.style}
              onChange={(style) => {
                set({ style });
                setTimeout(() => play("success"), 90);
              }}
              options={[
                { value: "modern", label: "Modern" },
                { value: "classic", label: "Classic" },
              ]}
            />
          </div>
          <div className="display-group">
            <span className="display-label">{t("Volume")}</span>
            <Segmented<SoundVolume>
              label="Volume"
              value={p.volume}
              onChange={(volume) => {
                set({ volume });
                setTimeout(() => play("notify"), 90);
              }}
              options={[
                { value: "soft", label: "Soft" },
                { value: "medium", label: "Medium" },
                { value: "loud", label: "Loud" },
              ]}
            />
          </div>
          <button type="button" className="btn tinted md mt12" data-sound="off" onClick={() => play("money")}>
            {t("Play a sample")}
          </button>
        </>
      )}
      <p className="set-pref-hint">{t("On iPhone, sounds follow the silent switch and never pause your music.")}</p>
    </Disclosure>
  );
}

function GestureSection() {
  const t = useT();
  const g = useGestures();
  const [guide, setGuide] = useState(false);
  const set = (patch: Partial<GesturePrefs>) => setGestures({ ...getGestures(), ...patch });
  const on = [g.edgeBack, g.tabSwipe, g.rowSwipe, g.longPress].filter(Boolean).length;
  return (
    <Disclosure className="set-disclose" icon="hand" tone="var(--orange)" title="Gestures" summary={t("{on} of 4 on", { on })}>
      <div className="list">
        <Toggle
          label="Swipe from the edge to go back"
          sub="Drag from the left edge of a screen to go back to the last one"
          checked={g.edgeBack}
          onChange={(edgeBack) => set({ edgeBack })}
        />
        <Toggle
          label="Swipe between tabs"
          sub="Swipe left or right on Home, Rent, Tenants and the other tabs"
          checked={g.tabSwipe}
          onChange={(tabSwipe) => set({ tabSwipe })}
        />
        <Toggle
          label="Swipe rows for quick actions"
          sub="Swipe right to record a payment, left to remind or call"
          checked={g.rowSwipe}
          onChange={(rowSwipe) => set({ rowSwipe })}
        />
        <Toggle
          label="Hold a row for more"
          sub="Press and hold a tenant or a rent line to see all its actions"
          checked={g.longPress}
          onChange={(longPress) => set({ longPress })}
        />
      </div>
      <button type="button" className="btn tinted md mt12" onClick={() => setGuide(true)}>
        {t("See all gestures")}
      </button>
      <GestureGuide open={guide} onClose={() => setGuide(false)} />
    </Disclosure>
  );
}

const DEMOS: { pad: string; title: string; text: string }[] = [
  {
    pad: "edge",
    title: "Go back",
    text: "Drag from the left edge of any screen with a back button.",
  },
  {
    pad: "tabs",
    title: "Next tab",
    text: "Swipe sideways on a tab screen to move to the tab beside it.",
  },
  {
    pad: "row",
    title: "Quick actions",
    text: "On Rent and Tenants, swipe a row left to remind or call, right to record a payment. Swipe all the way to do it at once.",
  },
  {
    pad: "hold",
    title: "Hold for more",
    text: "Press and hold a row to see every action, like copying a phone number.",
  },
  {
    pad: "pull",
    title: "Refresh",
    text: "Pull down at the top of a tab screen to check for the newest numbers.",
  },
  {
    pad: "pinch",
    title: "Zoom photos",
    text: "Pinch or double-tap a payment screenshot or repair photo to zoom. Swipe down to close it.",
  },
];

function GestureGuide({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <Sheet open={open} onClose={onClose} title="Gestures">
      <Section footer="Prefer the keyboard? Press / or Ctrl K anywhere and type a command like “call Ravi”.">
        <div className="list">
          {DEMOS.map((d) => (
            <div className="gesture-demo" key={d.pad}>
              <span className={`gesture-pad ${d.pad}`} aria-hidden="true" />
              <span>
                <span className="t-headline" style={{ display: "block" }}>
                  {t(d.title)}
                </span>
                <span className="t-sub c2">{t(d.text)}</span>
              </span>
            </div>
          ))}
        </div>
      </Section>
    </Sheet>
  );
}
