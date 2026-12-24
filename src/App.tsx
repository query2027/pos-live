import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type LazyExoticComponent,
  type ReactNode,
} from "react";
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate } from "react-router";
import { AuthProvider, useAuth, readPendingInvite } from "./lib/auth";
import { clearCache, prefetch, useApi } from "./lib/api";
import { tr, useT } from "./lib/i18n";
import { onOutboxSent, useOutbox } from "./lib/sync/outbox";
import { features } from "./lib/features";
import type { Dashboard } from "./lib/types";
import { RouteFallback, TabBar, ToastProvider, useToast, type Tab } from "./components/kit";
import { I } from "./components/icons";
import { QuickActions } from "./components/QuickActions";
import { QuickSearch } from "./components/QuickSearch";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { Tour } from "./components/Tour";
import { PasswordPrompt } from "./components/PasswordPrompt";
import { startLiveSync, stopLiveSync } from "./lib/sync/liveSync";
import { useChromeAutoHide } from "./lib/ui/chrome";
import { usePullToRefresh, useEdgeSwipeBack, useTabSwipe } from "./lib/ui/gestures";
import { takeUpdatedFlag } from "./lib/sync/appUpdate";
import { FreshNotice, OfflineAge, useOnline } from "./components/FreshNotice";
import { InfoCard, type CardArt } from "./components/InfoCard";
import { reportError } from "./lib/clientErrors";

type Loader<P = {}> = () => Promise<{ default: ComponentType<P> }>;
type Screen = LazyExoticComponent<ComponentType> & { preload: Loader };
const RELOAD_KEY = "pos.chunkReload";
const untilOnline = () => new Promise<void>((ok) => addEventListener("online", () => ok(), { once: true }));
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const session = {
  get(key: string): string | null {
    try {
      return sessionStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      sessionStorage.setItem(key, value);
    } catch {}
  },
  remove(key: string) {
    try {
      sessionStorage.removeItem(key);
    } catch {}
  },
};
function resilient<P>(f: Loader<P>): Loader<P> {
  return async () => {
    for (let attempt = 0; ; attempt++) {
      let mod: { default: ComponentType<P> };
      try {
        mod = await f();
      } catch (e) {
        if (!navigator.onLine) {
          await untilOnline();
          continue;
        }
        if (attempt < 2) {
          await pause(500 * (attempt + 1));
          continue;
        }
        const last = Number(session.get(RELOAD_KEY) ?? 0);
        if (Date.now() - last > 60_000) {
          session.set(RELOAD_KEY, String(Date.now()));
          if (session.get(RELOAD_KEY) !== null) {
            location.reload();
            return new Promise<never>(() => {});
          }
        }
        throw e;
      }
      session.remove(RELOAD_KEY);
      return mod;
    }
  };
}
const L = (f: Loader): Screen => {
  const load = resilient(f);
  return Object.assign(lazy(load), { preload: f });
};
const loadWelcome: Loader<{ unlinked?: boolean }> = () => import("./screens/auth/Welcome");
const Welcome = Object.assign(lazy(resilient(loadWelcome)), { preload: loadWelcome });
const Onboarding = L(() => import("./screens/auth/Onboarding"));
const Join = L(() => import("./screens/auth/Join"));
const ResetPassword = L(() => import("./screens/auth/ResetPassword"));

const OwnerHome = L(() => import("./screens/owner/Home"));
const Rent = L(() => import("./screens/owner/Rent"));
const RentCalendar = L(() => import("./screens/owner/RentCalendar"));
const Round = L(() => import("./screens/owner/Round"));
const Tenants = L(() => import("./screens/owner/Tenants"));
const TenantDetail = L(() => import("./screens/owner/TenantDetail"));
const More = L(() => import("./screens/owner/More"));
const Properties = L(() => import("./screens/owner/Properties"));
const Invites = L(() => import("./screens/owner/Invites"));

