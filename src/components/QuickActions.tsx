import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { parseAmount } from "../../shared/validate";
import { payRef } from "../../shared/payRef";
import { useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { monthLabel, rupees, todayISO } from "../lib/format";
import { rentUpiNote, upiLink, validUpiId } from "../lib/links";
import { useT } from "../lib/i18n";
import { haptic } from "../lib/ui/perf";
import { openShareQr, useShareQrOpen } from "../lib/ui/shareQr";
import { QUICK_EVENT, type QuickKey } from "../lib/ui/shortcuts";
import type { ShareQrResult, UpiRequestData } from "../lib/share/upiRequest";
import type { LedgerResponse, LedgerRow, TenantHome } from "../lib/types";
import { Avatar, copyText, Empty, ErrorState, Field, QR, Section, Segmented, Sheet, Skeleton, Spinner, useToast, type ErrorLike } from "./kit";
import { IconTile } from "./ClayIcon";
import { I } from "./icons";
import "../styles/quick.css";

type Role = "owner" | "tenant" | "staff";
type Payee = { name: string; upiId: string };

const scanPath = (role: Role) => (role === "staff" ? "/expenses?new=1" : "/scan");

export function QuickDuo({ role }: { role: "owner" | "tenant" }) {
  const t = useT();
  const nav = useNavigate();
  const owner = role === "owner";
  return (
    <div className="duo">
      <button
        type="button"
        className="duo-tile is-ai"
        aria-keyshortcuts="S"
        onClick={() => {
          haptic();
          nav(scanPath(role));
        }}
      >
        <IconTile icon="sparkle" />
        <span className="duo-text">
          <b>{t("Scan with AI")}</b>
          <small>{t(owner ? "Payment screenshot to receipt" : "Add your payment screenshot")}</small>
        </span>
        <kbd aria-hidden="true">S</kbd>
      </button>
      <button
        type="button"
        className="duo-tile"
        aria-keyshortcuts="Q"
        onClick={() => {
          haptic();
          openShareQr();
        }}
      >
        <IconTile icon="qr" />
        <span className="duo-text">
          <b>{t("Share payment QR")}</b>
          <small>{t(owner ? "Any amount, or a tenant's exact due" : "Let someone else pay your rent")}</small>
        </span>
        <kbd aria-hidden="true">Q</kbd>
      </button>
    </div>
  );
}

export function QuickActions({ role }: { role: Role }) {
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  const open = useShareQrOpen();

  useEffect(() => () => openShareQr(false), []);

  useEffect(() => {
    const onKey = (e: Event) => {
      const key = (e as CustomEvent<QuickKey>).detail;
      if (key === "scan") nav(scanPath(role));
      else if (role !== "staff") openShareQr();
    };
    window.addEventListener(QUICK_EVENT, onKey);
    return () => window.removeEventListener(QUICK_EVENT, onKey);
  }, [nav, role]);

  useEffect(() => {
    const q = new URLSearchParams(search);
    if (q.get("share") !== "qr") return;
    q.delete("share");
    nav({ pathname, search: q.toString() }, { replace: true });
    if (role !== "staff") openShareQr();
  }, [pathname, search, nav, role]);

  if (role === "staff") return null;
  return role === "owner" ? <OwnerQr open={open} /> : <TenantQr open={open} />;
}

const leftOn = (r: LedgerRow) => Math.max(0, r.balance - r.pending);

function OwnerQr({ open }: { open: boolean }) {
  const { me } = useAuth();
  const { data, loading } = useApi<LedgerResponse>(open ? "/api/ledger" : null);
  const month = todayISO().slice(0, 7);
  const due = useMemo(
    () =>
      (data?.rows ?? [])
        .filter((r) => leftOn(r) > 0 && (r.month <= month || r.overdue))
        .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.month.localeCompare(b.month) || a.tenantName.localeCompare(b.tenantName)),
    [data, month],
  );
  return (
    <QrSheet open={open} role="owner" payee={{ name: me?.profile?.fullName || "Owner", upiId: me?.profile?.upiId?.trim() ?? "" }} due={due} loading={loading} />
  );
}

