import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { useApi } from "../lib/api";
import { useAuth } from "../lib/auth";
import { features } from "../lib/features";
import { phoneLabel, rupees } from "../lib/format";
import { balanceReminderText, telLink, whatsappLink } from "../lib/links";
import { matchPeople, parseIntent } from "../lib/intent";
import { haptic, motionReduced } from "../lib/ui/perf";
import { tr, useT } from "../lib/i18n";
import { openShareQr } from "../lib/ui/shareQr";
import { startTour } from "../lib/ui/tour";
import type { RequestListItem, TenantListItem } from "../lib/types";
import { Icon, I, type IconName } from "./icons";
import { Avatar } from "./kit/avatar";
import { StatusPill } from "./kit/list";
import "../styles/quicksearch.css";

type Item = {
  id: string;
  group: "Smart actions" | "Recent" | "Actions" | "Tenants" | "Requests" | "Go to";
  title: string;
  sub?: string;
  icon: IconName;
  tint: string;
  to: string;
  keywords?: string;
  tel?: string;
  face?: number;
  status?: string;
  flag?: { text: string; tone: "red" | "purple" | "gray" };
  run?: () => void;
};

type Scope = "All" | "Tenants" | "Requests" | "Actions" | "Go to";
const SCOPES: Scope[] = ["All", "Tenants", "Requests", "Actions", "Go to"];
const SCOPE_LABEL: Record<Scope, string> = { All: "All", Tenants: "Tenants", Requests: "Requests", Actions: "Actions", "Go to": "Screens" };
const PER_GROUP = 6;
const PER_SCOPE = 40;
const LEAVE_MS = 150;

const RECENT_KEY = "pos.recent";
const ORDER: Item["group"][] = ["Smart actions", "Recent", "Actions", "Tenants", "Requests", "Go to"];

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}
function pushRecent(id: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 5)));
  } catch {}
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

function score(item: Pick<Item, "title" | "sub" | "keywords">, query: string): number {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const title = norm(item.title);
  const local = norm(tr(item.title));
  const hay = `${title} ${local === title ? "" : `${local} `}${norm(item.sub ?? "")} ${norm(item.keywords ?? "")}`;
  let total = 0;
  for (const w of words) {
    const digits = w.replace(/\D/g, "");
    if (title.startsWith(w) || local.startsWith(w)) total += 6;
    else if (new RegExp(`(^|[\\s,·(-])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`).test(hay)) total += 4;
    else if (hay.includes(w)) total += 2;
    else if (digits.length >= 4 && hay.replace(/\D/g, "").includes(digits)) total += 3;
    else return 0;
  }
  return total;
}

