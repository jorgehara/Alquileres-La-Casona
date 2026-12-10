import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { execFile as execFileCallback } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const requireFromFunctions = createRequire(
  new URL("../functions/package.json", import.meta.url),
);
const { initializeApp, getApps } = requireFromFunctions("firebase-admin/app");
const { getAuth } = requireFromFunctions("firebase-admin/auth");
const { getFirestore } = requireFromFunctions("firebase-admin/firestore");
const { getStorage } = requireFromFunctions("firebase-admin/storage");

const projectId = process.env.GCLOUD_PROJECT || "demo-alquileres-la-casona";
const functionHost = process.env.FUNCTIONS_EMULATOR_HOST || "127.0.0.1:5001";
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || "127.0.0.1:9099";
const storageHost =
  process.env.FIREBASE_STORAGE_EMULATOR_HOST || "127.0.0.1:9199";
const artifactDir = "docs/newversion/evidence/d7-direct-emulator";
const adminUser = {
  uid: "d7-admin",
  email: "d7-admin@example.test",
  password: "D7Local123!",
};
const tenantUser = {
  uid: "d7-tenant",
  email: "d7-tenant@example.test",
  password: "D7Local123!",
};
const execFile = promisify(execFileCallback);
const checks = [];

assertLocalOnly();
if (!getApps().length)
  initializeApp({ projectId, storageBucket: `${projectId}.appspot.com` });
const auth = getAuth();
const db = getFirestore();
const storage = getStorage();

await seedFixtures();
await testSecurityDeposit();
await testCashPayment();
await testMethodOrdering();
await writeReport();

const failures = checks.filter((x) => !x.ok);
console.table(checks);
if (failures.length)
  throw new Error(
    `D7 direct emulator verification failed: ${failures.map((x) => x.name).join(", ")}`,
  );
console.log(
  `D7 direct emulator verification passed; artifacts: ${artifactDir}/report.json, ${artifactDir}/report.md`,
);

function assertLocalOnly() {
  for (const [name, value] of [
    ["FUNCTIONS_EMULATOR_HOST", functionHost],
    ["FIREBASE_AUTH_EMULATOR_HOST", authHost],
    ["FIREBASE_STORAGE_EMULATOR_HOST", storageHost],
  ]) {
    assert.match(
      value,
      /^(127\.0\.0\.1|localhost):\d+$/,
      `${name} must be local`,
    );
  }
  assert.ok(
    process.env.FIRESTORE_EMULATOR_HOST,
    "FIRESTORE_EMULATOR_HOST is required",
  );
  assert.equal(
    process.env.FIREBASE_AUTH_EMULATOR_HOST?.split(":")[0] ?? "",
    authHost.split(":")[0],
  );
}

async function seedFixtures() {
  for (const name of [
    "properties",
    "owners",
    "tenants",
    "contracts",
    "charges",
    "payments",
    "paymentReceipts",
    "rentReceipts",
    "securityDeposits",
    "securityDepositIdempotency",
    "paymentIdempotency",
    "auditLogs",
  ]) {
    await db.recursiveDelete(db.collection(name)).catch(() => null);
  }
  for (const user of [adminUser, tenantUser]) {
    await auth.deleteUser(user.uid).catch(() => null);
    await auth.createUser({
      uid: user.uid,
      email: user.email,
      password: user.password,
      emailVerified: true,
    });
  }
  await auth.setCustomUserClaims(adminUser.uid, {
    role: "admin",
    ownerScope: "all",
  });
  await auth.setCustomUserClaims(tenantUser.uid, {
    role: "tenant",
    tenantId: "d7-tenant",
  });
  await db
    .doc(`users/${adminUser.uid}`)
    .set({
      role: "admin",
      ownerScope: "all",
      status: "active",
      email: adminUser.email,
    });
  await db
    .doc(`users/${tenantUser.uid}`)
    .set({
      role: "tenant",
      tenantId: "d7-tenant",
      status: "active",
      email: tenantUser.email,
    });
  await db
    .doc("owners/d7-owner")
    .set({
      fullName: "Synthetic Owner",
      dni: "20000001",
      email: "owner@example.test",
    });
  await db
    .doc("properties/d7-property")
    .set({
      ownerId: "d7-owner",
      ownerScope: "all",
      ownerName: "Synthetic Owner",
      name: "Synthetic Unit",
      unitCode: "D7",
      status: "active",
    });
  await db
    .doc("tenants/d7-tenant")
    .set({
      fullName: "Synthetic Tenant",
      dni: "30000001",
      email: tenantUser.email,
      propertyId: "d7-property",
      status: "active",
    });
  await db
    .doc("contracts/d7-contract")
    .set({
      tenantId: "d7-tenant",
      propertyId: "d7-property",
      status: "active",
      startDate: "2026-01-01",
    });
  await db
    .doc("charges/d7-deposit-rent")
    .set({
      tenantId: "d7-tenant",
      propertyId: "d7-property",
      period: "2026-12",
      subtotal: 1000,
      total: 1000,
      amount: 1000,
      status: "pending",
      dueDate: "2026-12-10",
    });
  record("synthetic auth/owner/property/tenant/contract/charge seed", true);
}

