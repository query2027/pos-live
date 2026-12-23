import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { activityLog, collectionNotes, db, profiles } from "../db/index.ts";
import { addDays, todayIST } from "../core/util.ts";
import type { LedgerRow } from "./data.ts";

export const NOTE_KINDS = ["promise", "call", "no_answer", "visit", "note", "snooze"] as const;
type NoteKind = (typeof NOTE_KINDS)[number];
type FollowState = "broken" | "promised" | "follow_up" | "waiting" | null;

export interface FollowUp {
  state: FollowState;
  promiseOn: string | null;
  promiseAmount: number | null;
  followUpOn: string | null;
  lastKind: NoteKind | "remind" | null;
  lastNote: string;
  lastAt: string | null;
  remindedAt: string | null;
  count: number;
  broken: number;
}

interface NoteRow {
  id: number;
  chargeId: number;
  kind: NoteKind;
  note: string;
  promiseOn: string | null;
  promiseAmount: number | null;
  followUpOn: string | null;
  createdAt: string;
  byName: string;
}

type RawNote = typeof collectionNotes.$inferSelect;

async function loadRaw(ownerId: string, chargeIds: number[]) {
  if (!chargeIds.length) return { notes: [] as RawNote[], reminded: new Map<number, Date>() };
  const [notes, reminds] = await db.batch([
    db
      .select()
      .from(collectionNotes)
      .where(and(eq(collectionNotes.ownerId, ownerId), inArray(collectionNotes.chargeId, chargeIds)))
      .orderBy(desc(collectionNotes.createdAt), desc(collectionNotes.id)),
    db
      .select({ entityId: activityLog.entityId, at: activityLog.createdAt })
      .from(activityLog)
      .where(
        and(
          eq(activityLog.action, "remind"),
          eq(activityLog.entity, "charge"),
          inArray(
            activityLog.entityId,
            chargeIds.map((id) => String(id)),
          ),
        ),
      )
      .orderBy(desc(activityLog.createdAt)),
  ]);
  const reminded = new Map<number, Date>();
  for (const r of reminds) {
    const id = Number(r.entityId);
    if (!reminded.has(id)) reminded.set(id, r.at);
  }
  return { notes, reminded };
}

function paidSince(row: Pick<LedgerRow, "payments">, since: Date) {
  return row.payments.filter((p) => (p.status === "confirmed" || p.status === "pending") && new Date(p.createdAt) >= since).reduce((s, p) => s + p.amount, 0);
}

export function summarize(
  row: Pick<LedgerRow, "balance" | "pending" | "payments">,
  notes: RawNote[],
  remindedAt: Date | undefined,
  today = todayIST(),
): FollowUp {
  const promises = notes.filter((n) => n.kind === "promise" && n.promiseOn);
  const latestPromise = promises[0];
  const kept = (p: RawNote) => {
    const since = paidSince(row, p.createdAt);
    return since >= (p.promiseAmount ?? Math.max(1, row.balance + since));
  };
  const broken = promises.filter((p) => (p.promiseOn as string) < today && !kept(p)).length;
  const scheduler = notes.find((n) => n.followUpOn || (n.kind === "promise" && n.promiseOn));
  const followUpOn = scheduler ? (scheduler.followUpOn ?? scheduler.promiseOn) : null;
  const last = notes[0];
  const lastIsRemind = !!remindedAt && (!last || remindedAt > last.createdAt);

  let state: FollowState = null;
  if (row.balance > 0 && row.pending === 0) {
    const promiseLive = !!latestPromise && scheduler === latestPromise && !kept(latestPromise);
    if (promiseLive && (latestPromise.promiseOn as string) < today) state = "broken";
    else if (promiseLive) state = "promised";
    else if (followUpOn && followUpOn > today) state = "waiting";
    else if (followUpOn) state = "follow_up";
  }
  return {
    state,
    promiseOn: latestPromise?.promiseOn ?? null,
    promiseAmount: latestPromise?.promiseAmount ?? null,
    followUpOn,
    lastKind: lastIsRemind ? "remind" : ((last?.kind as NoteKind | undefined) ?? null),
    lastNote: lastIsRemind ? "" : (last?.note ?? ""),
    lastAt: lastIsRemind ? remindedAt!.toISOString() : (last?.createdAt.toISOString() ?? null),
    remindedAt: remindedAt?.toISOString() ?? null,
    count: notes.length,
    broken,
  };
}

