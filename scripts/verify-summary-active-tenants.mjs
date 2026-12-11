// Run with: node --test scripts/verify-summary-active-tenants.mjs
// The main summary must not list charges or tenants of units that were deactivated.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `${startMarker} must exist`);
  const end = source.indexOf(endMarker, start);
  return source.slice(start, end);
}

function load(state) {
  const code = [
    slice("function isActiveTenantId(", "\nfunction getScopedActiveCharges"),
    slice("function getScopedActiveCharges(", "\nfunction getScopedCharges"),
  ].join("\n");
  return vm.runInNewContext(`${code}\n({ isActiveTenantId, getScopedActiveCharges })`, {
    state,
    getScopedCharges: () => state.charges,
    getScopedTenants: () => state.tenants,
  });
}

const state = {
  tenants: [
    { id: "t-active", status: "active" },
    { id: "t-legacy" },
    { id: "t-inactive", status: "inactive" },
    { id: "t-deleted", status: "deleted" },
  ],
  charges: [
    { id: "c1", tenantId: "t-active" },
    { id: "c2", tenantId: "t-legacy" },
    { id: "c3", tenantId: "t-inactive" },
    { id: "c4", tenantId: "t-deleted" },
    { id: "c5", tenantId: "t-unknown" },
  ],
};

test("charges of deactivated or deleted tenants are left out of the summary", () => {
  const { getScopedActiveCharges } = load(state);
  assert.deepEqual(getScopedActiveCharges().map((c) => c.id), ["c1", "c2", "c5"]);
});

test("a tenant without status counts as active and an unknown tenant is kept", () => {
  const { isActiveTenantId } = load(state);
  assert.equal(isActiveTenantId("t-legacy"), true);
  assert.equal(isActiveTenantId("t-unknown"), true);
  assert.equal(isActiveTenantId("t-inactive"), false);
  assert.equal(isActiveTenantId("t-deleted"), false);
});

test("the summary uses the active-only charges and tenants", () => {
  const summary = slice("function renderSummary()", "\nfunction renderSummaryReports");
  assert.match(summary, /getScopedActiveCharges\(\)/);
  assert.doesNotMatch(summary, /const scopedCharges = getScopedCharges\(\)/);
});

test("the cash form suggests the amount due on the chosen payment date", () => {
  const start = source.indexOf("function computeCashAmountDue(");
  assert.notEqual(start, -1, "computeCashAmountDue must exist");
  const end = source.indexOf("\nfunction ", start + 10);
  const { computeCashAmountDue } = vm.runInNewContext(`${source.slice(start, end)}\n({ computeCashAmountDue })`, {});
  const charge = { subtotal: 1000, total: 1050, dueDate: "2026-12-10", lateFeeDailyRate: 0.01 };
  assert.equal(computeCashAmountDue(charge, "2026-12-08"), 1000);
  assert.equal(computeCashAmountDue(charge, "2026-12-10"), 1000);
  assert.equal(computeCashAmountDue(charge, "2026-12-12"), 1020);
  assert.equal(computeCashAmountDue({ total: 777 }, "2026-12-12"), 777);
});
