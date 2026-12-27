import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ApiError, downloadPdf, useApi } from "../../lib/api";
import { dateLabel, monthLabel, monthShort, rupees } from "../../lib/format";
import { csvCell } from "../../lib/share/export";
import type { ReportMonth, ReportResponse } from "../../lib/types";
import { Empty, ErrorState, Field, NavButton, Page, Row, Section, Segmented, Skeleton, Spinner, useToast } from "../../components/kit";
import { I } from "../../components/icons";
import { IconTile } from "../../components/ClayIcon";
import { askReports, type ReportAnswerReply } from "../../lib/assistant";
import { haptic } from "../../lib/ui/perf";
import { CATEGORIES } from "../shared/Expenses";
import "../../styles/owner.css";
import { useT } from "../../lib/i18n";
import { fitText } from "../../lib/ui/fit";
import { compactRupees, niceMax, stepIndex } from "../../lib/chartScale.ts";

type Span = "3" | "6" | "12";
const ASK_IDEAS = ["How much rent came in last month?", "Who pays late?", "What is my tax this year?"];
const fileSlug = (r: ReportResponse) => (r.fy !== null ? r.label.replace(/\W+/g, "-").replace(/-+$/, "") : `${r.from}-to-${r.to}`);
const pct = (n: number) => `${Math.round(n * 100)}%`;

