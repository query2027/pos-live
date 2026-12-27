import { useCallback, useState } from "react";
import { api, ApiError, invalidate, sharePdf } from "../../lib/api";
import { features } from "../../lib/features";
import { dateLabel, firstName, monthLabel, rupees } from "../../lib/format";
import { haptic } from "../../lib/ui/perf";
import type { LedgerRow, Payment } from "../../lib/types";
import { Avatar, Spinner, useToast, ProofChip } from "../../components/kit";
import { I } from "../../components/icons";
import { METHOD } from "../tenant/History";
import { refreshRent } from "./ChargeSheet";
import "../../styles/owner.css";
import { tr, useT } from "../../lib/i18n";

export async function shareReceipt(paymentId: number): Promise<"shared" | "downloaded" | "cancelled"> {
  const r = await api<{ number: string; created: boolean }>(`/api/payments/${paymentId}/receipt`, { method: "POST" });
  if (r.created) invalidate("/api/receipts");
  return sharePdf(`/api/payments/${paymentId}/receipt.json`, `${r.number}.pdf`, `Rent receipt ${r.number}`);
}

export const pendingOf = (r: Pick<LedgerRow, "payments">) => r.payments.filter((p) => p.status === "pending");

export function usePaymentDecisions() {
  const toast = useToast();
  const [busy, setBusy] = useState<string>("");

  const offerReceipt = useCallback(
    (paymentId: number) =>
      features.receipts
        ? {
            label: "Share receipt",
            run: () =>
              void shareReceipt(paymentId)
                .then((res) => res === "downloaded" && toast("Receipt downloaded", "receipt"))
                .catch((e) => toast(e instanceof ApiError ? e.message : "Couldn't prepare the receipt.", "alert")),
          }
        : undefined,
    [toast],
  );

  const confirm = useCallback(
    async (p: Pick<Payment, "id" | "amount"> & Pick<Partial<Payment>, "batch">, who: string, opts: { quiet?: boolean; settle?: boolean } = {}) => {
      setBusy(`ok${p.id}`);
      try {
        await api(`/api/payments/${p.id}/confirm`, { method: "POST" });
        if (!opts.quiet) {
          haptic("money");
          if (opts.settle) setTimeout(refreshRent, 900);
          else refreshRent();
          const b = p.batch && p.batch.months > 1 ? p.batch : null;
          const done = tr("{amount} from {name} confirmed", { amount: rupees(b ? b.amount : p.amount), name: firstName(who) });
          toast(b ? `${done} · ${tr("{n} months", { n: b.months })}` : done, "checkCircle", offerReceipt(p.id));
        }
        return true;
      } catch (e) {
        if (!opts.quiet) {
          haptic("warn");
          toast(e instanceof ApiError ? e.message : "Couldn't confirm that payment.", "alert");
        }
        return false;
      } finally {
        setBusy("");
      }
    },
    [toast, offerReceipt],
  );

  const reject = useCallback(
    async (p: Pick<Payment, "id">, opts: { settle?: boolean } = {}) => {
      setBusy(`rej${p.id}`);
      try {
        await api(`/api/payments/${p.id}/reject`, { method: "POST" });
        haptic("warn");
        if (opts.settle) setTimeout(refreshRent, 900);
        else refreshRent();
        toast("Marked as not received");
        return true;
      } catch (e) {
        toast(e instanceof ApiError ? e.message : "That didn't work. Please try again.", "alert");
        return false;
      } finally {
        setBusy("");
      }
    },
    [toast],
  );

  const confirmMany = useCallback(
    async (
      items: {
        payment: Pick<Payment, "id" | "amount"> & Pick<Partial<Payment>, "batch">;
        who: string;
      }[],
    ) => {
      setBusy("many");
      const seen = new Set<number>();
      const unique = items.filter((it) => {
        const id = it.payment.batch?.id;
        if (id == null) return true;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
      });
      let ok = 0,
        total = 0;
      for (const it of unique) {
        if (await confirm(it.payment, it.who, { quiet: true })) {
          ok++;
          total += it.payment.batch?.amount ?? it.payment.amount;
        }
      }
      setBusy("");
      refreshRent();
      if (ok) haptic("money");
      else haptic("warn");
      toast(
        ok === unique.length
          ? `${ok === 1 ? tr("1 payment confirmed") : tr("{n} payments confirmed", { n: ok })} · ${rupees(total)}`
          : tr("{ok} of {n} confirmed. Open the others to check them.", { ok, n: unique.length }),
        ok ? "checkCircle" : "alert",
      );
      return ok;
    },
    [confirm, toast],
  );

  return { busy, confirm, reject, confirmMany };
}

