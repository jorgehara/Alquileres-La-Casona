// Run with: node --test scripts/verify-security-deposit-registration.mjs
// Transpiles only the deposit module and runs it against an in-memory database:
// no Firebase initialization, credentials or network access.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const require = createRequire(new URL("functions/package.json", root));
const ts = require("typescript");
const source = readFileSync(new URL("functions/src/modules/securityDeposits.ts", root), "utf8")
  .replace(/^import[\s\S]*?;$/gm, "")
  .replace(/^export /gm, "");
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function setup({ pdfFails = false, tenantPropertyId = "property-1" } = {}) {
  const store = new Map();
  let autoId = 0;
  const ref = (name, id) => ({
    id,
    path: `${name}/${id}`,
    get: async () => ({ exists: store.has(`${name}/${id}`), id, data: () => store.get(`${name}/${id}`), get: (k) => store.get(`${name}/${id}`)?.[k] }),
    create: async (value) => {
      if (store.has(`${name}/${id}`)) throw new Error("already exists");
      store.set(`${name}/${id}`, value);
    },
    set: async (value) => store.set(`${name}/${id}`, { ...(store.get(`${name}/${id}`) ?? {}), ...value }),
    delete: async () => { store.delete(`${name}/${id}`); },
  });
  store.set("tenants/tenant-1", { fullName: "Ana Prueba", dni: "30111222", propertyId: tenantPropertyId });
  store.set("properties/property-1", { name: "Departamento 1", transferBlock: "block_1" });
  const db = {
    collection: (name) => ({ doc: (id = `auto-${++autoId}`) => ref(name, id) }),
    runTransaction: async (fn) =>
      fn({
        get: (r) => r.get(),
        create: (r, value) => {
          if (store.has(r.path)) throw new Error("already exists");
          store.set(r.path, value);
        },
      }),
  };
  const saved = [];
  const deleted = [];
  const storage = { bucket: () => ({ name: "bucket-test", file: (path) => ({ save: async (buffer) => { saved.push(path); }, delete: async () => { deleted.push(path); } }) }) };
  class PDFDocument {
    constructor() {
      this.handlers = {};
    }
    on(event, fn) { this.handlers[event] = fn; return this; }
    fontSize() { return this; }
    text() { return this; }
    moveDown() { return this; }
    end() {
      if (pdfFails) return this.handlers.error?.(new Error("pdf failure"));
      this.handlers.data?.(Buffer.from("%PDF"));
      this.handlers.end?.();
      return this;
    }
  }
  const scopeChecks = [];
  const rendered = [];
  const context = vm.createContext({
    db, storage, HttpsError, PDFDocument, createHash, randomBytes, Buffer, Promise, Number, String, Array, Date, Error, console,
    onCall: (fn) => fn,
    requireRole: async () => ({ uid: "admin-1", profile: { email: "admin@example.test" } }),
    assertOwnerScopeAccess: async (_request, propertyId) => { scopeChecks.push(propertyId); },
    resolveOwnerForProperty: async () => ({ id: "enzo", fullName: "Enzo Locador", dni: "44086381", transferBlock: "block_1" }),
    nowIso: () => "2026-12-11T20:00:00.000Z",
    renderSecurityDepositReceipt: async (input) => {
      if (pdfFails) throw new Error("pdf failure");
      rendered.push(input);
      return {
        pdf: Buffer.from("%PDF"),
        verificationCode: "LC-TEST0001",
        verificationUrl: "https://app.example.test/verificar-comprobante.html?code=LC-TEST0001",
      };
    },
  });
  const { registerSecurityDeposit, regenerateSecurityDepositReceipt } = vm.runInContext(`${compiled}\n({ registerSecurityDeposit, regenerateSecurityDepositReceipt })`, context);
  const request = (data) => ({ data, auth: { uid: "admin-1", token: { email: "admin@example.test" } } });
  return { store, saved, deleted, scopeChecks, rendered, run: (data) => registerSecurityDeposit(request(data)), regenerate: (data) => regenerateSecurityDepositReceipt(request(data)) };
}

const base = {
  tenantId: "tenant-1",
  propertyId: "property-1",
  amount: 400000,
  paymentMethod: "efectivo",
  effectiveDate: "2026-12-05",
  note: "Primer ingreso",
  idempotencyKey: "deposit-key-0001",
};

test("registers the deposit once, writes the audit log and generates the receipt", async () => {
  const { store, saved, scopeChecks, run } = setup();
  const result = await run(base);
  assert.equal(result.ok, true);
  assert.equal(result.receiptStatus, "generated");
  assert.deepEqual(scopeChecks, ["property-1"]);
  const deposits = [...store.keys()].filter((k) => k.startsWith("securityDeposits/"));
  assert.equal(deposits.length, 1);
  assert.equal(store.get(deposits[0]).status, "received");
  assert.equal(store.get(deposits[0]).amount, 400000);
  assert.ok([...store.values()].some((v) => v.action === "security_deposit.registered"));
  assert.equal(saved.length, 1);
});

test("the receipt carries owner and tenant data and the fields the security rules need", async () => {
  const { store, run } = setup();
  await run(base);
  const receipt = [...store.entries()].find(([k]) => k.startsWith("rentReceipts/securityDeposit_"))[1];
  assert.equal(receipt.receiptType, "security_deposit");
  assert.match(receipt.receiptNumber, /^DG-20261211-/);
  assert.equal(receipt.ownerId, "enzo");
  assert.equal(receipt.ownerName, "Enzo Locador");
  assert.equal(receipt.ownerDni, "44086381");
  assert.equal(receipt.tenantName, "Ana Prueba");
  assert.equal(receipt.tenantDni, "30111222");
  assert.equal(receipt.apartmentLabel, "Departamento 1");
  assert.equal(receipt.transferBlock, "block_1");
  assert.equal(receipt.amount, 400000);
  assert.equal(receipt.effectivePaidAt, "2026-12-05");
});

