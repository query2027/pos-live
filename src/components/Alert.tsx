import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { haptic } from "../lib/ui/perf";
import { play } from "../lib/ui/sound";
import { useT } from "../lib/i18n";
import { Spinner } from "./kit";

export interface AlertAction {
  label: string;
  run: () => void;
  tone?: "cancel" | "destructive";
  busy?: boolean;
}

export function Alert({
  open,
  title,
  message,
  actions,
  onClose,
}: {
  open: boolean;
  title: string;
  message?: string;
  actions: AlertAction[];
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(onClose);
  const busyRef = useRef(false);
  const busy = actions.some((a) => a.busy);
  useLayoutEffect(() => {
    closeRef.current = onClose;
    busyRef.current = busy;
  }, [onClose, busy]);

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      haptic("warn");
      play("open");
      return;
    }
    if (!mounted) return;
    setClosing(true);
    const timer = setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, 200);
    return () => clearTimeout(timer);
  }, [open]);

  useLayoutEffect(() => {
    const el = box.current;
    if (!mounted || !el) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (el.querySelector<HTMLElement>("[data-tone='cancel']") ?? el.querySelector<HTMLElement>("button"))?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!busyRef.current) closeRef.current();
      } else if (e.key === "Tab") {
        const buttons = [...el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        e.preventDefault();
        if (!buttons.length) return;
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(at + (e.shiftKey ? -1 : 1) + buttons.length) % buttons.length].focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      const active = document.activeElement;
      if ((!active || active === document.body || el.contains(active)) && previous?.isConnected) previous.focus();
    };
  }, [mounted]);

  if (!mounted) return null;
  return createPortal(
    <div className={`alert-root ${closing ? "closing" : ""}`}>
      <div className="scrim" onClick={() => !busy && onClose()} />
      <div ref={box} className="alert" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-t`} aria-describedby={message ? `${id}-m` : undefined}>
        <div className="alert-text">
          <h2 id={`${id}-t`}>{t(title)}</h2>
          {message && <p id={`${id}-m`}>{t(message)}</p>}
        </div>
        <div className={`alert-actions ${actions.length === 2 ? "pair" : ""}`}>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              data-tone={a.tone}
              disabled={busy}
              onClick={() => {
                haptic();
                a.run();
              }}
            >
              {a.busy ? <Spinner size={18} /> : t(a.label)}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
