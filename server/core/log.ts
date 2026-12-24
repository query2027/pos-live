import { pgErrorOf } from "./util.ts";

const NAME = /^[\w .-]{1,60}$/;
const CODE = /^[\w.-]{1,60}$/;

interface ErrorInfo {
  name: string;
  code?: string;
  constraint?: string;
  status?: number;
}

function codeOf(e: unknown): unknown {
  for (let cur = e, depth = 0; cur && typeof cur === "object" && depth < 5; depth++) {
    const c = cur as { code?: unknown; cause?: unknown };
    if (typeof c.code === "string" && c.code) return c.code;
    cur = c.cause;
  }
  return undefined;
}

export function errorInfo(e: unknown): ErrorInfo {
  const err = (e && typeof e === "object" ? e : {}) as { name?: unknown; status?: unknown };
  const pg = pgErrorOf(e);
  const code = pg?.code ?? codeOf(e);
  const constraint = pg?.constraint_name;
  const info: ErrorInfo = { name: typeof err.name === "string" && NAME.test(err.name) ? err.name : "Error" };
  if (typeof code === "string" && CODE.test(code)) info.code = code;
  if (typeof constraint === "string" && CODE.test(constraint)) info.constraint = constraint;
  if (typeof err.status === "number") info.status = err.status;
  return info;
}

export const errorSummary = (e: unknown) =>
  Object.entries(errorInfo(e))
    .map(([k, v]) => `${k}=${v}`)
    .join(" ");

const FIXED_SEGMENT = /^[a-z][a-z.-]{0,24}$/;

export const routeLabel = (method: string, path: string) =>
  `${method} ${path
    .split("/")
    .map((s) => (!s || FIXED_SEGMENT.test(s) ? s : ":value"))
    .join("/")}`;

export function logError(what: string, e?: unknown) {
  if (e === undefined) console.error(what);
  else console.error(what, errorSummary(e));
}

export function logWarn(what: string, e?: unknown) {
  if (e === undefined) console.warn(what);
  else console.warn(what, errorSummary(e));
}
