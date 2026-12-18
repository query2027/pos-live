import { after, before, test, describe } from "node:test";
import assert from "node:assert/strict";
import { startApp, type Client, type TestApp, chargeFor, setupWorkspace, type Res } from "../helpers.ts";
import { addDays, addMonths, todayIST, monthOf } from "../../server/core/util.ts";
import { EMAIL_INVALID_OPTIONAL, END_TOO_LATE, PHONE_INVALID, PHONE_ONE, plusYears } from "../../shared/validate.ts";
import { proofWarnings } from "../../server/domain/proofs.ts";

describe("validation-dates", () => {
  let app: TestApp;
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let owner: Client;
  const today = todayIST();
  const tomorrow = addDays(today, 1);

  before(async () => {
    app = await startApp();
    ws = await setupWorkspace(app);
    owner = ws.owner;
  });
  after(async () => {
    await app?.close();
  });

  const start = () => `${addMonths(ws.cur, -2)}-01`;

  test("a payment can't be dated in 1900 or long before the tenancy started", async () => {
    const c = await chargeFor(owner, ws.tenancyId, addMonths(ws.cur, -2));
    const pay = (paidOn: string) =>
      owner.post(`/api/charges/${c.id}/payments`, {
        amount: 100,
        method: "cash",
        paidOn,
      });
    assert.equal((await pay("1900-01-01")).status, 400);
    const early = await pay(addDays(start(), -32));
    assert.equal(early.status, 400);
    assert.match(early.body.error, /tenancy started/);
    assert.equal((await pay("not a date")).status, 400);
    assert.equal((await pay(tomorrow)).status, 400);
    assert.equal((await pay(addDays(start(), -31))).status, 200);
  });

  test("multi-month and bulk payments use the same date bounds", async () => {
    const multi = await owner.post(`/api/tenancies/${ws.tenancyId}/payments`, {
      amount: 100,
      method: "cash",
      paidOn: "1900-01-01",
      clientKey: "date-multi-1",
    });
    assert.equal(multi.status, 400);
    const c = await chargeFor(owner, ws.tenancyId, addMonths(ws.cur, -1));
    const bulk = await owner.post("/api/charges/bulk/paid", {
      ids: [c.id],
      paidOn: "1900-01-01",
    });
    assert.equal(bulk.status, 400);
  });

  test("expense dates: not in the future, not older than 5 years, and never silently today", async () => {
    const add = (date: unknown) =>
      owner.post("/api/expenses", {
        propertyId: ws.propertyId,
        amount: 500,
        category: "Repairs",
        date,
      });
    for (const d of ["1900-01-01", "2099-01-01", tomorrow, "yesterday", "2026-02-30"]) assert.equal((await add(d)).status, 400, String(d));
    const old = `${Number(today.slice(0, 4)) - 5}${today.slice(4)}`;
    assert.equal((await add(addDays(old, -1))).status, 400);
    const ok = await add(addDays(today, -3));
    assert.equal(ok.status, 200);
    assert.equal(ok.body.date, addDays(today, -3));
    const none = await add(undefined);
    assert.equal(none.status, 200);
    assert.equal(none.body.date, today);
  });

  test("meter readings can't be dated in the future, and a bad date is a 400", async () => {
    const read = (readOn: string, reading: number) =>
      owner.post("/api/meters", {
        unitId: ws.unitIds[0],
        kind: "electricity",
        reading,
        readOn,
      });
    assert.equal((await read(tomorrow, 100)).status, 400);
    assert.equal((await read("soon", 100)).status, 400);
    assert.equal((await read(today, 100)).status, 200);
  });

  test("a recurring expense's next date is at most 2 years ahead", async () => {
    const add = (nextDate: string) =>
      owner.post("/api/recurring", {
        propertyId: ws.propertyId,
        category: "Internet",
        amount: 800,
        frequency: "monthly",
        nextDate,
      });
    assert.equal((await add("2205-01-01")).status, 400);
    const twoYears = `${Number(today.slice(0, 4)) + 2}${today.slice(4)}`;
    assert.equal((await add(addDays(twoYears, 1))).status, 400);
    assert.equal((await add(addDays(today, 10))).status, 200);
  });
});

