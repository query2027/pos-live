import type { Hono, Context } from "hono";
import { and, eq, inArray, desc, or } from "drizzle-orm";
import { db, profiles, maintenanceRequests, requestComments } from "../db/index.ts";
import { actorOf, roles, type Env, canCommentOnRequest, canReadRequest, type Actor } from "../core/auth.ts";
import { ensureCharges, loadWorkspace, logActivity } from "../domain/data.ts";
import { body, ownedPhotoKeys, secret, signKeys, validPhotoKey } from "../core/http.ts";
import { assistantThrottle, SLOW_DOWN } from "./smart.ts";
import { cleanLang, requestSummary } from "../domain/assistant.ts";
import { announce, workspaceManagers, type NotifyInput } from "../domain/notifications.ts";
import { isClientKeyConflict, KEY_TAKEN, offlineKey, cleanStr, oneOf, signPath, todayIST, idParam } from "../core/util.ts";
import { clip } from "../../shared/validate.ts";

async function requestScope(a: Actor) {
  const ws = await loadWorkspace(a.ownerId);
  await ensureCharges(a.ownerId, ws);
  const unitTenants = new Map<number, number[]>();
  for (const t of ws.tenancyRows) {
    if (t.status !== "active") continue;
    unitTenants.set(t.unitId, [...(unitTenants.get(t.unitId) ?? []), t.tenantId]);
  }
  return { ws, unitTenants };
}

async function readableRequest(a: Actor, id: number) {
  const { ws, unitTenants } = await requestScope(a);
  const [r] = await db.select().from(maintenanceRequests).where(eq(maintenanceRequests.id, id));
  if (!r || !ws.unitRows.some((u) => u.id === r.unitId)) return null;
  const rec = {
    ownerId: a.ownerId,
    unitTenantIds: unitTenants.get(r.unitId) ?? [],
    raisedBy: r.raisedBy,
  };
  if (!canReadRequest(a, rec)) return null;
  return { r, ws, canComment: canCommentOnRequest(a, rec) };
}

async function updateRequest(c: Context<Env>) {
  const a = actorOf(c);
  const found = await readableRequest(a, idParam(c.req.param("id")));
  if (!found) return c.json({ error: "Request not found." }, 404);
  const b = await body(c);
  const patch: Partial<typeof maintenanceRequests.$inferInsert> = {
    updatedAt: new Date(),
  };
  const status = oneOf(b.status, ["open", "in_progress", "done"] as const);
  const baseStatus = oneOf(b.baseStatus, ["open", "in_progress", "done"] as const);
  if (status && baseStatus && found.r.status !== baseStatus && found.r.status !== status)
    return c.json(
      {
        error: `Someone changed this request to "${STATUS_TEXT[found.r.status as keyof typeof STATUS_TEXT] ?? found.r.status}" while you were offline.`,
        code: "conflict",
        current: {
          status: found.r.status,
          priority: found.r.priority,
          assignedTo: found.r.assignedTo,
        },
      },
      409,
    );
  if (status) patch.status = status;
  const priority = oneOf(b.priority, ["low", "medium", "high"] as const);
  if (priority) patch.priority = priority;
  if (b.assignedTo === null) patch.assignedTo = null;
  else if (typeof b.assignedTo === "string") {
    const [p] = await db
      .select()
      .from(profiles)
      .where(and(eq(profiles.id, b.assignedTo), eq(profiles.ownerId, a.ownerId)));
    if (!p || p.role === "tenant") return c.json({ error: "Choose a staff member." }, 400);
    patch.assignedTo = p.id;
  }
  await db.update(maintenanceRequests).set(patch).where(eq(maintenanceRequests.id, found.r.id));
  const notices: NotifyInput[] = [];
  if (status && status !== found.r.status) {
    const label = {
      open: "Reopened",
      in_progress: "Marked in progress",
      done: "Marked done",
    }[status];
    await db.insert(requestComments).values({
      requestId: found.r.id,
      authorId: a.id,
      authorName: a.name,
      body: `${label}.`,
    });
    if (found.r.raisedBy && found.r.raisedBy !== a.id)
      notices.push({
        ownerId: a.ownerId,
        recipientId: found.r.raisedBy,
        kind: "request_update",
        title: `${found.r.title}: ${status === "done" ? "done" : status === "in_progress" ? "in progress" : "reopened"}`,
        body: `${label} by ${a.name || "the team"}.`,
        url: `/requests/${found.r.id}`,
        entity: "request",
        entityId: found.r.id,
        dedupe: `request_update:${found.r.id}:${status}:${Date.now()}`,
      });
  }
  if (patch.assignedTo && patch.assignedTo !== found.r.assignedTo && patch.assignedTo !== a.id)
    notices.push({
      ownerId: a.ownerId,
      recipientId: patch.assignedTo,
      kind: "request_assigned",
      title: `Assigned to you: ${found.r.title}`,
      body: `${a.name || "The owner"} asked you to look at this.`,
      url: `/requests/${found.r.id}`,
      entity: "request",
      entityId: found.r.id,
      dedupe: `request_assigned:${found.r.id}:${patch.assignedTo}:${Date.now()}`,
    });
  await logActivity(a.id, "update", "request", found.r.id);
  if (notices.length) await announce(notices);
  return c.json({ ok: true });
}

