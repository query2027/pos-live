import type { Hono } from "hono";
import { and, eq, inArray, desc, isNull, sql } from "drizzle-orm";
import { db, properties, units, tenants, tenancies, invites, charges, payments, maintenanceRequests } from "../db/index.ts";
import { actorOf, roles, type Env, canReadLedger, canReadTenant, type Actor } from "../core/auth.ts";
import { ensureCharges, loadLedger, loadWorkspace, logActivity } from "../domain/data.ts";
import { body } from "../core/http.ts";
import { followUpsFor } from "../domain/collections.ts";
import { leaseState, recordRevision, repriceMoveOutMonth } from "../domain/leases.ts";
import {
  isClientKeyConflict,
  isUniqueConflict,
  KEY_TAKEN,
  offlineKey,
  cleanDate,
  cleanInt,
  cleanStr,
  monthOf,
  todayIST,
  idParam,
  cleanLine,
} from "../core/util.ts";
import { END_TOO_LATE, normalizeOptionalEmail, normalizePhone, phoneE164, plusYears, tenancyDatesProblem } from "../../shared/validate.ts";
import { ownedUnit } from "./workspace.ts";

const SAME_TENANT = "Someone renting from you now has the same phone number or email. Check it isn't the same person, then save again to add them.";

async function currentTenantWith(ownerId: string, phone: string, email: string) {
  const rows = await db
    .selectDistinct({
      id: tenants.id,
      fullName: tenants.fullName,
      phone: tenants.phone,
      email: tenants.email,
    })
    .from(tenants)
    .innerJoin(tenancies, eq(tenancies.tenantId, tenants.id))
    .where(and(eq(tenants.ownerId, ownerId), eq(tenancies.status, "active")));
  const e164 = phone ? phoneE164(phone) : null;
  return rows
    .sort((x, y) => x.id - y.id)
    .find((r) => (e164 !== null && phoneE164(r.phone) === e164) || (email !== "" && r.email.trim().toLowerCase() === email));
}

async function ownedTenancy(a: Actor, id: number) {
  const [row] = await db
    .select({ tn: tenancies })
    .from(tenancies)
    .innerJoin(units, eq(tenancies.unitId, units.id))
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .where(and(eq(tenancies.id, id), eq(properties.ownerId, a.ownerId)));
  return row?.tn;
}

