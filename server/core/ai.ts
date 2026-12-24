import { env, UpstreamError } from "./util.ts";
import { toBase64 } from "./storage.ts";
import { rateLimit } from "./http.ts";
import { logError, logWarn } from "./log.ts";

export const DEFAULT_VISION_MODEL = "google/gemini-3.5-flash-lite";
export const CLOUDFLARE_DEFAULT_MODEL = "google-ai-studio/gemini-3.5-flash-lite";
const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GROQ_TEXT_MODEL = "openai/gpt-oss-120b";
export const GROQ_VISION_MODEL = "qwen/qwen3.8-27b";

const GROQ_TEXT_ONLY = /^openai\/gpt-oss/i;
const GROQ_QWEN = /^qwen\//i;
const REASONING_HEADROOM = 1024;
const MAX_RATE_WAIT_MS = 5_000;

export class AiBusyError extends Error {
  readonly retryAfterMs: number;
  constructor(retryAfterMs: number) {
    super("AI is busy");
    this.name = "AiBusyError";
    this.retryAfterMs = retryAfterMs;
  }
}
export const isAiBusy = (e: unknown): e is AiBusyError => e instanceof AiBusyError;

const DEFAULT_AI_PER_MINUTE = 20;
const DEFAULT_AI_IN_FLIGHT = 4;
const BUSY_DEFAULT_MS = 20_000;
const BUSY_MAX_MS = 60_000;
const MINUTE = 60_000;

const intEnv = (name: string, min: number, max: number, fallback: number) => {
  const n = Number(env(name));
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
const aiPerMinute = () => intEnv("AI_PER_MINUTE", 1, 600, DEFAULT_AI_PER_MINUTE);
const aiInFlightLimit = () => intEnv("AI_MAX_IN_FLIGHT", 1, 50, DEFAULT_AI_IN_FLIGHT);

let inFlight = 0;
let busyUntil = 0;

export const aiBusyFor = (now = Date.now()) => Math.max(0, busyUntil - now);

export function markAiBusy(ms: number | null, now = Date.now()) {
  const wait = Math.min(Math.max(ms ?? BUSY_DEFAULT_MS, 1_000), BUSY_MAX_MS);
  busyUntil = Math.max(busyUntil, now + wait);
}

export function resetAiBusy() {
  busyUntil = 0;
  inFlight = 0;
}

export async function withAiSlot<T>(run: () => Promise<T>, now = Date.now()): Promise<T> {
  const wait = aiBusyFor(now);
  if (wait > 0) throw new AiBusyError(wait);
  if (inFlight >= aiInFlightLimit()) throw new AiBusyError(5_000);
  inFlight++;
  try {
    let allowed = true;
    try {
      allowed = await rateLimit("ai-calls", aiPerMinute(), MINUTE, now);
    } catch (e) {
      logError("AI rate limit unavailable", e);
    }
    if (!allowed) {
      const left = MINUTE - (now % MINUTE);
      markAiBusy(left, now);
      throw new AiBusyError(left);
    }
    return await run();
  } finally {
    inFlight--;
  }
}

const TIMEOUT_MS = () => {
  const n = Number(env("AI_TIMEOUT_MS"));
  return Number.isFinite(n) && n >= 2_000 ? n : 15_000;
};

type AiGateway = "custom" | "cloudflare" | "groq";

interface AiEndpoint {
  gateway: AiGateway;
  url: string;
  headers: Record<string, string>;
}

const isGroqUrl = (base: string) => {
  try {
    return new URL(base).hostname === "api.groq.com";
  } catch {
    return false;
  }
};

export function resolveEndpoint(): AiEndpoint | null {
  const json = { "content-type": "application/json" };
  const base = env("AI_BASE_URL");
  if (base) {
    const groq = isGroqUrl(base);
    const key = env("AI_API_KEY") ?? (groq ? env("GROQ_API_KEY") : undefined);
    if (!key) return null;
    return {
      gateway: groq ? "groq" : "custom",
      url: `${base.replace(/\/+$/, "")}/chat/completions`,
      headers: { ...json, authorization: `Bearer ${key}` },
    };
  }
  const groqKey = env("GROQ_API_KEY");
  if (groqKey) {
    return {
      gateway: "groq",
      url: `${GROQ_BASE_URL}/chat/completions`,
      headers: { ...json, authorization: `Bearer ${groqKey}` },
    };
  }
  const account = env("CF_ACCOUNT_ID");
  const gw = env("CF_AI_GATEWAY");
  if (account && gw) {
    const key = env("AI_API_KEY");
    const token = env("CF_AI_GATEWAY_TOKEN");
    if (!key && !token) return null;
    return {
      gateway: "cloudflare",
      url: `https://gateway.ai.cloudflare.com/v1/${encodeURIComponent(account)}/${encodeURIComponent(gw)}/compat/chat/completions`,
      headers: {
        ...json,
        ...(key ? { authorization: `Bearer ${key}` } : {}),
        ...(token ? { "cf-aig-authorization": `Bearer ${token}` } : {}),
      },
    };
  }
  return null;
}

export function defaultModel(): string {
  const gateway = resolveEndpoint()?.gateway;
  if (gateway === "groq") return GROQ_VISION_MODEL;
  return gateway === "cloudflare" ? CLOUDFLARE_DEFAULT_MODEL : DEFAULT_VISION_MODEL;
}

export function defaultTextModel(): string {
  return resolveEndpoint()?.gateway === "groq" ? GROQ_TEXT_MODEL : defaultModel();
}

export function visionModel(model: string): string {
  return resolveEndpoint()?.gateway === "groq" && GROQ_TEXT_ONLY.test(model) ? GROQ_VISION_MODEL : model;
}

export function aiConfigured(): boolean {
  return !!resolveEndpoint() && env("AI") !== "off";
}

function reasoningOff(gateway: AiGateway | undefined): boolean {
  const v = env("AI_REASONING")?.toLowerCase();
  if (v === "off") return true;
  if (v === "on") return false;
  return gateway !== "custom";
}

export function reasoningField(gateway: AiGateway | undefined, model = ""): Record<string, unknown> {
  if (gateway === "groq") {
    const off = reasoningOff(gateway);
    if (GROQ_TEXT_ONLY.test(model)) return { include_reasoning: false, ...(off ? { reasoning_effort: "low" } : {}) };
    if (GROQ_QWEN.test(model) && off) return { reasoning_effort: "none" };
    return {};
  }
  if (!reasoningOff(gateway)) return {};
  return gateway === "cloudflare" ? { reasoning_effort: "none" } : { reasoning: { enabled: false } };
}

export function tokenBudget(gateway: AiGateway | undefined, model: string, maxTokens: number): number {
  return gateway === "groq" && GROQ_TEXT_ONLY.test(model) ? maxTokens + REASONING_HEADROOM : maxTokens;
}

function retryAfterMs(res: Response): number | null {
  const v = res.headers.get("retry-after");
  if (!v) return null;
  const s = Number(v);
  return Number.isFinite(s) && s >= 0 ? s * 1000 : null;
}

function contentText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === "string" ? p : ((p as { text?: string })?.text ?? ""))).join("");
  return null;
}

