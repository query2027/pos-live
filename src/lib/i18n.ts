import { useCallback, useSyncExternalStore } from "react";

export type Locale = "en" | "hi";
type Vars = Record<string, string | number>;

export const LOCALES: { value: Locale; label: string }[] = [
  { value: "en", label: "English" },
  { value: "hi", label: "हिन्दी" },
];

type Dict = Record<string, string>;
const DICT: Record<Locale, Dict | null> = { en: {}, hi: null };
let loader: ((l: Locale) => Promise<Dict>) | null = null;
const loading = new Map<Locale, Promise<void>>();

export function addDictionary(l: Locale, dict: Dict) {
  DICT[l] = dict;
}
export function setDictionaryLoader(fn: (l: Locale) => Promise<Dict>) {
  loader = fn;
}
export function loadDictionary(l: Locale = current): Promise<void> {
  if (DICT[l] || !loader) return Promise.resolve();
  let p = loading.get(l);
  if (!p) {
    p = loader(l)
      .then((d) => addDictionary(l, d))
      .catch(() => {
        loading.delete(l);
      });
    loading.set(l, p);
  }
  return p;
}
const STORE_KEY = "pos.locale.v1";

const isLocale = (v: unknown): v is Locale => v === "en" || v === "hi";

function remembered(): Locale {
  try {
    const v = localStorage.getItem(STORE_KEY);
    if (isLocale(v)) return v;
  } catch {}
  return "en";
}

let current: Locale = typeof window === "undefined" ? "en" : remembered();
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

function applyToDocument() {
  if (typeof document !== "undefined") document.documentElement.lang = current === "hi" ? "hi-IN" : "en-IN";
}
applyToDocument();

export const getLocale = () => current;

let wanted: Locale | null = null;
export function setLocale(l: unknown) {
  if (!isLocale(l)) return;
  wanted = l;
  if (l === current) return;
  if (!DICT[l] && loader) {
    void loadDictionary(l).then(() => {
      if (wanted === l && DICT[l]) setLocale(l);
    });
    return;
  }
  current = l;
  try {
    localStorage.setItem(STORE_KEY, l);
  } catch {}
  applyToDocument();
  listeners.forEach((fn) => fn());
}

export function tr(text: string, vars?: Vars, locale: Locale = current): string {
  const s = DICT[locale]?.[text] ?? text;
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}

export function trNode<T>(v: T, locale: Locale = current): T {
  return (typeof v === "string" ? tr(v, undefined, locale) : v) as T;
}

export function useLocale(): Locale {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => current,
  );
}

export function useT() {
  const locale = useLocale();
  return useCallback((text: string, vars?: Vars) => tr(text, vars, locale), [locale]);
}

export const intlLocale = (l: Locale = current) => (l === "hi" ? "hi-IN" : "en-IN");

const WARNING_PATTERNS: [RegExp, string, string[]][] = [
  [
    /^This UTR was already used for a payment on (.+)\. It may be a duplicate\.$/,
    "This UTR was already used for a payment on {date}. It may be a duplicate.",
    ["date"],
  ],
  [/^Paid to (\S+), not your UPI ID (\S+)\.$/, "Paid to {payee}, not your UPI ID {upi}.", ["payee", "upi"]],
  [/^(₹[\d,]+) is more than the (₹[\d,]+) due now\.$/, "{amount} is more than the {due} due now.", ["amount", "due"]],
];

export function proofWarningText(w: string, t: (text: string, vars?: Record<string, string>) => string): string {
  for (const [re, key, names] of WARNING_PATTERNS) {
    const m = re.exec(w);
    if (m) return t(key, Object.fromEntries(names.map((n, i) => [n, m[i + 1]])));
  }
  return t(w);
}