const Requests = L(() => import("./screens/shared/Requests"));
const RequestDetail = L(() => import("./screens/shared/RequestDetail"));
const Expenses = L(() => import("./screens/shared/Expenses"));
const Settings = L(() => import("./screens/shared/Settings"));
const DeleteAccount = L(() => import("./screens/shared/DeleteAccount"));
const DeletionRequests = L(() => import("./screens/owner/DeletionRequests"));

const TenantHome = L(() => import("./screens/tenant/Home"));
const History = L(() => import("./screens/tenant/History"));
const Profile = L(() => import("./screens/tenant/Profile"));

const Today = L(() => import("./screens/staff/Today"));

const Settlement = L(() => import("./screens/owner/Settlement"));
const TenantLease = L(() => import("./screens/tenant/Lease"));
const Recurring = L(() => import("./screens/owner/Recurring"));
const Backup = L(() => import("./screens/owner/Backup"));
const Notifications = L(() => import("./screens/shared/Notifications"));
const Outbox = L(() => import("./screens/shared/Outbox"));
const Statements = L(() => import("./screens/tools/Statements"));
const QrCodes = L(() => import("./screens/tools/QrCodes"));
const MatchStatement = L(() => import("./screens/owner/MatchStatement"));
const ScanUnit = L(() => import("./screens/shared/ScanUnit"));
const VerifyReceipt = L(() => import("./screens/public/VerifyReceipt"));
const PayLink = L(() => import("./screens/public/PayLink"));
const PayUnit = L(() => import("./screens/public/PayUnit"));
const Legal = lazy(resilient(() => import("./screens/public/Legal")));
const WhatsNew = L(() => import("./screens/public/WhatsNew"));
const Units = L(() => import("./screens/staff/Units"));
const ScanPayment = L(() => import("./screens/owner/ScanPayment"));

const Receipts = L(() =>
  features.receipts ? import("./screens/tools/Documents") : import("./screens/tools/Locked").then((m) => ({ default: m.LockedReceipts })),
);
const Meters = L(() =>
  features.meterReadings ? import("./screens/tools/Meters") : import("./screens/tools/Locked").then((m) => ({ default: m.LockedMeters })),
);
const Automations = L(() =>
  features.automations ? import("./screens/tools/Automations") : import("./screens/tools/Locked").then((m) => ({ default: m.LockedAutomations })),
);
const Reports = L(() => (features.reports ? import("./screens/tools/Reports") : import("./screens/tools/Locked").then((m) => ({ default: m.LockedReports }))));

function likelySignedOut() {
  try {
    return localStorage.getItem("pos.launch.me.v1") === null;
  } catch {
    return true;
  }
}

function Splash() {
  const [delay] = useState(() => `${Math.round(600 - performance.now())}ms`);
  return (
    <div className="splash" role="status" aria-busy="true" data-wide={likelySignedOut() || undefined}>
      <img src="/icons/icon.svg" alt="" className="app-icon" width={76} height={76} style={{ animationDelay: delay }} />
      <span className="vh">{tr("Loading pOS")}</span>
    </div>
  );
}

function OfflineBar() {
  const t = useT();
  const waiting = useOutbox().length;
  const online = useOnline();
  if (online) return null;
  return (
    <div className="offline" role="status">
      <I.wifiOff /> {t("You're offline")}
      <OfflineAge />
      {waiting > 0 && (
        <>
          {" · "}
          <Link to="/outbox">{t("{n} waiting to sync", { n: waiting })}</Link>
        </>
      )}
    </div>
  );
}

function RouteAnnouncer() {
  const { pathname } = useLocation();
  const [text, setText] = useState("");
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const timer = setTimeout(() => setText(document.title.replace(/ · pOS$/, "")), 400);
    return () => clearTimeout(timer);
  }, [pathname]);
  return (
    <div className="vh" role="status" aria-live="polite" aria-atomic="true">
      {text}
    </div>
  );
}

