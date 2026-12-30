import { onCall, HttpsError } from "firebase-functions/https";
import { db } from "../firebase.js";
import { assertOwnerScopeAccess, requireRole } from "../lib/auth.js";
import { resolveOpenChargeTotals } from "../lib/chargeState.js";
import { nowIso } from "../lib/utils.js";
import { generateAndSendPaymentReceiptInternal } from "./receipts.js";

type RegisterCashPaymentInput = {
  tenantId: string;
  chargeId: string;
  amount: number;
  effectivePaidAt: string;
  idempotencyKey: string;
  reason?: string;
  paymentChannel?: string;
  actorUid: string;
  actorEmail: string;
};

type CashPaymentDependencies = {
  db: typeof db;
  nowIso: () => string;
  generateReceipt: (paymentId: string, actor: { uid: string; email: string }) => Promise<Record<string, unknown>>;
};

export const registerCashPayment = onCall(async (request) => {
  const actor = await requireRole(request, ["admin", "superadmin"]);
  const data = request.data as Partial<RegisterCashPaymentInput>;
  const tenantId = String(data.tenantId ?? "").trim();
  const chargeId = String(data.chargeId ?? "").trim();
  const effectivePaidAt = String(data.effectivePaidAt ?? "").trim();
  const idempotencyKey = String(data.idempotencyKey ?? "").trim();
  const amount = Number(data.amount ?? 0);

  validateCashPaymentInput({ tenantId, chargeId, amount, effectivePaidAt, idempotencyKey });

  const chargeDoc = await db.collection("charges").doc(chargeId).get();
  if (!chargeDoc.exists) {
    throw new HttpsError("not-found", "No existe la obligación indicada.");
  }

  const propertyId = String(chargeDoc.data()?.propertyId ?? "").trim();
  if (!propertyId) {
    throw new HttpsError("failed-precondition", "La obligación no tiene una unidad asociada.");
  }
  await assertOwnerScopeAccess(request, propertyId);

  return registerCashPaymentRecord(
    {
      tenantId,
      chargeId,
      amount,
      effectivePaidAt,
      idempotencyKey,
      reason: String(data.reason ?? "").trim(),
      paymentChannel: String(data.paymentChannel ?? "").trim(),
      actorUid: request.auth?.uid ?? actor.uid,
      actorEmail: String(request.auth?.token.email ?? actor.profile.email ?? ""),
    },
    {
      db,
      nowIso,
      generateReceipt: (paymentId, receiptActor) =>
        generateAndSendPaymentReceiptInternal(paymentId, {
          sendEmail: false,
          actorUid: receiptActor.uid,
          actorEmail: receiptActor.email,
          actorName: actor.profile.displayName ?? receiptActor.email ?? "Administrador",
        }),
    },
  );
});

