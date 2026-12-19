import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { api, ApiError, invalidate, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { firstName, relTime } from "../../lib/format";
import type { Priority, RequestListItem, RequestStatus, WorkspaceResponse } from "../../lib/types";
import {
  AccountButton,
  Empty,
  ErrorState,
  Field,
  FormError,
  NavButton,
  Page,
  PRIORITY_COLOR,
  PriorityPill,
  Section,
  Segmented,
  SelectField,
  Sheet,
  Skeleton,
  Spinner,
  StatusPill,
  useToast,
  useUnsavedChanges,
} from "../../components/kit";
import { I } from "../../components/icons";
import { Stack } from "../../components/Stack";
import { Swipeable, type RowAction } from "../../components/Swipeable";
import { haptic } from "../../lib/ui/perf";
import { PhotoGrid, usePhotos } from "../../components/PhotoPicker";
import { OutboxNote } from "../../components/OutboxButton";
import { useT } from "../../lib/i18n";
import { requestUpdatePath, sendOrQueue } from "../../lib/sync/outbox";
import "../../styles/ops.css";

export default function Requests() {
  const { me } = useAuth();
  const role = me?.profile?.role ?? "owner";
  const { data, error, loading, reload } = useApi<RequestListItem[]>("/api/requests");
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<RequestStatus>("open");
  const [creating, setCreating] = useState(params.get("new") === "1");
  const nav = useNavigate();
  const t = useT();
  const wantsNew = params.get("new") === "1";
  const unitParam = Number(params.get("unit")) || 0;

  useEffect(() => {
    if (wantsNew) setCreating(true);
  }, [wantsNew, unitParam]);

  const counts = useMemo(() => {
    const c = { open: 0, in_progress: 0, done: 0 } as Record<RequestStatus, number>;
    for (const r of data ?? []) c[r.status]++;
    return c;
  }, [data]);
  const picked = useRef(false);
  useEffect(() => {
    if (picked.current || !data) return;
    picked.current = true;
    if (!counts.open && counts.in_progress) setTab("in_progress");
  }, [data, counts]);
  const pickTab = (v: RequestStatus) => {
    picked.current = true;
    setTab(v);
  };
  const rows = (data ?? []).filter((r) => r.status === tab);
  const urgent = tab === "done" ? [] : rows.filter((r) => r.priority === "high");
  const pile = urgent.length > 1 ? urgent : [];
  const listRows = pile.length ? rows.filter((r) => r.priority !== "high") : rows;
  const line = (r: RequestListItem) =>
    role === "tenant" ? (
      <RequestButton key={r.id} r={r} role={role} onOpen={() => nav(`/requests/${r.id}`)} />
    ) : (
      <RequestLine key={r.id} r={r} role={role} meId={me?.profile?.id ?? ""} onOpen={() => nav(`/requests/${r.id}`)} />
    );
  const mineAssigned =
    role === "staff" ? (data ?? []).filter((r) => r.status !== "done" && r.assignedName && r.assignedName === me?.profile?.fullName).length : 0;

  const close = () => {
    setCreating(false);
    if (params.get("new") || params.get("unit")) setParams({}, { replace: true });
  };

  return (
    <Page
      title="Requests"
      eyebrow={
        data
          ? mineAssigned
            ? t("{n} assigned to you", { n: mineAssigned })
            : counts.in_progress
              ? t("{n} active", { n: counts.open + counts.in_progress })
              : t("{n} open", { n: counts.open })
          : undefined
      }
      left={role === "staff" ? <AccountButton /> : undefined}
      right={<NavButton icon="plus" label="New request" accent onClick={() => setCreating(true)} />}
    >
      <OutboxNote kind="request" />
      <Section>
        <Segmented
          label="Status"
          value={tab}
          onChange={pickTab}
          options={[
            {
              value: "open",
              label: `${t("Open")}${counts.open ? ` · ${counts.open}` : ""}`,
            },
            {
              value: "in_progress",
              label: `${t("In progress")}${counts.in_progress ? ` · ${counts.in_progress}` : ""}`,
            },
            { value: "done", label: "Done" },
          ]}
        />
      </Section>
      {loading ? (
        <Section>
          <Skeleton rows={4} avatar={false} />
        </Section>
      ) : error || !data ? (
        <ErrorState error={error ?? { message: "Couldn't load requests." }} retry={reload} />
      ) : !rows.length ? (
        <Empty
          icon={tab === "done" ? "checkCircle" : "wrench"}
          art="requests"
          title={tab === "open" ? t("No open requests") : tab === "in_progress" ? t("Nothing in progress") : t("No finished requests yet")}
          text={
            tab === "open"
              ? role === "tenant"
                ? t("Something not working? Report it with a photo and track it here.")
                : t("New requests from tenants and staff land here.")
              : t("Requests move here as their status changes.")
          }
          action={
            tab === "open" ? (
              <button className="btn md auto tinted" onClick={() => setCreating(true)}>
                <I.plus /> {t("New request")}
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          {pile.length > 0 && (
            <Section className="span-all stack-section">
              <Stack label="Urgent" icon={<I.alert style={{ color: "var(--red)" }} />}>
                {pile.map((r) => (
                  <div className="list" key={r.id}>
                    {line(r)}
                  </div>
                ))}
              </Stack>
            </Section>
          )}
          {listRows.length > 0 && (
            <Section className="span-all">
              <div className="list">{listRows.map(line)}</div>
            </Section>
          )}
        </>
      )}
      <NewRequestSheet
        open={creating}
        initialUnit={unitParam}
        onClose={close}
        onCreated={(id) => {
          close();
          nav(`/requests/${id}`);
        }}
      />
    </Page>
  );
}

const STATUS_DONE: Record<RequestStatus, string> = {
  open: "Reopened",
  in_progress: "Marked in progress",
  done: "Marked done",
};

function RequestLine({ r, role, meId, onOpen }: { r: RequestListItem; role: string; meId: string; onOpen: () => void }) {
  const toast = useToast();
  const busy = useRef(false);

  async function patch(body: Record<string, unknown>, done: string) {
    if (busy.current) return;
    busy.current = true;
    try {
      await api(`/api/requests/${r.id}`, { method: "PATCH", body });
      haptic("success");
      invalidate("/api/requests", "/api/dashboard", "/api/tenants", `/api/requests/${r.id}`);
      toast(done);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't update the request", "alert");
    } finally {
      busy.current = false;
    }
  }
  async function setStatusNow(status: RequestStatus) {
    if (busy.current) return;
    busy.current = true;
    try {
      const res = await sendOrQueue({
        kind: "requestUpdate",
        path: requestUpdatePath(r.id),
        body: { status, baseStatus: r.status },
        title: r.title,
        detail: STATUS_DONE[status],
      });
      haptic("success");
      if (res.queued) toast("Saved on this phone. It's sent when you're back online.", "cloudUp");
      else {
        invalidate("/api/requests", "/api/dashboard", "/api/tenants", `/api/requests/${r.id}`);
        toast(STATUS_DONE[status]);
      }
    } catch (e) {
      haptic("warn");
      toast(e instanceof ApiError ? e.message : "Couldn't update the request", "alert");
      if (e instanceof ApiError && e.code === "conflict") invalidate("/api/requests", "/api/dashboard", `/api/requests/${r.id}`);
    } finally {
      busy.current = false;
    }
  }
  const setStatus = (status: RequestStatus) => void setStatusNow(status);

  const start: RowAction[] = [];
  const end: RowAction[] = [];
  if (r.status === "open")
    start.push({
      key: "start",
      label: "Start",
      icon: "wrench",
      tone: "var(--accent-fill)",
      full: true,
      run: () => setStatus("in_progress"),
    });
  else if (r.status === "in_progress")
    start.push({
      key: "done",
      label: "Done",
      icon: "checkCircle",
      tone: "var(--green-fill)",
      full: true,
      run: () => setStatus("done"),
    });
  else
    start.push({
      key: "reopen",
      label: "Reopen",
      icon: "refresh",
      tone: "var(--orange)",
      run: () => setStatus("open"),
    });
  if (r.status === "open")
    end.push({
      key: "done",
      label: "Done",
      icon: "checkCircle",
      tone: "var(--green-fill)",
      run: () => setStatus("done"),
    });
  if (role === "staff" && meId && r.status !== "done" && !r.assignedName)
    end.push({
      key: "take",
      label: "Take it",
      icon: "person",
      tone: "var(--indigo)",
      run: () => void patch({ assignedTo: meId }, "Assigned to you"),
    });
  const menu: RowAction[] = [
    {
      key: "open",
      label: "Open request",
      icon: "chat",
      tone: "var(--gray-text)",
      run: onOpen,
    },
  ];
  return (
    <Swipeable title={r.title} start={start} end={end} menu={menu}>
      <RequestButton r={r} role={role} onOpen={onOpen} />
    </Swipeable>
  );
}

function RequestButton({ r, role, onOpen }: { r: RequestListItem; role: string; onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className="row req-row" onClick={onOpen}>
      <span className="dot" style={{ background: PRIORITY_COLOR[r.priority] }} aria-hidden="true" />
      <span className="grow">
        <span className="title" style={{ display: "block" }}>
          {r.title}
        </span>
        <span className="sub" style={{ display: "block" }}>
          {role === "tenant" ? r.unitLabel : `${r.unitLabel} · ${r.propertyName}`}
        </span>
        <span className="req-meta">
          <span>
            <I.clock /> {relTime(r.updatedAt)}
          </span>
          {r.photoCount > 0 && (
            <span>
              <I.camera /> {r.photoCount}
            </span>
          )}
          {r.assignedName ? (
            <span>
              <I.person /> {firstName(r.assignedName)}
            </span>
          ) : role !== "tenant" && r.status !== "done" ? (
            <span className="c-orange">{t("Unassigned")}</span>
          ) : null}
        </span>
      </span>
      <span className="end">
        {r.status === "done" ? <StatusPill status="done" /> : <PriorityPill priority={r.priority} />}
        <I.chevR className="chev" />
      </span>
    </button>
  );
}

const REQUEST_QUICK_PICKS = ["Water leak", "No electricity", "Door or lock", "Appliance not working", "Pests", "Cleaning"];

function NewRequestSheet({
  open,
  initialUnit = 0,
  onClose,
  onCreated,
}: {
  open: boolean;
  initialUnit?: number;
  onClose: () => void;
  onCreated: (id: number) => void;
}) {
  const { me } = useAuth();
  const isTenant = me?.profile?.role === "tenant";
  const ws = useApi<WorkspaceResponse>(open && !isTenant ? "/api/workspace" : null);
  const photos = usePhotos(6, { keepOffline: true });
  const toast = useToast();
  const t = useT();
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [unit, setUnit] = useState(initialUnit);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useUnsavedChanges(open && (!!title.trim() || !!desc.trim()));

  useEffect(() => {
    if (open && initialUnit) setUnit(initialUnit);
  }, [open, initialUnit]);

  const picks = REQUEST_QUICK_PICKS.map((k) => t(k));
  const units = (ws.data?.properties ?? []).flatMap((p) => p.units.map((u) => ({ value: u.id, label: `${u.label} · ${p.name}` })));

  async function submit() {
    if (!title.trim()) return setErr("Describe the problem in a few words.");
    if (!isTenant && !unit) return setErr("Choose the unit.");
    if (photos.uploading) return setErr("Wait a moment for the photos to finish uploading.");
    setBusy(true);
    setErr("");
    try {
      const r = await sendOrQueue<{ id: number }>({
        kind: "request",
        body: {
          title: title.trim(),
          description: desc.trim(),
          priority,
          unitId: unit || undefined,
          photoKeys: photos.keys,
        },
        photos: photos.offline,
        title: title.trim(),
        detail: [units.find((u) => u.value === unit)?.label, t(priority === "high" ? "Urgent" : priority === "low" ? "Low" : "Medium")]
          .filter(Boolean)
          .join(" · "),
      });
      if (!r.queued) {
        invalidate("/api/requests", "/api/dashboard", "/api/tenants");
        toast("Request sent");
      } else toast(t("Saved on this phone. It's sent when you're back online."), "cloudUp");
      setTitle("");
      setDesc("");
      setPriority("medium");
      setUnit(0);
      photos.reset();
      if (r.queued) onClose();
      else onCreated(r.data.id);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't send the request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={onClose} title="New request" onDone={submit} doneLabel="Send request" busy={busy}>
      <Section>
        <div className="list">
          {!isTenant &&
            (ws.loading ? (
              <div className="field">
                <div className="sk" style={{ height: 14, width: "50%" }} />
              </div>
            ) : (
              <SelectField label="Unit" value={unit} onChange={setUnit} options={[{ value: 0, label: "Choose…" }, ...units]} />
            ))}
          <Field label="What's wrong?" value={title} onChange={setTitle} placeholder="e.g. Kitchen sink is leaking" maxLength={120} stack autoFocus />
        </div>
        {(!title.trim() || picks.includes(title)) && (
          <div className="chips req-picks" role="group" aria-label={t("Common problems")}>
            {picks.map((k) => (
              <button key={k} type="button" className="chip" aria-pressed={title === k} onClick={() => setTitle(title === k ? "" : k)}>
                {k}
              </button>
            ))}
          </div>
        )}
        <div className="list mt12">
          <Field
            label="Details"
            type="textarea"
            value={desc}
            onChange={setDesc}
            placeholder="Where it is, since when, best time to visit"
            maxLength={2000}
            stack
          />
        </div>
      </Section>
      <Section title="How urgent?">
        <Segmented
          label="Priority"
          value={priority}
          onChange={setPriority}
          options={[
            { value: "low", label: "Low" },
            { value: "medium", label: "Medium" },
            { value: "high", label: "Urgent" },
          ]}
        />
      </Section>
      <Section title="Photos" footer="A clear photo helps the caretaker bring the right tools. Photos are private to your workspace.">
        <PhotoGrid ctl={photos} />
      </Section>
      <Section>
        <FormError text={err} />
        <button className="btn" onClick={submit} disabled={busy}>
          {busy ? (
            <Spinner />
          ) : (
            <>
              <I.send /> {t("Send request")}
            </>
          )}
        </button>
      </Section>
    </Sheet>
  );
}
