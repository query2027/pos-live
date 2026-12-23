import { useEffect, useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { useAuth } from "../../lib/auth";
import { artSrc, type EmptyArt } from "../../components/kit";
import AuthForm from "./AuthForm";
import { NewLinkForm } from "./AuthParts";
import { motionReduced, haptic } from "../../lib/ui/perf";
import { useCountUp, useCycle, useHoverTilt, useParallax, useReveal } from "../../lib/ui/delight";
import "../../styles/auth.css";
import "../../styles/welcome.css";
import { useT } from "../../lib/i18n";

type Tint = "green" | "accent" | "orange" | "purple";
const PERKS: { art: EmptyArt; title: string; text: string }[] = [
  { art: "rent", title: "Rent that tracks itself", text: "Monthly charges, part payments and overdue alerts, without a spreadsheet." },
  { art: "upi-pay", title: "UPI in one tap", text: "Tenants pay from any UPI app. You confirm it, and the ledger updates." },
  { art: "requests", title: "Repairs with photos", text: "Tenants report problems. Your caretaker updates them as work happens." },
];

const FEATURES: { art: EmptyArt; title: string; text: string; tint: Tint }[][] = [
  [
    { art: "calendar", title: "Rent calendar", text: "See who pays when, a month at a glance.", tint: "accent" },
    { art: "qr-codes", title: "Unit QR codes", text: "One on each door, for rent and repairs.", tint: "purple" },
    { art: "meters", title: "Meter readings", text: "Snap the meter and pOS reads it for you.", tint: "orange" },
    { art: "receipts", title: "Receipts", text: "A receipt for every payment, ready to share.", tint: "green" },
    { art: "statement", title: "Bank statement match", text: "Match money received to the right tenant.", tint: "accent" },
    { art: "whatsapp", title: "WhatsApp reminders", text: "Friendly rent reminders, ready to send.", tint: "green" },
  ],
  [
    { art: "expenses", title: "Expenses", text: "Log repairs and bills against each property.", tint: "orange" },
    { art: "reports", title: "Reports", text: "Income, dues and expenses by month.", tint: "purple" },
    { art: "recurring", title: "Recurring charges", text: "Maintenance and parking, added every month.", tint: "accent" },
    { art: "lease", title: "Leases", text: "Terms, renewals and deposits in one place.", tint: "green" },
    { art: "history", title: "Payment history", text: "Every rupee, month by month, for each tenant.", tint: "orange" },
    { art: "synced", title: "Works offline", text: "Keep working without signal; it syncs later.", tint: "purple" },
  ],
];

const ROLES: { art: EmptyArt; title: string; text: string; points: string[]; tint: Tint }[] = [
  {
    art: "role-owner",
    title: "Owners",
    text: "Every property, rent roll and rupee on one calm home screen.",
    points: ["Confirm UPI payments in a tap", "Monthly reports and settlements"],
    tint: "accent",
  },
  {
    art: "role-tenant",
    title: "Tenants",
    text: "Pay rent by UPI, keep every receipt and report problems with photos.",
    points: ["Pay from any UPI app", "Receipts and payment history"],
    tint: "orange",
  },
  {
    art: "role-staff",
    title: "Caretakers",
    text: "A daily list of rounds, meter readings and repairs to finish.",
    points: ["Today's tasks in one list", "Photo updates on repairs"],
    tint: "green",
  },
];

const STEPS: { art: EmptyArt; title: string; text: string }[] = [
  { art: "properties", title: "Add your properties", text: "Buildings, units and rent amounts in a few minutes." },
  { art: "invites", title: "Invite tenants and staff", text: "Share a link or QR code. They join with a PIN." },
  { art: "paid", title: "Get paid, stay calm", text: "Payments, reminders and receipts keep themselves in order." },
];

const TRUST: { art: EmptyArt; title: string; text: string; tint: Tint; wide?: boolean }[] = [
  {
    art: "trust",
    title: "Receipts anyone can verify",
    text: "Each receipt carries a QR code that proves it came from pOS.",
    tint: "purple",
    wide: true,
  },
  { art: "languages", title: "English and हिन्दी", text: "Switch the whole app to Hindi in Settings.", tint: "orange" },
  { art: "install", title: "Install it like an app", text: "Add pOS to your home screen. It opens fast and works offline.", tint: "green" },
  { art: "locked", title: "Your data stays yours", text: "Download everything or delete your account whenever you like.", tint: "accent", wide: true },
];

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const scrollBehavior = (): ScrollBehavior => (motionReduced() ? "auto" : "smooth");

function goToSignIn() {
  const field = document.querySelector<HTMLInputElement>(".welcome-form input:not([type='hidden'])");
  const target = field ?? document.querySelector<HTMLElement>(".welcome-form");
  target?.scrollIntoView({ block: "center", behavior: scrollBehavior() });
  window.setTimeout(() => field?.focus({ preventScroll: true }), motionReduced() ? 0 : 420);
}

export default function Welcome({ unlinked = false }: { unlinked?: boolean }) {
  const t = useT();
  const { notice, noticeLink, clearNotice, refresh } = useAuth();
  const [retrying, setRetrying] = useState(false);
  const stage = useParallax<HTMLDivElement>();
  const more = useReveal<HTMLDivElement>();
  const tilt = useHoverTilt<HTMLDivElement>();
  const [hoverRole, setHoverRole] = useState<number | null>(null);
  const [cycled, setRole] = useCycle(ROLES.length, 2600, hoverRole === null);
  const role = hoverRole ?? cycled;
  const received = useCountUp(18500, { delay: 700, ms: 1400 });
  const [tapped, setTapped] = useState(0);

  useEffect(() => {
    document.title = t("pOS · Rent, tenants and requests");
  }, [t]);

  const pickRole = (i: number) => {
    setRole(i);
    document.getElementById("wx-roles")?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  };

  return (
    <main id="main-content" tabIndex={-1} className="wx">
      <div className="welcome welcome-home page fade" style={{ paddingTop: "calc(var(--safe-t) + 36px)" }}>
        <div className="welcome-intro">
          <div className="welcome-hero">
            <div className="wx-stage" ref={stage}>
              <span className="wx-aurora" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="wx-sparks" aria-hidden="true">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <i key={i} style={{ "--i": i } as CSSProperties} />
                ))}
              </span>
              <span className="wx-art-wrap">
                <img
                  className="welcome-art"
                  src="/img/welcome-hero.webp"
                  alt={t("An apartment building beside a phone showing rent paid by UPI")}
                  width={640}
                  height={440}
                  fetchPriority="high"
                />
              </span>
              <div
                className="wx-chip wx-chip-a"
                aria-hidden="true"
                data-tapped={tapped || undefined}
                key={`paid-${tapped}`}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  setTapped((n) => n + 1);
                  haptic("money");
                }}
              >
                <img src={artSrc("paid")} alt="" width={48} height={36} draggable={false} />
                <span>
                  <b className="num">{inr(received)}</b>
                  <small>{t("Rent received")}</small>
                </span>
              </div>
              <div className="wx-chip wx-chip-b" aria-hidden="true">
                <img src={artSrc("requests")} alt="" width={48} height={36} draggable={false} />
                <span>
                  <b>{t("Repair done")}</b>
                  <small>{t("Kitchen tap, A-101")}</small>
                </span>
              </div>
              <div className="wx-chip wx-chip-c" aria-hidden="true">
                <img src={artSrc("whatsapp")} alt="" width={48} height={36} draggable={false} />
                <span>
                  <b>{t("Receipt sent")}</b>
                  <small>{t("on WhatsApp")}</small>
                </span>
              </div>
            </div>
            <img className="app-icon" src="/icons/icon.svg" alt="" width={64} height={64} />
            <h1 className="wordmark">
              p<i>{t("OS")}</i>
            </h1>
            <p className="t-callout c2">{t("Your rental properties, rent and tenants, all in one calm place.")}</p>
            <div className="wx-for" role="group" aria-label={t("Made for")}>
              {ROLES.map((r, i) => (
                <button
                  type="button"
                  key={r.title}
                  className="wx-for-pill"
                  aria-pressed={role === i}
                  data-tint={r.tint}
                  onClick={() => pickRole(i)}
                  onPointerEnter={(e) => e.pointerType === "mouse" && setHoverRole(i)}
                  onPointerLeave={() => setHoverRole(null)}
                >
                  {t(r.title)}
                </button>
              ))}
              <span className="wx-for-lens" aria-hidden="true" style={{ "--at": role } as CSSProperties} />
            </div>
          </div>
          <div className="perks">
            {PERKS.map((p) => (
              <div className="perk" key={p.title}>
                <img className="perk-art" src={artSrc(p.art)} alt="" width={64} height={48} decoding="async" draggable={false} />
                <div>
                  <b>{t(p.title)}</b>
                  <span>{t(p.text)}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="welcome-form">
          <h2 className="welcome-form-title">{t("Sign in or create your account")}</h2>
          {unlinked && (
            <div className="banner blue notice wx-unlinked" role="status">
              <span className="wx-pulse" aria-hidden="true" />
              <span className="grow">{t("This copy of pOS isn't linked to its server yet. Look around; sign-in opens once it is.")}</span>
              <button
                type="button"
                className="mini-btn"
                disabled={retrying}
                onClick={() => {
                  setRetrying(true);
                  void refresh().finally(() => setRetrying(false));
                }}
              >
                {t("Try again")}
              </button>
            </div>
          )}
          {notice && (
            <div className="banner blue notice" role="status">
              <span className="grow" style={{ fontSize: 15 }}>
                {t(notice)}
              </span>
            </div>
          )}
          {noticeLink ? (
            <div className="stack-12">
              <NewLinkForm kind={noticeLink} />
              <button type="button" className="t-sub c-accent auth-link" onClick={clearNotice}>
                {t("Back to sign in")}
              </button>
            </div>
          ) : (
            <AuthForm />
          )}
          <p className="legal">{t("Tenants and staff: open the invite link the owner sent you, then enter your PIN.")}</p>
          <nav className="legal-inline" aria-label={t("Legal")}>
            <Link to="/privacy">{t("Privacy policy")}</Link>
            <Link to="/terms">{t("Terms of use")}</Link>
          </nav>
        </div>
        <a
          className="wx-scroll-cue"
          href="#wx-features"
          aria-label={t("See everything pOS does")}
          onClick={(e) => {
            e.preventDefault();
            document.getElementById("wx-features")?.scrollIntoView({ block: "start", behavior: scrollBehavior() });
          }}
        >
          <span aria-hidden="true" />
        </a>
      </div>

      <div className="wx-more" ref={more}>
        <section className="wx-section" id="wx-features" aria-labelledby="wx-features-title">
          <header className="wx-head" data-reveal>
            <span className="wx-eyebrow">{t("Features")}</span>
            <h2 id="wx-features-title">{t("Everything your rentals need")}</h2>
            <p>{t("One app for rent, money, repairs and paperwork.")}</p>
          </header>
          <div className="wx-marquee" data-reveal>
            {FEATURES.map((row, r) => (
              <div className="wx-row" key={r} data-dir={r % 2 ? "rev" : "fwd"}>
                {[0, 1].map((copy) => (
                  <ul className="wx-track" key={copy} aria-hidden={copy === 1 || undefined}>
                    {row.map((f) => (
                      <li className="wx-feature" key={f.title} data-tint={f.tint}>
                        <img src={artSrc(f.art)} alt="" width={120} height={90} loading="lazy" decoding="async" draggable={false} />
                        <b>{t(f.title)}</b>
                        <span>{t(f.text)}</span>
                      </li>
                    ))}
                  </ul>
                ))}
              </div>
            ))}
          </div>
        </section>

        <section className="wx-section" id="wx-roles" aria-labelledby="wx-roles-title">
          <header className="wx-head" data-reveal>
            <span className="wx-eyebrow">{t("For everyone")}</span>
            <h2 id="wx-roles-title">{t("Made for everyone in the building")}</h2>
            <p>{t("Owners, tenants and caretakers each get a screen that fits their day.")}</p>
          </header>
          <div className="wx-roles" ref={tilt}>
            {ROLES.map((r, i) => (
              <article
                className="wx-role"
                key={r.title}
                data-tint={r.tint}
                data-reveal
                data-tilt
                data-active={role === i || undefined}
                style={{ "--i": i } as CSSProperties}
                onPointerEnter={(e) => e.pointerType === "mouse" && setHoverRole(i)}
                onPointerLeave={() => setHoverRole(null)}
              >
                <span className="wx-glare" aria-hidden="true" />
                <img src={artSrc(r.art)} alt="" width={240} height={180} loading="lazy" decoding="async" draggable={false} />
                <h3>{t(r.title)}</h3>
                <p>{t(r.text)}</p>
                <ul>
                  {r.points.map((p) => (
                    <li key={p}>{t(p)}</li>
                  ))}
                </ul>
              </article>
            ))}
          </div>
        </section>

        <section className="wx-section" aria-labelledby="wx-steps-title">
          <header className="wx-head" data-reveal>
            <span className="wx-eyebrow">{t("How it works")}</span>
            <h2 id="wx-steps-title">{t("Up and running in three steps")}</h2>
          </header>
          <ol className="wx-steps" data-reveal>
            <span className="wx-steps-line" aria-hidden="true">
              <i />
            </span>
            {STEPS.map((s, i) => (
              <li className="wx-step" key={s.title} style={{ "--i": i } as CSSProperties}>
                <span className="wx-step-art">
                  <img src={artSrc(s.art)} alt="" width={200} height={150} loading="lazy" decoding="async" draggable={false} />
                  <span className="wx-step-n num" aria-hidden="true">
                    {i + 1}
                  </span>
                </span>
                <h3>{t(s.title)}</h3>
                <p>{t(s.text)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="wx-section" aria-labelledby="wx-trust-title">
          <header className="wx-head" data-reveal>
            <span className="wx-eyebrow">{t("Peace of mind")}</span>
            <h2 id="wx-trust-title">{t("Built to be trusted")}</h2>
          </header>
          <div className="wx-bento">
            {TRUST.map((c, i) => (
              <article className="wx-tile" key={c.title} data-tint={c.tint} data-wide={c.wide || undefined} data-reveal style={{ "--i": i } as CSSProperties}>
                <img src={artSrc(c.art)} alt="" width={180} height={135} loading="lazy" decoding="async" draggable={false} />
                <div>
                  <h3>{t(c.title)}</h3>
                  <p>{t(c.text)}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        <section className="wx-cta" data-reveal aria-labelledby="wx-cta-title">
          <span className="wx-aurora" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          <img src={artSrc("caught-up")} alt="" width={240} height={180} loading="lazy" decoding="async" draggable={false} />
          <h2 id="wx-cta-title">{t("Ready when you are")}</h2>
          <p>{t("Set up your first property in a few minutes. Your tenants join with a link.")}</p>
          <button type="button" className="btn wx-cta-btn" onClick={goToSignIn}>
            {t("Sign in or create your account")}
          </button>
        </section>

        <footer className="wx-foot">
          <span className="wordmark">
            p<i>{t("OS")}</i>
          </span>
          <nav aria-label={t("More about pOS")}>
            <Link to="/whats-new">{t("What's new")}</Link>
            <Link to="/privacy">{t("Privacy policy")}</Link>
            <Link to="/terms">{t("Terms of use")}</Link>
          </nav>
        </footer>
      </div>
    </main>
  );
}
