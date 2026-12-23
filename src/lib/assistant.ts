import { api } from "./api";
import { getLocale } from "./i18n";

export type AssistantSource = "ai" | "template";
export type ReminderTone = "friendly" | "firm";
export type AssistantLang = "en" | "hi";

interface ReminderDraft {
  text: string;
  source: AssistantSource;
  template: string;
  phone: string;
}
export interface RequestSummaryReply {
  summary: string;
  next: string;
  source: AssistantSource;
}
export interface ReportAnswerReply {
  answer: string;
  source: AssistantSource;
  topic: string;
  period: string;
  link: string;
}

const lang = (l?: AssistantLang): AssistantLang => l ?? (getLocale() === "hi" ? "hi" : "en");

export const draftReminder = (chargeId: number, opts: { tone: ReminderTone; lang?: AssistantLang; ai?: boolean }) =>
  api<ReminderDraft>("/api/assistant/reminder", {
    body: {
      chargeId,
      tone: opts.tone,
      lang: lang(opts.lang),
      ai: opts.ai ?? true,
    },
  });

export const summarizeRequest = (requestId: number, opts: { lang?: AssistantLang; ai?: boolean } = {}) =>
  api<RequestSummaryReply>(`/api/assistant/request/${requestId}`, {
    body: { lang: lang(opts.lang), ai: opts.ai ?? true },
  });

export const askReports = (question: string, opts: { lang?: AssistantLang; propertyId?: number; ai?: boolean } = {}) =>
  api<ReportAnswerReply>("/api/assistant/ask", {
    body: {
      question,
      lang: lang(opts.lang),
      propertyId: opts.propertyId,
      ai: opts.ai ?? true,
    },
  });
