import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { invalidate, useApi } from "../../lib/api";
import { dateLabel, daysFromToday, dueDayShort, firstName, greeting, longToday, monthLabel, nextDueDate, relTime, rupees } from "../../lib/format";
import { telLink, whatsappLink } from "../../lib/links";
import type { LedgerRow, RequestListItem, TenantHome as TenantHomeData } from "../../lib/types";
import { AccountButton, Empty, ErrorState, Page, PRIORITY_COLOR, Row, Section, SkeletonPage, StatusPill, AiScanCard, Bell } from "../../components/kit";
import { I, Icon, type IconName } from "../../components/icons";
import { haptic } from "../../lib/ui/perf";
import { InstallCard } from "../../components/InstallCard";
import { UpdateReadyCard, WhatsNewCard } from "../../components/UpdateCards";
import { OutboxButton } from "../../components/OutboxButton";
import { PaySheet, readUpiReturn } from "./PaySheet";
import { MultiPaySheet } from "../shared/MultiPaySheet";
import { HeroArt, TiltHero } from "../../components/HeroArt";
import "../../styles/tenant.css";
import { tr, useT } from "../../lib/i18n";

export default function TenantHome() {
  const t = useT();
  const { data, error, loading, reload } = useApi<TenantHomeData>("/api/tenant/home");
  const requests = useApi<RequestListItem[]>("/api/requests");
  const [paying, setPaying] = useState<LedgerRow | null>(null);
  const [returned, setReturned] = useState(false);
  const [multi, setMulti] = useState(false);
  const nav = useNavigate();

  useEffect(() => {
    if (!data) return;
    const id = readUpiReturn();
    const c = id ? data.outstanding.find((x) => x.id === id && x.pending === 0) : undefined;
    if (c) {
      setReturned(true);
      setPaying(c);
    }
  }, [!!data]);

  const lastPaid = useMemo(() => {
    let best: { amount: number; paidOn: string } | null = null;
    for (const r of data?.ledger ?? [])
      for (const p of r.payments) if (p.status === "confirmed" && (!best || p.paidOn > best.paidOn)) best = { amount: p.amount, paidOn: p.paidOn };
    return best;
  }, [data]);

  const recentPayments = useMemo(
    () =>
      (data?.ledger ?? [])
        .flatMap((r) => r.payments.filter((p) => p.status === "confirmed").map((p) => ({ id: p.id, month: r.month, amount: p.amount, paidOn: p.paidOn })))
        .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.id - a.id)
        .slice(0, 3),
    [data],
  );
  const openRequests = (requests.data ?? []).filter((r) => r.status !== "done");

  const name = firstName(data?.tenant?.fullName ?? "");
  const title = name ? `${t(greeting())}, ${name}` : greeting();

  if (loading)
    return (
      <Page title="Home" eyebrow={longToday()}>
        <SkeletonPage />
      </Page>
    );
  if (error || !data)
    return (
      <Page title="Home">
        <ErrorState error={error ?? { message: "Couldn't load your rent." }} retry={reload} />
      </Page>
    );

  const { outstanding, tenancy, unit, property, payee } = data;
  const main = outstanding[0];
  const others = outstanding.slice(1);
  const unclaimed = (c: (typeof outstanding)[number]) => Math.max(0, c.balance - (c.pending ?? 0));
  const overdue = outstanding.filter((c) => c.overdue && unclaimed(c) > 0);
  const overdueTotal = overdue.reduce((s, c) => s + unclaimed(c), 0);
  const totalDue = outstanding.reduce((s, c) => s + c.balance, 0);
  const owner = payee.name ? firstName(payee.name) : "your owner";
  const ahead = data.advance ?? [];
  const canMulti = !!tenancy && tenancy.status === "active";
  const phone = payee.phone;
  const me = data.tenant?.fullName ?? "your tenant";
  const quick: { label: string; icon: IconName; bg: string; run: () => void }[] = [
    { label: "Lease", icon: "key", bg: "var(--teal)", run: () => nav("/lease") },
    { label: "Receipts", icon: "receipt", bg: "var(--green)", run: () => nav("/history") },
    { label: "Statements", icon: "chart", bg: "var(--indigo)", run: () => nav("/statements") },
    phone
      ? {
          label: "Message",
          icon: "chat",
          bg: "var(--brand-whatsapp)",
          run: () => window.open(whatsappLink(phone, `Hi ${owner}, this is ${me} from ${unit?.label ?? "your property"}.`), "_blank", "noopener,noreferrer"),
        }
      : { label: "History", icon: "clock", bg: "var(--accent)", run: () => nav("/history") },
  ];

  return (
    <Page
      title={title}
      eyebrow={[unit?.label, property?.name].filter(Boolean).join(" · ") || longToday()}
      right={
        <>
          <OutboxButton />
          <Bell />
          <AccountButton />
        </>
      }
    >
      <UpdateReadyCard />
      {!tenancy ? (
        <Section>
          <div className="card">
            <Empty
              icon="key"
              art="waiting"
              title="No active tenancy"
              text={t("{value} hasn't linked a unit to your account yet. Once they do, your rent and due dates appear here.", {
                value: payee.name || "Your owner",
              })}
            />
          </div>
        </Section>
      ) : (
        <>
          {main ? (
            <Section>
              <TiltHero className={`hero due-hero ${main.overdue ? "is-overdue" : ""}`}>
                <div className="between">
                  <span className="ha-row">
                    <HeroArt art={main.pending > 0 ? "waiting" : main.overdue ? "calendar" : "upi-pay"} />
                    <span className="t-sub w6 due-k">{t("{value} rent", { value: monthLabel(main.month, true) })}</span>
                  </span>
                  <StatusPill status={main.status} />
                </div>
                <div className="amount mt8 money">{rupees(main.balance)}</div>
                <div className="due-facts">
                  <div>
                    <div className="k">{main.overdue ? t("Was due") : t("Due")}</div>
                    <div className={`v ${main.overdue ? "c-red" : ""}`}>
                      {dateLabel(main.dueDate)}
                      <span className="t-foot c2" style={{ display: "block", fontWeight: 500 }}>
                        {dueShort(main)}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="k">{t("Includes")}</div>
                    <div className="v">
                      {(main.extra ?? 0) > 0 ? t("Rent + meter") : t("Rent")}
                      <span className="t-foot c2" style={{ display: "block", fontWeight: 500 }}>
                        {(main.extra ?? 0) > 0
                          ? t("{amount} meter bill", {
                              amount: rupees(main.extra),
                            })
                          : main.paid > 0
                            ? t("{amount} already paid", {
                                amount: rupees(main.paid),
                              })
                            : t("{amount} this month", {
                                amount: rupees(main.amount),
                              })}
                      </span>
                    </div>
                  </div>
                </div>
                {main.pending > 0 ? (
                  <div className="banner purple mt16">
                    <I.clock />
                    <div className="grow">
                      <b>{t("Waiting for {owner} to confirm", { owner })}</b>
                      <span>
                        {t("You marked {amount} as paid. Owners usually confirm within a day; it shows here as soon as they do.", {
                          amount: rupees(main.pending),
                        })}
                      </span>
                    </div>
                    {payee.phone && (
                      <a
                        className="btn sm whatsapp"
                        href={whatsappLink(
                          payee.phone,
                          `Hi ${owner}, I've paid ${rupees(main.pending)} rent for ${unit?.label ?? "my unit"} (${monthLabel(main.month, true, "en")}) and marked it in pOS. Could you confirm when you get a moment? Thank you!`,
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ flex: "none" }}
                      >
                        <I.whatsapp /> {t("Message")}
                      </a>
                    )}
                  </div>
                ) : (
                  <>
                    <button className="btn mt16 pay-btn" onClick={() => setPaying(main)}>
                      {t("Pay {amount}", { amount: rupees(main.balance) })}
                    </button>
                    {canMulti && (
                      <button type="button" className="pay-ahead-link" onClick={() => setMulti(true)}>
                        {others.length
                          ? t("Pay all {n} months or pay ahead", {
                              n: outstanding.length,
                            })
                          : t("Pay several months at once")}
                      </button>
                    )}
                  </>
                )}
                {lastPaid && (
                  <div className="confidence">
                    <I.checkCircle /> {t("Last payment")} {rupees(lastPaid.amount)} {t("on")} {dateLabel(lastPaid.paidOn, true)}
                  </div>
                )}
              </TiltHero>
            </Section>
          ) : (
            <Section>
              <TiltHero className="hero paid-hero center-text">
                <HeroArt art="paid" size="lg" />
                <div className="t-title2 mt8">{t("You're all paid up")}</div>
                <div className="t-sub c2" style={{ marginTop: 4 }}>
                  {ahead.length
                    ? t("Rent is covered ahead. Next {amount} is due after {value}.", {
                        amount: rupees(tenancy.rent),
                        value: monthLabel(ahead[ahead.length - 1].month, true),
                      })
                    : t("Next rent of {amount} is due {date}.", {
                        amount: rupees(tenancy.rent),
                        date: dateLabel(nextDueDate(data.today, tenancy.dueDay), true),
                      })}
                </div>
                {canMulti && (
                  <button className="btn tinted md mt16" onClick={() => setMulti(true)}>
                    <I.calendar /> {t("Pay rent ahead")}
                  </button>
                )}
              </TiltHero>
            </Section>
          )}

          <Section>
            <button
              type="button"
              className="btn tinted"
              onClick={() => {
                haptic();
                nav("/requests?new=1");
              }}
            >
              <I.wrench /> {t("New request")}
            </button>
          </Section>

          <Section>
            <div className="quick">
              {quick.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => {
                    haptic();
                    q.run();
                  }}
                >
                  <span
                    className="q-ic"
                    style={{
                      background: `linear-gradient(160deg, color-mix(in srgb, ${q.bg} 78%, white), ${q.bg})`,
                    }}
                  >
                    <Icon name={q.icon} />
                  </span>
                  {t(q.label)}
                </button>
              ))}
            </div>
          </Section>

          {(overdue.length > 0 || others.length > 0) && (
            <Section
              title="Needs you now"
              action={others.length > 0 ? <span className="t-sub c2 num">{t("{amount} total", { amount: rupees(totalDue) })}</span> : undefined}
            >
              {overdue.length > 0 && (
                <div className="banner" role="alert">
                  <I.alert />
                  <div className="grow">
                    <b>{t("{amount} overdue", { amount: rupees(overdueTotal) })}</b>
                    <span>
                      {overdue.length === 1
                        ? t("Rent for {value} was due on {date}.", {
                            value: monthLabel(overdue[0].month, true),
                            date: dateLabel(overdue[0].dueDate),
                          })
                        : t("{n} months are past their due date.", {
                            n: overdue.length,
                          })}
                    </span>
                  </div>
                </div>
              )}
              {others.length > 0 && (
                <div className={`list ${overdue.length > 0 ? "mt12" : ""}`}>
                  {others.map((c) => (
                    <Row
                      key={c.id}
                      title={monthLabel(c.month, true)}
                      sub={dueText(c)}
                      end={
                        <span className="stack">
                          <span className="num w6">{rupees(c.balance)}</span>
                          <StatusPill status={c.status} />
                        </span>
                      }
                      chevron={c.pending === 0}
                      onClick={c.pending === 0 ? () => setPaying(c) : undefined}
                    />
                  ))}
                </div>
              )}
            </Section>
          )}

          {openRequests.length > 0 && (
            <Section title="Open requests" action={<Link to="/requests">{t("See all")}</Link>}>
              <div className="list icons">
                {openRequests.slice(0, 3).map((r) => (
                  <Row
                    key={r.id}
                    icon="wrench"
                    iconBg={PRIORITY_COLOR[r.priority]}
                    title={r.title}
                    sub={t("Updated {age}", { age: relTime(r.updatedAt) })}
                    end={<StatusPill status={r.status} plain />}
                    chevron
                    to={`/requests/${r.id}`}
                  />
                ))}
              </div>
            </Section>
          )}

          {(totalDue > 0 || canMulti) && (
            <Section>
              <AiScanCard role="tenant" />
            </Section>
          )}

          {ahead.length > 0 && <PaidAhead rows={ahead} owner={owner} />}

          {recentPayments.length > 0 && (
            <Section title="Payment history" action={<Link to="/history">{t("See all")}</Link>}>
              <div className="list icons">
                {recentPayments.map((p) => (
                  <Row
                    key={p.id}
                    icon="check"
                    iconBg="var(--green)"
                    title={monthLabel(p.month, true)}
                    sub={t("Paid {date}", { date: dateLabel(p.paidOn, true) })}
                    value={<span className="num">{rupees(p.amount)}</span>}
                    chevron
                    to="/history"
                  />
                ))}
              </div>
            </Section>
          )}

          <Section title="Your tenancy" action={<Link to="/profile">{t("Details")}</Link>}>
            <div className="list icons">
              <Row icon="rupee" iconBg="var(--green)" title="Monthly rent" value={<span className="num">{rupees(tenancy.rent)}</span>} />
              <Row icon="calendar" iconBg="var(--orange)" title="Due every month" value={dueDayShort(tenancy.dueDay)} />
              <Row
                icon="key"
                iconBg="var(--indigo)"
                title="Lease"
                value={tenancy.endDate ? t("Ends {date}", { date: dateLabel(tenancy.endDate, true) }) : t("Ongoing")}
                sub={
                  tenancy.endDate && daysFromToday(tenancy.endDate) <= 60 && daysFromToday(tenancy.endDate) >= 0
                    ? t("{n} days left", { n: daysFromToday(tenancy.endDate) })
                    : undefined
                }
                chevron
                to="/lease"
              />
              {phone && (
                <Row
                  icon="phone"
                  iconBg="var(--accent)"
                  title={t("Call {owner}", { owner })}
                  chevron
                  onClick={() => {
                    window.location.href = telLink(phone);
                  }}
                />
              )}
            </div>
          </Section>
        </>
      )}

      <WhatsNewCard />
      <InstallCard />

      <MultiPaySheet
        tenancyId={multi && tenancy ? tenancy.id : null}
        role="tenant"
        unitLabel={unit?.label ?? ""}
        tenantName={data.tenant?.fullName ?? ""}
        onClose={() => setMulti(false)}
        onRecorded={() => invalidate("/api/tenant")}
      />

      <PaySheet
        charge={paying}
        payee={payee}
        returned={returned}
        tenantName={data.tenant?.fullName ?? ""}
        onClose={() => {
          setPaying(null);
          setReturned(false);
        }}
        onSeveral={
          canMulti
            ? () => {
                setPaying(null);
                setReturned(false);
                setMulti(true);
              }
            : undefined
        }
      />
    </Page>
  );
}

