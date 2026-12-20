export const FIXED_TIME = "2027-01-12T11:00:00+05:30";

const RealDate = Date;
let installed = false;
let offset = 0;

export function shiftNodeClock(iso = FIXED_TIME) {
  offset = RealDate.parse(iso) - RealDate.now();
  if (installed) return;
  installed = true;
  class ShiftedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...(args as [string | number | Date]));
    }
    static now() {
      return RealDate.now() + offset;
    }
  }
  globalThis.Date = ShiftedDate as DateConstructor;
}
