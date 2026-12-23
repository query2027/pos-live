import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { amountOrZero, dateLabel, firstName, monthLabel, rupees } from "../../lib/format";
import { upiLink } from "../../lib/links";
import { useT } from "../../lib/i18n";
import { Field, Spinner } from "../../components/kit";
import { UpiPay } from "../../components/UpiPay";
import { choiceAmount, PayAmountPicker, type PayChoice } from "../../components/PayAmountPicker";
import { I } from "../../components/icons";
import { AfterPay, Notice, PayShell } from "./PayLink";
import "../../styles/public.css";
import "../../styles/upi.css";

interface UnitPayDetails {
  valid: true;
  unitLabel: string;
  propertyName: string;
  occupied: boolean;
  months: { month: string; dueDate: string; balance: number; overdue: boolean }[];
  due: number;
  pending: number;
  paidThrough: string | null;
  payee: { name: string; upiId: string };
  ref: string;
  refs: { deposit: string; maintenance: string; other: string };
}

type Purpose = "rent" | "deposit" | "maintenance" | "other";
const PURPOSE_NOTE: Record<Purpose, string> = { rent: "Rent", deposit: "Deposit", maintenance: "Maintenance", other: "Payment" };

export default function PayUnit() {
  const { code = "" } = useParams();
  return (
    <PayShell>
      <UnitLookup key={code} code={code} />
    </PayShell>
  );
}

