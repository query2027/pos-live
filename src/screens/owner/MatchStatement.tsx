import { useMemo, useRef, useState } from "react";
import { api, ApiError, useApi } from "../../lib/api";
import { haptic } from "../../lib/ui/perf";
import { dateLabel, monthLabel, rupees, todayISO } from "../../lib/format";
import type { StatementMatchLine, StatementTarget, UnitReceipt, WorkspaceResponse } from "../../lib/types";
import { Empty, FormError, NavButton, Page, Row, Section, Segmented, Spinner, StateNote, useSubmit, useToast, useUnsavedChanges } from "../../components/kit";
import { I } from "../../components/icons";
import { refreshRent } from "./ChargeSheet";
import { RECEIPT_PURPOSE, RecordUnitReceiptSheet } from "./UnitReceipts";
import { useT } from "../../lib/i18n";
import "../../styles/owner.css";

type Result = { columns: boolean; lines: StatementMatchLine[] };
type Filter = "match" | "other" | "done";
type LineState = { busy?: boolean; done?: "recorded" | "skipped"; error?: string; dup?: boolean; pick?: string; force?: boolean };

const MAX_CHARS = 600_000;

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const paidOnOf = (l: StatementMatchLine) => (l.date && l.date <= todayISO() ? l.date : todayISO());

function targetTitle(tg: StatementTarget, t: ReturnType<typeof useT>): string {
  if (tg.type === "charge") return t("Rent for {month}", { month: monthLabel(tg.month, true) });
  if (tg.type === "tenancy") return t("Rent · oldest months first");
  return t(RECEIPT_PURPOSE[tg.purpose].label);
}
function targetWho(tg: StatementTarget): string {
  return [tg.tenantName, tg.unitLabel, tg.propertyName].filter(Boolean).join(" · ");
}

