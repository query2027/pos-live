import { useEffect, useRef, useState } from "react";
import { motionReduced } from "../../lib/ui/perf";
import { useT } from "../../lib/i18n";

export function Spinner({ size = 20 }: { size?: number }) {
  const t = useT();
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" role="img" aria-label={t("Working")} className="tw:animate-spin">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const counted = new Set<string>();
export function CountUp({ value, format, id, duration = 900 }: { value: number; format: (n: number) => string; id: string; duration?: number }) {
  const [shown, setShown] = useState(() => (counted.has(id) || motionReduced() ? value : 0));
  const from = useRef(shown);
  useEffect(() => {
    counted.add(id);
    const start = from.current;
    if (start === value || motionReduced()) {
      from.current = value;
      setShown(value);
      return;
    }
    let frame = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      const n = Math.round(start + (value - start) * eased);
      from.current = n;
      setShown(n);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, id, duration]);
  return (
    <span className="count-up">
      <span aria-hidden="true">{format(shown)}</span>
      <span className="vh">{format(value)}</span>
    </span>
  );
}
