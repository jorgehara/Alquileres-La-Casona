import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const root = "C:/Users/JorgeHaraDevs/Desktop/Dev/jorgehara/Alquileres-La-Casona-rf04";
const payments = readFileSync(`${root}/functions/src/modules/payments.ts`, "utf8");

test("transfer approval protects the charge with a transaction", () => {
  const body = payments.slice(
    payments.indexOf("export const approveTransferPayment"),
    payments.indexOf("async function invalidateMercadoPagoDebtPayments"),
  );
  assert.match(body, /runTransaction/);
  assert.match(body, /status.*paid|paid.*status/);
});

test("contingency transfer protects the charge with a transaction", () => {
  const body = payments.slice(
    payments.indexOf("export const submitContingencyTransferPayment"),
    payments.indexOf("export const approveTransferPayment"),
  );
  assert.match(body, /runTransaction/);
  assert.match(body, /status.*paid|paid.*status/);
});
