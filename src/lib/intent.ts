type Verb = "call" | "whatsapp" | "remind" | "record" | "promise" | "snooze";
interface Intent {
  verb: Verb;
  name: string;
  amount: number | null;
}

const VERBS: Record<string, Verb> = {
  call: "call",
  phone: "call",
  ring: "call",
  dial: "call",
  कॉल: "call",
  फोन: "call",
  फ़ोन: "call",
  whatsapp: "whatsapp",
  wa: "whatsapp",
  message: "whatsapp",
  msg: "whatsapp",
  text: "whatsapp",
  chat: "whatsapp",
  मैसेज: "whatsapp",
  व्हाट्सएप: "whatsapp",
  remind: "remind",
  reminder: "remind",
  nudge: "remind",
  chase: "remind",
  yaad: "remind",
  याद: "remind",
  रिमाइंड: "remind",
  promise: "promise",
  promised: "promise",
  followup: "promise",
  vaada: "promise",
  वादा: "promise",
  snooze: "snooze",
  later: "snooze",
  baad: "snooze",
  बाद: "snooze",
  paid: "record",
  pay: "record",
  received: "record",
  receive: "record",
  got: "record",
  cash: "record",
  record: "record",
  collect: "record",
  collected: "record",
  jama: "record",
  mila: "record",
  जमा: "record",
  मिला: "record",
  मिले: "record",
};
const FILLER = new Set([
  "from",
  "to",
  "for",
  "rs",
  "inr",
  "rupees",
  "rent",
  "the",
  "a",
  "please",
  "ko",
  "se",
  "ka",
  "ki",
  "kar",
  "karo",
  "do",
  "dilao",
  "को",
  "से",
  "का",
  "की",
  "करो",
  "दो",
  "₹",
]);

export function parseAmount(word: string): number | null {
  const m = /^₹?(\d+(?:[.,]\d+)*)(k|l|lakh|lac)?$/i.exec(word);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const value = unit === "k" ? n * 1000 : unit ? n * 100000 : n;
  return value >= 1 && value <= 100_000_000 ? Math.round(value) : null;
}

export function parseIntent(query: string): Intent | null {
  const words = query.trim().toLowerCase().replace(/₹\s+/g, "₹").split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  let verb: Verb | null = null;
  let amount: number | null = null;
  const name: string[] = [];
  for (const w of words) {
    const v = VERBS[w];
    if (v && !verb) {
      verb = v;
      continue;
    }
    const a = parseAmount(w);
    if (a !== null && amount === null) {
      amount = a;
      continue;
    }
    if (FILLER.has(w)) continue;
    name.push(w);
  }
  if (!verb && amount !== null) verb = "record";
  if (!verb || !name.length) return null;
  return {
    verb,
    name: name.join(" "),
    amount: verb === "record" ? amount : null,
  };
}

export function matchPeople<T extends { fullName: string }>(name: string, people: T[], limit = 3): T[] {
  const q = name.toLowerCase();
  const scored = people
    .map((p) => {
      const full = p.fullName.toLowerCase();
      const parts = full.split(/[\s&]+/);
      const s = full.startsWith(q) ? 3 : parts.some((w) => w.startsWith(q)) ? 2 : full.includes(q) ? 1 : 0;
      return { p, s };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.p.fullName.localeCompare(b.p.fullName));
  return scored.slice(0, limit).map((x) => x.p);
}