async function testSecurityDeposit() {
  const token = await signIn(adminUser);
  const beforeCharge = await db.doc("charges/d7-deposit-rent").get();
  const input = {
    tenantId: "d7-tenant",
    propertyId: "d7-property",
    amount: 2500,
    paymentMethod: "cash",
    effectiveDate: "2026-12-05",
    note: "Synthetic deposit",
    idempotencyKey: "d7-deposit-key-1",
  };
  const first = await call("registerSecurityDeposit", input, token);
  assert.equal(first.result?.ok, true);
  assert.equal(first.result?.receiptStatus, "generated");
  const second = await call("registerSecurityDeposit", input, token);
  assert.equal(second.result?.replayed, true);
  assert.equal(second.result?.receiptStatus, "already_generated");
  const concurrent = await Promise.all([
    call(
      "registerSecurityDeposit",
      { ...input, idempotencyKey: "d7-deposit-key-concurrent" },
      token,
    ),
    call(
      "registerSecurityDeposit",
      { ...input, idempotencyKey: "d7-deposit-key-concurrent" },
      token,
    ),
  ]);
  assert.equal(concurrent.filter((x) => x.result?.ok).length, 2);
  const deposits = await db.collection("securityDeposits").get();
  assert.equal(deposits.size, 2);
  const afterCharge = await db.doc("charges/d7-deposit-rent").get();
  assert.deepEqual(
    afterCharge.data(),
    beforeCharge.data(),
    "deposit must not mutate rent charge",
  );
  const receipts = await db
    .collection("rentReceipts")
    .where("receiptType", "==", "security_deposit")
    .get();
  assert.equal(receipts.size, 2);
  for (const [index, doc] of receipts.docs.entries()) {
    const path = String(doc.get("pdfStoragePath"));
    const [pdf] = await storage.bucket().file(path).download();
    assert.ok(
      pdf.subarray(0, 4).toString() === "%PDF",
      `generated PDF missing for ${path}`,
    );
    await writeFile(`docs/newversion/evidence/recibo-deposito-garantia-demo-${index + 1}.pdf`, pdf);
    record(`security deposit PDF retrieved: ${path}`, true);
  }
  record(
    "RF-01 independent deposit, idempotency, concurrency, receipt and unchanged rent",
    true,
  );
}

