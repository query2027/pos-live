import { dateLabel, daysFromToday, rupees } from "./format.ts";
import { tr } from "./i18n.ts";
import type { LeaseState, LeaseTerm } from "./types";

export const LEASE_STATE: Record<LeaseState, { label: string; cls: string }> = {
  active: { label: "Running", cls: "green" },
  ending: { label: "Ending soon", cls: "orange" },
  holdover: { label: "Holdover", cls: "red" },
  moving_out: { label: "Moving out", cls: "purple" },
  ended: { label: "Ended", cls: "gray" },
};

export const TERM_REASON: Record<LeaseTerm["reason"], string> = {
  initial: "Original lease",
  renewal: "Renewal",
  revision: "Rent revision",
};

export function termLine(t: Pick<LeaseTerm, "rent" | "startDate" | "endDate">) {
  const vars = { amount: rupees(t.rent), start: dateLabel(t.startDate, true) };
  return t.endDate ? tr("{amount} from {start} to {end}", { ...vars, end: dateLabel(t.endDate, true) }) : tr("{amount} from {start}", vars);
}

export function leaseStatusText(
  tn: {
    state?: LeaseState;
    endDate: string | null;
    moveOutDate?: string | null;
  },
  you = false,
) {
  const state = tn.state ?? "active";
  if (state === "moving_out" && tn.moveOutDate)
    return tr(you ? "You move out on {date}. Rent runs until then." : "Moves out on {date}. Rent runs until then.", { date: dateLabel(tn.moveOutDate, true) });
  if (state === "holdover" && tn.endDate) {
    const d = -daysFromToday(tn.endDate);
    return tr(
      d === 1
        ? "The lease ended {n} day ago. Rent continues at the last amount until it's renewed or a move-out is set."
        : "The lease ended {n} days ago. Rent continues at the last amount until it's renewed or a move-out is set.",
      { n: d },
    );
  }
  if (state === "ending" && tn.endDate) {
    const d = daysFromToday(tn.endDate);
    return tr(d === 1 ? "The lease ends in {n} day, on {date}." : "The lease ends in {n} days, on {date}.", { n: d, date: dateLabel(tn.endDate, true) });
  }
  if (state === "ended") return tr("This tenancy has ended.");
  return tn.endDate ? tr("Runs until {date}.", { date: dateLabel(tn.endDate, true) }) : tr("No end date set. It runs month to month.");
}