function useItems(open: boolean) {
  const { me } = useAuth();
  const role = me?.profile?.role ?? "owner";
  const tenants = useApi<TenantListItem[]>(open && role === "owner" ? "/api/tenants" : null);
  const requests = useApi<RequestListItem[]>(open ? "/api/requests" : null);

  return useMemo(() => {
    const items: Item[] = [];
    const go = (title: string, to: string, icon: IconName, tint: string, keywords = "") =>
      items.push({
        id: `go:${to}`,
        group: "Go to",
        title,
        to,
        icon,
        tint,
        keywords,
      });
    const act = (title: string, to: string, icon: IconName, tint: string, keywords = "") =>
      items.push({
        id: `act:${to}`,
        group: "Actions",
        title,
        to,
        icon,
        tint,
        keywords,
      });

    const shareQr: Item = {
      id: "act:share-qr",
      group: "Actions",
      title: "Share payment QR",
      to: "",
      icon: "qr",
      tint: "var(--indigo)",
      keywords: "upi qr code collect pay request amount whatsapp gpay phonepe",
      run: () => openShareQr(),
    };

    if (role === "owner") {
      act("Scan a payment screenshot", "/scan", "sparkle", "var(--purple)", "ai upi gpay phonepe paytm whatsapp proof receipt utr record payment");
      items.push(shareQr);
      act("Scan a bill with AI", "/more/expenses?new=1", "camera", "var(--indigo)", "ai expense invoice receipt photo");
      if (features.meterReadings) act("Scan a meter with AI", "/more/meters", "gauge", "var(--teal)", "ai electricity water reading photo");
      act("Add a tenant", "/tenants?new=1", "userPlus", "var(--green)", "new tenant lease move in");
      act("Raise a maintenance request", "/requests?new=1", "wrench", "var(--orange)", "repair complaint issue new");
      act("Add a property", "/more/properties?new=1", "building", "var(--indigo)", "new unit flat house");
      act("Invite someone", "/more/invites?new=1", "send", "var(--teal)", "staff tenant join link");
      act("Verify a receipt", "/verify", "shield", "var(--purple)", "check qr genuine");
      go("Home", "/", "home", "var(--accent)", "dashboard today");
      go("Collection round", "/collect", "compass", "var(--accent)", "collect today round chase promise followup");
      go("Promises & follow-ups", "/rent?view=followups", "calendar", "var(--purple)", "promise snooze hold later followup");
      go("Rent", "/rent", "rupee", "var(--green)", "ledger due overdue collect payments");
      go("Rent calendar", "/rent/calendar", "calendar", "var(--accent)", "calendar month due dates schedule promises");
      go("Overdue rent", "/rent?view=overdue", "alert", "var(--red)", "late unpaid pending defaulters chase");
      go("Payments to confirm", "/rent?view=awaiting", "checkCircle", "var(--purple)", "awaiting claims i have paid verify");
      go("Tenants", "/tenants", "people", "var(--accent)");
      go("Requests", "/requests", "wrench", "var(--orange)", "maintenance");
      go("Properties and units", "/more/properties", "building", "var(--indigo)");
      go("Expenses", "/more/expenses", "wallet", "var(--brown)", "costs bills spend");
      go("Invites", "/more/invites", "send", "var(--teal)");
      go("Receipts and documents", "/more/receipts", "receipt", "var(--purple)", "pdf agreement");
      if (features.meterReadings) go("Meter readings", "/more/meters", "gauge", "var(--yellow)", "electricity water");
      go("Automations", "/more/automations", "bolt", "var(--orange)", "reminders late fee");
      go("Reports", "/more/reports", "chart", "var(--accent)", "income profit tax");
      go("Recurring charges", "/more/recurring", "calendar", "var(--mint)", "maintenance parking");
      go("Statements", "/more/statements", "receipt", "var(--indigo)");
      go("Match bank statement", "/more/match", "bank", "var(--green)", "reconcile csv sms utr credit import");
      go("Unit QR codes", "/more/qr", "qr", "var(--label)", "print sticker");
      go("Export & backup", "/more/backup", "cloudUp", "var(--gray-text)", "export photos zip csv excel json download restore");
      go("Account deletion requests", "/more/deletion-requests", "shield", "var(--indigo)", "delete remove erase account former tenant staff privacy");
    } else if (role === "staff") {
      act("Scan the bill with AI", "/expenses?new=1", "sparkle", "var(--purple)", "ai bill invoice receipt expense photo");
      if (features.meterReadings) act("Scan a meter", "/meters", "sparkle", "var(--teal)", "ai meter photo electricity water reading");
      act("Raise a maintenance request", "/requests?new=1", "wrench", "var(--orange)", "repair new");
      go("Today", "/", "home", "var(--accent)");
      go("Requests", "/requests", "wrench", "var(--orange)", "maintenance");
      go("Units", "/units", "building", "var(--indigo)");
      if (features.meterReadings) go("Meter readings", "/meters", "gauge", "var(--yellow)", "electricity water");
      go("Expenses", "/expenses", "wallet", "var(--brown)");
    } else {
      items.push(shareQr);
      act("Report a payment with a screenshot", "/scan", "sparkle", "var(--purple)", "ai upi gpay phonepe paytm proof paid utr");
      act("Raise a maintenance request", "/requests?new=1", "wrench", "var(--orange)", "repair complaint new");
      go("Home", "/", "home", "var(--accent)", "pay rent due");
      go("Payment history", "/history", "clock", "var(--green)", "receipts paid");
      go("Requests", "/requests", "wrench", "var(--orange)");
      go("My lease", "/lease", "key", "var(--indigo)", "agreement");
      go("Statements", "/statements", "receipt", "var(--purple)");
      go("Profile", "/profile", "person", "var(--accent)");
    }
    items.push({
      id: "act:tour",
      group: "Actions",
      title: "Take the platform tour",
      to: "",
      icon: "compass",
      tint: "var(--teal)",
      keywords: "help guide how to start tutorial walkthrough features",
      run: () => startTour(role),
    });
    go("Notifications", "/notifications", "bell", "var(--red)");
    go("Settings", "/settings", "gear", "var(--gray-text)", "display theme dark text size contrast language password gestures swipe long press");
    go("Delete account", "/settings/delete-account", "trash", "var(--red)", "remove erase close account workspace privacy download my data json");

    for (const t of tenants.data ?? []) {
      const where = [t.unitLabel, t.propertyName].filter(Boolean).join(", ");
      const flag: Item["flag"] =
        t.overdue && t.balance
          ? { text: tr("{amount} overdue", { amount: rupees(t.balance) }), tone: "red" }
          : t.awaiting
            ? { text: tr("To confirm"), tone: "purple" }
            : t.active
              ? undefined
              : { text: tr("Moved out"), tone: "gray" };
      const state = t.overdue && t.balance ? `${rupees(t.balance)} overdue` : t.awaiting ? "payment to confirm" : t.active ? "" : "moved out";
      items.push({
        id: `t:${t.id}`,
        group: "Tenants",
        title: t.fullName,
        sub: where || phoneLabel(t.phone),
        face: t.id,
        flag,
        icon: "person",
        tint: t.overdue ? "var(--red)" : t.awaiting ? "var(--purple)" : "var(--accent)",
        to: `/tenants/${t.id}`,
        keywords: `${t.phone} ${t.propertyName} ${t.unitLabel} ${state}`,
        tel: t.phone || undefined,
      });
    }
    for (const r of requests.data ?? []) {
      items.push({
        id: `r:${r.id}`,
        group: "Requests",
        title: r.title,
        sub: [r.unitLabel, r.priority === "high" && r.status !== "done" ? tr("Urgent") : ""].filter(Boolean).join(" · "),
        status: r.status,
        icon: "wrench",
        tint: r.priority === "high" ? "var(--red)" : "var(--orange)",
        to: `/requests/${r.id}`,
        keywords: `${r.propertyName} ${r.raisedByName} ${r.assignedName} ${r.status.replace(/_/g, " ")} ${r.priority === "high" ? "urgent" : ""}`,
      });
    }
    return {
      items,
      loading: tenants.loading || requests.loading,
      tenants: tenants.data ?? [],
      role,
    };
  }, [role, tenants.data, tenants.loading, requests.data, requests.loading]);
}