export default function MatchStatement() {
  const t = useT();
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const [fileErr, setFileErr] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [filter, setFilter] = useState<Filter>("match");
  const [state, setState] = useState<Record<number, LineState>>({});
  const file = useRef<HTMLInputElement>(null);
  const read = useSubmit(async (src: string) => {
    const r = await api<Result>("/api/payments/match-statement", { body: { text: src } });
    setResult(r);
    setState({});
    const toRecord = r.lines.filter((l) => l.target && !l.recordedOn).length;
    setFilter(toRecord ? "match" : r.lines.some((l) => !l.target) ? "other" : "done");
  }, "Couldn't read that statement.");

  useUnsavedChanges(!result && text.trim().length > 0);

  async function pick(f: File | undefined) {
    if (file.current) file.current.value = "";
    if (!f) return;
    setFileErr("");
    if (/\.(xlsx?|pdf)$/i.test(f.name)) return setFileErr("Save the statement as CSV from your bank or Excel, then choose that file.");
    if (f.size > MAX_CHARS * 2) return setFileErr("That file is too big. Export a shorter date range.");
    try {
      const body = await f.text();
      setText(body);
      setFileName(f.name);
    } catch {
      setFileErr("Couldn't open that file.");
    }
  }

  function startOver() {
    setResult(null);
    setState({});
    setText("");
    setFileName("");
  }

  if (!result)
    return (
      <Page title="Match bank statement" back="/more" tabs={false} grouped>
        <Section footer="Only money received is read. Nothing is recorded until you tap Record on a line.">
          <StateNote icon="bank">
            {t("Every pOS UPI note carries a short payment reference. Paste your bank statement and each credit is matched to its rent month, tenant or unit.")}
          </StateNote>
        </Section>
        <Section title="Statement">
          <div className="list">
            <div className="field stack">
              <label htmlFor="stmt-text">{t("Paste rows or credit SMS")}</label>
              <textarea
                id="stmt-text"
                className="stmt-text"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setFileName("");
                }}
                placeholder={t("Date, narration, amount… copied from net banking, a passbook app or SMS")}
                spellCheck={false}
                rows={6}
              />
            </div>
            <Row
              icon="download"
              iconBg="var(--teal)"
              title={fileName ? fileName : "Choose a CSV file"}
              sub={fileName ? t("{n} characters read", { n: text.length.toLocaleString("en-IN") }) : "Statement export from your bank (.csv or .txt)"}
              onClick={() => file.current?.click()}
              chevron
            />
          </div>
          <input
            ref={file}
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values"
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => void pick(e.target.files?.[0])}
          />
          <FormError text={fileErr || read.error} />
          <button className="btn mt12" onClick={() => void read.run(text)} disabled={!text.trim() || read.busy} aria-busy={read.busy || undefined}>
            {read.busy ? <Spinner /> : t("Read statement")}
          </button>
        </Section>
      </Page>
    );

  const done = (l: StatementMatchLine) => !!state[l.row]?.done;
  const groups: Record<Filter, StatementMatchLine[]> = { match: [], other: [], done: [] };
  for (const l of result.lines) {
    if (done(l) || l.recordedOn) groups.done.push(l);
    else if (l.target) groups.match.push(l);
    else groups.other.push(l);
  }
  const shown = groups[filter];
  const total = result.lines.reduce((s, l) => s + l.amount, 0);
  const update = (row: number, patch: Partial<LineState>) => setState((s) => ({ ...s, [row]: { ...s[row], ...patch } }));

  return (
    <Page
      title="Match bank statement"
      back="/more"
      tabs={false}
      grouped
      right={<NavButton icon="refresh" label="Read another statement" onClick={startOver} />}
    >
      <Section>
        <div className="stmt-summary">
          <div className="stat">
            <div className="k">{t("Credits found")}</div>
            <div className="v num">{result.lines.length}</div>
          </div>
          <div className="stat">
            <div className="k">{t("Received")}</div>
            <div className="v num">{rupees(total)}</div>
          </div>
        </div>
        {!result.columns && result.lines.length > 0 && (
          <StateNote icon="info">{t("No header row was found, so each line was read on its own. Check dates and amounts before recording.")}</StateNote>
        )}
      </Section>

      {result.lines.length === 0 ? (
        <Section>
          <Empty
            icon="bank"
            art="statement"
            title="No money received found"
            text="Only credits are read. Check that the statement has amounts in a Deposit or Credit column, or paste the credit SMS."
            action={
              <button className="btn tinted auto" onClick={startOver}>
                {t("Try another statement")}
              </button>
            }
          />
        </Section>
      ) : (
        <>
          <Section>
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "match", label: t("Matched · {n}", { n: groups.match.length }) },
                { value: "other", label: t("Unmatched · {n}", { n: groups.other.length }) },
                { value: "done", label: t("Done · {n}", { n: groups.done.length }) },
              ]}
            />
          </Section>
          <Section
            footer={
              filter === "match"
                ? "Matched by the payment reference in the narration. Rent is recorded against the named month or the oldest unpaid months."
                : filter === "other"
                  ? "These credits have no pOS reference. Choose what each one was for, or skip it."
                  : "Recorded now, already in pOS (same UTR), or skipped."
            }
          >
            {shown.length ? (
              <div className="stmt-lines">
                {shown.map((l) => (
                  <MatchLine key={l.row} l={l} s={state[l.row] ?? {}} update={(p) => update(l.row, p)} />
                ))}
              </div>
            ) : (
              <StateNote tone={filter === "match" ? "ok" : undefined}>
                {filter === "match"
                  ? t("Nothing left to record from matched lines.")
                  : filter === "other"
                    ? t("Every credit had a pOS reference.")
                    : t("Nothing recorded from this statement yet.")}
              </StateNote>
            )}
          </Section>
        </>
      )}
    </Page>
  );
}

