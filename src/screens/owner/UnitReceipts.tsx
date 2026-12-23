import { useEffect, useState } from "react";
import { parseAmount } from "../../../shared/validate";
import { api, ApiError, invalidate, useApi } from "../../lib/api";
import { haptic } from "../../lib/ui/perf";
import { dateLabel, firstName, rupees, todayISO } from "../../lib/format";
import type { UnitReceipt, UnitReceiptsResponse } from "../../lib/types";
import {
  Disclosure,
  Field,
  FormError,
  InlineError,
  Row,
  Section,
  Segmented,
  Sheet,
  Skeleton,
  Spinner,
  StateNote,
  useToast,
  useUnsavedChanges,
} from "../../components/kit";
import type { IconName } from "../../components/icons";
import { IconTile } from "../../components/ClayIcon";
import { useT } from "../../lib/i18n";

type Purpose = UnitReceipt["purpose"];
type Method = UnitReceipt["method"];

export const RECEIPT_PURPOSE: Record<Purpose, { label: string; icon: IconName; bg: string }> = {
  deposit: { label: "Deposit", icon: "wallet", bg: "var(--indigo)" },
  maintenance: { label: "Maintenance", icon: "wrench", bg: "var(--orange)" },
  other: { label: "Other", icon: "tag", bg: "var(--teal)" },
};

export const RECEIPT_METHOD: Record<Method, string> = { cash: "Cash", bank: "Bank transfer", upi: "UPI", cheque: "Cheque" };

const RECENT = 4;

export const unitReceiptsKey = (unitId: number) => `/api/units/${unitId}/receipts`;

export function UnitReceiptsSection({ unitId, unitLabel, tenantName }: { unitId: number; unitLabel: string; tenantName?: string }) {
  const t = useT();
  const { data, error, refreshError, loading, reload } = useApi<UnitReceiptsResponse>(unitReceiptsKey(unitId));
  const [recording, setRecording] = useState<{ purpose: Purpose; amount?: number } | null>(null);
  const [open, setOpen] = useState<UnitReceipt | null>(null);

  const add = (
    <button type="button" onClick={() => setRecording({ purpose: data?.deposit && data.deposit.left > 0 ? "deposit" : "maintenance" })} disabled={!data}>
      {t("Record")}
    </button>
  );

  if (loading)
    return (
      <Section title="Deposit & other payments">
        <Skeleton rows={2} avatar={false} />
      </Section>
    );
  if (error || !data)
    return (
      <Section title="Deposit & other payments">
        <InlineError text="Couldn't load deposit and other payments" error={error} retry={reload} />
      </Section>
    );

  const dep = data.deposit;
  const confirmed = data.receipts.filter((r) => r.status === "confirmed");
  const voided = data.receipts.filter((r) => r.status === "void");
  const recent = confirmed.slice(0, RECENT);
  const older = [...confirmed.slice(RECENT), ...voided];

  return (
    <Section title="Deposit & other payments" action={add} footer="Kept apart from rent, so these never change what's due each month.">
      {refreshError && <InlineError className="mb8" text="Couldn't refresh these payments" error={refreshError} retry={reload} />}

      {dep && (dep.agreed > 0 || dep.received > 0) && (
        <DepositMeter
          agreed={dep.agreed}
          received={dep.received}
          left={dep.left}
          onRecord={() => setRecording({ purpose: "deposit", amount: dep.left || undefined })}
        />
      )}

      {recent.length > 0 ? (
        <div className={`list${dep && (dep.agreed > 0 || dep.received > 0) ? " mt12" : ""}`}>
          {recent.map((r) => (
            <ReceiptRow key={r.id} r={r} onOpen={() => setOpen(r)} />
          ))}
        </div>
      ) : (
        !dep?.agreed && (
          <StateNote icon="wallet">
            {t("No deposit or maintenance recorded for {unit} yet.", {
              unit: unitLabel,
            })}
          </StateNote>
        )
      )}

      {older.length > 0 && (
        <Disclosure className="mt12" title="Earlier payments" summary={t("{n} more", { n: older.length })}>
          <div className="list">
            {older.map((r) => (
              <ReceiptRow key={r.id} r={r} onOpen={() => setOpen(r)} />
            ))}
          </div>
        </Disclosure>
      )}

      <RecordUnitReceiptSheet
        unitId={unitId}
        unitLabel={unitLabel}
        tenantName={tenantName}
        start={recording}
        refs={data.refs}
        depositLeft={dep?.left ?? 0}
        onClose={() => setRecording(null)}
      />
      <UnitReceiptSheet r={open} unitId={unitId} onClose={() => setOpen(null)} />
    </Section>
  );
}

