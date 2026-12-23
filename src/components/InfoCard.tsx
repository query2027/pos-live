import { useRef, type CSSProperties, type ReactNode } from "react";
import { Icon, I, type IconName } from "./icons";
import { artSrc, Spinner, type EmptyArt } from "./kit";
import { trNode, useLocale, useT } from "../lib/i18n";
import { haptic } from "../lib/ui/perf";
import { useSwipeDismiss } from "../lib/ui/gestures";

export type CardArt =
  | "update"
  | "downloading"
  | "updated"
  | "whatsNew"
  | "info"
  | "tip"
  | "success"
  | "warning"
  | "error"
  | "offline"
  | "security"
  | "sync"
  | "install"
  | "celebrate"
  | "payment"
  | "reminder";

type Tone = "blue" | "indigo" | "purple" | "green" | "orange" | "red" | "teal" | "gray" | "pink";

const SCENES: Record<CardArt, { tone: Tone; art: EmptyArt; label: string }> = {
  update: { tone: "blue", art: "update", label: "An update is ready" },
  downloading: { tone: "blue", art: "downloading", label: "Downloading an update" },
  updated: { tone: "green", art: "updated", label: "Updated" },
  whatsNew: { tone: "purple", art: "whats-new", label: "What's new" },
  info: { tone: "teal", art: "info", label: "Information" },
  tip: { tone: "orange", art: "tip", label: "Tip" },
  success: { tone: "green", art: "caught-up", label: "Done" },
  warning: { tone: "orange", art: "warning", label: "Needs attention" },
  error: { tone: "red", art: "error", label: "Something went wrong" },
  offline: { tone: "gray", art: "offline", label: "Offline" },
  security: { tone: "indigo", art: "locked", label: "Security" },
  sync: { tone: "teal", art: "synced", label: "Syncing" },
  install: { tone: "blue", art: "install", label: "Install" },
  celebrate: { tone: "pink", art: "celebrate", label: "Celebrate" },
  payment: { tone: "green", art: "upi-pay", label: "Payment" },
  reminder: { tone: "purple", art: "reminder", label: "Reminder" },
};

export interface CardAction {
  label: string;
  run: () => void;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
}

function InfoArt({ art, size = "hero", progress }: { art: CardArt; size?: "hero" | "compact"; progress?: number }) {
  const s = SCENES[art];
  return (
    <div className={`ic-art ${size} tone-${s.tone} art-${art}`} aria-hidden="true">
      <span className="ic-glow" />
      <span className="ic-stage">
        <img key={s.art} className="ic-img" src={artSrc(s.art)} alt="" width={176} height={132} decoding="async" draggable={false} />
        {progress !== undefined && (
          <svg className="ic-ring" viewBox="0 0 100 100">
            <circle cx="50" cy="50" r="46" pathLength={100} />
            <circle
              cx="50"
              cy="50"
              r="46"
              pathLength={100}
              className="fg"
              style={{
                strokeDashoffset: 100 - Math.round(Math.max(0, Math.min(1, progress)) * 100),
              }}
            />
          </svg>
        )}
      </span>
    </div>
  );
}

export function InfoCard({
  art,
  layout = "hero",
  eyebrow,
  title,
  text,
  primary,
  secondary,
  onDismiss,
  onClick,
  progress,
  children,
  className = "",
  style,
  headingLevel = 3,
}: {
  art: CardArt;
  layout?: "hero" | "compact";
  eyebrow?: ReactNode;
  title: ReactNode;
  text?: ReactNode;
  primary?: CardAction;
  secondary?: CardAction;
  onDismiss?: () => void;
  onClick?: () => void;
  progress?: number;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  headingLevel?: 2 | 3;
}) {
  const t = useT();
  const l = useLocale();
  const card = useRef<HTMLElement>(null);
  useSwipeDismiss(card, onDismiss);
  const Heading = headingLevel === 2 ? "h2" : "h3";
  const s = SCENES[art];
  const button = (a: CardAction, kind: "primary" | "secondary") => (
    <button
      type="button"
      className={`btn ${layout === "hero" ? "md" : "sm"} ${kind === "secondary" ? "gray" : "ic-primary"}`}
      disabled={a.disabled || a.busy}
      onClick={(e) => {
        e.stopPropagation();
        haptic();
        a.run();
      }}
    >
      {a.busy ? <Spinner size={18} /> : a.icon && <Icon name={a.icon} />}
      {t(a.label)}
    </button>
  );
  const body = (
    <>
      <InfoArt art={art} size={layout} progress={progress} />
      <div className="ic-body">
        {eyebrow && <div className="ic-eyebrow">{trNode(eyebrow, l)}</div>}
        <Heading className="ic-title">{trNode(title, l)}</Heading>
        {text && <p className="ic-text">{trNode(text, l)}</p>}
        {children}
        {(primary || secondary) && (
          <div className="ic-actions">
            {primary && button(primary, "primary")}
            {secondary && button(secondary, "secondary")}
          </div>
        )}
      </div>
    </>
  );
  const cls = `info-card ${layout} tone-${s.tone} ${onClick ? "tap" : ""} ${className}`;
  return (
    <article
      ref={card}
      className={cls}
      style={style}
      aria-label={typeof title === "string" ? t(title) : t(s.label)}
      data-swipe-dismiss={onDismiss ? "" : undefined}
    >
      {onClick ? (
        <button type="button" className="ic-hit" onClick={onClick}>
          {body}
        </button>
      ) : (
        body
      )}
      {onDismiss && (
        <button
          type="button"
          className="ic-close"
          aria-label={t("Dismiss")}
          onClick={() => {
            haptic();
            onDismiss();
          }}
        >
          <I.x />
        </button>
      )}
    </article>
  );
}
