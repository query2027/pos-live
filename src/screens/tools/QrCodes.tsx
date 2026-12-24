import { useState } from "react";
import { Link } from "react-router";
import { useApi } from "../../lib/api";
import { upiLink, validUpiId } from "../../lib/links";
import type { QrCard } from "../../lib/share/upiRequest";
import type { QrResponse } from "../../lib/types";
import { payRef, PURPOSE_LABEL, type PayRefKind } from "../../../shared/payRef.ts";
import { Empty, ErrorState, NavButton, Page, QR, Row, Section, Segmented, SkeletonPage, Spinner, useToast } from "../../components/kit";
import { I } from "../../components/icons";
import { useT } from "../../lib/i18n";
import "../../styles/quick.css";

const unitLink = (code: string) => `${location.origin}/u/${code}`;
const payUnitLink = (code: string) => `${location.origin}/pay/u/${code}`;

type Kind = "access" | "rent" | "open";
type Purpose = Extract<PayRefKind, "D" | "M" | "X">;
const PURPOSES: Purpose[] = ["D", "M", "X"];

function ShareCode({ card, text }: { card: Omit<QrCard, "filename"> & { label: string }; text: string }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function share() {
    setBusy(true);
    try {
      const m = await import("../../lib/share/upiRequest");
      const { label, ...rest } = card;
      const file = await m.renderQrCard({ ...rest, filename: `pos-qr-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png` });
      const result = await m.shareQrCard(file, text);
      if (result === "copied") toast("QR card copied. Paste it into any chat.", "copy");
      else if (result === "downloaded") toast("QR card downloaded. Attach it to any chat.", "download");
      else if (result === "retry") toast("QR card ready. Tap Share again.", "qr");
    } catch {
      toast("Couldn't share the QR code.", "alert");
    } finally {
      setBusy(false);
    }
  }
  return (
    <button
      type="button"
      className="btn tinted sm auto no-print qr-share"
      disabled={busy}
      onClick={() => void share()}
      aria-label={t("Share the QR code for {label}", { label: card.label })}
    >
      {busy ? <Spinner size={16} /> : <I.share />} {t("Share")}
    </button>
  );
}

