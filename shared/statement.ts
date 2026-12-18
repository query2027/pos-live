import { findPayRef, type PayRef } from "./payRef.ts";

export interface StatementLine {
  row: number;
  date: string | null;
  amount: number;
  text: string;
  utr: string;
  method: "upi" | "bank";
  ref: PayRef | null;
}

export interface ParsedStatement {
  lines: StatementLine[];
  columns: boolean;
}

const MAX_ROWS = 5000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function splitCsv(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && !cur.trim()) quoted = true;
    else if (ch === sep) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

function cellsOf(line: string, sep: string | null): string[] {
  if (sep) return splitCsv(line, sep);
  return line
    .split(/\s{2,}|\s\|\s/)
    .map((c) => c.trim())
    .filter(Boolean);
}

function separatorOf(rows: string[]): string | null {
  const sample = rows.slice(0, 40);
  const count = (ch: string) => sample.filter((r) => r.split(ch).length >= 3).length;
  const tabs = count("\t");
  const commas = count(",");
  const semis = count(";");
  const best = Math.max(tabs, commas, semis);
  if (best < Math.max(2, sample.length * 0.3)) return null;
  return best === tabs ? "\t" : best === semis ? ";" : ",";
}

export function parseMoney(s: string | undefined): number | null {
  if (!s) return null;
  let v = s.trim();
  if (!v) return null;
  const negative = /^\(.*\)$/.test(v) || /^-/.test(v) || /\bdr\.?$/i.test(v);
  v = v
    .replace(/^\(|\)$/g, "")
    .replace(/(?:₹|rs\.?|inr)/gi, "")
    .replace(/\b(?:cr|dr)\.?$/i, "")
    .replace(/\/-$/, "")
    .replace(/[,\s]/g, "")
    .replace(/^[-+]/, "");
  if (!/^\d+(?:\.\d{1,2})?$/.test(v)) return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return null;
  return negative ? -n : n;
}

const pad = (n: number) => String(n).padStart(2, "0");
function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

export function parseStatementDate(s: string | undefined): string | null {
  if (!s) return null;
  const v = s.trim();
  let m = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/.exec(v);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/.exec(v);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = /\b(\d{1,2})[\s/-]([A-Za-z]{3,9})[\s/,-]+(\d{2,4})\b/.exec(v);
  if (m) {
    const mo = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mo >= 0) return iso(+m[3], mo + 1, +m[1]);
  }
  m = /\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/.exec(v);
  if (m) {
    const mo = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    if (mo >= 0) return iso(+m[3], mo + 1, +m[2]);
  }
  return null;
}

