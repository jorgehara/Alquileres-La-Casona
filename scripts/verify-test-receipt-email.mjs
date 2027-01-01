// Run with: node --test scripts/verify-test-receipt-email.mjs
// An admin can send a sample receipt (made-up data) to one mail address to check SMTP delivery.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8").replace(/\r\n/g, "\n");
const ts = createRequire(new URL("functions/package.json", root))("typescript");

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function load({ sample = async () => ({ ok: true, errorMessage: "" }), roles } = {}) {
  const source = read("functions/src/modules/testReceiptEmail.ts")
    .replace(/^import[\s\S]*?;$/gm, "")
    .replace(/^export /gm, "");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const calls = [];
  const context = vm.createContext({
    HttpsError, String, RegExp, console,
    onCall: (fn) => fn,
    requireRole: async (_request, allowed) => { roles?.push(allowed); return { role: "admin" }; },
    sendSampleReceiptEmail: async (recipient) => { calls.push(recipient); return sample(recipient); },
  });
  const api = vm.runInContext(`${compiled}\n({ sendTestReceiptEmail, normalizeTestReceiptRecipient })`, context);
  return { api, calls };
}

const request = (email) => ({ data: { email }, auth: { uid: "admin-1", token: { email: "admin@example.test" } } });

test("a valid address is trimmed and lower-cased before sending", async () => {
  const { api, calls } = load();
  const result = await api.sendTestReceiptEmail(request("  Jorge.Test@Example.COM "));
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["jorge.test@example.com"]);
});

test("empty, malformed and multiple addresses are rejected and nothing is sent", async () => {
  for (const bad of ["", "   ", "sin-arroba", "a@b", "uno@example.com,dos@example.com", "uno@example.com dos@example.com", undefined]) {
    const { api, calls } = load();
    await assert.rejects(() => api.sendTestReceiptEmail(request(bad)), (e) => e.code === "invalid-argument", String(bad));
    assert.equal(calls.length, 0, String(bad));
  }
});

test("only administrators can use it", async () => {
  const roles = [];
  const { api } = load({ roles });
  await api.sendTestReceiptEmail(request("jorge@example.com"));
  assert.equal(JSON.stringify(roles[0]), JSON.stringify(["admin", "superadmin"]));
});

test("a delivery failure is reported with its reason instead of pretending success", async () => {
  const { api } = load({ sample: async () => ({ ok: false, errorMessage: "Falta configurar SMTP para el envio de comprobantes." }) });
  const result = await api.sendTestReceiptEmail(request("jorge@example.com"));
  assert.equal(result.ok, false);
  assert.match(result.message, /Falta configurar SMTP/);
});

test("the callable is exported from the functions index", () => {
  assert.match(read("functions/src/index.ts"), /sendTestReceiptEmail[\s\S]*modules\/testReceiptEmail\.js/);
});

test("the sample receipt uses made-up data only and marks the mail as a test", () => {
  const source = read("functions/src/modules/receipts.ts");
  const start = source.indexOf("export async function sendSampleReceiptEmail");
  assert.notEqual(start, -1);
  const body = source.slice(start, source.indexOf("\n}\n", start));
  assert.match(body, /PRUEBA/);
  assert.doesNotMatch(body, /db\.collection|storage\.bucket/, "must not read or write real data");
});
