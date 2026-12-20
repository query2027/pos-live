import { cleanLine, normalizePhone, normalizeUpiId } from "../../shared/validate.ts";

export type OnboardingField = "name" | "phone" | "upi";
export type OnboardingProblems = Partial<Record<OnboardingField, string>>;

export const ONBOARDING_NAME_MAX = 80;

export const ONBOARDING_COPY = {
  nameMissing: "Enter your name.",
  failed: "Couldn't set up your account. Try again.",
  offline: "You're offline. Connect to the internet to set up your workspace.",
  sampleFailed: "The sample data couldn't be added, so your workspace starts empty. Add your first property from More.",
} as const;

export const ONBOARDING_FIELDS: readonly OnboardingField[] = ["name", "phone", "upi"];

export const onboardingName = (v: string) => cleanLine(v, ONBOARDING_NAME_MAX);

export function onboardingProblems(v: { fullName: string; phone: string; upiId: string }): OnboardingProblems {
  const out: OnboardingProblems = {};
  if (!onboardingName(v.fullName)) out.name = ONBOARDING_COPY.nameMissing;
  const phone = normalizePhone(v.phone);
  if (!phone.ok) out.phone = phone.error;
  const upi = normalizeUpiId(v.upiId);
  if (!upi.ok) out.upi = upi.error;
  return out;
}

export const firstProblem = (p: OnboardingProblems): OnboardingField | undefined => ONBOARDING_FIELDS.find((k) => p[k]);
