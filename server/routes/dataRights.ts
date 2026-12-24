import type { Context, Hono } from "hono";
import { actorOf, passwordNeeded, passwordRecent, requirePassword, roles, type Env } from "../core/auth.ts";
import { body, rateLimit } from "../core/http.ts";
import { idParam, todayIST } from "../core/util.ts";
import {
  approveDeletionRequest,
  cancelDeletionRequest,
  cancelOwnerDeletion,
  DataRightsError,
  declineDeletionRequest,
  deletionState,
  listDeletionRequests,
  personalData,
  removeMember,
  requestDeletion,
  scheduleOwnerDeletion,
} from "../domain/dataRights.ts";
import { logActivity } from "../domain/data.ts";
import { buildBackup } from "./exports.ts";
import { logError } from "../core/log.ts";

export const OWNER_DELETE_CONFIRM = "DELETE";
export const DATA_EXPORTS_PER_HOUR = 10;

const HOUR = 60 * 60_000;

async function answer(c: Context<Env>, run: () => Promise<unknown>) {
  try {
    return c.json(await run());
  } catch (e) {
    if (e instanceof DataRightsError) return c.json({ error: e.message, code: e.code }, e.status);
    throw e;
  }
}

export function registerDataRightsRoutes(api: Hono<Env>) {
  const everyone = roles("owner", "staff", "tenant");

  api.get("/account/deletion", everyone, (c) => answer(c, () => deletionState(actorOf(c))));

  api.post("/account/deletion", everyone, async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    if (a.role !== "owner") return answer(c, () => requestDeletion(a, b.reason));
    if (b.confirm !== OWNER_DELETE_CONFIRM) return c.json({ error: `Type ${OWNER_DELETE_CONFIRM} to confirm.`, code: "deletion_confirm_needed" }, 400);
    if (!(await passwordRecent(c))) return passwordNeeded(c);
    return answer(c, () => scheduleOwnerDeletion(a));
  });

  api.delete("/account/deletion", everyone, (c) => {
    const a = actorOf(c);
    return answer(c, () => (a.role === "owner" ? cancelOwnerDeletion(a) : cancelDeletionRequest(a)));
  });

  api.get("/account/data.json", everyone, requirePassword, async (c) => {
    const a = actorOf(c);
    try {
      if (!(await rateLimit(`personal-data:${a.id}`, DATA_EXPORTS_PER_HOUR, HOUR)))
        return c.json({ error: "That's a lot of downloads in an hour. Try again in a while.", code: "data_export_limited" }, 429);
    } catch (e) {
      logError("personal data rate limit unavailable", e);
    }
    const mine = await personalData(a);
    const doc = a.role === "owner" ? { ...mine, workspace: await buildBackup(a.ownerId) } : mine;
    await logActivity(a.id, "export", "personal_data");
    return c.json({ ...doc, exportedOn: todayIST() }, 200, { "cache-control": "private, no-store" });
  });

  api.delete("/members/:id", roles("owner"), requirePassword, (c) => answer(c, () => removeMember(actorOf(c), c.req.param("id"))));

  api.get("/deletion-requests", roles("owner"), async (c) => c.json({ items: await listDeletionRequests(actorOf(c).ownerId) }));

  api.post("/deletion-requests/:id/approve", roles("owner"), (c) => answer(c, () => approveDeletionRequest(actorOf(c), idParam(c.req.param("id")))));

  api.post("/deletion-requests/:id/decline", roles("owner"), async (c) => {
    const b = await body(c);
    return answer(c, () => declineDeletionRequest(actorOf(c), idParam(c.req.param("id")), b.note));
  });
}
