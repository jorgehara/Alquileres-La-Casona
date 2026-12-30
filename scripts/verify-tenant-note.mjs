import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const ts = createRequire(new URL("../functions/package.json", import.meta.url))("typescript");

class HttpsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function loadModule() {
  const source = read("functions/src/modules/tenantNotes.ts")
    .replace(/^import[\s\S]*?;$/gm, "")
    .replace(/^export const saveTenantAdminNote[\s\S]*$/m, "")
    .replace(/^export /gm, "");
  const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return vm.runInNewContext(
    `${compiled}\n({ normalizeTenantAdminNote, saveTenantAdminNoteRecord, attachAdminNotes })`,
    { HttpsError },
  );
}

function fakeDb(tenant = { propertyId: "p1" }) {
  const writes = [];
  return {
    writes,
    db: {
      collection(name) {
        return {
          doc(id) {
            return {
              path: `${name}/${id}`,
              async get() {
                return name === "tenants" && tenant ? { exists: true, data: () => tenant } : { exists: false, data: () => undefined };
              },
              async set(data, options) {
                writes.push({ path: `${name}/${id}`, data, options });
              },
            };
          },
        };
      },
    },
  };
}

const actor = { uid: "admin-1", email: "admin@example.test" };

test("saves a trimmed note in the admin-only collection, never on the tenant document", async () => {
  const { saveTenantAdminNoteRecord } = loadModule();
  const { db, writes } = fakeDb();
  const result = await saveTenantAdminNoteRecord(
    { tenantId: "t1", note: "  Pagó diciembre el 30/11  ", actor },
    { db, nowIso: () => "2026-12-30T12:00:00.000Z", assertScope: async () => {} },
  );
  assert.equal(result.ok, true);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].path, "tenantNotes/t1");
  assert.equal(writes[0].data.note, "Pagó diciembre el 30/11");
  assert.equal(writes[0].data.updatedBy, "admin-1");
  assert.equal(writes[0].data.updatedAt, "2026-12-30T12:00:00.000Z");
});

test("an empty note clears it", async () => {
  const { saveTenantAdminNoteRecord } = loadModule();
  const { db, writes } = fakeDb();
  await saveTenantAdminNoteRecord({ tenantId: "t1", note: "   ", actor }, { db, nowIso: () => "x", assertScope: async () => {} });
  assert.equal(writes[0].data.note, "");
});

test("rejects a note over 2000 characters and saves nothing", async () => {
  const { saveTenantAdminNoteRecord } = loadModule();
  const { db, writes } = fakeDb();
  await assert.rejects(
    saveTenantAdminNoteRecord({ tenantId: "t1", note: "a".repeat(2001), actor }, { db, nowIso: () => "x", assertScope: async () => {} }),
    { code: "invalid-argument" },
  );
  assert.equal(writes.length, 0);
});

test("rejects a missing tenant and checks the owner scope of the unit", async () => {
  const { saveTenantAdminNoteRecord } = loadModule();
  const missing = fakeDb(null);
  await assert.rejects(
    saveTenantAdminNoteRecord({ tenantId: "nope", note: "x", actor }, { db: missing.db, nowIso: () => "x", assertScope: async () => {} }),
    { code: "not-found" },
  );
  const seen = [];
  const ok = fakeDb({ propertyId: "p9" });
  await saveTenantAdminNoteRecord({ tenantId: "t1", note: "x", actor }, { db: ok.db, nowIso: () => "x", assertScope: async (id) => seen.push(id) });
  assert.deepEqual(seen, ["p9"]);
});

test("attaches each note to its tenant for the admin dataset", () => {
  const { attachAdminNotes } = loadModule();
  const tenants = [{ id: "t1", fullName: "A" }, { id: "t2", fullName: "B" }];
  const result = attachAdminNotes(tenants, [{ id: "t1", note: "hola" }]);
  assert.equal(result[0].adminNote, "hola");
  assert.equal(result[1].adminNote, "");
});

test("the callable is exported, the dataset reads the notes and rules keep them admin-only", () => {
  assert.match(read("functions/src/index.ts"), /saveTenantAdminNote/);
  assert.match(read("functions/src/modules/adminData.ts"), /tenantNotes/);
  const rules = read("firestore.rules");
  assert.doesNotMatch(rules, /match \/tenantNotes/);
});

test("the tenant detail shows a note box and a save button wired to the callable", () => {
  const app = read("public/app.js");
  assert.match(app, /data-tenant-note-input/);
  assert.match(app, /data-save-tenant-note/);
  assert.match(app, /httpsCallable\(functions, "saveTenantAdminNote"\)|callWithClaimsRefreshRetry\("saveTenantAdminNote"/);
});
