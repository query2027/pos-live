import { useState } from "react";
import { parseAmount } from "../../../shared/validate";
import { api, ApiError, invalidate, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { monthLabel, relTime, rupees } from "../../lib/format";
import { reminderText, upcomingReminderText, whatsappLink } from "../../lib/links";
import type { AutomationsResponse, Flow, FlowKey, ReminderItem, RemindersResponse } from "../../lib/types";
import {
  Disclosure,
  ErrorState,
  Field,
  InlineError,
  FormError,
  Page,
  Row,
  Section,
  Segmented,
  Skeleton,
  StateNote,
  Toggle,
  useToast,
} from "../../components/kit";
import { I, Icon, type IconName } from "../../components/icons";
import "../../styles/owner.css";
import { tr, useT } from "../../lib/i18n";

const STEPS: {
  icon: IconName;
  bg: string;
  title: string;
  sub: string;
  flow?: FlowKey;
}[] = [
  {
    icon: "gauge",
    bg: "var(--orange)",
    title: "Meter reading saved",
    sub: "You or your staff scan the meter",
  },
  {
    icon: "rupee",
    bg: "var(--green)",
    title: "Bill added to rent",
    sub: "Units × your rate join the month's charge",
    flow: "meter_to_bill",
  },
  {
    icon: "chat",
    bg: "var(--brand-whatsapp)",
    title: "Reminder lined up",
    sub: "One tap sends it on WhatsApp",
    flow: "rent_reminders",
  },
  {
    icon: "receipt",
    bg: "var(--teal)",
    title: "Receipt issued",
    sub: "PDF ready as soon as you confirm payment",
    flow: "auto_receipts",
  },
];

const RUN: Record<string, { label: (n: string | null) => string; bg: string }> = {
  receipt: { label: () => tr("Receipt issued for a payment"), bg: "var(--teal)" },
  bill: { label: () => tr("Meter bill added to rent"), bg: "var(--green)" },
  charges: {
    label: (n) =>
      n === "1"
        ? tr("1 rent charge created for the month")
        : n
          ? tr("{n} rent charges created for the month", { n })
          : tr("New rent charges created for the month"),
    bg: "var(--accent)",
  },
  reminders: {
    label: (n) => (n === "1" ? tr("1 reminder ready to send") : n ? tr("{n} reminders ready to send", { n }) : tr("Some reminders ready to send")),
    bg: "var(--brand-whatsapp)",
  },
  late_fee: {
    label: (n) => (n && n !== "1" ? tr("{n} late fees added", { n }) : tr("A late fee added")),
    bg: "var(--red)",
  },
  recurring_expense: {
    label: (n) => (n === "1" ? tr("1 recurring expense logged") : n ? tr("{n} recurring expenses logged", { n }) : tr("Some recurring expenses logged")),
    bg: "var(--indigo)",
  },
  lease_alert: {
    label: (n) => (n && n !== "1" ? tr("{n} lease expiry alerts sent", { n }) : tr("A lease expiry alert sent")),
    bg: "var(--orange)",
  },
  end_tenancy: {
    label: (n) => (n && n !== "1" ? tr("{n} tenancies ended at move-out", { n }) : tr("A tenancy ended at move-out")),
    bg: "var(--purple)",
  },
};

export default function Automations() {
  const t = useT();
  const toast = useToast();
  const auto = useApi<AutomationsResponse>("/api/automations");
  const queue = useApi<RemindersResponse>("/api/reminders");
  const [saving, setSaving] = useState<FlowKey | "">("");
  const [local, setLocal] = useState<Record<string, Partial<Flow>>>({});

  const flows = (auto.data?.flows ?? []).map((f) => ({
    ...f,
    ...local[f.key],
    config: { ...f.config, ...local[f.key]?.config },
  }));
  const on = (k: FlowKey) => flows.find((f) => f.key === k)?.enabled ?? false;

  async function save(f: Flow, patch: { enabled?: boolean; config?: Record<string, number> }) {
    setLocal((l) => ({
      ...l,
      [f.key]: {
        ...l[f.key],
        ...patch,
        config: { ...l[f.key]?.config, ...patch.config },
      },
    }));
    setSaving(f.key);
    try {
      await api(`/api/automations/${f.key}`, {
        method: "PATCH",
        body: {
          enabled: patch.enabled ?? f.enabled,
          config: { ...f.config, ...patch.config },
        },
      });
      if (patch.enabled !== undefined) toast(tr(patch.enabled ? "{value} is on" : "{value} is off", { value: tr(f.title) }));
      invalidate("/api/automations", "/api/reminders", "/api/meters");
    } catch (e) {
      setLocal((l) => {
        const n = { ...l };
        delete n[f.key];
        return n;
      });
      toast(e instanceof ApiError ? e.message : "Couldn't save that change.", "alert");
    } finally {
      setSaving("");
    }
  }

  return (
    <Page title="Automations" back="/more" tabs={false} grouped>
      {auto.loading ? (
        <Section>
          <Skeleton rows={4} />
        </Section>
      ) : auto.error || !auto.data ? (
        <ErrorState error={auto.error ?? { message: "Couldn't load automations." }} retry={auto.reload} />
      ) : (
        <>
          <Section footer="Each step runs on its own once it's switched on. Rent charges for the new month are created every morning at 6 AM.">
            <div className="card flow-hero">
              <div className="t-headline mb8">{t("Monthly rent cycle")}</div>
              <div className="flow mt8">
                {STEPS.map((s, i) => {
                  const lit = !s.flow || on(s.flow);
                  return (
                    <div key={s.title}>
                      {i > 0 && <div className={`flow-link ${lit ? "on" : ""}`} />}
                      <div className={`flow-step ${lit ? "" : "off"}`}>
                        <span className="icon-sq" style={{ background: s.bg }}>
                          <Icon name={s.icon} />
                        </span>
                        <span className="grow">
                          <span className="t-callout w6" style={{ display: "block" }}>
                            {t(s.title)}
                          </span>
                          <span className="t-foot c2" style={{ display: "block" }}>
                            {lit ? t(s.sub) : t("Switched off")}
                          </span>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </Section>

          <Section title="Workflows">
            <div className="list">
              {flows.map((f) => (
                <Toggle key={f.key} label={f.title} sub={f.sub} checked={f.enabled} onChange={(v) => save(f, { enabled: v })} />
              ))}
            </div>
          </Section>

          {flows.some((f) => f.key === "advance_rent" || (f.enabled && TUNABLE.has(f.key))) ? (
            <Section title="Workflow settings" footer="Open a workflow to fine-tune it. Each change saves as soon as you make it.">
              {flows.map((f) => {
                const busy = saving === f.key;
                if (f.key === "rent_reminders" && f.enabled) {
                  const before = f.config.daysBefore ?? 2;
                  const every = f.config.repeatEvery ?? 3;
                  return (
                    <Disclosure
                      key={f.key}
                      icon="chat"
                      tone="var(--brand-whatsapp)"
                      title="Reminder timing"
                      summary={t("{a} before the due date · every {b}", { a: dayCount(before), b: dayCount(every) })}
                    >
                      <div className="list">
                        <StepperRow
                          label="Start before due date"
                          value={before}
                          min={0}
                          max={10}
                          unit="day"
                          busy={busy}
                          onChange={(v) => save(f, { config: { daysBefore: v } })}
                        />
                        <StepperRow
                          label="Repeat every"
                          value={every}
                          min={1}
                          max={14}
                          unit="day"
                          busy={busy}
                          onChange={(v) => save(f, { config: { repeatEvery: v } })}
                        />
                      </div>
                      <p className="t-foot c2">{t("Tenants who tap “I have paid” are skipped while you confirm.")}</p>
                    </Disclosure>
                  );
                }
                if (f.key === "advance_rent") {
                  const ahead = f.config.maxMonthsAhead ?? 12;
                  return (
                    <Disclosure
                      key={f.key}
                      icon="calendar"
                      tone="var(--accent)"
                      title="Advance rent"
                      summary={f.enabled ? t("Up to {n} {value} ahead", { n: ahead, value: ahead === 1 ? t("month") : t("months") }) : t("Off")}
                    >
                      <div className="list">
                        <StepperRow
                          label="Pay ahead up to"
                          value={ahead}
                          min={1}
                          max={24}
                          unit="month"
                          busy={busy || !f.enabled}
                          onChange={(v) => save(f, { config: { maxMonthsAhead: v } })}
                        />
                      </div>
                      <p className="t-foot c2">
                        {f.enabled
                          ? t(
                              "Tenants can clear dues and pay up to {n} {value} ahead in one UPI transfer, never past the lease end. Each month gets its share and one receipt covers the lot.",
                              { n: ahead, value: ahead === 1 ? t("month") : t("months") },
                            )
                          : t("Tenants can still clear months that are due. You can always record money received ahead from a tenant's page.")}
                      </p>
                    </Disclosure>
                  );
                }
                if (f.key === "lease_alerts" && f.enabled) {
                  const steps = [
                    ["first", "First alert", 60],
                    ["second", "Second alert", 30],
                    ["last", "Last alert", 7],
                  ] as const;
                  return (
                    <Disclosure
                      key={f.key}
                      icon="key"
                      tone="var(--orange)"
                      title="Lease expiry alerts"
                      summary={t("{value} days before the end", { value: steps.map(([k, , d]) => f.config[k] ?? d).join(" · ") })}
                    >
                      <div className="list">
                        {steps.map(([k, label, d]) => (
                          <StepperRow
                            key={k}
                            label={label}
                            value={f.config[k] ?? d}
                            min={1}
                            max={180}
                            unit="day"
                            busy={busy}
                            onChange={(v) => save(f, { config: { [k]: v } })}
                          />
                        ))}
                      </div>
                      <p className="t-foot c2">
                        {t(
                          "You get an in-app and push alert this many days before each lease ends. A lease that runs past its end date keeps billing (holdover) and is flagged until you renew it or set a move-out.",
                        )}
                      </p>
                    </Disclosure>
                  );
                }
                if (f.key === "prorate" && f.enabled) {
                  const method = String(f.config.method ?? 0) as "0" | "1";
                  return (
                    <Disclosure
                      key={f.key}
                      icon="calendar"
                      tone="var(--purple)"
                      title="Pro-rating"
                      summary={t(method === "1" ? "30-day month" : "Days in the month")}
                    >
                      <Segmented
                        label="Count days by"
                        value={method}
                        onChange={(v) => save(f, { config: { method: Number(v) } })}
                        options={[
                          { value: "0", label: "Days in the month" },
                          { value: "1", label: "30-day month" },
                        ]}
                      />
                      <p className="t-foot c2">
                        {t("Applies to the move-in and move-out months created from now on. Months already billed keep their amount.")}
                      </p>
                    </Disclosure>
                  );
                }
                if (f.key === "late_fees" && f.enabled) return <LateFeeSettings key={f.key} f={f} busy={busy} save={(config) => save(f, { config })} />;
                return null;
              })}
            </Section>
          ) : null}

          {on("recurring_expenses") && (
            <Section>
              <div className="list icons">
                <Row
                  icon="calendar"
                  iconBg="var(--indigo)"
                  title="Recurring expenses"
                  sub="Society maintenance, taxes and other regular bills"
                  chevron
                  to="/more/recurring"
                />
              </div>
            </Section>
          )}

          {on("rent_reminders") && <ReminderQueue q={queue} />}

          <Section title="Recent activity" footer="Everything an automation does is logged here, so nothing happens silently.">
            {auto.data.runs.length ? (
              <>
                <div className="list">
                  {auto.data.runs.slice(0, RECENT).map((r) => (
                    <RunRow key={r.id} r={r} />
                  ))}
                </div>
                {auto.data.runs.length > RECENT && (
                  <Disclosure className="mt12" title="Older activity" summary={t("{n} more", { n: auto.data.runs.length - RECENT })}>
                    <div className="list">
                      {auto.data.runs.slice(RECENT).map((r) => (
                        <RunRow key={r.id} r={r} />
                      ))}
                    </div>
                  </Disclosure>
                )}
              </>
            ) : (
              <StateNote icon="clock">{t("Nothing has run yet. Activity shows up here after the next payment, reading or morning run.")}</StateNote>
            )}
          </Section>
        </>
      )}
    </Page>
  );
}

/** Flows that have extra options once they are switched on. */
const TUNABLE = new Set<FlowKey>(["rent_reminders", "lease_alerts", "prorate", "late_fees"]);
/** Recent runs shown before the rest collapse into "Older activity". */
const RECENT = 5;
const dayCount = (n: number) => (n === 1 ? tr("1 day") : tr("{n} days", { n }));

function RunRow({ r }: { r: AutomationsResponse["runs"][number] }) {
  const m = RUN[r.action] ?? { label: () => r.action, bg: "var(--label-2)" };
  return (
    <div className="row">
      <span className="run-dot" style={{ background: m.bg }} />
      <span className="grow">
        <span className="title" style={{ display: "block" }}>
          {m.label(r.entityId)}
        </span>
      </span>
      <span className="end">
        <span className="t-foot c2">{relTime(r.createdAt)}</span>
      </span>
    </div>
  );
}

function StepperRow({
  label,
  value,
  min,
  max,
  unit,
  busy,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  unit: string;
  busy: boolean;
  onChange: (v: number) => void;
}) {
  const t = useT();
  return (
    <div className="row">
      <span className="grow">
        <span className="title">{t(label)}</span>
      </span>
      <span className="end">
        <span className="stepper">
          <button type="button" aria-label={t("Fewer {unit}s", { unit: t(unit) })} disabled={busy || value <= min} onClick={() => onChange(value - 1)}>
            −
          </button>
          <b aria-live="polite">{value}</b>
          <button type="button" aria-label={t("More {unit}s", { unit: t(unit) })} disabled={busy || value >= max} onClick={() => onChange(value + 1)}>
            +
          </button>
        </span>
        <span className="t-sub c2" style={{ minWidth: 34 }}>
          {t(value === 1 ? unit : `${unit}s`)}
        </span>
      </span>
    </div>
  );
}

function ReminderQueue({ q }: { q: ReturnType<typeof useApi<RemindersResponse>> }) {
  const t = useT();
  const { me } = useAuth();
  const owner = me?.profile?.fullName || "Owner";
  const [sent, setSent] = useState<Set<number>>(new Set());
  const items = (q.data?.items ?? []).filter((i) => !sent.has(i.id));

  function mark(r: ReminderItem) {
    setSent((s) => new Set(s).add(r.id));
    api(`/api/charges/${r.id}/reminded`, { method: "POST" })
      .then(() => invalidate("/api/automations"))
      .catch(() =>
        setSent((s) => {
          const n = new Set(s);
          n.delete(r.id);
          return n;
        }),
      );
  }

  return (
    <Section
      title="Reminders to send"
      footer="Tap to open WhatsApp with the message filled in. A sent reminder comes back after the repeat gap if rent is still unpaid."
    >
      {q.loading ? (
        <Skeleton rows={2} />
      ) : q.error && !q.data ? (
        <InlineError text="Couldn't load reminders" error={q.error} retry={q.reload} />
      ) : items.length ? (
        <div className="list">
          {items.map((r) => (
            <Row
              key={r.id}
              avatar={r.tenantName}
              title={r.tenantName}
              sub={`${r.unitLabel} · ${monthLabel(r.month)} · ${rupees(r.balance)}`}
              end={
                <>
                  <span className={`pill ${r.overdue ? "red" : "orange"}`}>{r.reason}</span>
                  {r.tenantPhone ? (
                    <a
                      className="circle-btn plain wa"
                      href={whatsappLink(r.tenantPhone, (r.overdue ? reminderText : upcomingReminderText)(r, owner))}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("Send WhatsApp reminder to {tenantName}", {
                        tenantName: r.tenantName,
                      })}
                      onClick={() => mark(r)}
                    >
                      <I.chat />
                    </a>
                  ) : null}
                </>
              }
            />
          ))}
        </div>
      ) : (
        <StateNote tone="ok">{t("All caught up. No reminders due right now.")}</StateNote>
      )}
    </Section>
  );
}

function LateFeeSettings({ f, busy, save }: { f: Flow; busy: boolean; save: (config: Record<string, number>) => void }) {
  const t = useT();
  const mode = f.config.mode ?? 0;
  const [amount, setAmount] = useState(String(f.config.amount ?? 500));
  const [cap, setCap] = useState(String(f.config.cap ?? 0));
  const [err, setErr] = useState("");
  const read = (v: string, max: number, blank?: number) => parseAmount(v.replace(/%\s*$/, ""), { min: 0, max, blank });
  const amountMax = mode === 1 ? 100 : 100_000;
  const amountRead = read(amount, amountMax);
  const capRead = read(cap, 1_000_000, 0);
  const n = (v: string) => {
    const r = read(v, 1_000_000, 0);
    return r.ok ? r.value : 0;
  };
  const amountN = amountRead.ok ? amountRead.value : 0;
  const example = mode === 1 ? `${amountN}% of the month's rent` : mode === 2 ? `${rupees(amountN)} for every day late` : `${rupees(amountN)} once`;
  return (
    <Disclosure
      icon="rupee"
      tone="var(--red)"
      title="Late fee rule"
      summary={t("{example} after {value}", { example: t(example), value: dayCount(f.config.graceDays ?? 5) })}
    >
      <Segmented
        label="Fee type"
        value={String(mode) as "0" | "1" | "2"}
        onChange={(v) => {
          const m = Number(v);
          const next = m === 1 ? 2 : m === 2 ? 50 : 500;
          setAmount(String(next));
          save({ mode: m, amount: next });
        }}
        options={[
          { value: "0", label: "Flat" },
          { value: "1", label: "% of rent" },
          { value: "2", label: "Per day" },
        ]}
      />
      <div className="list mt12">
        <StepperRow label="Grace period" value={f.config.graceDays ?? 5} min={0} max={60} unit="day" busy={busy} onChange={(v) => save({ graceDays: v })} />
        <div
          onBlur={() => {
            if (!amountRead.ok) return setErr(amountRead.error);
            setErr("");
            if (amountRead.value !== f.config.amount) save({ amount: amountRead.value });
          }}
        >
          <Field
            label={mode === 1 ? t("Percent") : mode === 2 ? t("Per day") : t("Amount")}
            value={amount}
            onChange={setAmount}
            inputMode="numeric"
            prefix={mode === 1 ? "%" : "₹"}
          />
        </div>
        {mode !== 0 && (
          <div
            onBlur={() => {
              if (!capRead.ok) return setErr(capRead.error);
              setErr("");
              if (capRead.value !== f.config.cap) save({ cap: capRead.value });
            }}
          >
            <Field label="Cap per month" value={cap} onChange={setCap} inputMode="numeric" prefix="₹" placeholder="0 = no cap" />
          </div>
        )}
      </div>
      <FormError text={err} />
      <p className="t-foot c2">
        {t("Rent still unpaid {n} {value} after the due date gets {example}{value2}. Fees show separately on the month and can be waived.", {
          n: f.config.graceDays ?? 5,
          value: (f.config.graceDays ?? 5) === 1 ? t("day") : t("days"),
          example,
          value2: n(cap) && mode !== 0 ? `, up to ${rupees(n(cap))} a month` : "",
        })}
      </p>
    </Disclosure>
  );
}