export default function QrCodes() {
  const t = useT();
  const { data, error, loading, reload } = useApi<QrResponse>("/api/qr");
  const [property, setProperty] = useState<string>("");
  const [kind, setKind] = useState<Kind>("rent");
  const [purpose, setPurpose] = useState<Purpose>("D");

  const title = "QR codes";
  if (loading)
    return (
      <Page title={title} back tabs={false} grouped>
        <SkeletonPage variant="list" />
      </Page>
    );
  if (error || !data)
    return (
      <Page title={title} back tabs={false} grouped>
        <ErrorState error={error ?? { message: "Couldn't load the QR codes." }} retry={reload} />
      </Page>
    );

  const payee = data.payee ?? { name: "", upiId: "" };
  const hasUpi = validUpiId(payee.upiId);
  const properties = [...new Set(data.units.map((u) => u.propertyName))];
  const shown = properties.filter((p) => !property || p === property);
  const print = data.units.length ? <NavButton icon="print" label="Print" accent onClick={() => window.print()} /> : undefined;
  const purposeLabel = t(PURPOSE_LABEL[purpose]);

  return (
    <Page title={title} back tabs={false} right={print} grouped wide>
      {!data.units.length ? (
        <Empty icon="qr" art="qr-codes" title="No units yet" text="Add a property and its units, then print a code for each door or meter board." />
      ) : (
        <>
          <Section className="no-print">
            <Segmented
              label="QR code type"
              value={kind}
              onChange={setKind}
              options={[
                { value: "rent", label: "Pay rent" },
                { value: "open", label: "Open amount" },
                { value: "access", label: "Unit access" },
              ]}
            />
          </Section>

          {kind === "access" && (
            <Section
              className="no-print"
              title="How it works"
              footer="Stick a code on each door or meter board. Codes are signed, so one can't be used to guess another unit's."
            >
              <div className="list icons">
                <Row icon="people" iconBg="var(--indigo)" title="You and your staff" sub="See the tenant, open requests and the last meter readings" />
                <Row icon="wrench" iconBg="var(--orange)" title="The tenant who lives there" sub="Can report a problem straight away" />
                <Row icon="lock" iconBg="var(--label-2)" title="Anyone else" sub="Sees nothing about the unit" />
              </div>
            </Section>
          )}

          {kind === "rent" && (
            <Section
              className="no-print"
              title="One code per unit, for good"
              footer="Print it once. Each scan shows what's due that day, so you never reprint it when the rent or the tenant changes. It shows no names."
            >
              <div className="list icons">
                <Row icon="rupee" iconBg="var(--green)" title="Always shows what's due" sub="This month, late months and anything already reported as paid" />
                <Row icon="wallet" iconBg="var(--indigo)" title="Pay full, half or any amount" sub="Or clear several months up to a chosen one" />
                <Row
                  icon="tag"
                  iconBg="var(--orange)"
                  title="Reference in every payment"
                  sub="The UPI note carries a code, so you can match the payment to the rent"
                />
              </div>
            </Section>
          )}

          {kind === "open" && (
            <>
              <Section
                className="no-print"
                title="For deposits, maintenance and other payments"
                footer="Any UPI app can scan these. The payer types the amount; the note names the unit and carries a reference, so the payment can be matched later."
              >
                <div className="chips" role="group" aria-label={t("Payment for")}>
                  {PURPOSES.map((p) => (
                    <button key={p} className="chip" aria-pressed={purpose === p} onClick={() => setPurpose(p)}>
                      {t(PURPOSE_LABEL[p])}
                    </button>
                  ))}
                </div>
              </Section>
              {!hasUpi && (
                <Section className="no-print">
                  <div className="banner orange">
                    <I.alert />
                    <div className="grow">
                      <b>{t("Add your UPI ID first")}</b>
                      <span>{t("Open-amount codes pay straight into your UPI ID, so pOS needs it to make them.")}</span>
                    </div>
                    <Link className="btn sm auto" to="/settings">
                      {t("Add")}
                    </Link>
                  </div>
                </Section>
              )}
            </>
          )}

          {properties.length > 1 && (
            <Section className="no-print">
              <div className="chips" role="group" aria-label={t("Property")}>
                <button className="chip" aria-pressed={!property} onClick={() => setProperty("")}>
                  {t("All")}
                </button>
                {properties.map((p) => (
                  <button key={p} className="chip" aria-pressed={property === p} onClick={() => setProperty(p)}>
                    {p}
                  </button>
                ))}
              </div>
            </Section>
          )}

          {(kind !== "open" || hasUpi) &&
            shown.map((p) => {
              const units = data.units.filter((u) => u.propertyName === p);
              return (
                <Section key={p} title={p}>
                  <div className="qr-grid">
                    {units.map((u) => {
                      if (kind === "access")
                        return (
                          <div className="qr-card" key={u.unitId}>
                            <QR text={unitLink(u.code)} size={128} label={t("QR code for {label}", { label: u.label })} />
                            <div className="title" style={{ fontWeight: 700 }}>
                              {u.label}
                            </div>
                            <div className="t-sub c2">{u.propertyName}</div>
                            <div className="t-sub c2 no-print">{u.tenantName || t("Vacant")}</div>
                          </div>
                        );
                      if (kind === "rent")
                        return (
                          <div className="qr-card pay-qr-card" key={u.unitId}>
                            <div className="pay-qr-k">{t("Scan to pay rent")}</div>
                            <QR text={payUnitLink(u.payCode)} size={128} label={t("Pay-rent QR code for {label}", { label: u.label })} />
                            <div className="title" style={{ fontWeight: 700 }}>
                              {u.label}
                            </div>
                            <div className="t-sub c2">{t("Use your phone camera")}</div>
                            <a className="t-sub c-accent no-print pay-qr-open" href={payUnitLink(u.payCode)} target="_blank" rel="noopener noreferrer">
                              {t("Preview")}
                            </a>
                            <ShareCode
                              card={{
                                label: u.label,
                                link: payUnitLink(u.payCode),
                                heading: "SCAN TO PAY RENT",
                                amount: u.label,
                                line: u.propertyName,
                                payee: payee.name || "Owner",
                                details: ["Scan with your phone camera", "Shows what's due today and opens your UPI app"],
                              }}
                              text={`Pay rent for ${u.label}, ${u.propertyName}: ${payUnitLink(u.payCode)}`}
                            />
                          </div>
                        );
                      const ref = payRef(purpose, u.unitId);
                      const link = upiLink({ upiId: payee.upiId, name: payee.name || "Owner", note: `${PURPOSE_LABEL[purpose]} ${u.label}`, ref });
                      return (
                        <div className="qr-card pay-qr-card" key={u.unitId}>
                          <div className="pay-qr-k">{t("{purpose} · scan with any UPI app", { purpose: purposeLabel })}</div>
                          <QR text={link} size={128} label={t("UPI QR code for {purpose}, {label}", { purpose: purposeLabel, label: u.label })} />
                          <div className="title" style={{ fontWeight: 700 }}>
                            {u.label}
                          </div>
                          <div className="t-sub c2 num">{t("Ref {ref}", { ref })}</div>
                          <ShareCode
                            card={{
                              label: u.label,
                              link,
                              heading: "SCAN TO PAY BY UPI",
                              amount: "Any amount",
                              line: `${PURPOSE_LABEL[purpose]} · ${u.label}`,
                              payee: payee.name || "Owner",
                              details: [`UPI ID: ${payee.upiId}`, "Scan with GPay, PhonePe, Paytm, BHIM or any UPI app", `Ref: ${ref}`],
                            }}
                            text={`${PURPOSE_LABEL[purpose]} for ${u.label}. UPI ID: ${payee.upiId}. Reference: ${ref}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </Section>
              );
            })}
        </>
      )}
    </Page>
  );
}
