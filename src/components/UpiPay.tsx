import { useMemo, useState, type MouseEvent } from "react";
import { rupees } from "../lib/format";
import { haptic } from "../lib/ui/perf";
import { useT } from "../lib/i18n";
import { appPayLink, appsFor, lastUpiApp, rememberUpiApp, upiPlatform, type UpiApp } from "../lib/upiApps";
import { copyText, QR, Spinner, useToast } from "./kit";
import { I } from "./icons";
import { BrandIcon } from "./brandIcons";
import "../styles/upi.css";

interface Props {
  link: string;
  amount: number;
  note: string;
  payee: { name: string; upiId: string };
  onOpen?: () => void;
  guard?: () => boolean;
  saveCard?: () => Promise<File>;
  reference?: string;
}

const platformNow = () => (typeof navigator === "undefined" ? "desktop" : upiPlatform(navigator.userAgent, navigator.maxTouchPoints ?? 0));

export function UpiPay({ link, amount, note, payee, onOpen, guard, saveCard, reference }: Props) {
  const t = useT();
  const toast = useToast();
  const platform = useMemo(platformNow, []);
  const apps = appsFor(platform);
  const [last, setLast] = useState<UpiApp | null>(() => lastUpiApp(platform));
  const [showQr, setShowQr] = useState(platform === "desktop");
  const [saving, setSaving] = useState(false);
  const payeeName = payee.name || t("Owner");

  const open = (app: UpiApp | null) => (e: MouseEvent) => {
    if (guard && !guard()) {
      e.preventDefault();
      return;
    }
    haptic();
    rememberUpiApp(app?.id ?? null);
    setLast(app);
    onOpen?.();
  };

  async function copy(value: string, done: string) {
    if (await copyText(value)) toast(done, "copy");
  }

  async function save() {
    if (!saveCard) return;
    setSaving(true);
    try {
      const file = await saveCard();
      const { canShareImage, download } = await import("../lib/share/whatsappReceipt");
      if (canShareImage()) {
        try {
          await navigator.share({ files: [file] });
          return;
        } catch (e) {
          if ((e as Error).name === "AbortError") return;
        }
      }
      download(file);
      toast(t("QR code saved"), "download");
    } catch {
      toast(t("Couldn't save the QR code."), "alert");
    } finally {
      setSaving(false);
    }
  }

  const primary = last ? appPayLink(link, last, platform) : link;

  return (
    <div className="upi-pay">
      {platform !== "desktop" ? (
        <>
          <a
            className="btn pay-btn"
            href={primary}
            onClick={open(last)}
            aria-label={
              amount > 0
                ? t("Pay {amount} with {app}", { amount: rupees(amount), app: last?.name ?? t("a UPI app") })
                : t("Pay with {app}", { app: last?.name ?? t("a UPI app") })
            }
          >
            <I.rupee /> {amount > 0 ? t("Pay {amount}", { amount: rupees(amount) }) : t("Pay")}
            {last ? <span className="pay-btn-app">{t("with {app}", { app: last.name })}</span> : <span className="pay-btn-app">{t("with UPI")}</span>}
          </a>
          <div className="upi-apps" role="group" aria-label={t("Pay with a specific app")}>
            {apps.map((app) => (
              <a
                key={app.id}
                className={`upi-app${last?.id === app.id ? " is-last" : ""}`}
                href={appPayLink(link, app, platform)}
                onClick={open(app)}
                style={{ ["--app" as string]: app.color }}
              >
                <span className="upi-app-mark" aria-hidden="true">
                  <BrandIcon id={app.id} />
                </span>
                <span className="upi-app-name">{app.name}</span>
              </a>
            ))}
            <a className={`upi-app${last ? "" : " is-last"}`} href={link} onClick={open(null)}>
              <span className="upi-app-mark" aria-hidden="true">
                <BrandIcon id="upi" />
              </span>
              <span className="upi-app-name">{t("Other app")}</span>
            </a>
          </div>
          <p className="upi-hint">
            <I.lock aria-hidden="true" />{" "}
            {amount > 0
              ? reference
                ? t("Amount and reference {ref} are filled in. The money goes straight to {name}.", { ref: reference, name: payeeName })
                : t("Amount and note are filled in. The money goes straight to {name}.", { name: payeeName })
              : t("Type the amount in your UPI app. The money goes straight to {name}.", { name: payeeName })}
          </p>
          <button type="button" className="qr-toggle" onClick={() => setShowQr((v) => !v)} aria-expanded={showQr}>
            <I.qr /> {showQr ? t("Hide QR code") : t("Scan from another phone")}
          </button>
        </>
      ) : (
        <p className="upi-hint desk">
          <I.phone aria-hidden="true" /> {t("Open GPay, PhonePe, Paytm or any UPI app on your phone and scan this code.")}
        </p>
      )}
      {showQr && (
        <div className="upi-qr">
          <QR
            text={link}
            label={t("UPI QR code to pay {amount} to {name}", { amount: rupees(amount), name: payeeName })}
            caption={
              <>
                {amount > 0 && <b>{rupees(amount)}</b>}
                {note}
              </>
            }
          />
          <div className="list mt16">
            <div className="row">
              <span className="grow">
                <span className="sub block">{t("Pay to")}</span>
                <span className="title block">{payeeName}</span>
              </span>
            </div>
            <button type="button" className="row" onClick={() => copy(payee.upiId, t("UPI ID copied"))}>
              <span className="grow">
                <span className="sub block">{t("UPI ID")}</span>
                <span className="title num block">{payee.upiId}</span>
              </span>
              <span className="end c-accent">
                <I.copy style={{ width: 20, height: 20 }} />
              </span>
            </button>
            {amount > 0 && (
              <button type="button" className="row" onClick={() => copy(String(Math.round(amount)), t("Amount copied"))}>
                <span className="grow">
                  <span className="sub block">{t("Amount")}</span>
                  <span className="title num block">{rupees(amount)}</span>
                </span>
                <span className="end c-accent">
                  <I.copy style={{ width: 20, height: 20 }} />
                </span>
              </button>
            )}
            {reference && (
              <button type="button" className="row" onClick={() => copy(reference, t("Reference copied"))}>
                <span className="grow">
                  <span className="sub block">{t("Payment reference · add it to the remarks")}</span>
                  <span className="title num block">{reference}</span>
                </span>
                <span className="end c-accent">
                  <I.copy style={{ width: 20, height: 20 }} />
                </span>
              </button>
            )}
          </div>
          {saveCard && platform !== "desktop" && (
            <>
              <button type="button" className="btn gray md mt12" onClick={save} disabled={saving}>
                {saving ? <Spinner size={16} /> : <I.download />} {t("Save QR to gallery")}
              </button>
              <p className="upi-hint">{t("Paying from this phone? Save the QR, then in your UPI app tap Scan and pick it from your gallery.")}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
