// Run with: node --test scripts/verify-review-fixes.mjs
// Covers the fixes for the branch review findings. Transpiles only the
// touched helpers and handlers: no Firebase initialization or network access.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const ts = createRequire(new URL("functions/package.json", root))("typescript");
const compile = (source) =>
  ts.transpileModule(source.replace(/^export /gm, ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;
const slice = (source, start, end) => {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(from, -1, `missing ${start}`);
  assert.notEqual(to, -1, `missing boundary ${end}`);
  return source.slice(from, to);
};

const chargeStateSource = read("functions/src/lib/chargeState.ts").replace(
  /^import[\s\S]*?;$/gm,
  "",
);
const helpers = vm.runInNewContext(
  `${compile(chargeStateSource)}\n({ resolveOpenChargeTotals, buildMercadoPagoChargeUpdates })`,
  {},
);
const payments = read("functions/src/modules/payments.ts");

test("open charge totals accrue the late fee up to the given date", () => {
  const late = helpers.resolveOpenChargeTotals({
    subtotal: 100000,
    dueDate: "2026-12-10",
    dailyRate: 0.01,
    asOf: "2026-12-13T15:00:00.000Z",
  });
  assert.deepEqual({ ...late }, { overdueDays: 3, lateFeeAmount: 3000, total: 103000 });

  const onTime = helpers.resolveOpenChargeTotals({
    subtotal: 100000,
    dueDate: "2026-12-10",
    dailyRate: 0.01,
    asOf: "2026-12-10",
  });
  assert.deepEqual({ ...onTime }, { overdueDays: 0, lateFeeAmount: 0, total: 100000 });
});

test("a single-charge Mercado Pago payment records the amount paid as the charge total", () => {
  const updates = helpers.buildMercadoPagoChargeUpdates(
    { chargeId: "charge-1" },
    380482.35,
    "2026-12-11T12:00:00.000Z",
  );
  assert.equal(updates.length, 1);
  assert.equal(updates[0].chargeId, "charge-1");
  assert.equal(updates[0].update.status, "paid");
  assert.equal(updates[0].update.total, 380482.35);
  assert.equal(updates[0].update.lateFeeAmount, 0);
});

test("a missing Mercado Pago amount never overwrites the charge total", () => {
  const [{ update }] = helpers.buildMercadoPagoChargeUpdates(
    { chargeId: "charge-1" },
    0,
    "2026-12-11T12:00:00.000Z",
  );
  assert.equal(update.status, "paid");
  assert.equal("total" in update, false);
  assert.equal("lateFeeAmount" in update, false);
});

test("a debt payment closes every charge and keeps each charge total and late fee", () => {
  const updates = helpers.buildMercadoPagoChargeUpdates(
    { chargeId: "charge-1", chargeIds: ["charge-1", "charge-2"] },
    500000,
    "2026-12-11T12:00:00.000Z",
  );
  assert.deepEqual(
    updates.map((item) => item.chargeId),
    ["charge-1", "charge-2"],
  );
  for (const { update } of updates) {
    assert.equal(update.status, "paid");
    assert.equal(update.paidAt, "2026-12-11T12:00:00.000Z");
    assert.equal("total" in update, false);
    assert.equal("lateFeeAmount" in update, false);
  }
});

test("webhook, single sync and batch sync all close charges through the shared helper", () => {
  const callSites = payments.match(/await markMercadoPagoChargesPaid\(/g) ?? [];
  assert.equal(callSites.length, 3);
  assert.doesNotMatch(
    payments,
    /\.doc\(String\(paymentData\.chargeId\)\)\.set\(\s*\{\s*status: "paid"/,
  );
});

test("ensureTenantCurrentCharge checks the owner scope of the tenant's property", async () => {
  const calls = [];
  class HttpsError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  const source = slice(
    read("functions/src/modules/charges.ts"),
    "export const ensureTenantCurrentCharge",
    "export const createManualCharge",
  );
  const handler = vm.runInNewContext(`${compile(source)}\nensureTenantCurrentCharge`, {
    HttpsError,
    onCall: (fn) => fn,
    requireRole: async () => calls.push("role"),
    assertOwnerScopeAccess: async (_request, propertyId) => {
      calls.push(`scope:${propertyId}`);
      throw new HttpsError("permission-denied", "out of scope");
    },
    ensureCurrentChargeForTenant: async () => calls.push("ensure"),
    db: {
      collection: () => ({
        doc: () => ({
          get: async () => ({ exists: true, data: () => ({ propertyId: "dept-2" }) }),
        }),
      }),
    },
  });
  await assert.rejects(
    handler({ auth: { uid: "admin-1" }, data: { tenantId: "tenant-1" } }),
    (error) => error.code === "permission-denied",
  );
  assert.deepEqual(calls, ["role", "scope:dept-2"]);
});

test("a failed follow-up charge never fails an already approved contingency payment", async () => {
  const warnings = [];
  const source = slice(
    payments,
    "async function ensureCurrentChargeAfterContingency",
    "\n}\n",
  ) + "\n}\n";
  const helper = vm.runInNewContext(
    `${compile(source)}\nensureCurrentChargeAfterContingency`,
    {
      ensureCurrentChargeForTenant: async () => {
        throw new Error("settings unavailable");
      },
      console: { warn: (...args) => warnings.push(args.join(" ")) },
    },
  );
  const result = await helper("tenant-1", "admin-1");
  assert.equal(result, "settings unavailable");
  assert.equal(warnings.length, 1);

  const contingency = slice(
    payments,
    "export const submitContingencyTransferPayment",
    'action: "payment.contingency_override"',
  );
  assert.match(contingency, /await ensureCurrentChargeAfterContingency\(/);
  assert.doesNotMatch(contingency, /await ensureCurrentChargeForTenant\(/);
});
