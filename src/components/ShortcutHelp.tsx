import { useEffect, useState } from "react";
import { useT } from "../lib/i18n";
import { SHORTCUT_EVENT } from "../lib/ui/shortcuts";
import { Row, Section, Sheet } from "./kit";

const SEARCH = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘ K" : "Ctrl K";

export function ShortcutHelp({ tabs, shareQr = true }: { tabs: { label: string }[]; shareQr?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener(SHORTCUT_EVENT, on);
    return () => window.removeEventListener(SHORTCUT_EVENT, on);
  }, []);
  const keys = (k: string[]) => (
    <span className="sc-keys">
      {k.map((x) => (
        <kbd key={x}>{x}</kbd>
      ))}
    </span>
  );
  return (
    <Sheet open={open} onClose={() => setOpen(false)} title={t("Keyboard shortcuts")}>
      <Section title="Go to">
        <div className="list">
          {tabs.slice(0, 9).map((tab, i) => (
            <Row key={tab.label} title={tab.label} end={keys([String(i + 1)])} />
          ))}
        </div>
      </Section>
      <Section title="Actions" footer="Shortcuts work when you're not typing in a field.">
        <div className="list">
          <Row title="Search everything" end={keys([SEARCH, "/"])} />
          <Row title="Scan with AI" end={keys(["S"])} />
          {shareQr && <Row title="Share payment QR" end={keys(["Q"])} />}
          <Row title="Add on this screen" sub="New tenant, request or expense" end={keys(["N"])} />
          <Row title="Collect rent" end={keys(["C"])} />
          <Row title="Close a sheet or go back" end={keys(["Esc"])} />
          <Row title="Show these shortcuts" end={keys(["?"])} />
        </div>
      </Section>
    </Sheet>
  );
}
