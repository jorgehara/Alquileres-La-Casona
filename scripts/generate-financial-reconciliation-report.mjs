import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import assert from "node:assert/strict";

const requireFromFunctions = createRequire(new URL("../functions/package.json", import.meta.url));
const { initializeApp, getApps } = requireFromFunctions("firebase-admin/app");
const { getFirestore } = requireFromFunctions("firebase-admin/firestore");

const projectId = process.env.GCLOUD_PROJECT || "";
assert.equal(projectId, "demo-alquileres-la-casona", "Report requires the demo project");
for (const name of ["FIRESTORE_EMULATOR_HOST", "FIREBASE_AUTH_EMULATOR_HOST", "FIREBASE_STORAGE_EMULATOR_HOST"]) {
  assert.match(process.env[name] || "", /^(127\.0\.0\.1|localhost):\d+$/, `${name} must point to a local emulator`);
}
if (!getApps().length) initializeApp({ projectId });
const db = getFirestore();

const [paymentsSnapshot, depositsSnapshot, tenantsSnapshot, chargesSnapshot] = await Promise.all([
  db.collection("payments").get(),
  db.collection("securityDeposits").get(),
  db.collection("tenants").get(),
  db.collection("charges").get(),
]);
const tenants = new Map(tenantsSnapshot.docs.map((doc) => [doc.id, doc.data() ?? {}]));
const charges = new Map(chargesSnapshot.docs.map((doc) => [doc.id, doc.data() ?? {}]));
const payments = paymentsSnapshot.docs.map((doc) => {
  const value = doc.data() ?? {};
  const charge = charges.get(String(value.chargeId ?? "")) ?? {};
  const tenant = tenants.get(String(value.tenantId ?? "")) ?? {};
  return {
    paymentId: doc.id,
    tenantId: String(value.tenantId ?? ""),
    tenantName: String(tenant.fullName ?? ""),
    chargeId: String(value.chargeId ?? ""),
    period: String(charge.period ?? ""),
    method: String(value.method ?? ""),
    concept: String(value.concept ?? "rent"),
    status: String(value.status ?? ""),
    amount: Number(value.amountConfirmed ?? value.amountReported ?? 0),
    effectivePaidAt: String(value.effectivePaidAt ?? ""),
    financialSyncStatus: String(value.financialSyncStatus ?? ""),
    financialTransactionId: String(value.financialTransactionId ?? ""),
  };
});
const deposits = depositsSnapshot.docs.map((doc) => {
  const value = doc.data() ?? {};
  const tenant = tenants.get(String(value.tenantId ?? "")) ?? {};
  return {
    depositId: doc.id,
    tenantId: String(value.tenantId ?? ""),
    tenantName: String(tenant.fullName ?? ""),
    propertyId: String(value.propertyId ?? ""),
    concept: "security_deposit",
    paymentMethod: String(value.paymentMethod ?? ""),
    status: String(value.status ?? ""),
    amount: Number(value.amount ?? 0),
    effectiveDate: String(value.effectiveDate ?? ""),
    financialSyncStatus: "not_rent_income",
  };
});
const report = {
  generatedAt: new Date().toISOString(),
  projectId,
  syntheticOnly: true,
  policy: { cashRent: "manual_reconciliation_until_receiver_contract_confirmed", deposits: "separate_non_rent_concept" },
  cashRent: payments.filter((item) => item.method === "cash"),
  otherPayments: payments.filter((item) => item.method !== "cash"),
  deposits,
  counts: { payments: payments.length, cashRent: payments.filter((item) => item.method === "cash").length, deposits: deposits.length },
};
await mkdir("docs/newversion/evidence", { recursive: true });
await writeFile("docs/newversion/evidence/d11-financial-reconciliation.json", `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ ok: true, output: "docs/newversion/evidence/d11-financial-reconciliation.json", counts: report.counts, syntheticOnly: true }, null, 2));
