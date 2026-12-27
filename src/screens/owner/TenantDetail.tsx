import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api, invalidate, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateLabel, daysFromToday, dueDayLabel, firstName, monthLabel, parseRentAmount, phoneLabel, rupees, todayISO } from "../../lib/format";
import { telLink, whatsappLink } from "../../lib/links";
import { normalizeOptionalEmail, normalizePhone, parseWhole, UNUSUAL_RENT, unusualRent } from "../../../shared/validate";
import { markReminded, smartReminder } from "../../lib/followups";
import type { TenantDetailResponse } from "../../lib/types";
import { onTimeStreak } from "../../lib/streak";
import {
  Disclosure,
  Empty,
  ErrorState,
  Field,
  FormError,
  Page,
  PRIORITY_COLOR,
  Row,
  Section,
  Sheet,
  SkeletonPage,
  Spinner,
  StateNote,
  StatusPill,
  useSubmit,
  useToast,
  useUnsavedChanges,
} from "../../components/kit";
import { I, Icon } from "../../components/icons";
import { AvatarEditor, AvatarView } from "../../components/AvatarEditor";
import { useTenantPhoto } from "../../lib/people";
import { PullDownMenu, type MenuItem } from "../../components/PullDownMenu";
import { PaymentPattern } from "../../components/PaymentPattern";
import { ChargeSheet, chargeSub, refreshRent } from "./ChargeSheet";
import { NewInviteSheet } from "./Invites";
import { MultiPaySheet } from "../shared/MultiPaySheet";
import { LeaseSection } from "./LeaseSection";
import { FollowBadge, LogFollowUpSheet } from "./FollowUps";
import { UnitReceiptsSection } from "./UnitReceipts";
import "../../styles/owner.css";
import { useT } from "../../lib/i18n";

type Tn = TenantDetailResponse["tenancies"][number];

