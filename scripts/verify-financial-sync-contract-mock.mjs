import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../functions/src/financialSync.ts", import.meta.url), "utf8");
assert.match(source, /paymentId,\s*ownerScope,\s*amount,\s*date,\s*propertyId/);
assert.match(source, /method:\s*String\(payment\.method/);
assert.match(source, /period:\s*String\(charge\.period/);
assert.match(source, /paymentId/);
assert.match(source, /method.*cash/);

const seen = new Map();
const receiver = async (payload) => {
  assert.ok(payload.paymentId && payload.method && payload.concept);
  const key = payload.paymentId;
  if (seen.has(key)) return { ok: true, alreadySynced: true, transactionId: seen.get(key) };
  const transactionId = `mock-${seen.size + 1}`;
  seen.set(key, transactionId);
  return { ok: true, alreadySynced: false, transactionId };
};

const rentCash = { paymentId: "payment-cash-demo", method: "cash", concept: "rent", amount: 1000, period: "2026-12" };
const first = await receiver(rentCash);
const replay = await receiver(rentCash);
assert.equal(first.alreadySynced, false);
assert.equal(replay.alreadySynced, true);
assert.equal(first.transactionId, replay.transactionId);
const deposit = { paymentId: "deposit-demo", method: "cash", concept: "security_deposit", amount: 2500, period: "" };
const depositResult = await receiver(deposit);
assert.equal(depositResult.ok, true);
console.log(JSON.stringify({
  mockOnly: true,
  payloadContract: "paymentId/method/concept/amount/period",
  rentCash: { first: "accepted", replay: "idempotent" },
  deposit: "separate concept accepted by mock",
  productionPolicy: "not selected; current production code rejects cash before external sync",
}, null, 2));
