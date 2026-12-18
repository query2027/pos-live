import { useState } from "react";
import { useApi } from "../../lib/api";
import type { QrResponse } from "../../lib/types";
import { Empty, ErrorState, NavButton, Page, QR, Row, Section, SkeletonPage } from "../../components/kit";
import { useT } from "../../lib/i18n";

const unitLink = (code: string) => `${location.origin}/u/${code}`;

export default function QrCodes() {
  const t = useT();
  const { data, error, loading, reload } = useApi<QrResponse>("/api/qr");
  const [property, setProperty] = useState<string>("");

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

  const properties = [...new Set(data.units.map((u) => u.propertyName))];
  const shown = properties.filter((p) => !property || p === property);
  const print = data.units.length ? <NavButton icon="print" label="Print" accent onClick={() => window.print()} /> : undefined;

  return (
    <Page title={title} back tabs={false} right={print} grouped wide>
      {!data.units.length ? (
        <Empty icon="qr" title="No units yet" text="Add a property and its units, then print a code for each door or meter board." />
      ) : (
        <>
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
          {shown.map((p) => {
            const units = data.units.filter((u) => u.propertyName === p);
            return (
              <Section key={p} title={p}>
                <div className="qr-grid">
                  {units.map((u) => (
                    <div className="qr-card" key={u.unitId}>
                      <QR text={unitLink(u.code)} size={128} label={t("QR code for {label}", { label: u.label })} />
                      <div className="title" style={{ fontWeight: 700 }}>
                        {u.label}
                      </div>
                      <div className="t-sub c2">{u.propertyName}</div>
                      <div className="t-sub c2 no-print">{u.tenantName || t("Vacant")}</div>
                    </div>
                  ))}
                </div>
              </Section>
            );
          })}
        </>
      )}
    </Page>
  );
}
