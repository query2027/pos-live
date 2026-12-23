import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateLabel, daysFromToday, firstName, monthLabel, rupees } from "../../lib/format";
import { rentUpiNote, upiLink } from "../../lib/links";
import { useT } from "../../lib/i18n";
import { artSrc, Spinner, type EmptyArt } from "../../components/kit";
import { UpiPay } from "../../components/UpiPay";
import { choiceAmount, PayAmountPicker, type PayChoice } from "../../components/PayAmountPicker";
import { I } from "../../components/icons";
import "../../styles/public.css";
import "../../styles/upi.css";

interface PayDetails {
  valid: true;
  status: "upcoming" | "due" | "partial" | "awaiting" | "paid" | "overdue";
  amount: number;
  balance: number;
  pending: number;
  overdue: boolean;
  month: string;
  dueDate: string;
  unitLabel: string;
  propertyName: string;
  tenantFirstName: string;
  payee: { name: string; upiId: string };
  ref?: string;
}

export default function PayLink() {
  const { code = "" } = useParams();
  const { status } = useAuth();
  const signedIn = status === "ready";
  return (
    <PayShell>
      <Lookup key={code} code={code} signedIn={signedIn} />
    </PayShell>
  );
}

export function PayShell({ children }: { children: ReactNode }) {
  const t = useT();
  const { status } = useAuth();
  const signedIn = status === "ready";
  useEffect(() => {
    document.title = t("Pay rent by UPI · pOS");
  }, [t]);
  return (
    <div className="verify-page pay-page">
      <a className="skip-link" href="#pay-main">
        {t("Skip to content")}
      </a>
      <header className="verify-top">
        <Link to="/" className="verify-brand">
          <img src="/icons/icon.svg" alt="" width={34} height={34} />
          <span>
            <b>{t("pOS")}</b>
            <small>{t("Rent payment")}</small>
            <span className="vh">, {t("Home")}</span>
          </span>
        </Link>
        <Link to="/" className="verify-open">
          {signedIn ? t("Back to pOS") : t("Open pOS")}
        </Link>
      </header>
      <main id="pay-main" className="verify-main" tabIndex={-1}>
        {children}
      </main>
      <footer className="verify-foot">
        <I.lock aria-hidden="true" />
        <span>{t("pOS never holds your money. You pay the owner directly through your own UPI app, and this page shows only what's needed to pay.")}</span>
      </footer>
    </div>
  );
}

function Lookup({ code, signedIn }: { code: string; signedIn: boolean }) {
  const t = useT();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<PayDetails | ApiError | null>(null);
  useEffect(() => {
    let live = true;
    api<PayDetails>(`/api/pay/${encodeURIComponent(code)}`).then(
      (v) => live && setResult(v),
      (e: unknown) => live && setResult(e instanceof ApiError ? e : new ApiError("Couldn't load this pay link.", 0)),
    );
    return () => {
      live = false;
    };
  }, [code, attempt]);

  if (!result)
    return (
      <section className="verify-card checking" aria-busy="true" aria-live="polite">
        <div className="verify-seal neutral">
          <Spinner size={30} />
        </div>
        <h1>{t("Opening the pay link…")}</h1>
      </section>
    );
  if (result instanceof ApiError) {
    if (result.status === 404)
      return (
        <Notice tone="invalid" icon={<I.x />} art="link" title={t("This pay link isn't valid")}>
          {t("It may have been copied only in part. Ask the owner to send it again.")}
        </Notice>
      );
    return (
      <Notice tone="neutral" icon={<I.alert />} art="error" title={t("Couldn't open the pay link")}>
        {result.message}
        <div className="verify-actions">
          <button
            className="btn md auto"
            onClick={() => {
              setResult(null);
              retry((n) => n + 1);
            }}
          >
            {t("Try again")}
          </button>
        </div>
      </Notice>
    );
  }
  return <Pay d={result} signedIn={signedIn} />;
}

export function Notice({ tone, icon, art, title, children }: { tone: string; icon: ReactNode; art?: EmptyArt; title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <section className={`verify-card verdict ${tone}`} aria-live="polite">
      {art ? (
        <img className="verify-art" src={artSrc(art)} alt="" aria-hidden="true" width={240} height={180} decoding="async" draggable={false} />
      ) : (
        <div className={`verify-seal ${tone}`}>{icon}</div>
      )}
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      <p>{children}</p>
    </section>
  );
}