export default function TenantDetail() {
  const tx = useT();
  const { id = "" } = useParams();
  const { me } = useAuth();
  const isOwner = me?.profile?.role === "owner";
  const { data, error, loading, reload } = useApi<TenantDetailResponse>(`/api/tenants/${id}`);
  const photo = useTenantPhoto(Number(id));
  const [charge, setCharge] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [editTn, setEditTn] = useState<Tn | null>(null);
  const [inviting, setInviting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [multi, setMulti] = useState(false);
  const [loggingFollow, setLoggingFollow] = useState(false);
  const nav = useNavigate();
  const streak = useMemo(() => onTimeStreak(data?.ledger ?? []).streak, [data]);

  if (loading)
    return (
      <Page title="Tenant" back tabs={false} hideLarge grouped>
        <SkeletonPage />
      </Page>
    );
  if (error || !data)
    return (
      <Page title="Tenant" back tabs={false} grouped>
        <ErrorState error={error ?? { message: "Couldn't load this tenant." }} retry={reload} />
      </Page>
    );

  const { tenant: t, tenancies, ledger, requests } = data;
  const active = tenancies.find((x) => x.status === "active");
  const pastTenancies = tenancies.filter((x) => x.status !== "active");
  const thisMonth = todayISO().slice(0, 7);
  const owed = (ledger ?? []).filter((r) => r.month <= thisMonth).reduce((s, r) => s + r.balance, 0);
  const aheadRows = (ledger ?? []).filter((r) => r.month > thisMonth && r.paid > 0);
  const aheadPaid = aheadRows.reduce((s, r) => s + r.paid, 0);
  const paidThrough = [...aheadRows].filter((r) => r.balance === 0).sort((a, b) => b.month.localeCompare(a.month))[0];
  const overdue = (ledger ?? []).filter((r) => r.overdue);
  const oldestDue = [...(ledger ?? [])].filter((r) => r.balance > 0 && r.month <= thisMonth).sort((a, b) => a.month.localeCompare(b.month))[0];
  const ownerName = me?.profile?.fullName || "Owner";
  const shownLedger = showAll ? (ledger ?? []) : (ledger ?? []).slice(0, 6);
  const paidTotal = (ledger ?? []).reduce((s, r) => s + r.paid, 0);
  const billedCount = (ledger ?? []).filter((r) => r.month <= thisMonth).length;
  const onTimeCount = (ledger ?? []).filter((r) => {
    if (r.month > thisMonth || r.balance > 0) return false;
    const lastPay = r.payments
      .filter((p) => p.status === "confirmed")
      .map((p) => p.paidOn)
      .sort()
      .pop();
    return !lastPay || lastPay <= r.dueDate;
  }).length;

  const actions: (MenuItem & { long?: string })[] = [
    { key: "call", label: "Call", icon: "phone", href: t.phone ? telLink(t.phone) : undefined, disabled: !t.phone },
    {
      key: "whatsapp",
      label: t.phone && isOwner && overdue.length ? "Remind" : "WhatsApp",
      icon: "chat",
      disabled: !t.phone,
      external: true,
      href: t.phone
        ? whatsappLink(t.phone, isOwner && oldestDue ? smartReminder({ ...oldestDue, tenantName: t.fullName }, ownerName) : `Hi ${firstName(t.fullName)}, `)
        : undefined,
      run: () => {
        if (oldestDue) markReminded([oldestDue.id]);
      },
    },
  ];
  if (isOwner && oldestDue) actions.push({ key: "record", label: "Record", long: "Record payment", icon: "rupee", run: () => setCharge(oldestDue.id) });
  if (isOwner && oldestDue && oldestDue.pending === 0)
    actions.push({ key: "follow", label: "Follow up", long: "Log follow-up", icon: "bell", run: () => setLoggingFollow(true) });
  if (isOwner && active) actions.push({ key: "months", label: "Months", long: "Pay for several months", icon: "calendar", run: () => setMulti(true) });
  if (isOwner && !t.linked && active) actions.push({ key: "invite", label: "Invite", long: "Invite to pOS", icon: "userPlus", run: () => setInviting(true) });
  if (isOwner) actions.push({ key: "edit", label: "Edit", long: "Edit details", icon: "pencil", run: () => setEditing(true) });
  const MAX_ACTIONS = 4;
  const shownActions = actions.length > MAX_ACTIONS ? actions.slice(0, MAX_ACTIONS - 1) : actions;
  const moreActions = actions.length > MAX_ACTIONS ? actions.slice(MAX_ACTIONS - 1) : [];

  return (
    <Page title={t.fullName} back tabs={false} hideLarge grouped>
      <div className="center-text" style={{ padding: "4px 20px 18px" }}>
        {isOwner && !photo.own ? (
          <AvatarEditor name={t.fullName} photo={photo.url} removable={!!photo.url} tenantId={t.id} />
        ) : (
          <AvatarView name={t.fullName} photo={photo.url} note={isOwner ? tx("{name} added this photo", { name: firstName(t.fullName) }) : undefined} />
        )}
        <div className="t-title1 mt12">{t.fullName}</div>
        <div className="t-sub c2" style={{ marginTop: 2 }}>
          {active ? `${active.unitLabel} · ${active.propertyName}` : tx("No active tenancy")}
        </div>
        <div className="hstack mt8" style={{ justifyContent: "center", flexWrap: "wrap" }}>
          {active ? <span className="pill green">{tx("Active")}</span> : <span className="pill gray">{tx("Moved out")}</span>}
          {t.linked ? <span className="pill blue">{tx("On pOS")}</span> : <span className="pill gray">{tx("Not on app")}</span>}
          {billedCount > 1 && (
            <span className={`pill ${onTimeCount === billedCount ? "green" : "gray"}`}>{tx("{a}/{b} paid on time", { a: onTimeCount, b: billedCount })}</span>
          )}
          {streak >= 2 && (
            <span className={`pill ${streak >= 3 ? "orange" : "green"}`} title={tx("Months in a row paid by the due date")}>
              {streak >= 3 && <I.sparkle aria-hidden="true" />}
              {tx("{n}-month streak", { n: streak })}
            </span>
          )}
        </div>
      </div>

      <Section>
        <div className="actions">
          {shownActions.map((a) =>
            a.disabled ? (
              <span key={a.key} className="action" aria-disabled="true">
                <Icon name={a.icon} /> {tx(a.label)}
              </span>
            ) : a.href ? (
              <a
                key={a.key}
                className="action"
                href={a.href}
                target={a.external ? "_blank" : undefined}
                rel={a.external ? "noopener noreferrer" : undefined}
                onClick={a.run}
              >
                <Icon name={a.icon} /> {tx(a.label)}
              </a>
            ) : (
              <button key={a.key} className="action" onClick={a.run}>
                <Icon name={a.icon} /> {tx(a.label)}
              </button>
            ),
          )}
          {moreActions.length > 0 && (
            <PullDownMenu className="action" label="More actions" items={moreActions.map((a) => ({ ...a, label: a.long ?? a.label }))}>
              <I.more /> {tx("More")}
            </PullDownMenu>
          )}
        </div>
      </Section>

      {isOwner && ledger && (
        <Section>
          {overdue.length > 0 ? (
            <div className="banner">
              <I.alert />
              <div className="grow">
                <b>
                  {tx("{amount} overdue", {
                    amount: rupees(overdue.reduce((s, r) => s + r.balance, 0)),
                  })}
                </b>
                <span>
                  {overdue.length === 1
                    ? tx("{value} rent was due {date}.", {
                        value: monthLabel(overdue[0].month, true),
                        date: dateLabel(overdue[0].dueDate),
                      })
                    : tx("{n} months are unpaid past their due date.", {
                        n: overdue.length,
                      })}
                </span>
              </div>
            </div>
          ) : (
            <div
              className="summary-card"
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 10,
              }}
            >
              <div className="stat">
                <div className={`k ${owed ? "c-orange" : "c-green"}`}>{owed ? tx("Balance due") : tx("All paid up")}</div>
                <div className="v">{rupees(owed)}</div>
              </div>
              <div className="stat">
                <div className="k">{tx("Paid to date")}</div>
                <div className="v">{rupees(paidTotal)}</div>
              </div>
            </div>
          )}
          {aheadPaid > 0 && (
            <div className="banner blue mt12">
              <I.calendar />
              <div className="grow">
                <b>
                  {paidThrough
                    ? tx("Paid through {value}", {
                        value: monthLabel(paidThrough.month, true),
                      })
                    : tx("{amount} paid ahead", { amount: rupees(aheadPaid) })}
                </b>
                <span>
                  {tx("{amount} received for {n} upcoming {value}. Reports count it as income in the month it was received.", {
                    amount: rupees(aheadPaid),
                    n: aheadRows.length,
                    value: aheadRows.length === 1 ? tx("month") : tx("months"),
                  })}
                </span>
              </div>
            </div>
          )}
        </Section>
      )}

      {isOwner && ledger && active && <PaymentPattern ledger={ledger} tenancyId={active.id} ownerName={ownerName} />}

      {isOwner && data.pendingInvite && !t.linked && (
        <Section>
          <div className="banner blue">
            <I.link />
            <div className="grow">
              <b>{tx("Invite sent")}</b>
              <span>
                {tx("Waiting for {value} to join. The link expires {date}.", {
                  value: firstName(t.fullName),
                  date: dateLabel(data.pendingInvite.expiresAt),
                })}
              </span>
            </div>
            <button className="btn sm tinted" onClick={() => nav("/more/invites")}>
              {tx("View")}
            </button>
          </div>
        </Section>
      )}

      {active && <TenancyCard tn={active} isOwner={isOwner} onEdit={() => setEditTn(active)} />}
      {isOwner && (active ?? tenancies[0]) && (
        <LeaseSection key={`lease-${(active ?? tenancies[0]).id}`} tenancyId={(active ?? tenancies[0]).id} tenantId={t.id} tenantName={t.fullName} />
      )}
      {isOwner && active && (
        <UnitReceiptsSection key={`receipts-${active.unitId}`} unitId={active.unitId} unitLabel={active.unitLabel} tenantName={t.fullName} />
      )}

      <Section title="Contact">
        <div className="list">
          <Row
            title="Mobile"
            value={
              t.phone ? (
                <a href={telLink(t.phone)} className="c-accent num">
                  {phoneLabel(t.phone)}
                </a>
              ) : (
                "—"
              )
            }
          />
          <Row
            title="Email"
            value={
              <span
                className="ellipsis"
                style={{
                  maxWidth: 210,
                  display: "inline-block",
                  verticalAlign: "bottom",
                }}
              >
                {t.email || "—"}
              </span>
            }
          />
          <Row title="Emergency" sub={t.emergencyContact || tx("Not added")} />
          {isOwner && <Row title="ID" sub={t.idNote || tx("Not added")} />}
          <Row title="Moved in" value={t.moveInDate ? dateLabel(t.moveInDate, true) : "—"} />
        </div>
      </Section>

      {ledger && (
        <Section
          title="Payment history"
          action={
            ledger.length > 6 ? (
              <button onClick={() => setShowAll((v) => !v)}>{showAll ? tx("Show less") : tx("All {n}", { n: ledger.length })}</button>
            ) : undefined
          }
        >
          {ledger.length ? (
            <div className="list">
              {shownLedger.map((r) => (
                <Row
                  key={r.id}
                  title={monthLabel(r.month, true)}
                  sub={
                    <>
                      <span>{`${r.unitLabel} · ${chargeSub(r)}`}</span>
                      {r.followUp && (
                        <div>
                          <FollowBadge f={r.followUp} />
                        </div>
                      )}
                    </>
                  }
                  end={
                    <span className="stack">
                      <span className={`num w6 ${r.overdue ? "c-red" : ""}`}>{rupees(r.balance > 0 ? r.balance : r.amount)}</span>
                      <StatusPill status={r.status} />
                    </span>
                  }
                  chevron
                  onClick={() => setCharge(r.id)}
                />
              ))}
            </div>
          ) : (
            <StateNote icon="calendar">{tx("No charges yet. The first one appears in the month the tenancy starts.")}</StateNote>
          )}
        </Section>
      )}

      <Section title="Requests">
        {requests.length ? (
          <>
            <div className="list">
              {requests.slice(0, RECENT_REQUESTS).map((r) => (
                <RequestRow key={r.id} r={r} />
              ))}
            </div>
            {requests.length > RECENT_REQUESTS && (
              <Disclosure className="mt12" title="Older requests" summary={tx("{n} more", { n: requests.length - RECENT_REQUESTS })}>
                <div className="list">
                  {requests.slice(RECENT_REQUESTS).map((r) => (
                    <RequestRow key={r.id} r={r} />
                  ))}
                </div>
              </Disclosure>
            )}
          </>
        ) : (
          <StateNote icon="wrench">{tx("No maintenance requests for this tenant's unit.")}</StateNote>
        )}
      </Section>

      {pastTenancies.length > 0 && (
        <Section>
          <Disclosure
            icon="key"
            tone="var(--label-2)"
            title="Past tenancies"
            summary={
              pastTenancies.length === 1
                ? `${pastTenancies[0].unitLabel} · ${pastTenancies[0].propertyName}`
                : tx("{n} earlier tenancies", { n: pastTenancies.length })
            }
          >
            <div className="list">
              {pastTenancies.map((x) => (
                <Row
                  key={x.id}
                  title={`${x.unitLabel} · ${x.propertyName}`}
                  sub={`${dateLabel(x.startDate, true)} – ${(x.moveOutDate ?? x.endDate) ? dateLabel((x.moveOutDate ?? x.endDate)!, true) : "?"}`}
                  value={x.rent !== undefined ? <span className="num">{rupees(x.rent)}</span> : undefined}
                  chevron={isOwner}
                  onClick={isOwner ? () => nav(`/tenants/${t.id}/settlement?tenancy=${x.id}`) : undefined}
                />
              ))}
            </div>
          </Disclosure>
        </Section>
      )}

      {isOwner && (
        <>
          <ChargeSheet chargeId={charge} onClose={() => setCharge(null)} />
          <LogFollowUpSheet
            target={
              loggingFollow && oldestDue
                ? {
                    ids: [oldestDue.id],
                    tenantName: t.fullName,
                    balance: oldestDue.balance,
                  }
                : null
            }
            initialKind="promise"
            onClose={() => setLoggingFollow(false)}
            onSaved={() => reload()}
          />
          <MultiPaySheet
            tenancyId={multi && active ? active.id : null}
            role="owner"
            unitLabel={active?.unitLabel ?? ""}
            tenantName={t.fullName}
            onClose={() => setMulti(false)}
            onRecorded={refreshRent}
          />
          <EditTenantSheet open={editing} onClose={() => setEditing(false)} t={t} />
          <TenancySheet tn={editTn} onClose={() => setEditTn(null)} tenantName={t.fullName} />
          <NewInviteSheet
            open={inviting}
            onClose={() => {
              setInviting(false);
              invalidate(`/api/tenants/${t.id}`);
            }}
            tenantId={t.id}
          />
        </>
      )}
      {!ledger && !requests.length && !active && <Empty icon="person" art="call" title="Nothing more to show" text="This tenant has no active tenancy." />}
    </Page>
  );
}

