import { useEffect, useState } from "react";
import { api, ApiError, invalidateAll } from "../../lib/api";
import { firstName } from "../../lib/format";
import { whatsappLink } from "../../lib/links";
import { copyText, FormError, Row, Section, Sheet, Spinner, useSubmit, useToast } from "../../components/kit";
import { Alert } from "../../components/Alert";
import { I } from "../../components/icons";
import "../../styles/ops.css";
import { useT } from "../../lib/i18n";

export interface Person {
  id: string;
  role: string;
  fullName: string;
  email: string;
}

export function ResetLinkSheet({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [shown, setShown] = useState<Person | null>(person);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [removing, setRemoving] = useState(false);
  const remove = useSubmit(async (id: string) => {
    await api(`/api/members/${encodeURIComponent(id)}`, { method: "DELETE" });
    invalidateAll();
  }, "Couldn't remove them. Try again.");

  useEffect(() => {
    if (person) {
      setShown(person);
      setUrl("");
      setErr("");
      remove.setError("");
    }
  }, [person]);

  const name = shown?.fullName || shown?.email || "";
  const who = firstName(name) || "there";
  const text = `Hi ${who}, here is a link to choose a new pOS password. It works once, within the next hour: ${url}`;

  async function make() {
    if (!shown) return;
    setBusy(true);
    setErr("");
    try {
      const r = await api<{ url: string }>(`/api/members/${encodeURIComponent(shown.id)}/reset-link`, {
        method: "POST",
      });
      setUrl(r.url);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't make a reset link.");
    } finally {
      setBusy(false);
    }
  }

  async function share() {
    try {
      await navigator.share({ title: "Reset your pOS password", text });
    } catch {}
  }

  return (
    <Sheet open={!!person} onClose={onClose} title={url ? t("Reset link ready") : t("Manage access")}>
      <Section>
        <div className="list">
          <Row avatar={name} title={name} sub={[shown?.role === "staff" ? "Staff" : "Tenant", shown?.email].filter(Boolean).join(" · ")} />
        </div>
      </Section>
      {url ? (
        <Section title="Reset link" footer="Send it only to this person. It works once and expires in an hour. Making a new one cancels this one.">
          <div className="link-box">{url}</div>
          <div className="stack-8 mt12">
            <a className="btn whatsapp" href={whatsappLink("", text)} target="_blank" rel="noopener noreferrer">
              <I.whatsapp /> {t("Send on WhatsApp")}
            </a>
            <div className="btn-row">
              <button
                className="btn gray md"
                onClick={async () => {
                  if (await copyText(url)) toast("Link copied", "copy");
                }}
              >
                <I.copy /> {t("Copy link")}
              </button>
              {"share" in navigator && (
                <button className="btn gray md" onClick={share}>
                  <I.share /> {t("Share")}
                </button>
              )}
            </div>
            <button className="btn tinted md" onClick={onClose}>
              {t("Done")}
            </button>
          </div>
        </Section>
      ) : (
        <Section footer={t("If {who} forgot their password, make a one-time link that lets them choose a new one.", { who })}>
          <FormError text={err} />
          <button className="btn" onClick={make} disabled={busy || remove.busy}>
            {busy ? (
              <Spinner />
            ) : (
              <>
                <I.key /> {t("Make reset link")}
              </>
            )}
          </button>
        </Section>
      )}
      {!url && (
        <Section footer="Ends their login straight away. Rent, repair and other records stay with you.">
          <FormError text={remove.error} />
          <button
            type="button"
            className="btn danger mt12"
            onClick={() => setRemoving(true)}
            disabled={busy || remove.busy}
            aria-busy={remove.busy || undefined}
          >
            {remove.busy ? (
              <Spinner />
            ) : (
              <>
                <I.trash /> {t("Remove from workspace")}
              </>
            )}
          </button>
        </Section>
      )}
      <Alert
        open={removing}
        title={t("Remove {name}?", { name })}
        message="They're signed out on every device, and their login and profile are deleted now. This can't be undone. To come back, they need a new invite."
        onClose={() => setRemoving(false)}
        actions={[
          { label: "Cancel", tone: "cancel", run: () => setRemoving(false) },
          {
            label: "Remove",
            tone: "destructive",
            run: async () => {
              setRemoving(false);
              if (shown && (await remove.run(shown.id))) {
                toast(t("{name} was removed", { name }));
                onClose();
              }
            },
          },
        ]}
      />
    </Sheet>
  );
}