export async function followUpsFor(ownerId: string, rows: LedgerRow[]): Promise<Map<number, FollowUp>> {
  const open = rows.filter((r) => r.balance > 0);
  const { notes, reminded } = await loadRaw(
    ownerId,
    open.map((r) => r.id),
  );
  const byCharge = new Map<number, RawNote[]>();
  for (const n of notes) {
    const list = byCharge.get(n.chargeId) ?? [];
    list.push(n);
    byCharge.set(n.chargeId, list);
  }
  const today = todayIST();
  const out = new Map<number, FollowUp>();
  for (const r of open) {
    const list = byCharge.get(r.id) ?? [];
    const at = reminded.get(r.id);
    if (!list.length && !at) continue;
    out.set(r.id, summarize(r, list, at, today));
  }
  return out;
}

export async function notesFor(ownerId: string, chargeId: number): Promise<NoteRow[]> {
  const rows = await db
    .select({ n: collectionNotes, by: profiles.fullName })
    .from(collectionNotes)
    .leftJoin(profiles, eq(collectionNotes.createdBy, profiles.id))
    .where(and(eq(collectionNotes.ownerId, ownerId), eq(collectionNotes.chargeId, chargeId)))
    .orderBy(desc(collectionNotes.createdAt), desc(collectionNotes.id));
  return rows.map(({ n, by }) => ({
    id: n.id,
    chargeId: n.chargeId,
    kind: n.kind as NoteKind,
    note: n.note,
    promiseOn: n.promiseOn,
    promiseAmount: n.promiseAmount,
    followUpOn: n.followUpOn,
    createdAt: n.createdAt.toISOString(),
    byName: by ?? "",
  }));
}

type RoundReason = "broken" | "promise_today" | "follow_up" | "overdue" | "due_today" | "due_soon";

const SOON_DAYS = 2;

const REASON_ORDER: Record<RoundReason, number> = {
  broken: 0,
  promise_today: 1,
  follow_up: 2,
  overdue: 3,
  due_today: 4,
  due_soon: 5,
};

export function buildRound(rows: LedgerRow[], follow: Map<number, FollowUp>, today = todayIST()) {
  const soon = addDays(today, SOON_DAYS);
  const queue: (LedgerRow & {
    reason: RoundReason;
    followUp: FollowUp | null;
  })[] = [];
  const later: (LedgerRow & { followUp: FollowUp })[] = [];
  for (const r of rows) {
    if (r.balance <= 0 || r.pending > 0) continue;
    const f = follow.get(r.id) ?? null;
    let reason: RoundReason | null = null;
    if (f?.state === "broken") reason = "broken";
    else if (f?.state === "promised" && f.promiseOn === today) reason = "promise_today";
    else if (f?.state === "promised" || f?.state === "waiting") {
      later.push({ ...r, followUp: f });
      continue;
    } else if (f?.state === "follow_up") reason = "follow_up";
    else if (r.overdue) reason = "overdue";
    else if (r.dueDate === today) reason = "due_today";
    else if (r.dueDate > today && r.dueDate <= soon) reason = "due_soon";
    if (reason) queue.push({ ...r, reason, followUp: f });
  }
  queue.sort(
    (a, b) =>
      REASON_ORDER[a.reason] - REASON_ORDER[b.reason] ||
      a.dueDate.localeCompare(b.dueDate) ||
      b.balance - a.balance ||
      a.tenantName.localeCompare(b.tenantName),
  );
  later.sort((a, b) => (a.followUp.followUpOn ?? "").localeCompare(b.followUp.followUpOn ?? ""));
  return { queue, later };
}

export async function todaysWork(ownerId: string, rows: LedgerRow[], today = todayIST()) {
  const start = new Date(`${today}T00:00:00+05:30`);
  const ids = rows.map((r) => r.id);
  const [notes, reminds] = ids.length
    ? await db.batch([
        db
          .select({
            kind: collectionNotes.kind,
            chargeId: collectionNotes.chargeId,
          })
          .from(collectionNotes)
          .where(and(eq(collectionNotes.ownerId, ownerId), gte(collectionNotes.createdAt, start))),
        db
          .select({ entityId: activityLog.entityId })
          .from(activityLog)
          .where(
            and(
              eq(activityLog.action, "remind"),
              eq(activityLog.entity, "charge"),
              gte(activityLog.createdAt, start),
              inArray(
                activityLog.entityId,
                ids.map((id) => String(id)),
              ),
            ),
          ),
      ])
    : [[], []];
  let collected = 0;
  let payments = 0;
  for (const r of rows)
    for (const p of r.payments)
      if (p.status === "confirmed" && !p.voidedAt && p.paidOn === today) {
        collected += p.amount;
        payments++;
      }
  const count = (k: string) => notes.filter((n) => n.kind === k).length;
  return {
    collected,
    payments,
    reminded: new Set(reminds.map((r) => r.entityId)).size,
    promises: count("promise"),
    calls: count("call") + count("visit"),
    noAnswer: count("no_answer"),
    snoozed: count("snooze"),
    notes: count("note"),
    touched: new Set([...notes.map((n) => String(n.chargeId)), ...reminds.map((r) => r.entityId)]).size,
  };
}