export function statementUtr(refCell: string | undefined, text: string): string {
  const cell = (refCell ?? "").trim();
  const rrnCell = /(?:^|\D)0*(\d{12})(?!\d)/.exec(cell);
  if (rrnCell) return rrnCell[1];
  const token = cell.replace(/[\s\-_./:#]/g, "").toUpperCase();
  if (/^[A-Z0-9]{6,35}$/.test(token) && !/^0+$/.test(token) && !/\s/.test(cell.replace(/\s*[-/]\s*/g, ""))) return token.replace(/^0+(?=\d{6,}$)/, "");
  const rrn = /(?:^|[^\d])(\d{12})(?!\d)/.exec(text);
  if (rrn) return rrn[1];
  const neft = /\b([A-Z]{4}[A-Z0-9]?\d{10,18})\b/.exec(text.toUpperCase());
  return neft ? neft[1] : "";
}

interface Columns {
  date: number;
  text: number;
  ref: number;
  credit: number;
  debit: number;
  amount: number;
  type: number;
}

function headerOf(cells: string[]): Columns | null {
  const h = cells.map((c) =>
    c
      .toLowerCase()
      .replace(/[^a-z/ ]/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  const find = (re: RegExp, not?: RegExp) => h.findIndex((c) => re.test(c) && !(not && not.test(c)));
  let date = find(/\bdate\b/, /value/);
  if (date < 0) date = find(/\bdate\b/);
  const cols: Columns = {
    date,
    text: find(/narration|description|particulars|remark|details|^transaction$|^transaction details/),
    ref: find(/\bref|chq|cheque|utr/),
    credit: find(/credit|deposit|\bcr\b|money in|paid in|received/, /debit|\bdr\b|card/),
    debit: find(/debit|withdraw|\bdr\b|money out|paid out/, /credit|\bcr\b/),
    amount: find(/^amount|\bamount\b|\bamt\b/, /credit|debit|withdraw|deposit|balance/),
    type: find(/^(cr ?\/ ?dr|dr ?\/ ?cr|type|txn type|transaction type)$/),
  };
  if (cols.date < 0 || (cols.credit < 0 && cols.amount < 0)) return null;
  return cols;
}

function lineFrom(row: number, date: string | null, amount: number, text: string, utr: string): StatementLine {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 300);
  return { row, date, amount, text: clean, utr, method: /\bupi\b|upi[/-]/i.test(clean) ? "upi" : "bank", ref: findPayRef(clean) };
}

const MONEY = /(?:₹|rs\.?|inr)\s*\d[\d,]*(?:\.\d{1,2})?|\b\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?\b|\b\d+\.\d{2}\b/gi;

function freeLine(row: number, line: string): StatementLine | null {
  const credit =
    /\b(cr|credit(?:ed)?|received|deposit(?:ed)?|money in)\b/i.test(line) && !/\b(dr|debit(?:ed)?|withdrawn|withdrawal|sent|paid to)\b/i.test(line);
  const ref = findPayRef(line);
  if (!ref && !credit) return null;
  const tokens = [...line.matchAll(MONEY)]
    .map((m) => ({ s: m[0], i: m.index ?? 0 }))
    .filter((t) => !/^[./-]\d/.test(line.slice(t.i + t.s.length)) && !/\d[./-]$/.test(line.slice(Math.max(0, t.i - 2), t.i)));
  if (!tokens.length) return null;
  const marked = tokens.find((t) => /^(?:₹|rs|inr)/i.test(t.s) || /^\s*cr\b/i.test(line.slice(t.i + t.s.length)));
  const amount = parseMoney((marked ?? tokens[0]).s);
  if (!amount || amount <= 0) return null;
  const date = parseStatementDate(line);
  return lineFrom(row, date, amount, line, statementUtr(undefined, line));
}

export function parseStatement(input: string): ParsedStatement {
  const rows = (input ?? "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .slice(0, MAX_ROWS);
  const sep = separatorOf(rows.filter((r) => r.trim()));
  let cols: Columns | null = null;
  let headerAt = -1;
  for (let i = 0; i < Math.min(rows.length, 40) && !cols; i++) {
    const c = headerOf(cellsOf(rows[i], sep));
    if (c) {
      cols = c;
      headerAt = i;
    }
  }

  const lines: StatementLine[] = [];
  if (cols) {
    for (let i = headerAt + 1; i < rows.length; i++) {
      if (!rows[i].trim()) continue;
      const cells = cellsOf(rows[i], sep);
      const cell = (k: number) => (k >= 0 ? (cells[k] ?? "") : "");
      const date = parseStatementDate(cell(cols.date));
      if (!date) continue;
      let amount: number | null = null;
      if (cols.credit >= 0) amount = parseMoney(cell(cols.credit));
      if ((amount === null || amount === 0) && cols.amount >= 0) {
        const a = parseMoney(cell(cols.amount));
        const type = cell(cols.type).toLowerCase();
        if (a !== null) {
          if (cols.type >= 0) amount = /^c|credit/.test(type) ? Math.abs(a) : null;
          else if (cols.credit < 0 && cols.debit < 0) amount = a;
        }
      }
      if (!amount || amount <= 0) continue;
      const text =
        cols.text >= 0
          ? cell(cols.text)
          : cells.filter((c, k) => k !== cols.date && k !== cols.credit && k !== cols.debit && k !== cols.amount && parseMoney(c) === null).join(" ");
      lines.push(lineFrom(i + 1, date, amount, text, statementUtr(cell(cols.ref), text)));
    }
    return { lines, columns: true };
  }

  rows.forEach((r, i) => {
    const l = r.trim() ? freeLine(i + 1, sep ? cellsOf(r, sep).join("  ") : r) : null;
    if (l) lines.push(l);
  });
  return { lines, columns: false };
}