describe("validation-duplicates", () => {
  let app: TestApp;
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let n = 0;

  before(async () => {
    app = await startApp();
    ws = await setupWorkspace(app);
  });
  after(async () => {
    await app?.close();
  });

  const count = async (query: string, ...params: unknown[]) => (await app.sql<{ n: number }>(query, ...params))[0].n;
  const unitsIn = (propertyId: number) => count("select count(*)::int as n from units where property_id = ?", propertyId);

  async function vacantUnit() {
    const u = await ws.owner.post("/api/units", {
      propertyId: ws.propertyId,
      label: `V-${++n}`,
      baseRent: 10000,
    });
    assert.equal(u.status, 200);
    return u.body.id as number;
  }
  const addTenant = async (extra: Record<string, unknown>) =>
    ws.owner.post("/api/tenants", {
      fullName: `Dup Tenant ${++n}`,
      unitId: await vacantUnit(),
      rent: 10000,
      dueDay: 5,
      startDate: todayIST(),
      ...extra,
    });

  test("a second property with the same name (any case, spacing or zero-width) is refused", async () => {
    const before = await count("select count(*)::int as n from properties where owner_id = 'owner-1'");
    for (const name of ["Lakshmi Nilaya", "lakshmi nilaya", "  LAKSHMI   NILAYA ", "Lakshmi Nil​aya"]) {
      const r = await ws.owner.post("/api/properties", { name });
      assert.equal(r.status, 409, JSON.stringify(name));
      assert.match(r.body.error, /already/i, JSON.stringify(name));
    }
    assert.equal(await count("select count(*)::int as n from properties where owner_id = 'owner-1'"), before);
    assert.equal((await ws.owner.post("/api/properties", { name: "Lakshmi Nilaya II" })).status, 200);
  });

  test("renaming a property to another property's name is refused; keeping its own name is fine", async () => {
    const p = await ws.owner.post("/api/properties", { name: "Ganga Residency" });
    assert.equal(p.status, 200);
    const clash = await ws.owner.patch(`/api/properties/${p.body.id}`, {
      name: "lakshmi  nilaya",
    });
    assert.equal(clash.status, 409);
    assert.match(clash.body.error, /already/i);
    const [row] = await app.sql<{ name: string }>("select name from properties where id = ?", p.body.id);
    assert.equal(row.name, "Ganga Residency");
    assert.equal(
      (
        await ws.owner.patch(`/api/properties/${p.body.id}`, {
          name: "Ganga Residency",
          address: "MG Road",
        })
      ).status,
      200,
    );
  });

  test("another owner can use the same property name", async () => {
    const other = app.signIn({ id: "owner-dup2", email: "dup2@example.in", name: "Uma" });
    assert.equal((await other.post("/api/onboard", { fullName: "Uma" })).status, 200);
    assert.equal((await other.post("/api/properties", { name: "Lakshmi Nilaya" })).status, 200);
  });

  test("two identical new properties at once: one is saved, the other is a 409 (not a 500)", async () => {
    const rs = await Promise.all([ws.owner.post("/api/properties", { name: "Twin Towers" }), ws.owner.post("/api/properties", { name: "twin towers" })]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await count("select count(*)::int as n from properties where owner_id = 'owner-1' and lower(name) = 'twin towers'"), 1);
  });

  test("a unit label already used in the property is refused, however it is typed", async () => {
    const before = await unitsIn(ws.propertyId);
    for (const label of ["G-1", " G-1 ", "g1", "g-1", "G 1", "G​-1", "G–1", "G_1"]) {
      const r = await ws.owner.post("/api/units", {
        propertyId: ws.propertyId,
        label,
        baseRent: 10000,
      });
      assert.equal(r.status, 409, JSON.stringify(label));
      assert.match(r.body.error, /already/i, JSON.stringify(label));
    }
    assert.equal(await unitsIn(ws.propertyId), before);
    assert.equal(
      (
        await ws.owner.post("/api/units", {
          propertyId: ws.propertyId,
          label: "G-10",
          baseRent: 10000,
        })
      ).status,
      200,
    );
  });

  test("the same unit label in a different property is fine", async () => {
    const p = await ws.owner.post("/api/properties", { name: "Dev Residency" });
    assert.equal(p.status, 200);
    const r = await ws.owner.post("/api/units", {
      propertyId: p.body.id,
      label: "G-1",
      baseRent: 9000,
    });
    assert.equal(r.status, 200);
  });

  test("renaming a unit to another unit's label is refused; restyling its own label is fine", async () => {
    const f1 = ws.unitIds[1];
    const clash = await ws.owner.patch(`/api/units/${f1}`, { label: "g1" });
    assert.equal(clash.status, 409);
    assert.match(clash.body.error, /already/i);
    const [row] = await app.sql<{ label: string }>("select label from units where id = ?", f1);
    assert.equal(row.label, "F-1");
    assert.equal((await ws.owner.patch(`/api/units/${f1}`, { label: "F 1" })).status, 200);
    assert.equal((await ws.owner.patch(`/api/units/${f1}`, { label: "F-1" })).status, 200);
  });

  test("two identical new units at once: one is saved, the other is a 409 (not a 500)", async () => {
    const add = (label: string) => ws.owner.post("/api/units", { propertyId: ws.propertyId, label, baseRent: 10000 });
    const rs = await Promise.all([add("R-1"), add("r1")]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await count("select count(*)::int as n from units where property_id = ? and lower(replace(label, '-', '')) = 'r1'", ws.propertyId), 1);
  });

  test("a new tenant with the phone of someone renting now needs confirming", async () => {
    const first = await addTenant({ phone: "98765 01234" });
    assert.equal(first.status, 200);
    const tenantsBefore = await count("select count(*)::int as n from tenants");
    const again = await addTenant({ fullName: "Someone Else", phone: "+91 98765-01234" });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "possible_duplicate");
    assert.equal(again.body.tenantId, first.body.id);
    assert.equal(typeof again.body.error, "string");
    assert.equal(await count("select count(*)::int as n from tenants"), tenantsBefore);
    const ok = await addTenant({
      fullName: "Someone Else",
      phone: "+91 98765-01234",
      confirmDuplicate: true,
    });
    assert.equal(ok.status, 200);
  });

  test("a new tenant with the email of someone renting now needs confirming", async () => {
    const first = await addTenant({ email: "Kavya.R@Example.in" });
    assert.equal(first.status, 200);
    const again = await addTenant({ email: " kavya.r@example.in " });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "possible_duplicate");
    assert.equal(again.body.tenantId, first.body.id);
  });

  test("the same name, or no phone and email at all, is not a duplicate", async () => {
    assert.equal((await addTenant({ fullName: "Ravi" })).status, 200);
    assert.equal((await addTenant({ fullName: "Ravi", phone: "" })).status, 200);
  });

  test("someone who has moved out can be added again without confirming", async () => {
    const first = await addTenant({ phone: "91234 56789" });
    assert.equal(first.status, 200);
    const detail = await ws.owner.get(`/api/tenants/${first.body.id}`);
    const tenancyId = detail.body.tenancies[0].id as number;
    assert.equal((await ws.owner.post(`/api/tenancies/${tenancyId}/end`, {})).status, 200);
    assert.equal((await addTenant({ phone: "9123456789" })).status, 200);
  });

  test("an outbox replay of a saved tenant returns it again, with no duplicate prompt", async () => {
    const unitId = await vacantUnit();
    const entry = {
      fullName: "Outbox Tenant",
      unitId,
      rent: 10000,
      startDate: todayIST(),
      phone: "99887 76655",
      clientKey: "dup-tenant-replay-1",
    };
    const first = await ws.owner.post("/api/tenants", entry);
    assert.equal(first.status, 200);
    const replay = await ws.owner.post("/api/tenants", entry);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.id, first.body.id);
  });

  test("two tenants added to the same vacant unit at once: one tenancy, the other is a 409", async () => {
    const unitId = await vacantUnit();
    const add = (fullName: string) =>
      ws.owner.post("/api/tenants", {
        fullName,
        unitId,
        rent: 10000,
        startDate: todayIST(),
      });
    const rs = await Promise.all([add("Race One"), add("Race Two")]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal(await count("select count(*)::int as n from tenancies where unit_id = ? and status = 'active'", unitId), 1);
    assert.equal(await count("select count(*)::int as n from tenants where full_name in ('Race One', 'Race Two')"), 1);
  });
});