function TenantQr({ open }: { open: boolean }) {
  const { data, loading, error, reload } = useApi<TenantHome>(open ? "/api/tenant/home" : null);
  const due = useMemo(() => (data?.outstanding ?? []).filter((r) => leftOn(r) > 0), [data]);
  return (
    <QrSheet
      open={open}
      role="tenant"
      payee={{ name: data?.payee.name || "Owner", upiId: data?.payee.upiId?.trim() ?? "" }}
      due={due}
      loading={loading}
      error={error}
      retry={reload}
    />
  );
}

function QrSheet({
  open,
  role,
  payee,
  due,
  loading,
  error,
  retry,
}: {
  open: boolean;
  role: "owner" | "tenant";
  payee: Payee;
  due: LedgerRow[];
  loading: boolean;
  error?: ErrorLike;
  retry?: () => unknown;
}) {
  const t = useT();
  const close = () => openShareQr(false);
  return (
    <Sheet open={open} onClose={close} title="Share payment QR">
      {loading ? (
        <Section>
          <Skeleton rows={3} avatar={false} />
        </Section>
      ) : error ? (
        <ErrorState error={error} retry={retry} />
      ) : !validUpiId(payee.upiId) ? (
        <Section>
          <div className="card">
            <Empty
              icon="qr"
              art="qr-codes"
              title={role === "owner" ? "Add your UPI ID first" : "No UPI ID yet"}
              text={
                role === "owner"
                  ? "The money goes straight to your UPI ID, so pOS needs it to make the QR code."
                  : "Your owner hasn't added a UPI ID. Ask them to add it in Settings."
              }
              action={
                role === "owner" ? (
                  <Link className="btn md auto" to="/settings" onClick={close}>
                    {t("Open Settings")}
                  </Link>
                ) : undefined
              }
            />
          </div>
        </Section>
      ) : (
        <QrBody role={role} payee={payee} due={due} />
      )}
    </Sheet>
  );
}

function QrBody({ role, payee, due }: { role: "owner" | "tenant"; payee: Payee; due: LedgerRow[] }) {
  const t = useT();
  const [mode, setMode] = useState<"open" | "due">(role === "tenant" && due.length ? "due" : "open");
  const [pickedId, setPickedId] = useState<number | null>(null);
  const picked = due.find((r) => r.id === pickedId) ?? (role === "tenant" || due.length === 1 ? due[0] : undefined);
  return (
    <>
      {due.length > 0 && (
        <Section>
          <Segmented
            label="QR code for"
            value={mode}
            onChange={setMode}
            options={[
              { value: "open", label: "Any amount" },
              { value: "due", label: role === "owner" ? "A tenant's due" : "My rent" },
            ]}
          />
        </Section>
      )}
      {mode === "open" || !due.length ? (
        <OpenQr payee={payee} />
      ) : (
        <>
          {picked && <DueQr key={picked.id} row={picked} payee={payee} role={role} />}
          {(due.length > 1 || !picked) && (
            <Section title={role === "owner" ? "Who is paying" : "Which month"}>
              <div className="list dense" role="radiogroup" aria-label={t(role === "owner" ? "Who is paying" : "Which month")}>
                {due.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    role="radio"
                    aria-checked={r.id === picked?.id}
                    className="row qr-pick"
                    onClick={() => {
                      haptic("nav");
                      setPickedId(r.id);
                    }}
                  >
                    {role === "owner" && <Avatar name={r.tenantName} tenantId={r.tenantId} />}
                    <span className="grow">
                      <span className="title block">{role === "owner" ? r.tenantName : monthLabel(r.month, true)}</span>
                      <span className="sub block">{role === "owner" ? `${monthLabel(r.month)} · ${r.unitLabel}` : r.unitLabel}</span>
                    </span>
                    <span className="end">
                      <span className={`num money ${r.overdue ? "c-red" : ""}`}>{rupees(leftOn(r))}</span>
                      {r.id === picked?.id && <I.check className="c-accent qr-tick" aria-hidden="true" />}
                    </span>
                  </button>
                ))}
              </div>
            </Section>
          )}
        </>
      )}
    </>
  );
}

