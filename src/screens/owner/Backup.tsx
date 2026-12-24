import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api, ApiError, invalidate, useApi } from "../../lib/api";
import type { Bundle, BundleProgress } from "../../lib/share/bundle";
import { buildCsv, EXPORTS, saveFile, saveText, type BackupDoc, type ExportKind } from "../../lib/share/export";
import { readPhotoIndex, sendPhotos, type PhotoFiles } from "../../lib/share/photoRestore";
import { isZip, openZip, ZipFull, ZipTooLarge, type ZipFile } from "../../lib/share/zip";
import type { BackupStatus } from "../../lib/types";
import { dateLabel, relTime, todayISO } from "../../lib/format";
import { haptic } from "../../lib/ui/perf";
import { Page, Row, Section, Sheet, Spinner, Toggle, useToast } from "../../components/kit";
import { Alert } from "../../components/Alert";
import { I } from "../../components/icons";
import { HeroArt } from "../../components/HeroArt";
import { useT } from "../../lib/i18n";
import "../../styles/quick.css";

type ZipKind = "everything" | "photos" | "sheets";
const sizeLabel = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`);

const MAX_BACKUP_BYTES = 15 * 1024 * 1024;
const isBackupPath = (path: string) => /(^|\/)pOS-backup-[^/]*\.json$/.test(path);

interface PickedBackup {
  name: string;
  doc: BackupDoc;
  zip: ZipFile | null;
  files: PhotoFiles | null;
}

async function readBackupFile(file: File): Promise<PickedBackup | { error: string }> {
  const tooLarge = { error: "This file is too large to be a pOS backup." };
  let doc: unknown;
  let zip: ZipFile | null = null;
  let files: PhotoFiles | null = null;
  try {
    if (await isZip(file)) {
      zip = await openZip(file);
      files = zip && (await readPhotoIndex(zip));
      const path = zip?.find(isBackupPath);
      if (files && !path) return { error: "This ZIP holds only photos. Restore the full export or a backup file first." };
      const text = zip && path ? await zip.read(path, MAX_BACKUP_BYTES) : null;
      doc = text && JSON.parse(await text.text());
    } else {
      if (file.size > MAX_BACKUP_BYTES) return tooLarge;
      doc = JSON.parse(await file.text());
    }
  } catch (e) {
    return e instanceof ZipTooLarge ? tooLarge : { error: "This file isn't a pOS backup." };
  }
  const d = doc as Partial<BackupDoc> | null;
  if (!d || d.app !== "pOS" || !Array.isArray(d.properties)) return { error: "This file isn't a pOS backup." };
  if (d.version !== 1)
    return {
      error: "This backup was made by a newer version of pOS. Update the app first.",
    };
  return { name: file.name, doc: d as BackupDoc, zip, files };
}

function Progress({ text, progress, stop, onStop }: { text: string; progress: BundleProgress | null; stop: string; onStop: () => void }) {
  const t = useT();
  return (
    <div className="export-progress" role="status" aria-live="polite">
      <div className="between">
        <span className="t-sub w6">{text}</span>
        <button type="button" className="btn gray sm" onClick={onStop}>
          {t(stop)}
        </button>
      </div>
      <div className="export-bar" data-wait={progress?.total ? undefined : ""}>
        <span style={{ transform: `scaleX(${progress?.total ? progress.done / progress.total : 0.3})` }} />
      </div>
      <span className="t-foot c2">{t("Keep this screen open until it finishes.")}</span>
    </div>
  );
}

const untilAborted = <T,>(work: Promise<T>, signal: AbortSignal) =>
  Promise.race([work, new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }))]);

const canSend = (file: File) => typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });

export default function Backup() {
  const t = useT();
  const toast = useToast();
  const nav = useNavigate();
  const status = useApi<BackupStatus>("/api/backup/status");
  const [doc, setDoc] = useState<BackupDoc | null>(null);
  const [busy, setBusy] = useState<"" | "backup" | "restore" | "photosIn" | "skip" | ZipKind | ExportKind>("");
  const [withPhotos, setWithPhotos] = useState(true);
  const [progress, setProgress] = useState<BundleProgress | null>(null);
  const [made, setMade] = useState<Bundle | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const [picked, setPicked] = useState<PickedBackup | null>(null);
  const [askSkip, setAskSkip] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const photoZip = useRef<HTMLInputElement>(null);

  async function load(): Promise<BackupDoc> {
    if (doc) return doc;
    const d = await api<BackupDoc>("/api/backup.json", { timeoutMs: 60_000 });
    setDoc(d);
    invalidate("/api/backup/status");
    return d;
  }

  async function run(what: "backup" | ExportKind) {
    setBusy(what);
    try {
      const d = await load();
      if (what === "backup") {
        await saveText(JSON.stringify(d), `pOS-backup-${d.exportedOn}.json`, "application/json");
        toast("Backup downloaded");
      } else {
        const { csv, filename } = buildCsv(d, what);
        const r = await saveText(csv, filename, "text/csv", true);
        if (r === "downloaded") toast("CSV downloaded");
      }
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't prepare the file. Try again.", "alert");
    } finally {
      setBusy("");
    }
  }

  async function runZip(what: ZipKind) {
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy(what);
    setMade(null);
    setProgress(null);
    try {
      const m = await import("../../lib/share/bundle");
      const options = { signal: ctl.signal, onProgress: setProgress };
      const build = async () => {
        if (what === "photos") return m.photoBundle(todayISO(), options);
        const d = await load();
        return what === "sheets" ? m.sheetBundle(d) : m.workspaceBundle(d, withPhotos, options);
      };
      const out = await untilAborted(build(), ctl.signal);
      if (what === "photos" && !out.photos && !out.missing) return toast("There are no photos in this account yet", "info");
      setMade(out);
      haptic("success");
      await saveFile(out.file);
    } catch (e) {
      if (ctl.signal.aborted) toast("Export cancelled", "info");
      else {
        haptic("warn");
        const full = e instanceof ZipFull && "Your photos don't fit in one ZIP. Turn off Include photos to export the records.";
        toast(full || (e instanceof ApiError ? e.message : "Couldn't prepare the file. Try again."), "alert");
      }
    } finally {
      setBusy("");
      setProgress(null);
      abort.current = null;
    }
  }

  async function pick(f: File | undefined) {
    if (file.current) file.current.value = "";
    if (!f) return;
    const r = await readBackupFile(f);
    if ("error" in r) toast(r.error, "alert");
    else setPicked(r);
  }

  async function addPhotos(zip: ZipFile, files: PhotoFiles, thenHome: boolean) {
    const ctl = new AbortController();
    abort.current = ctl;
    setBusy("photosIn");
    setProgress(null);
    try {
      const { added, missing } = await untilAborted(sendPhotos(zip, files, { signal: ctl.signal, onProgress: setProgress }), ctl.signal);
      if (!missing) {
        haptic("success");
        toast(t("{n} photos restored", { n: added }));
        if (thenHome) nav("/", { replace: true });
      } else if (added) toast(t("{n} photos restored. {m} couldn't be added from this ZIP.", { n: added, m: missing }), "info");
      else toast("None of these photos could be added. Check that it's the right ZIP.", "alert");
    } catch (e) {
      if (ctl.signal.aborted) toast("Stopped. Choose the same ZIP again to add the rest.", "info");
      else {
        haptic("warn");
        toast(e instanceof ApiError ? e.message : "Couldn't add the photos. Try again.", "alert");
      }
    } finally {
      setBusy("");
      setProgress(null);
      abort.current = null;
      invalidate("/api/");
    }
  }

  async function pickPhotos(f: File | undefined) {
    if (photoZip.current) photoZip.current.value = "";
    if (!f) return;
    let zip: ZipFile | null = null;
    let files: PhotoFiles | null = null;
    try {
      zip = (await isZip(f)) ? await openZip(f) : null;
      files = zip && (await readPhotoIndex(zip));
    } catch {}
    if (zip && files) await addPhotos(zip, files, false);
    else toast("pOS can't match any photos in this file. Choose an export made with photos included.", "alert");
  }

  async function skipPhotos() {
    setBusy("skip");
    try {
      await api("/api/restore/photos", { method: "DELETE" });
      setAskSkip(false);
      toast("Photos skipped");
      invalidate("/api/backup/status");
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Something went wrong.", "alert");
    } finally {
      setBusy("");
    }
  }

  async function restore() {
    if (!picked) return;
    const { zip, files } = picked;
    setBusy("restore");
    try {
      const { photos } = await api<{ photos: number }>("/api/restore", { method: "POST", body: picked.doc });
      setPicked(null);
      setDoc(null);
      invalidate("/api/");
      if (photos && zip && files) await addPhotos(zip, files, true);
      else if (photos) toast("Records restored. Add their photos from your export ZIP.", "info");
      else {
        toast("Backup restored");
        nav("/", { replace: true });
      }
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Couldn't restore the backup. Try again.", "alert");
    } finally {
      setBusy("");
    }
  }

  const s = status.data;
  const waiting = s?.canRestore ? 0 : (s?.photosWaiting ?? 0);
  const p = picked?.doc;
  const summary: [string, number][] = p
    ? [
        ["Properties", p.properties.length],
        ["Units", p.units.length],
        ["Tenants", p.tenants.length],
        ["Rent months", p.charges.length],
        ["Payments", p.payments.length],
        ["Expenses", p.expenses.length],
        ["Requests", p.maintenanceRequests?.length ?? 0],
      ]
    : [];

  return (
    <Page title="Export & backup" back tabs={false} grouped>
      <Section
        footer={
          s?.lastBackupAt
            ? t("Last downloaded {when}", { when: relTime(s.lastBackupAt) })
            : t("Passwords are never part of an export. Keep the file somewhere private.")
        }
      >
        <div className="card export-card">
          <div className="export-head">
            <HeroArt art="backup" size="md" />
            <span className="grow">
              <b className="t-title3">{t("Export everything")}</b>
              <span className="t-sub c2">{t("One ZIP with your full backup, a spreadsheet for every topic, and your photos sorted into folders.")}</span>
            </span>
          </div>
          <ul className="export-parts">
            <li>
              <I.lock aria-hidden="true" /> {t("Full backup you can restore")}
            </li>
            <li>
              <I.chart aria-hidden="true" /> {t("Rent, payments, tenants, expenses and more as CSV")}
            </li>
            <li data-off={withPhotos ? undefined : ""}>
              <I.camera aria-hidden="true" /> {t("Payment screenshots, repair, meter and profile photos")}
            </li>
          </ul>
          <div className="list export-toggle">
            <Toggle label="Include photos" checked={withPhotos} onChange={setWithPhotos} disabled={!!busy} />
          </div>
          {busy === "everything" || busy === "photos" ? (
            <Progress
              text={
                !progress
                  ? t("Collecting your records…")
                  : progress.done < progress.total
                    ? t("Photo {done} of {total}", { done: progress.done, total: progress.total })
                    : t("Packing the ZIP…")
              }
              progress={progress}
              stop="Cancel"
              onStop={() => abort.current?.abort()}
            />
          ) : (
            <button type="button" className="btn" disabled={!!busy} onClick={() => void runZip("everything")}>
              <I.download /> {t("Export as ZIP")}
            </button>
          )}
          {made && (
            <div className="export-done" role="status">
              <I.checkCircle aria-hidden="true" />
              <span className="grow">
                <b>{made.file.name}</b>
                <span>
                  {[
                    made.sheets > 0 && t("{n} spreadsheets", { n: made.sheets }),
                    made.photos > 0 && t("{n} photos", { n: made.photos }),
                    sizeLabel(made.file.size),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {made.missing > 0 && (
                  <span className="c-orange">{t("{n} photos couldn't be fetched. They're marked in photo-list.csv.", { n: made.missing })}</span>
                )}
              </span>
              <button type="button" className="btn tinted sm" onClick={() => void saveFile(made.file, true)}>
                {canSend(made.file) ? <I.share /> : <I.download />} {t(canSend(made.file) ? "Share" : "Save again")}
              </button>
            </div>
          )}
        </div>
      </Section>

      <Section title="Just one part">
        <div className="list icons">
          <Row
            icon="camera"
            iconBg="var(--purple)"
            title="Photos only"
            sub="ZIP with a folder per type and a list of what each photo is"
            onClick={() => !busy && void runZip("photos")}
            end={busy === "photos" ? <Spinner size={18} /> : <I.chevR className="chev" />}
          />
          <Row
            icon="chart"
            iconBg="var(--green)"
            title="All spreadsheets"
            sub="ZIP with every CSV below"
            onClick={() => !busy && void runZip("sheets")}
            end={busy === "sheets" ? <Spinner size={18} /> : <I.chevR className="chev" />}
          />
          <Row
            icon="lock"
            iconBg="var(--accent)"
            title="Backup file only"
            sub="JSON file without photos, for restoring"
            onClick={() => !busy && run("backup")}
            end={busy === "backup" ? <Spinner size={18} /> : <I.chevR className="chev" />}
          />
        </div>
      </Section>

      <Section
        title="Restore"
        footer={
          busy === "photosIn"
            ? undefined
            : waiting
              ? t("Your records are back, but these photos are still only in your export. Choose that ZIP, or a photos-only ZIP from the same account.")
              : s?.canRestore
                ? t(
                    "Loads the records and photos from an export ZIP. Tenants and staff join again with new invites. A backup file (.json) has no photos in it.",
                  )
                : t(
                    "Restore works only in an account with no properties or tenants yet, so it never mixes with or replaces your data. To move to a new pOS address, create a new account there (without demo data) and restore into it.",
                  )
        }
      >
        {busy === "photosIn" ? (
          <div className="card export-card">
            <Progress
              text={progress ? t("Restoring photo {done} of {total}", { done: progress.done, total: progress.total }) : t("Matching photos to your records…")}
              progress={progress}
              stop="Stop"
              onStop={() => abort.current?.abort()}
            />
          </div>
        ) : waiting ? (
          <div className="list icons">
            <Row
              icon="camera"
              iconBg="var(--orange)"
              title={t("Add {n} photos", { n: waiting })}
              sub="Choose the export ZIP they're in"
              onClick={() => !busy && photoZip.current?.click()}
              end={<I.chevR className="chev" />}
            />
            <Row icon="out" iconBg="var(--label-3)" title="Skip these photos" sub="Keep the records without them" onClick={() => !busy && setAskSkip(true)} />
          </div>
        ) : (
          <div className="list icons">
            <Row
              icon="restore"
              iconBg={s?.canRestore ? "var(--orange)" : "var(--label-3)"}
              iconMuted={!s?.canRestore}
              title="Restore from a backup file"
              sub={s?.canRestore ? "Choose an export (.zip) or backup (.json)" : "Available in an empty account"}
              onClick={s?.canRestore && !busy ? () => file.current?.click() : undefined}
              end={busy === "restore" ? <Spinner size={18} /> : s?.canRestore ? <I.chevR className="chev" /> : undefined}
            />
          </div>
        )}
        <input
          ref={photoZip}
          type="file"
          accept="application/zip,.zip"
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => void pickPhotos(e.target.files?.[0])}
        />
        <Alert
          open={askSkip}
          title="Skip these photos?"
          message="pOS stops asking for them. They stay in your export ZIP, but can't be added to these records later."
          onClose={() => setAskSkip(false)}
          actions={[
            { label: "Cancel", tone: "cancel", run: () => setAskSkip(false) },
            { label: "Skip", tone: "destructive", busy: busy === "skip", run: () => void skipPhotos() },
          ]}
        />
        <input
          ref={file}
          type="file"
          accept="application/json,.json,application/zip,.zip"
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </Section>

      <Section title="One spreadsheet at a time" footer="CSV files open in Excel, Google Sheets or your accountant's software. Amounts are in rupees.">
        <div className="list icons">
          {EXPORTS.map((x) => (
            <Row
              key={x.kind}
              icon="share"
              iconBg="var(--green)"
              title={x.title}
              sub={doc ? t("{n} rows · {sub}", { n: x.count(doc), sub: x.sub }) : x.sub}
              onClick={() => !busy && run(x.kind)}
              end={busy === x.kind ? <Spinner size={18} /> : <I.chevR className="chev" />}
            />
          ))}
        </div>
      </Section>

      <Section>
        <div className="banner blue">
          <I.alert />
          <div className="grow">
            <b>{t("These files hold personal details")}</b>
            <span>{t("Phone numbers, PANs, payment references and photos are inside. Share them only with people you trust, like your CA.")}</span>
          </div>
        </div>
      </Section>

      <Sheet
        open={!!picked}
        onClose={() => busy !== "restore" && setPicked(null)}
        title="Restore this backup?"
        onDone={restore}
        doneLabel="Restore"
        busy={busy === "restore"}
      >
        {p && (
          <>
            <Section
              title={t("Backup from {date}", {
                date: dateLabel(p.exportedOn, true),
              })}
              footer={t("File: {name}", { name: picked.name })}
            >
              <div className="list">
                {p.owner?.fullName && <Row title="Owner" value={p.owner.fullName} />}
                {summary.map(([label, n]) => (
                  <Row key={label} title={label} value={String(n)} />
                ))}
                <Row title="Photos" value={picked.files ? String(picked.files.size) : "None in this file"} />
              </div>
            </Section>
            <Section>
              <div className="banner blue">
                <I.alert />
                <div className="grow">
                  <b>{t("After restoring")}</b>
                  <span>
                    {t(
                      "Invite your tenants and staff again from Invites & people. Old receipt QR codes stop verifying; share receipts again from the restored payments.",
                    )}
                  </span>
                </div>
              </div>
            </Section>
          </>
        )}
      </Sheet>
    </Page>
  );
}
