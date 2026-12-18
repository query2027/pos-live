import type { ReactNode } from "react";
import { features, type FeatureKey } from "../../lib/features";
import { Page, Section } from "../../components/kit";
import { I, Icon, type IconName } from "../../components/icons";
import { useT } from "../../lib/i18n";
import "../../styles/owner.css";

function LockedPreview({
  flag,
  title,
  icon,
  tone,
  summary,
  points,
  action,
  children,
}: {
  flag: FeatureKey;
  title: string;
  icon: IconName;
  tone: string;
  summary: string;
  points: string[];
  action: string;
  children: ReactNode;
}) {
  const t = useT();
  const on = features[flag];
  return (
    <Page title={title} back="/more" tabs={false}>
      <Section>
        <div className="hero lock-hero" style={{ "--tone": tone } as React.CSSProperties}>
          <div className="between" style={{ alignItems: "flex-start" }}>
            <span className="lk-ic">
              <Icon name={icon} />
            </span>
            {!on && (
              <span className="lock-badge">
                <I.lock /> {t("Coming soon")}
              </span>
            )}
          </div>
          <p className="t-body mt12" style={{ margin: "12px 0 0" }}>
            {summary}
          </p>
        </div>
      </Section>

      <Section title="Preview" footer="Sample data. Your real data appears here once this feature is switched on.">
        <div className="locked" aria-label={t("{title} preview with sample data", { title })}>
          <div className="preview" aria-hidden="true">
            {children}
          </div>
        </div>
      </Section>

      <Section title="What it will do">
        <div className="card tight">
          <ul className="bullets">
            {points.map((p) => (
              <li key={p}>
                <I.checkCircle /> {p}
              </li>
            ))}
          </ul>
        </div>
      </Section>

      <Section>
        <button className="btn" disabled aria-disabled="true">
          <I.lock /> {action}
        </button>
        <div className="t-foot c2 center-text mt8">{t("Part of a later update. Nothing to install, it switches on here.")}</div>
      </Section>
    </Page>
  );
}

export function LockedReceipts() {
  const t = useT();
  return (
    <LockedPreview
      flag="receipts"
      title="Receipts & agreements"
      icon="receipt"
      tone="var(--teal)"
      action="Generate receipt"
      summary="Every confirmed payment becomes a clean PDF rent receipt, and rental agreements are filled in from the tenancy details, ready to share on WhatsApp."
      points={[
        "A numbered PDF receipt for every confirmed payment, cash, bank or UPI",
        "Rent receipts tenants can download for HRA claims",
        "Rental agreements filled in from unit, rent, deposit and dates",
        "Share by WhatsApp or download, all stored privately",
      ]}
    >
      <div className="receipt">
        <div className="between">
          <div>
            <div className="t-headline">{t("Rent receipt")}</div>
            <div className="t-foot c2">{t("No. R-202701-0004")}</div>
          </div>
          <span className="pill green">{t("Paid")}</span>
        </div>
        <hr />
        <div className="rc-line">
          <span>{t("Received from")}</span>
          <span>{t("Ananya Raghavan")}</span>
        </div>
        <div className="rc-line">
          <span>{t("Property")}</span>
          <span>{t("Lakshmi Nilaya, Ground floor")}</span>
        </div>
        <div className="rc-line">
          <span>{t("Period")}</span>
          <span>{t("January 2027")}</span>
        </div>
        <div className="rc-line">
          <span>{t("Paid by")}</span>
          <span>{t("UPI · UTR 533120984467")}</span>
        </div>
        <hr />
        <div className="rc-line">
          <span className="w6" style={{ color: "var(--label)" }}>
            {t("Amount")}
          </span>
          <span className="amount-sm">₹26,500</span>
        </div>
        <div className="t-foot c2 mt8">{t("Rupees twenty-six thousand five hundred only. Received with thanks.")}</div>
      </div>
      <div className="list mt12">
        <div className="row">
          <span className="icon-sq" style={{ background: "var(--indigo)" }}>
            <I.receipt />
          </span>
          <span className="grow">
            <span className="title" style={{ display: "block" }}>
              {t("Rental agreement · 11 months")}
            </span>
            <span className="sub" style={{ display: "block" }}>
              {t("Farhan Qureshi · First floor")}
            </span>
          </span>
          <span className="pill gray">{t("Draft")}</span>
        </div>
      </div>
    </LockedPreview>
  );
}

export function LockedMeters() {
  const t = useT();
  return (
    <LockedPreview
      flag="meterReadings"
      title="Meter readings"
      icon="gauge"
      tone="var(--orange)"
      action="Scan a meter"
      summary="Take a photo of the electricity or water meter. pOS reads the number from the photo, works out the units used since last month and adds the bill to the tenant's rent."
      points={[
        "Reads the meter number from a photo, and you can correct it",
        "Keeps every reading with its photo as proof",
        "Works out units used and the bill at your rate per unit",
        "Adds the bill to the month's rent charge automatically",
      ]}
    >
      <div className="meter-face">
        <div className="t-foot" style={{ opacity: 0.7 }}>
          {t("Ground floor · Electricity")}
        </div>
        <div className="digits mt8">
          0421<b>7</b>.6
        </div>
        <div className="scan" />
        <div className="t-foot mt8" style={{ opacity: 0.7 }}>
          {t("Read from photo · 98% sure")}
        </div>
      </div>
      <div className="list mt12">
        <div className="row">
          <span className="grow title">{t("Last month")}</span>
          <span className="value num">{t("4,031.2 kWh")}</span>
        </div>
        <div className="row">
          <span className="grow title">{t("This month")}</span>
          <span className="value num">{t("4,217.6 kWh")}</span>
        </div>
        <div className="row">
          <span className="grow title">{t("Units used")}</span>
          <span className="value num">186.4</span>
        </div>
        <div className="row">
          <span className="grow title">{t("Rate")}</span>
          <span className="value num">{t("₹8 per unit")}</span>
        </div>
        <div className="row">
          <span className="grow title w6">{t("Electricity bill")}</span>
          <span className="value num w6" style={{ color: "var(--label)" }}>
            ₹1,491
          </span>
        </div>
      </div>
    </LockedPreview>
  );
}

