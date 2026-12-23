import { scrubPath, scrubText, type ClientErrorKind } from "../../shared/scrub";

export interface ClientErrorReport {
  kind: ClientErrorKind;
  message: string;
  stack?: string;
}

const MAX_PER_LOAD = 5;
const seen = new Set<string>();
let sent = 0;

export function reportClientError(r: ClientErrorReport): void {
  if (typeof window === "undefined" || typeof fetch === "undefined") return;
  const message = scrubText(r.message, 500);
  const stack = scrubText(r.stack ?? "", 4000);
  const key = `${r.kind}|${message}`;
  if (!message || seen.has(key) || sent >= MAX_PER_LOAD) return;
  seen.add(key);
  sent++;
  const body = JSON.stringify({
    kind: r.kind,
    message,
    stack,
    path: scrubPath(window.location.pathname),
    version: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
  });
  try {
    void fetch("/api/client-errors", {
      method: "POST",
      headers: { "content-type": "application/json", "x-pos-client": "1" },
      body,
      credentials: "same-origin",
      keepalive: true,
    }).catch(() => undefined);
  } catch {}
}

function describe(e: unknown): { message: string; stack?: string } {
  if (e instanceof Error) return { message: `${e.name}: ${e.message}`, stack: e.stack };
  if (typeof e === "string") return { message: e };
  return { message: Object.prototype.toString.call(e) };
}

export function reportError(kind: ClientErrorReport["kind"], e: unknown) {
  reportClientError({ kind, ...describe(e) });
}

let installed = false;
export function installErrorReporting() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (ev) => {
    if (!ev.error && !ev.message) return;
    reportError("error", ev.error ?? ev.message);
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const r = ev.reason as { status?: unknown } | undefined;
    if (r && typeof r === "object" && typeof r.status === "number") return;
    reportError("rejection", ev.reason);
  });
}