export function registerTenantRoutes(api: Hono<Env>) {
  api.get("/tenants", roles("owner", "staff"), async (c) => {
    const a = actorOf(c);
    const ws = await loadWorkspace(a.ownerId);
    const isOwner = a.role === "owner";
    let balances = new Map<number, { balance: number; overdue: boolean; awaiting: boolean }>();
    await ensureCharges(a.ownerId, ws);
    if (isOwner) {
      for (const r of await loadLedger(ws)) {
        const cur = balances.get(r.tenantId) ?? {
          balance: 0,
          overdue: false,
          awaiting: false,
        };
        cur.balance += r.balance;
        cur.overdue ||= r.overdue;
        cur.awaiting ||= r.status === "awaiting";
        balances.set(r.tenantId, cur);
      }
    }
    const unitById = new Map(ws.unitRows.map((u) => [u.id, u]));
    const propById = new Map(ws.props.map((p) => [p.id, p]));
    return c.json(
      ws.tenantRows.map((t) => {
        const tn = ws.tenancyRows.find((x) => x.tenantId === t.id && x.status === "active") ?? ws.tenancyRows.find((x) => x.tenantId === t.id);
        const u = tn ? unitById.get(tn.unitId) : undefined;
        return {
          id: t.id,
          fullName: t.fullName,
          phone: t.phone,
          linked: !!t.userId,
          unitLabel: u?.label ?? "",
          propertyName: u ? (propById.get(u.propertyId)?.name ?? "") : "",
          active: tn?.status === "active",
          rent: isOwner ? tn?.rent : undefined,
          ...(isOwner
            ? (balances.get(t.id) ?? {
                balance: 0,
                overdue: false,
                awaiting: false,
              })
            : {}),
        };
      }),
    );
  });

  api.get("/tenants/:id", roles("owner", "staff"), async (c) => {
    const a = actorOf(c);
    const id = idParam(c.req.param("id"));
    const ws = await loadWorkspace(a.ownerId);
    const t = ws.tenantRows.find((x) => x.id === id);
    if (!t || !canReadTenant(a, { ownerId: t.ownerId, tenantId: t.id })) return c.json({ error: "Tenant not found." }, 404);
    const tns = ws.tenancyRows.filter((x) => x.tenantId === id);
    const unitById = new Map(ws.unitRows.map((u) => [u.id, u]));
    const propById = new Map(ws.props.map((p) => [p.id, p]));
    const rawLedger = canReadLedger(a, { ownerId: t.ownerId, tenantId: t.id })
      ? (await ensureCharges(a.ownerId, ws), await loadLedger(ws, { tenancyIds: tns.map((x) => x.id) }))
      : null;
    const followMap = rawLedger && a.role === "owner" ? await followUpsFor(a.ownerId, rawLedger) : null;
    const ledger = rawLedger ? rawLedger.map((r) => (followMap ? { ...r, followUp: followMap.get(r.id) ?? null } : r)) : null;
    const unitIds = tns.map((x) => x.unitId);
    const reqs = unitIds.length
      ? await db.select().from(maintenanceRequests).where(inArray(maintenanceRequests.unitId, unitIds)).orderBy(desc(maintenanceRequests.createdAt)).limit(20)
      : [];
    const openInvite =
      a.role === "owner"
        ? (
            await db
              .select()
              .from(invites)
              .where(and(eq(invites.tenantId, id), isNull(invites.claimedAt)))
              .orderBy(desc(invites.createdAt))
              .limit(1)
          )[0]
        : undefined;
    return c.json({
      tenant: {
        id: t.id,
        fullName: t.fullName,
        phone: t.phone,
        email: t.email,
        idNote: a.role === "owner" ? t.idNote : "",
        emergencyContact: t.emergencyContact,
        moveInDate: t.moveInDate,
        deposit: a.role === "owner" ? t.deposit : undefined,
        linked: !!t.userId,
      },
      tenancies: tns.map((x) => {
        const u = unitById.get(x.unitId)!;
        return {
          id: x.id,
          unitId: x.unitId,
          unitLabel: u.label,
          propertyName: propById.get(u.propertyId)?.name ?? "",
          rent: a.role === "owner" ? x.rent : undefined,
          dueDay: x.dueDay,
          deposit: a.role === "owner" ? x.deposit : undefined,
          startDate: x.startDate,
          endDate: x.endDate,
          moveOutDate: x.moveOutDate,
          status: x.status,
          state: leaseState(x),
        };
      }),
      ledger,
      requests: reqs.map((r) => ({
        id: r.id,
        title: r.title,
        status: r.status,
        priority: r.priority,
        createdAt: r.createdAt,
      })),
      pendingInvite:
        openInvite && openInvite.expiresAt > new Date()
          ? {
              id: openInvite.id,
              token: openInvite.token,
              expiresAt: openInvite.expiresAt,
            }
          : null,
    });
  });

  api.post("/tenants", roles("owner"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const clientKey = offlineKey(b.clientKey);
    const replayed = async () => {
      if (!clientKey) return null;
      const [old] = await db.select().from(tenants).where(eq(tenants.clientKey, clientKey));
      if (!old) return null;
      return old.ownerId === a.ownerId ? c.json(old) : c.json({ error: KEY_TAKEN }, 409);
    };
    const again = await replayed();
    if (again) return again;
    const fullName = cleanLine(b.fullName, 80);
    if (!fullName) return c.json({ error: "Enter the tenant's name." }, 400);
    const row = await ownedUnit(a, idParam(b.unitId));
    if (!row) return c.json({ error: "Choose a unit." }, 400);
    const rent = cleanInt(b.rent, 1);
    if (!rent) return c.json({ error: "Enter the monthly rent." }, 400);
    const startDate = cleanDate(b.startDate);
    if (!startDate) return c.json({ error: "Enter the start date." }, 400);
    const endDate = b.endDate ? cleanDate(b.endDate) : null;
    if (b.endDate && !endDate) return c.json({ error: "Enter a valid end date." }, 400);
    const datesProblem = tenancyDatesProblem(startDate, endDate, todayIST());
    if (datesProblem) return c.json({ error: datesProblem }, 400);
    const phone = normalizePhone(b.phone);
    if (!phone.ok) return c.json({ error: phone.error }, 400);
    const email = normalizeOptionalEmail(b.email);
    if (!email.ok) return c.json({ error: email.error }, 400);
    const deposit = b.deposit === undefined || b.deposit === "" ? 0 : cleanInt(b.deposit);
    if (deposit === null) return c.json({ error: "Enter a valid deposit." }, 400);
    if (b.dueDay !== undefined && b.dueDay !== "" && cleanInt(b.dueDay, 1, 28) === null) return c.json({ error: "The due day must be between 1 and 28." }, 400);
    await ensureCharges(a.ownerId, await loadWorkspace(a.ownerId), true);
    const busyMessage = `${row.u.label} already has an active tenant. End that tenancy first.`;
    const [busy] = await db
      .select()
      .from(tenancies)
      .where(and(eq(tenancies.unitId, row.u.id), eq(tenancies.status, "active")));
    if (busy) return c.json({ error: busyMessage }, 409);
    if (b.confirmDuplicate !== true && (phone.value || email.value)) {
      const same = await currentTenantWith(a.ownerId, phone.value, email.value);
      if (same)
        return c.json(
          {
            error: SAME_TENANT,
            code: "possible_duplicate",
            tenantId: same.id,
            tenantName: same.fullName,
          },
          409,
        );
    }
    const t = await (async () => {
      let created: typeof tenants.$inferSelect;
      try {
        [created] = await db
          .insert(tenants)
          .values({
            ownerId: a.id,
            fullName,
            phone: phone.value,
            email: email.value,
            idNote: cleanStr(b.idNote, 200),
            emergencyContact: cleanStr(b.emergencyContact, 120),
            moveInDate: startDate,
            deposit,
            clientKey,
          })
          .returning();
      } catch (e) {
        if (isClientKeyConflict(e)) return null;
        throw e;
      }
      try {
        await db.insert(tenancies).values({
          unitId: row.u.id,
          tenantId: created.id,
          rent,
          dueDay: cleanInt(b.dueDay, 1, 28) ?? 5,
          deposit,
          startDate,
          endDate,
        });
      } catch (e) {
        await db.delete(tenants).where(eq(tenants.id, created.id));
        if (isUniqueConflict(e, "tenancies_active_unit_uq")) return "busy" as const;
        throw e;
      }
      return created;
    })();
    if (t === "busy") return c.json({ error: busyMessage }, 409);
    if (!t) return (await replayed()) ?? c.json({ error: KEY_TAKEN }, 409);
    await ensureCharges(a.ownerId, undefined, true);
    await logActivity(a.id, "create", "tenant", t.id);
    return c.json(t);
  });

  api.patch("/tenants/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const id = idParam(c.req.param("id"));
    const [t] = await db
      .select()
      .from(tenants)
      .where(and(eq(tenants.id, id), eq(tenants.ownerId, a.ownerId)));
    if (!t) return c.json({ error: "Tenant not found." }, 404);
    const b = await body(c);
    if (b.fullName !== undefined && !cleanLine(b.fullName, 80)) return c.json({ error: "Enter the tenant's name." }, 400);
    const s = (k: string, max: number, cur: string) => (typeof b[k] === "string" ? cleanStr(b[k], max) : cur);
    const phone = b.phone === undefined ? { ok: true as const, value: t.phone } : normalizePhone(b.phone);
    if (!phone.ok) return c.json({ error: phone.error }, 400);
    const email = b.email === undefined ? { ok: true as const, value: t.email } : normalizeOptionalEmail(b.email);
    if (!email.ok) return c.json({ error: email.error }, 400);
    await db
      .update(tenants)
      .set({
        fullName: cleanLine(b.fullName, 80) || t.fullName,
        phone: phone.value,
        email: email.value,
        idNote: s("idNote", 200, t.idNote),
        emergencyContact: s("emergencyContact", 120, t.emergencyContact),
      })
      .where(eq(tenants.id, id));
    return c.json({ ok: true });
  });

  api.patch("/tenancies/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const tn = await ownedTenancy(a, idParam(c.req.param("id")));
    if (!tn) return c.json({ error: "Tenancy not found." }, 404);
    const b = await body(c);
    const clearing = b.endDate === null || b.endDate === "";
    const endDate = clearing ? null : b.endDate !== undefined ? cleanDate(b.endDate) : tn.endDate;
    if (b.endDate !== undefined && !clearing && !endDate) return c.json({ error: "Enter a valid end date." }, 400);
    if (endDate && endDate < tn.startDate) return c.json({ error: "The end date must be after the start date." }, 400);
    if (endDate && endDate !== tn.endDate && endDate > plusYears(tn.startDate, 10)) return c.json({ error: END_TOO_LATE }, 400);
    if (b.dueDay !== undefined && b.dueDay !== "" && cleanInt(b.dueDay, 1, 28) === null) return c.json({ error: "The due day must be between 1 and 28." }, 400);
    const rent = b.rent === undefined ? tn.rent : cleanInt(b.rent, 1);
    if (rent === null) return c.json({ error: "Enter a valid monthly rent." }, 400);
    const deposit = b.deposit === undefined ? tn.deposit : b.deposit === "" ? 0 : cleanInt(b.deposit);
    if (deposit === null) return c.json({ error: "Enter a valid deposit." }, 400);
    const [after] = await db
      .update(tenancies)
      .set({
        rent,
        dueDay: cleanInt(b.dueDay, 1, 28) ?? tn.dueDay,
        deposit,
        endDate,
      })
      .where(eq(tenancies.id, tn.id))
      .returning();
    if (after) await recordRevision(a.ownerId, tn, after, a.id);
    return c.json({ ok: true });
  });

  api.post("/tenancies/:id/end", roles("owner"), async (c) => {
    const a = actorOf(c);
    const tn = await ownedTenancy(a, idParam(c.req.param("id")));
    if (!tn) return c.json({ error: "Tenancy not found." }, 404);
    if (tn.status !== "active") return c.json({ error: "This tenancy has already ended." }, 409);
    const b = await body(c);
    const today = todayIST();
    const endDate = b.endDate ? cleanDate(b.endDate) : today;
    if (!endDate) return c.json({ error: "Enter a valid move-out date." }, 400);
    if (endDate < tn.startDate) return c.json({ error: "The move-out date can't be before the tenancy started." }, 400);
    if (endDate > today) {
      const [updated] = await db
        .update(tenancies)
        .set({ moveOutDate: endDate })
        .where(and(eq(tenancies.id, tn.id), eq(tenancies.status, "active")))
        .returning();
      if (updated) await repriceMoveOutMonth(a.ownerId, updated, tn.moveOutDate);
      await logActivity(a.id, "schedule_end", "tenancy", tn.id);
      return c.json({ ok: true, scheduled: true, endDate });
    }
    const [ended] = await db
      .update(tenancies)
      .set({ status: "ended", moveOutDate: endDate })
      .where(and(eq(tenancies.id, tn.id), eq(tenancies.status, "active")))
      .returning();
    if (!ended) return c.json({ error: "This tenancy has already ended." }, 409);
    await repriceMoveOutMonth(a.ownerId, ended, tn.moveOutDate);
    const later = await db
      .select({ id: charges.id, extra: charges.extra })
      .from(charges)
      .where(and(eq(charges.tenancyId, tn.id), sql`${charges.month} > ${monthOf(endDate)}`));
    const withPays = later.length
      ? new Set(
          (
            await db
              .select({ chargeId: payments.chargeId })
              .from(payments)
              .where(
                inArray(
                  payments.chargeId,
                  later.map((x) => x.id),
                ),
              )
          ).map((x) => x.chargeId),
        )
      : new Set<number>();
    const drop = later.filter((x) => x.extra === 0 && !withPays.has(x.id)).map((x) => x.id);
    if (drop.length) await db.delete(charges).where(inArray(charges.id, drop));
    await logActivity(a.id, "end", "tenancy", tn.id);
    return c.json({
      ok: true,
      scheduled: false,
      endDate,
      removedCharges: drop.length,
    });
  });
}