const STATUS_TEXT = {
  open: "Open",
  in_progress: "In progress",
  done: "Done",
} as const;

export function registerRequestRoutes(api: Hono<Env>) {
  api.get("/requests", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    const { ws, unitTenants } = await requestScope(a);
    const unitIds = ws.unitRows.map((u) => u.id);
    if (!unitIds.length) return c.json([]);
    const rows = await db.select().from(maintenanceRequests).where(inArray(maintenanceRequests.unitId, unitIds)).orderBy(desc(maintenanceRequests.updatedAt));
    const unitById = new Map(ws.unitRows.map((u) => [u.id, u]));
    const propById = new Map(ws.props.map((p) => [p.id, p]));
    const staff = await db.select({ id: profiles.id, fullName: profiles.fullName }).from(profiles).where(eq(profiles.ownerId, a.ownerId));
    const nameOf = new Map(staff.map((s) => [s.id, s.fullName]));
    return c.json(
      rows
        .filter((r) =>
          canReadRequest(a, {
            ownerId: a.ownerId,
            unitTenantIds: unitTenants.get(r.unitId) ?? [],
            raisedBy: r.raisedBy,
          }),
        )
        .map((r) => {
          const u = unitById.get(r.unitId)!;
          return {
            id: r.id,
            title: r.title,
            status: r.status,
            priority: r.priority,
            unitLabel: u.label,
            propertyName: propById.get(u.propertyId)?.name ?? "",
            raisedByName: r.raisedByName,
            assignedName: r.assignedTo ? (nameOf.get(r.assignedTo) ?? "") : "",
            photoCount: r.photoKeys.length,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
          };
        }),
    );
  });

  api.post("/requests", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const { ws, unitTenants } = await requestScope(a);
    let unitId = idParam(b.unitId);
    if (a.role === "tenant") {
      const mine = [...unitTenants.entries()].filter(([, ts]) => ts.some((t) => a.tenantIds.includes(t))).map(([u]) => u);
      if (!mine.includes(unitId)) unitId = mine[0];
    }
    const clientKey = offlineKey(b.clientKey);
    const replayed = async () => {
      if (!clientKey) return null;
      const [old] = await db.select().from(maintenanceRequests).where(eq(maintenanceRequests.clientKey, clientKey));
      if (!old) return null;
      const own = old.raisedBy === a.id && ws.unitRows.some((u) => u.id === old.unitId);
      return own ? c.json(old) : c.json({ error: KEY_TAKEN }, 409);
    };
    const again = await replayed();
    if (again) return again;
    if (!ws.unitRows.some((u) => u.id === unitId)) return c.json({ error: "Choose a unit." }, 400);
    const title = cleanStr(b.title, 120);
    if (!title) return c.json({ error: "Describe the problem in a few words." }, 400);
    const photoKeys = (await ownedPhotoKeys(a, Array.isArray(b.photoKeys) ? b.photoKeys : [])).slice(0, 6);
    const priority = oneOf(b.priority, ["low", "medium", "high"] as const) ?? "medium";
    let r: typeof maintenanceRequests.$inferSelect;
    try {
      [r] = await db
        .insert(maintenanceRequests)
        .values({
          unitId,
          raisedBy: a.id,
          raisedByName: a.name,
          title,
          description: cleanStr(b.description, 2000),
          priority,
          photoKeys,
          clientKey,
        })
        .returning();
    } catch (e) {
      if (isClientKeyConflict(e)) return (await replayed()) ?? c.json({ error: KEY_TAKEN }, 409);
      throw e;
    }
    await logActivity(a.id, "create", "request", r.id);
    const unit = ws.unitRows.find((u) => u.id === unitId);
    const urgent = priority === "high";
    await announce(
      (await workspaceManagers(a.ownerId, true))
        .filter((id) => id !== a.id)
        .map((recipientId) => ({
          ownerId: a.ownerId,
          recipientId,
          kind: urgent ? ("request_urgent" as const) : ("request_new" as const),
          title: `${urgent ? "Urgent: " : "New request: "}${title}`,
          body: `${unit?.label ?? ""} · raised by ${a.name || "someone"}`,
          url: `/requests/${r.id}`,
          entity: "request",
          entityId: r.id,
          dedupe: `request_new:${r.id}`,
        })),
    );
    return c.json(r);
  });

  api.get("/requests/:id", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    const found = await readableRequest(a, idParam(c.req.param("id")));
    if (!found) return c.json({ error: "Request not found." }, 404);
    const { r, ws } = found;
    const comments = await db.select().from(requestComments).where(eq(requestComments.requestId, r.id)).orderBy(requestComments.createdAt);
    const u = ws.unitRows.find((x) => x.id === r.unitId)!;
    const people = await db
      .select({
        id: profiles.id,
        fullName: profiles.fullName,
        role: profiles.role,
      })
      .from(profiles)
      .where(and(eq(profiles.ownerId, a.ownerId), or(eq(profiles.role, "staff"), eq(profiles.role, "owner"))));
    const s = await secret();
    return c.json({
      request: {
        id: r.id,
        title: r.title,
        description: r.description,
        status: r.status,
        priority: r.priority,
        unitId: r.unitId,
        unitLabel: u.label,
        propertyName: ws.props.find((p) => p.id === u.propertyId)?.name ?? "",
        raisedByName: r.raisedByName,
        assignedTo: r.assignedTo,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        photos: await signKeys(r.photoKeys),
      },
      comments: await Promise.all(
        comments.map(async (cm) => ({
          id: cm.id,
          authorName: cm.authorName,
          mine: cm.authorId === a.id,
          body: cm.body,
          createdAt: cm.createdAt,
          photo: cm.photoPath ? await signPath(s, cm.photoPath) : null,
        })),
      ),
      assignees: a.role === "tenant" ? [] : people.map((p) => ({ id: p.id, name: p.fullName, role: p.role })),
      canComment: found.canComment,
    });
  });

  api.patch("/requests/:id", roles("owner", "staff"), updateRequest);

  api.post("/requests/:id/update", roles("owner", "staff"), updateRequest);

  api.post("/assistant/request/:id", roles("owner", "staff"), async (c) => {
    const a = actorOf(c);
    const found = await readableRequest(a, idParam(c.req.param("id")));
    if (!found) return c.json({ error: "Request not found." }, 404);
    if (!(await assistantThrottle(a.id))) return c.json({ error: SLOW_DOWN }, 429);
    const b = await body(c);
    const { r, ws } = found;
    const u = ws.unitRows.find((x) => x.id === r.unitId);
    const comments = await db.select().from(requestComments).where(eq(requestComments.requestId, r.id)).orderBy(desc(requestComments.createdAt)).limit(12);
    const [assignee] = r.assignedTo ? await db.select({ fullName: profiles.fullName }).from(profiles).where(eq(profiles.id, r.assignedTo)) : [];
    const day = (d: Date | number) => new Date(new Date(d).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const facts = {
      title: r.title,
      description: r.description,
      status: r.status,
      priority: r.priority,
      createdOn: day(r.createdAt),
      updatedOn: day(r.updatedAt),
      today: todayIST(),
      unitLabel: u?.label ?? "",
      propertyName: ws.props.find((p) => p.id === u?.propertyId)?.name ?? "",
      raisedByName: r.raisedByName,
      assignedName: assignee?.fullName ?? "",
      comments: comments.reverse().map((cm) => ({
        authorName: cm.authorName,
        body: clip(cm.body, 400),
        on: day(cm.createdAt),
      })),
    };
    return c.json(
      await requestSummary(a.ownerId, facts, {
        lang: cleanLang(b.lang),
        ai: b.ai !== false,
      }),
    );
  });

  api.post("/requests/:id/comments", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    const found = await readableRequest(a, idParam(c.req.param("id")));
    if (!found) return c.json({ error: "Request not found." }, 404);
    if (!found.canComment) return c.json({ error: "Only the person who raised this request can comment on it." }, 403);
    const b = await body(c);
    const text = cleanStr(b.body, 2000);
    const photo = (await validPhotoKey(a, b.photoKey)) ? (b.photoKey as string) : null;
    const clientKey = offlineKey(b.clientKey);
    const replayed = async () => {
      if (!clientKey) return null;
      const [old] = await db.select().from(requestComments).where(eq(requestComments.clientKey, clientKey));
      if (!old) return null;
      return old.authorId === a.id && old.requestId === found.r.id ? c.json({ ok: true, id: old.id }) : c.json({ error: KEY_TAKEN }, 409);
    };
    const again = await replayed();
    if (again) return again;
    if (!text && !photo) return c.json({ error: "Write a comment or add a photo." }, 400);
    let saved: typeof requestComments.$inferSelect;
    try {
      [saved] = await db
        .insert(requestComments)
        .values({
          requestId: found.r.id,
          authorId: a.id,
          authorName: a.name,
          body: text,
          photoPath: photo,
          clientKey,
        })
        .returning();
    } catch (e) {
      if (isClientKeyConflict(e)) return (await replayed()) ?? c.json({ error: KEY_TAKEN }, 409);
      throw e;
    }
    await db.update(maintenanceRequests).set({ updatedAt: new Date() }).where(eq(maintenanceRequests.id, found.r.id));
    return c.json({ ok: true, id: saved.id });
  });
}
