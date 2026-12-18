import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { warmApi } from "./lib/api";
import { applyPerf } from "./lib/ui/perf";
import { applyDisplay, initKeyboard, initChrome } from "./lib/ui/chrome";
import { loadDictionary, setDictionaryLoader } from "./lib/i18n";
import { initSounds } from "./lib/ui/sound";
import { initShortcuts } from "./lib/ui/shortcuts";
import { initPointerGlow, initTouchPress, initPressPhysics } from "./lib/ui/motion";
import { startAppUpdates } from "./lib/sync/appUpdate";
import "./styles/global.css";
import "./styles/system/tokens.css";
import "./styles/system/components.css";
import "./styles/system/motion.css";
import "./styles/system/settings.css";

// Screens restore their own scroll position (see Page in components/kit.tsx).
if ("scrollRestoration" in history) history.scrollRestoration = "manual";

applyPerf();
applyDisplay();
initKeyboard();
initSounds();
initShortcuts();
initPointerGlow();
initChrome();
initTouchPress();
initPressPhysics();
warmApi();

setDictionaryLoader(() => import("./i18n/hi.json").then((m) => m.default as Record<string, string>));

function render() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
void loadDictionary().then(render, render);

startAppUpdates();
