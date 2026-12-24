import { useEffect, useMemo, useRef, useState } from "react";
import { parseAmount } from "../../../shared/validate";
import { useSearchParams } from "react-router";
import { api, ApiError, invalidate, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateLabel, firstName, monthLabel, rupees, todayISO } from "../../lib/format";
import type { BillGuess, ExpenseRow, ExpensesResponse } from "../../lib/types";
import {
  AccountButton,
  Empty,
  ErrorState,
  Field,
  FormError,
  NavButton,
  Page,
  Row,
  Section,
  SelectField,
  Sheet,
  Skeleton,
  Spinner,
  useSubmit,
  useToast,
  useUnsavedChanges,
} from "../../components/kit";
import { I } from "../../components/icons";
import type { TileIcon } from "../../components/ClayIcon";
import { Alert } from "../../components/Alert";
import { OutboxNote } from "../../components/OutboxButton";
import { Swipeable, type RowAction } from "../../components/Swipeable";
import { useT } from "../../lib/i18n";
import { sendOrQueue } from "../../lib/sync/outbox";
import { haptic } from "../../lib/ui/perf";
import { scanUpload } from "../../lib/photo";
import "../../styles/ops.css";

export const CATEGORIES: { name: string; icon: TileIcon; bg: string }[] = [
  { name: "Repairs", icon: "wrench", bg: "var(--orange)" },
  { name: "Maintenance", icon: "building", bg: "var(--accent)" },
  { name: "Utilities", icon: "bolt", bg: "var(--yellow)" },
  { name: "Cleaning", icon: "broom", bg: "var(--teal)" },
  { name: "Tax", icon: "receipt", bg: "var(--indigo)" },
  { name: "Insurance", icon: "lock", bg: "var(--mint)" },
  { name: "Salary", icon: "person", bg: "var(--pink)" },
  { name: "Other", icon: "tag", bg: "var(--brown)" },
];
const catOf = (n: string) => CATEGORIES.find((c) => c.name === n) ?? CATEGORIES[CATEGORIES.length - 1];

const dupKey = (r: { propertyId: number; amount: number; date: string }) => `${r.propertyId}|${r.amount}|${r.date}`;

