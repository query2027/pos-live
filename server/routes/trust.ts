import type { Context, Hono } from "hono";
import { clientErrors, db, feedback } from "../db/index.ts";
import { actorOf, requireClientHeader, roles, type Env } from "../core/auth.ts";
import { body, cappedJson, rateIp, rateLimit } from "../core/http.ts";
import { sha256 } from "../core/util.ts";
import { CLIENT_ERROR_KINDS, cleanRelease, coarseDevice, scrubPath, scrubText } from "../../shared/scrub.ts";
import { logError } from "../core/log.ts";

export const CLIENT_ERROR_MAX_BYTES = 8 * 1024;
export const CLIENT_ERRORS_PER_IP_HOUR = 30;
export const CLIENT_ERRORS_PER_DAY = 2_000;
export const FEEDBACK_PER_HOUR = 5;
export const FEEDBACK_PER_DAY = 20;
export const FEEDBACK_PER_DAY_ALL = 1_000;
export const FEEDBACK_MAX_CHARS = 2_000;

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const accepted = (c: Context) => c.body(null, 204);

export function registerPublicTrustRoutes(api: Hono<Env>) {
  api.post("/client-errors", requireClientHeader, async (c) => {
    const b = await cappedJson(c, CLIENT_ERROR_MAX_BYTES);
    if (b === "too_large") return c.json({ error: "Report too large." }, 413);
    if (!b) return c.json({ error: "Bad report." }, 400);
    const kind = CLIENT_ERROR_KINDS.find((k) => k === b.kind);
    if (!kind) return c.json({ error: "Bad report." }, 400);
    const message = scrubText(b.message, 500);
    if (!message) return accepted(c);
    const stack = scrubText(b.stack, 4000);
    const path = scrubPath(b.path);
    try {
      if (!(await rateLimit(`client-errors-ip:${rateIp(c)}`, CLIENT_ERRORS_PER_IP_HOUR, HOUR))) return accepted(c);
      const fingerprint = (await sha256(`${kind}|${message}|${path}`)).slice(0, 32);
      if (!(await rateLimit(`client-errors-dup:${fingerprint}`, 1, HOUR))) return accepted(c);
      if (!(await rateLimit("client-errors-global", CLIENT_ERRORS_PER_DAY, DAY))) return accepted(c);
      await db.insert(clientErrors).values({
        kind,
        message,
        stack,
        path,
        release: cleanRelease(b.version),
        userAgent: coarseDevice(c.req.header("user-agent")),
      });
    } catch (e) {
      logError("client error report not saved", e);
    }
    return accepted(c);
  });
}

export function registerTrustRoutes(api: Hono<Env>) {
  api.post("/feedback", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const raw = typeof b.message === "string" ? b.message.trim() : "";
    if (!raw) return c.json({ error: "Write a few words first.", code: "feedback_empty" }, 400);
    if (raw.length > FEEDBACK_MAX_CHARS) return c.json({ error: "That's a bit long. Keep it under 2,000 characters.", code: "feedback_long" }, 400);
    const message = scrubText(raw, FEEDBACK_MAX_CHARS);
    const unavailable = () => c.json({ error: "Feedback can't be sent right now. Try again in a few minutes.", code: "feedback_unavailable" }, 503);
    try {
      if (!(await rateLimit(`feedback:${a.id}`, FEEDBACK_PER_HOUR, HOUR)))
        return c.json({ error: "Thanks, we've had several messages from you this hour. Try again later.", code: "feedback_limited" }, 429);
      if (!(await rateLimit(`feedback-day:${a.id}`, FEEDBACK_PER_DAY, DAY)))
        return c.json({ error: "Thanks, we've had a lot of messages from you today. Try again tomorrow.", code: "feedback_limited" }, 429);
      const fingerprint = (await sha256(`${a.id}|${message.toLowerCase().replace(/\s+/g, " ")}`)).slice(0, 32);
      if (!(await rateLimit(`feedback-dup:${fingerprint}`, 1, DAY))) return c.json({ ok: true });
      if (!(await rateLimit("feedback-all", FEEDBACK_PER_DAY_ALL, DAY))) {
        logError("feedback: the daily limit for the whole site was reached");
        return unavailable();
      }
    } catch (e) {
      logError("feedback rate limit unavailable", e);
      return unavailable();
    }
    await db.insert(feedback).values({
      userId: a.id,
      ownerId: a.ownerId,
      role: a.role,
      message,
      release: cleanRelease(b.version),
      userAgent: coarseDevice(c.req.header("user-agent")),
    });
    return c.json({ ok: true });
  });
}