function SkipLink() {
  const t = useT();
  const { pathname } = useLocation();
  if (pathname.startsWith("/verify") || pathname.startsWith("/pay/") || pathname === "/privacy" || pathname === "/terms") return null;
  return (
    <a
      className="skip-link"
      href="#main-content"
      onClick={(e) => {
        const main = document.getElementById("main-content");
        if (!main) return;
        e.preventDefault();
        main.focus();
        main.scrollIntoView({ block: "start" });
      }}
    >
      {t("Skip to content")}
    </a>
  );
}

function UpdatedToast() {
  const toast = useToast();
  const nav = useNavigate();
  useEffect(() => {
    if (takeUpdatedFlag())
      toast(tr("pOS was updated to {v}", { v: `v${__APP_VERSION__}` }), "check", {
        label: tr("What's new"),
        run: () => nav("/whats-new"),
      });
  }, [toast, nav]);
  return null;
}

function OutboxSentToast() {
  const toast = useToast();
  useEffect(() => {
    const off = onOutboxSent((n) => toast(n === 1 ? tr("Your saved entry was sent") : tr("{n} saved entries were sent", { n }), "cloudUp"));
    return () => {
      off();
    };
  }, [toast]);
  return null;
}

function FullError({
  message,
  retry,
  title,
  showOfflineHint = true,
  art = "error",
}: {
  message: string;
  retry: () => unknown;
  title?: string;
  showOfflineHint?: boolean;
  art?: CardArt;
}) {
  const offline = useOnline() === false;
  const [busy, setBusy] = useState(false);
  return (
    <main className="full-error">
      <InfoCard
        art={offline ? "offline" : art}
        eyebrow={offline ? "Connection" : art === "security" ? "Security" : "Server"}
        title={offline ? "You're offline" : (title ?? "pOS couldn't start")}
        text={offline && showOfflineHint ? "Connect to the internet to see the latest rent, payments and requests." : message}
        primary={{
          label: "Try again",
          icon: "refresh",
          busy,
          run: () => {
            setBusy(true);
            void Promise.resolve(retry()).finally(() => setBusy(false));
          },
        }}
      />
    </main>
  );
}

class ErrorBoundary extends Component<{ children: ReactNode; resetKey: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(prev: { resetKey: string }) {
    if (this.state.failed && prev.resetKey !== this.props.resetKey) this.setState({ failed: false });
  }
  componentDidCatch(error: unknown) {
    console.error(error);
    reportError("boundary", error);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <FullError
        title="Something went wrong"
        message="pOS hit an unexpected problem. Reloading usually fixes it."
        retry={async () => {
          clearCache();
          if ("serviceWorker" in navigator) {
            await navigator.serviceWorker
              .getRegistrations()
              .then((regs) => Promise.all(regs.map((r) => r.update().catch(() => undefined))))
              .catch(() => undefined);
          }
          window.location.reload();
        }}
        art="warning"
      />
    );
  }
}

function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <ErrorBoundary resetKey={pathname}>{children}</ErrorBoundary>;
}

