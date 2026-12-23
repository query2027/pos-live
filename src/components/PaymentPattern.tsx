import { useMemo, type CSSProperties } from "react";
import { Section } from "./kit";
import { I } from "./icons";
import { dateLabel, firstName, monthShort, todayISO } from "../lib/format";
import { upcomingReminderText, whatsappLink } from "../lib/links";
import { forecastPayment, type PatternMark, type PatternMonth } from "../lib/insights";
import { haptic } from "../lib/ui/perf";
import { useT } from "../lib/i18n";
import type { LedgerRow } from "../lib/types";

const MARK_TEXT: Record<PatternMark, string> = {
  early: "Paid early",
  onTime: "Paid on time",
  late: "Paid a little late",
  veryLate: "Paid late",
  unpaid: "Still unpaid",
};

export function PaymentPattern({ ledger, tenancyId, ownerName }: { ledger: LedgerRow[]; tenancyId: number; ownerName: string }) {
  const t = useT();
  const today = todayISO();
  const f = useMemo(() => forecastPayment(ledger, tenancyId, today), [ledger, tenancyId, today]);
  if (f.history.length < 2) return null;

  const openRow = f.open ? ledger.find((r) => r.id === f.open!.id) : undefined;
  const name = firstName(openRow?.tenantName ?? ledger[0]?.tenantName ?? "");
  const usual =
    f.usualOffset === null
      ? ""
      : f.usualOffset === 0
        ? t("usually on the due date")
        : f.usualOffset === -1
          ? t("usually a day early")
          : f.usualOffset === 1
            ? t("usually a day after the due date")
            : f.usualOffset < 0
              ? t("usually {n} days early", { n: -f.usualOffset })
              : t("usually {n} days after the due date", { n: f.usualOffset });
  const headline =
    f.state === "awaiting"
      ? t("Payment waiting for your confirmation")
      : f.state === "overdue"
        ? t("Past {name}'s usual pay day", { name })
        : f.state === "expected" && f.expectedOn
          ? f.expectedOn === today
            ? t("Likely to pay today")
            : t("Likely to pay around {date}", { date: dateLabel(f.expectedOn) })
          : t("Nothing due right now");
  const tone = f.score >= 85 ? "good" : f.score >= 60 ? "fair" : "poor";
  const maxAbs = Math.max(5, ...f.history.map((m) => Math.abs(m.offset)));

  return (
    <Section
      title={
        <span className="inbox-head">
          <I.sparkle style={{ width: 18, height: 18, color: "var(--purple)" }} /> {t("Payment pattern")}
        </span>
      }
    >
      <div className="pattern-card">
        <div className="pattern-top">
          <span
            className={`pattern-ring ${tone}`}
            style={{ "--score": f.score } as CSSProperties}
            role="img"
            aria-label={t("Reliability {n} out of 100", { n: f.score })}
          >
            <svg viewBox="0 0 44 44" aria-hidden="true">
              <circle className="track" cx="22" cy="22" r="19" pathLength="100" />
              <circle className="fill" cx="22" cy="22" r="19" pathLength="100" />
            </svg>
            <b className="num">{f.score}</b>
          </span>
          <span className="pattern-head">
            <span className="pattern-title">{headline}</span>
            <span className="pattern-sub">
              {t("On time {a} of the last {b} months", { a: f.onTime, b: f.history.length })}
              {usual && ` · ${usual}`}
            </span>
            {(f.trend === "better" || f.trend === "worse" || f.confidence === "low") && (
              <span className="pattern-chips">
                {f.trend === "better" && <span className="pill green">{t("Improving")}</span>}
                {f.trend === "worse" && <span className="pill orange">{t("Slipping")}</span>}
                {f.confidence === "low" && <span className="pill gray">{t("Early estimate")}</span>}
              </span>
            )}
          </span>
        </div>

        <div className="pattern-chart" aria-hidden="true">
          <span className="pattern-axis early">{t("Early")}</span>
          <span className="pattern-axis late">{t("Late")}</span>
          {f.history.map((m) => (
            <Bar key={m.month} m={m} max={maxAbs} label={barLabel(m, t)} />
          ))}
        </div>
        <ul className="vh" aria-label={t("Last {n} months", { n: f.history.length })}>
          {f.history.map((m) => (
            <li key={m.month}>{barLabel(m, t)}</li>
          ))}
        </ul>

        {f.nudgeOn && openRow && (
          <div className="pattern-nudge">
            <span className="insight-ic" style={{ background: "var(--orange)" }}>
              <I.bell />
            </span>
            <span className="grow">
              <span className="pattern-nudge-title">
                {f.nudgeOn === today ? t("Send a heads-up today") : t("Send a heads-up on {date}", { date: dateLabel(f.nudgeOn) })}
              </span>
              <span className="pattern-sub">{t("{name} tends to pay after the due date. A friendly message 2 days before helps.", { name })}</span>
            </span>
            {openRow.tenantPhone && (
              <a
                className="mini-btn wa-btn"
                href={whatsappLink(openRow.tenantPhone, upcomingReminderText(openRow, ownerName))}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => haptic()}
              >
                <I.whatsapp /> {t("Send now")}
              </a>
            )}
          </div>
        )}
      </div>
      <div className="insight-foot">{t("Worked out on this phone from {name}'s payment history.", { name })}</div>
    </Section>
  );
}

function barLabel(m: PatternMonth, t: (s: string, v?: Record<string, string | number>) => string) {
  const days =
    m.mark === "unpaid"
      ? t("{n} days past due", { n: m.offset })
      : m.offset === 0
        ? t("on the due date")
        : m.offset === -1
          ? t("a day early")
          : m.offset === 1
            ? t("a day late")
            : m.offset < 0
              ? t("{n} days early", { n: -m.offset })
              : t("{n} days late", { n: m.offset });
  return `${monthShort(m.month)}: ${t(MARK_TEXT[m.mark])}, ${days}`;
}

function Bar({ m, max, label }: { m: PatternMonth; max: number; label: string }) {
  const size = Math.max(0.08, Math.min(1, Math.abs(m.offset) / max));
  return (
    <span className="pattern-col" title={label}>
      <span className={`pattern-bar ${m.mark}${m.offset < 0 ? " up" : ""}`} style={{ "--h": size } as CSSProperties} />
      <span className="pattern-month">{monthShort(m.month)}</span>
    </span>
  );
}
