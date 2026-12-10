import assert from "node:assert/strict";
import { createRequire } from "node:module";

const requireFromFunctions = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp, getApps } = requireFromFunctions("firebase-admin/app");
const { getAuth } = requireFromFunctions("firebase-admin/auth");
const { getFirestore } = requireFromFunctions("firebase-admin/firestore");

const projectId = process.env.GCLOUD_PROJECT || "";
const expectedProjectId = "demo-alquileres-la-casona";
const localHost = /^(127\.0\.0\.1|localhost):\d+$/;
assert.equal(projectId, expectedProjectId, "D9 demo reset requires GCLOUD_PROJECT=demo-alquileres-la-casona");
const adminUser = { uid: "d9-demo-admin", email: "d9-admin@example.test", password: "D9Demo123!" };
const tenantUser = { uid: "d9-demo-tenant", email: "d9-tenant@example.test", password: "D9Demo123!" };

for (const [name, value] of Object.entries({
  FIRESTORE_EMULATOR_HOST: process.env.FIRESTORE_EMULATOR_HOST,
  FIREBASE_AUTH_EMULATOR_HOST: process.env.FIREBASE_AUTH_EMULATOR_HOST,
  FIREBASE_STORAGE_EMULATOR_HOST: process.env.FIREBASE_STORAGE_EMULATOR_HOST,
})) {
  assert.ok(localHost.test(value || ""), `${name} must point to a local emulator`);
}
if (process.env.FUNCTIONS_EMULATOR_HOST) {
  assert.ok(localHost.test(process.env.FUNCTIONS_EMULATOR_HOST), "FUNCTIONS_EMULATOR_HOST must point to a local emulator when provided");
}
assert.equal(process.env.GCLOUD_PROJECT, expectedProjectId, "GCLOUD_PROJECT must be the demo project");
if (!getApps().length) initializeApp({ projectId, storageBucket: `${projectId}.appspot.com` });
const auth = getAuth();
const db = getFirestore();

for (const collection of ["users", "owners", "properties", "tenants", "contracts", "charges", "payments", "paymentReceipts", "rentReceipts", "securityDeposits", "securityDepositIdempotency", "paymentIdempotency", "auditLogs", "tenantInvitations", "demoScenarios"]) {
  await db.recursiveDelete(db.collection(collection)).catch(() => null);
}
for (const user of [adminUser, tenantUser]) {
  await auth.deleteUser(user.uid).catch(() => null);
  await auth.createUser({ uid: user.uid, email: user.email, password: user.password, emailVerified: true });
}
await auth.setCustomUserClaims(adminUser.uid, { role: "admin", ownerScope: "all" });
await auth.setCustomUserClaims(tenantUser.uid, { role: "tenant", tenantId: "d9-demo-tenant" });
await db.doc(`users/${adminUser.uid}`).set({ role: "admin", ownerScope: "all", status: "active", email: adminUser.email, displayName: "Administrador Demo D9" });
await db.doc(`users/${tenantUser.uid}`).set({ role: "tenant", tenantId: "d9-demo-tenant", status: "active", email: tenantUser.email, displayName: "Inquilino Demo D9" });
await db.doc("owners/d9-demo-owner").set({ fullName: "Propietario Sintético D9", email: "owner@example.test" });
await db.doc("tenantBankAccounts/enzo").set({ holderName: "Cuenta Demo Enzo", alias: "DEMO.ENCAS", cbu: "0000000000000000000000", dni: "00000000", email: "demo@example.test", phone: "" });
await db.doc("properties/d9-demo-unit").set({ ownerId: "d9-demo-owner", ownerScope: "enzo", name: "Departamento Demo D9", unitCode: "D9-1", unitType: "Departamento", status: "active", currentTenantId: "d9-demo-tenant" });
await db.doc("tenants/d9-demo-tenant").set({ fullName: "Inquilino Sintético D9", email: tenantUser.email, propertyId: "d9-demo-unit", status: "active", invitationStatus: "claimed", baseRent: 376715.2, contractStartDate: "2026-01-01", contractEndDate: "2027-12-31" });
await db.doc(`tenantInvitations/${tenantUser.email}`).set({ tenantId: "d9-demo-tenant", email: tenantUser.email, status: "claimed", userId: tenantUser.uid });
await db.doc("contracts/d9-demo-contract").set({ tenantId: "d9-demo-tenant", propertyId: "d9-demo-unit", status: "active", startDate: "2026-01-01", endDate: "2027-12-31" });
const currentPeriod = getBuenosAiresPeriod(new Date());
const previousPeriod = shiftPeriod(currentPeriod, -1);
const currentDueDate = `${currentPeriod}-10`;
const previousDueDate = `${previousPeriod}-10`;
await db.doc("charges/d9-demo-current").set({ tenantId: "d9-demo-tenant", propertyId: "d9-demo-unit", period: currentPeriod, subtotal: 376715.2, total: 376715.2, amount: 376715.2, status: "pending", dueDate: currentDueDate, items: [{ key: "rent", label: "Alquiler", amount: 376715.2 }] });
await db.doc("charges/d9-demo-historical").set({ tenantId: "d9-demo-tenant", propertyId: "d9-demo-unit", period: previousPeriod, subtotal: 376715.2, total: 376715.2, amount: 376715.2, status: "overdue", dueDate: previousDueDate, items: [{ key: "rent", label: "Alquiler", amount: 376715.2 }] });
await db.doc("demoScenarios/d9-january-2027").set({ tenantId: "d9-demo-tenant", propertyId: "d9-demo-unit", period: "2027-01", purpose: "RF-02 year-boundary scenario only", syntheticOnly: true });
console.log(JSON.stringify({ projectId, syntheticOnly: true, currentPeriod, previousPeriod, januaryScenario: "demoScenarios/d9-january-2027", admin: adminUser, tenant: tenantUser, propertyId: "d9-demo-unit", currentChargeId: "d9-demo-current", historicalChargeId: "d9-demo-historical" }, null, 2));

function getBuenosAiresPeriod(date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit" }).format(date);
}

function shiftPeriod(period, offset) {
  const [year, month] = period.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + offset, 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}`;
}