async function readStream(res: Response, onText: (soFar: string) => void): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  let text = "";
  const line = (l: string) => {
    if (!l.startsWith("data:")) return;
    const data = l.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let chunk: { choices?: { delta?: { content?: unknown } }[] };
    try {
      chunk = JSON.parse(data);
    } catch {
      return;
    }
    const piece = contentText(chunk.choices?.[0]?.delta?.content);
    if (!piece) return;
    text += piece;
    onText(text);
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += value;
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      line(buf.slice(0, nl).replace(/\r$/, ""));
      buf = buf.slice(nl + 1);
    }
  }
  if (buf) line(buf);
  return text;
}

async function chat(body: Record<string, unknown>, onText?: (soFar: string) => void): Promise<string | null> {
  const ep = resolveEndpoint();
  if (!ep) throw new Error("AI isn't configured (GROQ_API_KEY, CF_AI_GATEWAY or AI_BASE_URL)");
  return withAiSlot(() => callProvider(ep, body, onText));
}

async function callProvider(ep: AiEndpoint, body: Record<string, unknown>, onText?: (soFar: string) => void): Promise<string | null> {
  const ctrl = new AbortController();
  const started = Date.now();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS());
  const send = (b: Record<string, unknown>) =>
    fetch(ep.url, {
      method: "POST",
      headers: ep.headers,
      body: JSON.stringify(b),
      signal: ctrl.signal,
    });
  try {
    const model = typeof body.model === "string" ? body.model : "";
    const off = reasoningField(ep.gateway, model);
    const full = {
      ...body,
      ...(typeof body.max_tokens === "number" ? { max_tokens: tokenBudget(ep.gateway, model, body.max_tokens) } : {}),
      ...(onText ? { stream: true } : {}),
      ...off,
    };
    let sent: Record<string, unknown> = full;
    let res = await send(sent);
    if (res.status === 400 && Object.keys(off).length) {
      sent = { ...full };
      for (const k of Object.keys(off)) delete sent[k];
      await res.body?.cancel().catch(() => {});
      res = await send(sent);
    }
    if (res.status === 429) {
      const wait = retryAfterMs(res);
      if (wait !== null && wait <= MAX_RATE_WAIT_MS && Date.now() - started + wait < TIMEOUT_MS() - 2_000) {
        await res.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, wait));
        res = await send(sent);
      }
    }
    if (res.status === 429 || res.status === 503) {
      const wait = retryAfterMs(res);
      await res.body?.cancel().catch(() => {});
      markAiBusy(wait);
      throw new AiBusyError(aiBusyFor());
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new UpstreamError("AI provider", res.status);
    }
    if (onText && (res.headers.get("content-type") ?? "").includes("event-stream")) return await readStream(res, onText);
    const data = (await res.json()) as {
      choices?: { message?: { content?: unknown } }[];
    };
    const text = contentText(data.choices?.[0]?.message?.content);
    if (text && onText) onText(text);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

