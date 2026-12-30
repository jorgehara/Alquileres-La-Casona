// Run with: node --test scripts/verify-manual-charge.mjs
// Transpiles functions/src/modules/charges.ts and runs createManualCharge against an in-memory database.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const require = createRequire(new URL("functions/package.json", root));
const ts = require("typescript");
const source = readFileSync(new URL("functions/src/modules/charges.ts", root), "utf8")
  .replace(/^import[\s\S]*?;$/gm, "")
  .replace(/^export /gm, "");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function setup({ now = "2026-12-30T15:00:00.000Z", existingCharges = [] } = {}) {
  const added = [];
  const charges = [...existingCharges];
  const query = (rows) => ({
    where: (field, _op, value) => query(rows.filter((r) => r[field] === value)),
    limit: () => query(rows),
    get: async () => ({ empty: rows.length === 0, docs: rows.map((r) => ({ data: () => r })) }),
  });
  const db = {
    collection: (name) => {
      if (name === "tenants") {
        return { doc: () => ({ get: async () => ({ exists: true, data: () => ({ propertyId: "property-1" }) }) }) };
      }
      if (name === "charges") {
        return { ...query(charges), add: async (value) => { added.push(value); return { id: `charge-${added.length}` }; } };
      }
      if (name === "settings") {
        return { doc: () => ({ get: async () => ({ exists: false, data: () => ({}) }) }) };
      }
      return { add: async () => ({ id: "log" }) };
    },
  };
  const context = vm.createContext({
    db, HttpsError, Number, String, Date, Math, Object, Array, console,
    onCall: (fn) => fn,
    onSchedule: () => null,
    requireRole: async () => ({}),
    assertOwnerScopeAccess: async () => {},
    nowIso: () => now,
  });
  const { createManualCharge } = vm.runInContext(`${compiled}\n({ createManualCharge })`, context);
  const request = (data) => ({ data, auth: { uid: "admin-1", token: { email: "admin@example.test" } } });
  return { added, run: (data) => createManualCharge(request(data)) };
}

const base = { tenantId: "tenant-1", period: "2027-01", dueDate: "2027-02-10", amount: 380000, reason: "cuota faltante" };

test("a manual charge due in the future is created", async () => {
  const { added, run } = setup();
  const result = await run(base);
  assert.equal(result.ok, true);
  assert.equal(added.length, 1);
  assert.equal(added[0].dueDate, "2027-02-10");
});

test("a manual charge whose due date already passed is rejected and nothing is saved", async () => {
  const { added, run } = setup();
  await assert.rejects(
    () => run({ ...base, period: "2026-12", dueDate: "2026-12-10" }),
    (e) => e.code === "invalid-argument" && /ya pas/.test(e.message),
  );
  assert.equal(added.length, 0);
});

test("a charge due today is still accepted", async () => {
  const { run } = setup();
  const result = await run({ ...base, dueDate: "2026-12-30" });
  assert.equal(result.ok, true);
});

test("the date check uses Argentina time, not UTC", async () => {
  // 01:00 UTC on Dec 31 is still Dec 30 in Argentina (UTC-3).
  const { run } = setup({ now: "2026-12-31T01:00:00.000Z" });
  const result = await run({ ...base, dueDate: "2026-12-30" });
  assert.equal(result.ok, true);
});

test("an existing charge for the same tenant and period is still rejected", async () => {
  const { added, run } = setup({ existingCharges: [{ tenantId: "tenant-1", period: "2027-01" }] });
  await assert.rejects(() => run(base), (e) => e.code === "already-exists");
  assert.equal(added.length, 0);
});