test("the deposit receipt is verifiable like a rent receipt: designed PDF, QR and code", async () => {
  const { store, rendered, run } = setup();
  await run(base);
  assert.equal(rendered.length, 1, "the designed receipt renderer must be used");
  assert.equal(rendered[0].receiptNumber.startsWith("DG-20261211-"), true);
  assert.equal(rendered[0].owner.fullName, "Enzo Locador");
  assert.equal(rendered[0].tenant.fullName, "Ana Prueba");
  assert.equal(rendered[0].tenant.dni, "30111222");
  assert.equal(rendered[0].apartmentLabel, "Departamento 1");
  assert.equal(rendered[0].amount, 400000);
  assert.equal(rendered[0].effectivePaidAt, "2026-12-05");
  assert.equal(rendered[0].paymentMethod, "efectivo");
  const receipt = [...store.entries()].find(([k]) => k.startsWith("rentReceipts/securityDeposit_"))[1];
  assert.equal(receipt.verificationCode, "LC-TEST0001");
  assert.match(receipt.verificationUrl, /verificar-comprobante\.html\?code=LC-TEST0001$/);
});

test("regenerating the receipt keeps its number, replaces the PDF and leaves an audit entry", async () => {
  const { store, saved, deleted, scopeChecks, rendered, run, regenerate } = setup();
  const first = await run(base);
  const before = store.get(`rentReceipts/${first.receiptId}`);
  scopeChecks.length = 0;
  const result = await regenerate({ depositId: first.depositId });
  assert.equal(result.ok, true);
  assert.deepEqual(scopeChecks, ["property-1"]);
  const after = store.get(`rentReceipts/${first.receiptId}`);
  assert.equal(after.receiptNumber, before.receiptNumber, "the receipt number must not change");
  assert.equal(rendered.length, 2);
  assert.equal(rendered[1].receiptNumber, before.receiptNumber);
  assert.equal(after.verificationCode, "LC-TEST0001");
  assert.ok(!deleted.includes(after.pdfStoragePath), "the freshly written PDF must never be deleted");
  assert.equal(saved.length, 2);
  const audit = [...store.values()].find((v) => v.action === "security_deposit.receipt_regenerated");
  assert.ok(audit, "audit entry");
  assert.equal(audit.entityId, first.depositId);
  assert.equal(audit.metadata.receiptNumber, before.receiptNumber);
});

test("regenerating an unknown deposit is rejected and nothing changes", async () => {
  const { store, rendered, regenerate } = setup();
  const sizeBefore = store.size;
  await assert.rejects(() => regenerate({ depositId: "nope" }), (e) => e.code === "not-found");
  await assert.rejects(() => regenerate({}), (e) => e.code === "invalid-argument");
  assert.equal(store.size, sizeBefore);
  assert.equal(rendered.length, 0);
});

test("a failed regeneration keeps the previous receipt", async () => {
  const ok = setup();
  const first = await ok.run(base);
  const original = ok.store.get(`rentReceipts/${first.receiptId}`);
  // A harness whose renderer fails, seeded with the receipt that already exists.
  const failing = setup({ pdfFails: true });
  const seeded = failing.store;
  seeded.set(`securityDeposits/dep-1`, { tenantId: "tenant-1", propertyId: "property-1", amount: 400000, paymentMethod: "efectivo", effectiveDate: "2026-12-05", note: "" });
  seeded.set(`rentReceipts/securityDeposit_dep-1`, { ...original });
  await assert.rejects(() => failing.regenerate({ depositId: "dep-1" }));
  assert.equal(JSON.stringify(seeded.get("rentReceipts/securityDeposit_dep-1")), JSON.stringify(original));
});

test("replaying the same key and data does not create a second deposit", async () => {
  const { store, run } = setup();
  const first = await run(base);
  const second = await run(base);
  assert.equal(second.depositId, first.depositId);
  assert.equal(second.receiptStatus, "already_generated");
  assert.equal([...store.keys()].filter((k) => k.startsWith("securityDeposits/")).length, 1);
});

test("the same key with different data is rejected", async () => {
  const { run } = setup();
  await run(base);
  await assert.rejects(run({ ...base, amount: 1 }), (e) => e.code === "already-exists");
});

test("invalid input is rejected and nothing is written", async () => {
  const { store, run } = setup();
  await assert.rejects(run({ ...base, amount: 0 }), (e) => e.code === "invalid-argument");
  await assert.rejects(run({ ...base, effectiveDate: "05/12/2026" }), (e) => e.code === "invalid-argument");
  assert.equal([...store.keys()].filter((k) => k.startsWith("securityDeposits/")).length, 0);
});

test("a tenant that does not belong to the unit is rejected", async () => {
  const { store, run } = setup({ tenantPropertyId: "property-2" });
  await assert.rejects(run(base), (e) => e.code === "failed-precondition");
  assert.equal([...store.keys()].filter((k) => k.startsWith("securityDeposits/")).length, 0);
});

test("a receipt failure keeps the deposit and reports the receipt as pending", async () => {
  const { store, run } = setup({ pdfFails: true });
  const result = await run(base);
  assert.equal(result.ok, true);
  assert.equal(result.receiptStatus, "pending");
  assert.equal([...store.keys()].filter((k) => k.startsWith("securityDeposits/")).length, 1);
  assert.equal([...store.keys()].filter((k) => k.startsWith("rentReceipts/")).length, 0);
});
