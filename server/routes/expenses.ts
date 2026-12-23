import type { Hono } from "hono";
import { and, eq, inArray, desc } from "drizzle-orm";
import { db, profiles, properties, expenses } from "../db/index.ts";
import { actorOf, roles, type Env, type Actor } from "../core/auth.ts";
import { loadWorkspace, logActivity } from "../domain/data.ts";
import { body } from "../core/http.ts";
import { announce } from "../domain/notifications.ts";
import { isClientKeyConflict, KEY_TAKEN, offlineKey, cleanInt, cleanStr, todayIST, idParam, optionalDate } from "../core/util.ts";
import { rupees } from "../../shared/format.ts";
import { expenseDateProblem } from "../../shared/validate.ts";
import { ownedProperty } from "./workspace.ts";

async function ownedExpense(a: Actor, id: number) {
  const [row] = await db
    .select({ e: expenses })
    .from(expenses)
    .innerJoin(properties, eq(expenses.propertyId, properties.id))
    .where(and(eq(expenses.id, id), eq(properties.ownerId, a.ownerId)));
  return row?.e;
}

export function registerExpenseRoutes(api: Hono<Env>) {
  api.get("/expenses", roles("owner", "staff"), async (c) => {
    const a = actorOf(c);
    const ws = await loadWorkspace(a.ownerId);
    if (!ws.props.length) return c.json({ rows: [], properties: [] });
    const where =
      a.role === "owner"
        ? inArray(
            expenses.propertyId,
            ws.props.map((p) => p.id),
          )
        : and(
            inArray(
              expenses.propertyId,
              ws.props.map((p) => p.id),
            ),
            eq(expenses.submittedBy, a.id),
          );
    const rows = await db.select().from(expenses).where(where).orderBy(desc(expenses.date), desc(expenses.id));
    const people = await db.select({ id: profiles.id, fullName: profiles.fullName }).from(profiles).where(eq(profiles.ownerId, a.ownerId));
    const nameOf = new Map(people.map((p) => [p.id, p.fullName]));
    const propById = new Map(ws.props.map((p) => [p.id, p.name]));
    return c.json({
      rows: rows.map((e) => ({
        id: e.id,
        propertyId: e.propertyId,
        propertyName: propById.get(e.propertyId) ?? "",
        category: e.category,
        amount: e.amount,
        date: e.date,
        note: e.note,
        approved: e.approved,
        submittedByName: e.submittedBy ? (nameOf.get(e.submittedBy) ?? "") : "",
      })),
      properties: ws.props.map((p) => ({ id: p.id, name: p.name })),
    });
  });

  api.post("/expenses", roles("owner", "staff"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const p = await ownedProperty(a, idParam(b.propertyId));
    if (!p) return c.json({ error: "Choose a property." }, 400);
    const amount = cleanInt(b.amount, 1);
    if (!amount) return c.json({ error: "Enter the amount." }, 400);
    const category = cleanStr(b.category, 40);
    if (!category) return c.json({ error: "Choose a category." }, 400);
    const clientKey = offlineKey(b.clientKey);
    const replayed = async () => {
      if (!clientKey) return null;
      const [old] = await db.select().from(expenses).where(eq(expenses.clientKey, clientKey));
      if (!old) return null;
      return old.submittedBy === a.id && old.propertyId === p.id ? c.json(old) : c.json({ error: KEY_TAKEN }, 409);
    };
    const again = await replayed();
    if (again) return again;
    const date = optionalDate(b.date, todayIST());
    if (!date) return c.json({ error: "Enter a valid date." }, 400);
    const dateProblem = expenseDateProblem(date, todayIST());
    if (dateProblem) return c.json({ error: dateProblem }, 400);
    let e: typeof expenses.$inferSelect;
    try {
      [e] = await db
        .insert(expenses)
        .values({
          propertyId: p.id,
          category,
          amount,
          date,
          note: cleanStr(b.note, 300),
          submittedBy: a.id,
          approved: a.role === "owner",
          clientKey,
        })
        .returning();
    } catch (err) {
      if (isClientKeyConflict(err)) return (await replayed()) ?? c.json({ error: KEY_TAKEN }, 409);
      throw err;
    }
    await logActivity(a.id, "create", "expense", e.id);
    if (!e.approved)
      await announce([
        {
          ownerId: a.ownerId,
          recipientId: a.ownerId,
          kind: "expense_pending",
          title: `Expense to approve: ${rupees(amount)}`,
          body: `${category} at ${p.name} · added by ${a.name || "staff"}`,
          url: "/more/expenses",
          entity: "expense",
          entityId: e.id,
          dedupe: `expense_pending:${e.id}`,
        },
      ]);
    return c.json(e);
  });

  api.post("/expenses/:id/approve", roles("owner"), async (c) => {
    const a = actorOf(c);
    const e = await ownedExpense(a, idParam(c.req.param("id")));
    if (!e) return c.json({ error: "Expense not found." }, 404);
    await db.update(expenses).set({ approved: true }).where(eq(expenses.id, e.id));
    return c.json({ ok: true });
  });

  api.delete("/expenses/:id", roles("owner", "staff"), async (c) => {
    const a = actorOf(c);
    const e = await ownedExpense(a, idParam(c.req.param("id")));
    if (!e) return c.json({ error: "Expense not found." }, 404);
    if (a.role === "staff" && (e.submittedBy !== a.id || e.approved)) return c.json({ error: "Only the owner can remove this." }, 403);
    await db.delete(expenses).where(eq(expenses.id, e.id));
    return c.json({ ok: true });
  });
}