function Pay({ d, signedIn }: { d: PayDetails; signedIn: boolean }) {
  const t = useT();
  const [choice, setChoice] = useState<PayChoice>({ kind: "full", amount: d.amount });
  const owner = d.payee.name || t("the owner");
  const ownerFirst = firstName(d.payee.name) || t("the owner");
  const place = [d.unitLabel, d.propertyName].filter(Boolean).join(", ");

  if (d.status === "paid")
    return (
      <Notice tone="genuine" icon={<I.check />} art="paid" title={t("Rent for {month} is paid", { month: monthLabel(d.month, true) })}>
        {t("Nothing is due on this link. Thank you!")}
      </Notice>
    );
  if (d.amount === 0)
    return (
      <Notice tone="voided" icon={<I.clock />} art="waiting" title={t("Waiting for {owner} to confirm", { owner: ownerFirst })}>
        {t("{amount} was reported as paid for {month}. It shows as paid once {owner} confirms it.", {
          amount: rupees(d.pending),
          month: monthLabel(d.month, true),
          owner: ownerFirst,
        })}
      </Notice>
    );

  const late = d.overdue ? -daysFromToday(d.dueDate) : 0;
  const note = rentUpiNote(d.month, d.unitLabel);
  const payNow = choiceAmount(choice, d.amount);
  const tooMuch = choice.kind === "other" && choice.amount > d.amount;
  const link = d.payee.upiId && payNow > 0 ? upiLink({ upiId: d.payee.upiId, name: d.payee.name || "Owner", amount: payNow, note, ref: d.ref }) : "";

  return (
    <>
      <section className={`pay-card${d.overdue ? " is-overdue" : ""}`}>
        <p className="pay-card-k">
          {d.tenantFirstName ? t("{name}'s rent", { name: d.tenantFirstName }) : t("Rent")} · {monthLabel(d.month, true)}
        </p>
        <h1 className="pay-card-amount num">{rupees(d.amount)}</h1>
        {place && <p className="pay-card-place">{place}</p>}
        <p className={`pay-card-due ${d.overdue ? "late" : ""}`}>
          {d.overdue
            ? t("{late} {value} late · was due {date}", { late, value: late === 1 ? t("day") : t("days"), date: dateLabel(d.dueDate) })
            : t("Due {date}", { date: dateLabel(d.dueDate, true) })}
        </p>
        <p className="pay-card-to">
          <I.person aria-hidden="true" /> {t("Pay to {name}", { name: owner })}
        </p>
      </section>

      {d.payee.upiId ? (
        <section className="verify-card pay-actions">
          <h2 className="verify-h2">{t("How much are you paying?")}</h2>
          <PayAmountPicker balance={d.amount} value={choice} onChange={setChoice} />
          {tooMuch && <p className="pay-amount-left is-error">{t("The most that can be paid on this link is {amount}.", { amount: rupees(d.amount) })}</p>}
          {link && !tooMuch && (
            <div className="mt16">
              <UpiPay link={link} amount={payNow} note={note} payee={d.payee} reference={d.ref} />
            </div>
          )}
        </section>
      ) : (
        <Notice tone="neutral" icon={<I.wallet />} title={t("Pay {value} directly", { value: owner })}>
          {t("{owner} hasn't added a UPI ID yet. Pay by cash, bank transfer or UPI as usual.", { owner: ownerFirst })}
        </Notice>
      )}

      <AfterPay ownerFirst={ownerFirst} signedIn={signedIn} />
    </>
  );
}

export function AfterPay({ ownerFirst, signedIn, rent = true }: { ownerFirst: string; signedIn: boolean; rent?: boolean }) {
  const t = useT();
  return (
    <section className="pay-after" aria-labelledby="pay-after-h">
      <h2 id="pay-after-h" className="verify-h2">
        {t("After you pay")}
      </h2>
      <ol>
        <li>
          <b>{t("Wait for “Success” in your UPI app")}</b>
          <span>{t("Keep the 12-digit UTR from the receipt. It helps {owner} match the payment.", { owner: ownerFirst })}</span>
        </li>
        <li>
          <b>{t("Tell {owner} it's paid", { owner: ownerFirst })}</b>
          <span>
            {!rent
              ? t("Send {owner} the UPI receipt. The reference in the note tells them what it was for.", { owner: ownerFirst })
              : signedIn
                ? t("Open pOS and tap “I have paid” on this month's rent.")
                : t("If you're the tenant, open pOS and tap “I have paid”. Otherwise send the tenant the UPI receipt.")}
          </span>
        </li>
      </ol>
      {rent && (
        <Link to="/" className="btn tinted md mt12">
          <I.checkCircle /> {signedIn ? t("Open pOS to mark it paid") : t("Open pOS")}
        </Link>
      )}
    </section>
  );
}
