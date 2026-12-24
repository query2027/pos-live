import { useEffect, useRef, useState } from "react";
import { api, ApiError, invalidate } from "../../lib/api";
import { dateLabel, daysFromToday, firstName, monthLabel, rupees } from "../../lib/format";
import { rentUpiNote, upiLink, whatsappLink } from "../../lib/links";
import { payRef } from "../../../shared/payRef.ts";
import { haptic } from "../../lib/ui/perf";
import { payFeedback } from "../../lib/ui/payFeedback.ts";
import { proofDetails, scanProof, type ScannedProof } from "../../lib/proof";
import type { LedgerRow, TenantHome } from "../../lib/types";
import { Field, FormError, Section, Sheet, Spinner, StatusPill, useToast, useUnsavedChanges } from "../../components/kit";
import { PayAmountPicker, type PayChoice } from "../../components/PayAmountPicker";
import { UpiPay } from "../../components/UpiPay";
import { I } from "../../components/icons";
import "../../styles/tenant.css";
import { useT } from "../../lib/i18n";
import { fitText } from "../../lib/ui/fit";

const UPI_KEY = "pos.upiOpened";
const UPI_WINDOW_MS = 30 * 60_000;
export function readUpiReturn(): number | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(UPI_KEY) ?? "null") as {
      id: number;
      at: number;
    } | null;
    return v && Date.now() - v.at < UPI_WINDOW_MS ? v.id : null;
  } catch {
    return null;
  }
}
function rememberUpi(id: number | null) {
  try {
    if (id) sessionStorage.setItem(UPI_KEY, JSON.stringify({ id, at: Date.now() }));
    else sessionStorage.removeItem(UPI_KEY);
  } catch {}
}

type Step = "pay" | "confirm" | "sent";