export function partialReader<T extends object>(
  emit: (partial: Partial<T>) => void,
  clean: (raw: Record<string, unknown>) => T,
  keys: (keyof T & string)[],
): (soFar: string) => void {
  let last = "{}";
  return (soFar) => {
    const raw = completedFields(soFar);
    const present = keys.filter((k) => k in raw);
    if (!present.length) return;
    const cleaned = clean(raw);
    const out: Partial<T> = {};
    for (const k of present) out[k] = cleaned[k];
    const json = JSON.stringify(out);
    if (json === last) return;
    last = json;
    emit(out);
  };
}

function parseJson(text: string | null): unknown {
  if (!text) return null;
  const t = text.trim();
  try {
    return JSON.parse(t);
  } catch {
    const m = t.match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch {}
    }
    return t;
  }
}

export function replyObject(raw: unknown): Record<string, unknown> | null {
  const value = typeof raw === "string" ? parseJson(raw.match(/\{[\s\S]*\}/)?.[0] ?? null) : raw;
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export const confidenceOf = (v: unknown) => (typeof v === "number" ? Math.min(1, Math.max(0, v)) : 0);

interface VisionCall {
  model: string;
  prompt: string;
  bytes: ArrayBuffer;
  mimeType: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  onText?: (soFar: string) => void;
}

export async function runVision({ model, prompt, bytes, mimeType, schema, maxTokens, onText }: VisionCall): Promise<unknown> {
  const text = await chat(
    {
      model: visionModel(model),
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: prompt },
            {
              type: "image_url",
              image_url: {
                url: `data:${mimeType};base64,${toBase64(new Uint8Array(bytes))}`,
              },
            },
          ],
        },
      ],
      max_tokens: maxTokens,
      temperature: 0,
      response_format: {
        type: "json_schema",
        json_schema: { name: "reply", schema },
      },
    },
    onText,
  );
  return parseJson(text);
}

export function assistantAiEnabled(): boolean {
  return aiConfigured() && env("ASSISTANT_AI") !== "off";
}

interface TextCall {
  system: string;
  prompt: string;
  maxTokens: number;
  temperature?: number;
}

export async function runText({ system, prompt, maxTokens, temperature = 0 }: TextCall): Promise<string | null> {
  if (!assistantAiEnabled()) return null;
  try {
    const text = await chat({
      model: env("ASSISTANT_AI_MODEL") ?? env("AI_MODEL") ?? defaultTextModel(),
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      max_tokens: maxTokens,
      temperature,
    });
    return text && text.trim() ? text.trim() : null;
  } catch (e) {
    if (isAiBusy(e)) logWarn("assistant: AI busy, using the template");
    else logError("assistant: AI call failed", e);
    return null;
  }
}

export function completedFields(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const start = text.indexOf("{");
  if (start < 0) return out;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let from = start + 1;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      if (depth === 0) {
        take(text.slice(from, i), out);
        break;
      }
    } else if (ch === "," && depth === 1) {
      take(text.slice(from, i), out);
      from = i + 1;
    }
  }
  return out;
}

function take(pair: string, out: Record<string, unknown>) {
  if (!pair.trim()) return;
  try {
    const one = JSON.parse(`{${pair}}`) as Record<string, unknown>;
    for (const k of Object.keys(one)) out[k] = one[k];
  } catch {}
}