function shareToast(toast: ReturnType<typeof useToast>, result: ShareQrResult) {
  if (result === "copied") toast("QR card copied. Paste it into any chat.", "copy");
  else if (result === "downloaded") toast("QR card downloaded. Attach it to any chat.", "download");
  else if (result === "retry") toast("QR card ready. Tap Share again.", "qr");
}

const PURPOSES = ["Rent", "Deposit", "Maintenance", "Payment"] as const;

function OpenQr({ payee }: { payee: Payee }) {
  const t = useT();
  const [text, setText] = useState("");
  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>("Rent");
  const parsed = text.trim() ? parseAmount(text) : null;
  const amount = parsed?.ok ? parsed.value : 0;
  const link = upiLink({ upiId: payee.upiId, name: payee.name, amount: amount || undefined, note: purpose });
  const shareText = [
    `${purpose}${amount ? `: ${rupees(amount)}` : ""} · pay to ${payee.name}`,
    `UPI ID: ${payee.upiId}`,
    "Scan the QR code with GPay, PhonePe, Paytm, BHIM or any UPI app.",
  ].join("\n");

  const card = async () => {
    const m = await import("../lib/share/upiRequest");
    return m.renderQrCard({
      link,
      heading: "SCAN TO PAY BY UPI",
      amount: amount ? rupees(amount) : "Any amount",
      line: purpose,
      payee: payee.name,
      details: [
        `UPI ID: ${payee.upiId}`,
        "Scan with GPay, PhonePe, Paytm, BHIM or any UPI app",
        amount ? `Note: ${purpose}` : "Type the amount in your UPI app",
      ],
      filename: `pos-payment-qr${amount ? `-${amount}` : ""}.png`,
    });
  };

  return (
    <>
      <Section>
        <QR
          text={link}
          label={t("Payment QR code for {name}", { name: payee.name })}
          caption={
            <>
              <b>{amount ? rupees(amount) : t("Any amount")}</b>
              {payee.name} · {payee.upiId}
            </>
          }
        />
      </Section>
      <Section
        footer={parsed && !parsed.ok ? <span className="c-red">{t(parsed.error)}</span> : t("Leave the amount empty and the payer types it in their UPI app.")}
      >
        <div className="list">
          <Field label="Amount" value={text} onChange={setText} inputMode="numeric" prefix="₹" placeholder={t("Optional")} />
        </div>
        <div className="chips qr-chips" role="group" aria-label={t("Payment for")}>
          {PURPOSES.map((p) => (
            <button key={p} type="button" className="chip" aria-pressed={purpose === p} onClick={() => setPurpose(p)}>
              {t(p)}
            </button>
          ))}
        </div>
      </Section>
      <Section>
        <ShareCard card={card} cardKey={link} text={shareText} upiId={payee.upiId} disabled={!!parsed && !parsed.ok} />
      </Section>
    </>
  );
}

