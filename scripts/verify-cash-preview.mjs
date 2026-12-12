import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const ts = createRequire(new URL("../functions/package.json", import.meta.url))("typescript");
const transpile = (code) =>
  ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function loadPreview() {
  const source = read("functions/src/modules/cashPayments.ts");
  const start = source.indexOf("export function previewCashAmountDue");
  assert.notEqual(start, -1, "previewCashAmountDue must exist in cashPayments.ts");
  const helpers = transpile(
    read("functions/src/lib/chargeState.ts").replace(/^import[\s\S]*?;$/gm, "").replace(/^export /gm, ""),
  );
  const core = transpile(source.slice(start).replace(/^export /gm, ""));
  return vm.runInNewContext(`${helpers}\n${core}\npreviewCashAmountDue`, { HttpsError });
}

const charge = { status: "overdue", subtotal: 1000, total: 1050, dueDate: "2026-12-10", lateFeeDailyRate: 0.01 };

test("the preview returns the backend amount due on the chosen payment date", () => {
  const preview = loadPreview();
  assert.deepEqual({ ...preview(charge, "2026-12-08") }, { expectedAmount: 1000, lateFeeAmount: 0 });
  assert.deepEqual({ ...preview(charge, "2026-12-10") }, { expectedAmount: 1000, lateFeeAmount: 0 });
  assert.deepEqual({ ...preview(charge, "2026-12-12") }, { expectedAmount: 1020, lateFeeAmount: 20 });
  assert.deepEqual({ ...preview({ status: "pending", total: 777 }, "2026-12-12") }, { expectedAmount: 777, lateFeeAmount: 0 });
});

test("the preview refuses a charge that cannot take a cash payment", () => {
  const preview = loadPreview();
  assert.throws(
    () => preview({ ...charge, status: "paid" }, "2026-12-12"),
    (error) => error.code === "failed-precondition",
  );
});

test("previewCashPayment is exported and guarded like registerCashPayment", () => {
  assert.match(read("functions/src/index.ts"), /previewCashPayment/);
  const source = read("functions/src/modules/cashPayments.ts");
  const start = source.indexOf("export const previewCashPayment");
  assert.notEqual(start, -1, "previewCashPayment callable must exist");
  const body = source.slice(start, source.indexOf("\n});", start));
  assert.match(body, /requireRole\(request, \["admin", "superadmin"\]\)/);
  assert.match(body, /assertOwnerScopeAccess\(request, propertyId\)/);
  assert.match(body, /tenantId/);
});

test("registering a cash payment validates with the same preview rule", () => {
  const source = read("functions/src/modules/cashPayments.ts");
  const start = source.indexOf("export async function registerCashPaymentRecord");
  const body = source.slice(start, source.indexOf("\nfunction validateCashPaymentInput", start));
  assert.match(body, /previewCashAmountDue\(/);
});