const RECENT_REQUESTS = 4;

function RequestRow({ r }: { r: TenantDetailResponse["requests"][number] }) {
  return (
    <Row
      title={
        <span className="hstack" style={{ gap: 10 }}>
          <span className="dot" style={{ background: PRIORITY_COLOR[r.priority] }} />
          {r.title}
        </span>
      }
      sub={<span style={{ paddingLeft: 18 }}>{dateLabel(r.createdAt, true)}</span>}
      end={<StatusPill status={r.status} />}
      chevron
      to={`/requests/${r.id}`}
    />
  );
}

function TenancyCard({ tn, isOwner, onEdit }: { tn: Tn; isOwner: boolean; onEdit: () => void }) {
  const tx = useT();
  const left = tn.endDate ? daysFromToday(tn.endDate) : null;
  return (
    <Section title="Tenancy" action={isOwner ? <button onClick={onEdit}>{tx("Edit")}</button> : undefined}>
      <div className="list icons">
        <Row icon="building" iconBg="var(--accent)" title={tn.unitLabel} sub={tn.propertyName} />
        {tn.rent !== undefined && <Row icon="rupee" iconBg="var(--green)" title="Monthly rent" value={<span className="num">{rupees(tn.rent)}</span>} />}
        <Row icon="calendar" iconBg="var(--orange)" title="Due day" value={dueDayLabel(tn.dueDay)} />
        {tn.deposit !== undefined && <Row icon="wallet" iconBg="var(--indigo)" title="Deposit" value={<span className="num">{rupees(tn.deposit)}</span>} />}
        <Row
          icon="key"
          iconBg="var(--teal)"
          title="Lease"
          sub={`${dateLabel(tn.startDate, true)} – ${tn.endDate ? dateLabel(tn.endDate, true) : tx("Ongoing")}`}
          value={
            tn.moveOutDate
              ? tx("Moving out {date}", {
                  date: dateLabel(tn.moveOutDate),
                })
              : tn.state === "holdover"
                ? tx("Holdover")
                : left !== null && left >= 0 && left <= 60
                  ? tx("Ends in {left} days", { left })
                  : undefined
          }
        />
      </div>
    </Section>
  );
}

