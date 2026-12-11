# Security deposit registration
Objective: admin registers a tenant's security deposit and gets its receipt. Branch feat/security-deposit (from feat/charge-month-label). Delivery: ask-on-risk. Runner: node --test.
Origin: the work came from the ChatGPT branch feature/la-casona-rf04-cash-payments (commits 87d2db4 and 24f6d81, ported by cherry-pick). Cash-payment code and the "current rental month" commit of that branch were NOT ported.

## Specs
S1. User (audio, Spanish): "necesito generar un nuevo apartado, una nueva función que es para cuando un inquilino ingresa"
S2. User (audio, Spanish): "tener la función de registrar pago del depósito para poder emitirle el recibo correspondiente"
S3. Registration is admin-only, scoped to the admin's owner scope, idempotent (same key and data replays; same key with other data is rejected) and writes an audit log.
S4. The receipt is a `rentReceipts` document of type `security_deposit` with owner and tenant names and DNI, readable by the scoped admin and by the tenant, and a PDF with a download link.
S5. A receipt failure never loses the deposit: the deposit stays registered and the answer says the receipt is pending.

## Tasks
T1 [S3-S5] Backend hardening: owner and tenant data on the receipt, owner fields for the security rules, behavioural tests (validation, idempotency, scope, receipt, PDF failure); route inline; commit pending.
T2 [S2,S4] Admin screens: label deposit receipts as "Depósito de garantía" in receipt lists; route inline; commit pending.
T3 [S1] Docs: bug map and brain; route inline; commit pending.

## Log
L1. User (2026-12-11, audio transcript): "Y necesito de alguna manera tener la función de registrar pago del depósito para poder emitirle el recibo correspondiente"
L2. User (2026-12-11): "Seguí con el registro del depósito del inquilino"
L3. Decision: reuse the existing implementation (transaction, idempotency, scope check, audit) and harden it instead of rewriting. Its only test greps the source, so real tests are added. Open: email delivery of the deposit receipt, deposit refund at the end of the lease, verification page for deposit receipts.
