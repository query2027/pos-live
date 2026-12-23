import type { ReactNode, CSSProperties } from "react";
import { useNavigate } from "react-router";
import { I, Icon, type IconName } from "../icons";
import { IconTile, type TileIcon } from "../ClayIcon";
import { avatarGradient, initials } from "../../lib/format";
import { tr, trNode, useLocale, useT } from "../../lib/i18n";

export function Section({
  title,
  action,
  footer,
  children,
  style,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  style?: CSSProperties;
  className?: string;
}) {
  const l = useLocale();
  return (
    <section className={className ? `section ${className}` : "section"} style={style}>
      {(title || action) && (
        <div className="section-head">
          {title ? <h2>{trNode(title, l)}</h2> : <span />}
          {action}
        </div>
      )}
      {children}
      {footer && <div className="section-foot">{trNode(footer, l)}</div>}
    </section>
  );
}

export function Row({
  icon,
  iconBg,
  iconMuted,
  avatar,
  title,
  sub,
  value,
  end,
  chevron,
  onClick,
  to,
  danger,
  center,
  className = "",
}: {
  icon?: TileIcon;
  iconBg?: string;
  iconMuted?: boolean;
  avatar?: string;
  title: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  end?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  to?: string;
  danger?: boolean;
  center?: boolean;
  className?: string;
}) {
  const nav = useNavigate();
  const l = useLocale();
  const inner = (
    <>
      {icon && <IconTile icon={icon} bg={iconBg} muted={iconMuted} />}
      {avatar !== undefined && <Avatar name={avatar} />}
      <span className="grow">
        <span className="title" style={{ display: "block" }}>
          {trNode(title, l)}
        </span>
        {sub && (
          <span className="sub" style={{ display: "block" }}>
            {trNode(sub, l)}
          </span>
        )}
      </span>
      {(value !== undefined || end || chevron) && (
        <span className="end">
          {value !== undefined && <span className="value">{value}</span>}
          {end}
          {chevron && <I.chevR className="chev" />}
        </span>
      )}
    </>
  );
  const cls = `row ${danger ? "danger" : ""} ${center ? "center" : ""} ${className}`;
  if (onClick || to) {
    return (
      <button type="button" className={cls} onClick={() => (to ? nav(to) : onClick?.())}>
        {inner}
      </button>
    );
  }
  return <div className={cls}>{inner}</div>;
}

export function Avatar({ name, size }: { name: string; size?: "lg" }) {
  return (
    <span className={`avatar ${size ?? ""}`} aria-hidden="true" style={{ background: avatarGradient(name) }}>
      {initials(name)}
    </span>
  );
}

const STATUS: Record<string, { label: string; cls: string; icon?: IconName }> = {
  paid: { label: "Paid", cls: "green", icon: "check" },
  due: { label: "Due", cls: "orange", icon: "calendar" },
  upcoming: { label: "Upcoming", cls: "gray" },
  partial: { label: "Partly paid", cls: "orange", icon: "rupee" },
  awaiting: { label: "To confirm", cls: "purple", icon: "clock" },
  overdue: { label: "Overdue", cls: "red solid", icon: "alert" },
  open: { label: "Open", cls: "orange" },
  in_progress: { label: "In progress", cls: "blue" },
  done: { label: "Done", cls: "green", icon: "check" },
  pending: { label: "Pending", cls: "purple", icon: "clock" },
  confirmed: { label: "Confirmed", cls: "green", icon: "check" },
  rejected: { label: "Rejected", cls: "red" },
};
export function StatusPill({ status, label, plain }: { status: string; label?: string; plain?: boolean }) {
  const s = STATUS[status] ?? { label: status, cls: "gray" };
  const t = useT();
  return (
    <span className={`pill ${s.cls}`}>
      {!plain && s.icon && <Icon name={s.icon} />}
      {t(label ?? s.label)}
    </span>
  );
}
export const PRIORITY_COLOR: Record<string, string> = {
  high: "var(--red)",
  medium: "var(--orange)",
  low: "var(--green)",
};
export const PRIORITY_TEXT: Record<string, string> = {
  high: "var(--red-text)",
  medium: "var(--orange-text)",
  low: "var(--green-text)",
};
const PRIORITY: Record<string, { short: string; long: string; cls: string }> = {
  high: { short: "Urgent", long: "Urgent", cls: "red" },
  medium: { short: "Medium", long: "Medium priority", cls: "orange" },
  low: { short: "Low", long: "Low priority", cls: "green" },
};
export function priorityLabel(priority: string, long = false): string {
  const p = PRIORITY[priority] ?? PRIORITY.medium;
  return tr(long ? p.long : p.short);
}
export function PriorityPill({ priority }: { priority: string }) {
  useT();
  return <span className={`pill ${(PRIORITY[priority] ?? PRIORITY.medium).cls}`}>{priorityLabel(priority)}</span>;
}

export function Disclosure({
  title,
  summary,
  icon,
  tone,
  open,
  className = "",
  children,
}: {
  title: string;
  summary?: ReactNode;
  icon?: IconName;
  tone?: string;
  open?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <details className={`disclose disclose-row ${className}`} open={open}>
      <summary>
        {icon && <IconTile icon={icon} bg={tone} />}
        <span className="grow">
          <span className="title">{t(title)}</span>
          {summary && <span className="sub">{summary}</span>}
        </span>
        <I.chevR className="chev" aria-hidden="true" />
      </summary>
      <div className="disclose-body">{children}</div>
    </details>
  );
}