function MatchLine({ l, s, update }: { l: StatementMatchLine; s: LineState; update: (p: Partial<LineState>) => void }) {
  const t = useT();
  const toast = useToast();
  const [unitSheet, setUnitSheet] = useState<{
    unitId: number;
    unitLabel: string;
    tenantName: string;
    start: { purpose: UnitReceipt["purpose"]; amount: number };
  } | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const openUnit = (unitId: number, unitLabel: string, tenantName: string, purpose: UnitReceipt["purpose"]) => {
    setUnitSheet({ unitId, unitLabel, tenantName, start: { purpose, amount: l.amount } });
    setSheetOpen(true);
  };
  const [key] = useState(newKey);
  const ws = useApi<WorkspaceResponse>(!l.target && !s.done ? "/api/workspace" : null);
  const tg = l.target;

  const options = useMemo(() => {
    const rent: { value: string; label: string }[] = [];
    const other: { value: string; label: string }[] = [];
    for (const p of ws.data?.properties ?? [])
      for (const u of p.units) {
        if (u.tenancy) rent.push({ value: `t:${u.tenancy.id}`, label: `${u.tenancy.tenantName} · ${u.label} · ${p.name}` });
        for (const purpose of ["deposit", "maintenance", "other"] as const)
          other.push({ value: `u:${u.id}:${purpose}`, label: `${t(RECEIPT_PURPOSE[purpose].label)} · ${u.label} · ${p.name}` });
      }
    return { rent, other };
  }, [ws.data, t]);

  const over = tg?.type === "charge" && l.amount > tg.due ? l.amount - tg.due : 0;
  const recordAmount = tg?.type === "charge" ? Math.min(l.amount, tg.due) : l.amount;
  const paid = tg?.type === "charge" && tg.due === 0;
  const common = { method: l.method, paidOn: paidOnOf(l), utr: l.utr, note: t("From bank statement") };

  async function record() {
    if (s.busy) return;
    const choice = s.pick ?? "";
    const target = tg ?? (choice.startsWith("t:") ? ({ type: "tenancy", tenancyId: Number(choice.slice(2)) } as const) : null);
    if (!tg && choice.startsWith("u:")) {
      const [, id, purpose] = choice.split(":");
      const u = ws.data?.properties.flatMap((p) => p.units).find((x) => x.id === Number(id));
      if (!u) return update({ error: "Choose what this payment was for." });
      return openUnit(u.id, u.label, u.tenancy?.tenantName ?? "", purpose as UnitReceipt["purpose"]);
    }
    if (target?.type === "unit") return openUnit(target.unitId, target.unitLabel, target.tenantName, target.purpose);
    if (!target) return update({ error: "Choose what this payment was for." });
    update({ busy: true, error: "" });
    try {
      const extra = s.dup ? { confirmDuplicate: true } : {};
      if (target.type === "charge") await api(`/api/charges/${target.chargeId}/payments`, { body: { ...common, amount: recordAmount, ...extra } });
      else await api(`/api/tenancies/${target.tenancyId}/payments`, { body: { ...common, amount: l.amount, clientKey: key, ...extra } });
      haptic("money");
      refreshRent();
      toast(t("{amount} recorded", { amount: rupees(target.type === "charge" ? recordAmount : l.amount) }), "checkCircle");
      update({ busy: false, done: "recorded", dup: false });
    } catch (e) {
      const dup = e instanceof ApiError && e.code === "duplicate_utr";
      update({ busy: false, dup, error: e instanceof ApiError ? e.message : "Couldn't record this payment. Try again." });
    }
  }

  const doneLabel =
    s.done === "recorded"
      ? t("Recorded")
      : s.done === "skipped"
        ? t("Skipped")
        : l.recordedOn && !s.force
          ? t("Already in pOS · {date}", { date: dateLabel(l.recordedOn, true) })
          : "";

  return (
    <article className={`stmt-line${doneLabel ? " is-done" : ""}`}>
      <div className="stmt-line-head">
        <span className="grow">
          <span className="stmt-amount num">{rupees(l.amount)}</span>
          <span className="stmt-meta">
            {[l.date ? dateLabel(l.date, true) : t("No date"), l.method === "upi" ? "UPI" : t("Bank"), l.utr && `UTR ${l.utr}`].filter(Boolean).join(" · ")}
          </span>
        </span>
        {l.ref && <span className="pill blue num">{l.ref}</span>}
      </div>
      {l.text && <p className="stmt-text-line">{l.text}</p>}

      {tg ? (
        <div className="stmt-target">
          <span className="icon-sq" style={{ background: tg.type === "unit" ? RECEIPT_PURPOSE[tg.purpose].bg : "var(--green)" }}>
            <I.rupee />
          </span>
          <span className="grow">
            <b>{targetTitle(tg, t)}</b>
            <small>{targetWho(tg) || t("Unit")}</small>
            {tg.type !== "unit" && (
              <small className={tg.due ? "" : "c-green"}>
                {tg.due
                  ? tg.type === "tenancy"
                    ? t("{amount} due over {n} months", { amount: rupees(tg.due), n: tg.months })
                    : t("{amount} due", { amount: rupees(tg.due) })
                  : t("Nothing due")}
              </small>
            )}
          </span>
        </div>
      ) : l.unknownRef ? (
        <StateNote tone="warn">
          {t("Reference {ref} doesn't match anything in pOS. It may belong to a deleted unit or a mistyped note.", { ref: l.ref })}
        </StateNote>
      ) : null}

      {!tg && !doneLabel && (
        <div className="list mt8">
          <div className="field">
            <label htmlFor={`stmt-pick-${l.row}`}>{t("For")}</label>
            <select id={`stmt-pick-${l.row}`} value={s.pick ?? ""} onChange={(e) => update({ pick: e.target.value, error: "" })} disabled={ws.loading}>
              <option value="">{ws.loading ? t("Loading…") : t("Choose…")}</option>
              {options.rent.length > 0 && (
                <optgroup label={t("Rent")}>
                  {options.rent.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label={t("Deposit, maintenance, other")}>
                {options.other.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>
      )}

      {over > 0 && !s.done && (
        <p className="pay-amount-left">
          {t("{extra} more than is due. {amount} is recorded for this month; record the rest from the tenant's page.", {
            extra: rupees(over),
            amount: rupees(recordAmount),
          })}
        </p>
      )}
      <FormError text={s.error ?? ""} />

      {doneLabel ? (
        <div className="stmt-done">
          <I.checkCircle aria-hidden="true" /> {doneLabel}
          {s.done === "skipped" && (
            <button type="button" className="btn sm gray auto" onClick={() => update({ done: undefined })}>
              {t("Undo")}
            </button>
          )}
          {l.recordedOn && !s.done && (
            <button type="button" className="btn sm gray auto" onClick={() => update({ force: true, dup: true, error: "" })}>
              {t("Record anyway")}
            </button>
          )}
        </div>
      ) : (
        <div className="btn-row mt12">
          <button type="button" className="btn gray" onClick={() => update({ done: "skipped", error: "" })} disabled={s.busy}>
            {t("Skip")}
          </button>
          <button type="button" className="btn" onClick={() => void record()} disabled={s.busy || paid || (!tg && !s.pick)} aria-busy={s.busy || undefined}>
            {s.busy ? <Spinner /> : s.dup ? t("Record anyway") : paid ? t("Already paid") : t("Record {amount}", { amount: rupees(recordAmount) })}
          </button>
        </div>
      )}

      {unitSheet && (
        <RecordUnitReceiptSheet
          unitId={unitSheet.unitId}
          unitLabel={unitSheet.unitLabel}
          tenantName={unitSheet.tenantName}
          start={sheetOpen ? unitSheet.start : null}
          prefill={{ ...common, ref: l.ref || undefined, confirmDuplicate: s.dup }}
          onClose={() => setSheetOpen(false)}
          onRecorded={() => update({ done: "recorded", error: "" })}
        />
      )}
    </article>
  );
}