const AUTOMATION_STEPS: { icon: IconName; bg: string; title: string; sub: string }[] = [
  {
    icon: "gauge",
    bg: "var(--orange)",
    title: "Meter reading saved",
    sub: "Staff scans the meter on the 1st",
  },
  {
    icon: "rupee",
    bg: "var(--green)",
    title: "Bill added to rent",
    sub: "186 units × ₹8 = ₹1,491",
  },
  {
    icon: "chat",
    bg: "var(--brand-whatsapp)",
    title: "Tenant reminded",
    sub: "WhatsApp message 2 days before the due date",
  },
  {
    icon: "receipt",
    bg: "var(--teal)",
    title: "Receipt sent",
    sub: "PDF goes out as soon as you confirm payment",
  },
];

export function LockedAutomations() {
  const t = useT();
  return (
    <LockedPreview
      flag="automations"
      title="Automations"
      icon="bolt"
      tone="var(--purple)"
      action="Create automation"
      summary="Connect the steps you repeat every month. A meter reading becomes a bill, the bill joins the rent, a reminder goes out, and a receipt follows the payment."
      points={[
        "Ready-made monthly flows you switch on with one tap",
        "Reminders before and after the due date, on your schedule",
        "Receipts sent automatically when you confirm a payment",
        "A log of everything that ran, so nothing happens silently",
      ]}
    >
      <div className="card">
        <div className="between mb8">
          <span className="t-headline">{t("Monthly rent cycle")}</span>
          <span className="switch" aria-hidden="true">
            <input type="checkbox" checked readOnly tabIndex={-1} />
            <span />
          </span>
        </div>
        <div className="flow mt8">
          {AUTOMATION_STEPS.map((s, i) => (
            <div key={s.title}>
              {i > 0 && <div className="flow-link" />}
              <div className="flow-step">
                <span className="icon-sq" style={{ background: s.bg }}>
                  <Icon name={s.icon} />
                </span>
                <span>
                  <span className="t-callout w6" style={{ display: "block" }}>
                    {s.title}
                  </span>
                  <span className="t-foot c2" style={{ display: "block" }}>
                    {s.sub}
                  </span>
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </LockedPreview>
  );
}

const REPORT_DATA = [
  { m: "Jun", inc: 112, exp: 18 },
  { m: "Jul", inc: 112, exp: 9 },
  { m: "Aug", inc: 126, exp: 24 },
  { m: "Sep", inc: 126, exp: 12 },
  { m: "Oct", inc: 140, exp: 31 },
  { m: "Nov", inc: 115, exp: 6 },
];
const REPORT_MAX = 140;

export function LockedReports() {
  const t = useT();
  const income = REPORT_DATA.reduce((s, d) => s + d.inc, 0);
  const spend = REPORT_DATA.reduce((s, d) => s + d.exp, 0);
  return (
    <LockedPreview
      flag="reports"
      title="Reports & insights"
      icon="chart"
      tone="var(--pink)"
      action="Export report"
      summary="See how your properties are doing: income, expenses and profit by month and by property, occupancy over time, and which tenants often pay late."
      points={[
        "Monthly and yearly income, expenses and profit",
        "Occupancy and vacancy days for each unit",
        "Late-payment trends, so you can follow up early",
        "Export for your CA at tax time",
      ]}
    >
      <div className="stats">
        <div className="stat">
          <div className="k">{t("Profit · 6 months")}</div>
          <div className="v">₹{((income - spend) / 100).toFixed(2)} L</div>
        </div>
        <div className="stat">
          <div className="k">{t("Occupancy")}</div>
          <div className="v">86%</div>
        </div>
      </div>
      <div className="card mt12">
        <div className="t-headline">{t("Income and expenses")}</div>
        <div className="legend" style={{ marginTop: 6 }}>
          <span>
            <i style={{ background: "var(--series-1)" }} /> {t("Income")}
          </span>
          <span>
            <i style={{ background: "var(--series-2)" }} /> {t("Expenses")}
          </span>
          <span>{t("₹ thousands")}</span>
        </div>
        <div className="bars mt12" role="img" aria-label={t("Sample: income ₹{income}k and expenses ₹{spend}k over 6 months", { income, spend })}>
          {REPORT_DATA.map((d) => (
            <div className="b" key={d.m}>
              <div className="pair">
                <i
                  style={{
                    height: `${(d.inc / REPORT_MAX) * 100}%`,
                    background: "var(--series-1)",
                  }}
                  title={t("{m} income ₹{n}k", { m: d.m, n: d.inc })}
                />
                <i
                  style={{
                    height: `${Math.max(3, (d.exp / REPORT_MAX) * 100)}%`,
                    background: "var(--series-2)",
                  }}
                  title={t("{m} expenses ₹{n}k", { m: d.m, n: d.exp })}
                />
              </div>
              <span className="lbl">{d.m}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="list mt12">
        <div className="row">
          <span className="grow">
            <span className="title" style={{ display: "block" }}>
              {t("Often late")}
            </span>
            <span className="sub" style={{ display: "block" }}>
              {t("Paid after the due date 3 of the last 6 months")}
            </span>
          </span>
          <span className="value">{t("Rohit D.")}</span>
        </div>
      </div>
    </LockedPreview>
  );
}