export function AwaitingCard({
  row,
  onOpen,
  showMonth = true,
  selectable,
  selected,
  onSelect,
}: {
  row: LedgerRow;
  onOpen: () => void;
  showMonth?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onSelect?: () => void;
}) {
  const t = useT();
  const { busy, confirm, reject } = usePaymentDecisions();
  const pending = pendingOf(row);
  const p = pending[0];
  const [done, setDone] = useState<"" | "ok" | "no">("");
  if (!p) return null;
  const method = METHOD[p.method]?.label ?? p.method;
  const claimed = p.amount;
  const partial = claimed < row.balance;

  return (
    <div className={`await-card ${done ? `is-${done}` : ""} ${selected ? "is-selected" : ""}`}>
      <div className="await-top">
        {selectable ? (
          <button
            type="button"
            className="select-box"
            role="checkbox"
            aria-checked={!!selected}
            aria-label={t("Select {tenantName}", {
              tenantName: row.tenantName,
            })}
            onClick={() => {
              haptic();
              onSelect?.();
            }}
          >
            {selected && <I.check />}
          </button>
        ) : (
          <Avatar name={row.tenantName} tenantId={row.tenantId} />
        )}
        <button type="button" className="await-who" onClick={onOpen}>
          <span className="title">{row.tenantName}</span>
          <span className="sub">
            {row.unitLabel}
            {showMonth ? t(" · {value} rent", { value: monthLabel(row.month) }) : ""}
          </span>
        </button>
        <span className="await-tag">
          <I.clock /> {t("Tenant says paid")}
        </span>
      </div>

      <div className="await-amount-row">
        <div className="await-amount">
          <span className="money">{rupees(claimed)}</span>
          <span className="t-sub c2">
            {method} · {dateLabel(p.paidOn)}
            {partial
              ? t(" · {amount} still due after this", {
                  amount: rupees(row.balance - claimed),
                })
              : ""}
          </span>
        </div>
        <ProofChip url={p.proofUrl} />
      </div>

      <div className={`utr-box ${p.utr ? "has-utr" : ""}`}>
        {p.utr ? (
          <>
            {t("Match UTR")} <b className="num">{p.utr}</b> {t("in your bank app")}
          </>
        ) : (
          <>
            {t("No UTR given. Look for {amount} in your bank or UPI app.", {
              amount: rupees(p.amount),
            })}
          </>
        )}
      </div>

      {p.duplicateUtrOn && (
        <div className="utr-dup" role="note">
          <I.alert />
          <span>
            {t("This UTR was already used for a payment on {date}. It may be a duplicate.", {
              date: dateLabel(p.duplicateUtrOn),
            })}
          </span>
        </div>
      )}

      {done ? (
        <div className={`await-done ${done}`} role="status">
          {done === "ok" ? (
            <>
              <span className="await-tick">
                <I.check />
              </span>
              {t("Confirmed · added to the ledger")}
            </>
          ) : (
            <>{t("Marked as not received")}</>
          )}
        </div>
      ) : (
        <div className="await-actions">
          <button className="btn gray md" disabled={!!busy} onClick={() => reject(p, { settle: true }).then((ok) => ok && setDone("no"))}>
            {busy === `rej${p.id}` ? <Spinner /> : t("Not received")}
          </button>
          <button className="btn gray md icon-only" aria-label={t("Details")} disabled={!!busy} onClick={onOpen}>
            <I.more />
          </button>
          <button
            className="btn green md grow-2"
            disabled={!!busy}
            onClick={() => confirm(p, row.tenantName, { settle: true }).then((ok) => ok && setDone("ok"))}
          >
            {busy === `ok${p.id}` ? (
              <Spinner />
            ) : (
              <>
                <I.check /> {t("Confirm")}
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
}
