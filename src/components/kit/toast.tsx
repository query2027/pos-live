import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "../icons";
import { haptic, motionReduced } from "../../lib/ui/perf";
import { rubberBand, velocityTracker } from "../../lib/ui/motion";
import { springTo, springTransition } from "../../lib/ui/spring";
import { trNode, useLocale } from "../../lib/i18n";

type ToastAction = { label: string; run: () => void };
type ToastT = {
  id: number;
  text: string;
  icon: IconName;
  out?: boolean;
  action?: ToastAction;
};
type ToastFn = (text: string, icon?: IconName, action?: ToastAction) => void;
const ToastCtx = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastT | null>(null);
  const timer = useRef<number>(0);
  const hide = useCallback((id: number) => {
    setToast((t) => (t && t.id === id ? { ...t, out: true } : t));
    timer.current = window.setTimeout(() => setToast((t) => (t && t.id === id ? null : t)), 260);
  }, []);
  const show = useCallback<ToastFn>(
    (text, icon = "checkCircle", action) => {
      clearTimeout(timer.current);
      const id = Date.now();
      setToast({ id, text, icon, action });
      timer.current = window.setTimeout(() => hide(id), action ? 5200 : 2400);
    },
    [hide],
  );
  const l = useLocale();
  const tdrag = useRef<{ y: number; dy: number } | null>(null);
  const ttrack = useRef(velocityTracker());
  const onToastDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest(".toast-action")) return;
    clearTimeout(timer.current);
    tdrag.current = { y: e.clientY, dy: 0 };
    ttrack.current.reset();
    ttrack.current.track(0);
    e.currentTarget.style.transition = "none";
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onToastMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = tdrag.current;
    if (!d) return;
    const raw = e.clientY - d.y;
    d.dy = raw <= 0 ? raw : rubberBand(raw, 18);
    ttrack.current.track(d.dy);
    e.currentTarget.style.translate = `0 ${d.dy.toFixed(1)}px`;
  };
  const onToastUp = (e: React.PointerEvent<HTMLDivElement>, id: number, hasAction: boolean) => {
    const d = tdrag.current;
    tdrag.current = null;
    if (!d) return;
    const el = e.currentTarget;
    const v = ttrack.current.velocity();
    const tapped = Math.abs(d.dy) < 4;
    const still = motionReduced();
    if (d.dy < -18 || v < -0.35 || (tapped && !hasAction)) {
      const to = Math.min(d.dy, 0) - 30;
      el.style.transition = still ? "none" : springTransition("translate", springTo(d.dy, to, Math.min(0, v), "snappy"));
      el.style.translate = `0 ${to}px`;
      hide(id);
    } else {
      el.style.transition = still ? "none" : springTransition("translate", springTo(d.dy, 0, v, "bouncy"));
      el.style.translate = "";
      timer.current = window.setTimeout(() => hide(id), hasAction ? 4000 : 1800);
    }
  };
  return (
    <ToastCtx.Provider value={show}>
      {children}
      <div className={`toast-wrap ${toast?.action ? "has-action" : ""}`} role="status" aria-live="polite">
        {toast && (
          <div
            key={toast.id}
            className={`toast ${toast.out ? "out" : ""}`}
            onPointerDown={onToastDown}
            onPointerMove={onToastMove}
            onPointerUp={(e) => onToastUp(e, toast.id, !!toast.action)}
            onPointerCancel={(e) => onToastUp(e, toast.id, !!toast.action)}
          >
            <Icon
              name={toast.icon}
              className={toast.icon === "checkCircle" ? "toast-pop" : undefined}
              style={{ color: toast.icon === "alert" ? "var(--toast-alert)" : "var(--toast-ok)" }}
            />
            <span className="toast-text">{trNode(toast.text, l)}</span>
            {toast.action && (
              <button
                type="button"
                className="toast-action"
                onClick={() => {
                  haptic();
                  toast.action?.run();
                  clearTimeout(timer.current);
                  hide(toast.id);
                }}
              >
                {trNode(toast.action.label, l)}
              </button>
            )}
          </div>
        )}
      </div>
    </ToastCtx.Provider>
  );
}