export default function Expenses() {
  const t = useT();
  const { me } = useAuth();
  const isOwner = me?.profile?.role === "owner";
  const { data, error, loading, reload } = useApi<ExpensesResponse>("/api/expenses");
  const [params, setParams] = useSearchParams();
  const [adding, setAdding] = useState(params.get("new") === "1");
  const wantsNew = params.get("new") === "1";
  useEffect(() => {
    if (wantsNew) setAdding(true);
  }, [wantsNew]);
  const [open, setOpen] = useState<ExpenseRow | null>(null);
  const [askRemove, setAskRemove] = useState(false);
  const show = (r: ExpenseRow, remove = false) => {
    setAskRemove(remove);
    setOpen(r);
  };
  const [prop, setProp] = useState(0);
  const [preset] = useState(() => ({
    property: Number(params.get("property")) || 0,
    note: params.get("note") ?? "",
  }));

  const rows = (data?.rows ?? []).filter((r) => !prop || r.propertyId === prop);
  const dupes = useMemo(() => {
    const seen = new Map<string, number>();
    for (const r of data?.rows ?? []) seen.set(dupKey(r), (seen.get(dupKey(r)) ?? 0) + 1);
    return new Set((data?.rows ?? []).filter((r) => (seen.get(dupKey(r)) ?? 0) > 1).map((r) => r.id));
  }, [data]);
  const pending = rows.filter((r) => !r.approved);
  const approved = rows.filter((r) => r.approved);
  const thisMonth = todayISO().slice(0, 7);
  const monthTotal = approved.filter((r) => r.date.startsWith(thisMonth)).reduce((s, r) => s + r.amount, 0);
  const yearTotal = approved.filter((r) => r.date.startsWith(thisMonth.slice(0, 4))).reduce((s, r) => s + r.amount, 0);

  const groups = useMemo(() => {
    const m = new Map<string, ExpenseRow[]>();
    for (const r of isOwner ? approved : rows) m.set(r.date.slice(0, 7), [...(m.get(r.date.slice(0, 7)) ?? []), r]);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [data, prop, isOwner]);

  const close = () => {
    setAdding(false);
    if (params.get("new")) setParams({}, { replace: true });
  };

  return (
    <Page
      title="Expenses"
      back={isOwner ? "/more" : undefined}
      eyebrow={isOwner && data ? t("{amount} this month", { amount: rupees(monthTotal) }) : !isOwner ? t("Submitted for owner approval") : undefined}
      left={!isOwner ? <AccountButton /> : undefined}
      right={<NavButton icon="plus" label="Add expense" accent onClick={() => setAdding(true)} />}
    >
      {loading ? (
        <Section>
          <Skeleton rows={4} />
        </Section>
      ) : error || !data ? (
        <>
          <OutboxNote kind="expense" />
          <ErrorState error={error ?? { message: "Couldn't load expenses." }} retry={reload} />
        </>
      ) : !data.properties.length ? (
        <Empty icon="building" art="properties" title="No properties yet" text="Expenses are logged against a property. Add one first." />
      ) : (
        <>
          <OutboxNote kind="expense" />
          {data.properties.length > 1 && (
            <div className="filters" style={{ margin: "0 var(--gap) 18px" }}>
              <div className="chips" role="group" aria-label={t("Property")}>
                <button type="button" className="chip" aria-pressed={!prop} onClick={() => setProp(0)}>
                  {t("All properties")}
                </button>
                {data.properties.map((p) => (
                  <button key={p.id} type="button" className="chip" aria-pressed={prop === p.id} onClick={() => setProp(p.id)}>
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {isOwner && (
            <Section>
              <div className="stats">
                <div className="stat">
                  <div className="k">{monthLabel(thisMonth, true)}</div>
                  <div className="v">{rupees(monthTotal)}</div>
                </div>
                <div className="stat">
                  <div className="k">{t("This year")}</div>
                  <div className="v">{rupees(yearTotal)}</div>
                </div>
              </div>
            </Section>
          )}

          {isOwner && pending.length > 0 && (
            <Section title="Waiting for your approval">
              <div className="list icons">
                {pending.map((r) => (
                  <ExpenseLine key={r.id} r={r} showBy dupe={dupes.has(r.id)} isOwner={isOwner} onOpen={() => show(r)} onRemove={() => show(r, true)} />
                ))}
              </div>
            </Section>
          )}

          {!rows.length ? (
            <Empty
              icon="wallet"
              art="expenses"
              title="No expenses yet"
              text={
                isOwner
                  ? t("Log repairs, utilities, taxes and other costs by property. Staff entries wait for your approval.")
                  : t("Log what you spend on repairs, cleaning or supplies. The owner approves each entry.")
              }
              action={
                <button className="btn md auto tinted" onClick={() => setAdding(true)}>
                  <I.plus /> {t("Add expense")}
                </button>
              }
            />
          ) : (
            groups.map(([m, list]) => (
              <Section key={m} title={monthLabel(m, true)} action={<span className="t-sub c2 num">{rupees(list.reduce((s, r) => s + r.amount, 0))}</span>}>
                <div className="list icons">
                  {list.map((r) => (
                    <ExpenseLine
                      key={r.id}
                      r={r}
                      showBy={isOwner && !!r.submittedByName && r.submittedByName !== me?.profile?.fullName}
                      dupe={dupes.has(r.id)}
                      isOwner={isOwner}
                      onOpen={() => show(r)}
                      onRemove={() => show(r, true)}
                    />
                  ))}
                </div>
              </Section>
            ))
          )}
        </>
      )}
      <AddExpenseSheet open={adding} onClose={close} properties={data?.properties ?? []} existing={data?.rows ?? []} preset={preset} />
      <ExpenseSheet row={open} askRemove={askRemove} onClose={() => setOpen(null)} isOwner={isOwner} />
    </Page>
  );
}

function ExpenseLine({
  r,
  onOpen,
  onRemove,
  showBy,
  dupe,
  isOwner,
}: {
  r: ExpenseRow;
  onOpen: () => void;
  onRemove: () => void;
  showBy?: boolean;
  dupe?: boolean;
  isOwner: boolean;
}) {
  const toast = useToast();
  const busy = useRef(false);

  async function approve() {
    if (busy.current) return;
    busy.current = true;
    try {
      await api(`/api/expenses/${r.id}/approve`, { method: "POST" });
      haptic("success");
      invalidate("/api/expenses", "/api/dashboard");
      toast("Expense approved");
    } catch (e) {
      haptic("warn");
      toast(e instanceof ApiError ? e.message : "That didn't work.", "alert");
    } finally {
      busy.current = false;
    }
  }

  const start: RowAction[] =
    isOwner && !r.approved
      ? [
          {
            key: "approve",
            label: "Approve",
            icon: "check",
            tone: "var(--green-fill)",
            full: true,
            run: approve,
          },
        ]
      : [];
  const end: RowAction[] =
    isOwner || !r.approved
      ? [
          {
            key: "remove",
            label: "Remove",
            icon: "trash",
            tone: "var(--red-fill)",
            run: onRemove,
          },
        ]
      : [];
  const menu: RowAction[] = [
    {
      key: "open",
      label: "Details",
      icon: "receipt",
      tone: "var(--indigo)",
      run: onOpen,
    },
  ];

  return (
    <Swipeable title={r.note || r.category} start={start} end={end} menu={menu}>
      <ExpenseButton r={r} onOpen={onOpen} showBy={showBy} dupe={dupe} />
    </Swipeable>
  );
}

function ExpenseButton({ r, onOpen, showBy, dupe }: { r: ExpenseRow; onOpen: () => void; showBy?: boolean; dupe?: boolean }) {
  const t = useT();
  const c = catOf(r.category);
  return (
    <Row
      icon={c.icon}
      iconBg={c.bg}
      title={r.note || r.category}
      sub={[
        r.category !== (r.note || r.category) ? t(r.category) : "",
        r.propertyName,
        dateLabel(r.date),
        showBy ? t("by {name}", { name: firstName(r.submittedByName) }) : "",
      ]
        .filter(Boolean)
        .join(" · ")}
      end={
        <span className="stack">
          <span className="num w6">{rupees(r.amount)}</span>
          {!r.approved && <span className="pill purple">{t("Pending")}</span>}
          {dupe && <span className="pill orange">{t("Same day, same amount")}</span>}
        </span>
      }
      chevron
      onClick={onOpen}
    />
  );
}

function AddExpenseSheet({
  open,
  onClose,
  properties,
  existing,
  preset,
}: {
  open: boolean;
  onClose: () => void;
  properties: { id: number; name: string }[];
  existing: ExpenseRow[];
  preset?: { property: number; note: string };
}) {
  const { me } = useAuth();
  const isOwner = me?.profile?.role === "owner";
  const toast = useToast();
  const t = useT();
  const [prop, setProp] = useState(preset?.property ?? 0);
  const [category, setCategory] = useState("Repairs");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayISO());
  const presetNote = preset?.note ? `${preset.note.slice(0, 40)}: ` : "";
  const [note, setNote] = useState(presetNote);
  const submit = useSubmit(
    (n: number) =>
      sendOrQueue({
        kind: "expense",
        body: { propertyId, category, amount: n, date, note: note.trim() },
        title: `${rupees(n)} · ${t(category)}`,
        detail: [properties.find((p) => p.id === propertyId)?.name, dateLabel(date), note.trim()].filter(Boolean).join(" · "),
      }).then((r) => {
        if (r.queued) toast(t("Saved on this phone. It's sent when you're back online."), "cloudUp");
        else {
          invalidate("/api/expenses", "/api/dashboard");
          toast(isOwner ? "Expense added" : "Sent to the owner for approval");
        }
      }),
    "Couldn't save the expense.",
  );
  const { busy, error: err, setError: setErr } = submit;
  useUnsavedChanges(open && (!!amount.trim() || (note.trim() !== "" && note !== presetNote)));
  const [scan, setScan] = useState<{
    state: "reading" | "done";
    note?: string;
    ai?: boolean;
  } | null>(null);
  const billRef = useRef<HTMLInputElement>(null);
  const propertyId = prop || (properties.length === 1 ? properties[0].id : 0);
  const [dupOk, setDupOk] = useState("");
  const parsedAmount = parseAmount(amount);
  const typedKey = parsedAmount.ok ? dupKey({ propertyId, amount: parsedAmount.value, date }) : "";
  const twin = typedKey && propertyId ? existing.find((r) => dupKey(r) === typedKey) : undefined;
  const [warned, setWarned] = useState("");
  const showTwin = twin && warned === typedKey ? twin : undefined;

  async function readBill(file: File | undefined) {
    if (!file) return;
    haptic();
    setErr("");
    setScan({ state: "reading" });
    try {
      const g = await scanUpload<BillGuess>("/api/expenses/scan", file, (p) => {
        if (p.amount) setAmount(String(p.amount));
        if (p.date) setDate(p.date);
        if (p.category) setCategory(p.category);
      });
      if (g.amount) setAmount(String(g.amount));
      if (g.date) setDate(g.date);
      if (g.category) setCategory(g.category);
      const what = [g.vendor, g.note].filter(Boolean).join(": ");
      if (what) setNote(what.slice(0, 300));
      setScan({
        state: "done",
        ai: g.ai && !!g.amount,
        note: g.ai && g.amount ? undefined : g.note,
      });
      haptic(g.ai && g.amount ? "success" : "tap");
    } catch (e) {
      setScan(null);
      setErr(e instanceof ApiError ? e.message : "Couldn't read the picture right now. Fill in the details yourself.");
    }
  }

  async function save() {
    const parsed = parseAmount(amount);
    if (!propertyId) return setErr("Choose the property.");
    if (!parsed.ok) return setErr(parsed.error);
    const n = parsed.value;
    if (twin && dupOk !== typedKey) {
      if (warned === typedKey) setDupOk(typedKey);
      else {
        haptic("warn");
        setWarned(typedKey);
        return;
      }
    }
    if (await submit.run(n)) {
      setAmount("");
      setNote("");
      setWarned("");
      setDupOk("");
      onClose();
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="New expense" onDone={save} doneLabel="Save expense" busy={busy}>
      <Section>
        <input
          ref={billRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            void readBill(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <button type="button" className="ai-scan-card" disabled={scan?.state === "reading"} onClick={() => billRef.current?.click()}>
          <span className="ai-scan-ic" aria-hidden="true">
            {scan?.state === "reading" ? <Spinner size={22} /> : <I.sparkle />}
          </span>
          <span className="grow">
            <b>{scan?.state === "reading" ? t("Reading the bill…") : t("Scan the bill with AI")}</b>
            <small>
              {scan?.state === "done" && scan.ai
                ? t("Filled in from the picture. Change anything that's wrong.")
                : scan?.note
                  ? t(scan.note)
                  : t("Take or choose a photo of the bill. AI fills in the amount, date, category and note.")}
            </small>
          </span>
          <span className="ai-scan-go cam" aria-hidden="true">
            <I.camera />
          </span>
        </button>
      </Section>
      <Section>
        <div className="list">
          <Field label="Amount" value={amount} onChange={setAmount} inputMode="numeric" prefix="₹" big autoFocus />
        </div>
      </Section>
      <Section title="Category">
        <div className="chips" style={{ flexWrap: "wrap", margin: 0, padding: 0 }}>
          {CATEGORIES.map((c) => (
            <button key={c.name} type="button" className="chip" aria-pressed={category === c.name} onClick={() => setCategory(c.name)}>
              {t(c.name)}
            </button>
          ))}
        </div>
      </Section>
      <Section footer={isOwner ? undefined : t("The owner sees this right away and approves it.")}>
        <div className="list">
          {properties.length > 1 && (
            <SelectField
              label="Property"
              value={prop}
              onChange={setProp}
              options={[{ value: 0, label: "Choose…" }, ...properties.map((p) => ({ value: p.id, label: p.name }))]}
            />
          )}
          <Field label="Date" type="date" value={date} onChange={setDate} />
          <Field label="Note" value={note} onChange={setNote} placeholder="e.g. Plumber: bathroom tap" maxLength={300} />
        </div>
        <FormError text={err} />
        {showTwin && (
          <div className="dup-warn" role="alert">
            <I.alert />
            <span>
              <b>{t("Already logged on {date}", { date: dateLabel(showTwin.date) })}</b>
              {[rupees(showTwin.amount), t(showTwin.category), showTwin.note, showTwin.propertyName].filter(Boolean).join(" · ")}
              <br />
              {t("Save it again only if this is a second bill.")}
            </span>
          </div>
        )}
        <button className="btn mt16" onClick={save} disabled={busy} aria-busy={busy || undefined}>
          {busy ? <Spinner /> : showTwin ? t("Save again") : isOwner ? t("Save expense") : t("Submit for approval")}
        </button>
      </Section>
    </Sheet>
  );
}

function ExpenseSheet({ row, askRemove = false, onClose, isOwner }: { row: ExpenseRow | null; askRemove?: boolean; onClose: () => void; isOwner: boolean }) {
  const t = useT();
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [err, setErr] = useState("");
  const r = row;
  const canDelete = !!r && (isOwner || !r.approved);
  useEffect(() => {
    if (row) setConfirm(askRemove && (isOwner || !row.approved));
  }, [row, askRemove, isOwner]);

  async function act(kind: "approve" | "delete") {
    if (!r) return;
    setBusy(kind);
    setErr("");
    try {
      await api(kind === "approve" ? `/api/expenses/${r.id}/approve` : `/api/expenses/${r.id}`, {
        method: kind === "approve" ? "POST" : "DELETE",
      });
      invalidate("/api/expenses", "/api/dashboard");
      toast(kind === "approve" ? "Expense approved" : "Expense removed");
      setConfirm(false);
      onClose();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "That didn't work.");
      setConfirm(false);
    } finally {
      setBusy("");
    }
  }

  return (
    <Sheet
      open={!!row}
      onClose={() => {
        setConfirm(false);
        setErr("");
        onClose();
      }}
      title={r?.category ?? t("Expense")}
    >
      {r && (
        <>
          <div className="center-text" style={{ padding: "4px 20px 18px" }}>
            <div className="amount-lg">{rupees(r.amount)}</div>
            <div className="t-sub c2" style={{ marginTop: 4 }}>
              {r.propertyName} · {dateLabel(r.date, true)}
            </div>
            <span className={`pill ${r.approved ? "green" : "purple"} mt8`}>{r.approved ? t("Approved") : t("Waiting for approval")}</span>
          </div>
          <Section>
            <div className="list">
              <Row title="Category" value={r.category} />
              <Row title="Note" sub={r.note || t("No note")} />
              {r.submittedByName && <Row title="Logged by" value={r.submittedByName} />}
            </div>
            <FormError text={err} />
          </Section>
          <Section>
            <div className="stack-8">
              {isOwner && !r.approved && (
                <button className="btn green" onClick={() => act("approve")} disabled={!!busy}>
                  {busy === "approve" ? (
                    <Spinner />
                  ) : (
                    <>
                      <I.check /> {t("Approve")}
                    </>
                  )}
                </button>
              )}
              {canDelete && (
                <button className="btn danger" onClick={() => setConfirm(true)} disabled={!!busy}>
                  <I.trash /> {t("Remove")}
                </button>
              )}
              {!canDelete && <div className="t-foot c2 center-text">{t("Approved entries can only be changed by the owner.")}</div>}
            </div>
          </Section>
        </>
      )}
      <Alert
        open={confirm && canDelete}
        title="Remove this expense?"
        message={r?.approved ? "It comes off your spending totals and reports." : "The entry is removed for everyone."}
        onClose={() => setConfirm(false)}
        actions={[
          { label: "Cancel", tone: "cancel", run: () => setConfirm(false) },
          { label: "Remove", tone: "destructive", busy: busy === "delete", run: () => void act("delete") },
        ]}
      />
    </Sheet>
  );
}
