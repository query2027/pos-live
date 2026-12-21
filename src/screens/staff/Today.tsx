import { useMemo, type CSSProperties } from "react";
import { useNavigate } from "react-router";
import { useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { features } from "../../lib/features";
import { dateLabel, firstName, longToday, relTime, todayISO } from "../../lib/format";
import type { MetersResponse, Priority, RequestListItem } from "../../lib/types";
import { AccountButton, ErrorState, InlineError, Page, PRIORITY_COLOR, PriorityPill, Row, Section, Skeleton, AiScanCard, Bell } from "../../components/kit";
import { I, Icon, type IconName } from "../../components/icons";
import { haptic } from "../../lib/ui/perf";
import { OutboxButton } from "../../components/OutboxButton";
import "../../styles/ops.css";
import "../../styles/owner.css";
import { useT } from "../../lib/i18n";
import { UpdateReadyCard, WhatsNewCard } from "../../components/UpdateCards";
import { HeroArt } from "../../components/HeroArt";

const RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
const SHOWN = 5;

export default function Today() {
  const t = useT();
  const { me } = useAuth();
  const nav = useNavigate();
  const name = me?.profile?.fullName ?? "";
  const reqs = useApi<RequestListItem[]>("/api/requests");
  const meters = useApi<MetersResponse>(features.meterReadings ? "/api/meters" : null);

  const open = useMemo(
    () => (reqs.data ?? []).filter((r) => r.status !== "done").sort((a, b) => RANK[a.priority] - RANK[b.priority] || b.updatedAt.localeCompare(a.updatedAt)),
    [reqs.data],
  );
  const isMine = (r: RequestListItem) => !!name && r.assignedName === name;
  const mine = open.filter(isMine);
  const rest = open.filter((r) => !isMine(r));

  const month = todayISO().slice(0, 7);
  const occupied = (meters.data?.units ?? []).filter((u) => u.occupied);
  const toRead = occupied.filter((u) => !meters.data?.readings?.some((r) => r.unitId === u.id && r.kind === "electricity" && r.readOn?.slice(0, 7) === month));
  const waiting = meters.data?.pendingCount ?? 0;
  const showMeters = features.meterReadings && !!meters.data && occupied.length > 0;
  const quick: { label: string; icon: IconName; bg: string; run: () => void }[] = [
    ...(features.meterReadings ? [{ label: "Scan a meter", icon: "gauge" as IconName, bg: "var(--teal)", run: () => nav("/meters") }] : []),
    { label: "Log expense", icon: "wallet", bg: "var(--indigo)", run: () => nav("/expenses?new=1") },
    { label: "New request", icon: "wrench", bg: "var(--orange)", run: () => nav("/requests?new=1") },
    { label: "Notifications", icon: "bell", bg: "var(--red)", run: () => nav("/notifications") },
  ];
  const caughtUp = !!reqs.data && !meters.loading && open.length === 0 && (!showMeters || toRead.length === 0);

  return (
    <Page
      title="Today"
      eyebrow={longToday()}
      right={
        <>
          <OutboxButton />
          <Bell />
          <AccountButton />
        </>
      }
    >
      <UpdateReadyCard />
      {reqs.loading ? (
        <Section>
          <Skeleton rows={4} avatar={false} />
        </Section>
      ) : reqs.error || !reqs.data ? (
        <ErrorState error={reqs.error ?? { message: "Couldn't load today's work." }} retry={reqs.reload} />
      ) : (
        <>
          <Section>
            <div className="stats" style={showMeters ? undefined : { gridTemplateColumns: "1fr" }}>
              <button type="button" className="stat stat-btn" style={{ "--tone": "var(--orange)" } as CSSProperties} onClick={() => nav("/requests")}>
                <div className="k">
                  <I.wrench style={{ color: "var(--orange)" }} /> {t("Open requests")}
                </div>
                <div className="v">{open.length}</div>
                <div className="s">
                  {t("{n} urgent", {
                    n: open.filter((r) => r.priority === "high").length,
                  })}
                </div>
              </button>
              {showMeters && (
                <button type="button" className="stat stat-btn" style={{ "--tone": "var(--teal)" } as CSSProperties} onClick={() => nav("/meters")}>
                  <div className="k">
                    <I.gauge style={{ color: "var(--teal)" }} /> {t("Meters to read")}
                  </div>
                  <div className="v">
                    {t("{n} of {n2}", {
                      n: toRead.length,
                      n2: occupied.length,
                    })}
                  </div>
                  <div className="s">{waiting ? t("{waiting} waiting for owner", { waiting }) : t("this month")}</div>
                </button>
              )}
            </div>
          </Section>

          <Section>
            <div className="quick">
              {quick.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  onClick={() => {
                    haptic();
                    q.run();
                  }}
                >
                  <span
                    className="q-ic"
                    style={{
                      background: `linear-gradient(160deg, color-mix(in srgb, ${q.bg} 78%, white), ${q.bg})`,
                    }}
                  >
                    <Icon name={q.icon} />
                  </span>
                  {t(q.label)}
                </button>
              ))}
            </div>
          </Section>

          {caughtUp && (
            <Section>
              <div className="card tight caught-up">
                <HeroArt art="caught-up" size="md" />
                <span className="grow">
                  <span className="t-headline" style={{ display: "block" }}>
                    {t("Nothing left for today")}
                  </span>
                  <span className="t-sub c2">{t("No open requests and every meter is read.")}</span>
                </span>
              </div>
            </Section>
          )}

          {mine.length > 0 && <RequestGroup title="Assigned to you" items={mine} me={name} />}
          {rest.length > 0 && <RequestGroup title={mine.length ? "Other open requests" : "Requests"} items={rest} me={name} />}

          {features.meterReadings && meters.error && (
            <Section>
              <InlineError text="Couldn't load meters to read" error={meters.error} retry={meters.reload} />
            </Section>
          )}

          {showMeters && toRead.length > 0 && (
            <Section
              title="Meters to read"
              action={toRead.length > SHOWN ? <button onClick={() => nav("/meters")}>{t("See all {n}", { n: toRead.length })}</button> : undefined}
              footer={
                waiting
                  ? t("{waiting} {value} waiting for the owner to approve.", {
                      waiting,
                      value: waiting === 1 ? t("reading is") : t("readings are"),
                    })
                  : undefined
              }
            >
              <div className="list">
                {toRead.slice(0, SHOWN).map((u) => (
                  <Row
                    key={u.id}
                    icon="gauge"
                    iconBg="var(--teal)"
                    title={u.label}
                    sub={[u.propertyName, u.last.electricity ? t("Last read {date}", { date: dateLabel(u.last.electricity.readOn) }) : t("No reading yet")]
                      .filter(Boolean)
                      .join(" · ")}
                    end={
                      <span className="mini-btn">
                        <I.camera /> {t("Scan")}
                      </span>
                    }
                    onClick={() => nav(`/meters?unit=${u.id}`)}
                  />
                ))}
              </div>
            </Section>
          )}

          <Section>
            <AiScanCard role="staff" />
          </Section>
        </>
      )}
      <WhatsNewCard />
    </Page>
  );
}