function ShareCard({ card, cardKey, text, upiId, disabled }: { card: () => Promise<File>; cardKey: string; text: string; upiId: string; disabled: boolean }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState<"" | "share" | "save">("");
  const [ready, setReady] = useState<{ key: string; file: File } | null>(null);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void card()
        .then((file) => live && setReady({ key: cardKey, file }))
        .catch(() => undefined);
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [cardKey]);

  async function run(what: "share" | "save") {
    setBusy(what);
    try {
      const m = await import("../lib/share/upiRequest");
      const file = ready?.key === cardKey ? ready.file : await card();
      setReady({ key: cardKey, file });
      if (what === "save") {
        m.saveQrCard(file);
        toast("QR code saved", "download");
        return;
      }
      shareToast(toast, await m.shareQrCard(file, text));
    } catch {
      toast("Couldn't share the QR code.", "alert");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="stack-8">
      <button type="button" className="btn" disabled={disabled || !!busy} onClick={() => void run("share")}>
        {busy === "share" ? <Spinner /> : <I.share />} {t("Share QR code")}
      </button>
      <div className="btn-row">
        <button type="button" className="btn gray md" disabled={disabled || !!busy} onClick={() => void run("save")}>
          {busy === "save" ? <Spinner size={16} /> : <I.download />} {t("Save image")}
        </button>
        <button
          type="button"
          className="btn gray md"
          onClick={async () => {
            if (await copyText(upiId)) toast("UPI ID copied", "copy");
            else toast("Couldn't copy. Press and hold the UPI ID to copy it.", "alert");
          }}
        >
          <I.copy /> {t("Copy UPI ID")}
        </button>
      </div>
    </div>
  );
}

function DueQr({ row, payee, role }: { row: LedgerRow; payee: Payee; role: "owner" | "tenant" }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const amount = leftOn(row);
  const ref = payRef("R", row.id);
  const note = rentUpiNote(row.month, row.unitLabel);
  const link = upiLink({ upiId: payee.upiId, name: payee.name, amount, note, ref });
  const data = useMemo<UpiRequestData>(
    () => ({
      chargeId: row.id,
      tenantName: row.tenantName,
      tenantPhone: role === "owner" ? (row.tenantPhone ?? "") : "",
      month: row.month,
      unitLabel: row.unitLabel,
      amount,
      payee: { name: payee.name, upiId: payee.upiId },
    }),
    [row, role, amount, payee.name, payee.upiId],
  );

  useEffect(() => {
    void import("../lib/share/upiRequest").then((m) => m.warmUpiRequest(data));
    void import("../lib/share/payLink").then((m) => m.payLinkUrl(data.chargeId)).catch(() => undefined);
  }, [data]);

  async function send() {
    setBusy(true);
    try {
      const m = await import("../lib/share/upiRequest");
      const payUrl = await import("../lib/share/payLink").then((p) => p.payLinkUrl(row.id)).catch(() => "");
      if (data.tenantPhone) {
        const text = m.upiRequestToast(await m.shareUpiRequest({ ...data, payUrl }));
        if (text) toast(text, "qr");
        return;
      }
      const lines = [
        `${note}: ${rupees(amount)} · pay to ${payee.name}`,
        `UPI ID: ${payee.upiId}`,
        ref && `Payment reference: ${ref}`,
        payUrl && `Pay: ${payUrl}`,
      ];
      shareToast(toast, await m.shareQrCard(await m.upiRequestCard(data), lines.filter(Boolean).join("\n")));
    } catch {
      toast("Couldn't share the QR code.", "alert");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    try {
      const url = await import("../lib/share/payLink").then((p) => p.payLinkUrl(row.id));
      if (await copyText(url)) toast("Payment link copied", "link");
      else toast("Couldn't copy the link.", "alert");
    } catch {
      toast("Couldn't make the payment link. Try again.", "alert");
    }
  }

  return (
    <>
      <Section>
        <QR
          text={link}
          label={t("UPI QR code to pay {amount} to {name}", { amount: rupees(amount), name: payee.name })}
          caption={
            <>
              <b>{rupees(amount)}</b>
              {role === "owner" ? `${row.tenantName} · ${note}` : note}
              {ref ? ` · ${ref}` : ""}
            </>
          }
        />
      </Section>
      <Section>
        <div className="stack-8">
          <button type="button" className="btn" disabled={busy} onClick={() => void send()}>
            {busy ? <Spinner /> : <I.share />} {role === "owner" ? t("Send to {name}", { name: row.tenantName }) : t("Share QR code")}
          </button>
          <button type="button" className="btn gray md" onClick={() => void copyLink()}>
            <I.link /> {t("Copy payment link")}
          </button>
        </div>
      </Section>
    </>
  );
}
