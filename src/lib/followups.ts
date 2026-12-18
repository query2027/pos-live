import { api, invalidate } from "./api";
import { addDays, dateLabel, firstName, monthLabel, rupees, todayISO } from "./format";
import { reminderText, upcomingReminderText } from "./links";
import { tr } from "./i18n";
import type { FollowKind, FollowUp, LedgerRow } from "./types";
import type { IconName } from "../components/icons";

export function dayLabel(d: string, today = todayISO()) {
  if (d === today) return tr("Today");
  if (d === addDays(today, 1)) return tr("Tomorrow");
  if (d === addDays(today, -1)) return tr("Yesterday");
  const wd = new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(d));
  return `${tr(wd)} ${dateLabel(d)}`;
}

function nextDayOfMonth(today: string, n: number) {
  const [y, m, d] = today.split("-").map(Number);
  const pick = d < n ? new Date(Date.UTC(y, m - 1, n)) : new Date(Date.UTC(y, m, n));
  return pick.toISOString().slice(0, 10);
}

export function quickDates(today = todayISO(), withToday = true): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  const add = (value: string, label: string) => {
    if (!out.some((o) => o.value === value)) out.push({ value, label });
  };
  if (withToday) add(today, tr("Today"));
  add(addDays(today, 1), tr("Tomorrow"));
  add(addDays(today, 3), tr("In 3 days"));
  add(addDays(today, 7), tr("In a week"));
  for (const n of [1, 5, 10]) {
    const d = nextDayOfMonth(today, n);
    add(d, dateLabel(d));
  }
  return out.sort((a, b) => a.value.localeCompare(b.value));
}

type Tone = "red" | "purple" | "blue" | "gray" | "orange" | "green";

export function followBadge(f: FollowUp | null | undefined, today = todayISO()): { text: string; tone: Tone; icon: IconName } | null {
  if (!f) return null;
  switch (f.state) {
    case "broken":
      return {
        text: tr("Promise missed · {date}", { date: dateLabel(f.promiseOn) }),
        tone: "red",
        icon: "alert",
      };
    case "promised":
      return {
        text:
          f.promiseOn === today
            ? tr("Promised today")
            : tr("Promised {date}", {
                date: dayLabel(f.promiseOn ?? today, today),
              }),
        tone: "purple",
        icon: "calendar",
      };
    case "follow_up":
      return { text: tr("Follow up today"), tone: "orange", icon: "bell" };
    case "waiting":
      return {
        text: tr("On hold till {date}", {
          date: dayLabel(f.followUpOn ?? today, today),
        }),
        tone: "gray",
        icon: "clock",
      };
  }
  if (f.lastKind === "remind" && f.remindedAt)
    return {
      text: tr("Reminded {when}", { when: ago(f.remindedAt) }),
      tone: "blue",
      icon: "chat",
    };
  return null;
}

export function ago(iso: string, today = todayISO()) {
  const d = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
  const days = Math.round((Date.parse(today) - Date.parse(d)) / 86_400_000);
  if (days <= 0) return tr("today");
  if (days === 1) return tr("yesterday");
  return tr("{n} days ago", { n: days });
}

export const KIND: Record<FollowKind | "remind", { label: string; icon: IconName; tone: string }> = {
  promise: {
    label: "Promised to pay",
    icon: "calendar",
    tone: "var(--purple-fill)",
  },
  call: { label: "Spoke to them", icon: "phone", tone: "var(--accent-fill)" },
  no_answer: { label: "No answer", icon: "phone", tone: "var(--gray-text)" },
  visit: { label: "Visited", icon: "home", tone: "var(--indigo)" },
  note: { label: "Note", icon: "pencil", tone: "var(--teal)" },
  snooze: { label: "Follow up later", icon: "clock", tone: "var(--orange)" },
  remind: { label: "WhatsApp reminder", icon: "chat", tone: "#1c9d4f" },
};

export function smartReminder(
  r: Pick<LedgerRow, "tenantName" | "month" | "balance" | "dueDate" | "unitLabel" | "overdue" | "followUp">,
  owner: string,
  today = todayISO(),
) {
  const f = r.followUp;
  if (f?.state === "broken" && f.promiseOn) {
    const first = firstName(r.tenantName);
    return `Hi ${first}, following up on rent for ${r.unitLabel} for ${monthLabel(r.month, true, "en")}. You'd mentioned you would pay by ${dateLabel(f.promiseOn, false, "en")}, and ${rupees(r.balance)} is still pending. Please pay by UPI from the pOS app and tap "I have paid", or let me know when to expect it. Thank you! – ${owner}`;
  }
  if (!r.overdue && r.dueDate >= today) return upcomingReminderText(r, owner);
  return reminderText(r, owner);
}

export function refreshFollowUps() {
  invalidate("/api/ledger", "/api/dashboard", "/api/collections", "/api/charges", "/api/reminders", "/api/tenants");
}

export interface FollowInput {
  kind: FollowKind;
  note?: string;
  promiseOn?: string | null;
  promiseAmount?: number | null;
  followUpOn?: string | null;
}

export async function logFollowUp(chargeId: number, input: FollowInput) {
  await api(`/api/charges/${chargeId}/followups`, { body: input });
  refreshFollowUps();
}

export async function logFollowUps(ids: number[], input: FollowInput) {
  await api(`/api/charges/bulk/followups`, { body: { ...input, ids } });
  refreshFollowUps();
}

export function markReminded(ids: number[]) {
  if (!ids.length) return;
  void api(`/api/charges/bulk/reminded`, { body: { ids } })
    .then(refreshFollowUps)
    .catch(() => {});
}
