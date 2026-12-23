import type { CSSProperties } from "react";
import { Icon, type IconName } from "./icons";

type ClayExtra = "broom" | "tap";
export type TileIcon = IconName | ClayExtra;

const CLAY = new Set<string>(
  (
    "home rupee people wrench building key receipt gauge bolt chart person gear camera clock alert calendar " +
    "wallet qr out trash pencil userPlus checkCircle drop install inbox link bank cash sparkle wifiOff cloudUp " +
    "tag print shield help restore compass refresh download gift info bulb bell sun moon speaker motion " +
    "contrast hand sliders phone chat share copy lock device laptop search send broom tap"
  ).split(" "),
);
const SAME_AS: Partial<Record<TileIcon, TileIcon>> = { check: "checkCircle", call: "phone" };

function claySrc(icon: TileIcon): string | null {
  const name = SAME_AS[icon] ?? icon;
  return CLAY.has(name) ? `/img/clay/${name}.webp` : null;
}

function ClayPicture({ src }: { src: string }) {
  return <img src={src} alt="" width={36} height={36} decoding="async" draggable={false} />;
}

export function IconTile({
  icon,
  bg = "var(--accent)",
  muted,
  className = "",
  style,
}: {
  icon: TileIcon;
  bg?: string;
  muted?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const src = claySrc(icon);
  if (src)
    return (
      <span className={`icon-sq is-clay ${muted ? "is-muted" : ""} ${className}`} style={style} aria-hidden="true">
        <ClayPicture src={src} />
      </span>
    );
  return (
    <span className={`icon-sq ${className}`} style={{ background: bg, ...style }}>
      <Icon name={icon as IconName} />
    </span>
  );
}

export function QuickIcon({ icon, bg }: { icon: TileIcon; bg: string }) {
  const src = claySrc(icon);
  if (src)
    return (
      <span className="q-ic is-clay" style={{ "--tone": bg } as CSSProperties} aria-hidden="true">
        <ClayPicture src={src} />
      </span>
    );
  return (
    <span className="q-ic" style={{ background: `linear-gradient(160deg, color-mix(in srgb, ${bg} 78%, white), ${bg})` }}>
      <Icon name={icon as IconName} />
    </span>
  );
}
