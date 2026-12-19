export type TimelineKey = "submitted" | "assigned" | "in_progress" | "done";
export type TimelineState = "done" | "now" | "todo";

export interface TimelineStep {
  key: TimelineKey;
  label: string;
  state: TimelineState;
  at: string | null;
}

export const SYSTEM_UPDATE = /^(Reopened|Marked in progress|Marked done)\.$/;

const LABEL: Record<TimelineKey, string> = {
  submitted: "Submitted",
  assigned: "Assigned",
  in_progress: "In progress",
  done: "Done",
};

const time = (iso: string) => {
  const n = Date.parse(iso);
  return Number.isNaN(n) ? null : n;
};

function latest(comments: { body: string; createdAt: string; photo?: string | null }[], body: string): string | null {
  let best: string | null = null;
  let bestAt = -Infinity;
  for (const c of comments) {
    if (c.photo || c.body !== body) continue;
    const at = time(c.createdAt);
    if (at !== null && at >= bestAt) {
      best = c.createdAt;
      bestAt = at;
    }
  }
  return best;
}

export function requestTimeline(
  request: { status: string; assignedTo: string | null; createdAt: string },
  comments: { body: string; createdAt: string; photo?: string | null }[],
): TimelineStep[] {
  const reopened = latest(comments, "Reopened.");
  const after = (iso: string | null) => (iso && (!reopened || (time(iso) ?? 0) >= (time(reopened) ?? 0)) ? iso : null);
  const reached: Record<TimelineKey, boolean> = {
    submitted: true,
    assigned: !!request.assignedTo,
    in_progress: request.status === "in_progress" || request.status === "done",
    done: request.status === "done",
  };
  const at: Record<TimelineKey, string | null> = {
    submitted: request.createdAt || null,
    assigned: null,
    in_progress: reached.in_progress ? after(latest(comments, "Marked in progress.")) : null,
    done: reached.done ? latest(comments, "Marked done.") : null,
  };
  const keys: TimelineKey[] = ["submitted", "assigned", "in_progress", "done"];
  const last = keys.reduce((n, k, i) => (reached[k] ? i : n), 0);
  const next = reached.done ? -1 : keys.findIndex((k, i) => i > last && !reached[k]);
  return keys.map((key, i) => ({
    key,
    label: LABEL[key],
    state: reached[key] ? "done" : i === next ? "now" : "todo",
    at: at[key],
  }));
}
