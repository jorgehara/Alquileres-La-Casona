// Run with: node --test scripts/verify-approved-charge-totals.mjs
// Transpiles only the approval handler and the pure charge helpers:
// no Firebase initialization, credentials or network access.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const require = createRequire(new URL("functions/package.json", root));
const ts = require("typescript");
const compile = (source) =>
  ts.transpileModule(source.replace(/^export /gm, ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText;

const payments = read("functions/src/modules/payments.ts");
const handler = compile(
  payments.slice(
    payments.indexOf("export const approveTransferPayment"),
    payments.indexOf("async function invalidateMercadoPagoDebtPayments"),
  ),
);
const helpers = compile(
  read("functions/src/lib/chargeState.ts").replace(/^import[\s\S]*?;$/gm, ""),
);

async function approve(amountConfirmed, reportedPaidAt) {
  const charge = {
    propertyId: "property-1",
    dueDate: "2026-12-10",
    subtotal: 376715.2,
    total: 380482.35,
  };
  const writes = {};
  const db = {
    collection: (name) => ({
      doc: () => ({
        get: async () => ({
          exists: true,
          data: () => (name === "charges" ? charge : { reportedPaidAt }),
        }),
        set: async (value) => {
          writes[name] = value;
        },
      }),
    }),
  };
  const run = vm.runInNewContext(
    `${helpers}\n${handler}\napproveTransferPayment`,
    {
      db,
      onCall: (fn) => fn,
      requireRole: async () => {},
      assertOwnerScopeAccess: async () => {},
      nowIso: () => "2026-12-11T16:29:00.000Z",
      generateAndSendPaymentReceiptInternal: async () => ({ ok: true }),
    },
  );
  await run({
    data: { paymentId: "payment-1", chargeId: "charge-1", amountConfirmed },
    auth: { uid: "admin-1", token: { email: "admin@example.test" } },
  });
  return writes.charges;
}

test("a late payment keeps the late fee on the paid charge", async () => {
  const charge = await approve(380482.35, "2026-12-11T10:19:00");
  assert.equal(charge.status, "paid");
  assert.equal(charge.total, 380482.35);
  assert.equal(charge.lateFeeAmount, 3767.15);
  assert.equal(charge.overdueDays, 0);
});

test("an on-time payment records no late fee", async () => {
  const charge = await approve(376715.2, "2026-12-10T18:00:00");
  assert.equal(charge.total, 376715.2);
  assert.equal(charge.lateFeeAmount, 0);
});

test("an on-time rounded payment matches the charge without a late fee", async () => {
  const charge = await approve(376800, "2026-12-05T12:00:00");
  assert.equal(charge.total, 376800);
  assert.equal(charge.lateFeeAmount, 0);
});

test("a confirmed amount below the subtotal keeps the subtotal", async () => {
  const charge = await approve(100000, "2026-12-11T10:19:00");
  assert.equal(charge.total, 376715.2);
  assert.equal(charge.lateFeeAmount, 0);
});
