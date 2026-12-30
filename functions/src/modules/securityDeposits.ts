import { createHash, randomBytes } from "node:crypto";
import { onCall, HttpsError } from "firebase-functions/https";
import { db, storage } from "../firebase.js";
import { assertOwnerScopeAccess, requireRole } from "../lib/auth.js";
import { nowIso } from "../lib/utils.js";
import { renderSecurityDepositReceipt, resolveOwnerForProperty } from "./receipts.js";

type DepositInput = {
  tenantId?: string;
  propertyId?: string;
  amount?: number;
  paymentMethod?: string;
  effectiveDate?: string;
  note?: string;
  idempotencyKey?: string;
};

export const registerSecurityDeposit = onCall(async (request) => {
  const actor = await requireRole(request, ["admin", "superadmin"]);
  const data = request.data as DepositInput;
  const tenantId = String(data.tenantId ?? "").trim();
  const propertyId = String(data.propertyId ?? "").trim();
  const amount = Number(data.amount ?? 0);
  const paymentMethod = String(data.paymentMethod ?? "")
    .trim()
    .toLowerCase();
  const effectiveDate = String(data.effectiveDate ?? "").trim();
  const idempotencyKey = String(data.idempotencyKey ?? "").trim();
  if (
    !tenantId ||
    !propertyId ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !paymentMethod ||
    !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) ||
    !/^[A-Za-z0-9._:-]{8,128}$/.test(idempotencyKey)
  ) {
    throw new HttpsError(
      "invalid-argument",
      "tenantId, propertyId, amount, paymentMethod, effectiveDate e idempotencyKey son obligatorios.",
    );
  }
  await assertOwnerScopeAccess(request, propertyId);
  const [tenantDoc, propertyDoc] = await Promise.all([
    db.collection("tenants").doc(tenantId).get(),
    db.collection("properties").doc(propertyId).get(),
  ]);
  if (!tenantDoc.exists || !propertyDoc.exists)
    throw new HttpsError("not-found", "El inquilino o la unidad no existen.");
  const tenant = tenantDoc.data() ?? {};
  if (String(tenant.propertyId ?? "") !== propertyId)
    throw new HttpsError(
      "failed-precondition",
      "El inquilino no tiene relación contractual con esa unidad.",
    );
  const result = await db.runTransaction(async (tx) => {
    const idemRef = db
      .collection("securityDepositIdempotency")
      .doc(idempotencyKey);
    const previous = await tx.get(idemRef);
    const fingerprint = [
      tenantId,
      propertyId,
      amount.toFixed(2),
      paymentMethod,
      effectiveDate,
      String(data.note ?? ""),
    ].join("|");
    if (previous.exists) {
      const old = previous.data() ?? {};
      if (old.fingerprint !== fingerprint)
        throw new HttpsError(
          "already-exists",
          "La clave de idempotencia ya fue usada con otros datos.",
        );
      return { depositId: String(old.depositId), replayed: true };
    }
    const depositRef = db.collection("securityDeposits").doc();
    const auditRef = db.collection("auditLogs").doc();
    const createdAt = nowIso();
    tx.create(depositRef, {
      tenantId,
      propertyId,
      amount,
      currency: "ARS",
      paymentMethod,
      effectiveDate,
      note: String(data.note ?? "").trim(),
      status: "received",
      idempotencyKey,
      createdAt,
      createdBy: request.auth?.uid ?? actor.uid,
    });
    tx.create(idemRef, { depositId: depositRef.id, fingerprint, createdAt });
    tx.create(auditRef, {
      action: "security_deposit.registered",
      entityType: "securityDeposit",
      entityId: depositRef.id,
      summary: "Depósito de garantía registrado",
      actorUid: request.auth?.uid ?? actor.uid,
      actorEmail: String(
        request.auth?.token.email ?? actor.profile.email ?? "",
      ),
      createdAt,
      metadata: { tenantId, propertyId, amount, paymentMethod, effectiveDate },
    });
    return { depositId: depositRef.id, replayed: false };
  });
  if (result.replayed)
    return { ok: true, ...result, receiptStatus: "already_generated" };
  try {
    const receipt = await generateSecurityDepositReceipt(result.depositId);
    return {
      ok: true,
      ...result,
      receiptStatus: "generated",
      receiptId: receipt.receiptId,
      pdfUrl: receipt.pdfUrl,
    };
  } catch (error) {
    return {
      ok: true,
      ...result,
      receiptStatus: "pending",
      receiptError: error instanceof Error ? error.message : String(error),
    };
  }
});

