import { useState } from "react";
import { api, invalidate, useApi } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { dateLabel } from "../../lib/format";
import { useT } from "../../lib/i18n";
import type { DeletionState } from "../../lib/types";
import { ErrorState, Field, FormError, Page, Row, Section, SkeletonPage, Spinner, StateNote, useSubmit, useToast } from "../../components/kit";
import { Alert } from "../../components/Alert";
import { DownloadMyDataRow } from "../../components/DownloadMyDataRow";

const KEY = "/api/account/deletion";
const CONFIRM_WORD = "DELETE";
const REASON_MAX = 500;
const STEPS = "list icons tw:[&_.sub]:whitespace-normal";

export default function DeleteAccount() {
  const { data, error, reload } = useApi<DeletionState>(KEY);
  const { me } = useAuth();
  const role = data?.role ?? me?.profile?.role ?? "tenant";
  return (
    <Page title="Delete account" back tabs={false} grouped>
      {data ? (
        <>
          <DownloadFirst owner={role === "owner"} />
          {role === "owner" ? <OwnerDeletion state={data} /> : <MemberDeletion state={data} />}
        </>
      ) : error ? (
        <ErrorState error={error} retry={reload} />
      ) : (
        <SkeletonPage variant="detail" />
      )}
    </Page>
  );
}

function DownloadFirst({ owner }: { owner: boolean }) {
  return (
    <Section
      title="Before you go"
      className="set-card"
      footer={
        owner
          ? "A JSON file with your account and the full workspace backup: properties, tenants, rent, payments and requests."
          : "A JSON file with your profile, devices, notifications and the rent and repair records linked to you."
      }
    >
      <div className="list icons">
        <DownloadMyDataRow />
      </div>
    </Section>
  );
}

function OwnerDeletion({ state }: { state: DeletionState }) {
  const t = useT();
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const [asking, setAsking] = useState(false);
  const schedule = useSubmit(async () => {
    await api(KEY, { method: "POST", body: { confirm: CONFIRM_WORD } });
    invalidate(KEY);
  }, "Couldn't schedule the deletion. Try again.");
  const cancel = useSubmit(async () => {
    await api(KEY, { method: "DELETE" });
    invalidate(KEY);
  }, "Couldn't cancel the deletion. Try again.");

  if (state.scheduled) {
    const day = dateLabel(state.scheduled.dueAt, true);
    return (
      <Section title="Deletion scheduled" className="set-card" footer="Your tenants and staff were told, so they can download their data before then.">
        <StateNote tone="warn" icon="trash">
          {t("Your workspace and everything in it will be deleted on {date}.", { date: day })}
        </StateNote>
        <FormError text={cancel.error} />
        <button
          type="button"
          className="btn mt12"
          disabled={cancel.busy}
          aria-busy={cancel.busy || undefined}
          onClick={async () => {
            if (await cancel.run()) toast("Your workspace is staying open");
          }}
        >
          {cancel.busy ? <Spinner /> : t("Keep my workspace")}
        </button>
      </Section>
    );
  }

  const ready = typed.trim().toUpperCase() === CONFIRM_WORD;
  return (
    <Section title="Delete your workspace" className="set-card" footer="Some rent records may need to be kept by law. Download them first if you need them.">
      <div className={STEPS}>
        <Row icon="clock" iconBg="var(--orange)" title={t("Deleted after {n} days", { n: state.graceDays })} sub="You can cancel any time before then" />
        <Row icon="building" iconBg="var(--red)" title="Everything goes" sub="Properties, tenants, rent, payments, receipts, requests and photos" />
        <Row icon="people" iconBg="var(--indigo)" title="Your tenants and staff are told today" sub="They keep their sign-ins but leave this workspace" />
      </div>
      <div className="list mt12">
        <Field
          label={t("Type {word} to confirm", { word: CONFIRM_WORD })}
          value={typed}
          onChange={setTyped}
          autoComplete="off"
          maxLength={12}
          enterKeyHint="done"
          stack
        />
      </div>
      <FormError text={schedule.error} />
      <button
        type="button"
        className="btn danger mt12"
        disabled={!ready || schedule.busy}
        aria-busy={schedule.busy || undefined}
        onClick={() => setAsking(true)}
      >
        {schedule.busy ? <Spinner /> : t("Delete my workspace")}
      </button>
      <Alert
        open={asking}
        title="Delete your workspace?"
        message={t("pOS deletes it in {n} days. Until then you can cancel from this screen.", { n: state.graceDays })}
        onClose={() => setAsking(false)}
        actions={[
          { label: "Cancel", tone: "cancel", run: () => setAsking(false) },
          {
            label: "Delete",
            tone: "destructive",
            busy: schedule.busy,
            run: async () => {
              const ok = await schedule.run();
              setAsking(false);
              if (ok) {
                setTyped("");
                toast("Deletion scheduled");
              }
            },
          },
        ]}
      />
    </Section>
  );
}

