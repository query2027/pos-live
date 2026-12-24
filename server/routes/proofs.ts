import type { Hono } from "hono";
import { idParam } from "../core/util.ts";
import { and, eq } from "drizzle-orm";
import { charges, db, payments, properties, tenancies, units } from "../db/index.ts";
import { actorOf, roles, type Env, type Actor } from "../core/auth.ts";
import { body, savePhoto, validPhotoKey, isMultipart, readUpload, type Upload, rateLimit } from "../core/http.ts";
import { scanReply } from "../core/stream.ts";
import { getPhoto } from "../core/storage.ts";
import { isAiBusy } from "../core/ai.ts";
import { ensureCharges, loadLedger, loadWorkspace, ownerProfile } from "../domain/data.ts";
import { attachProof, cleanDetails, matchTenancies, proofAiEnabled, proofWarnings, readPaymentProof, type ProofGuess } from "../domain/proofs.ts";
import { syncVersion } from "../domain/sync.ts";
import { logError } from "../core/log.ts";

const mimeOf = (key: string) => (key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");

async function paymentFor(a: Actor, id: number) {
  const [row] = await db
    .select({
      id: payments.id,
      recordedBy: payments.recordedBy,
      tenantId: tenancies.tenantId,
    })
    .from(payments)
    .innerJoin(charges, eq(payments.chargeId, charges.id))
    .innerJoin(tenancies, eq(charges.tenancyId, tenancies.id))
    .innerJoin(units, eq(tenancies.unitId, units.id))
    .innerJoin(properties, eq(units.propertyId, properties.id))
    .where(and(eq(payments.id, id), eq(properties.ownerId, a.ownerId)));
  if (!row) return null;
  if (a.role === "tenant" && !a.tenantIds.includes(row.tenantId)) return null;
  return row;
}

export function registerProofRoutes(api: Hono<Env>) {
  api.get("/sync", roles("owner", "staff", "tenant"), async (c) => {
    const a = actorOf(c);
    c.header("cache-control", "no-store");
    return c.json({ v: await syncVersion(a.ownerId) });
  });

  api.post("/payments/scan", roles("owner", "tenant"), async (c) => {
    const a = actorOf(c);
    let upload: Upload | null = null;
    let photoKey = "";
    if (isMultipart(c)) {
      const up = await readUpload(c, a);
      if (up instanceof Response) return up;
      upload = up;
    } else {
      const b = await body(c);
      if (typeof b.photoKey !== "string" || !(await validPhotoKey(a, b.photoKey))) return c.json({ error: "Add a payment screenshot first." }, 400);
      photoKey = b.photoKey;
    }

    const aiOn = proofAiEnabled();
    if (aiOn) {
      try {
        if (!(await rateLimit(`proof-scan:${a.ownerId}`, 120, 24 * 60 * 60_000)))
          return c.json(
            {
              error: "That's a lot of scans today. Fill in the details yourself.",
            },
            429,
          );
      } catch (e) {
        logError("proof scan rate limit unavailable", e);
        return c.json({ error: "Screenshot reading is temporarily unavailable." }, 503);
      }
    }

    return scanReply(c, async (emit) => {
      const saving = upload ? savePhoto(a, upload.bytes, upload.ext) : Promise.resolve(photoKey);
      const reading = (async (): Promise<{ guess: ProofGuess | null; note: string } | "gone"> => {
        if (!aiOn)
          return {
            guess: null,
            note: "Reading screenshots isn't switched on yet. Fill in the details yourself.",
          };
        const bytes = upload ? upload.bytes : await getPhoto(photoKey);
        if (!bytes) return "gone";
        try {
          const guess = await readPaymentProof(bytes, upload ? upload.mime : mimeOf(photoKey), emit);
          return { guess, note: guess.note };
        } catch (e) {
          if (isAiBusy(e)) return { guess: null, note: "The screenshot reader is busy right now. Fill in the details yourself." };
          logError("proof scan failed", e);
          return {
            guess: null,
            note: "Couldn't read the picture right now. Fill in the details yourself.",
          };
        }
      })();
      const loading = (async () => {
        const ws = await loadWorkspace(a.ownerId);
        await ensureCharges(a.ownerId, ws);
        const tenancyIds =
          a.role === "tenant"
            ? ws.tenancyRows.filter((t) => a.tenantIds.includes(t.tenantId)).map((t) => t.id)
            : ws.tenancyRows.filter((t) => t.status === "active").map((t) => t.id);
        return { ws, tenancyIds, ledger: await loadLedger(ws, { tenancyIds }) };
      })();
      const [key, read, { ws, tenancyIds, ledger }, owner] = await Promise.all([saving, reading, loading, ownerProfile(a.ownerId)]);
      if (read === "gone")
        return {
          body: { error: "That picture is no longer available. Add it again." },
          status: 404,
        };
      const { guess, note } = read;

      const empty: ProofGuess = {
        amount: null,
        paidOn: null,
        payerName: "",
        payerUpi: "",
        payerPhone: "",
        payeeName: "",
        payeeUpi: "",
        utr: "",
        app: "",
        method: null,
        status: "unknown",
        chatContact: "",
        remark: "",
        confidence: 0,
        note: "",
      };
      const g = guess ?? empty;
      const matches = matchTenancies(ws, ledger, g).filter((m) => tenancyIds.includes(m.tenancyId));
      const best = matches[0] ?? null;
      const warnings = guess ? await proofWarnings(a.ownerId, g, owner ?? null, best) : [];
      return {
        body: {
          key,
          ai: !!guess,
          read: { ...g, note },
          matches,
          confident: !!best && best.score >= 60 && (matches[1]?.score ?? 0) <= best.score - 25,
          warnings,
        },
      };
    });
  });

  api.post("/payments/:id/proof", roles("owner", "tenant"), async (c) => {
    const a = actorOf(c);
    const b = await body(c);
    const p = await paymentFor(a, idParam(c.req.param("id")));
    if (!p) return c.json({ error: "Payment not found." }, 404);
    if (a.role === "tenant" && p.recordedBy !== a.id) return c.json({ error: "You can add a screenshot only to payments you reported." }, 403);
    if (typeof b.photoKey !== "string" || !(await validPhotoKey(a, b.photoKey))) return c.json({ error: "Add a payment screenshot first." }, 400);
    await attachProof(a.ownerId, p.id, b.photoKey, a.id, cleanDetails(b.details));
    return c.json({ ok: true });
  });
}

export async function attachProofFromBody(a: Actor, paymentId: number | null | undefined, b: Record<string, unknown>) {
  if (!paymentId || typeof b.proofKey !== "string" || !b.proofKey) return;
  try {
    if (!(await validPhotoKey(a, b.proofKey))) return;
    await attachProof(a.ownerId, paymentId, b.proofKey, a.id, cleanDetails(b.proofDetails));
  } catch (e) {
    logError("attaching payment proof failed", e);
  }
}
