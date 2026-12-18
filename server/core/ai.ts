import { env } from "./util.ts";
import { toBase64 } from "./storage.ts";

export const DEFAULT_VISION_MODEL = "google/gemini-2.5-flash";
export const CLOUDFLARE_DEFAULT_MODEL = "google-ai-studio/gemini-2.5-flash";

const TIMEOUT_MS = () => {
  const n = Number(env("AI_TIMEOUT_MS"));
  return Number.isFinite(n) && n >= 2_000 ? n : 15_000;
};

type AiGateway = "custom" | "cloudflare";

interface AiEndpoint {
  gateway: AiGateway;
  url: string;
  headers: Record<string, string>;
}

export function resolveEndpoint(): AiEndpoint | null {
  const json = { "content-type": "application/json" };
  const base = env("AI_BASE_URL");
  if (base) {
    const key = env("AI_API_KEY");
    if (!key) return null;
    return {
      gateway: "custom",
      url: `${base.replace(/\/+$/, "")}/chat/completions`,
      headers: { ...json, authorization: `Bearer ${key}` },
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
  return resolveEndpoint()?.gateway === "cloudflare" ? CLOUDFLARE_DEFAULT_MODEL : DEFAULT_VISION_MODEL;
}

export function aiConfigured(): boolean {
  return !!resolveEndpoint() && env("AI") !== "off";
}

function reasoningOff(): boolean {
  const v = env("AI_REASONING")?.toLowerCase();
  if (v === "off") return true;
  if (v === "on") return false;
  return resolveEndpoint()?.gateway !== "custom";
}

export function reasoningField(gateway: AiGateway | undefined): Record<string, unknown> {
  if (!reasoningOff()) return {};
  return gateway === "cloudflare" ? { reasoning_effort: "none" } : { reasoning: { enabled: false } };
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
  if (!ep) throw new Error("AI isn't configured (CF_AI_GATEWAY or AI_BASE_URL)");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS());
  const send = (b: Record<string, unknown>) =>
    fetch(ep.url, {
      method: "POST",
      headers: ep.headers,
      body: JSON.stringify(b),
      signal: ctrl.signal,
    });
  try {
    const off = reasoningField(ep.gateway);
    const full = {
      ...body,
      ...(onText ? { stream: true } : {}),
      ...off,
    };
    let res = await send(full);
    if (res.status === 400 && Object.keys(off).length) {
      const rest: Record<string, unknown> = { ...full };
      for (const k of Object.keys(off)) delete rest[k];
      await res.body?.cancel().catch(() => {});
      res = await send(rest);
    }
    if (!res.ok) throw new Error(`AI request failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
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
      model,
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
      model: env("ASSISTANT_AI_MODEL") ?? env("AI_MODEL") ?? defaultModel(),
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      max_tokens: maxTokens,
      temperature,
    });
    return text && text.trim() ? text.trim() : null;
  } catch (e) {
    console.error("assistant: AI call failed", e);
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
