import { useEffect, useState, type CSSProperties } from "react";
import { I } from "../icons";
import { avatarTone, initials } from "../../lib/format";
import { usePersonPhoto } from "../../lib/people";

type AvatarSize = "sm" | "lg";

export function Avatar({ name, size, photo }: { name: string; size?: AvatarSize; photo?: string | null }) {
  const found = usePersonPhoto(name);
  const src = photo === undefined ? found : photo;
  const [broken, setBroken] = useState("");
  const [loaded, setLoaded] = useState("");
  useEffect(() => setBroken(""), [src]);
  const letters = initials(name);
  const [from, to] = avatarTone(name);
  return (
    <span className={size ? `avatar ${size}` : "avatar"} aria-hidden="true" style={{ "--av-from": from, "--av-to": to } as CSSProperties}>
      {letters === "?" ? <I.person className="av-blank" /> : <span className="av-letters">{letters}</span>}
      {src && src !== broken && (
        <img
          className="av-photo"
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          data-on={loaded === src ? "" : undefined}
          onLoad={() => setLoaded(src)}
          onError={() => setBroken(src)}
        />
      )}
    </span>
  );
}

export function AvatarGroup({ names, max = 3 }: { names: string[]; max?: number }) {
  const shown = names.slice(0, max);
  const more = names.length - shown.length;
  return (
    <span className="avatar-group" aria-hidden="true">
      {shown.map((n, i) => (
        <Avatar key={`${n}-${i}`} name={n} size="sm" />
      ))}
      {more > 0 && <span className="avatar sm av-more">+{more}</span>}
    </span>
  );
}
