import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "../lib/i18n";
import { haptic, motionReduced } from "../lib/ui/perf";
import { useTourState } from "../lib/ui/tour";
import { useInstall } from "../lib/ui/install";
import { I, Icon, type IconName } from "./icons";

const KEY = "pos.installPrompt";
const WAIT_MS = 7 * 24 * 60 * 60 * 1000;
let shown = false;

const PERKS: { icon: IconName; label: string }[] = [
  { icon: "bolt", label: "One tap" },
  { icon: "device", label: "Full screen" },
  { icon: "wifiOff", label: "Works offline" },
];

function snoozed() {
  try {
    const at = Number(localStorage.getItem(KEY));
    return at > 0 && Date.now() - at < WAIT_MS;
  } catch {
    return false;
  }
}

function snooze() {
  try {
    localStorage.setItem(KEY, String(Date.now()));
  } catch {}
}

export function InstallCard() {
  const t = useT();
  const tour = useTourState();
  const { standalone, ios, canPrompt, prompt } = useInstall();
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const main = useRef<HTMLButtonElement>(null);
  const ready = !standalone && (ios || canPrompt);

  useEffect(() => {
    if (!ready || tour || open || shown || snoozed()) return;
    let timer = 0;
    const check = () => {
      if (document.querySelector(".sheet-root, .qs-root")) {
        timer = window.setTimeout(check, 1500);
        return;
      }
      shown = true;
      setOpen(true);
    };
    timer = window.setTimeout(check, 2400);
    return () => window.clearTimeout(timer);
  }, [ready, tour, open]);

  useEffect(() => {
    if (open && !ready) setOpen(false);
  }, [open, ready]);

  const close = (later: boolean) => {
    if (later) snooze();
    if (motionReduced()) {
      setOpen(false);
      return;
    }
    setLeaving(true);
    window.setTimeout(() => {
      setOpen(false);
      setLeaving(false);
    }, 220);
  };

  useEffect(() => {
    if (!open) return;
    main.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const install = async () => {
    haptic();
    const accepted = await prompt();
    close(!accepted);
  };
  const accept = () => {
    if (ios) {
      close(true);
      return;
    }
    void install();
  };

  if (!open) return null;
  const card = (
    <div className={`ip-root ${leaving ? "leaving" : ""}`}>
      <div className="ip-scrim" onClick={() => close(true)} />
      <section className="ip-card" role="dialog" aria-modal="true" aria-labelledby="ip-title">
        <div className="ip-icon">
          <img src="/icons/icon-192.png" width={88} height={88} alt="" />
        </div>
        <button type="button" className="ip-close" aria-label={t("Close")} onClick={() => close(true)}>
          <I.x />
        </button>
        <h2 id="ip-title" className="ip-title">
          {t("Install pOS")}
        </h2>
        <p className="ip-text">{t("No app store needed. Installs in a few seconds.")}</p>
        <ul className="ip-perks">
          {PERKS.map((p) => (
            <li key={p.icon}>
              <Icon name={p.icon} />
              <span>{t(p.label)}</span>
            </li>
          ))}
        </ul>
        {ios && (
          <p className="ip-steps">
            {t("Tap")} <I.share /> {t("Share, then Add to Home Screen. It opens full screen, like an app.")}
          </p>
        )}
        <button ref={main} type="button" className="btn ip-main" onClick={accept}>
          {!ios && <Icon name="install" />}
          {ios ? t("Got it") : t("Install pOS")}
        </button>
        {!ios && (
          <button type="button" className="ip-later" onClick={() => close(true)}>
            {t("Not now")}
          </button>
        )}
      </section>
    </div>
  );
  return createPortal(card, document.body);
}
