import type { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { db, properties, units, tenancies } from "../db/index.ts";
import { actorOf, roles, type Env, type Actor } from "../core/auth.ts";
import { activeTenancyByUnit, ensureCharges, loadWorkspace, logActivity } from "../domain/data.ts";
import { body } from "../core/http.ts";
import { isUniqueConflict, cleanInt, cleanStr, idParam, cleanLine } from "../core/util.ts";
import { nameKey, unitKey } from "../../shared/validate.ts";

const PROPERTY_TAKEN = "You already have a property with this name.";

const UNIT_TAKEN = "This property already has a unit with this name.";

async function propertyNameTaken(ownerId: string, name: string, exceptId = 0) {
  const key = nameKey(name);
  const rows = await db.select({ id: properties.id, name: properties.name }).from(properties).where(eq(properties.ownerId, ownerId));
  return rows.some((r) => r.id !== exceptId && nameKey(r.name) === key);
}

async function unitLabelTaken(propertyId: number, label: string, exceptId = 0) {
  const key = unitKey(label);
  const rows = await db.select({ id: units.id, label: units.label }).from(units).where(eq(units.propertyId, propertyId));
  return rows.some((r) => r.id !== exceptId && unitKey(r.label) === key);
}

export async function ownedProperty(a: Actor, id: number) {
  const [p] = await db
    .select()
    .from(properties)
    .where(and(eq(properties.id, id), eq(properties.ownerId, a.ownerId)));
  return p;
}

export async function ownedUnit(a: Actor, id: number) {
  const [row] = await db
    .select({ u: units, p: properties })
    .from(units)
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .where(and(eq(units.id, id), eq(properties.ownerId, a.ownerId)));
  return row;
}

export function registerWorkspaceRoutes(api: Hono<Env>) {
  api.get("/workspace", roles("owner", "staff"), async (c) => {
    const a = actorOf(c);
    const ws = await loadWorkspace(a.ownerId);
    await ensureCharges(a.ownerId, ws);
    const active = activeTenancyByUnit(ws);
    const tenantById = new Map(ws.tenantRows.map((t) => [t.id, t]));
    return c.json({
      properties: ws.props.map((p) => ({
        id: p.id,
        name: p.name,
        address: p.address,
        units: ws.unitRows
          .filter((u) => u.propertyId === p.id)
          .map((u) => {
            const tn = active.get(u.id);
            const tt = tn ? tenantById.get(tn.tenantId) : undefined;
            return {
              id: u.id,
              label: u.label,
              type: u.type,
              baseRent: u.baseRent,
              tenancy: tn
                ? {
                    id: tn.id,
                    tenantId: tn.tenantId,
                    tenantName: tt?.fullName ?? "",
                    tenantPhone: tt?.phone ?? "",
                    rent: a.role === "owner" ? tn.rent : undefined,
                    endDate: tn.endDate,
                  }
                : null,
            };
          }),
      })),
    });
  });

  api.post("/properties", roles("owner"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const name = cleanLine(b.name, 80);
    if (!name) return c.json({ error: "Give the property a name." }, 400);
    if (await propertyNameTaken(a.ownerId, name)) return c.json({ error: PROPERTY_TAKEN }, 409);
    let p: typeof properties.$inferSelect;
    try {
      [p] = await db
        .insert(properties)
        .values({
          ownerId: a.id,
          name,
          nameKey: nameKey(name),
          address: cleanStr(b.address, 200),
        })
        .returning();
    } catch (e) {
      if (isUniqueConflict(e, "properties_owner_name_key_uq")) return c.json({ error: PROPERTY_TAKEN }, 409);
      throw e;
    }
    await logActivity(a.id, "create", "property", p.id);
    return c.json(p);
  });

  api.patch("/properties/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const p = await ownedProperty(a, idParam(c.req.param("id")));
    if (!p) return c.json({ error: "Property not found." }, 404);
    const b = await body(c);
    if (b.name !== undefined && !cleanLine(b.name, 80)) return c.json({ error: "Give the property a name." }, 400);
    const name = cleanLine(b.name, 80) || p.name;
    if (name !== p.name && (await propertyNameTaken(a.ownerId, name, p.id))) return c.json({ error: PROPERTY_TAKEN }, 409);
    try {
      await db
        .update(properties)
        .set({
          name,
          nameKey: nameKey(name),
          address: typeof b.address === "string" ? cleanStr(b.address, 200) : p.address,
        })
        .where(eq(properties.id, p.id));
    } catch (e) {
      if (isUniqueConflict(e, "properties_owner_name_key_uq")) return c.json({ error: PROPERTY_TAKEN }, 409);
      throw e;
    }
    return c.json({ ok: true });
  });

  api.delete("/properties/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const p = await ownedProperty(a, idParam(c.req.param("id")));
    if (!p) return c.json({ error: "Property not found." }, 404);
    const [busy] = await db
      .select({ id: tenancies.id })
      .from(tenancies)
      .innerJoin(units, eq(tenancies.unitId, units.id))
      .where(and(eq(units.propertyId, p.id), eq(tenancies.status, "active")))
      .limit(1);
    if (busy) return c.json({ error: "End the active tenancies before deleting this property." }, 409);
    await db.delete(properties).where(eq(properties.id, p.id));
    await logActivity(a.id, "delete", "property", p.id);
    return c.json({ ok: true });
  });

  api.post("/units", roles("owner"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const p = await ownedProperty(a, idParam(b.propertyId));
    if (!p) return c.json({ error: "Choose a property." }, 400);
    const label = cleanLine(b.label, 40);
    if (!label || !unitKey(label)) return c.json({ error: "Give the unit a name, like A-101." }, 400);
    const baseRent = b.baseRent === undefined || b.baseRent === "" ? 0 : cleanInt(b.baseRent);
    if (baseRent === null) return c.json({ error: "Enter a valid usual rent." }, 400);
    if (await unitLabelTaken(p.id, label)) return c.json({ error: UNIT_TAKEN }, 409);
    let u: typeof units.$inferSelect;
    try {
      [u] = await db
        .insert(units)
        .values({
          propertyId: p.id,
          label,
          labelKey: unitKey(label),
          type: cleanLine(b.type, 20) || "1BHK",
          baseRent,
        })
        .returning();
    } catch (e) {
      if (isUniqueConflict(e, "units_property_label_key_uq")) return c.json({ error: UNIT_TAKEN }, 409);
      throw e;
    }
    return c.json(u);
  });

  api.patch("/units/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const row = await ownedUnit(a, idParam(c.req.param("id")));
    if (!row) return c.json({ error: "Unit not found." }, 404);
    const b = await body(c);
    const baseRent = b.baseRent === undefined ? row.u.baseRent : b.baseRent === "" ? 0 : cleanInt(b.baseRent);
    if (baseRent === null) return c.json({ error: "Enter a valid usual rent." }, 400);
    const typed = cleanLine(b.label, 40);
    if (b.label !== undefined && (!typed || !unitKey(typed))) return c.json({ error: "Give the unit a name, like A-101." }, 400);
    const label = typed || row.u.label;
    if (unitKey(label) !== unitKey(row.u.label) && (await unitLabelTaken(row.u.propertyId, label, row.u.id))) return c.json({ error: UNIT_TAKEN }, 409);
    try {
      await db
        .update(units)
        .set({
          label,
          labelKey: unitKey(label),
          type: cleanLine(b.type, 20) || row.u.type,
          baseRent,
        })
        .where(eq(units.id, row.u.id));
    } catch (e) {
      if (isUniqueConflict(e, "units_property_label_key_uq")) return c.json({ error: UNIT_TAKEN }, 409);
      throw e;
    }
    return c.json({ ok: true });
  });

  api.delete("/units/:id", roles("owner"), async (c) => {
    const a = actorOf(c);
    const row = await ownedUnit(a, idParam(c.req.param("id")));
    if (!row) return c.json({ error: "Unit not found." }, 404);
    const [busy] = await db
      .select({ id: tenancies.id })
      .from(tenancies)
      .where(and(eq(tenancies.unitId, row.u.id), eq(tenancies.status, "active")))
      .limit(1);
    if (busy) return c.json({ error: `End the active tenancy on ${row.u.label} before deleting it.` }, 409);
    await db.delete(units).where(eq(units.id, row.u.id));
    await logActivity(a.id, "delete", "unit", row.u.id);
    return c.json({ ok: true });
  });
}