export default function Reports() {
  const tx = useT();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const fyParam = Number(params.get("fy")) || null;
  const [span, setSpanState] = useState<Span>("6");
  const fy = fyParam && fyParam >= 2000 && fyParam <= 2100 ? fyParam : null;
  const [propertyId, setPropertyId] = useState<number | null>(null);
  const win = fy !== null ? `fy=${fy}` : `span=${span}`;
  const q = `${win}${propertyId ? `&propertyId=${propertyId}` : ""}`;
  const { data, error, loading, reload } = useApi<ReportResponse>(`/api/reports?${q}`);
  const pickFy = (y: number | null) => setParams(y === null ? {} : { fy: String(y) }, { replace: true });
  const setSpan = (v: Span) => {
    setSpanState(v);
    pickFy(null);
  };

  return (
    <Page
      title="Reports & insights"
      wide
      back="/more"
      tabs={false}
      right={
        data && (
          <div style={{ display: "flex", gap: 8 }}>
            <NavButton
              icon="receipt"
              label="Download PDF"
              onClick={() => {
                downloadPdf(`/api/reports/print.json?${q}`, `pOS-report-${fileSlug(data)}.pdf`)
                  .then(() => toast("PDF downloaded"))
                  .catch((e) => toast(e instanceof ApiError ? e.message : "Couldn't prepare the PDF.", "alert"));
              }}
            />
            <NavButton
              icon="share"
              label="Export CSV"
              onClick={() => {
                exportCsv(data, propertyId);
                toast("Report downloaded");
              }}
            />
          </div>
        )
      }
    >
      <div className={`pad mb16 ${fy !== null ? "seg-idle" : ""}`}>
        <Segmented
          label="Period"
          value={fy !== null ? ("" as Span) : span}
          onChange={setSpan}
          options={[
            { value: "3", label: "3 months" },
            { value: "6", label: "6 months" },
            { value: "12", label: "12 months" },
          ]}
        />
      </div>
      {data && data.years.length > 0 && (
        <div className="pad mb16">
          <div className="chips" role="group" aria-label={tx("Financial year")}>
            {data.years.map((y) => (
              <button key={y.fy} type="button" className="chip" aria-pressed={fy === y.fy} onClick={() => pickFy(fy === y.fy ? null : y.fy)}>
                {y.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {data && data.properties.length > 1 && (
        <div className="pad mb16">
          <div className="chips" role="group" aria-label={tx("Property")}>
            <button type="button" className="chip" aria-pressed={propertyId === null} onClick={() => setPropertyId(null)}>
              {tx("All properties")}
            </button>
            {data.properties.map((p) => (
              <button key={p.id} type="button" className="chip" aria-pressed={propertyId === p.id} onClick={() => setPropertyId(p.id)}>
                {p.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <Section>
          <Skeleton rows={5} avatar={false} />
        </Section>
      ) : error || !data ? (
        <ErrorState error={error ?? { message: "Couldn't load reports." }} retry={reload} />
      ) : !data.totals.units ? (
        <Empty
          icon="chart"
          art="reports"
          title="Nothing to report yet"
          text="Add properties, units and tenants. Reports fill in as rent comes in and expenses are logged."
        />
      ) : (
        <>
          <AskPos propertyId={propertyId} />
          <ReportBody r={data} />
        </>
      )}
    </Page>
  );
}

function ReportBody({ r }: { r: ReportResponse }) {
  const tx = useT();
  const t = r.totals;
  const range = r.fy !== null ? `${r.label}${r.complete ? "" : ` (${tx("so far")})`}` : `${monthLabel(r.from)} – ${monthLabel(r.to)}`;
  return (
    <div className="wide-cols">
      <div className="wide-col">
        <Section footer={tx("{range}. Income counts confirmed payments by the date received. Expenses count approved entries only.", { range })}>
          <div className={`hero wallet-hero ${t.profit < 0 ? "is-loss" : ""}`}>
            <div className="between">
              <span className="t-sub w6 due-k">{tx("Profit")}</span>
              <span className="pill green">{tx("{value} collected", { value: pct(t.collectionRate) })}</span>
            </div>
            <div className="amount mt8 money" style={fitText(rupees(t.profit))}>
              {rupees(t.profit)}
            </div>
            <div className="wallet-facts">
              <div>
                <div className="k">{tx("Income")}</div>
                <div className="v num" style={fitText(rupees(t.income))}>
                  {rupees(t.income)}
                </div>
              </div>
              <div>
                <div className="k">{tx("Expenses")}</div>
                <div className="v num" style={fitText(rupees(t.expenses))}>
                  {rupees(t.expenses)}
                </div>
              </div>
              <div>
                <div className="k">{tx("Collected")}</div>
                <div className="v num" style={fitText(rupees(t.collected))}>
                  {rupees(t.collected)}
                </div>
                <div className="s">{tx("of {amount}", { amount: rupees(t.billed) })}</div>
              </div>
            </div>
          </div>
        </Section>

        <IncomeChart months={r.months} />

        <Section
          title="Occupancy"
          footer={tx("{value} of unit-months had a tenant across {n} {value2}.", {
            value: pct(t.occupancy),
            n: t.units,
            value2: t.units === 1 ? tx("unit") : tx("units"),
          })}
        >
          <div className="card">
            <div className="between">
              <span className="t-headline">{tx("{value} occupied", { value: pct(t.occupancy) })}</span>
              <span className="t-foot c2">
                {tx("{n} of {n2} let now", {
                  n: r.months[r.months.length - 1]?.occupied ?? 0,
                  n2: t.units,
                })}
              </span>
            </div>
            <div
              className="occ-strip"
              role="img"
              aria-label={r.months.map((m) => tx("{value}: {n} of {n2}", { value: monthLabel(m.month), n: m.occupied, n2: m.units })).join(", ")}
            >
              {r.months.map((m) => (
                <span
                  key={m.month}
                  style={
                    {
                      "--p": m.units ? m.occupied / m.units : 0,
                    } as React.CSSProperties
                  }
                  title={tx("{value}: {n} of {n2}", {
                    value: monthLabel(m.month),
                    n: m.occupied,
                    n2: m.units,
                  })}
                />
              ))}
            </div>
            <div className="occ-strip-l" aria-hidden="true">
              {r.months.map((m, i) => (
                <span key={m.month}>{r.months.length > 6 && i % 2 ? "" : monthShort(m.month)}</span>
              ))}
            </div>
          </div>
        </Section>

        {r.byProperty.length > 1 && (
          <Section title="By property">
            <div className="list">
              {r.byProperty.map((p) => {
                const max = Math.max(...r.byProperty.map((x) => x.income), 1);
                return (
                  <div className="row" key={p.id}>
                    <span className="grow">
                      <span className="between">
                        <span className="title">{p.name}</span>
                        <span className={`num w6 ${p.profit < 0 ? "c-orange" : ""}`}>{rupees(p.profit)}</span>
                      </span>
                      <span className="sub" style={{ display: "block" }}>
                        {tx("{amount} in · {amount2} out · {n}/{n2} let", {
                          amount: rupees(p.income),
                          amount2: rupees(p.expenses),
                          n: p.occupied,
                          n2: p.units,
                        })}
                      </span>
                      <span className="hbar accent">
                        <span style={{ "--p": p.income / max } as React.CSSProperties} />
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          </Section>
        )}
      </div>
      <div className="wide-col">
        <Section title="Where the money went">
          {r.categories.length ? (
            <div className="list icons">
              {r.categories.map((c) => {
                const cat = CATEGORIES.find((x) => x.name === c.category) ?? CATEGORIES[CATEGORIES.length - 1];
                const share = t.expenses ? c.amount / t.expenses : 0;
                return (
                  <div className="row" key={c.category}>
                    <IconTile icon={cat.icon} bg={cat.bg} />
                    <span className="grow">
                      <span className="between">
                        <span className="title">{c.category}</span>
                        <span className="num w6">{rupees(c.amount)}</span>
                      </span>
                      <span className="hbar">
                        <span style={{ "--p": share } as React.CSSProperties} />
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="card tight t-sub c2 center-text">{tx("No approved expenses in this period.")}</div>
          )}
        </Section>

        <Section title="Paying late" footer="Months where rent was fully paid after the due date, or is still unpaid.">
          {r.latePayers.length ? (
            <div className="list">
              {r.latePayers.map((p) => (
                <Row
                  key={p.tenantId}
                  className="wrap-text"
                  avatar={p.tenantName}
                  tenantId={p.tenantId}
                  title={p.tenantName}
                  sub={tx("Late {n} of {n2} {value} · about {n3} {value2} late", {
                    n: p.lateMonths,
                    n2: p.months,
                    value: p.months === 1 ? tx("month") : tx("months"),
                    n3: p.avgDaysLate,
                    value2: p.avgDaysLate === 1 ? tx("day") : tx("days"),
                  })}
                  end={p.unpaid ? <span className="pill red">{tx("{n} unpaid", { n: p.unpaid })}</span> : <span className="pill orange">{tx("Late")}</span>}
                  chevron
                  to={`/tenants/${p.tenantId}`}
                />
              ))}
            </div>
          ) : (
            <div className="card tight t-sub c2 center-text">{tx("Everyone paid on time. Nice.")}</div>
          )}
        </Section>

        {r.vacancy.length > 0 && (
          <Section title="Vacant months" footer="Months in this period when the unit had no tenancy.">
            <div className="list">
              {r.vacancy.map((v) => (
                <Row
                  key={v.unitId}
                  icon="building"
                  iconBg="var(--label-2)"
                  title={v.unitLabel}
                  sub={v.propertyName}
                  value={
                    <span className="num">
                      {v.vacantMonths} {v.vacantMonths === 1 ? tx("month") : tx("months")}
                    </span>
                  }
                />
              ))}
            </div>
          </Section>
        )}

        <TaxSections r={r} />
      </div>
    </div>
  );
}

function TaxSections({ r }: { r: ReportResponse }) {
  const tx = useT();
  const x = r.tax;
  const d = r.tds;
  return (
    <>
      {r.byTenant.length > 0 && (
        <Section
          title="Rent by tenant"
          footer="Rent received from each tenant in this period. Tenants can use it for their HRA claim; send a receipt from their page."
        >
          <div className="list">
            {r.byTenant.map((b) => (
              <Row
                key={b.tenantId}
                className="wrap-text"
                avatar={b.tenantName}
                tenantId={b.tenantId}
                title={b.tenantName}
                sub={
                  b.units
                    ? tx("{value} · {amount} billed", {
                        value: b.units,
                        amount: rupees(b.billed),
                      })
                    : undefined
                }
                value={<span className="num w6">{rupees(b.received)}</span>}
                chevron
                to={`/tenants/${b.tenantId}`}
              />
            ))}
          </div>
        </Section>
      )}

      <Section title="Income from house property" footer={tx("{value}. An estimate for your CA. Home-loan interest isn't included.", { value: r.label })}>
        <div className="list tax-sheet">
          <Row title="Rent received" value={<span className="num">{rupees(x.rentReceived)}</span>} />
          <Row className="wrap-text" title="Less municipal tax paid" value={<span className="num">− {rupees(x.municipalTax)}</span>} />
          <Row title="Net annual value" value={<span className="num w6">{rupees(x.netAnnualValue)}</span>} />
          <Row className="wrap-text" title="Less standard deduction (30%)" value={<span className="num">− {rupees(x.standardDeduction)}</span>} />
          <Row title="Taxable income" value={<span className="num w7">{rupees(x.taxable)}</span>} />
        </div>
      </Section>

      <Section
        title={tx("TDS on rent · {value}", { value: d.label })}
        footer={
          d.landlordHasPan
            ? "Section 194-IB: tenants paying more than ₹50,000 a month deduct 2% once a year and file Form 26QC."
            : "Section 194-IB: without your PAN on file the rate is 20%. Add your PAN in Settings."
        }
      >
        {d.tenants.length ? (
          <div className="list">
            {d.tenants.map((tn) => (
              <Row
                key={tn.tenancyId}
                avatar={tn.tenantName}
                tenantId={tn.tenantId}
                title={tn.tenantName}
                sub={tx("{value} · deduct in {value2} · Form 26QC by {date}", {
                  value: tn.unitLabel,
                  value2: monthLabel(tn.deductIn),
                  date: dateLabel(tn.form26qcBy, true),
                })}
                value={<span className="num w6">{rupees(tn.tds)}</span>}
              />
            ))}
            <Row title={tx("Total TDS at {value}", { value: pct(d.rate) })} value={<span className="num w7">{rupees(d.total)}</span>} />
          </div>
        ) : (
          <div className="card tight t-sub c2 center-text">{tx("No tenant pays more than ₹50,000 a month, so no TDS.")}</div>
        )}
      </Section>
    </>
  );
}

function AskPos({ propertyId }: { propertyId: number | null }) {
  const tx = useT();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<ReportAnswerReply | null>(null);
  const [err, setErr] = useState("");

  async function ask(text = question) {
    const qn = text.trim();
    if (busy || qn.length < 3) return;
    setQuestion(qn);
    setBusy(true);
    setErr("");
    try {
      setReply(await askReports(qn, { propertyId: propertyId ?? undefined }));
      haptic("success");
    } catch (e) {
      haptic("warn");
      setErr(e instanceof ApiError ? e.message : "Couldn't answer that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section title="Ask pOS">
      <form
        className="assist-card"
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <div className="list">
          <Field label="Question" value={question} onChange={setQuestion} placeholder="Who pays late?" maxLength={300} stack />
        </div>
        {!reply && (
          <div className="chips assist-ideas mt8" role="group" aria-label={tx("Ideas")}>
            {ASK_IDEAS.map((idea) => (
              <button key={idea} type="button" className="chip" disabled={busy} onClick={() => void ask(idea)}>
                {tx(idea)}
              </button>
            ))}
          </div>
        )}
        <div className="assist-answer" aria-live="polite">
          {reply && (
            <>
              <div className="between">
                <span className="t-sub w6">{reply.period}</span>
                {reply.source === "ai" ? (
                  <span className="assist-tag ai">
                    <I.sparkle /> {tx("AI draft")}
                  </span>
                ) : (
                  <span className="assist-tag">{tx("From your numbers")}</span>
                )}
              </div>
              <p className="t-body" style={{ margin: "6px 0 0", whiteSpace: "pre-wrap" }}>
                {reply.answer}
              </p>
              {reply.link.includes("fy=") && (
                <Link className="t-foot mt8 assist-link" to={reply.link} replace>
                  {tx("Show the financial year")}
                </Link>
              )}
            </>
          )}
          {err && (
            <p className="t-foot c-red" role="alert" style={{ margin: "8px 0 0" }}>
              {tx(err)}
            </p>
          )}
        </div>
        <button type="submit" className="btn tinted sm auto mt12" disabled={busy || question.trim().length < 3}>
          {busy ? <Spinner size={14} /> : <I.sparkle aria-hidden="true" />} {tx("Ask")}
        </button>
      </form>
    </Section>
  );
}

function IncomeChart({ months }: { months: ReportMonth[] }) {
  const tx = useT();
  const [sel, setSel] = useState<string | null>(null);
  const max = useMemo(() => niceMax(Math.max(...months.map((m) => Math.max(m.income, m.expenses)), 0)), [months]);
  const picked = months.find((m) => m.month === sel) ?? months[months.length - 1];
  const dense = months.length > 6;
  const scrubbing = useRef(false);
  const barsRef = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const i = months.findIndex((m) => m.month === picked?.month);
    const next = stepIndex(e.key, i < 0 ? months.length - 1 : i, months.length);
    if (next === null) return;
    e.preventDefault();
    setSel(months[next].month);
    barsRef.current?.querySelectorAll<HTMLButtonElement>("button.b")[next]?.focus();
  };
  const pickAt = (el: HTMLElement, x: number) => {
    const r = el.getBoundingClientRect();
    if (!r.width || !months.length) return;
    const i = Math.min(months.length - 1, Math.max(0, Math.floor(((x - r.left) / r.width) * months.length)));
    if (months[i]) setSel(months[i].month);
  };
  return (
    <Section title="Income and expenses">
      <div className="card">
        <div className="legend" style={{ marginTop: 0 }}>
          <span>
            <i style={{ background: "var(--series-1)" }} /> {tx("Income")}
          </span>
          <span>
            <i style={{ background: "var(--series-2)" }} /> {tx("Expenses")}
          </span>
        </div>
        <div className="chart mt12">
          <div className="grid-y" aria-hidden="true">
            {[1, 0.5, 0].map((f) => (
              <span key={f}>
                <em>{compactRupees(max * f)}</em>
              </span>
            ))}
          </div>
          <div
            ref={barsRef}
            className={`bars${dense ? " dense" : ""}`}
            role="group"
            aria-label={tx("Income and expenses by month. Use the arrow keys to move between months.")}
            onKeyDown={onKey}
            onPointerDown={(e) => {
              scrubbing.current = true;
              pickAt(e.currentTarget, e.clientX);
            }}
            onPointerMove={(e) => {
              if (scrubbing.current) pickAt(e.currentTarget, e.clientX);
            }}
            onPointerUp={() => (scrubbing.current = false)}
            onPointerCancel={() => (scrubbing.current = false)}
            onPointerLeave={() => (scrubbing.current = false)}
          >
            {months.map((m, i) => (
              <button
                type="button"
                className="b"
                key={m.month}
                aria-pressed={picked?.month === m.month}
                tabIndex={picked?.month === m.month ? 0 : -1}
                aria-label={tx("{value}: income {amount}, expenses {amount2}", {
                  value: monthLabel(m.month),
                  amount: rupees(m.income),
                  amount2: rupees(m.expenses),
                })}
                onClick={() => setSel(m.month)}
              >
                <span className="pair">
                  <i
                    style={{
                      height: `${(m.income / max) * 100}%`,
                      minHeight: m.income ? 3 : 0,
                      background: "var(--series-1)",
                    }}
                  />
                  <i
                    style={{
                      height: `${(m.expenses / max) * 100}%`,
                      minHeight: m.expenses ? 3 : 0,
                      background: "var(--series-2)",
                    }}
                  />
                </span>
                <span className="lbl">{dense && i % 2 ? "" : monthShort(m.month)}</span>
              </button>
            ))}
          </div>
        </div>
        {picked && (
          <div className="chart-tip" aria-live="polite">
            <span className="w6">{monthLabel(picked.month, true)}</span>
            <span>
              {tx("In")} <b>{rupees(picked.income)}</b> {tx("· Out")} <b>{rupees(picked.expenses)}</b> {tx("· Profit")}{" "}
              <b className={picked.profit < 0 ? "c-orange" : "c-green"}>{rupees(picked.profit)}</b>
            </span>
          </div>
        )}
      </div>
    </Section>
  );
}

function exportCsv(r: ReportResponse, propertyId: number | null) {
  const lines: (string | number)[][] = [
    ["pOS report", r.fy !== null ? r.label : `${monthLabel(r.from)} to ${monthLabel(r.to)}`],
    ["Property", propertyId ? (r.properties.find((p) => p.id === propertyId)?.name ?? "") : "All properties"],
    [],
    ["Month", "Income (INR)", "Expenses (INR)", "Profit (INR)", "Rent billed (INR)", "Collected on bills (INR)", "Occupied units", "Total units"],
    ...r.months.map((m) => [monthLabel(m.month, true), m.income, m.expenses, m.profit, m.billed, m.collectedOnBill, m.occupied, m.units]),
    ["Total", r.totals.income, r.totals.expenses, r.totals.profit, r.totals.billed, r.totals.collected, "", r.totals.units],
    [],
    ["Expense category", "Amount (INR)"],
    ...r.categories.map((c) => [c.category, c.amount]),
    [],
    ["Property", "Income (INR)", "Expenses (INR)", "Profit (INR)", "Units", "Let now"],
    ...r.byProperty.map((p) => [p.name, p.income, p.expenses, p.profit, p.units, p.occupied]),
    [],
    ["Tenant", "Units", "Rent received (INR)", "Rent billed (INR)"],
    ...r.byTenant.map((b) => [b.tenantName, b.units, b.received, b.billed]),
    [],
    ["Income from house property", "Amount (INR)"],
    ["Rent received", r.tax.rentReceived],
    ["Municipal tax paid", r.tax.municipalTax],
    ["Net annual value", r.tax.netAnnualValue],
    ["Standard deduction (30%)", r.tax.standardDeduction],
    ["Taxable income", r.tax.taxable],
    [],
    [`TDS under 194-IB, ${r.tds.label}`, `Rate ${pct(r.tds.rate)}`],
    ["Tenant", "Unit", "Monthly rent (INR)", "Rent for year (INR)", "TDS (INR)", "Deduct in", "Form 26QC by"],
    ...r.tds.tenants.map((x) => [x.tenantName, x.unitLabel, x.monthlyRent, x.rentForYear, x.tds, monthLabel(x.deductIn, true), x.form26qcBy]),
    ["Total TDS", "", "", "", r.tds.total, "", ""],
  ];
  const csv = lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `pOS-report-${fileSlug(r)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