function DepositMeter({ agreed, received, left, onRecord }: { agreed: number; received: number; left: number; onRecord: () => void }) {
  const t = useT();
  const pct = agreed > 0 ? Math.min(100, Math.round((received / agreed) * 100)) : 100;
  const full = left === 0;
  return (
    <div className="deposit-meter">
      <div className="deposit-meter-head">
        <span className="grow">
          <span className="deposit-meter-k">{t("Deposit received")}</span>
          <span className="deposit-meter-v num">
            {rupees(received)}
            {agreed > 0 && <small> {t("of {amount}", { amount: rupees(agreed) })}</small>}
          </span>
        </span>
        {full ? (
          <span className="pill green">{t("In full")}</span>
        ) : (
          <button type="button" className="btn sm tinted" onClick={onRecord}>
            {t("Record")}
          </button>
        )}
      </div>
      {agreed > 0 && (
        <div
          className={`deposit-meter-bar${full ? " is-full" : ""}`}
          role="progressbar"
          aria-label={t("Deposit received")}
          aria-valuemin={0}
          aria-valuemax={agreed}
          aria-valuenow={Math.min(received, agreed)}
          aria-valuetext={t("{a} of {b}", { a: rupees(received), b: rupees(agreed) })}
        >
          <i style={{ transform: `scaleX(${pct / 100})` }} />
        </div>
      )}
      <div className="deposit-meter-foot">
        {full
          ? received > agreed && agreed > 0
            ? t("{amount} more than agreed was received.", { amount: rupees(received - agreed) })
            : t("The agreed deposit has been received.")
          : t("{amount} still to collect.", { amount: rupees(left) })}
      </div>
    </div>
  );
}

function receiptSub(r: UnitReceipt, t: ReturnType<typeof useT>) {
  if (r.status === "void") return t("Voided{value}", { value: r.voidReason ? ` · ${r.voidReason}` : "" });
  return [t(RECEIPT_METHOD[r.method] ?? r.method), dateLabel(r.paidOn, true), r.utr && `Ref ${r.utr}`, r.note].filter(Boolean).join(" · ");
}

function ReceiptRow({ r, onOpen }: { r: UnitReceipt; onOpen: () => void }) {
  const t = useT();
  const p = RECEIPT_PURPOSE[r.purpose];
  const voided = r.status === "void";
  return (
    <Row
      className={voided ? "is-void" : ""}
      icon={p.icon}
      iconBg={voided ? "var(--label-3)" : p.bg}
      iconMuted={voided}
      title={t(p.label)}
      sub={receiptSub(r, t)}
      value={<span className={`num w6${voided ? " struck" : ""}`}>{rupees(r.amount)}</span>}
      chevron
      onClick={onOpen}
    />
  );
}

