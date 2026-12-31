// Run with: node --test scripts/verify-initial-charge.mjs
// A tenant whose contract already started must have a charge to pay from day one,
// not only after the next monthly generation.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const require = createRequire(new URL("functions/package.json", root));
const ts = require("typescript");
const read = (path) => readFileSync(new URL(path, root), "utf8");
const strip = (source) => source.replace(/^import[\s\S]*?;$/gm, "").replace(/^export /gm, "");
const compiled = ts.transpileModule(
  [
    "const DEPARTMENT_COMMON_EXPENSES = 10000;",
    strip(read("functions/src/lib/chargeState.ts")),
    strip(read("functions/src/lib/utils.ts")),
    strip(read("functions/src/modules/charges.ts")),
  ].join("\n"),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText;

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function setup({ now, tenant, charges = {} }) {
  const clock = { now: Date.parse(now) };
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length) super(...args);
      else super(clock.now);
    }
    static now() {
      return clock.now;
    }
  }
  const store = new Map([
    ["tenants", new Map([["tenant-1", tenant]])],
    ["properties", new Map([["property-1", { unitType: "Departamento" }]])],
    ["charges", new Map(Object.entries(charges))],
  ]);
  let sequence = 0;
  const collection = (name) => (store.has(name) ? store.get(name) : (store.set(name, new Map()), store.get(name)));
  const docOf = (name, id) => {
    const data = collection(name).get(id);
    return { id, exists: !!data, data: () => (data ? { ...data } : undefined), get: (field) => data?.[field] };
  };
  const refOf = (name, id) => ({
    id,
    get: async () => docOf(name, id),
    set: async (data, options) => {
      const current = collection(name).get(id) || {};
      collection(name).set(id, options?.merge ? { ...current, ...data } : { ...data });
    },
  });
  const queryOf = (name, filters = []) => ({
    where: (field, _op, value) => queryOf(name, [...filters, [field, value]]),
    limit: () => queryOf(name, filters),
    get: async () => {
      const docs = [...collection(name).entries()]
        .filter(([, data]) => filters.every(([field, value]) => data[field] === value))
        .map(([id]) => docOf(name, id));
      return { empty: docs.length === 0, docs };
    },
  });
  const db = {
    collection: (name) => ({
      ...queryOf(name),
      doc: (id) => refOf(name, id || `${name}-${++sequence}`),
      add: async (data) => {
        const id = `${name}-${++sequence}`;
        collection(name).set(id, { ...data });
        return { id };
      },
    }),
  };
  const context = vm.createContext({
    db, HttpsError, Number, String, Date: FakeDate, Math, Object, Array, Map, Set, console, RegExp, Promise, Error,
    onCall: (fn) => fn,
    onSchedule: () => null,
    requireRole: async () => ({}),
    assertOwnerScopeAccess: async () => {},
    sendTenantNotification: async () => ({ ok: true }),
  });
  const api = vm.runInContext(
    `${compiled}\n({ ensureCurrentChargeForTenant, createMonthlyCharges })`,
    context,
  );
  return {
    clock,
    charges: () => [...collection("charges").values()],
    ensure: () => api.ensureCurrentChargeForTenant("tenant-1", "admin-1"),
    monthly: () => api.createMonthlyCharges("system"),
  };
}

const newTenant = {
  fullName: "Nuevo Inquilino",
  status: "active",
  propertyId: "property-1",
  baseRent: 380000,
  contractStartDate: "2027-01-26",
};

test("a contract that started this month gets its first charge right away", async () => {
  const sim = setup({ now: "2027-01-26T12:00:00Z", tenant: newTenant });
  const result = await sim.ensure();
  assert.equal(result.created, true);
  assert.equal(sim.charges().length, 1);
  const [charge] = sim.charges();
  assert.equal(charge.period, "2027-01");
  assert.equal(charge.dueDate, "2027-02-10");
  assert.equal(charge.status, "pending");
  assert.equal(charge.total, 390000);
  assert.equal(charge.lateFeeAmount, 0);
});

test("a contract that starts next month still has no charge", async () => {
  const sim = setup({ now: "2027-01-26T12:00:00Z", tenant: { ...newTenant, contractStartDate: "2027-02-05" } });
  const result = await sim.ensure();
  assert.equal(result.created, false);
  assert.equal(result.skippedReason, "pre_contract_period");
  assert.equal(sim.charges().length, 0);
});

test("asking twice does not duplicate the first charge", async () => {
  const sim = setup({ now: "2027-01-26T12:00:00Z", tenant: newTenant });
  await sim.ensure();
  const second = await sim.ensure();
  assert.equal(second.created, false);
  assert.equal(sim.charges().length, 1);
});

test("the monthly generation on day 1 does not duplicate the first charge", async () => {
  const sim = setup({ now: "2027-01-26T12:00:00Z", tenant: newTenant });
  await sim.ensure();
  sim.clock.now = Date.parse("2027-02-01T08:00:00Z");
  await sim.monthly();
  assert.equal(sim.charges().filter((charge) => charge.period === "2027-01").length, 1);
});

test("a contract that started earlier keeps billing the previous month as before", async () => {
  const sim = setup({
    now: "2027-01-26T12:00:00Z",
    tenant: { ...newTenant, contractStartDate: "2026-10-01" },
  });
  const result = await sim.ensure();
  assert.equal(result.created, true);
  assert.equal(sim.charges()[0].period, "2026-12");
});
