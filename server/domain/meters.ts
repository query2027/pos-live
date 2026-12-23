import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { charges, db, meterReadings, payments, profiles, type Tx } from "../db/index.ts";
import { aiConfigured, confidenceOf, defaultModel, partialReader, replyObject, runVision } from "../core/ai.ts";
import { env, addMonths, monthOf, todayIST } from "../core/util.ts";
import { syncChargeStatus } from "./data.ts";
import { cleanLine } from "../../shared/validate.ts";

export const meterAiEnabled = () => aiConfigured() && env("METER_AI") !== "off";
const MODEL = () => env("METER_AI_MODEL") ?? env("AI_MODEL") ?? defaultModel();

export type MeterKind = "electricity" | "water";

interface MeterGuess {
  reading: number | null;
  confidence: number;
  note: string;
}

function parseGuess(raw: unknown): MeterGuess {
  const j = replyObject(raw);
  if (!j)
    return {
      reading: null,
      confidence: 0,
      note: "Couldn't read this photo. Type the number instead.",
    };
  const n = typeof j.reading === "string" ? Number(j.reading) : j.reading;
  const reading = typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n * 10) / 10 : null;
  const confidence = confidenceOf(j.confidence);
  return {
    reading,
    confidence: reading === null ? 0 : confidence,
    note: cleanLine(j.note, 120),
  };
}

export async function readMeterPhoto(
  bytes: ArrayBuffer,
  mimeType: string,
  kind: MeterKind,
  onPartial?: (partial: Partial<MeterGuess>) => void,
): Promise<MeterGuess> {
  const prompt = [
    `This is a photo of an ${kind === "water" ? "water" : "electricity"} meter in India.`,
    "Read the main cumulative register shown on the meter display or dial counter.",
    kind === "electricity"
      ? "Use the total energy reading in kWh. Ignore voltage, current, time, date, meter serial numbers and maximum-demand screens."
      : "Use the total volume (cubic metres or litres as shown on the main counter). Ignore the serial number and small sub-dials unless they are the decimal part.",
    "Include digits after the decimal point only if the meter clearly shows them (often red digits or after a dot).",
    "If you cannot see a meter reading clearly, return null for reading.",
    "confidence is your probability (0 to 1) that the reading is exactly right. note is a short plain-English remark for the user (max 80 characters).",
    'Reply with JSON only, shaped like {"reading": 12345.6, "confidence": 0.9, "note": "..."}.',
  ].join(" ");
  const reply = await runVision({
    model: MODEL(),
    prompt,
    bytes,
    mimeType,
    maxTokens: 120,
    onText: onPartial ? partialReader<MeterGuess>(onPartial, parseGuess, ["reading"]) : undefined,
    schema: {
      type: "object",
      properties: {
        reading: { type: ["number", "null"] },
        confidence: { type: "number" },
        note: { type: "string" },
      },
      required: ["reading", "confidence", "note"],
    },
  });
  return parseGuess(reply);
}

export async function lastReading(unitId: number, kind: MeterKind) {
  const [r] = await db
    .select()
    .from(meterReadings)
    .where(and(eq(meterReadings.unitId, unitId), eq(meterReadings.kind, kind)))
    .orderBy(desc(meterReadings.readOn), desc(meterReadings.id))
    .limit(1);
  return r ?? null;
}

export async function lastReadings(unitIds: number[]) {
  if (!unitIds.length) return [];
  return db
    .selectDistinctOn([meterReadings.unitId, meterReadings.kind])
    .from(meterReadings)
    .where(inArray(meterReadings.unitId, unitIds))
    .orderBy(meterReadings.unitId, meterReadings.kind, desc(meterReadings.readOn), desc(meterReadings.id));
}

export async function recentUsage(unitId: number, kind: MeterKind, n = 3) {
  const rows = await db
    .select({ usage: meterReadings.usage })
    .from(meterReadings)
    .where(and(eq(meterReadings.unitId, unitId), eq(meterReadings.kind, kind), gt(meterReadings.usage, 0)))
    .orderBy(desc(meterReadings.readOn), desc(meterReadings.id))
    .limit(n);
  return rows.map((r) => r.usage ?? 0);
}

export async function rates(ownerId: string) {
  const [p] = await db.select({ e: profiles.electricityRate, w: profiles.waterRate }).from(profiles).where(eq(profiles.id, ownerId));
  return { electricity: p?.e ?? 0, water: p?.w ?? 0 };
}

export { billFor, effectiveRates, unusualUsage } from "./billing.ts";

const confirmedOn = (chargeId: unknown) =>
  sql`coalesce((select sum(${payments.amount}) from ${payments} where ${payments.chargeId} = ${chargeId} and ${payments.status} = 'confirmed'), 0)`;

export async function applyBillToRent(readingId: number, tenancyId: number, _tx?: Tx): Promise<typeof charges.$inferSelect | null> {
  const [r] = await db.select().from(meterReadings).where(eq(meterReadings.id, readingId));
  if (!r || r.chargeId || r.amount <= 0) return null;
  const month = monthOf(r.readOn ?? todayIST());
  const [found] = await db
    .select({ id: charges.id })
    .from(charges)
    .where(and(eq(charges.tenancyId, tenancyId), inArray(charges.month, [month, addMonths(month, 1)])))
    .orderBy(charges.month)
    .limit(1);
  if (!found) return null;
  const linked = await db
    .update(meterReadings)
    .set({ chargeId: found.id })
    .where(and(eq(meterReadings.id, r.id), isNull(meterReadings.chargeId), gt(meterReadings.amount, 0)))
    .returning({ id: meterReadings.id });
  if (!linked.length) return null;
  await syncChargeStatus(found.id);
  const [ch] = await db.select().from(charges).where(eq(charges.id, found.id));
  return ch ?? null;
}

export async function removeBillFromRent(readingId: number, _tx?: Tx): Promise<"removed" | "none" | "overpaid"> {
  const [r] = await db.select().from(meterReadings).where(eq(meterReadings.id, readingId));
  if (!r?.chargeId) return "none";
  const chargeId = r.chargeId;
  const unlinked = await db
    .update(meterReadings)
    .set({ chargeId: null })
    .where(
      and(
        eq(meterReadings.id, r.id),
        eq(meterReadings.chargeId, chargeId),
        sql`greatest(0, (select ${charges.amount} from ${charges} where ${charges.id} = ${chargeId}) - ${meterReadings.amount}) >= ${confirmedOn(chargeId)}`,
      ),
    )
    .returning({ id: meterReadings.id });
  if (unlinked.length) {
    await syncChargeStatus(chargeId);
    return "removed";
  }
  const [now] = await db.select().from(meterReadings).where(eq(meterReadings.id, r.id));
  return now?.chargeId === chargeId ? "overpaid" : "none";
}