const openLink = (href: string) => {
  if (/^https?:/.test(href)) window.open(href, "_blank", "noopener,noreferrer");
  else window.location.href = href;
};

function smartItems(query: string, tenants: TenantListItem[], owner: string, nav: (to: string) => void): Item[] {
  const intent = parseIntent(query);
  if (!intent) return [];
  const people = matchPeople(
    intent.name,
    tenants.filter((t) => t.active || intent.verb !== "record"),
  );
  const out: Item[] = [];
  for (const t of people) {
    const base = { group: "Smart actions" as const, to: "", keywords: "" };
    const where = [t.unitLabel, t.propertyName].filter(Boolean).join(", ");
    if (intent.verb === "call" && t.phone)
      out.push({
        ...base,
        id: `s:call:${t.id}`,
        title: tr("Call {name}", { name: t.fullName }),
        sub: phoneLabel(t.phone),
        icon: "phone",
        tint: "var(--accent)",
        run: () => openLink(telLink(t.phone)),
      });
    else if (intent.verb === "whatsapp" && t.phone)
      out.push({
        ...base,
        id: `s:wa:${t.id}`,
        title: tr("WhatsApp {name}", { name: t.fullName }),
        sub: phoneLabel(t.phone),
        icon: "whatsapp",
        tint: "var(--brand-whatsapp)",
        run: () => openLink(whatsappLink(t.phone, "")),
      });
    else if (intent.verb === "remind" && t.phone)
      out.push({
        ...base,
        id: `s:remind:${t.id}`,
        title: tr("Remind {name} on WhatsApp", { name: t.fullName }),
        sub: t.balance
          ? tr("{amount} pending · message written for you", {
              amount: rupees(t.balance),
            })
          : tr("Nothing due right now · opens a blank message"),
        icon: "whatsapp",
        tint: "var(--brand-whatsapp)",
        run: () => openLink(whatsappLink(t.phone, t.balance ? balanceReminderText(t, owner) : "")),
      });
    else if (intent.verb === "promise")
      out.push({
        ...base,
        id: `s:promise:${t.id}`,
        title: tr("Log promise from {name}", { name: t.fullName }),
        sub: t.balance ? tr("{amount} due · {where}", { amount: rupees(t.balance), where }) : where,
        icon: "calendar",
        tint: "var(--purple)",
        run: () => nav(`/rent?tenant=${t.id}&followup=promise`),
      });
    else if (intent.verb === "snooze")
      out.push({
        ...base,
        id: `s:snooze:${t.id}`,
        title: tr("Follow up later with {name}", { name: t.fullName }),
        sub: t.balance ? tr("{amount} due · {where}", { amount: rupees(t.balance), where }) : where,
        icon: "clock",
        tint: "var(--orange)",
        run: () => nav(`/rent?tenant=${t.id}&followup=snooze`),
      });
    else if (intent.verb === "record")
      out.push({
        ...base,
        id: `s:record:${t.id}`,
        title: intent.amount
          ? tr("Record {amount} from {name}", {
              amount: rupees(intent.amount),
              name: t.fullName,
            })
          : tr("Record a payment from {tenantName}", {
              tenantName: t.fullName,
            }),
        sub: t.balance ? tr("{amount} due · {where}", { amount: rupees(t.balance), where }) : where,
        icon: "rupee",
        tint: "var(--green)",
        run: () => nav(`/rent?tenant=${t.id}&record=1${intent.amount ? `&amount=${intent.amount}` : ""}`),
      });
  }
  return out;
}