describe("validation-edits", () => {
  let app: TestApp;
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let n = 0;

  before(async () => {
    app = await startApp();
    ws = await setupWorkspace(app);
  });
  after(async () => {
    await app?.close();
  });

  async function row<T = Record<string, unknown>>(query: string, ...params: unknown[]) {
    const [r] = await app.sql<T>(query, ...params);
    assert.ok(r, "no row");
    return r;
  }

  test("a property name that is only spaces or invisible characters is refused on edit as on create", async () => {
    for (const name of ["", "   ", "​​", " \n\t "]) {
      const create = await ws.owner.post("/api/properties", { name });
      assert.equal(create.status, 400, `create ${JSON.stringify(name)}`);
      const edit = await ws.owner.patch(`/api/properties/${ws.propertyId}`, { name });
      assert.equal(edit.status, 400, `edit ${JSON.stringify(name)}`);
      assert.equal(edit.body.error, "Give the property a name.");
    }
    const p = await row<{ name: string }>("select name from properties where id = ?", ws.propertyId);
    assert.equal(p.name, "Lakshmi Nilaya");
  });

  test("property names are stored as one clean line on edit as on create; leaving the name out keeps it", async () => {
    const created = await ws.owner.post("/api/properties", { name: "  Ganga \n Residency\u0000 " });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    assert.equal(created.body.name, "Ganga Residency");
    const id = created.body.id as number;
    const renamed = await ws.owner.patch(`/api/properties/${id}`, { name: " Ganga\t\tResidency  East​ " });
    assert.equal(renamed.status, 200);
    assert.equal((await ws.owner.patch(`/api/properties/${id}`, { address: " 12 MG Road\u0000 " })).status, 200);
    const p = await row<{ name: string; address: string }>("select name, address from properties where id = ?", id);
    assert.equal(p.name, "Ganga Residency East");
    assert.equal(p.address, "12 MG Road");
  });

  test("a unit's usual rent follows the same rules on edit as on create", async () => {
    const blank = await ws.owner.post("/api/units", {
      propertyId: ws.propertyId,
      label: "E-1",
      baseRent: "",
    });
    assert.equal(blank.status, 200, JSON.stringify(blank.body));
    assert.equal(blank.body.baseRent, 0, "blank usual rent is 0 when creating");
    const id = blank.body.id as number;
    const rentOf = async () => (await row<{ base_rent: number }>("select base_rent from units where id = ?", id)).base_rent;

    assert.equal((await ws.owner.patch(`/api/units/${id}`, { baseRent: "12,000" })).status, 200);
    assert.equal(await rentOf(), 12000);
    assert.equal((await ws.owner.patch(`/api/units/${id}`, { baseRent: "" })).status, 200);
    assert.equal(await rentOf(), 0, "blank usual rent is 0 when editing too");

    const typed = await ws.owner.post("/api/units", {
      propertyId: ws.propertyId,
      label: "E-2",
      baseRent: "12,000",
    });
    assert.equal(typed.status, 200);
    assert.equal(typed.body.baseRent, 12000);

    for (const baseRent of ["1e4", "0x2710", "10.000", "12000.50", "5000 6000", "-500", "abc"]) {
      const create = await ws.owner.post("/api/units", {
        propertyId: ws.propertyId,
        label: `X-${++n}`,
        baseRent,
      });
      assert.equal(create.status, 400, `create ${baseRent}`);
      assert.equal(create.body.error, "Enter a valid usual rent.");
      const edit = await ws.owner.patch(`/api/units/${id}`, { baseRent });
      assert.equal(edit.status, 400, `edit ${baseRent}`);
      assert.equal(edit.body.error, "Enter a valid usual rent.");
    }
    assert.equal(await rentOf(), 0);
  });

  test("a blank unit label is refused on edit as on create", async () => {
    const id = ws.unitIds[1];
    for (const label of ["", "  ", "-", " – ", "​"]) {
      const create = await ws.owner.post("/api/units", {
        propertyId: ws.propertyId,
        label,
        baseRent: 10000,
      });
      assert.equal(create.status, 400, `create ${JSON.stringify(label)}`);
      assert.equal(create.body.error, "Give the unit a name, like A-101.");
      const edit = await ws.owner.patch(`/api/units/${id}`, { label });
      assert.equal(edit.status, 400, `edit ${JSON.stringify(label)}`);
      assert.equal(edit.body.error, "Give the unit a name, like A-101.");
    }
    const u = await row<{ label: string }>("select label from units where id = ?", id);
    assert.equal(u.label, "F-1");
  });

  test("a tenant's name, phone and email follow the same rules on edit as on create", async () => {
    const url = `/api/tenants/${ws.tenantId}`;
    const tenant = () => row<{ full_name: string; phone: string; email: string }>("select full_name, phone, email from tenants where id = ?", ws.tenantId);
    for (const fullName of ["", "  ", "​"]) {
      const r = await ws.owner.patch(url, { fullName });
      assert.equal(r.status, 400, JSON.stringify(fullName));
      assert.equal(r.body.error, "Enter the tenant's name.");
    }

    const ok = await ws.owner.patch(url, { phone: "098765 43210", email: "  Ravi@Example.IN " });
    assert.equal(ok.status, 200);
    assert.deepEqual(await tenant(), {
      full_name: "Ravi",
      phone: "+919876543210",
      email: "ravi@example.in",
    });

    const refused: [Record<string, unknown>, string][] = [
      [{ phone: "12345" }, PHONE_INVALID],
      [{ phone: "98765 43210 / 91234 56789" }, PHONE_ONE],
      [{ email: "ravi@" }, EMAIL_INVALID_OPTIONAL],
    ];
    for (const [patch, error] of refused) {
      const edit = await ws.owner.patch(url, patch);
      assert.equal(edit.status, 400, JSON.stringify(patch));
      assert.equal(edit.body.error, error);
      const create = await ws.owner.post("/api/tenants", {
        fullName: "Someone",
        unitId: ws.unitIds[1],
        rent: 10000,
        startDate: todayIST(),
        ...patch,
      });
      assert.equal(create.status, 400, JSON.stringify(patch));
      assert.equal(create.body.error, error);
    }
    assert.equal((await tenant()).phone, "+919876543210", "a refused edit changes nothing");

    assert.equal((await ws.owner.patch(url, { phone: "", email: "" })).status, 200);
    assert.deepEqual(await tenant(), { full_name: "Ravi", phone: "", email: "" });
  });

  test("adding a tenant: blank deposit is 0, a blank due day is the 5th, and bad numbers are refused", async () => {
    const base = { fullName: "Meera", unitId: ws.unitIds[1], startDate: todayIST() };
    for (const extra of [
      { rent: "10.000" },
      { rent: "1e4" },
      { rent: "" },
      { rent: 10000, deposit: "abc" },
      { rent: 10000, deposit: "10.000" },
      { rent: 10000, dueDay: "0x5" },
      { rent: 10000, dueDay: 29 },
    ]) {
      const r = await ws.owner.post("/api/tenants", { ...base, ...extra });
      assert.equal(r.status, 400, JSON.stringify(extra));
    }
    const ok = await ws.owner.post("/api/tenants", { ...base, rent: "12,000", deposit: "", dueDay: "" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const tn = await row<{ rent: number; deposit: number; due_day: number }>("select rent, deposit, due_day from tenancies where tenant_id = ?", ok.body.id);
    assert.deepEqual(tn, { rent: 12000, deposit: 0, due_day: 5 });
  });

  test("a tenancy's rent, deposit and due day follow the same rules on edit as on create", async () => {
    const url = `/api/tenancies/${ws.tenancyId}`;
    const tn = () => row<{ rent: number; deposit: number; due_day: number }>("select rent, deposit, due_day from tenancies where id = ?", ws.tenancyId);
    assert.equal((await ws.owner.patch(url, { deposit: "25,000" })).status, 200);
    assert.equal((await tn()).deposit, 25000);
    assert.equal((await ws.owner.patch(url, { deposit: "" })).status, 200);
    assert.equal((await tn()).deposit, 0, "blank deposit is 0, as when the tenant was added");
    assert.equal((await ws.owner.patch(url, { rent: "12,500" })).status, 200);
    assert.equal((await tn()).rent, 12500);

    for (const rent of ["", "0", "10.000", "1e4", "12500.50", "5000 6000"]) {
      const r = await ws.owner.patch(url, { rent });
      assert.equal(r.status, 400, JSON.stringify(rent));
      assert.equal(r.body.error, "Enter a valid monthly rent.");
    }
    for (const deposit of ["abc", "1e5", "10.000", "-1"]) {
      const r = await ws.owner.patch(url, { deposit });
      assert.equal(r.status, 400, JSON.stringify(deposit));
      assert.equal(r.body.error, "Enter a valid deposit.");
    }
    for (const dueDay of [0, 29, "1e1", "0x5", 5.5]) {
      const r = await ws.owner.patch(url, { dueDay });
      assert.equal(r.status, 400, JSON.stringify(dueDay));
      assert.equal(r.body.error, "The due day must be between 1 and 28.");
    }
    assert.equal((await ws.owner.patch(url, { dueDay: "" })).status, 200);
    assert.equal((await tn()).due_day, 5, "a blank due day keeps the current one");
    assert.equal((await ws.owner.patch(url, { dueDay: "12" })).status, 200);
    assert.deepEqual(await tn(), { rent: 12500, deposit: 0, due_day: 12 });
  });

  test("a tenancy's end date is checked on edit as on create", async () => {
    const url = `/api/tenancies/${ws.tenancyId}`;
    const { start_date: start } = await row<{ start_date: string }>("select start_date from tenancies where id = ?", ws.tenancyId);
    const endOf = async () => (await row<{ end_date: string | null }>("select end_date from tenancies where id = ?", ws.tenancyId)).end_date;
    for (const endDate of ["2026-02-30", "05/11/2026", "soon", 0, false]) {
      const r = await ws.owner.patch(url, { endDate });
      assert.equal(r.status, 400, JSON.stringify(endDate));
      assert.equal(r.body.error, "Enter a valid end date.");
    }
    const early = await ws.owner.patch(url, { endDate: plusYears(start, -1) });
    assert.equal(early.status, 400);
    assert.equal(early.body.error, "The end date must be after the start date.");
    const late = await ws.owner.patch(url, { endDate: plusYears(start, 11) });
    assert.equal(late.status, 400);
    assert.equal(late.body.error, END_TOO_LATE);
    assert.equal(await endOf(), null, "refused edits change nothing");

    assert.equal((await ws.owner.patch(url, { endDate: plusYears(start, 1) })).status, 200);
    assert.equal(await endOf(), plusYears(start, 1));
    assert.equal((await ws.owner.patch(url, { endDate: "" })).status, 200);
    assert.equal(await endOf(), null, "a blank end date clears it");
  });
});

describe("validation-ids", () => {
  let app: TestApp;
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;

  const BAD_IDS = ["abc", "99999999999", "2147483648", "1.5", "-1", "0", "0x1F", "1e3"];

  before(async () => {
    app = await startApp();
    ws = await setupWorkspace(app);
  });
  after(async () => {
    await app?.close();
  });

  function refused(r: Res, what: string, allowed: number[]) {
    assert.ok(allowed.includes(r.status), `${what}: expected ${allowed.join(" or ")}, got ${r.status} ${JSON.stringify(r.body)}`);
    assert.equal(typeof r.body?.error, "string", `${what}: an error message`);
  }

  const pathCases: [string, (c: Client, id: string) => Promise<Res>][] = [
    ["GET /tenants/:id", (c, id) => c.get(`/api/tenants/${id}`)],
    ["PATCH /tenants/:id", (c, id) => c.patch(`/api/tenants/${id}`, { fullName: "Ravi" })],
    ["PATCH /properties/:id", (c, id) => c.patch(`/api/properties/${id}`, { name: "X" })],
    ["DELETE /properties/:id", (c, id) => c.del(`/api/properties/${id}`)],
    ["PATCH /units/:id", (c, id) => c.patch(`/api/units/${id}`, { label: "X" })],
    ["PATCH /tenancies/:id", (c, id) => c.patch(`/api/tenancies/${id}`, { rent: 10000 })],
    ["POST /tenancies/:id/end", (c, id) => c.post(`/api/tenancies/${id}/end`, {})],
    ["GET /charges/:id", (c, id) => c.get(`/api/charges/${id}`)],
    ["DELETE /payments/:id", (c, id) => c.del(`/api/payments/${id}`)],
    ["GET /requests/:id", (c, id) => c.get(`/api/requests/${id}`)],
    ["DELETE /expenses/:id", (c, id) => c.del(`/api/expenses/${id}`)],
    ["DELETE /meters/:id", (c, id) => c.del(`/api/meters/${id}`)],
    ["PATCH /recurring/:id", (c, id) => c.patch(`/api/recurring/${id}`, { amount: 100 })],
    ["POST /fees/:id/waive", (c, id) => c.post(`/api/fees/${id}/waive`, { reason: "x" })],
    ["PATCH /settlements/:id", (c, id) => c.patch(`/api/settlements/${id}`, {})],
    ["DELETE /followups/:id", (c, id) => c.del(`/api/followups/${id}`)],
  ];

  test("a malformed or out-of-range id in the URL is not found, never a server error", async () => {
    for (const [what, call] of pathCases) for (const id of BAD_IDS) refused(await call(ws.owner, encodeURIComponent(id)), `${what} ${id}`, [400, 404]);
  });

  test("a malformed or out-of-range id in a request body is refused, never a server error", async () => {
    for (const id of [...BAD_IDS, 99999999999, -1, 1.5]) {
      refused(await ws.owner.post("/api/units", { propertyId: id, label: `U-${String(id)}`, baseRent: 9000 }), `POST /units propertyId=${id}`, [400, 404]);
      refused(
        await ws.owner.post("/api/tenants", {
          fullName: `Nobody ${String(id)}`,
          unitId: id,
          rent: 9000,
          dueDay: 5,
        }),
        `POST /tenants unitId=${id}`,
        [400, 404],
      );
    }
  });

  test("a malformed page cursor or notification id is ignored rather than failing the inbox", async () => {
    for (const id of BAD_IDS) {
      const r = await ws.owner.get(`/api/notifications?before=${encodeURIComponent(id)}`);
      assert.equal(r.status, 200, `?before=${id}`);
    }
    const r = await ws.owner.post("/api/notifications/read", { ids: ["abc", 99999999999, -1] });
    assert.ok(r.status < 500, `notifications/read: ${r.status}`);
  });

  test("the ids that exist still work", async () => {
    assert.equal((await ws.owner.get(`/api/tenants/${ws.tenantId}`)).status, 200);
  });
});

describe("validation-phone", () => {
  let app: TestApp;
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let n = 0;

  before(async () => {
    app = await startApp();
    ws = await setupWorkspace(app);
  });
  after(async () => {
    await app?.close();
  });

  async function addTenant(phone: string) {
    const u = await ws.owner.post("/api/units", {
      propertyId: ws.propertyId,
      label: `P-${++n}`,
      baseRent: 10000,
    });
    return ws.owner.post("/api/tenants", {
      fullName: `Phone Tenant ${n}`,
      unitId: u.body.id,
      rent: 10000,
      startDate: todayIST(),
      phone,
      confirmDuplicate: true,
    });
  }
  const storedPhone = async (id: number) => (await app.sql<{ phone: string }>("select phone from tenants where id = ?", id))[0].phone;

  test("two numbers in one field are refused, not glued together", async () => {
    for (const p of [
      "98765 43210 / 98765 43211",
      "98765 43210, 98765 43211",
      "98765 43210; 98765 43211",
      "98765 43210\n98765 43211",
      "98765 43210 ext 5",
      "98765 43210 x5",
    ]) {
      const r = await addTenant(p);
      assert.equal(r.status, 400, JSON.stringify(p));
      assert.equal(r.body.error, "Enter one mobile number.", JSON.stringify(p));
    }
  });

  test("a doubled country code is refused", async () => {
    assert.equal((await addTenant("+91+91 9876543210")).status, 400);
  });

  test("every way of writing an Indian mobile is stored the same way", async () => {
    const stored = new Set<string>();
    for (const p of ["9876543210", "09876543210", "+919876543210", "+91 98765-43210", "91 98765 43210", "९८७६५४३२१०"]) {
      const r = await addTenant(p);
      assert.equal(r.status, 200, p);
      stored.add(await storedPhone(r.body.id));
    }
    assert.deepEqual([...stored], ["+919876543210"]);
  });

  test("foreign E.164 numbers and blank are allowed; short or odd numbers are refused", async () => {
    const r = await addTenant("+1 415 555 2671");
    assert.equal(r.status, 200);
    assert.equal(await storedPhone(r.body.id), "+14155552671");
    const blank = await addTenant("");
    assert.equal(blank.status, 200);
    assert.equal(await storedPhone(blank.body.id), "");
    for (const p of ["12345", "5876543210", "98765432109876543210"]) assert.equal((await addTenant(p)).status, 400, p);
  });

  test("editing a tenant's phone uses the same rules", async () => {
    const bad = await ws.owner.patch(`/api/tenants/${ws.tenantId}`, {
      phone: "98765 43210 / 98765 43211",
    });
    assert.equal(bad.status, 400);
    const ok = await ws.owner.patch(`/api/tenants/${ws.tenantId}`, {
      phone: "098765 43210",
    });
    assert.equal(ok.status, 200);
    assert.equal(await storedPhone(ws.tenantId), "+919876543210");
  });

  test("the owner's own phone at onboarding and in the profile is checked, never cut at 20 characters", async () => {
    const o = app.signIn({ id: "owner-ph", email: "ph@example.in", name: "Meera" });
    const r = await o.post("/api/onboard", {
      fullName: "Meera",
      phone: "+91 98765-43210 (office)",
    });
    assert.equal(r.status, 400);
    assert.equal((await o.post("/api/onboard", { fullName: "Meera", phone: "98765 43210" })).status, 200);
    const [p] = await app.sql<{ phone: string }>("select phone from profiles where id = 'owner-ph'");
    assert.equal(p.phone, "+919876543210");
    assert.equal((await o.patch("/api/profile", { phone: "98765 43210 ext 5" })).status, 400);
  });

  test("a UPI ID is trimmed, lower-cased and must look like name@bank", async () => {
    const o = ws.owner;
    assert.equal((await o.patch("/api/profile", { upiId: "Asha Verma@OKSBI" })).status, 400);
    assert.equal((await o.patch("/api/profile", { upiId: "asha@oksbi&am=1" })).status, 400);
    assert.equal((await o.patch("/api/profile", { upiId: "  Asha.Verma@OKSBI " })).status, 200);
    const [p] = await app.sql<{ upi_id: string }>("select upi_id from profiles where id = 'owner-1'");
    assert.equal(p.upi_id, "asha.verma@oksbi");
    const o2 = app.signIn({ id: "owner-upi", email: "upi@example.in", name: "R" });
    assert.equal((await o2.post("/api/onboard", { fullName: "R", upiId: "r k@ybl" })).status, 400);
  });
});

describe("validation-tenant-dates", () => {
  let app: TestApp;
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  const today = todayIST();
  const cur = monthOf(today);
  let n = 0;

  before(async () => {
    app = await startApp();
    ws = await setupWorkspace(app);
  });
  after(async () => {
    await app?.close();
  });

  async function vacantUnit() {
    const u = await ws.owner.post("/api/units", {
      propertyId: ws.propertyId,
      label: `D-${++n}`,
      baseRent: 10000,
    });
    assert.equal(u.status, 200);
    return u.body.id as number;
  }
  const addTenant = async (startDate: string, endDate?: string) =>
    ws.owner.post("/api/tenants", {
      fullName: `Date Tenant ${++n}`,
      unitId: await vacantUnit(),
      rent: 10000,
      dueDay: 5,
      startDate,
      ...(endDate !== undefined ? { endDate } : {}),
      confirmDuplicate: true,
    });

  test("start dates before 2000 are refused (typos like 1950 or 0026)", async () => {
    for (const d of ["1950-01-01", "0026-12-01", "1999-12-31"]) {
      const r = await addTenant(d);
      assert.equal(r.status, 400, d);
      assert.match(r.body.error, /2000/, d);
    }
  });

  test("a start date more than 18 months ahead is refused instead of blocking the unit", async () => {
    const r = await addTenant("2205-01-01");
    assert.equal(r.status, 400);
    assert.match(r.body.error, /18 months/);
    const r2 = await addTenant(`${addMonths(cur, 19)}-01`);
    assert.equal(r2.status, 400);
    assert.equal((await addTenant(`${addMonths(cur, 3)}-01`)).status, 200);
  });

  test("an end date more than 10 years after the start is refused", async () => {
    const start = `${cur}-01`;
    const r = await addTenant(start, "3000-01-01");
    assert.equal(r.status, 400);
    assert.match(r.body.error, /10 years/);
    assert.equal((await addTenant(start, `${Number(start.slice(0, 4)) + 10}${start.slice(4)}`)).status, 200);
  });

  test("a plausible old start date is accepted and bills at most the last 24 months", async () => {
    for (const d of ["2025-01-01", "2020-06-01"]) {
      const r = await addTenant(d);
      assert.equal(r.status, 200, d);
      const [{ n: count }] = await app.sql<{ n: number }>(
        "select count(*)::int as n from charges c join tenancies t on t.id = c.tenancy_id where t.tenant_id = ?",
        r.body.id,
      );
      assert.ok(count <= 24, `${d}: ${count} charges`);
    }
  });
});

describe("validation-utr", () => {
  let app: TestApp;
  let ws: Awaited<ReturnType<typeof setupWorkspace>>;
  let owner: Client;
  let tenancy2 = 0;

  before(async () => {
    app = await startApp();
    ws = await setupWorkspace(app);
    owner = ws.owner;
    const t = await owner.post("/api/tenants", {
      fullName: "Kiran",
      unitId: ws.unitIds[1],
      rent: 10000,
      dueDay: 5,
      startDate: `${addMonths(ws.cur, -2)}-01`,
    });
    assert.equal(t.status, 200);
    tenancy2 = (await owner.get(`/api/tenants/${t.body.id}`)).body.tenancies[0].id;
  });
  after(async () => {
    await app?.close();
  });

  const pay = (chargeId: number, utr: string, extra: object = {}) =>
    owner.post(`/api/charges/${chargeId}/payments`, {
      amount: 1000,
      method: "upi",
      utr,
      ...extra,
    });
  const utrOf = async (paymentId: number) => (await app.sql<{ utr: string }>("select utr from payments where id = ?", paymentId))[0].utr;

  test("UTRs that can't be a real reference are refused", async () => {
    const c = await chargeFor(owner, ws.tenancyId, addMonths(ws.cur, -2));
    for (const utr of ["abc", "💸💸💸💸💸💸💸", "1234\u00005678", "A".repeat(41), "12345"]) {
      const r = await pay(c.id, utr);
      assert.equal(r.status, 400, JSON.stringify(utr));
    }
  });

  test("the owner path stores the UTR without spaces or hyphens, in capitals", async () => {
    const c = await chargeFor(owner, ws.tenancyId, addMonths(ws.cur, -2));
    const r = await pay(c.id, "upi-4329 1887 7120 ab");
    assert.equal(r.status, 200);
    assert.equal(await utrOf(r.body.paymentId), "UPI432918877120AB");
  });

  test("the same UTR on another tenant needs confirming (409 duplicate_utr with the earlier date)", async () => {
    const a = await chargeFor(owner, ws.tenancyId, addMonths(ws.cur, -1));
    const first = await pay(a.id, "511122223333");
    assert.equal(first.status, 200);
    const b = await chargeFor(owner, tenancy2, addMonths(ws.cur, -1));
    const again = await pay(b.id, "5111 2222 3333");
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "duplicate_utr");
    assert.equal(again.body.paidOn, todayIST());
    assert.equal((await pay(a.id, "5111-2222-3333")).body.code, "duplicate_utr");
    const multi = await owner.post(`/api/tenancies/${tenancy2}/payments`, {
      amount: 1000,
      method: "upi",
      utr: "511122223333",
      clientKey: "dup-utr-multi-1",
    });
    assert.equal(multi.status, 409);
    assert.equal(multi.body.code, "duplicate_utr");
    const ok = await pay(b.id, "511122223333", { confirmDuplicate: true });
    assert.equal(ok.status, 200);
  });

  test("void and rejected payments don't count as an earlier use", async () => {
    const c = await chargeFor(owner, tenancy2, addMonths(ws.cur, -2));
    const first = await pay(c.id, "622233334444");
    assert.equal(first.status, 200);
    assert.equal((await owner.post(`/api/payments/${first.body.paymentId}/void`, { reason: "typo" })).status, 200);
    assert.equal((await pay(c.id, "622233334444")).status, 200);
  });

  test("a tenant's claim with a used UTR is accepted, and the owner's Confirm card is told", async () => {
    const c = await chargeFor(owner, ws.tenancyId, ws.cur);
    const used = await pay(c.id, "733344445555");
    assert.equal(used.status, 200);
    const claim = await ws.tenant.post(`/api/charges/${c.id}/payments`, {
      utr: "7333 4444 5555",
    });
    assert.equal(claim.status, 200);
    assert.equal(await utrOf(claim.body.paymentId), "733344445555");
    const row = await chargeFor(owner, ws.tenancyId, ws.cur);
    const pending = (
      row as unknown as {
        payments: { id: number; duplicateUtrOn?: string | null }[];
      }
    ).payments.find((p) => p.id === claim.body.paymentId);
    assert.equal(pending?.duplicateUtrOn, todayIST());
  });

  test("the screenshot scan's duplicate check matches an owner-typed UTR with spaces", async () => {
    const c = await chargeFor(owner, tenancy2, ws.cur);
    await app.run(
      "insert into payments (charge_id, amount, method, utr, status, paid_on, created_at) values (?, 500, 'upi', '4329 1887 7120', 'confirmed', ?, now())",
      c.id,
      todayIST(),
    );
    const w = await proofWarnings(
      "owner-1",
      {
        utr: "432918877120",
        amount: 500,
        paidOn: todayIST(),
      } as Parameters<typeof proofWarnings>[1],
      null,
      null,
    );
    assert.ok(
      w.some((x) => x.startsWith("This UTR was already used")),
      JSON.stringify(w),
    );
  });
});

describe("constraints", () => {
  let app: TestApp;
  const OWNER = "owner-seeded";

  before(async () => {
    app = await startApp();
    const owner = app.signIn({
      id: OWNER,
      email: "seed@example.in",
      name: "Asha",
    });
    const r = await owner.post("/api/onboard", { fullName: "Asha", seed: true });
    assert.equal(r.status, 200);
    assert.equal(r.body.seeded, true, "demo data failed to load");
  });

  after(async () => {
    await app?.close();
  });

  async function refusedBy(sql: string): Promise<string> {
    try {
      await app.run(sql);
    } catch (e) {
      const err = e as Error & { code?: string; constraint_name?: string };
      assert.equal(err.code, "23514", err.message);
      const name = err.constraint_name ?? /check constraint "([a-z_]+)"/.exec(err.message)?.[1];
      assert.ok(name, err.message);
      return name;
    }
    assert.fail(`accepted: ${sql}`);
  }

  test("the demo workspace satisfies every constraint", async () => {
    const [r] = await app.sql<{ n: number }>("select count(*) as n from payments");
    assert.ok(r.n > 0);
  });

  test("unknown roles and statuses are refused", async () => {
    const cases: [string, string][] = [
      [`update profiles set role = 'admin' where id = '${OWNER}'`, "profiles_role_check"],
      ["update tenancies set status = 'paused' where id = (select min(id) from tenancies)", "tenancies_status_check"],
      ["update payments set status = 'refunded' where id = (select min(id) from payments)", "payments_status_check"],
      ["update payments set method = 'bitcoin' where id = (select min(id) from payments)", "payments_method_check"],
      ["update maintenance_requests set status = 'closed' where id = (select min(id) from maintenance_requests)", "maintenance_requests_status_check"],
      ["update meter_readings set status = 'rejected' where id = (select min(id) from meter_readings)", "meter_readings_status_check"],
    ];
    for (const [sql, name] of cases) assert.equal(await refusedBy(sql), name, sql);
  });

  test("impossible amounts and days are refused", async () => {
    const cases: [string, string][] = [
      ["update payments set amount = 0 where id = (select min(id) from payments)", "payments_amount_check"],
      ["update payments set amount = -100 where id = (select min(id) from payments)", "payments_amount_check"],
      ["update charges set amount = -1 where id = (select min(id) from charges)", "charges_amount_check"],
      ["update tenancies set rent = 0 where id = (select min(id) from tenancies)", "tenancies_rent_check"],
      ["update tenancies set due_day = 0 where id = (select min(id) from tenancies)", "tenancies_due_day_check"],
      ["update tenancies set due_day = 29 where id = (select min(id) from tenancies)", "tenancies_due_day_check"],
      ["update units set base_rent = -1 where id = (select min(id) from units)", "units_base_rent_check"],
      ["update meter_readings set usage = -0.5 where id = (select min(id) from meter_readings)", "meter_readings_usage_check"],
      ["update meter_readings set amount = -1 where id = (select min(id) from meter_readings)", "meter_readings_amount_check"],
    ];
    for (const [sql, name] of cases) assert.equal(await refusedBy(sql), name, sql);
  });

  test("values the app uses are accepted", async () => {
    for (const stmt of [
      "update tenancies set due_day = 28 where id = (select min(id) from tenancies)",
      "update tenancies set due_day = 1 where id = (select min(id) from tenancies)",
      "update units set base_rent = 0 where id = (select min(id) from units)",
      "update meter_readings set usage = null where id = (select min(id) from meter_readings)",
      "update charges set amount = 0 where id = (select max(id) from charges where id not in (select charge_id from payments))",
    ])
      await app.run(stmt);
  });
});
