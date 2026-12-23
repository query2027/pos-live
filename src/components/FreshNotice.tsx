import { useEffect, useState } from "react";
import { refreshOnScreen, useOldSnapshot } from "../lib/api";
import { tr, useT } from "../lib/i18n";
import { haptic } from "../lib/ui/perf";
import { I } from "./icons";
import { Spinner } from "./kit";

export function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const on = () => setOnline(true),
      off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

function ageText(since: number, now = Date.now()): string {
  const hours = Math.max(1, Math.floor((now - since) / 3_600_000));
  if (hours < 24) return hours === 1 ? tr("an hour ago") : tr("{n} hours ago", { n: hours });
  const days = Math.floor(hours / 24);
  return days === 1 ? tr("yesterday") : tr("{n} days ago", { n: days });
}

export function FreshNotice() {
  const t = useT();
  const old = useOldSnapshot();
  const online = useOnline();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const app = document.querySelector(".app");
    app?.classList.toggle("has-old-data", !!old);
    return () => app?.classList.remove("has-old-data");
  }, [old]);

  if (!old || !online) return null;
  const age = ageText(old.since);
  const failed = old.failed && !busy;
  return (
    <div className={`fresh-notice${failed ? " failed" : ""}`} role="status" aria-live="polite">
      {failed ? <I.alert /> : <Spinner size={16} />}
      <span>{t(failed ? "Couldn't refresh · updated {age}" : "Refreshing · updated {age}", { age })}</span>
      {failed && (
        <button
          type="button"
          className="fresh-retry"
          onClick={() => {
            haptic();
            setBusy(true);
            void refreshOnScreen().finally(() => setBusy(false));
          }}
        >
          {t("Try again")}
        </button>
      )}
    </div>
  );
}

export function OfflineAge() {
  const t = useT();
  const old = useOldSnapshot();
  if (!old) return null;
  return (
    <>
      {" · "}
      {t("Updated {age}", { age: ageText(old.since) })}
    </>
  );
}
