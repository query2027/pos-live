import { useState } from "react";
import { useNavigate } from "react-router";
import { useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { backupIsStale, type BackupStatus, type Dashboard, type WorkspaceResponse } from "../../lib/types";
import { features, type FeatureKey } from "../../lib/features";
import { relTime } from "../../lib/format";
import { Empty, Page, Row, Section, StateNote } from "../../components/kit";
import { I, type IconName } from "../../components/icons";
import { QuickDuo } from "../../components/QuickActions";
import { IconTile } from "../../components/ClayIcon";
import { haptic } from "../../lib/ui/perf";
import "../../styles/owner.css";
import { useT } from "../../lib/i18n";

const LOCKED: {
  key: FeatureKey;
  to: string;
  title: string;
  sub: string;
  icon: IconName;
  bg: string;
}[] = [
  {
    key: "receipts",
    to: "/more/receipts",
    title: "Receipts & agreements",
    sub: "PDF rent receipts and rental agreements",
    icon: "receipt",
    bg: "var(--teal)",
  },
  {
    key: "meterReadings",
    to: "/more/meters",
    title: "Meter readings",
    sub: "Snap the meter, get the bill",
    icon: "gauge",
    bg: "var(--yellow)",
  },
  {
    key: "automations",
    to: "/more/automations",
    title: "Automations",
    sub: "Reading → bill → receipt → reminder",
    icon: "bolt",
    bg: "var(--purple)",
  },
  {
    key: "reports",
    to: "/more/reports",
    title: "Reports & insights",
    sub: "Income, expenses, profit, occupancy",
    icon: "chart",
    bg: "var(--pink)",
  },
];

interface HubItem {
  to: string;
  title: string;
  sub: string;
  icon: IconName;
  bg: string;
  words: string;
  value?: string;
  badge?: string;
  short?: string;
  locked?: boolean;
}

export default function More() {
  const t = useT();
  const { me } = useAuth();
  const ws = useApi<WorkspaceResponse>("/api/workspace");
  const dash = useApi<Dashboard>("/api/dashboard");
  const backup = useApi<BackupStatus>("/api/backup/status");
  const [q, setQ] = useState("");
  const nav = useNavigate();
  const name = me?.profile?.fullName || me?.user.email || "You";
  const units = (ws.data?.properties ?? []).reduce((s, p) => s + p.units.length, 0);
  const pending = dash.data?.pendingExpenseCount ?? 0;
  const anyLocked = LOCKED.some((f) => !features[f.key]);
  const tool = (k: FeatureKey) => {
    const f = LOCKED.find((x) => x.key === k)!;
    return {
      to: f.to,
      title: f.title,
      sub: f.sub,
      icon: f.icon,
      bg: f.bg,
      locked: !features[k],
    };
  };

  const backupStale = backupIsStale(backup.data);
  const tiles: HubItem[] = [
    {
      to: "/more/expenses",
      title: "Expenses",
      sub: "Repairs, utilities and staff entries",
      short: pending ? t("{n} to approve", { n: pending }) : t("Repairs and bills"),
      icon: "wallet",
      bg: "var(--indigo)",
      words: "cost spend bill repair approve",
      badge: pending ? String(pending) : undefined,
    },
    {
      to: "/more/properties",
      title: "Properties & units",
      sub: "Rent, due day and utility rates",
      short: ws.data ? t("{n} · {units} units", { n: ws.data.properties.length, units }) : t("Rent, due day and rates"),
      icon: "building",
      bg: "var(--accent)",
      words: "flat unit house building rent address rate",
    },
    {
      to: "/more/invites",
      title: "Invites & people",
      sub: "Tenants and staff join with a link and PIN",
      short: t("Link, QR or PIN"),
      icon: "userPlus",
      bg: "var(--green)",
      words: "invite tenant staff caretaker join link pin qr whatsapp",
    },
    {
      to: "/more/backup",
      title: "Export & backup",
      sub: "Photos, spreadsheets and full backup in one ZIP",
      short: backupStale ? t("Back up now") : backup.data?.lastBackupAt ? relTime(backup.data.lastBackupAt) : t("Photos, sheets, backup"),
      icon: "restore",
      bg: "var(--teal)",
      words: "export photos zip excel csv backup download json data restore recover import undo",
      badge: backupStale ? "!" : undefined,
    },
  ];

  const groups: { title: string; items: HubItem[] }[] = [
    {
      title: "Money",
      items: [
        {
          to: "/more/recurring",
          title: "Recurring expenses",
          sub: "Society maintenance, tax and regular bills",
          icon: "calendar",
          bg: "var(--orange)",
          words: "repeat monthly yearly maintenance society tax internet subscription",
        },
        {
          ...tool("receipts"),
          words: "pdf receipt agreement lease document share",
        },
        {
          to: "/more/statements",
          title: "Rent statements",
          sub: "Monthly, yearly and FY statements for HRA",
          icon: "print",
          bg: "var(--accent)",
          words: "hra pan tax statement financial year annual",
        },
        {
          to: "/more/match",
          title: "Match bank statement",
          sub: "Paste a statement, record each credit in one tap",
          icon: "bank",
          bg: "var(--green)",
          words: "bank statement csv sms reconcile match utr credit passbook import",
        },
        {
          ...tool("reports"),
          words: "income profit tax financial year csv export occupancy late",
        },
      ],
    },
    {
      title: "Property",
      items: [
        {
          ...tool("meterReadings"),
          words: "electricity water meter reading bill photo",
        },
        {
          to: "/more/qr",
          title: "Smart QR codes",
          sub: "Print a code for each unit: pay, report, read meters",
          icon: "qr",
          bg: "var(--indigo)",
          words: "qr code scan poster sticker print door",
        },
      ],
    },
    {
      title: "Automation",
      items: [
        {
          ...tool("automations"),
          words: "reminder whatsapp auto workflow schedule",
        },
      ],
    },
    {
      title: "App",
      items: [
        {
          to: "/notifications",
          title: "Notifications",
          sub: "Payments, requests, leases and alerts",
          icon: "bell",
          bg: "var(--red)",
          words: "alert inbox push bell notification",
        },
        {
          to: "/settings",
          title: "Settings",
          sub: "Profile, UPI ID, appearance, install",
          icon: "gear",
          bg: "var(--label-2)",
          words: "upi profile dark lite theme install password sign out",
        },
        {
          to: "/more/deletion-requests",
          title: "Account deletion requests",
          sub: "Tenants and staff who asked to delete their account",
          icon: "shield",
          bg: "var(--indigo)",
          words: "delete account remove erase privacy data request leave former tenant staff",
        },
        {
          to: "/?tour=1",
          title: "Platform tour",
          sub: "A one-minute walk through the app",
          icon: "compass",
          bg: "var(--teal)",
          words: "help guide tutorial how start learn features walkthrough",
        },
      ],
    },
  ];

  const s = q.trim().toLowerCase();
  const matches = s
    ? [...tiles, ...groups.flatMap((g) => g.items)].filter((i) => [i.title, t(i.title), i.sub, t(i.sub), i.words].some((x) => x.toLowerCase().includes(s)))
    : [];

  const line = (i: HubItem) => (
    <Row
      key={i.to}
      className="wrap-text"
      icon={i.icon}
      iconBg={i.bg}
      title={i.title}
      sub={i.sub}
      value={i.value && t(i.value)}
      end={
        i.badge ? (
          <span className="pill purple">{i.short ?? t(i.badge)}</span>
        ) : i.locked ? (
          <span className="lock-badge">
            <I.lock /> {t("Soon")}
          </span>
        ) : undefined
      }
      chevron
      to={i.to}
    />
  );

  return (
    <Page title="More" wide>
      <div className="hub-search">
        <label className="search">
          <I.search />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("Search tools and settings")}
            aria-label={t("Search tools and settings")}
          />
        </label>
      </div>

      {s ? (
        matches.length ? (
          <Section title="Results">
            <div className="list icons">{matches.map(line)}</div>
          </Section>
        ) : (
          <Empty icon="search" art="search" title="No matches" text={t("Nothing in More matches “{q}”.", { q })} />
        )
      ) : (
        <>
          <section className="section account-card">
            <div className="list">
              <Row
                avatar={name}
                title={<span>{name}</span>}
                sub={me?.profile?.upiId ? t("UPI {upiId}", { upiId: me.profile.upiId }) : t("Add your UPI ID so tenants can pay")}
                chevron
                to="/settings"
              />
            </div>
          </section>

          {backupStale && (
            <section className="section">
              <StateNote
                tone="warn"
                icon="restore"
                action={
                  <button type="button" className="btn tinted sm" onClick={() => nav("/more/backup")}>
                    {t("Back up")}
                  </button>
                }
              >
                {backup.data?.lastBackupAt
                  ? t("Your last backup was {value}. Download a fresh copy so nothing is lost.", { value: relTime(backup.data.lastBackupAt) })
                  : t("You haven't downloaded a backup yet. Keep a copy of your records somewhere safe.")}
              </StateNote>
            </section>
          )}

          <Section>
            <QuickDuo role="owner" />
          </Section>

          <section className="section tiles-wrap" aria-label={t("Shortcuts")}>
            <div className="tiles">
              {tiles.map((i) => (
                <button
                  key={i.to}
                  type="button"
                  className="tile"
                  onClick={() => {
                    haptic();
                    nav(i.to);
                  }}
                >
                  <IconTile icon={i.icon} bg={i.bg} />
                  <span>
                    <b>{t(i.title)}</b>
                    <small className={i.badge ? "c-orange" : undefined}>{i.short}</small>
                  </span>
                  {i.badge && (
                    <span className="tile-badge" aria-hidden="true">
                      {i.badge}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>

          <div className="hub-grid">
            {groups.map((g) => (
              <Section
                key={g.title}
                title={g.title}
                footer={
                  g.title === "Automation"
                    ? anyLocked
                      ? t("Tools marked Soon are on the way. Preview them now; they switch on in a later update.")
                      : t("Receipts go out when you confirm a payment, meter bills join the rent, and reminders line up on their own.")
                    : undefined
                }
              >
                <div className="list icons">{g.items.map(line)}</div>
              </Section>
            ))}
          </div>
          <div className="center-text t-foot c2" style={{ padding: "0 0 12px" }}>
            {t("pOS · v")}
            {__APP_VERSION__}
          </div>
        </>
      )}
    </Page>
  );
}
