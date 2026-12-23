import type { ReactNode } from "react";
import { artSrc, type EmptyArt } from "./kit";
import { useHoverTilt } from "../lib/ui/delight";
import "../styles/hero-art.css";

const SIZES = { sm: [44, 33], md: [64, 48], lg: [176, 132] } as const;

export function HeroArt({ art, size = "sm", className }: { art: EmptyArt; size?: keyof typeof SIZES; className?: string }) {
  const [w, h] = SIZES[size];
  return (
    <span className={`ha ha-${size}${className ? ` ${className}` : ""}`} aria-hidden="true">
      <img key={art} className="ha-img" src={artSrc(art)} alt="" width={w} height={h} decoding="async" draggable={false} />
    </span>
  );
}

export function TiltHero({ className, children }: { className: string; children: ReactNode }) {
  const ref = useHoverTilt<HTMLDivElement>(4);
  return (
    <div className={className} data-tilt ref={ref}>
      {children}
    </div>
  );
}
