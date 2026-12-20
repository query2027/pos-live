import { useState } from "react";
import { api, invalidate, useApi } from "../../lib/api";
import { dateLabel } from "../../lib/format";
import { useT } from "../../lib/i18n";
import type { DeletionRequestItem } from "../../lib/types";
import { Avatar, Empty, ErrorState, Field, FormError, Page, Section, Sheet, SkeletonPage, Spinner, useSubmit, useToast } from "../../components/kit";
import { Alert } from "../../components/Alert";
import "../../styles/owner.css";

export const DELETION_REQUESTS_KEY = "/api/deletion-requests";

const ROLE_TEXT = { staff: "Staff", tenant: "Tenant" } as const;
const STATUS_TEXT = { approved: "Deleted", declined: "Declined", pending: "Waiting for you" } as const;
const STATUS_PILL = { approved: "gray", declined: "orange", pending: "red" } as const;

export default function DeletionRequests() {
  const t = useT();
  const { data, error, reload } = useApi<{ items: DeletionRequestItem[] }>(DELETION_REQUESTS_KEY);
  const [approving, setApproving] = useState<DeletionRequestItem | null>(null);
  const [declining, setDeclining] = useState<DeletionRequestItem | null>(null);
  const toast = useToast();
  const approve = useSubmit(async (id: number) => {
    await api(`${DELETION_REQUESTS_KEY}/${id}/approve`, { method: "POST" });
    invalidate(DELETION_REQUESTS_KEY, "/api/tenants", "/api/dashboard");
  }, "Couldn't delete the account. Try again.");

  const items = data?.items ?? [];
  const open = items.filter((r) => r.status === "pending");
  const done = items.filter((r) => r.status !== "pending");

  return (
    <Page title="Account deletion requests" back tabs={false}>
      {!data ? (
        error ? (
          <ErrorState error={error} retry={reload} />
        ) : (
          <SkeletonPage variant="list" />
        )
      ) : !items.length ? (
        <Empty
          icon="shield"
          art="quiet"
          title="No requests"
          text="When a tenant or staff member asks to delete their account, it shows up here for you to approve or decline."
        />
      ) : (
        <>
          {open.length > 0 && (
            <Section
              title="Waiting for you"
              footer="Approving deletes their sign-in and contact details now. Their rent and repair records stay, under “Former tenant” or “Former staff member”."
            >
              <FormError text={approve.error} />
              <div className="list">
                {open.map((r) => (
                  <div key={r.id} className="row">
                    <Avatar name={r.name} />
                    <span className="grow">
                      <span className="title" style={{ display: "block" }}>
                        {r.name}
                      </span>
                      <span className="sub" style={{ display: "block", whiteSpace: "normal" }}>
                        {t(ROLE_TEXT[r.role])} · {t("Asked {date}", { date: dateLabel(r.createdAt, true) })}
                      </span>
                      {r.reason && (
                        <span className="sub" style={{ display: "block", whiteSpace: "normal" }}>
                          “{r.reason}”
                        </span>
                      )}
                      <span className="hstack mt8" style={{ gap: 8 }}>
                        <button type="button" className="btn gray sm" onClick={() => setDeclining(r)}>
                          {t("Decline")}
                        </button>
                        <button type="button" className="btn danger sm" onClick={() => setApproving(r)}>
                          {t("Delete account")}
                        </button>
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </Section>
          )}
          {done.length > 0 && (
            <Section title="Answered" footer="Answered requests are kept for 12 months.">
              <div className="list">
                {done.map((r) => (
                  <div key={r.id} className="row">
                    <Avatar name={r.name} />
                    <span className="grow">
                      <span className="title" style={{ display: "block" }}>
                        {r.name}
                      </span>
                      <span className="sub" style={{ display: "block" }}>
                        {t(ROLE_TEXT[r.role])} · {dateLabel(r.decidedAt ?? r.createdAt, true)}
                      </span>
                    </span>
                    <span className="end">
                      <span className={`pill ${STATUS_PILL[r.status]}`}>{t(STATUS_TEXT[r.status])}</span>
                    </span>
                  </div>
                ))}
              </div>
            </Section>
          )}
        </>
      )}
      <Alert
        open={!!approving}
        title={approving ? t("Delete {name}'s account?", { name: approving.name }) : ""}
        message="Their sign-in, devices, notifications and contact details are deleted now. This can't be undone."
        onClose={() => setApproving(null)}
        actions={[
          { label: "Cancel", tone: "cancel", run: () => setApproving(null) },
          {
            label: "Delete",
            tone: "destructive",
            busy: approve.busy,
            run: async () => {
              if (!approving) return;
              const ok = await approve.run(approving.id);
              setApproving(null);
              if (ok) toast("Account deleted");
            },
          },
        ]}
      />
      <DeclineSheet item={declining} onClose={() => setDeclining(null)} />
    </Page>
  );
}

function DeclineSheet({ item, onClose }: { item: DeletionRequestItem | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [note, setNote] = useState("");
  const submit = useSubmit(async () => {
    if (!item) return;
    await api(`${DELETION_REQUESTS_KEY}/${item.id}/decline`, { method: "POST", body: { note: note.trim() } });
    invalidate(DELETION_REQUESTS_KEY);
  }, "Couldn't send your answer. Try again.");

  async function save() {
    if (!note.trim()) return submit.setError("Say why, so they know what to do next.");
    if (await submit.run()) {
      toast("Request declined");
      setNote("");
      onClose();
    }
  }

  return (
    <Sheet
      open={!!item}
      onClose={() => {
        submit.setError("");
        onClose();
      }}
      title="Decline request"
      onDone={save}
      doneLabel="Send"
      busy={submit.busy}
    >
      <Section footer={item ? t("{name} sees this in their notifications.", { name: item.name }) : undefined}>
        <div className="list">
          <Field
            label="Reason"
            type="textarea"
            value={note}
            onChange={setNote}
            placeholder="For example: the deposit isn't settled yet"
            maxLength={500}
            stack
          />
        </div>
        <FormError text={submit.error} />
        <button type="button" className="btn mt12" onClick={save} disabled={submit.busy} aria-busy={submit.busy || undefined}>
          {submit.busy ? <Spinner /> : t("Send")}
        </button>
      </Section>
    </Sheet>
  );
}
