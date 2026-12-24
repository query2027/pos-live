import { Children, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { I } from "./icons";
import { haptic, motionReduced } from "../lib/ui/perf";
import { useT } from "../lib/i18n";

export function CardDeck({ children, label, icon }: { children: ReactNode; label: string; icon?: ReactNode }) {
  const t = useT();
  const items = Children.toArray(children);
  const count = items.length;
  const track = useRef<HTMLUListElement>(null);
  const frame = useRef(0);
  const current = useRef(0);
  const lastCount = useRef(count);
  const [at, setAt] = useState(0);
  const shown = Math.min(at, count - 1);

  const measure = () => {
    frame.current = 0;
    const el = track.current;
    if (!el?.clientWidth) return;
    const cards = [...el.children] as HTMLElement[];
    const from = el.scrollLeft + cards[0].offsetLeft;
    const end = el.scrollWidth - el.clientWidth;
    let next = 0;
    if (end > 0 && el.scrollLeft >= end - 2) next = cards.length - 1;
    else
      for (let i = 1; i < cards.length; i++) {
        if (Math.abs(cards[i].offsetLeft - from) < Math.abs(cards[next].offsetLeft - from)) next = i;
      }
    if (next === current.current) return;
    current.current = next;
    setAt(next);
    haptic("nav");
  };

  const go = (i: number) => {
    const el = track.current;
    const card = el?.children[Math.max(0, Math.min(count - 1, i))] as HTMLElement | undefined;
    if (!el || !card) return;
    el.scrollTo({ left: card.offsetLeft - (el.children[0] as HTMLElement).offsetLeft, behavior: motionReduced() ? "auto" : "smooth" });
  };

  useEffect(() => {
    const removed = count < lastCount.current;
    lastCount.current = count;
    if (!removed) return;
    measure();
    if (document.activeElement === document.body) track.current?.focus({ preventScroll: true });
  }, [count]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    go(shown + (e.key === "ArrowRight" ? 1 : -1));
  };

  return (
    <div className="deck" role="group" aria-label={t(label)} data-no-swipe="">
      {count > 1 && (
        <div className="stack-bar">
          <span className="stack-label">
            {icon}
            {t(label)}
            <span className="stack-count" role="status">
              {t("{n} of {total}", { n: shown + 1, total: count })}
            </span>
          </span>
          <span className="deck-nav">
            <button type="button" className="deck-btn is-prev" onClick={() => go(shown - 1)} disabled={shown === 0} aria-label={t("Previous card")}>
              <I.chevR aria-hidden="true" />
            </button>
            <button type="button" className="deck-btn" onClick={() => go(shown + 1)} disabled={shown === count - 1} aria-label={t("Next card")}>
              <I.chevR aria-hidden="true" />
            </button>
          </span>
        </div>
      )}
      <ul
        ref={track}
        className="deck-track"
        role="list"
        aria-label={t(label)}
        tabIndex={count > 1 ? 0 : -1}
        onKeyDown={onKeyDown}
        onScroll={() => {
          if (!frame.current) frame.current = requestAnimationFrame(measure);
        }}
      >
        {items.map((node, i) => (
          <li key={(node as { key?: string | null }).key ?? i} className="deck-item">
            {node}
          </li>
        ))}
      </ul>
      {count > 1 && (
        <div className="deck-dots" aria-hidden="true">
          {items.map((_, i) => (
            <i key={i} className={i === shown ? "on" : ""} />
          ))}
        </div>
      )}
    </div>
  );
}
