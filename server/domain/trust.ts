import { and, inArray, lt } from "drizzle-orm";
import { clientErrors, db, deletionRequests, feedback } from "../db/index.ts";

const DAY = 24 * 60 * 60_000;
export const CLIENT_ERROR_RETENTION_DAYS = 30;
export const FEEDBACK_RETENTION_DAYS = 365;
export const CLOSED_DELETION_REQUEST_RETENTION_DAYS = 365;

export interface TrustPruneCounts {
  clientErrors: number;
  feedback: number;
  deletionRequests: number;
}

export async function pruneTrustData(now = Date.now()): Promise<TrustPruneCounts> {
  const errors = await db
    .delete(clientErrors)
    .where(lt(clientErrors.createdAt, new Date(now - CLIENT_ERROR_RETENTION_DAYS * DAY)))
    .returning({ id: clientErrors.id });
  const notes = await db
    .delete(feedback)
    .where(lt(feedback.createdAt, new Date(now - FEEDBACK_RETENTION_DAYS * DAY)))
    .returning({ id: feedback.id });
  const closed = await db
    .delete(deletionRequests)
    .where(
      and(
        inArray(deletionRequests.status, ["approved", "declined", "cancelled"]),
        lt(deletionRequests.createdAt, new Date(now - CLOSED_DELETION_REQUEST_RETENTION_DAYS * DAY)),
      ),
    )
    .returning({ id: deletionRequests.id });
  return { clientErrors: errors.length, feedback: notes.length, deletionRequests: closed.length };
}
