import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { eq } from "drizzle-orm";
import api from "../../server/api.ts";
import { signedCode } from "../../server/core/http.ts";
import { setAuthUserDeleter, setSupabaseUserLookup } from "../../server/core/supabase.ts";
import { setBindings } from "../../server/core/util.ts";
import {
  charges,
  closeDb,
  db,
  documents,
  maintenanceRequests,
  notifications,
  payments,
  photoData,
  photoUploads,
  profiles,
  properties,
  tenancies,
  tenants,
  units,
} from "../../server/db/index.ts";

const PORT = 54329;
const MIGRATIONS = new URL("../../drizzle/", import.meta.url);

let pg: PGlite;
let server: PGLiteSocketServer;
const removedLogins: string[] = [];

const tokenFor = (who: string, typedSecondsAgo = 0) =>
  `h.${btoa(JSON.stringify({ sub: who, amr: [{ method: "password", timestamp: Math.floor(Date.now() / 1000) - typedSecondsAgo }] }))}.s`;

interface Reply {
  status: number;
  data: any;
}

class Browser {
  private cookies = new Map<string, string>();

  async send(method: string, path: string, body?: unknown): Promise<Reply> {
    const headers: Record<string, string> = { "x-pos-client": "1" };
    if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const form = body instanceof FormData;
    if (body !== undefined && !form) headers["content-type"] = "application/json";
    const res = await api.request(`https://pos.test/api${path}`, {
      method,
      headers,
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair, ...attributes] = line.split("; ");
      const at = pair.indexOf("=");
      if (attributes.includes("Max-Age=0")) this.cookies.delete(pair.slice(0, at));
      else this.cookies.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return { status: res.status, data: await res.json() };
  }

  async signIn(who: string) {
    const r = await this.send("POST", "/auth/session", { accessToken: tokenFor(who) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
}

const owner = new Browser();
const ownerElsewhere = new Browser();
const tenant = new Browser();
let ownerId = "";
let tenantUserId = "";
let tenantId = 0;
let unitId = 0;

before(async () => {
  pg = await PGlite.create();
  for (const folder of readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((f) => f.isDirectory())
    .map((f) => f.name)
    .sort())
    await pg.exec(readFileSync(new URL(`${folder}/migration.sql`, MIGRATIONS), "utf8"));
  server = new PGLiteSocketServer({ db: pg, port: PORT, host: "127.0.0.1" });
  await server.start();
  setBindings({
    DATABASE_URL: `postgres://postgres@127.0.0.1:${PORT}/postgres`,
    DATABASE_POOL_MAX: "1",
    SIGNING_SECRET: "s".repeat(40),
    SUPABASE_URL: "https://supabase.invalid",
    SUPABASE_ANON_KEY: "anon",
    SUPABASE_SERVICE_ROLE_KEY: "",
    SUPABASE_SECRET_KEY: "",
  });
  setSupabaseUserLookup(async (token) => {
    const { sub } = JSON.parse(atob(token.split(".")[1])) as { sub: string };
    return { id: sub, email: `${sub}@example.com`, emailConfirmed: sub !== "unconfirmed", name: sub };
  });
  setAuthUserDeleter(async (id) => void removedLogins.push(id));
});

after(async () => {
  await closeDb();
  await server.stop();
  await pg.close();
});

test("an unconfirmed email can't sign in", async () => {
  const r = await new Browser().send("POST", "/auth/session", { accessToken: tokenFor("unconfirmed") });
  assert.equal(r.status, 403);
  assert.equal(r.data.code, "email_not_confirmed");
});

test("an owner signs up and a tenant joins with an invite", async () => {
  await owner.signIn("asha");
  await ownerElsewhere.signIn("asha");
  assert.equal((await owner.send("POST", "/onboard", { fullName: "Asha Verma", upiId: "asha@okhdfcbank" })).status, 200);
  ownerId = (await owner.send("GET", "/me")).data.user.id;

  const [property] = await db.insert(properties).values({ ownerId, name: "Lake View", address: "12 Lake Road" }).returning();
  const [unit] = await db.insert(units).values({ propertyId: property.id, label: "A-101" }).returning();
  const [person] = await db.insert(tenants).values({ ownerId, fullName: "Ravi Kumar" }).returning();
  unitId = unit.id;
  tenantId = person.id;
  await db.insert(tenancies).values({ unitId, tenantId, rent: 15000, startDate: "2026-01-01" });
  await db.insert(maintenanceRequests).values({ unitId, title: "Old leak", raisedByName: "Ravi Kumar", createdAt: new Date("2025-06-01T00:00:00Z") });
  await db.insert(maintenanceRequests).values({ unitId, title: "Lift service", raisedBy: ownerId, raisedByName: "Asha Verma" });

  const invite = await owner.send("POST", "/invites", { role: "tenant", tenantId });
  assert.equal(invite.status, 200, JSON.stringify(invite.data));
  await tenant.signIn("ravi");
  const joined = await tenant.send("POST", `/invites/${invite.data.token}/claim`, { pin: invite.data.pin });
  assert.equal(joined.status, 200, JSON.stringify(joined.data));
  tenantUserId = (await tenant.send("GET", "/me")).data.user.id;
});

test("a tenant can't read requests from before their tenancy", async () => {
  assert.equal((await tenant.send("POST", "/requests", { title: "Tap drips" })).status, 200);
  const list = await tenant.send("GET", "/requests");
  assert.deepEqual(list.data.map((r: { title: string }) => r.title).sort(), ["Lift service", "Tap drips"]);
  const [old] = await db.select().from(maintenanceRequests).where(eq(maintenanceRequests.title, "Old leak"));
  assert.equal(old.raisedBy, null);
  assert.equal((await tenant.send("GET", `/requests/${old.id}`)).status, 404);
  assert.equal((await owner.send("GET", `/requests/${old.id}`)).status, 200);
});

const NEW_UPI = { upiId: "asha.new@okaxis" };

test("every sensitive action asks for the password first", async () => {
  const actions: [string, string, unknown?][] = [
    ["GET", "/backup.json"],
    ["GET", "/export/photos"],
    ["GET", "/account/data.json"],
    ["PATCH", "/profile", NEW_UPI],
    ["POST", "/account/deletion", { confirm: "DELETE" }],
    ["POST", `/members/${tenantUserId}/reset-link`],
    ["DELETE", `/members/${tenantUserId}`],
  ];
  for (const [method, path, body] of actions) {
    const r = await owner.send(method, path, body);
    assert.equal(r.status, 403, path);
    assert.equal(r.data.code, "password_needed", path);
  }
  const [me] = await db.select().from(profiles).where(eq(profiles.id, ownerId));
  assert.equal(me.upiId, "asha@okhdfcbank");
  assert.equal((await tenant.send("GET", "/me")).status, 200);
});

test("an old sign-in or another person's password isn't accepted", async () => {
  for (const accessToken of [tokenFor("asha", 600), tokenFor("ravi")]) {
    const r = await owner.send("POST", "/account/confirm", { accessToken });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, "invalid_credentials");
  }
  assert.equal((await owner.send("GET", "/backup.json")).status, 403);
});

test("the right password lets the action through, on that device only", async () => {
  assert.equal((await owner.send("POST", "/account/confirm", { accessToken: tokenFor("asha") })).status, 200);
  assert.equal((await owner.send("GET", "/backup.json")).status, 200);
  assert.equal((await owner.send("GET", "/export/photos")).status, 200);
  assert.equal((await owner.send("PATCH", "/profile", NEW_UPI)).status, 200);
  const [me] = await db.select().from(profiles).where(eq(profiles.id, ownerId));
  assert.equal(me.upiId, NEW_UPI.upiId);
  const told = await db.select().from(notifications).where(eq(notifications.kind, "upi_changed"));
  assert.equal(told.length, 1);
  assert.equal((await ownerElsewhere.send("GET", "/backup.json")).status, 403);
});

test("a public receipt check gives away no full name, unit or address", async () => {
  const [tenancy] = await db.select().from(tenancies).where(eq(tenancies.unitId, unitId));
  const [charge] = await db
    .insert(charges)
    .values({ tenancyId: tenancy.id, month: "2026-01", amount: 15000, dueDate: "2026-01-05" })
    .onConflictDoUpdate({ target: [charges.tenancyId, charges.month], set: { amount: 15000 } })
    .returning();
  const [payment] = await db.insert(payments).values({ chargeId: charge.id, amount: 15000, method: "upi", paidOn: "2026-01-04" }).returning();
  const [receipt] = await db.insert(documents).values({ ownerId, tenancyId: tenancy.id, paymentId: payment.id, kind: "receipt", number: "R-1" }).returning();
  const r = await new Browser().send("GET", `/verify/${await signedCode("receipt", receipt.id)}`);
  assert.equal(r.status, 200);
  assert.equal(r.data.tenant, "R••• K•••");
  assert.equal(r.data.landlord, "A••• V•••");
  assert.doesNotMatch(JSON.stringify(r.data), /Ravi|Kumar|Asha|Verma|A-101|Lake/);
});

const facePhoto = (shade: number) => {
  const form = new FormData();
  form.append("file", new File([Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 3, 9, shade, 0xff, 0xd9])], "profile.jpg", { type: "image/jpeg" }));
  return form;
};
const fileOf = (url: string | null) => url?.split("?")[0] ?? null;
const setFace = async (who: Browser, path: string, shade: number) => {
  const r = await who.send("POST", path, facePhoto(shade));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return fileOf(r.data.url);
};
const faces = async (who: Browser) => (await who.send("GET", "/people/photos")).data;

test("a tenant sees the photo their owner set until they add their own", async () => {
  const byOwner = await setFace(owner, `/people/photo?tenant=${tenantId}`, 1);
  let mine = await faces(tenant);
  assert.equal(fileOf(mine.me), byOwner);
  assert.equal(mine.meOwn, false);

  const byTenant = await setFace(tenant, "/people/photo", 2);
  mine = await faces(tenant);
  assert.equal(fileOf(mine.me), byTenant);
  assert.equal(mine.meOwn, true);
  const seen = (await faces(owner)).people.find((p: { tenantId: number }) => p.tenantId === tenantId);
  assert.equal(fileOf(seen.url), byTenant);
  assert.equal(seen.own, true);

  assert.equal((await tenant.send("DELETE", "/people/photo")).status, 200);
  assert.equal(fileOf((await faces(tenant)).me), byOwner);
  assert.equal((await tenant.send("POST", `/people/photo?tenant=${tenantId}`, facePhoto(3))).status, 404);
});

test("replacing a profile photo deletes the old file", async () => {
  await setFace(owner, "/people/photo", 4);
  const before = [(await db.select().from(photoData)).length, (await db.select().from(photoUploads)).length];
  await setFace(owner, "/people/photo", 5);
  assert.deepEqual([(await db.select().from(photoData)).length, (await db.select().from(photoUploads)).length], before);
});

test("two people with the same name never get each other's photo", async () => {
  const [other] = await db.insert(tenants).values({ ownerId, fullName: "ravi  kumar" }).returning();
  const photo = await setFace(owner, `/people/photo?tenant=${other.id}`, 6);
  const people: { tenantId: number | null; names: string[]; url: string }[] = (await faces(owner)).people;
  assert.equal(fileOf(people.find((p) => p.tenantId === other.id)?.url ?? null), photo);
  assert.ok(people.filter((p) => p.tenantId !== null).every((p) => !p.names.includes("ravi kumar")));

  const forTenant: { tenantId: number | null; names: string[] }[] = (await faces(tenant)).people;
  assert.ok(forTenant.every((p) => p.tenantId !== other.id && !p.names.includes("ravi kumar")));
});

test("removing a tenant ends their login, keeps the records and allows a new invite", async () => {
  const gone = await owner.send("DELETE", `/members/${tenantUserId}`);
  assert.equal(gone.status, 200, JSON.stringify(gone.data));
  assert.equal((await tenant.send("GET", "/me")).status, 401);
  assert.deepEqual(removedLogins, ["ravi"]);

  const [person] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  assert.equal(person.fullName, "Ravi Kumar");
  assert.equal(person.userId, null);
  const kept = await db.select().from(maintenanceRequests).where(eq(maintenanceRequests.title, "Tap drips"));
  assert.equal(kept.length, 1);
  assert.equal((await db.select().from(payments)).length, 1);

  assert.equal((await owner.send("DELETE", `/members/${tenantUserId}`)).status, 404);
  assert.equal((await owner.send("POST", "/invites", { role: "tenant", tenantId })).status, 200);
});
