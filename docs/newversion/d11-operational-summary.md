# D11 — Resumen operativo

## Demo y aceptación

La demo está disponible en `http://127.0.0.1:5000/` con `demo-alquileres-la-casona`. La aceptación personal del propietario sigue pendiente: no se declara `OWNER_MANUAL_ACCEPTANCE: PASS` automáticamente.

## FinancialSync: decisión concreta

### Contrato verificado localmente

El código prepara un POST a `${FINANCIAL_BOT_API_URL}/syncRentalPayment` con `paymentId`, `ownerScope`, `amount`, `date`, `propertyId`, `propertyName`, `tenantId`, `tenantName`, `method` y `period`; usa `x-n8n-secret`. El código exige pago `approved`/`provider_confirmed`, rechaza cash antes del POST y no implementa reversión externa aunque registra `financeReversalRequired` al borrar un pago sincronizado.

La aceptación del receptor externo no puede afirmarse desde este repositorio: no hay contrato/versionado del bot que pruebe idempotencia, soporte de `method: cash`, ni concepto `security_deposit`.

### Mock local

`node scripts/verify-financial-sync-contract-mock.mjs` verificó, sin red externa:

- payload con `paymentId`, `method`, `concept`, `amount` y `period`;
- cash de alquiler aceptado por el mock;
- replay idempotente por `paymentId`;
- depósito aceptado por el mock como concepto separado.

### Propuesta para aprobación

Aceptar **A** solo si el responsable del bot confirma por escrito cash, idempotencia por `paymentId`, errores reintentables y garantías separadas. Hasta entonces aplicar **B**: mantener cash fuera del bot, generar reporte de conciliación trazable y no perder `paymentId`. No sincronizar depósitos como renta y no reenviar históricos automáticamente.

## Primera tarjeta SEC-001

- **Servicio:** Firebase / identidad de despliegue.
- **Credencial afectada, sin valor:** tokens Firebase CLI, ADC/service-account y cualquier credencial privada usada para administrar `alquileres-la-casona`.
- **Acción solicitada al propietario:** abrir Firebase Console/Google Cloud IAM, confirmar las identidades activas y autorizar rotación/revocación coordinada; no pegar valores en chat.
- **Acción que ejecutará Codex:** actualizar únicamente la configuración autorizada del entorno tras recibir identificadores no sensibles; verificar staging y revisar que no se impriman secretos.
- **Alcance productivo:** Firebase Auth/Firestore/Storage/Functions y despliegues del proyecto productivo.
- **Riesgo de interrupción:** pérdida de acceso administrativo, deploys bloqueados o funciones que no puedan leer secretos si se revoca antes de sustituir.
- **Verificación:** login/deploy controlado en staging, `firebase projects:list`/`gcloud auth list` sin valores, smoke test aislado y logs sin secretos.
- **Autorización requerida:** autorización explícita de rotación Firebase/IAM por parte del propietario.

`SEC001_ROTATION_AUTHORIZED: NO`. La contención local ya aplicada deshabilita `scripts/backup-production.ps1` con salida 77 y evita que `scripts/auditoria.ps1` copie contenido de archivos `CREDENCIALES*`; esto no revoca secretos históricos.

## Departamento 1

No se modifica ningún registro. Después de recibir fecha, importe, referencia y período de transferencia; estado financiero de diciembre; fecha de corte; y renovación de enero, las operaciones aprobables serán: (1) localizar duplicados por tenant/período/referencia, (2) decidir noviembre, (3) evaluar diciembre independientemente de enero, (4) crear diciembre solo con confirmación, y (5) crear enero solo con renovación vigente. Septiembre/octubre se preservan y noviembre no se registra ahora.

## Tarjeta de aprobación de respaldo

- **Objetivo:** exportar Firestore y Storage productivos y restaurar una copia en un proyecto aislado.
- **Proyecto:** el propietario debe completar `<PRODUCTION_PROJECT_ID>` por canal seguro; no se infiere ni se imprime en chat.
- **Ubicación restringida:** `<BACKUP_BUCKET>` con IAM mínimo, cifrado y retención definida; nunca el repositorio.
- **Autorización requerida:** aprobación explícita para costos de Storage/Firestore, creación/uso del bucket y proyecto aislado.
- **Firestore export (no ejecutar ahora):** `gcloud firestore export gs://<BACKUP_BUCKET>/firestore/<TIMESTAMP> --project=<PRODUCTION_PROJECT_ID> --database='(default)'`.
- **Storage export (no ejecutar ahora):** `gcloud storage rsync gs://<PRODUCTION_STORAGE_BUCKET> gs://<BACKUP_BUCKET>/storage/<TIMESTAMP> --recursive`.
- **Verificación:** comprobar operación completada, manifest/objetos, conteos y hashes sin copiar datos personales al informe.
- **Restauración aislada (no ejecutar ahora):** `gcloud firestore import gs://<BACKUP_BUCKET>/firestore/<TIMESTAMP> --project=<ISOLATED_PROJECT_ID> --database='(default)'`; restaurar Storage al bucket aislado y probar reglas/archivos representativos.
- **Protección de datos:** acceso restringido, cifrado, no descargar JSON al equipo ni compartir dumps.
- **Costos:** export/import y almacenamiento pueden generar cargos; confirmar presupuesto antes de crear recursos.
- **No usar:** `scripts/backup-production.ps1`; quedó bloqueado por contener credenciales inline.

## Control

```yaml
MISSION: LA_CASONA_D11_EXECUTION
RELEASE_CANDIDATE: a72b3af24f1c50ebf93e643daf0a00bf01ebbbdf
OWNER_MANUAL_ACCEPTANCE: PENDING
FINANCIAL_SYNC_CONTRACT_VERIFIED: PAYLOAD_ONLY; RECEIVER_UNVERIFIED
FINANCIAL_SYNC_POLICY_PROPOSED: A_IF_RECEIVER_CONFIRMS; OTHERWISE_B
FINANCIAL_SYNC_POLICY_APPROVED: NO
SEC001_LOCAL_CONTAINMENT: PASS_LOCAL_ONLY
SEC001_FIRST_EXECUTION_CARD: READY_FIREBASE_IAM
SEC001_ROTATION_AUTHORIZED: NO
SEC001_REMEDIATED: NO
RF03_CLIENT_CONFIRMATIONS: PENDING
RF03_RECONCILIATION_AUTHORIZED: NO
BACKUP_APPROVAL_CARD_READY: PASS_NOT_EXECUTED
BACKUP_EXECUTED: NO
PRODUCTION_MODIFIED: NO
PUSH_EXECUTED: NO
DEPLOYMENT_EXECUTED: NO
NEXT_OWNER_ACTION: CONFIRM_OWNER_MANUAL_ACCEPTANCE_AND_AUTHORIZE_FIRST_SEC001_CARD_OR_STOP
```