function usePrefetchTabs(screens: Record<string, Screen>, data: Record<string, string[]> = {}) {
  useEffect(() => {
    const c = (
      navigator as Navigator & {
        connection?: { saveData?: boolean; effectiveType?: string };
      }
    ).connection;
    if (c?.saveData || /2g/.test(c?.effectiveType ?? "")) return;
    const idle = (cb: () => void) => ("requestIdleCallback" in window ? requestIdleCallback(cb, { timeout: 4000 }) : setTimeout(cb, 1200));
    const timer = setTimeout(
      () =>
        idle(() => {
          for (const s of Object.values(screens)) void s.preload().catch(() => undefined);
        }),
      2500,
    );
    return () => clearTimeout(timer);
  }, [screens]);
  return useCallback(
    (to: string) => {
      void screens[to]?.preload().catch(() => undefined);
      for (const key of data[to] ?? []) prefetch(key);
    },
    [screens, data],
  );
}
const OWNER_SCREENS: Record<string, Screen> = {
  "/": OwnerHome,
  "/rent": Rent,
  "/tenants": Tenants,
  "/requests": Requests,
  "/more": More,
};
const TENANT_SCREENS: Record<string, Screen> = {
  "/": TenantHome,
  "/history": History,
  "/requests": Requests,
  "/profile": Profile,
};
const OWNER_DATA: Record<string, string[]> = {
  "/": ["/api/dashboard"],
  "/rent": ["/api/ledger"],
  "/tenants": ["/api/tenants"],
  "/requests": ["/api/requests"],
  "/more": ["/api/workspace", "/api/backup/status"],
};
const TENANT_DATA: Record<string, string[]> = {
  "/": ["/api/tenant/home"],
  "/history": ["/api/tenant/home"],
  "/requests": ["/api/requests"],
  "/profile": ["/api/tenant/home"],
};
const STAFF_DATA: Record<string, string[]> = {
  "/": ["/api/requests"],
  "/requests": ["/api/requests"],
  "/units": ["/api/workspace"],
  "/meters": ["/api/meters"],
  "/expenses": ["/api/expenses"],
};
const STAFF_SCREENS: Record<string, Screen> = {
  "/": Today,
  "/requests": Requests,
  "/units": Units,
  ...(features.meterReadings ? { "/meters": Meters } : {}),
  "/expenses": Expenses,
};

function ownerTabs(d?: Dashboard): Tab[] {
  return [
    { to: "/", label: "Home", icon: "home", end: true },
    { to: "/rent", label: "Rent", icon: "rupee", badge: d?.awaiting?.length },
    { to: "/tenants", label: "Tenants", icon: "people" },
    {
      to: "/requests",
      label: "Requests",
      icon: "wrench",
      badge: d?.openRequestCount,
    },
    { to: "/more", label: "More", icon: "more" },
  ];
}
const TENANT_TABS: Tab[] = [
  { to: "/", label: "Home", icon: "home", end: true },
  { to: "/history", label: "History", icon: "clock" },
  { to: "/requests", label: "Requests", icon: "wrench" },
  { to: "/profile", label: "Profile", icon: "person" },
];
const STAFF_TABS: Tab[] = [
  { to: "/", label: "Today", icon: "home", end: true },
  { to: "/requests", label: "Requests", icon: "wrench" },
  { to: "/units", label: "Units", icon: "building" },
  ...(features.meterReadings ? [{ to: "/meters", label: "Meters", icon: "gauge" } as Tab] : []),
  { to: "/expenses", label: "Expenses", icon: "wallet" },
];

