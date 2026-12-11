# Charge month label
Objective: a payment made from day 1 to 10 of a month is shown as that month's rent. Branch feat/charge-month-label. Delivery: ask-on-risk. Runner: node --test.
Design: stored `charges.period` keeps its legacy meaning (accrual month, due the next month). Every user-visible month is `collectionMonthOf(period)` = period + 1 (the due month). No data migration. Rent-update logic is untouched.

## Specs
S1. User (audio, Spanish): "el pago del 1 al 10 de cada mes corresponde al pago del ese mes, no del mes anterior"
S2. User (audio, Spanish): "Actualmente supongamos del 1 al 10 de diciembre, es el pago de noviembre, pero en realidad es del 1 al 10 de diciembre corresponde al pago de diciembre"
S3. Receipts (PDF, email, verification page), notifications, Mercado Pago titles and the admin and tenant screens show the due month; filters, sorting, rent updates and stored values keep using the raw period.
S4. Existing receipts and charges are not rewritten.

## Tasks
T1 [S1-S3] Backend: helper `collectionMonthOf` in lib/utils.ts, used in receipts, notifications, payments and tokens titles and rentalBotApi; test with node --test; route inline; commit pending.
T2 [S1-S3] Frontend: helper `chargeMonthKey` in public/app.js, used for every displayed charge or receipt month and for the monthly dashboard selection; route inline; commit pending.
T3 [S3] Verification page public/verify-receipt.js and docs (bug map, brain); route inline; commit pending.

## Log
L1. User (2026-12-11, audio transcript): "Pero básicamente es que yo había ingresado mal la información y el pago del 1 al 10 de cada mes corresponde al pago del ese mes, no del mes anterior"
L2. User (2026-12-11): "Implementá el cambio del mes en curso"
L3. Decision: label-only change by due month; chosen over rewriting `period` because rent-update periods (`billingEffectivePeriod`), utility bills and issued receipts depend on the legacy meaning. Open: manual charges typed with the old meaning; rent-update screens still show the effective period as typed.
