import type { Hono } from "hono";
import { eq } from "drizzle-orm";
import { charges, db, payments, properties, tenancies, tenants, units } from "../db/index.ts";
import { actorOf, roles, type Env } from "../core/auth.ts";
import { readCode, signedCode, appOrigin, rateLimit } from "../core/http.ts";
import { computeStatus, idParam } from "../core/util.ts";
import { ownerProfile } from "../domain/data.ts";
import { firstName } from "../../shared/format.ts";
import { chargeForActor } from "./rent.ts";

const NO_STORE = { "cache-control": "no-store" };

async function payLinkFor(origin: string, chargeId: number) {
  const code = await signedCode("pay", chargeId);
  return { code, url: `${origin}/pay/${code}` };
}

export async function publicPayDetails(chargeId: number) {
  const [row] = await db
    .select({
      charge: charges,
      ownerId: properties.ownerId,
      unitLabel: units.label,
      propertyName: properties.name,
      tenantName: tenants.fullName,
    })
    .from(charges)
    .innerJoin(tenancies, eq(charges.tenancyId, tenancies.id))
    .innerJoin(units, eq(tenancies.unitId, units.id))
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .leftJoin(tenants, eq(tenancies.tenantId, tenants.id))
    .where(eq(charges.id, chargeId))
    .limit(1);
  if (!row) return null;
  const pays = await db.select({ amount: payments.amount, status: payments.status }).from(payments).where(eq(payments.chargeId, chargeId));
  const s = computeStatus(row.charge, pays);
  const owner = await ownerProfile(row.ownerId);
  return {
    valid: true,
    status: s.status,
    amount: Math.max(0, s.balance - s.pending),
    balance: s.balance,
    pending: s.pending,
    overdue: s.overdue,
    month: row.charge.month,
    dueDate: row.charge.dueDate,
    unitLabel: row.unitLabel,
    propertyName: row.propertyName,
    tenantFirstName: firstName(row.tenantName ?? ""),
    payee: { name: (owner?.fullName ?? "").trim().slice(0, 80), upiId: (owner?.upiId ?? "").trim() },
  };
}

export function registerPublicPayRoutes(api: Hono<Env>) {
  api.get("/pay/:code", async (c) => {
    const ip = c.req.header("x-real-ip") ?? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
    try {
      if (!(await rateLimit(`pay:${ip}`, 120, 60 * 60_000))) return c.json({ error: "Too many checks. Try again in a while." }, 429);
    } catch (e) {
      console.error("pay link rate limit unavailable", e);
    }
    const id = await readCode("pay", c.req.param("code"));
    const details = id ? await publicPayDetails(id) : null;
    if (!details) return c.json({ valid: false }, 404, NO_STORE);
    return c.json(details, 200, NO_STORE);
  });
}

export function registerPayLinkRoutes(api: Hono<Env>) {
  api.get("/charges/:id/pay-link", roles("owner", "tenant"), async (c) => {
    const row = await chargeForActor(actorOf(c), idParam(c.req.param("id")));
    if (!row) return c.json({ error: "Charge not found." }, 404);
    return c.json(await payLinkFor(appOrigin(c), row.id), 200, NO_STORE);
  });
}
