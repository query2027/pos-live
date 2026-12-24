const TYPING = /^(INPUT|TEXTAREA|SELECT)$/;

function blocked(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return true;
  const el = e.target as HTMLElement | null;
  if (el && (el.isContentEditable || TYPING.test(el.tagName))) return true;
  return !!document.querySelector(".sheet-root:not(.docked), [aria-modal='true'], [role='alertdialog'], .qs-root");
}

function press(selector: string): boolean {
  const el = [...document.querySelectorAll<HTMLElement>(selector)].find((n) => n.getClientRects().length > 0 && !(n as HTMLButtonElement).disabled);
  if (!el) return false;
  el.click();
  return true;
}

export const SHORTCUT_EVENT = "pos:shortcuts";
export const QUICK_EVENT = "pos:quick";
export type QuickKey = "scan" | "qr";
const QUICK_KEYS: Record<string, QuickKey> = { s: "scan", S: "scan", q: "qr", Q: "qr" };

export function initShortcuts() {
  if (typeof document === "undefined") return;
  document.addEventListener("keydown", (e) => {
    if (blocked(e)) return;
    const k = e.key;
    let done = false;
    if (/^[1-9]$/.test(k)) done = press(`.tabbar .tab-list .tab:nth-of-type(${k})`);
    else if (k === "n" || k === "N") done = press(".page .navbar .nav-right .circle-btn.accent");
    else if (k === "c" || k === "C") done = press(".page .navbar .nav-collect") || press(".fab.shown");
    else if (QUICK_KEYS[k]) {
      window.dispatchEvent(new CustomEvent<QuickKey>(QUICK_EVENT, { detail: QUICK_KEYS[k] }));
      done = true;
    } else if (k === "?") {
      window.dispatchEvent(new Event(SHORTCUT_EVENT));
      done = true;
    }
    if (done) e.preventDefault();
  });
  initHoverTips();
}

function initHoverTips() {
  const fine = matchMedia("(hover: hover) and (pointer: fine)");
  let tip: HTMLDivElement | null = null;
  let timer = 0;
  let target: HTMLElement | null = null;

  const hide = () => {
    window.clearTimeout(timer);
    if (target?.dataset.tipTitle !== undefined) {
      target.setAttribute("title", target.dataset.tipTitle);
      delete target.dataset.tipTitle;
    }
    target = null;
    if (tip) tip.dataset.on = "";
  };

  const show = (el: HTMLElement) => {
    const label = el.getAttribute("aria-label");
    if (!label || !el.isConnected) return;
    tip ??= Object.assign(document.createElement("div"), { className: "hover-tip", role: "presentation" });
    if (!tip.isConnected) document.body.appendChild(tip);
    tip.replaceChildren(document.createTextNode(label));
    const keys = el.getAttribute("aria-keyshortcuts");
    if (keys) {
      const kbd = document.createElement("kbd");
      kbd.textContent = keys.replace("Control+", "Ctrl ").replace("Meta+", "⌘").replace("Shift+?", "?");
      tip.appendChild(kbd);
    }
    const r = el.getBoundingClientRect();
    const w = tip.offsetWidth || 120;
    const below = r.bottom + 44 < window.innerHeight;
    tip.style.left = `${Math.round(Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2)))}px`;
    tip.style.top = `${Math.round(below ? r.bottom + 8 : r.top - 8 - tip.offsetHeight)}px`;
    tip.dataset.side = below ? "below" : "above";
    tip.dataset.on = "1";
  };

  document.addEventListener(
    "pointerover",
    (e) => {
      if (!fine.matches || e.pointerType !== "mouse") return;
      const el = (e.target as Element | null)?.closest?.<HTMLElement>("button[aria-label], a[aria-label]");
      if (el === target) return;
      hide();
      if (!el || el.textContent?.trim() || el.closest(".hover-tip, .tabbar .tab-list")) return;
      target = el;
      const title = el.getAttribute("title");
      if (title !== null) {
        el.dataset.tipTitle = title;
        el.removeAttribute("title");
      }
      timer = window.setTimeout(() => show(el), 420);
    },
    { passive: true },
  );
  document.addEventListener("pointerdown", hide, { capture: true, passive: true });
  document.addEventListener("keydown", hide, { capture: true, passive: true });
  window.addEventListener("scroll", hide, { capture: true, passive: true });
  window.addEventListener("blur", hide);
}