function UnitLookup({ code }: { code: string }) {
  const t = useT();
  const { status } = useAuth();
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<UnitPayDetails | ApiError | null>(null);
  useEffect(() => {
    let live = true;
    api<UnitPayDetails>(`/api/pay/u/${encodeURIComponent(code)}`).then(
      (v) => live && setResult(v),
      (e: unknown) => live && setResult(e instanceof ApiError ? e : new ApiError("Couldn't load what's due.", 0)),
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
        <h1>{t("Checking what's due…")}</h1>
      </section>
    );
  if (result instanceof ApiError) {
    if (result.status === 404)
      return (
        <Notice tone="invalid" icon={<I.x />} art="qr-codes" title={t("This QR code isn't valid")}>
          {t("It may be damaged or no longer in use. Ask the owner for a new one.")}
        </Notice>
      );
    return (
      <Notice tone="neutral" icon={<I.alert />} art="error" title={t("Couldn't check what's due")}>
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
  return <UnitPay d={result} signedIn={status === "ready"} />;
}

function UnitPay({ d, signedIn }: { d: UnitPayDetails; signedIn: boolean }) {
  const t = useT();
  const [purpose, setPurpose] = useState<Purpose>(d.occupied ? "rent" : "deposit");
  const [choice, setChoice] = useState<PayChoice>({ kind: "full", amount: d.due });
  const [typed, setTyped] = useState("");
  const owner = d.payee.name || t("the owner");
  const ownerFirst = firstName(d.payee.name) || t("the owner");
  const place = [d.unitLabel, d.propertyName].filter(Boolean).join(", ");
  const purposes: { value: Purpose; label: string }[] = [
    ...(d.occupied ? [{ value: "rent" as const, label: t("Rent") }] : []),
    { value: "deposit", label: t("Deposit") },
    { value: "maintenance", label: t("Maintenance") },
    { value: "other", label: t("Other") },
  ];

  const rent = purpose === "rent";
  const months = choice.kind === "through" ? d.months.filter((m) => m.month <= choice.through) : d.months;
  const span = months.length
    ? months.length === 1
      ? monthLabel(months[0].month, false, "en")
      : `${monthLabel(months[0].month, false, "en")}-${monthLabel(months[months.length - 1].month, false, "en")}`
    : "";
  const amount = rent ? choiceAmount(choice, d.due) : amountOrZero(typed);
  const tooMuch = rent && choice.kind === "other" && choice.amount > d.due;
  const ref = rent ? d.ref : d.refs[purpose];
  const note = rent ? `Rent ${span} ${d.unitLabel}`.replace(/\s+/g, " ").trim() : `${PURPOSE_NOTE[purpose]} ${d.unitLabel}`.trim();
  const link = d.payee.upiId && (!rent || amount > 0) && !tooMuch ? upiLink({ upiId: d.payee.upiId, name: d.payee.name || "Owner", amount, note, ref }) : "";
  const oldest = d.months[0];

  return (
    <>
      <section className={`pay-card${rent && oldest?.overdue ? " is-overdue" : ""}`}>
        <p className="pay-card-k">{place || t("Your unit")}</p>
        {rent ? (
          <>
            <h1 className="pay-card-amount num">{rupees(d.due)}</h1>
            <p className={`pay-card-due ${oldest?.overdue ? "late" : ""}`}>
              {d.due > 0
                ? d.months.length > 1
                  ? t("{n} months open · oldest was due {date}", { n: d.months.length, date: dateLabel(oldest.dueDate) })
                  : oldest.overdue
                    ? t("Rent for {month} · was due {date}", { month: monthLabel(oldest.month, true), date: dateLabel(oldest.dueDate) })
                    : t("Rent for {month} · due {date}", { month: monthLabel(oldest.month, true), date: dateLabel(oldest.dueDate, true) })
                : d.paidThrough
                  ? t("Rent is paid through {month}", { month: monthLabel(d.paidThrough, true) })
                  : t("Nothing is due right now")}
            </p>
          </>
        ) : (
          <h1 className="pay-card-amount">{t(PURPOSE_NOTE[purpose])}</h1>
        )}
        <p className="pay-card-to">
          <I.person aria-hidden="true" /> {t("Pay to {name}", { name: owner })}
        </p>
      </section>

      <section className="verify-card pay-actions">
        <div className="chips pay-purpose" role="group" aria-label={t("What are you paying for?")}>
          {purposes.map((p) => (
            <button
              key={p.value}
              type="button"
              className="chip"
              aria-pressed={purpose === p.value}
              onClick={() => {
                setPurpose(p.value);
                setTyped("");
              }}
            >
              {p.label}
            </button>
          ))}
        </div>

        {!d.payee.upiId ? (
          <p className="pay-amount-left">{t("{owner} hasn't added a UPI ID yet. Pay by cash, bank transfer or UPI as usual.", { owner: ownerFirst })}</p>
        ) : rent && d.due === 0 ? (
          <p className="pay-amount-left">
            {d.pending > 0
              ? t("{amount} was reported as paid and is waiting for {owner} to confirm it.", { amount: rupees(d.pending), owner: ownerFirst })
              : t("Nothing to pay. Thank you! Scan again next month to see the new rent.")}
          </p>
        ) : (
          <>
            {rent ? (
              <>
                <h2 className="verify-h2 mt16">{t("How much are you paying?")}</h2>
                <PayAmountPicker balance={d.due} value={choice} onChange={setChoice} months={d.months} />
                {tooMuch && <p className="pay-amount-left is-error">{t("The most that can be paid now is {amount}.", { amount: rupees(d.due) })}</p>}
                {d.pending > 0 && (
                  <p className="pay-amount-left">{t("{amount} more is waiting for {owner} to confirm.", { amount: rupees(d.pending), owner: ownerFirst })}</p>
                )}
              </>
            ) : (
              <div className="list mt16">
                <Field label="Amount (optional)" value={typed} onChange={setTyped} inputMode="numeric" prefix="₹" placeholder="Type it in your UPI app" big />
              </div>
            )}
            {link && (
              <div className="mt16">
                <UpiPay link={link} amount={amount} note={note} payee={d.payee} reference={ref} />
              </div>
            )}
          </>
        )}
      </section>

      <AfterPay ownerFirst={ownerFirst} signedIn={signedIn} rent={rent} />
    </>
  );
}
