import { Hono } from "hono";
import { sql } from "drizzle-orm";
import { db } from "./db/index.ts";
import { requireUser, type Env } from "./core/auth.ts";
import { BodyTooLargeError, rateLimit, secret } from "./core/http.ts";
import { getPhoto } from "./core/storage.ts";
import { cronDaily, registerToolRoutes } from "./routes/tools.ts";
import { registerAccountRoutes, registerAuthRoutes } from "./routes/auth.ts";
import { registerPaymentRoutes } from "./routes/payments.ts";
import { registerProofRoutes } from "./routes/proofs.ts";
import { bumpSync } from "./domain/sync.ts";
import { registerLeaseRoutes } from "./routes/leases.ts";
import { registerBillingRoutes } from "./routes/billing.ts";
import { registerNotificationRoutes } from "./routes/notifications.ts";
import { registerDocumentRoutes, registerPublicDocumentRoutes } from "./routes/documents.ts";
import { registerExportRoutes } from "./routes/exports.ts";
import { registerSmartRoutes } from "./routes/smart.ts";
import { registerCollectionRoutes } from "./routes/collections.ts";
import { photoMime, verifySignature, pgErrorOf, APP_VERSION, NotConfiguredError } from "./core/util.ts";
import { registerSessionRoutes } from "./routes/session.ts";
import { registerWorkspaceRoutes } from "./routes/workspace.ts";
import { registerTenantRoutes } from "./routes/tenants.ts";
import { registerRentRoutes } from "./routes/rent.ts";
import { registerRequestRoutes } from "./routes/requests.ts";
import { registerExpenseRoutes } from "./routes/expenses.ts";
import { registerInviteRoutes, registerPublicInviteRoutes } from "./routes/invites.ts";
import { registerPayLinkRoutes, registerPublicPayRoutes } from "./routes/payLinks.ts";
import { registerUnitReceiptRoutes } from "./routes/unitReceipts.ts";
import { registerPublicTrustRoutes, registerTrustRoutes } from "./routes/trust.ts";
import { registerDataRightsRoutes } from "./routes/dataRights.ts";
import { registerPeopleRoutes } from "./routes/people.ts";
import { logError, logWarn, routeLabel } from "./core/log.ts";

const api = new Hono<Env>().basePath("/api");

api.get("/health", async (c) => {
  try {
    await db.run(sql`select 1`);
    return c.json({ ok: true, db: true, version: APP_VERSION });
  } catch (e) {
    logError("health: database check failed", e);
    return c.json({ ok: false, db: false, version: APP_VERSION }, 503);
  }
});

registerAuthRoutes(api);

registerPublicInviteRoutes(api);

api.get("/photos/:key", async (c) => {
  const key = c.req.param("key");
  if (!(await verifySignature(await secret(), key, c.req.query("exp") ?? "", c.req.query("sig") ?? ""))) {
    return c.text("Link expired", 403);
  }
  const blob = await getPhoto(key);
  if (!blob) return c.text("Not found", 404);
  return c.body(blob, 200, {
    "content-type": photoMime(key),
    "x-content-type-options": "nosniff",
    "cache-control": "private, max-age=3600, immutable",
  });
});

api.get("/cron/daily", cronDaily);
api.post("/cron/daily", cronDaily);

registerPublicDocumentRoutes(api);
registerPublicPayRoutes(api);
registerPublicTrustRoutes(api);

api.use("/*", requireUser);

const CHANGES_PER_WINDOW = 300;
const CHANGE_WINDOW_MS = 5 * 60_000;
const OWN_LIMIT = /^\/api\/restore\/photos\//;
api.use("/*", async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD" && !OWN_LIMIT.test(c.req.path)) {
    try {
      if (!(await rateLimit(`changes:${c.get("user").id}`, CHANGES_PER_WINDOW, CHANGE_WINDOW_MS)))
        return c.json({ error: "That's a lot of changes at once. Wait a few minutes and try again.", code: "over_request_rate_limit" }, 429);
    } catch (e) {
      logError("change rate limit unavailable", e);
    }
  }
  await next();
});

const NO_SYNC = /^\/api\/(photos|restore\/photos|payments\/scan|meters\/scan|expenses\/scan|push|notifications|account|auth|session|feedback)(\/|$)/;
api.use("/*", async (c, next) => {
  await next();
  if (c.req.method === "GET" || c.req.method === "HEAD" || c.res.status >= 400 || NO_SYNC.test(c.req.path)) return;
  const a = c.get("actor");
  if (a) await bumpSync(a.ownerId);
});

registerAccountRoutes(api);
registerLeaseRoutes(api);
registerBillingRoutes(api);
registerNotificationRoutes(api);
registerDocumentRoutes(api);
registerExportRoutes(api);
registerSmartRoutes(api);
registerCollectionRoutes(api);
registerSessionRoutes(api);
registerWorkspaceRoutes(api);
registerTenantRoutes(api);
registerRentRoutes(api);
registerRequestRoutes(api);
registerExpenseRoutes(api);
registerInviteRoutes(api);
registerToolRoutes(api);
registerPaymentRoutes(api);
registerPayLinkRoutes(api);
registerProofRoutes(api);
registerUnitReceiptRoutes(api);
registerTrustRoutes(api);
registerDataRightsRoutes(api);
registerPeopleRoutes(api);

api.notFound((c) => c.json({ error: "Not found" }, 404));

const BAD_INPUT_CODES = new Set(["22P02", "22003", "22021", "22P05", "22007", "22008"]);

api.onError((err, c) => {
  if (err instanceof NotConfiguredError) {
    logError(err.message);
    return c.json({ error: "pOS isn't connected to its server yet.", code: "backend_unavailable" }, 503);
  }
  if (err instanceof BodyTooLargeError) return c.json({ error: "That's too much to send at once.", code: "too_large" }, 413);
  const code = pgErrorOf(err)?.code;
  if (code && BAD_INPUT_CODES.has(code)) {
    logWarn("refused a value the database can't store", err);
    return c.json({ error: "Something in this entry isn't valid. Check it and try again." }, 400);
  }
  logError(`request failed: ${routeLabel(c.req.method, c.req.path)}`, err);
  return c.json({ error: "Something went wrong on our side. Please try again." }, 500);
});

export default api;
