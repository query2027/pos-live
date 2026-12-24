import type { Context } from "hono";
import { runAfterResponse } from "../db/index.ts";
import type { Env } from "./auth.ts";
import { logError } from "./log.ts";

type Emit = (partial: object) => void;
interface Outcome {
  body: unknown;
  status?: number;
}

const wantsStream = (c: Context<Env>) => c.req.query("stream") === "1";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=UTF-8" },
  });
}

export async function scanReply(c: Context<Env>, run: (emit: Emit | undefined) => Promise<Outcome>): Promise<Response> {
  if (!wantsStream(c)) {
    const out = await run(undefined);
    return json(out.body, out.status);
  }
  const enc = new TextEncoder();
  let closed = false;
  const body = new ReadableStream<Uint8Array>({
    start(ctrl) {
      const line = (o: unknown) => {
        if (closed) return;
        try {
          ctrl.enqueue(enc.encode(`${JSON.stringify(o)}\n`));
        } catch {
          closed = true;
        }
      };
      const work = run((partial) => line({ partial }))
        .then((out) => {
          const status = out.status ?? 200;
          if (status >= 400) {
            const err = (out.body as { error?: unknown } | null)?.error;
            line({
              error: typeof err === "string" ? err : "Something went wrong.",
              status,
            });
          } else line({ done: out.body });
        })
        .catch((e) => {
          logError("streamed scan failed", e);
          line({ error: "Something went wrong.", status: 500 });
        })
        .finally(() => {
          if (closed) return;
          closed = true;
          try {
            ctrl.close();
          } catch {}
        });
      runAfterResponse(work);
    },
    cancel() {
      closed = true;
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "application/x-ndjson; charset=UTF-8",
      "cache-control": "no-store",
      "x-accel-buffering": "no",
    },
  });
}
