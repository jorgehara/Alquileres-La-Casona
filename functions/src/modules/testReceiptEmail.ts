import { onCall, HttpsError } from "firebase-functions/https";
import { requireRole } from "../lib/auth.js";
import { sendSampleReceiptEmail } from "./receipts.js";

const SINGLE_EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

export function normalizeTestReceiptRecipient(value: unknown) {
  const email = String(value ?? "").trim().toLowerCase();
  if (!SINGLE_EMAIL_PATTERN.test(email)) {
    throw new HttpsError(
      "invalid-argument",
      "Ingresá un único correo electrónico válido.",
    );
  }
  return email;
}

// Sends a receipt with made-up data to one address, to check that the SMTP
// configuration delivers mail. It reads and writes no real tenant data.
export const sendTestReceiptEmail = onCall(async (request) => {
  await requireRole(request, ["admin", "superadmin"]);
  const recipient = normalizeTestReceiptRecipient(request.data?.email);
  const result = await sendSampleReceiptEmail(recipient);
  return result.ok
    ? { ok: true, message: `Recibo de prueba enviado a ${recipient}.` }
    : {
        ok: false,
        message: result.errorMessage || "No se pudo enviar el recibo de prueba.",
      };
});