async function testCashPayment() {
  const token = await signIn(adminUser);
  const before = (await db.doc("charges/d7-deposit-rent").get()).data();
  const input = {
    tenantId: "d7-tenant",
    chargeId: "d7-deposit-rent",
    amount: 1000,
    effectivePaidAt: "2026-12-10",
    idempotencyKey: "d7-cash-key-1",
    reason: "Synthetic cash received",
  };
  const first = await call("registerCashPayment", input, token);
  assert.equal(first.result?.ok, true);
  assert.equal(first.result?.receiptStatus, "generated");
  assert.equal(first.result?.receiptId, `payment_${first.result.paymentId}`);
  record("cash registration generates receipt with sendEmail=false", true);
  const recovery = await call(
    "sendPaymentReceipt",
    { paymentId: first.result.paymentId, regenerate: false },
    token,
  );
  assert.equal(recovery.result?.ok, false, JSON.stringify(recovery));
  assert.match(String(recovery.result?.error ?? ""), /SMTP|email|correo/i);
  const replay = await call("registerCashPayment", input, token);
  assert.equal(replay.result?.replayed, true);
  const payments = await db
    .collection("payments")
    .where("chargeId", "==", "d7-deposit-rent")
    .get();
  assert.equal(payments.size, 1);
  assert.equal(payments.docs[0].get("method"), "cash");
  assert.equal(payments.docs[0].get("financialSyncStatus"), "not_applicable");
  const receipt = await db
    .doc(`rentReceipts/payment_${payments.docs[0].id}`)
    .get();
  assert.equal(receipt.exists, true);
  const [pdf] = await storage
    .bucket()
    .file(String(receipt.get("pdfStoragePath")))
    .download();
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  await writeFile("docs/newversion/evidence/recibo-alquiler-efectivo-demo.pdf", pdf);
  const extracted = await extractPdfText("docs/newversion/evidence/recibo-alquiler-efectivo-demo.pdf");
  assert.match(extracted, /Efectivo/i);
  assert.match(extracted, /1\.000,00/);
  assert.match(extracted, /Synthetic Tenant/i);
  assert.match(extracted, /diciembre de 2026/i);
  record("cash receipt PDF content verified", true);
  const after = (await db.doc("charges/d7-deposit-rent").get()).data();
  assert.equal(after.total, before.total);
  assert.equal(after.status, "paid");
  record(
    "RF-04 cash approval, idempotency, receipt PDF, rent amount unchanged",
    true,
  );
}

async function testMethodOrdering() {
  const token = await signIn(adminUser);
  const tenantToken = await signIn(tenantUser);
  await db
    .doc("charges/d7-transfer-first")
    .set({
      tenantId: "d7-tenant",
      propertyId: "d7-property",
      total: 700,
      subtotal: 700,
      status: "pending",
      period: "2027-01",
    });
  await db
    .doc("paymentReceipts/d7-transfer-proof")
    .set({ tenantId: "d7-tenant", storagePath: "synthetic/d7-transfer.txt" });
  const transfer = await call(
    "submitTransferPayment",
    {
      tenantId: "d7-tenant",
      chargeId: "d7-transfer-first",
      amountReported: 700,
      receiptIds: ["d7-transfer-proof"],
    },
    tenantToken,
  );
  assert.equal(transfer.result?.ok, true);
  const cashAfterTransfer = await call(
    "registerCashPayment",
    {
      tenantId: "d7-tenant",
      chargeId: "d7-transfer-first",
      amount: 700,
      effectivePaidAt: "2027-01-10",
      idempotencyKey: "d7-cash-after-transfer",
    },
    token,
  );
  assert.equal(cashAfterTransfer.response.ok, false);
  record("transfer then cash is rejected", true);

  await db
    .doc("charges/d7-contingency-first")
    .set({
      tenantId: "d7-tenant",
      propertyId: "d7-property",
      total: 800,
      subtotal: 800,
      status: "pending",
      period: "2027-02",
    });
  await db
    .doc("paymentReceipts/d7-contingency-proof")
    .set({
      tenantId: "d7-tenant",
      storagePath: "synthetic/d7-contingency.txt",
    });
  const contingency = await call(
    "submitContingencyTransferPayment",
    {
      tenantId: "d7-tenant",
      chargeId: "d7-contingency-first",
      amountConfirmed: 800,
      receiptIds: ["d7-contingency-proof"],
      contingencyPaidAt: "2027-02-10T12:00:00.000Z",
      contingencyReason: "Synthetic contingency",
    },
    token,
  );
  assert.equal(contingency.result?.ok, true);
  const cashAfterContingency = await call(
    "registerCashPayment",
    {
      tenantId: "d7-tenant",
      chargeId: "d7-contingency-first",
      amount: 800,
      effectivePaidAt: "2027-02-10",
      idempotencyKey: "d7-cash-after-contingency",
    },
    token,
  );
  assert.equal(cashAfterContingency.response.ok, false);
  record("contingency then cash is rejected", true);

  await db
    .doc("charges/d7-mp-first")
    .set({
      tenantId: "d7-tenant",
      propertyId: "d7-property",
      total: 900,
      subtotal: 900,
      status: "pending",
      period: "2027-03",
    });
  await db
    .doc("payments/d7-mp-first")
    .set({
      tenantId: "d7-tenant",
      chargeId: "d7-mp-first",
      method: "mercado_pago",
      status: "reported",
      amountReported: 900,
      mercadoPagoStatus: "approved",
      simulated: true,
    });
  const cashAfterMp = await call(
    "registerCashPayment",
    {
      tenantId: "d7-tenant",
      chargeId: "d7-mp-first",
      amount: 900,
      effectivePaidAt: "2027-03-10",
      idempotencyKey: "d7-cash-after-mp",
    },
    token,
  );
  assert.equal(cashAfterMp.response.ok, false);
  record("simulated Mercado Pago then cash is rejected", true);

  await db
    .doc("charges/d7-cash-first-mp")
    .set({
      tenantId: "d7-tenant",
      propertyId: "d7-property",
      total: 950,
      subtotal: 950,
      status: "pending",
      period: "2027-04",
    });
  const cashFirst = await call(
    "registerCashPayment",
    {
      tenantId: "d7-tenant",
      chargeId: "d7-cash-first-mp",
      amount: 950,
      effectivePaidAt: "2027-04-10",
      idempotencyKey: "d7-cash-first-mp-key",
    },
    token,
  );
  assert.equal(cashFirst.result?.ok, true);
  await db
    .collection("payments")
    .add({
      tenantId: "d7-tenant",
      chargeId: "d7-cash-first-mp",
      method: "mercado_pago",
      status: "reported",
      amountReported: 950,
      simulated: true,
    });
  assert.equal(
    (await db.doc("charges/d7-cash-first-mp").get()).get("status"),
    "paid",
  );
  record("cash then simulated Mercado Pago leaves charge paid", true);
}