export const previewCashPayment = onCall(async (request) => {
  await requireRole(request, ["admin", "superadmin"]);
  const data = request.data as Partial<Pick<RegisterCashPaymentInput, "tenantId" | "chargeId" | "effectivePaidAt">>;
  const tenantId = String(data.tenantId ?? "").trim();
  const chargeId = String(data.chargeId ?? "").trim();
  const effectivePaidAt = String(data.effectivePaidAt ?? "").trim();
  if (!tenantId || !chargeId) {
    throw new HttpsError("invalid-argument", "tenantId y chargeId son obligatorios.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectivePaidAt) || Number.isNaN(Date.parse(effectivePaidAt))) {
    throw new HttpsError("invalid-argument", "effectivePaidAt debe tener formato YYYY-MM-DD.");
  }

  const chargeDoc = await db.collection("charges").doc(chargeId).get();
  if (!chargeDoc.exists) {
    throw new HttpsError("not-found", "No existe la obligación indicada.");
  }
  const charge = chargeDoc.data() ?? {};
  const propertyId = String(charge.propertyId ?? "").trim();
  if (!propertyId) {
    throw new HttpsError("failed-precondition", "La obligación no tiene una unidad asociada.");
  }
  await assertOwnerScopeAccess(request, propertyId);
  if (String(charge.tenantId ?? "") !== tenantId) {
    throw new HttpsError("permission-denied", "La obligación no pertenece al inquilino indicado.");
  }

  const { expectedAmount, lateFeeAmount } = previewCashAmountDue(charge, effectivePaidAt);
  return { ok: true, chargeId, effectivePaidAt, expectedAmount, lateFeeAmount };
});

export async function registerCashPaymentRecord(
  input: RegisterCashPaymentInput,
  dependencies: CashPaymentDependencies,
) {
  const paymentChannel = resolveCashPaymentChannel(input.paymentChannel);
  const fingerprint = buildCashPaymentFingerprint(input);
  const result = await dependencies.db.runTransaction(async (transaction) => {
    const idempotencyRef = dependencies.db
      .collection("paymentIdempotency")
      .doc(input.idempotencyKey);
    const chargeRef = dependencies.db.collection("charges").doc(input.chargeId);
    const paymentQuery = dependencies.db
      .collection("payments")
      .where("chargeId", "==", input.chargeId);
    const idempotencyDoc = await transaction.get(idempotencyRef);

    if (idempotencyDoc.exists) {
      const previous = idempotencyDoc.data() ?? {};
      if (String(previous.fingerprint ?? "") !== fingerprint) {
        throw new HttpsError(
          "already-exists",
          "La clave de idempotencia ya fue utilizada con otros datos.",
        );
      }
      return {
        ok: true,
        replayed: true,
        paymentId: String(previous.paymentId ?? ""),
        status: String(previous.status ?? "approved"),
      };
    }

    const chargeDoc = await transaction.get(chargeRef);
    if (!chargeDoc.exists) {
      throw new HttpsError("not-found", "No existe la obligación indicada.");
    }

    const charge = chargeDoc.data() ?? {};
    const competingPayments = await transaction.get(paymentQuery);
    const competingPayment = competingPayments.docs?.find((doc: { data: () => Record<string, unknown> }) => {
      const payment = doc.data();
      return String(payment.status ?? "") !== "rejected" && String(payment.method ?? "") !== "cash";
    });
    if (competingPayment) {
      throw new HttpsError(
        "failed-precondition",
        "La obligación ya tiene un pago por transferencia o contingencia en curso.",
      );
    }
    if (String(charge.tenantId ?? "") !== input.tenantId) {
      throw new HttpsError(
        "permission-denied",
        "La obligación no pertenece al inquilino indicado.",
      );
    }

    const { expectedAmount, lateFeeAmount } = previewCashAmountDue(
      charge,
      input.effectivePaidAt,
    );
    if (!Number.isFinite(expectedAmount) || Math.abs(input.amount - expectedAmount) > 0.01) {
      throw new HttpsError(
        "failed-precondition",
        "El importe debe coincidir con el total exigible de la obligación.",
      );
    }

    const createdAt = dependencies.nowIso();
    const paymentRef = dependencies.db.collection("payments").doc();
    const auditRef = dependencies.db.collection("auditLogs").doc();
    const payment = {
      tenantId: input.tenantId,
      chargeId: input.chargeId,
      method: "cash",
      paymentChannel,
      concept: "rent",
      origin: "administrative",
      amountReported: input.amount,
      amountConfirmed: input.amount,
      status: "approved",
      createdAt,
      createdBy: input.actorUid,
      approvedAt: createdAt,
      approvedBy: input.actorUid,
      reportedPaidAt: `${input.effectivePaidAt}T12:00:00.000Z`,
      effectivePaidAt: input.effectivePaidAt,
      idempotencyKey: input.idempotencyKey,
      administrativeReason: input.reason ?? "",
      financialSyncStatus: "not_applicable",
    };

    transaction.create(paymentRef, payment);
    transaction.create(auditRef, {
      action: "register_cash_payment",
      entityType: "payment",
      entityId: paymentRef.id,
      summary: "Pago administrativo en efectivo registrado",
      actorUid: input.actorUid,
      actorEmail: input.actorEmail,
      createdAt,
      metadata: {
        tenantId: input.tenantId,
        chargeId: input.chargeId,
        amount: input.amount,
        method: "cash",
        origin: "administrative",
        effectivePaidAt: input.effectivePaidAt,
      },
    });
    transaction.create(idempotencyRef, {
      fingerprint,
      paymentId: paymentRef.id,
      status: "approved",
      createdAt,
      createdBy: input.actorUid,
    });
    transaction.update(chargeRef, {
      status: "paid",
      paidAt: `${input.effectivePaidAt}T12:00:00.000Z`,
      reportedPaidAt: `${input.effectivePaidAt}T12:00:00.000Z`,
      amountConfirmed: input.amount,
      total: expectedAmount,
      overdueDays: 0,
      lateFeeAmount,
      updatedAt: createdAt,
      cashPaymentId: paymentRef.id,
    });

    return {
      ok: true,
      replayed: false,
      paymentId: paymentRef.id,
      status: "approved",
    };
  });

  let receiptResult: Record<string, unknown> | null = null;
  try {
    receiptResult = await dependencies.generateReceipt(result.paymentId, {
      uid: input.actorUid,
      email: input.actorEmail,
    });
  } catch (error) {
    return {
      ...result,
      receiptStatus: "pending",
      receiptError: error instanceof Error ? error.message : "No se pudo generar el recibo.",
    };
  }

  return {
    ...result,
    receiptStatus: receiptResult?.ok === false ? "pending" : "generated",
    receiptId: String(receiptResult?.receiptId ?? `payment_${result.paymentId}`),
    receipt: receiptResult,
  };
}

// The internal method stays "cash" so coordination with transfer payments and
// the finance sync keep working; the channel only decides what the receipt says.
const CASH_PAYMENT_CHANNELS = ["cash", "transfer", "other"];

function resolveCashPaymentChannel(value: unknown) {
  const channel = String(value ?? "").trim() || "cash";
  if (!CASH_PAYMENT_CHANNELS.includes(channel)) {
    throw new HttpsError("invalid-argument", "El medio de pago no es válido.");
  }
  return channel;
}

function validateCashPaymentInput(input: Pick<RegisterCashPaymentInput, "tenantId" | "chargeId" | "amount" | "effectivePaidAt" | "idempotencyKey">) {
  if (!input.tenantId || !input.chargeId || !Number.isFinite(input.amount) || input.amount <= 0) {
    throw new HttpsError("invalid-argument", "tenantId, chargeId y amount válido son obligatorios.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.effectivePaidAt)) {
    throw new HttpsError("invalid-argument", "effectivePaidAt debe tener formato YYYY-MM-DD.");
  }
  const parsedDate = new Date(`${input.effectivePaidAt}T00:00:00`);
  if (Number.isNaN(parsedDate.getTime())) {
    throw new HttpsError("invalid-argument", "effectivePaidAt no es una fecha válida.");
  }
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(input.idempotencyKey)) {
    throw new HttpsError("invalid-argument", "idempotencyKey no es válida.");
  }
}

function buildCashPaymentFingerprint(input: RegisterCashPaymentInput) {
  return [input.tenantId, input.chargeId, input.amount.toFixed(2), input.effectivePaidAt].join("|");
}

// Single source of the cash amount rule: the admin form shows this value
// (previewCashPayment) and registering a payment validates against it.
export function previewCashAmountDue(charge: Record<string, unknown>, effectivePaidAt: string) {
  const chargeStatus = String(charge.status ?? "");
  if (!["pending", "overdue"].includes(chargeStatus)) {
    throw new HttpsError(
      "failed-precondition",
      "La obligación no está disponible para registrar un pago en efectivo.",
    );
  }
  return resolveCashAmountDue(charge, effectivePaidAt);
}

// The amount due is the one on the effective payment date: a payment made on time
// owes no late fee even if the fee kept accruing while the payment waited to be
// registered, and a late payment owes the fee only up to the payment date.
function resolveCashAmountDue(charge: Record<string, unknown>, effectivePaidAt: string) {
  const subtotal = Number(charge.subtotal ?? 0);
  const dueDate = String(charge.dueDate ?? "").trim();
  const rate = Number(charge.lateFeeDailyRate ?? 0);
  if (!(subtotal > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    return { expectedAmount: Number(charge.total ?? charge.subtotal ?? 0), lateFeeAmount: 0 };
  }
  const { total, lateFeeAmount } = resolveOpenChargeTotals({
    subtotal,
    dueDate,
    dailyRate: rate,
    asOf: effectivePaidAt,
  });
  return { expectedAmount: total, lateFeeAmount };
}