function MemberDeletion({ state }: { state: DeletionState }) {
  const t = useT();
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const send = useSubmit(async () => {
    await api(KEY, { method: "POST", body: { reason: reason.trim() } });
    invalidate(KEY);
  }, "Couldn't send your request. Try again.");
  const cancel = useSubmit(async () => {
    await api(KEY, { method: "DELETE" });
    invalidate(KEY);
  }, "Couldn't cancel your request. Try again.");
  const tenant = state.role === "tenant";
  const req = state.request;

  if (req?.status === "pending") {
    return (
      <Section title="Deletion request sent" className="set-card" footer="You can keep using pOS until your owner answers.">
        <StateNote icon="clock">{t("You asked on {date}. Your owner hasn't answered yet.", { date: dateLabel(req.createdAt, true) })}</StateNote>
        <FormError text={cancel.error} />
        <button
          type="button"
          className="btn gray mt12"
          disabled={cancel.busy}
          aria-busy={cancel.busy || undefined}
          onClick={async () => {
            if (await cancel.run()) toast("Request cancelled");
          }}
        >
          {cancel.busy ? <Spinner /> : t("Cancel request")}
        </button>
      </Section>
    );
  }

  return (
    <Section
      title="Delete your account"
      className="set-card"
      footer={
        tenant
          ? "Your owner keeps rent and repair records for their accounts and taxes, so they stay with your owner under “Former tenant”."
          : "Your owner keeps repair, expense and meter records, so they stay with your owner under “Former staff member”."
      }
    >
      {req?.status === "declined" && (
        <StateNote tone="warn">
          {t("Your owner declined your last request on {date}. Their reason is in your notifications.", {
            date: dateLabel(req.decidedAt ?? req.createdAt, true),
          })}
        </StateNote>
      )}
      <div className={STEPS}>
        <Row icon="person" iconBg="var(--accent)" title="Your owner approves it" sub="They see your request under More" />
        <Row icon="trash" iconBg="var(--red)" title="Then your account is deleted" sub="Your sign-in, devices, notifications and contact details" />
      </div>
      <div className="list mt12">
        <Field
          label="Reason (optional)"
          type="textarea"
          value={reason}
          onChange={setReason}
          placeholder="Moved out, changed jobs…"
          maxLength={REASON_MAX}
          stack
        />
      </div>
      <FormError text={send.error} />
      <button type="button" className="btn danger mt12" disabled={send.busy} aria-busy={send.busy || undefined} onClick={() => setAsking(true)}>
        {send.busy ? <Spinner /> : t("Ask to delete my account")}
      </button>
      <Alert
        open={asking}
        title="Ask your owner to delete your account?"
        message="When they approve, you're signed out everywhere and can't undo it."
        onClose={() => setAsking(false)}
        actions={[
          { label: "Cancel", tone: "cancel", run: () => setAsking(false) },
          {
            label: "Send to owner",
            tone: "destructive",
            busy: send.busy,
            run: async () => {
              const ok = await send.run();
              setAsking(false);
              if (ok) {
                setReason("");
                toast("Request sent to your owner");
              }
            },
          },
        ]}
      />
    </Section>
  );
}