function EditTenantSheet({ open, onClose, t }: { open: boolean; onClose: () => void; t: TenantDetailResponse["tenant"] }) {
  const toast = useToast();
  const init = () => ({
    fullName: t.fullName,
    phone: t.phone,
    email: t.email,
    idNote: t.idNote,
    emergencyContact: t.emergencyContact,
  });
  const [f, setF] = useState(init);
  const set = (k: keyof ReturnType<typeof init>) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const submit = useSubmit(async (body: Record<string, string>) => {
    await api(`/api/tenants/${t.id}`, { method: "PATCH", body });
    refreshRent();
    invalidate("/api/workspace", "/api/requests");
  }, "Couldn't save the tenant's details.");
  const saved = init();
  const dirty = (Object.keys(saved) as (keyof typeof saved)[]).some((k) => (f[k] ?? "").trim() !== (saved[k] ?? "").trim());
  useUnsavedChanges(open && dirty);
  useEffect(() => {
    if (!open) return;
    setF(init());
    submit.setError("");
  }, [open]);

  async function save() {
    if (!dirty) return onClose();
    if (!f.fullName.trim()) return submit.setError("Enter the tenant's name.");
    const phone = normalizePhone(f.phone);
    if (!phone.ok) return submit.setError(phone.error);
    const email = normalizeOptionalEmail(f.email);
    if (!email.ok) return submit.setError(email.error);
    if (await submit.run({ ...f, phone: phone.value, email: email.value })) {
      toast("Details saved");
      onClose();
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="Edit tenant" onDone={save} doneLabel={dirty ? "Save" : "Done"} busy={submit.busy}>
      <Section>
        <div className="list">
          <Field label="Name" value={f.fullName} onChange={set("fullName")} maxLength={80} />
          <Field label="Mobile" value={f.phone} onChange={set("phone")} type="tel" inputMode="tel" maxLength={20} />
          <Field label="Email" value={f.email} onChange={set("email")} type="email" inputMode="email" maxLength={120} />
          <Field label="ID note" value={f.idNote} onChange={set("idNote")} maxLength={200} />
          <Field label="Emergency" value={f.emergencyContact} onChange={set("emergencyContact")} maxLength={120} />
        </div>
        <FormError text={submit.error} />
      </Section>
    </Sheet>
  );
}

function TenancySheet({ tn, onClose, tenantName }: { tn: Tn | null; onClose: () => void; tenantName: string }) {
  return (
    <Sheet open={!!tn} onClose={onClose} title="Tenancy">
      {tn && <TenancyForm key={tn.id} tn={tn} onClose={onClose} tenantName={tenantName} />}
    </Sheet>
  );
}

function TenancyForm({ tn, onClose, tenantName }: { tn: Tn; onClose: () => void; tenantName: string }) {
  const tx = useT();
  const toast = useToast();
  const [rent, setRent] = useState(String(tn.rent ?? ""));
  const [dueDay, setDueDay] = useState(String(tn.dueDay));
  const [deposit, setDeposit] = useState(String(tn.deposit ?? ""));
  const [endDate, setEndDate] = useState(tn.endDate ?? "");
  const [moveOut, setMoveOut] = useState(todayISO());
  const [ending, setEnding] = useState(false);
  const [warned, setWarned] = useState("");
  const saving = useSubmit(async (body: { rent: number; dueDay: number; deposit: number; endDate: string | null }) => {
    await api(`/api/tenancies/${tn.id}`, { method: "PATCH", body });
    refreshRent();
  }, "Couldn't save the tenancy.");
  const endingTenancy = useSubmit(async () => {
    const r = await api<{ scheduled?: boolean; endDate?: string }>(`/api/tenancies/${tn.id}/end`, { body: { endDate: moveOut } });
    refreshRent();
    invalidate("/api/workspace");
    const first = firstName(tenantName);
    toast(r.scheduled && r.endDate ? `${first} moves out on ${dateLabel(r.endDate, true)}` : `${first} moved out`);
  }, "Couldn't end the tenancy.");
  const busy = saving.busy || endingTenancy.busy;
  const err = saving.error || endingTenancy.error;
  const setErr = (text: string) => {
    endingTenancy.setError("");
    saving.setError(text);
  };
  const dirty = rent !== String(tn.rent ?? "") || dueDay !== String(tn.dueDay) || deposit !== String(tn.deposit ?? "") || endDate !== (tn.endDate ?? "");
  useUnsavedChanges(dirty);

  async function save() {
    const d = parseWhole(dueDay, 1, 28);
    const monthlyRent = parseRentAmount(rent, 1);
    const depositAmount = parseRentAmount(deposit);
    if (monthlyRent === null) return setErr("Enter a valid monthly rent.");
    if (depositAmount === null) return setErr("Enter a valid deposit.");
    if (d === null) return setErr("The due day must be between 1 and 28.");
    if (endDate && endDate < tn.startDate) return setErr("The end date must be after the start date.");
    const unusual = unusualRent(monthlyRent, depositAmount);
    const changed = monthlyRent !== tn.rent || depositAmount !== tn.deposit;
    if (unusual && changed && warned !== `${monthlyRent}/${depositAmount}`) {
      setWarned(`${monthlyRent}/${depositAmount}`);
      return setErr(UNUSUAL_RENT[unusual]);
    }
    endingTenancy.setError("");
    if (await saving.run({ rent: monthlyRent, dueDay: d, deposit: depositAmount, endDate: endDate || null })) {
      toast("Tenancy updated");
      onClose();
    }
  }
  async function end() {
    if (!ending) return setEnding(true);
    if (!moveOut) return setErr("Enter the move-out date.");
    saving.setError("");
    if (await endingTenancy.run()) onClose();
  }

  return (
    <>
      <Section
        title={`${tn.unitLabel} · ${tn.propertyName}`}
        footer="Edits are kept in the lease history. To raise the rent from a date (and update unpaid months), use Renew or revise rent instead."
      >
        <div className="list">
          <Field label="Monthly rent" value={rent} onChange={setRent} inputMode="numeric" prefix="₹" />
          <Field label="Due day" value={dueDay} onChange={setDueDay} inputMode="numeric" maxLength={2} />
          <Field label="Deposit" value={deposit} onChange={setDeposit} inputMode="numeric" prefix="₹" />
          <Field label="Lease ends" type="date" value={endDate} onChange={setEndDate} />
        </div>
        <FormError text={err} />
        <button className="btn mt12" onClick={save} disabled={busy || !dirty} aria-busy={saving.busy || undefined}>
          {saving.busy ? <Spinner /> : tx("Save changes")}
        </button>
      </Section>
      <Section
        title="Move out"
        footer="Ending the tenancy frees the unit and stops new charges; the history stays. A future date keeps rent running until then. Settle the deposit from Move-out & deposit on the lease."
      >
        {ending && (
          <div className="list mb8">
            <Field label="Move-out date" type="date" value={moveOut} onChange={setMoveOut} />
          </div>
        )}
        <button className="btn danger" onClick={end} disabled={busy} aria-busy={endingTenancy.busy || undefined}>
          {endingTenancy.busy ? <Spinner /> : ending ? tx("Confirm move-out") : tx("End tenancy")}
        </button>
      </Section>
    </>
  );
}