async function call(name, data, idToken) {
  const response = await fetch(
    `http://${functionHost}/${projectId}/us-central1/${name}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ data }),
    },
  );
  const payload = await response.json().catch(() => ({}));
  return { response, ...payload };
}

async function signIn(user) {
  const response = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-key`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: user.email,
        password: user.password,
        returnSecureToken: true,
      }),
    },
  );
  const payload = await response.json();
  assert.ok(
    response.ok && payload.idToken,
    `sign-in failed: ${JSON.stringify(payload)}`,
  );
  return payload.idToken;
}

async function writeReport() {
  await mkdir(artifactDir, { recursive: true });
  const report = {
    generatedAt: new Date().toISOString(),
    projectId,
    emulatorHosts: {
      functionHost,
      authHost,
      storageHost,
      firestoreHost: process.env.FIRESTORE_EMULATOR_HOST,
    },
    syntheticFixturesOnly: true,
    productionCredentialsUsed: false,
    checks,
  };
  await writeFile(
    `${artifactDir}/report.json`,
    JSON.stringify(report, null, 2),
  );
  const command =
    'npm run build:functions && firebase emulators:exec --only auth,firestore,functions,storage "node scripts/verify-d7-direct-emulator.mjs"';
  const lines = checks
    .map((x) => `- ${x.ok ? "PASS" : "FAIL"}: ${x.name}`)
    .join("\\n");
  await writeFile(
    `${artifactDir}/report.md`,
    `# D7 direct emulator evidence\\n\\nCommand: ${command}\\n\\nAll fixtures are synthetic; no production credentials or providers were used.\\n\\n${lines}\\n`,
  );
}

async function extractPdfText(path) {
  const { stdout } = await execFile("pdftotext", [path, "-"], { windowsHide: true });
  return stdout;
}

function record(name, ok, detail = "") {
  checks.push({ name, ok, detail });
}
