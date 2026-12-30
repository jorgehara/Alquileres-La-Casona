import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const ts = createRequire(
  new URL("../functions/package.json", import.meta.url),
)("typescript");

function loadCore(dependencies) {
  const source = read("functions/src/modules/cashPayments.ts");
  const start = source.indexOf(
    "export async function registerCashPaymentRecord",
  );
  const end = source.length;
  assert.notEqual(start, -1, "cash payment core must exist");
  const compiled = ts.transpileModule(
    source.slice(start, end).replace(/^export /gm, ""),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const helpers = ts.transpileModule(
    read("functions/src/lib/chargeState.ts")
      .replace(/^import[\s\S]*?;$/gm, "")
      .replace(/^export /gm, ""),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  return vm.runInNewContext(
    `${helpers}\n${compiled}\nregisterCashPaymentRecord`,
    dependencies,
  );
}

function fixture({
  chargeStatus = "pending",
  existingIdempotency = null,
  receiptFailure = false,
  chargeOverrides = {},
} = {}) {
  const calls = [];
  let paymentSequence = 0;
  const charge = {
    id: "charge-1",
    tenantId: "tenant-1",
    propertyId: "property-1",
    period: "2026-12",
    total: 1000,
    status: chargeStatus,
    ...chargeOverrides,
  };
  const idempotency = existingIdempotency;
  const docs = new Map();
  const refs = {
    charge: { path: "charges/charge-1", kind: "charge" },
    idempotency: { path: "paymentIdempotency/key-1", kind: "idempotency" },
  };
  const db = {
    collection(name) {
      return {
        where(field, operator, value) {
          assert.equal(name, "payments");
          assert.equal(field, "chargeId");
          assert.equal(operator, "==");
          assert.equal(value, "charge-1");
          return { kind: "payment-query" };
        },
        doc(id) {
          if (name === "charges") return refs.charge;
          if (name === "paymentIdempotency") return refs.idempotency;
          if (name === "payments") {
            const paymentId = id || `cash-payment-${++paymentSequence}`;
            return {
              path: `payments/${paymentId}`,
              kind: "payment",
              id: paymentId,
            };
          }
          if (name === "auditLogs") {
            const auditId = id || "audit-1";
            return { path: `auditLogs/${auditId}`, kind: "audit", id: auditId };
          }
          throw new Error(`Unexpected collection: ${name}`);
        },
      };
    },
    async runTransaction(callback) {
      const tx = {
        async get(ref) {
          calls.push(["get", ref.path ?? ref.kind]);
          if (ref.kind === "payment-query") return { docs: [] };
          if (ref.kind === "charge")
            return { exists: true, id: ref.id, data: () => charge };
          if (ref.kind === "idempotency") {
            return idempotency
              ? { exists: true, id: "key-1", data: () => idempotency }
              : { exists: false, id: "key-1", data: () => undefined };
          }
          return { exists: false, data: () => undefined };
        },
        create(ref, data) {
          calls.push(["create", ref.path, data]);
          docs.set(ref.path, data);
        },
        update(ref, data) {
          calls.push(["update", ref.path, data]);
          Object.assign(charge, data);
        },
      };
      return callback(tx);
    },
  };
  class HttpsError extends Error {
    constructor(code, message) {
      super(message);
      this.code = code;
    }
  }
  return {
    calls,
    charge,
    docs,
    dependencies: {
      db,
      HttpsError,
      nowIso: () => "2026-12-10T15:00:00.000Z",
      generateReceipt: async (paymentId) => {
        if (receiptFailure) throw new Error("receipt provider unavailable");
        return { ok: true, receiptId: `payment_${paymentId}` };
      },
    },
  };
}

const request = {
  tenantId: "tenant-1",
  chargeId: "charge-1",
  amount: 1000,
  effectivePaidAt: "2026-12-10",
  idempotencyKey: "key-1",
  actorUid: "admin-1",
  actorEmail: "admin@example.test",
};

test("registers a full cash payment transactionally and generates a receipt", async () => {
  const fixtureData = fixture();
  const fn = loadCore(fixtureData.dependencies);
  const result = await fn(request, fixtureData.dependencies);
  assert.equal(result.ok, true);
  assert.equal(result.status, "approved");
  assert.equal(result.receiptStatus, "generated");
  assert.equal(fixtureData.charge.status, "paid");
  const paymentCreate = fixtureData.calls.find(
    ([kind, path]) => kind === "create" && String(path).startsWith("payments/"),
  );
  assert.equal(paymentCreate?.[2]?.method, "cash");
  assert.equal(paymentCreate?.[2]?.origin, "administrative");
  assert.ok(
    fixtureData.calls.some(
      ([kind, path]) =>
        kind === "create" && String(path).startsWith("auditLogs/"),
    ),
  );
  assert.ok(fixtureData.calls.some(([kind]) => kind === "create"));
  assert.ok(fixtureData.calls.some(([kind]) => kind === "update"));
});

test("stores the chosen payment channel but keeps the cash method for coordination", async () => {
  const fixtureData = fixture();
  const fn = loadCore(fixtureData.dependencies);
  await fn({ ...request, paymentChannel: "transfer" }, fixtureData.dependencies);
  const payment = fixtureData.calls.find(([kind, path]) => kind === "create" && String(path).startsWith("payments/"))[2];
  assert.equal(payment.method, "cash");
  assert.equal(payment.paymentChannel, "transfer");
});

test("a missing payment channel defaults to cash", async () => {
  const fixtureData = fixture();
  const fn = loadCore(fixtureData.dependencies);
  await fn(request, fixtureData.dependencies);
  const payment = fixtureData.calls.find(([kind, path]) => kind === "create" && String(path).startsWith("payments/"))[2];
  assert.equal(payment.paymentChannel, "cash");
});

test("an unknown payment channel is rejected and nothing is saved", async () => {
  const fixtureData = fixture();
  const fn = loadCore(fixtureData.dependencies);
  await assert.rejects(fn({ ...request, paymentChannel: "bitcoin" }, fixtureData.dependencies), { code: "invalid-argument" });
  assert.ok(!fixtureData.calls.some(([kind]) => kind === "create"));
});

test("receipts show the payment channel instead of the internal method", () => {
  const receipts = read("functions/src/modules/receipts.ts");
  assert.equal((receipts.match(/payment\.paymentChannel/g) ?? []).length, 2);
});

test("rejects an already paid charge", async () => {
  const fixtureData = fixture({ chargeStatus: "paid" });
  const fn = loadCore(fixtureData.dependencies);
  await assert.rejects(fn(request, fixtureData.dependencies), {
    code: "failed-precondition",
  });
});

test("rejects an amount that does not equal the charge total", async () => {
  const fixtureData = fixture();
  const fn = loadCore(fixtureData.dependencies);
  await assert.rejects(
    fn({ ...request, amount: 999 }, fixtureData.dependencies),
    { code: "failed-precondition" },
  );
});

test("keeps the payment committed when receipt generation fails and supports recovery", async () => {
  const failedFixture = fixture({ receiptFailure: true });
  const failedFn = loadCore(failedFixture.dependencies);
  const failed = await failedFn(request, failedFixture.dependencies);
  assert.equal(failed.receiptStatus, "pending");
  assert.equal(failed.receiptError, "No se pudo generar el recibo.");
  assert.equal(failedFixture.charge.status, "paid");

  const recoveryFixture = fixture({
    existingIdempotency: {
      fingerprint: "tenant-1|charge-1|1000.00|2026-12-10",
      paymentId: "cash-payment-recovered",
      status: "approved",
    },
  });
  const recovered = await loadCore(recoveryFixture.dependencies)(
    request,
    recoveryFixture.dependencies,
  );
  assert.equal(recovered.replayed, true);
  assert.equal(recovered.receiptStatus, "generated");
  assert.equal(recovered.receiptId, "payment_cash-payment-recovered");
});

test("replays the prior result for the same idempotency key", async () => {
  const fixtureData = fixture({
    existingIdempotency: {
      fingerprint: "tenant-1|charge-1|1000.00|2026-12-10",
      paymentId: "cash-payment-existing",
      status: "approved",
      receiptStatus: "generated",
    },
  });
  const fn = loadCore(fixtureData.dependencies);
  const result = await fn(request, fixtureData.dependencies);
  assert.equal(result.paymentId, "cash-payment-existing");
  assert.equal(result.replayed, true);
  assert.equal(
    fixtureData.calls.filter(([kind]) => kind === "create").length,
    0,
  );
});

test("rejects reuse of an idempotency key with different content", async () => {
  const fixtureData = fixture({
    existingIdempotency: {
      fingerprint: "tenant-1|charge-1|900|2026-12-10",
      paymentId: "cash-payment-existing",
      status: "approved",
    },
  });
  const fn = loadCore(fixtureData.dependencies);
  await assert.rejects(fn(request, fixtureData.dependencies), {
    code: "already-exists",
  });
});

test("coordinates cash registration with existing transfer or contingency payments", () => {
  const source = read("functions/src/modules/cashPayments.ts");
  assert.match(source, /method:\s*["']cash["']/);
  assert.match(source, /paymentIdempotency/);
  assert.match(source, /paymentQuery[\s\S]*transaction\.get\(paymentQuery\)/);
  assert.match(source, /transfer|contingency/i);
  assert.doesNotMatch(source, /mercadopago/i);
});

test("keeps receipt recovery deterministic and external finance blocked for cash", () => {
  const receipts = read("functions/src/modules/receipts.ts");
  const finance = read("functions/src/financialSync.ts");
  assert.match(receipts, /doc\(`payment_\$\{paymentId\}`\)/);
  assert.match(receipts, /existingReceipt\s*&&\s*!mode\.regenerate/);
  assert.match(finance, /payment\.method.*cash/);
  assert.match(finance, /no se sincronizan/i);
});

// Late fee: the exigible amount is the one due on the effective payment date,
// not the amount the charge accrued while the cash payment waited for approval.
const lateCharge = {
  subtotal: 1000,
  total: 1050,
  lateFeeAmount: 50,
  lateFeeDailyRate: 0.01,
  dueDate: "2026-12-10",
  status: "overdue",
};

test("a cash payment made on time waives the fee accrued while waiting for approval", async () => {
  const fixtureData = fixture({ chargeOverrides: lateCharge });
  const fn = loadCore(fixtureData.dependencies);
  const result = await fn({ ...request, amount: 1000, effectivePaidAt: "2026-12-08" }, fixtureData.dependencies);
  assert.equal(result.ok, true);
  assert.equal(fixtureData.charge.status, "paid");
  assert.equal(fixtureData.charge.total, 1000);
  assert.equal(fixtureData.charge.lateFeeAmount, 0);
});

test("a cash payment made on time rejects the amount inflated by the accrued fee", async () => {
  const fixtureData = fixture({ chargeOverrides: lateCharge });
  const fn = loadCore(fixtureData.dependencies);
  await assert.rejects(
    fn({ ...request, amount: 1050, effectivePaidAt: "2026-12-08" }, fixtureData.dependencies),
    { code: "failed-precondition" },
  );
});

test("a late cash payment keeps the fee up to the payment date and the charge matches the payment", async () => {
  const fixtureData = fixture({ chargeOverrides: lateCharge });
  const fn = loadCore(fixtureData.dependencies);
  const result = await fn({ ...request, amount: 1020, effectivePaidAt: "2026-12-12" }, fixtureData.dependencies);
  assert.equal(result.ok, true);
  assert.equal(fixtureData.charge.total, 1020);
  assert.equal(fixtureData.charge.lateFeeAmount, 20);
  const payment = [...fixtureData.docs.values()].find((d) => d.method === "cash");
  assert.equal(payment.amountConfirmed, 1020);
});
