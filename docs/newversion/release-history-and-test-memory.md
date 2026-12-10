# La Casona — Release history and verification memory

## Purpose

This document preserves the implementation history, current architecture map, verification evidence, and unresolved production investigation for the release candidate. It is operational memory, not a production authorization.

## Working boundary

- Repository/worktree: `Alquileres-La-Casona-rf04`
- Branch: `feature/la-casona-rf04-cash-payments`
- Latest local candidate: `bcbe456f18d2629ca7c0339b73bc071a9531ddfa`
- Local demo: `http://127.0.0.1:5000/`
- Synthetic project: `demo-alquileres-la-casona`
- Production writes, deploy, push, secret rotation, backup/restore, and real FinancialSync calls were not executed.

## Release sequence

### D7 — acceptance base

Validated direct emulator behavior, authentication authority, tenant onboarding, payment receipt flows, and browser/admin smoke evidence. The worktree remained isolated from the original worktree.

### D8 — local functional acceptance

Implemented and verified the RF-01/RF-02/RF-04 local slice: security deposits, current-period charge generation, cash payments, deterministic receipt generation/recovery, and focused emulator tests. Department 1 remained a data/reconciliation decision, not an automatic production mutation.

### D9 — release candidate and demo

Prepared the synthetic D9 scenario with an administrator, tenant, current and historical charges, receipt evidence, deployment runbook, and SEC-001/FinancialSync procedures. The demo is synthetic and does not represent production data.

### D10 — pre-production closure

Closed local gaps around fail-closed demo reset, Buenos Aires current period, tenant bank-account scope, and browser/admin portal checks. The current demo period was kept isolated from the January 2027 boundary scenario.

### D11 — execution gates

- Disabled the legacy production-backup script that contained inline credentials; it now fails closed with exit `77`.
- Redacted credential-file contents from `scripts/auditoria.ps1`.
- Added a mock-only FinancialSync contract check. Current code sends approved/provider-confirmed non-cash payments and excludes cash with `financialSyncStatus: not_applicable`.
- Added a local-only reconciliation report for cash rent, other payments, and security deposits.
- Prepared a concrete SEC-001 card and a production backup approval card; neither was executed.
- Owner acceptance remains a human decision and was never inferred from automated evidence.

## Architecture map

- `public/app.js`: admin and tenant UI, scoped property/tenant views, bank-account display, charge/payment/receipt actions, owner-scope projection.
- `functions/src/modules/charges.ts`: manual charges, current-charge generation, monthly generation, contract-period guards, status reconciliation.
- `functions/src/modules/cashPayments.ts`: administrator-only cash registration, exact amount validation, pending/overdue guard, idempotency, charge settlement, receipt generation.
- `functions/src/modules/receipts.ts`: payment confirmation validation, receipt creation/recovery, PDF generation and public verification endpoint.
- `functions/src/financialSync.ts`: external financial-bot synchronization for approved/provider-confirmed non-cash payments; no real calls were made.
- `functions/src/lib/auth.ts`: canonical profile/claim checks, role checks, tenant ownership, and property `ownerScope` enforcement.
- `firestore.rules`: client-side Firestore access boundaries; privileged mutations go through callable functions.
- `scripts/verify-*.mjs`: focused emulator and source-contract checks.
- `scripts/generate-financial-reconciliation-report.mjs`: demo-emulator-only reconciliation evidence generator.

## Verification record

### Passed local checks

- D7 direct emulator acceptance and focused authorization checks.
- D8 deposit, current-period generation, cash payment, receipt, and recovery checks.
- D9 synthetic seed, browser/admin smoke, and receipt evidence checks.
- D10 bank-account scope: own scope allowed, other owner denied, unauthenticated denied; portal/admin smoke had zero console errors.
- D11 mock FinancialSync contract check: payload shape, cash representation in mock, idempotent replay, and separate deposit concept.
- D11 syntax and whitespace checks for modified scripts.
- Local reconciliation report executed against all emulators and wrote `docs/newversion/evidence/d11-financial-reconciliation.json`.
- Local demo endpoint returned `DEMO_URL_OK` after the latest candidate.

### Known limits of local evidence

- The seeded demo currently has no payments or deposits in the reconciliation report until the owner performs those demo actions.
- Local tests do not prove the state of production tenants, charges, owner scopes, or transfer-provider records.
- No production financial-bot contract was available to prove external idempotency, cash support, or reversal behavior.
- No production backup, restore, rotation, deploy, or sync was executed.

## Current production symptom reported by owner

- The last month that generated the payment ticket correctly and transferred to the client was **October**.
- **November** and **December** did not generate the payment ticket/transfer correctly.
- Expected behavior: the tenant web flow should generate the obligation/payment ticket and allow the tenant to initiate the transfer like the other departments belonging to the same user.

## Investigation hypothesis, not yet a conclusion

The shared code has no Department 1-specific exclusion. The production difference should be compared against a working house/department for:

1. tenant-to-property link;
2. contract start/end dates and active status;
3. charge documents for October, November, and December;
4. charge `propertyId`, `tenantId`, `period`, `status`, and amount;
5. property `ownerScope`, `transferBlock`, and bank-account mapping;
6. payment/provider/preference records and webhook status;
7. notification/receipt records and error logs;
8. current deployed Functions/web revision.

The first production step is read-only evidence collection. No repair, backfill, payment creation, transfer, deployment, or data mutation is authorized by this document.

## Next controlled action

Use the production server only to inspect the above records and logs, redact personal/financial values, compare Department 1 against one working department/house, and return the smallest confirmed root cause. Stop before any write and request a separate explicit authorization for the specific correction.