const RAIL_QUERY = "(min-width: 768px) and (min-height: 500px)";
function subscribeRail(cb: () => void) {
  const mq = window.matchMedia(RAIL_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
function useRail() {
  return useSyncExternalStore(
    subscribeRail,
    () => window.matchMedia(RAIL_QUERY).matches,
    () => false,
  );
}

const TOOL_SCREENS = /^\/more\/(match|receipts|automations|reports|meters)(\/|$)/;

function useShowTabs() {
  const { pathname } = useLocation();
  return (
    !/^\/(requests|tenants)\/\d+/.test(pathname) &&
    !/^\/(join|settings|notifications|outbox|u|verify|pay|lease|statements|scan|collect)(\/|$)/.test(pathname) &&
    !/^\/more\/(recurring|backup|statements|qr)/.test(pathname) &&
    !TOOL_SCREENS.test(pathname)
  );
}

function useSignedInShell() {
  useEffect(() => {
    startLiveSync();
    return stopLiveSync;
  }, []);
  useChromeAutoHide();
  const show = useShowTabs();
  const { pathname } = useLocation();
  usePullToRefresh(show || TOOL_SCREENS.test(pathname));
  useEdgeSwipeBack();
  return show;
}

function useTabGestures(show: boolean, tabs: Tab[]) {
  const { pathname } = useLocation();
  const nav = useNavigate();
  const paths = tabs.map((t) => t.to);
  const go = useCallback((to: string) => nav(to), [nav]);
  useTabSwipe(show, paths, paths.indexOf(pathname), go);
}

function OwnerApp() {
  const { data } = useApi<Dashboard>("/api/dashboard");
  const show = useSignedInShell();
  const rail = useRail();
  const intent = usePrefetchTabs(OWNER_SCREENS, OWNER_DATA);
  const tabs = ownerTabs(data);
  useTabGestures(show, tabs);
  return (
    <>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<OwnerHome />} />
          <Route path="/rent" element={<Rent />} />
          <Route path="/rent/calendar" element={<RentCalendar />} />
          <Route path="/scan" element={<ScanPayment />} />
          <Route path="/collect" element={<Round />} />
          <Route path="/tenants" element={<Tenants />} />
          <Route path="/tenants/:id" element={<TenantDetail />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/requests/:id" element={<RequestDetail />} />
          <Route path="/more" element={<More />} />
          <Route path="/more/properties" element={<Properties />} />
          <Route path="/more/expenses" element={<Expenses />} />
          <Route path="/more/invites" element={<Invites />} />
          <Route path="/more/receipts" element={<Receipts />} />
          <Route path="/more/meters" element={<Meters />} />
          <Route path="/more/automations" element={<Automations />} />
          <Route path="/more/reports" element={<Reports />} />
          <Route path="/tenants/:id/settlement" element={<Settlement />} />
          <Route path="/more/recurring" element={<Recurring />} />
          <Route path="/more/backup" element={<Backup />} />
          <Route path="/more/statements" element={<Statements />} />
          <Route path="/more/qr" element={<QrCodes />} />
          <Route path="/more/match" element={<MatchStatement />} />
          <Route path="/more/deletion-requests" element={<DeletionRequests />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/outbox" element={<Outbox />} />
          <Route path="/u/:code" element={<ScanUnit />} />
          <Route path="/verify" element={<VerifyReceipt />} />
          <Route path="/verify/:code" element={<VerifyReceipt />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/delete-account" element={<DeleteAccount />} />
          <Route path="/join/:token" element={<Join />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      {(show || rail) && <TabBar tabs={tabs} onIntent={intent} />}
      <QuickSearch />
      <QuickActions role="owner" />
      <ShortcutHelp tabs={tabs} />
      <Tour role="owner" />
    </>
  );
}

function TenantApp() {
  const show = useSignedInShell();
  const rail = useRail();
  const intent = usePrefetchTabs(TENANT_SCREENS, TENANT_DATA);
  useTabGestures(show, TENANT_TABS);
  return (
    <>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<TenantHome />} />
          <Route path="/scan" element={<ScanPayment />} />
          <Route path="/history" element={<History />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/requests/:id" element={<RequestDetail />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/lease" element={<TenantLease />} />
          <Route path="/statements" element={<Statements />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/outbox" element={<Outbox />} />
          <Route path="/u/:code" element={<ScanUnit />} />
          <Route path="/verify" element={<VerifyReceipt />} />
          <Route path="/verify/:code" element={<VerifyReceipt />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/delete-account" element={<DeleteAccount />} />
          <Route path="/join/:token" element={<Join />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      {(show || rail) && <TabBar tabs={TENANT_TABS} onIntent={intent} />}
      <QuickSearch />
      <QuickActions role="tenant" />
      <ShortcutHelp tabs={TENANT_TABS} />
      <Tour role="tenant" />
    </>
  );
}

function StaffApp() {
  const show = useSignedInShell();
  const rail = useRail();
  const intent = usePrefetchTabs(STAFF_SCREENS, STAFF_DATA);
  useTabGestures(show, STAFF_TABS);
  return (
    <>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="/requests" element={<Requests />} />
          <Route path="/requests/:id" element={<RequestDetail />} />
          <Route path="/units" element={<Units />} />
          <Route path="/tenants/:id" element={<TenantDetail />} />
          {features.meterReadings && <Route path="/meters" element={<Meters />} />}
          <Route path="/expenses" element={<Expenses />} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/outbox" element={<Outbox />} />
          <Route path="/u/:code" element={<ScanUnit />} />
          <Route path="/verify" element={<VerifyReceipt />} />
          <Route path="/verify/:code" element={<VerifyReceipt />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/settings/delete-account" element={<DeleteAccount />} />
          <Route path="/join/:token" element={<Join />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      {(show || rail) && <TabBar tabs={STAFF_TABS} onIntent={intent} />}
      <QuickSearch />
      <QuickActions role="staff" />
      <ShortcutHelp tabs={STAFF_TABS} shareQr={false} />
      <Tour role="staff" />
    </>
  );
}

function sessionFree(pathname: string) {
  return pathname === "/privacy" || pathname === "/terms" || pathname === "/whats-new" || pathname.startsWith("/pay/");
}

function AppFrame({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const { pathname } = useLocation();
  const booting = status === "loading" && !sessionFree(pathname);
  return (
    <div className="app" key={booting ? "boot" : "app"}>
      {children}
    </div>
  );
}

function Gate() {
  const { status, me, error, errorCode, recovery, refresh } = useAuth();
  const { pathname } = useLocation();
  const legal = pathname === "/privacy" || pathname === "/terms";
  if (legal)
    return (
      <Suspense fallback={<Splash />}>
        <Legal kind={pathname === "/privacy" ? "privacy" : "terms"} />
      </Suspense>
    );
  if (pathname === "/whats-new")
    return (
      <Suspense fallback={<Splash />}>
        <WhatsNew />
      </Suspense>
    );
  if (pathname.startsWith("/pay/"))
    return (
      <Suspense fallback={<Splash />}>
        <Routes>
          <Route path="/pay/u/:code" element={<PayUnit />} />
          <Route path="/pay/:code" element={<PayLink />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    );
  if (status === "loading") return <Splash />;
  if (status === "signOutPending")
    return (
      <FullError
        art="security"
        title="Finishing sign-out"
        message="Sign-out is pending. Connect and try again to finish signing out."
        retry={refresh}
        showOfflineHint={false}
      />
    );
  if (status === "error" && errorCode === "backend_unavailable")
    return (
      <Suspense fallback={<Splash />}>
        <Welcome unlinked />
      </Suspense>
    );
  if (status === "error") return <FullError message={error} retry={refresh} />;
  if (recovery)
    return (
      <Suspense fallback={<Splash />}>
        <ResetPassword />
      </Suspense>
    );

  const pending = readPendingInvite();
  if (status !== "ready" && pending && !pathname.startsWith("/join/")) return <Navigate to={`/join/${pending.token}`} replace />;

  if (status === "signedOut" || status === "setup") {
    return (
      <Suspense fallback={<Splash />}>
        <Routes>
          <Route path="/join/:token" element={<Join />} />
          <Route path="/verify" element={<VerifyReceipt />} />
          <Route path="/verify/:code" element={<VerifyReceipt />} />
          <Route path="/u/:code" element={<ScanUnit />} />
          <Route path="*" element={status === "signedOut" ? <Welcome /> : <Onboarding />} />
        </Routes>
      </Suspense>
    );
  }
  const role = me?.profile?.role;
  if (role === "tenant") return <TenantApp />;
  if (role === "staff") return <StaffApp />;
  return <OwnerApp />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <AppFrame>
            <SkipLink />
            <RouteAnnouncer />
            <OfflineBar />
            <FreshNotice />
            <OutboxSentToast />
            <UpdatedToast />
            <RouteErrorBoundary>
              <Gate />
            </RouteErrorBoundary>
          </AppFrame>
          <PasswordPrompt />
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