function RequestGroup({ title, items, me }: { title: string; items: RequestListItem[]; me: string }) {
  const t = useT();
  const nav = useNavigate();
  return (
    <Section
      title={title}
      action={items.length > SHOWN ? <button onClick={() => nav("/requests")}>{t("See all {n}", { n: items.length })}</button> : undefined}
    >
      <div className="list">
        {items.slice(0, SHOWN).map((r) => (
          <button type="button" key={r.id} className="row req-row" onClick={() => nav(`/requests/${r.id}`)}>
            <span className="dot" style={{ background: PRIORITY_COLOR[r.priority] }} aria-hidden="true" />
            <span className="grow">
              <span className="title" style={{ display: "block" }}>
                {r.title}
              </span>
              <span className="sub" style={{ display: "block" }}>
                {r.unitLabel} · {r.propertyName}
              </span>
              <span className="req-meta">
                <span>
                  <I.clock /> {relTime(r.updatedAt)}
                </span>
                {r.status === "in_progress" && <span>{t("In progress")}</span>}
                {r.assignedName ? (
                  <span>
                    <I.person /> {me && r.assignedName === me ? t("You") : firstName(r.assignedName)}
                  </span>
                ) : (
                  <span className="c-orange">{t("Unassigned")}</span>
                )}
              </span>
            </span>
            <span className="end">
              <PriorityPill priority={r.priority} />
              <I.chevR className="chev" />
            </span>
          </button>
        ))}
      </div>
    </Section>
  );
}
