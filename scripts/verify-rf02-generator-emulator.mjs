import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
const req = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp, getApps } = req("firebase-admin/app");
const { getAuth } = req("firebase-admin/auth");
const { getFirestore } = req("firebase-admin/firestore");
const projectId = "demo-alquileres-la-casona";
const fn = "127.0.0.1:5001";
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const reportPath = "docs/newversion/evidence/d8-rf02-generator.json";
const admin = { uid: "d8-rf02-admin", email: "d8-rf02-admin@example.test", password: "D8Local123!" };
if (!getApps().length) initializeApp({ projectId });
const auth = getAuth();
const db = getFirestore();
const results = [];
await seed();
const token = await signIn();
await runPeriod("2026-12-01T12:00:00Z", "2026-12");
await runPeriod("2027-01-01T12:00:00Z", "2027-01");
await verifyHistoricalLatePayment();
await writeReport();
console.table(results);
assert.equal(results.filter((x) => !x.ok).length, 0);
console.log(`RF-02 generator integration passed; report: ${reportPath}`);

async function seed() {
  for (const name of ["users", "tenants", "properties", "charges", "settings"]) await db.recursiveDelete(db.collection(name)).catch(() => null);
  await auth.deleteUser(admin.uid).catch(() => null);
  await auth.createUser({ uid: admin.uid, email: admin.email, password: admin.password, emailVerified: true });
  await auth.setCustomUserClaims(admin.uid, { role: "admin", ownerScope: "all" });
  await db.doc(`users/${admin.uid}`).set({ role: "admin", ownerScope: "all", status: "active", email: admin.email });
  await db.doc("settings/general").set({ dueDayOfMonth: 10, lateFeeDailyRate: 0.001, morosoAfterDays: 15, defaultNotificationChannel: "email", autoNotifyNewCharge: false, autoNotifyOverdue: false });
  await db.doc("properties/d8-unit-a").set({ unitCode: "A", unitType: "department", expenses: 0 });
  await db.doc("properties/d8-unit-b").set({ unitCode: "B", unitType: "department", expenses: 0 });
  await db.doc("properties/d8-unit-c").set({ unitCode: "C", unitType: "department", expenses: 0 });
  await db.doc("tenants/d8-active").set({ status: "active", propertyId: "d8-unit-a", fullName: "RF02 Active", baseRent: 376715.2, contractStartDate: "2026-01-01", contractEndDate: "2027-12-31" });
  await db.doc("tenants/d8-ended").set({ status: "active", propertyId: "d8-unit-b", fullName: "RF02 Ended", baseRent: 376715.2, contractStartDate: "2026-01-01", contractEndDate: "2026-12-31" });
  await db.doc("tenants/d8-jan-start").set({ status: "active", propertyId: "d8-unit-c", fullName: "RF02 January", baseRent: 400000, contractStartDate: "2027-01-01", contractEndDate: "2027-12-31" });
}
async function runPeriod(asOfDate, period) {
  const first = await call("generateMonthlyCharges", { asOfDate });
  assert.equal(first.result?.ok, true, JSON.stringify(first));
  const concurrent = await Promise.all(Array.from({ length: 3 }, () => call("generateMonthlyCharges", { asOfDate })));
  const rows = await db.collection("charges").where("period", "==", period).get();
  const ids = rows.docs.map((d) => d.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(rows.docs.filter((d) => d.get("tenantId") === "d8-active").length, 1);
  if (period === "2026-12") {
    assert.equal(rows.docs.filter((d) => d.get("tenantId") === "d8-ended").length, 1);
    assert.equal(rows.docs.filter((d) => d.get("tenantId") === "d8-jan-start").length, 0);
  } else {
    assert.equal(rows.docs.filter((d) => d.get("tenantId") === "d8-ended").length, 0);
    assert.equal(rows.docs.filter((d) => d.get("tenantId") === "d8-jan-start").length, 1);
    const december = await db.collection("charges").where("period", "==", "2026-12").get();
    assert.equal(december.docs.some((d) => d.get("tenantId") === "d8-active"), true);
  }
  results.push({ name: `${period} generation, boundary, repeat, concurrency`, ok: true, concurrent: concurrent.length, count: rows.size });
}
async function verifyHistoricalLatePayment() {
  const ref = db.collection("charges").doc("d8-late-2026-11");
  await ref.set({ tenantId: "d8-active", propertyId: "d8-unit-a", period: "2026-11", subtotal: 100, total: 100, lateFeeAmount: 0, lateFeeDailyRate: 0.001, overdueDays: 0, dueDate: "2026-11-10", status: "pending", items: [{ key: "rent", label: "Alquiler", amount: 100 }] });
  const before = (await ref.get()).data();
  await call("generateMonthlyCharges", { asOfDate: "2027-01-01T12:00:00Z" });
  const after = (await ref.get()).data();
  assert.equal(after.period, before.period);
  assert.equal(after.dueDate, before.dueDate);
  results.push({ name: "historical late period preserved", ok: true });
}
async function call(name, data) { const response = await fetch(`http://${fn}/${projectId}/us-central1/${name}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ data }) }); return { response, ...(await response.json()) }; }
async function signIn() { const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: admin.email, password: admin.password, returnSecureToken: true }) }); const data = await response.json(); assert.ok(response.ok && data.idToken, JSON.stringify(data)); return data.idToken; }
async function writeReport() { await mkdir("docs/newversion/evidence", { recursive: true }); await writeFile(reportPath, JSON.stringify({ generatedAt: new Date().toISOString(), projectId, syntheticFixturesOnly: true, results }, null, 2)); }
