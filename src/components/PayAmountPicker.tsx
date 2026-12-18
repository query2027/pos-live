import { useState } from "react";
import { amountOrZero, monthLabel, rupees } from "../lib/format";
import { haptic } from "../lib/ui/perf";
import { useT } from "../lib/i18n";
import { Field } from "./kit";
import { I } from "./icons";
import "../styles/upi.css";

export type PayChoice = { kind: "full" | "half" | "other"; amount: number } | { kind: "through"; amount: number; through: string };

export interface MonthDue {
  month: string;
  balance: number;
}

export const choiceAmount = (c: PayChoice, balance: number) => Math.min(balance, Math.max(0, c.kind === "full" ? balance : c.amount));

export const throughTotal = (months: MonthDue[], through: string) => months.filter((m) => m.month <= through).reduce((s, m) => s + m.balance, 0);

export function PayAmountPicker({
  balance,
  value,
  onChange,
  months,
  onSeveral,
}: {
  balance: number;
  value: PayChoice;
  onChange: (v: PayChoice) => void;
  months?: MonthDue[];
  onSeveral?: () => void;
}) {
  const t = useT();
  const [text, setText] = useState(value.kind === "other" && value.amount ? String(value.amount) : "");
  const half = Math.ceil(balance / 2);
  const open = (months ?? []).filter((m) => m.balance > 0).sort((a, b) => a.month.localeCompare(b.month));
  const several = open.length > 1;
  const through = value.kind === "through" ? value.through : (open[0]?.month ?? "");

  const options: { kind: PayChoice["kind"]; label: string; amount: number | null }[] = [
    { kind: "full", label: several ? t("All due") : t("Full"), amount: balance },
    ...(balance >= 2 ? [{ kind: "half" as const, label: t("Half"), amount: half }] : []),
    ...(several ? [{ kind: "through" as const, label: t("Up to a month"), amount: null }] : []),
    { kind: "other", label: t("Other amount"), amount: null },
  ];

  function pick(kind: PayChoice["kind"]) {
    haptic();
    if (kind === "full") onChange({ kind, amount: balance });
    else if (kind === "half") onChange({ kind, amount: half });
    else if (kind === "through") onChange({ kind, through, amount: throughTotal(open, through) });
    else onChange({ kind, amount: amountOrZero(text) });
  }

  const left = balance - choiceAmount(value, balance);

  return (
    <div className="pay-amounts">
      <div className="pay-amount-opts" role="radiogroup" aria-label={t("Amount to pay")}>
        {options.map((o) => (
          <button
            key={o.kind}
            type="button"
            role="radio"
            aria-checked={value.kind === o.kind}
            className={`pay-amount-opt${value.kind === o.kind ? " on" : ""}`}
            onClick={() => pick(o.kind)}
          >
            <span className="pa-k">{o.label}</span>
            <span className="pa-v num">{o.amount !== null ? rupees(o.amount) : o.kind === "through" ? t("Pick") : t("Type")}</span>
          </button>
        ))}
      </div>

      {value.kind === "other" && (
        <div className="list mt12">
          <Field
            label="Amount"
            value={text}
            onChange={(v) => {
              setText(v);
              onChange({ kind: "other", amount: amountOrZero(v) });
            }}
            inputMode="numeric"
            prefix="₹"
            placeholder={String(balance)}
            big
            autoFocus
          />
        </div>
      )}

      {value.kind === "through" && (
        <div className="list month-pick mt12" role="radiogroup" aria-label={t("Pay up to month")}>
          {open.map((m) => {
            const on = m.month <= through;
            return (
              <button
                key={m.month}
                type="button"
                role="radio"
                aria-checked={m.month === through}
                className={`row month-row ${on ? "on" : ""} ${m.month === through ? "end-pick" : ""}`}
                onClick={() => {
                  haptic();
                  onChange({ kind: "through", through: m.month, amount: throughTotal(open, m.month) });
                }}
              >
                <span className="mp-tick" aria-hidden="true">
                  {on && <I.check />}
                </span>
                <span className="grow title">{monthLabel(m.month, true)}</span>
                <span className="end num w6">{rupees(m.balance)}</span>
              </button>
            );
          })}
        </div>
      )}

      {left > 0 && (value.kind !== "other" || (value.amount > 0 && value.amount <= balance)) && (
        <p className="pay-amount-left">{t("{amount} stays due after this payment.", { amount: rupees(left) })}</p>
      )}

      {onSeveral && (
        <button type="button" className="share-pay-link" onClick={onSeveral}>
          <span className="ico">
            <I.calendar />
          </span>
          <span className="grow">
            <b>{t("Pay through a later month")}</b>
            <small>{t("Clear several months, or pay ahead, in one payment")}</small>
          </span>
          <I.chevR style={{ width: 16, height: 16, color: "var(--label-3)" }} />
        </button>
      )}
    </div>
  );
}