function useQuickSearchHotkey(setOpen: (v: boolean) => void) {
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      if ((e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setOpen]);
}

let openState = false;
const subs = new Set<(v: boolean) => void>();
export function openQuickSearch(v = true) {
  openState = v;
  subs.forEach((f) => f(v));
}

export function QuickSearch() {
  const [open, setOpen] = useState(openState);
  useEffect(() => {
    subs.add(setOpen);
    return () => {
      subs.delete(setOpen);
    };
  }, []);
  const set = useCallback((v: boolean) => openQuickSearch(v), []);
  useQuickSearchHotkey(set);
  if (!open) return null;
  return createPortal(<Palette onClose={() => set(false)} />, document.body);
}

function Highlight({ text, query }: { text: string; query: string }) {
  const low = text.toLowerCase();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length || low.length !== text.length) return <>{text}</>;
  const spans: [number, number][] = [];
  for (const w of words) {
    const starts = [...low.matchAll(/[\p{L}\p{M}\p{N}]+/gu)].map((m) => m.index);
    const at = starts.find((i) => low.startsWith(w, i)) ?? low.indexOf(w);
    if (at >= 0) spans.push([at, at + w.length]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const out: ReactNode[] = [];
  let pos = 0;
  for (const [from, to] of spans) {
    if (from < pos) continue;
    out.push(text.slice(pos, from), <mark key={from}>{text.slice(from, to)}</mark>);
    pos = to;
  }
  out.push(text.slice(pos));
  return <>{out}</>;
}

function Lines() {
  return (
    <div className="qs-sec" aria-hidden="true">
      <div className="qs-items">
        {[0, 1, 2].map((i) => (
          <div className="qs-item qs-wait" key={i}>
            <span className="sk qs-wait-ic" />
            <span className="qs-text">
              <span className="sk sk-line" style={{ width: `${54 - i * 9}%` }} />
              <span className="sk sk-line sm" style={{ width: `${34 + i * 6}%` }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const nav = useNavigate();
  const { items, loading, tenants, role } = useItems(true);
  const { me } = useAuth();
  const owner = me?.profile?.fullName || "Owner";
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<Scope>("All");
  const [active, setActive] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const returnTo = useRef<Element | null>(document.activeElement);
  const id = useId();
  const t = useT();
  const touch = useMemo(() => matchMedia("(pointer: coarse)").matches, []);
  const query = q.trim();

  useEffect(() => {
    input.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const back = returnTo.current;
    return () => {
      document.body.style.overflow = prev;
      if (back instanceof HTMLElement) back.focus();
    };
  }, []);

  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(onClose, LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving, onClose]);
  const dismiss = () => (motionReduced() ? onClose() : setLeaving(true));

  const matches = useMemo(() => {
    if (!query) return items;
    return items
      .map((i) => ({ i, s: score(i, query) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => ORDER.indexOf(a.i.group) - ORDER.indexOf(b.i.group) || b.s - a.s)
      .map((x) => x.i);
  }, [query, items]);

  const counts = useMemo(() => {
    const n = new Map<string, number>();
    for (const i of matches) n.set(i.group, (n.get(i.group) ?? 0) + 1);
    return n;
  }, [matches]);
  const scopes = useMemo(() => {
    const has = new Set(items.map((i) => i.group));
    return SCOPES.filter((s) => s === "All" || has.has(s));
  }, [items]);

  const results = useMemo(() => {
    if (scope !== "All") return matches.filter((i) => i.group === scope).slice(0, PER_SCOPE);
    if (!query) {
      const recent = readRecent()
        .map((rid) => items.find((i) => i.id === rid))
        .filter((i): i is Item => !!i)
        .map((i) => ({ ...i, group: "Recent" as const }));
      const shown = new Set(recent.map((r) => r.id));
      return [
        ...recent,
        ...items.filter((i) => i.group === "Actions" && !shown.has(i.id)),
        ...items.filter((i) => i.group === "Go to" && !shown.has(i.id)).slice(0, touch ? undefined : PER_GROUP),
      ];
    }
    const smart = role === "owner" ? smartItems(query, tenants, owner, nav) : [];
    const taken = new Map<string, number>();
    return [
      ...smart,
      ...matches.filter((i) => {
        const n = taken.get(i.group) ?? 0;
        taken.set(i.group, n + 1);
        return n < PER_GROUP;
      }),
    ];
  }, [query, scope, matches, items, touch, role, tenants, owner, nav]);

  const sections = useMemo(() => {
    const out: { group: Item["group"]; from: number; rows: Item[] }[] = [];
    results.forEach((r, i) => {
      const last = out[out.length - 1];
      if (last?.group === r.group) last.rows.push(r);
      else out.push({ group: r.group, from: i, rows: [r] });
    });
    return out;
  }, [results]);

  useEffect(() => {
    setActive(0);
    list.current?.scrollTo({ top: 0 });
  }, [q, scope]);
  useEffect(() => {
    if (active > 0) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
    else list.current?.scrollTo({ top: 0 });
  }, [active]);

  const choose = (item: Item | undefined) => {
    if (!item) return;
    haptic();
    if (item.run) {
      onClose();
      item.run();
      return;
    }
    pushRecent(item.id);
    onClose();
    nav(item.to);
  };

  const pickScope = (s: Scope) => {
    haptic("nav");
    setScope(s);
    if (!touch) input.current?.focus();
  };
  const type = (text: string) => {
    haptic();
    setScope("All");
    setQ(text);
    input.current?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(Math.max(0, results.length - 1), a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === "Home" && results.length) {
      setActive(0);
    } else if (e.key === "End" && results.length) {
      setActive(results.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(results[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      dismiss();
    } else if (e.key === "Tab") {
      e.preventDefault();
      const at = scopes.indexOf(scope);
      setScope(scopes[(at + (e.shiftKey ? scopes.length - 1 : 1)) % scopes.length]);
    }
  };

  const waiting = loading && (scope === "Tenants" || scope === "Requests" || !!query);
  return (
    <div className="qs-root" data-leaving={leaving ? "" : undefined} onMouseDown={(e) => e.target === e.currentTarget && dismiss()}>
      <div className="qs" role="dialog" aria-modal="true" aria-label={t("Quick search")}>
        <div className="qs-bar">
          <div className="qs-field">
            <span className="qs-mono" data-busy={waiting ? "" : undefined} aria-hidden="true">
              <span key={query ? "look" : "rest"} data-look={query ? "" : undefined}>
                🧐
              </span>
            </span>
            <input
              ref={input}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={t("Search tenants, requests, screens…")}
              aria-label={t("Search")}
              role="combobox"
              aria-expanded="true"
              aria-controls={`${id}-list`}
              aria-activedescendant={results[active] ? `${id}-${active}` : undefined}
              aria-autocomplete="list"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="go"
              type="search"
            />
            {q && (
              <button
                type="button"
                className="qs-clear"
                aria-label={t("Clear search")}
                onClick={() => {
                  setQ("");
                  input.current?.focus();
                }}
              >
                <I.x aria-hidden="true" />
              </button>
            )}
          </div>
          <button type="button" className="qs-close" onClick={dismiss} aria-label={t("Close search")} title={t("Close")}>
            <I.x aria-hidden="true" />
            <span className="qs-close-text">{t("Close")}</span>
          </button>
        </div>
        <div className="qs-scopes" role="group" aria-label={t("Filter results")}>
          {scopes.map((s) => {
            const n = s === "All" ? 0 : (counts.get(s) ?? 0);
            return (
              <button key={s} type="button" className="qs-scope" aria-pressed={scope === s} onClick={() => pickScope(s)}>
                {t(SCOPE_LABEL[s])}
                {query && s !== "All" && <span className="qs-n">{n}</span>}
              </button>
            );
          })}
        </div>
        <div
          className="qs-list"
          id={`${id}-list`}
          role="listbox"
          aria-label={t("Results")}
          ref={list}
          onTouchMove={() => document.activeElement === input.current && input.current?.blur()}
        >
          {sections.map((sec) => {
            const total = sec.group === "Smart actions" || sec.group === "Recent" ? sec.rows.length : (counts.get(sec.group) ?? 0);
            const more = !!query && scope === "All" && total > sec.rows.length;
            return (
              <div key={sec.group} className="qs-sec" role="group" aria-label={t(sec.group)}>
                <div className="qs-group" aria-hidden="true">
                  <span>{t(sec.group)}</span>
                  {more && (
                    <button type="button" tabIndex={-1} onClick={() => pickScope(sec.group as Scope)}>
                      {t("See all {n}", { n: total })}
                    </button>
                  )}
                </div>
                <div className="qs-items" role="presentation">
                  {sec.rows.map((r, k) => {
                    const i = sec.from + k;
                    const data = /^[trs]:/.test(r.id);
                    return (
                      <div
                        key={r.id}
                        id={`${id}-${i}`}
                        data-i={i}
                        role="option"
                        aria-selected={i === active}
                        className={`qs-item ${i === active ? "on" : ""} ${r.group === "Smart actions" ? "smart" : ""}`}
                        onMouseMove={() => i !== active && setActive(i)}
                        onClick={() => choose(r)}
                      >
                        {r.face ? (
                          <Avatar name={r.title} tenantId={r.face} />
                        ) : (
                          <span className="qs-ic" style={{ background: r.tint }}>
                            <Icon name={r.icon} />
                          </span>
                        )}
                        <span className="qs-text">
                          <span className="qs-title">
                            <Highlight text={data ? r.title : t(r.title)} query={r.group === "Smart actions" ? "" : query} />
                          </span>
                          {r.sub && (
                            <span className="qs-sub">
                              <Highlight text={r.sub} query={data && r.group !== "Smart actions" ? query : ""} />
                            </span>
                          )}
                        </span>
                        {r.flag && <span className={`pill ${r.flag.tone}`}>{r.flag.text}</span>}
                        {r.status && <StatusPill status={r.status} plain />}
                        {r.tel && (
                          <a
                            className="qs-call"
                            href={telLink(r.tel)}
                            onClick={(e) => e.stopPropagation()}
                            aria-label={t("Call {name}", { name: r.title })}
                            tabIndex={-1}
                          >
                            <I.call aria-hidden="true" />
                          </a>
                        )}
                        <span className="qs-enter" aria-hidden="true">
                          ↵
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
          {!results.length && waiting && <Lines />}
          {!results.length && !waiting && (
            <div className="qs-empty">
              <span className="qs-empty-face" aria-hidden="true">
                🧐
              </span>
              <b>{query ? t("Nothing matches “{q}”", { q: query }) : t("Nothing here yet")}</b>
              {query && <span>{t("Try a name, unit, phone number or screen.")}</span>}
              {query && scope !== "All" && (
                <button type="button" className="chip" onClick={() => pickScope("All")}>
                  {t("Search everything")}
                </button>
              )}
              {query && scope === "All" && role === "owner" && (
                <>
                  <span>{t("You can also type a command:")}</span>
                  <span className="qs-tries">
                    {[
                      ["call ", "call Ravi"],
                      ["remind ", "remind Asha"],
                      ["paid ", "paid 12000 Ravi"],
                    ].map(([start, sample]) => (
                      <button key={start} type="button" className="chip" onClick={() => type(start)}>
                        {sample}
                      </button>
                    ))}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
        <div className="vh" role="status">
          {waiting ? t("Searching…") : query ? (results.length === 1 ? t("1 result") : t("{n} results", { n: results.length })) : ""}
        </div>
        <div className="qs-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> {t("move")}
          </span>
          <span>
            <kbd>↵</kbd> {t("open")}
          </span>
          <span>
            <kbd>Tab</kbd> {t("filter")}
          </span>
          <span>
            <kbd>Esc</kbd> {t("close")}
          </span>
          <span className="qs-tip">
            <kbd>/</kbd> {t("or")} <kbd>Ctrl K</kbd> {t("anywhere")}
          </span>
        </div>
      </div>
    </div>
  );
}
