import { useT } from "../../lib/i18n";
import { StateNote, useOnlineNow } from "./states";

export function Skeleton({ rows = 3, avatar = true }: { rows?: number; avatar?: boolean }) {
  const t = useT();
  return (
    <div className="list sk-list" role="status" aria-busy="true" aria-label={t("Loading")}>
      {Array.from({ length: rows }, (_, i) => (
        <div className="sk-row" key={i} aria-hidden="true">
          {avatar && <div className="sk" style={{ width: 40, height: 40, borderRadius: 20, flex: "none" }} />}
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="sk sk-line" style={{ width: `${62 - ((i * 9) % 24)}%` }} />
            <div className="sk sk-line sm" style={{ width: `${36 + ((i * 7) % 20)}%` }} />
          </div>
          <div className="sk" style={{ height: 22, width: 60, borderRadius: 11, flex: "none" }} />
        </div>
      ))}
    </div>
  );
}
export function SkeletonPage({ variant = "home" }: { variant?: "home" | "list" | "detail" }) {
  if (variant === "list")
    return (
      <div className="section stack-12">
        <div className="sk sk-block" style={{ height: 36, borderRadius: 18 }} />
        <Skeleton rows={6} />
      </div>
    );
  if (variant === "detail")
    return (
      <div className="section stack-12">
        <div className="sk sk-block" style={{ height: 120 }} />
        <div className="sk sk-block" style={{ height: 50, borderRadius: 25 }} />
        <Skeleton rows={3} avatar={false} />
      </div>
    );
  return (
    <div className="section stack-12">
      <div className="sk sk-block" style={{ height: 96 }} />
      <div className="sk sk-block" style={{ height: 150 }} />
      <Skeleton rows={3} />
    </div>
  );
}

export function RouteFallback({ variant = "home" }: { variant?: "home" | "list" | "detail" }) {
  const online = useOnlineNow();
  const t = useT();
  return (
    <div className="page fade no-tabs route-fallback">
      <div className="large-title" aria-hidden="true">
        <div className="sk sk-title" />
      </div>
      {!online && (
        <div className="route-fallback-note">
          <StateNote tone="warn" icon="wifiOff">
            {t("You're offline. This screen opens by itself when you're back online.")}
          </StateNote>
        </div>
      )}
      <div aria-hidden="true">
        <SkeletonPage variant={variant} />
      </div>
    </div>
  );
}
