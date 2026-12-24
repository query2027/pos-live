import { and, eq, gte, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db, maintenanceRequests, profiles } from "../db/index.ts";
import type { Actor } from "../core/auth.ts";
import { startOfDayIST } from "../core/util.ts";
import type { Workspace } from "./data.ts";

type TenancyDates = Pick<Workspace["tenancyRows"][number], "unitId" | "tenantId" | "status" | "startDate">;

export function livingSince(tenantIds: number[], tenancies: TenancyDates[]): Map<number, Date> {
  const out = new Map<number, Date>();
  for (const t of tenancies) if (t.status === "active" && tenantIds.includes(t.tenantId)) out.set(t.unitId, startOfDayIST(t.startDate));
  return out;
}

export function readableRequests(a: Actor, ws: Workspace): SQL {
  const unitIds = ws.unitRows.map((u) => u.id);
  if (!unitIds.length) return sql`false`;
  const inWorkspace = inArray(maintenanceRequests.unitId, unitIds);
  if (a.role !== "tenant") return inWorkspace;
  const otherTenants = db
    .select({ id: profiles.id })
    .from(profiles)
    .where(and(eq(profiles.ownerId, a.ownerId), eq(profiles.role, "tenant")));
  const notAnotherTenants = or(isNull(maintenanceRequests.raisedBy), notInArray(maintenanceRequests.raisedBy, otherTenants));
  const atHome = [...livingSince(a.tenantIds, ws.tenancyRows)].map(([unitId, since]) =>
    and(eq(maintenanceRequests.unitId, unitId), gte(maintenanceRequests.createdAt, since), notAnotherTenants),
  );
  return and(inWorkspace, or(eq(maintenanceRequests.raisedBy, a.id), ...atHome)) ?? sql`false`;
}