export function PaySheet({
  charge,
  payee,
  onClose,
  returned = false,
  tenantName = "",
  onSeveral,
}: {
  charge: LedgerRow | null;
  payee: TenantHome["payee"];
  onClose: () => void;
  returned?: boolean;
  tenantName?: string;
  onSeveral?: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [step, setStep] = useState<Step>("pay");
  const [utr, setUtr] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useUnsavedChanges(!!charge && !!utr.trim());
  const [opened, setOpened] = useState(false);
  const [back, setBack] = useState(false);
  const [other, setOther] = useState(false);
  const [sent, setSent] = useState<{ amount: number; utr: string } | null>(null);
  const [proof, setProof] = useState<ScannedProof | null>(null);
  const [reading, setReading] = useState(false);
  const [choice, setChoice] = useState<PayChoice>({ kind: "full", amount: charge?.balance ?? 0 });
  const proofInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (charge) {
      setStep("pay");
      setUtr("");
      setErr("");
      setOpened(returned);
      setBack(returned);
      setOther(false);
      setSent(null);
      setProof(null);
      setChoice({ kind: "full", amount: charge.balance });
    }
  }, [charge?.id]);

  useEffect(() => {
    if (!charge || !opened) return;
    const onVis = () => {
      if (document.visibilityState === "visible") setBack(true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [charge, opened]);

  const c = charge;
  const ownerFirst = payee.name ? firstName(payee.name) : t("the owner");
  const note = c ? rentUpiNote(c.month, c.unitLabel) : "";
  const ref = c ? payRef("R", c.id) : "";
  const payNow = c ? Math.min(c.balance, Math.max(0, choice.kind === "full" ? c.balance : choice.amount)) : 0;
  const amountProblem = !c
    ? ""
    : payNow < 1
      ? "Enter the amount you're paying."
      : choice.kind !== "full" && choice.amount > c.balance
        ? t("The most you can pay for this month is {amount}.", { amount: rupees(c.balance) })
        : "";
  const link =
    c && payee.upiId && payNow > 0
      ? upiLink({
          upiId: payee.upiId,
          name: payee.name || "Owner",
          amount: payNow,
          note,
          ref,
        })
      : "";
  const awaiting = !!c && c.pending > 0 && step !== "sent";

  async function markPaid() {
    if (!c) return;
    const clean = utr.replace(/\s/g, "");
    if (clean && !/^[A-Za-z0-9]{6,22}$/.test(clean)) return setErr("The UTR is usually a 12-digit number. Check it, or leave it blank.");
    if (amountProblem) return setErr(amountProblem);
    setErr("");
    setBusy(true);
    try {
      const r = await api<{ ok: true; paymentId: number; status?: string }>(`/api/charges/${c.id}/payments`, {
        body: {
          utr: clean,
          amount: payNow,
          note: other ? "Paid by cash or bank transfer" : payee.upiId ? "" : "Paid to owner directly",
          ...(proof
            ? {
                proofKey: proof.key,
                proofDetails: proofDetails(proof.scan.read),
              }
            : {}),
        },
      });
      haptic(payFeedback(r.status));
      rememberUpi(null);
      invalidate("/api/tenant");
      setSent({ amount: payNow, utr: clean });
      setStep("sent");
    } catch (e) {
      haptic("warn");
      setErr(e instanceof ApiError ? e.message : "Couldn't send that. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function addProof(file: File | null | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast(t("Choose a picture (screenshot or photo)"), "alert");
    setReading(true);
    setErr("");
    try {
      const p = await scanProof(file);
      setProof(p);
      const r = p.scan.read;
      if (r.utr && !utr.trim()) setUtr(r.utr.slice(0, 22));
      if (r.status === "failed") setErr("This screenshot shows a failed payment. Check your payment app before sending.");
      else if (r.amount && c && r.amount !== payNow)
        toast(
          t("The screenshot shows {amount}. Your owner will see it.", {
            amount: rupees(r.amount),
          }),
          "alert",
        );
      haptic(r.utr ? "success" : "tap");
    } catch (e) {
      haptic("warn");
      toast(e instanceof ApiError ? e.message : t("Couldn't read that picture. Try again."), "alert");
    } finally {
      setReading(false);
    }
  }

  const close = () => {
    if (step === "sent") rememberUpi(null);
    onClose();
  };

  const messageOwner = (amount: number, utrRef: string) =>
    payee.phone
      ? whatsappLink(
          payee.phone,
          `Hi ${ownerFirst}, I've paid ${rupees(amount)} rent for ${c?.unitLabel ?? "my unit"} (${c ? monthLabel(c.month, true, "en") : ""})${utrRef ? `, UTR ${utrRef}` : ""}${ref ? `, ref ${ref}` : ""}. I've marked it in pOS. Thank you! – ${tenantName || "your tenant"}`,
        )
      : "";

  return (
    <Sheet open={!!charge} onClose={close} title={step === "pay" ? t("Pay rent") : step === "confirm" ? t("I have paid") : t("Sent")}>
      {c && step === "sent" && sent ? (
        <SentState amount={sent.amount} owner={ownerFirst} waLink={messageOwner(sent.amount, sent.utr)} onDone={close} />
      ) : (
        c && (
          <>
            <Section>
              <div className={`hero wallet-hero ${c.overdue ? "is-overdue" : ""}`}>
                <div className="between">
                  <span className="t-sub w6 due-k">
                    {monthLabel(c.month, true)} · {c.unitLabel}
                  </span>
                  <StatusPill status={c.status} />
                </div>
                <div className="amount mt8 money" style={fitText(rupees(c.balance))}>
                  {rupees(c.balance)}
                </div>
              </div>
            </Section>

            <Section>
              <Breakdown c={c} />
            </Section>

            {awaiting ? (
              <Section>
                <div className="banner purple">
                  <I.clock />
                  <div className="grow">
                    <b>{t("Waiting for confirmation")}</b>
                    <span>
                      {t("You told {value} you paid {amount}. They'll confirm it soon.", {
                        value: payee.name || t("the owner"),
                        amount: rupees(c.pending),
                      })}
                    </span>
                  </div>
                </div>
              </Section>
            ) : step === "pay" ? (
              <>
                {back && payee.upiId && (
                  <Section>
                    <div className="card return-card">
                      <div className="t-headline">{t("Did the payment go through?")}</div>
                      <div className="t-sub c2 mt8" style={{ marginTop: 4 }}>
                        {t("If your UPI app showed “Success”, let {ownerFirst} know so they can confirm it.", {
                          ownerFirst,
                        })}
                      </div>
                      <div className="btn-row mt12">
                        <button className="btn gray md" onClick={() => setBack(false)}>
                          {t("Not yet")}
                        </button>
                        <button className="btn green md" onClick={() => setStep("confirm")}>
                          <I.check /> {t("Yes, it's paid")}
                        </button>
                      </div>
                    </div>
                  </Section>
                )}
                <Section title={t("How much are you paying?")}>
                  <PayAmountPicker
                    balance={c.balance}
                    value={choice}
                    onChange={(v) => {
                      setChoice(v);
                      setErr("");
                    }}
                    onSeveral={onSeveral}
                  />
                  <FormError text={choice.kind !== "full" ? amountProblem : ""} />
                </Section>
                {payee.upiId ? (
                  <>
                    <Section>
                      <UpiPay
                        link={link}
                        amount={payNow}
                        note={note}
                        payee={payee}
                        reference={ref}
                        guard={() => {
                          if (amountProblem) setErr(amountProblem);
                          return !amountProblem;
                        }}
                        onOpen={() => {
                          setOpened(true);
                          rememberUpi(c.id);
                        }}
                        saveCard={() =>
                          import("../../lib/share/upiRequest").then((m) =>
                            m.renderUpiCard({
                              chargeId: c.id,
                              tenantName,
                              tenantPhone: "",
                              month: c.month,
                              unitLabel: c.unitLabel,
                              amount: payNow,
                              payee,
                            }),
                          )
                        }
                      />
                    </Section>
                    <Section>
                      <button
                        className={`btn ${opened ? "green" : "tinted"}`}
                        onClick={() => (amountProblem ? setErr(amountProblem) : setStep("confirm"))}
                        disabled={!!amountProblem}
                      >
                        <I.checkCircle /> {t("I have paid")}
                      </button>
                      <button
                        type="button"
                        className="other-way"
                        onClick={() => {
                          if (amountProblem) return setErr(amountProblem);
                          setOther(true);
                          setStep("confirm");
                        }}
                      >
                        {t("Paid in cash or by bank transfer instead?")}
                      </button>
                      <SharePayLink c={c} owner={payee.name || t("the owner")} tenantName={tenantName} />
                    </Section>
                  </>
                ) : (
                  <>
                    <Section>
                      <div className="banner blue">
                        <I.wallet />
                        <div className="grow">
                          <b>
                            {t("Pay {value} directly", {
                              value: payee.name || t("your owner"),
                            })}
                          </b>
                          <span>{t("Your owner hasn't added a UPI ID yet. Pay by cash, bank transfer or UPI as usual, then let them know here.")}</span>
                        </div>
                      </div>
                    </Section>
                    <Section>
                      <button className="btn green" onClick={() => (amountProblem ? setErr(amountProblem) : setStep("confirm"))} disabled={!!amountProblem}>
                        <I.checkCircle /> {t("I have paid")}
                      </button>
                    </Section>
                  </>
                )}
              </>
            ) : (
              <>
                <Section
                  footer={
                    other
                      ? t(
                          "Let {ownerFirst} know you paid in cash or by bank transfer. Add the bank reference if you have one, and use {ref} in the transfer remarks next time.",
                          { ownerFirst, ref },
                        )
                      : t("You'll find the 12-digit UTR or UPI reference in your payment app's receipt. It helps the owner match your payment faster.")
                  }
                >
                  <div className="list">
                    <div className="row">
                      <span className="grow title">{t("Amount")}</span>
                      <span className="value num money" style={{ color: "var(--label)" }}>
                        {rupees(payNow)}
                      </span>
                    </div>
                    {payNow < c.balance && (
                      <div className="row">
                        <span className="grow c2">{t("Left to pay for this month")}</span>
                        <span className="value num">{rupees(c.balance - payNow)}</span>
                      </div>
                    )}
                    <div className="row">
                      <span className="grow c2">{t("Payment reference")}</span>
                      <span className="value num">{ref}</span>
                    </div>
                  </div>
                  <input
                    ref={proofInput}
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={(e) => {
                      void addProof(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <button type="button" className="proof-attach mt12" onClick={() => proofInput.current?.click()} disabled={reading || busy}>
                    {proof ? <img className="ico" src={proof.preview} alt="" /> : <span className="ico">{reading ? <Spinner /> : <I.sparkle />}</span>}
                    <span className="grow">
                      <b>{reading ? t("Reading your screenshot…") : proof ? t("Screenshot attached") : t("Add payment screenshot")}</b>
                      <small>
                        {proof
                          ? proof.scan.read.utr
                            ? t("UTR {utr} filled in. Tap to change the picture.", { utr: proof.scan.read.utr })
                            : t("Your owner sees the picture with your payment. Tap to change it.")
                          : t("AI fills in the UTR, and your owner can confirm faster")}
                      </small>
                    </span>
                  </button>
                  <div className="list mt12">
                    <Field
                      label={other ? t("Reference (optional)") : t("UTR (optional)")}
                      value={utr}
                      onChange={setUtr}
                      inputMode={other ? "text" : "numeric"}
                      placeholder="e.g. 533120984467"
                      maxLength={22}
                      stack
                      autoFocus
                    />
                  </div>
                  <FormError text={err} />
                </Section>
                <Section>
                  <div className="btn-row">
                    <button
                      className="btn gray"
                      onClick={() => {
                        setStep("pay");
                        setOther(false);
                      }}
                      disabled={busy}
                    >
                      {t("Back")}
                    </button>
                    <button className="btn" onClick={markPaid} disabled={busy}>
                      {busy ? <Spinner /> : t("Send to {ownerFirst}", { ownerFirst })}
                    </button>
                  </div>
                  <div className="t-foot c2 center-text mt12">
                    {t("Due {date}. Marked as “awaiting confirmation” until {ownerFirst} confirms.", {
                      date: dateLabel(c.dueDate, true),
                      ownerFirst,
                    })}
                  </div>
                </Section>
              </>
            )}
          </>
        )
      )}
    </Sheet>
  );
}

function Breakdown({ c }: { c: LedgerRow }) {
  const t = useT();
  const extra = c.extra ?? 0;
  const fees = c.fees ?? 0;
  const late = c.overdue ? -daysFromToday(c.dueDate) : 0;
  return (
    <div className="list breakdown">
      <div className="row">
        <span className="grow">{t("Rent")}</span>
        <span className="num">{rupees(c.amount - extra - fees)}</span>
      </div>
      {extra > 0 && (
        <div className="row">
          <span className="grow">
            {t("Meter bill")} <span className="c2">{t("(electricity / water)")}</span>
          </span>
          <span className="num">{rupees(extra)}</span>
        </div>
      )}
      {fees > 0 && (
        <div className="row">
          <span className="grow">{t("Late fee{value}", { value: "" })}</span>
          <span className="num">{rupees(fees)}</span>
        </div>
      )}
      {c.paid > 0 && (
        <div className="row">
          <span className="grow c-green">{t("Already paid")}</span>
          <span className="num c-green">−{rupees(c.paid)}</span>
        </div>
      )}
      <div className="row total">
        <span className="grow">
          {t("To pay")}
          <span className={`bd-due ${c.overdue ? "c-red" : "c2"}`}>
            {c.overdue
              ? t("{late} {value} late · was due {date}", {
                  late,
                  value: late === 1 ? t("day") : t("days"),
                  date: dateLabel(c.dueDate),
                })
              : t("Due {date}", { date: dateLabel(c.dueDate, true) })}
          </span>
        </span>
        <span className="num money">{rupees(c.balance)}</span>
      </div>
    </div>
  );
}

export function SentState({ amount, owner, waLink, onDone }: { amount: number; owner: string; waLink: string; onDone: () => void }) {
  const t = useT();
  const [before, after = ""] = t("You told {owner} you paid {amount}.", { owner }).split("{amount}");
  return (
    <Section>
      <div className="center-text" style={{ padding: "12px 8px 4px" }}>
        <div className="paid-check sent-check">
          <I.send />
        </div>
        <div className="t-title2 mt16">{t("Sent to {owner}", { owner })}</div>
        <div className="t-sub c2" style={{ marginTop: 6 }}>
          {before}
          <b className="num">{rupees(amount)}</b>
          {after} {t("Owners usually confirm within a day. It shows as paid here as soon as they do.")}
        </div>
      </div>
      <div className="wait-steps mt16" aria-label={t("Payment progress")}>
        <span className="ws done">
          <I.check /> {t("Sent")}
        </span>
        <i />
        <span className="ws done">
          <I.check /> {t("Told {owner}", { owner })}
        </span>
        <i />
        <span className="ws now">
          <I.clock /> {t("Confirmation")}
        </span>
      </div>
      <div className="stack-8 mt24">
        {waLink && (
          <a className="btn whatsapp" href={waLink} target="_blank" rel="noopener noreferrer">
            <I.whatsapp /> {t("Message {owner}", { owner })}
          </a>
        )}
        <button className="btn gray" onClick={onDone}>
          {t("Done")}
        </button>
      </div>
    </Section>
  );
}

function SharePayLink({ c, owner, tenantName }: { c: LedgerRow; owner: string; tenantName: string }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function share() {
    setBusy(true);
    try {
      const { sharePayLink } = await import("../../lib/share/payLink");
      const text = t("Please pay {amount} rent for {unit} ({month}) to {owner} by UPI. Open this link to pay with any UPI app:", {
        amount: rupees(c.balance),
        unit: c.unitLabel,
        month: monthLabel(c.month, true),
        owner,
      });
      const r = await sharePayLink(c.id, tenantName ? `${text} – ${tenantName}` : text);
      if (r === "copied") toast(t("Pay link copied"), "link");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : t("Couldn't get a pay link. Try again."), "alert");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button type="button" className="share-pay-link" onClick={share} disabled={busy}>
      <span className="ico">{busy ? <Spinner size={16} /> : <I.share />}</span>
      <span className="grow">
        <b>{t("Someone else paying?")}</b>
        <small>{t("Send them a link that opens their UPI app with the amount filled in")}</small>
      </span>
      <I.chevR style={{ width: 16, height: 16, color: "var(--label-3)" }} />
    </button>
  );
}
