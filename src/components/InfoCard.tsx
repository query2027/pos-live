import { useRef, type CSSProperties, type ReactNode } from "react";
import { Icon, I, type IconName } from "./icons";
import { Spinner } from "./kit";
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

const SCENES: Record<CardArt, { tone: Tone; icon: IconName; chips: [IconName, IconName]; label: string }> = {
  update: {
    tone: "blue",
    icon: "download",
    chips: ["sparkle", "check"],
    label: "An update is ready",
  },
  downloading: {
    tone: "blue",
    icon: "refresh",
    chips: ["cloudUp", "sparkle"],
    label: "Downloading an update",
  },
  updated: {
    tone: "green",
    icon: "checkCircle",
    chips: ["sparkle", "refresh"],
    label: "Updated",
  },
  whatsNew: {
    tone: "purple",
    icon: "gift",
    chips: ["sparkle", "bolt"],
    label: "What's new",
  },
  info: {
    tone: "teal",
    icon: "info",
    chips: ["chat", "help"],
    label: "Information",
  },
  tip: {
    tone: "orange",
    icon: "bulb",
    chips: ["sparkle", "compass"],
    label: "Tip",
  },
  success: {
    tone: "green",
    icon: "check",
    chips: ["sparkle", "receipt"],
    label: "Done",
  },
  warning: {
    tone: "orange",
    icon: "alert",
    chips: ["clock", "bell"],
    label: "Needs attention",
  },
  error: {
    tone: "red",
    icon: "x",
    chips: ["alert", "refresh"],
    label: "Something went wrong",
  },
  offline: {
    tone: "gray",
    icon: "wifiOff",
    chips: ["cloudUp", "clock"],
    label: "Offline",
  },
  security: {
    tone: "indigo",
    icon: "shield",
    chips: ["lock", "key"],
    label: "Security",
  },
  sync: {
    tone: "teal",
    icon: "cloudUp",
    chips: ["refresh", "check"],
    label: "Syncing",
  },
  install: {
    tone: "blue",
    icon: "install",
    chips: ["device", "sparkle"],
    label: "Install",
  },
  celebrate: {
    tone: "pink",
    icon: "sparkle",
    chips: ["gift", "check"],
    label: "Celebrate",
  },
  payment: {
    tone: "green",
    icon: "rupee",
    chips: ["receipt", "qr"],
    label: "Payment",
  },
  reminder: {
    tone: "purple",
    icon: "bell",
    chips: ["calendar", "chat"],
    label: "Reminder",
  },
};

export interface CardAction {
  label: string;
  run: () => void;
  icon?: IconName;
  busy?: boolean;
  disabled?: boolean;
}

function InfoArt({ art, size = "hero", progress, icon }: { art: CardArt; size?: "hero" | "compact"; progress?: number; icon?: IconName }) {
  const s = SCENES[art];
  const ring = progress !== undefined;
  return (
    <div className={`ic-art ${size} tone-${s.tone} art-${art}`} aria-hidden="true">
      <span className="ic-glow" />
      <span className="ic-rings" />
      {size === "hero" && (
        <>
          <span className="ic-chip c1">
            <Icon name={s.chips[0]} />
          </span>
          <span className="ic-chip c2">
            <Icon name={s.chips[1]} />
          </span>
          <span className="ic-spark s1" />
          <span className="ic-spark s2" />
          <span className="ic-spark s3" />
        </>
      )}
      <span className="ic-tile">
        <Icon name={icon ?? s.icon} />
        {ring && (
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
  icon,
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
  icon?: IconName;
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
      <InfoArt art={art} size={layout} progress={progress} icon={icon} />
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
