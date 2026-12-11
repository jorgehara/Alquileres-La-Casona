# RF-04 Cash Payments — P1/P2
Base: `1d9fa3d6c4b38c16984b91cb400323b9c5478dde`
Mode: isolated local implementation only; no production, push, or deployment.

## Specs

1. **S1 — Administrative cash payment:** "Implementar el registro administrativo de pagos completos en efectivo con emisión de recibos." The administrator selects an existing pending obligation, enters the effective date and full amount, confirms the payment, updates the obligation, and receives a downloadable receipt.
2. **S2 — Scope:** "El alcance corresponde únicamente a RF-04." Do not implement deposits, partial payments, scheduler changes, historical regularization, Department 1 repair, new gateways, or accounting modules.
3. **S3 — Backend contract:** "registerCashPayment" with tenantId, chargeId, amount, effectivePaidAt, idempotencyKey, and optional reason, adapted to repository conventions.
4. **S4 — Validation:** authenticated admin/superadmin, owner scope, tenant/charge relationship, eligible charge status, positive exact amount, valid date, and idempotency.
5. **S5 — Integrity:** protect against duplicate clicks, repeated keys, concurrent administrators, conflicts with transfer/contingency/Mercado Pago, and receipt failure without duplicate payment.
6. **S6 — Receipt:** reuse existing numbering, PDF, QR, verification code, hash, download, and audit mechanisms; represent method as cash and do not require a transfer proof.
7. **S7 — External sync:** do not silently classify cash as transfer or invoke real external systems; determine and test local behavior with mocks.
8. **S8 — Isolation:** all changes occur in this worktree, with synthetic emulator data only and no production mutations.

## Tasks

- T1 [S8] Preserve original worktree and establish isolated branch/worktree. Commit: pending.
- T2 [S8] Validate emulator-safe baseline and test boundaries. Commit: pending.
- T3 [S3-S5] Implement transactional/idempotent cash payment backend and tests. Commit: pending.
- T4 [S1-S2,S6-S7] Implement admin frontend, receipt recovery behavior, and tests. Commit: pending.
- T5 [S1-S8] Run focused/regression checks and inspect diff. Commit: pending.
- T6 [S1-S8] Commit local implementation and report evidence. Commit: pending.

## Log

L1: "La primera funcionalidad autorizada es RF-04: registro administrativo de pagos en efectivo con emisión de recibos."
L2: Implementation is confined to the new worktree `../Alquileres-La-Casona-rf04`.

## Port notes (2026-12-11)
Ported from the ChatGPT branch (commit 31ce0fd plus the competing-payment guard of cf4daea). Not ported: its receipt rework and transfer/contingency transaction guards (cf4daea), and its current-month period change (668f6d1), which conflicts with the due-month labels. Changed here: the amount due is computed on the effective payment date (late fee waived when paid on time, fee up to the payment date when late), the charge total is stored equal to the payment, and the form suggests that amount. Open: a cash registration can race with a transfer approval on the same charge because transfer approval has no transaction.
