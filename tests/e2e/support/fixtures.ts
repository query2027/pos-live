import { test as base, expect, type Page } from "@playwright/test";
import { startBackend, type Backend, type Person } from "./backend.ts";
import { AuthDouble } from "./auth.ts";
import { FIXED_TIME, shiftNodeClock } from "./clock.ts";

export { expect };

export interface Pos {
  backend: Backend;
  auth: AuthDouble;
  asOwner: () => Promise<Person>;
  asTenant: () => Promise<Person & { tenantName: string }>;
  asNewUser: () => Promise<Person>;
}

async function signInPage(page: Page, who: Person) {
  await page.context().addCookies([{ name: "pos_session", value: who.token, domain: "localhost", path: "/" }]);
  await page.addInitScript((id) => {
    try {
      localStorage.setItem("pos.tour.v1", JSON.stringify([id]));
    } catch {}
  }, who.id);
}

export const test = base.extend<{ pos: Pos }, { backend: Backend }>({
  backend: [
    async ({}, use) => {
      const backend = await startBackend();
      await use(backend);
      await backend.stop();
    },
    { scope: "worker" },
  ],
  pos: async ({ page, backend }, use) => {
    shiftNodeClock(FIXED_TIME);
    await backend.reset();
    const auth = new AuthDouble();
    await page.clock.install({ time: new Date(FIXED_TIME) });
    await page.addInitScript(() => {
      try {
        localStorage.setItem("pos.installPrompt", "9999999999999");
      } catch {}
    });
    await backend.routeApi(page);
    await auth.install(page);
    await use({
      backend,
      auth,
      asOwner: async () => {
        const owner = await backend.owner();
        await signInPage(page, owner);
        return owner;
      },
      asTenant: async () => {
        const owner = await backend.owner();
        const tenant = await backend.tenant(owner.token);
        await signInPage(page, tenant);
        return tenant;
      },
      asNewUser: async () => {
        const who = await backend.person("u_e2e_new", "priya@example.in", "Priya Nair");
        await signInPage(page, who);
        return who;
      },
    });
  },
});