export function RecordUnitReceiptSheet({
  unitId,
  unitLabel,
  tenantName,
  start,
  refs,
  depositLeft,
  onClose,
  onRecorded,
  prefill,
}: {
  unitId: number;
  unitLabel: string;
  tenantName?: string;
  start: { purpose: Purpose; amount?: number } | null;
  refs?: UnitReceiptsResponse["refs"];
  depositLeft?: number;
  onClose: () => void;
  onRecorded?: (r: UnitReceipt) => void;
  prefill?: { method?: Method; paidOn?: string; utr?: string; note?: string; ref?: string; confirmDuplicate?: boolean };
}) {
  const t = useT();
  const toast = useToast();
  const [purpose, setPurpose] = useState<Purpose>("deposit");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<Method>("cash");
  const [paidOn, setPaidOn] = useState(todayISO());
  const [utr, setUtr] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [dupFor, setDupFor] = useState("");
  const open = !!start;

  useEffect(() => {
    if (!start) return;
    setPurpose(start.purpose);
    setAmount(start.amount ? String(start.amount) : start.purpose === "deposit" && depositLeft ? String(depositLeft) : "");
    setMethod(prefill?.method ?? "cash");
    setPaidOn(prefill?.paidOn ?? todayISO());
    setUtr(prefill?.utr ?? "");
    setNote(prefill?.note ?? "");
    setErr("");
    setDupFor("");
  }, [start]);

  useUnsavedChanges(open && (!!utr.trim() || !!note.trim()) && !prefill);

  function choosePurpose(p: Purpose) {
    setPurpose(p);
    if (p === "deposit" && !amount && depositLeft) setAmount(String(depositLeft));
    else if (p !== "deposit" && depositLeft && amount === String(depositLeft) && !start?.amount) setAmount("");
  }

  async function save() {
    if (busy) return;
    const parsed = parseAmount(amount);
    if (!parsed.ok) return setErr(parsed.error);
    if (!paidOn) return setErr("Pick the date it was received.");
    if (paidOn > todayISO()) return setErr("The payment date can't be in the future.");
    const key = method !== "cash" ? utr.trim() : "";
    setBusy(true);
    setErr("");
    try {
      const res = await api<{ receipt: UnitReceipt }>(`/api/units/${unitId}/receipts`, {
        body: {
          purpose,
          amount: parsed.value,
          method,
          paidOn,
          utr: method !== "cash" ? utr.trim() : "",
          note: note.trim(),
          ...(prefill?.ref ? { ref: prefill.ref } : refs ? { ref: refs[purpose] } : {}),
          ...((dupFor && dupFor === key) || prefill?.confirmDuplicate ? { confirmDuplicate: true } : {}),
        },
      });
      haptic("money");
      invalidate(unitReceiptsKey(unitId), "/api/backup/status", "/api/reports");
      toast(t("{amount} {purpose} recorded", { amount: rupees(parsed.value), purpose: t(RECEIPT_PURPOSE[purpose].label).toLowerCase() }), "checkCircle");
      onRecorded?.(res.receipt);
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === "duplicate_utr") {
        setDupFor(key);
        setErr(e.message);
      } else setErr(e instanceof ApiError ? e.message : "Couldn't record the payment. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const again = !!dupFor && dupFor === (method !== "cash" ? utr.trim() : "");
  const who = tenantName ? `${firstName(tenantName)} · ${unitLabel}` : unitLabel;

  return (
    <Sheet open={open} onClose={onClose} title="Record payment" onDone={save} doneLabel={again ? "Save anyway" : "Save"} busy={busy}>
      <Section title={who}>
        <Segmented
          label="Payment for"
          value={purpose}
          onChange={choosePurpose}
          options={[
            { value: "deposit", label: "Deposit" },
            { value: "maintenance", label: "Maintenance" },
            { value: "other", label: "Other" },
          ]}
        />
        <div className="list mt12">
          <Field label="Amount" value={amount} onChange={setAmount} inputMode="numeric" prefix="₹" placeholder="0" big autoFocus={!start?.amount} />
        </div>
        {purpose === "deposit" && depositLeft ? (
          <p className="pay-amount-left">{t("{amount} of the agreed deposit is still to collect.", { amount: rupees(depositLeft) })}</p>
        ) : null}
      </Section>
      <Section>
        <Segmented
          label="Paid by"
          value={method}
          onChange={setMethod}
          options={[
            { value: "cash", label: "Cash" },
            { value: "bank", label: "Bank" },
            { value: "upi", label: "UPI" },
            { value: "cheque", label: "Cheque" },
          ]}
        />
        <div className="list mt12">
          <Field label="Received on" type="date" value={paidOn} onChange={setPaidOn} />
          {method !== "cash" && (
            <Field
              label={method === "upi" ? "UTR" : method === "cheque" ? "Cheque no." : "Reference"}
              value={utr}
              onChange={setUtr}
              placeholder="Optional"
              maxLength={40}
            />
          )}
          <Field label="Note" value={note} onChange={setNote} placeholder="Optional" maxLength={200} />
        </div>
        <FormError text={err} />
      </Section>
      {refs && (
        <Section footer="Tenants who pay by UPI from a pOS QR or link carry this reference, so bank statement matching can find it.">
          <div className="list">
            <Row title="Payment reference" value={<span className="num">{refs[purpose]}</span>} />
          </div>
        </Section>
      )}
    </Sheet>
  );
}

function UnitReceiptSheet({ r, unitId, onClose }: { r: UnitReceipt | null; unitId: number; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setVoiding(false);
    setReason("");
    setErr("");
  }, [r?.id]);

  async function doVoid() {
    if (!r || busy) return;
    if (!reason.trim()) return setErr("Say why this payment is being voided.");
    setBusy(true);
    setErr("");
    try {
      await api(`/api/unit-receipts/${r.id}/void`, { body: { reason: reason.trim() } });
      invalidate(unitReceiptsKey(unitId), "/api/backup/status", "/api/reports");
      toast("Payment voided");
      onClose();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't void the payment. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const p = r ? RECEIPT_PURPOSE[r.purpose] : null;
  return (
    <Sheet open={!!r} onClose={onClose} title={p ? p.label : "Payment"}>
      {r && p && (
        <>
          <div className="center-text" style={{ padding: "4px 20px 18px" }}>
            <IconTile icon={p.icon} bg={r.status === "void" ? "var(--label-3)" : p.bg} muted={r.status === "void"} className="receipt-hero-ic" />
            <div className={`amount-lg mt12${r.status === "void" ? " struck" : ""}`}>{rupees(r.amount)}</div>
            <div className="t-sub c2 mt8">{r.status === "void" ? t("Voided") : t("Received {date}", { date: dateLabel(r.paidOn, true) })}</div>
          </div>
          <Section>
            <div className="list">
              <Row title="Paid by" value={t(RECEIPT_METHOD[r.method] ?? r.method)} />
              <Row title="Received on" value={dateLabel(r.paidOn, true)} />
              {r.utr && (
                <Row title={r.method === "upi" ? "UTR" : r.method === "cheque" ? "Cheque no." : "Reference"} value={<span className="num">{r.utr}</span>} />
              )}
              {r.ref && <Row title="Payment reference" value={<span className="num">{r.ref}</span>} />}
              {r.note && <Row title="Note" sub={r.note} />}
              {r.status === "void" && <Row title="Voided" sub={[r.voidedAt && dateLabel(r.voidedAt, true), r.voidReason].filter(Boolean).join(" · ")} />}
            </div>
          </Section>
          {r.status === "confirmed" && (
            <Section footer="Voiding keeps the record in history but stops it counting toward the deposit.">
              {voiding && (
                <div className="list mb8">
                  <Field label="Reason" value={reason} onChange={setReason} placeholder="Entered twice, wrong unit…" maxLength={200} autoFocus />
                </div>
              )}
              <FormError text={err} />
              <button className="btn danger" onClick={() => (voiding ? void doVoid() : setVoiding(true))} disabled={busy} aria-busy={busy || undefined}>
                {busy ? <Spinner /> : voiding ? t("Void payment") : t("Void…")}
              </button>
            </Section>
          )}
        </>
      )}
    </Sheet>
  );
}