export const regenerateSecurityDepositReceipt = onCall(async (request) => {
  const actor = await requireRole(request, ["admin", "superadmin"]);
  const depositId = String(request.data?.depositId ?? "").trim();
  if (!depositId) {
    throw new HttpsError("invalid-argument", "depositId es obligatorio.");
  }
  const depositDoc = await db
    .collection("securityDeposits")
    .doc(depositId)
    .get();
  if (!depositDoc.exists) {
    throw new HttpsError("not-found", "No existe el depósito indicado.");
  }
  const propertyId = String(depositDoc.get("propertyId") ?? "");
  await assertOwnerScopeAccess(request, propertyId);

  const receiptRef = db
    .collection("rentReceipts")
    .doc(`securityDeposit_${depositId}`);
  const existing = await receiptRef.get();
  const previous = existing.exists ? (existing.data() ?? {}) : null;
  const receiptNumber = previous ? String(previous.receiptNumber ?? "") : "";

  // Generate first: if rendering fails, the previous receipt is still in place.
  if (previous) {
    await receiptRef.delete();
  }
  let receipt: { receiptId: string; pdfUrl: string };
  try {
    receipt = await generateSecurityDepositReceipt(depositId, {
      receiptNumber: receiptNumber || undefined,
    });
  } catch (error) {
    if (previous) {
      await receiptRef.set(previous);
    }
    throw error;
  }
  const oldPath = previous ? String(previous.pdfStoragePath ?? "") : "";
  const newPath = String(
    (await receiptRef.get()).get("pdfStoragePath") ?? "",
  );
  // The path is deterministic: the new PDF already overwrote the old one, so
  // deleting the old path would delete the new file.
  if (oldPath && oldPath !== newPath) {
    await storage
      .bucket()
      .file(oldPath)
      .delete()
      .catch(() => null);
  }
  await db
    .collection("auditLogs")
    .doc()
    .create({
      action: "security_deposit.receipt_regenerated",
      entityType: "securityDeposit",
      entityId: depositId,
      summary: "Recibo de depósito de garantía regenerado",
      actorUid: request.auth?.uid ?? actor.uid,
      actorEmail: String(
        request.auth?.token.email ?? actor.profile.email ?? "",
      ),
      createdAt: nowIso(),
      metadata: { receiptNumber, propertyId },
    });
  return { ok: true, receiptId: receipt.receiptId, pdfUrl: receipt.pdfUrl };
});

export async function generateSecurityDepositReceipt(
  depositId: string,
  options: { receiptNumber?: string } = {},
) {
  const depositDoc = await db
    .collection("securityDeposits")
    .doc(depositId)
    .get();
  if (!depositDoc.exists)
    throw new HttpsError("not-found", "No existe el depósito indicado.");
  const deposit = depositDoc.data() ?? {};
  const receiptRef = db
    .collection("rentReceipts")
    .doc(`securityDeposit_${depositId}`);
  const existing = await receiptRef.get();
  if (existing.exists)
    return {
      receiptId: receiptRef.id,
      pdfUrl: String(existing.get("pdfUrl") ?? ""),
    };
  const [tenantDoc, propertyDoc] = await Promise.all([
    db.collection("tenants").doc(String(deposit.tenantId)).get(),
    db.collection("properties").doc(String(deposit.propertyId)).get(),
  ]);
  const tenant = tenantDoc.data() ?? {};
  const property = propertyDoc.data() ?? {};
  const owner = await resolveOwnerForProperty(propertyDoc.id, property);
  const tenantName = String(tenant.fullName ?? deposit.tenantId);
  const tenantDni = String(tenant.dni ?? "").trim();
  const apartmentLabel = String(property.name ?? deposit.propertyId);
  const issuedAt = nowIso();
  const receiptNumber =
    options.receiptNumber ||
    `DG-${issuedAt.slice(0, 10).replace(/-/g, "")}-${depositId.slice(0, 6).toUpperCase()}`;
  const { pdf, verificationCode, verificationUrl } = await renderSecurityDepositReceipt({
    receiptNumber,
    issuedAt,
    owner,
    tenant: { fullName: tenantName, dni: tenantDni },
    tenantId: String(deposit.tenantId),
    propertyId: String(deposit.propertyId),
    apartmentLabel,
    amount: Number(deposit.amount),
    effectivePaidAt: String(deposit.effectiveDate),
    paymentMethod: String(deposit.paymentMethod ?? ""),
    depositId,
  });
  const path = `security-deposit-receipts/${deposit.tenantId}/${receiptRef.id}.pdf`;
  const token = randomBytes(24).toString("hex");
  const file = storage.bucket().file(path);
  await file.save(pdf, {
    contentType: "application/pdf",
    resumable: false,
    metadata: { metadata: { firebaseStorageDownloadTokens: token } },
  });
  const pdfUrl = `https://firebasestorage.googleapis.com/v0/b/${storage.bucket().name}/o/${encodeURIComponent(path)}?alt=media&token=${token}`;
  await receiptRef.create({
    receiptNumber,
    verificationCode,
    verificationUrl,
    receiptType: "security_deposit",
    title: "RECIBO DE DEPÓSITO DE GARANTÍA",
    depositId,
    tenantId: deposit.tenantId,
    propertyId: deposit.propertyId,
    apartmentId: deposit.propertyId,
    ownerId: owner.id,
    ownerName: owner.fullName,
    ownerDni: owner.dni,
    transferBlock: owner.transferBlock,
    tenantName,
    tenantDni,
    apartmentLabel,
    amount: deposit.amount,
    currency: "ARS",
    paymentMethod: deposit.paymentMethod,
    effectivePaidAt: deposit.effectiveDate,
    issuedAt,
    pdfStoragePath: path,
    pdfUrl,
    contentHash: createHash("sha256").update(pdf).digest("hex"),
    status: "generated",
  });
  return { receiptId: receiptRef.id, pdfUrl };
}
