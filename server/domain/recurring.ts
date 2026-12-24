import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db, expenses, properties, recurringExpenses } from "../db/index.ts";
import { todayIST } from "../core/util.ts";
import { flow } from "./automations.ts";
import { duePeriods, FREQUENCIES, type Frequency } from "./billingRules.ts";
import { notify } from "./notifications.ts";
import { logError } from "../core/log.ts";

type RecurringRow = typeof recurringExpenses.$inferSelect;

export async function firstLogged(ids: number[]): Promise<Map<number, { first: string; last: string; count: number }>> {
  const out = new Map<number, { first: string; last: string; count: number }>();
  if (!ids.length) return out;
  const rows = await db
    .select({
      id: expenses.recurringId,
      first: sql<string>`min(${expenses.date})`,
      last: sql<string>`max(${expenses.date})`,
      count: sql<number>`count(*)`,
    })
    .from(expenses)
    .where(inArray(expenses.recurringId, ids))
    .groupBy(expenses.recurringId);
  for (const r of rows) if (r.id != null) out.set(r.id, { first: r.first, last: r.last, count: Number(r.count) });
  return out;
}

const anchorDay = (rule: Pick<RecurringRow, "nextDate">, first?: string) => Number((first ?? rule.nextDate).slice(8, 10));

const asFrequency = (f: string): Frequency => ((FREQUENCIES as readonly string[]).includes(f) ? (f as Frequency) : "monthly");

async function runRule(rule: RecurringRow, today: string, first?: string): Promise<number> {
  const { dates, next } = duePeriods(rule.nextDate, asFrequency(rule.frequency), today, anchorDay(rule, first));
  if (!dates.length) return 0;
  const values = dates.map((date) => ({
    propertyId: rule.propertyId,
    category: rule.category,
    amount: rule.amount,
    date,
    note: rule.note || "Recurring expense",
    submittedBy: rule.createdBy,
    approved: true,
    recurringId: rule.id,
    period: date.slice(0, 7),
  }));
  const [inserted] = await db.batch([
    db.insert(expenses).values(values).onConflictDoNothing().returning({ id: expenses.id }),
    db
      .update(recurringExpenses)
      .set({ nextDate: next })
      .where(and(eq(recurringExpenses.id, rule.id), eq(recurringExpenses.nextDate, rule.nextDate))),
  ]);
  return inserted.length;
}

export async function generateRecurringExpenses(ownerId: string, today = todayIST(), onlyId?: number): Promise<number> {
  const f = await flow(ownerId, "recurring_expenses");
  if (!f.enabled) return 0;
  const where = and(
    eq(recurringExpenses.ownerId, ownerId),
    eq(recurringExpenses.active, true),
    lte(recurringExpenses.nextDate, today),
    ...(onlyId ? [eq(recurringExpenses.id, onlyId)] : []),
  );
  const rows = await db
    .select({ r: recurringExpenses })
    .from(recurringExpenses)
    .innerJoin(properties, eq(recurringExpenses.propertyId, properties.id))
    .where(and(where, eq(properties.ownerId, ownerId)))
    .limit(20);
  if (!rows.length) return 0;
  const firsts = await firstLogged(rows.map((x) => x.r.id));
  let created = 0;
  for (const { r } of rows) {
    try {
      created += await runRule(r, today, firsts.get(r.id)?.first);
    } catch (e) {
      logError("recurring expense failed", e);
    }
  }
  if (created && !onlyId)
    await notify([
      {
        ownerId,
        recipientId: ownerId,
        kind: "recurring_expense",
        title: `${created} recurring ${created === 1 ? "expense" : "expenses"} logged`,
        body: "Society maintenance, taxes and other regular bills were added to your expenses.",
        url: "/more/expenses",
        entity: "expense",
        dedupe: `recurring_expense:${today}`,
      },
    ]);
  return created;
}