const lateText = (n: number) => (n === 1 ? tr("1 day late") : tr("{n} days late", { n }));

function dueShort(c: LedgerRow) {
  const d = daysFromToday(c.dueDate);
  if (c.overdue) return lateText(-d);
  if (d === 0) return tr("Today");
  if (d === 1) return tr("Tomorrow");
  return d > 0 ? tr("In {n} days", { n: d }) : "";
}

function dueText(c: LedgerRow) {
  const d = daysFromToday(c.dueDate);
  if (c.overdue) return tr("Was due {date} · {late}", { date: dateLabel(c.dueDate), late: lateText(-d) });
  if (d === 0) return tr("Due today");
  if (d === 1) return tr("Due tomorrow");
  if (d > 0) return tr("Due {date} · in {n} days", { date: dateLabel(c.dueDate), n: d });
  return tr("Due {date}", { date: dateLabel(c.dueDate) });
}

function PaidAhead({ rows, owner }: { rows: LedgerRow[]; owner: string }) {
  const t = useT();
  const cleared = rows.filter((r) => r.balance === 0);
  const through = cleared.length ? cleared[cleared.length - 1].month : null;
  const total = rows.reduce((s, r) => s + r.paid + r.pending, 0);
  const waiting = rows.some((r) => r.pending > 0);
  const allWaiting = waiting && rows.every((r) => r.paid === 0);
  return (
    <Section title="Paid ahead">
      <div className="ahead-card">
        <div className="ahead-top">
          <span className="ahead-ic">
            <I.calendar />
          </span>
          <span className="grow">
            <span className="t-headline" style={{ display: "block" }}>
              {through
                ? t("Paid through {value}", {
                    value: monthLabel(through, true),
                  })
                : t("{amount} paid ahead", { amount: rupees(total) })}
            </span>
            <span className="t-sub c2" style={{ display: "block" }}>
              {allWaiting
                ? t("{amount} for {n} upcoming {value} · waiting for {owner} to confirm", {
                    amount: rupees(total),
                    n: rows.length,
                    value: rows.length === 1 ? t("month") : t("months"),
                    owner,
                  })
                : waiting
                  ? t("{amount} for {n} upcoming {value} · waiting for {owner} to confirm part of it", {
                      amount: rupees(total),
                      n: rows.length,
                      value: rows.length === 1 ? t("month") : t("months"),
                      owner,
                    })
                  : t("{amount} for {n} upcoming {value}", {
                      amount: rupees(total),
                      n: rows.length,
                      value: rows.length === 1 ? t("month") : t("months"),
                    })}
            </span>
          </span>
        </div>
        <div className="ahead-months" aria-label={t("Months paid ahead")}>
          {rows.map((r) => (
            <span
              key={r.id}
              className={`am ${r.pending > 0 ? "wait" : r.balance > 0 ? "part" : ""}`}
              title={r.balance > 0 ? t("{amount} left", { amount: rupees(r.balance) }) : t("Paid")}
            >
              {r.pending > 0 ? <I.clock style={{ width: 13, height: 13 }} /> : r.balance === 0 ? <I.check style={{ width: 13, height: 13 }} /> : null}
              {monthLabel(r.month)}
              {r.balance > 0 && r.pending === 0 && t(" · {amount} left", { amount: rupees(r.balance) })}
            </span>
          ))}
        </div>
      </div>
    </Section>
  );
}
