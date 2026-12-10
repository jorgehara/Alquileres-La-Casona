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

`SEC001_ROTATION_AUTHORIZED: NO`. Primera operación concreta propuesta: rotar únicamente la contraseña de la cuenta Firebase Auth usada por el script histórico, cuyo valor no se imprime, cerrar sus sesiones activas y verificar que no haya otro consumidor legítimo. La evidencia está en `a72b3af:scripts/backup-production.ps1` (POST a Identity Toolkit `signInWithPassword`, email/password inline y lectura posterior de Firestore del proyecto `alquileres-la-casona`). Dependencia conocida: solo ese script histórico; el script quedó deshabilitado en `faa11e1`, por lo que no requiere sustitución en producción. Verificación: confirmar login de una cuenta administrativa nueva/controlada, revisar Audit Logs y comprobar que el login de la cuenta antigua falle. Revocación: deshabilitar/eliminar la cuenta antigua después de confirmar sustitución. Riesgo: pérdida de acceso del flujo histórico y cualquier consumidor no inventariado. Esta operación requiere autorización específica; no se ejecutó. La contención local evita que `scripts/auditoria.ps1` copie contenido de archivos `CREDENCIALES*`; no revoca secretos históricos.

## Departamento 1

No se modifica ningún registro. Después de recibir fecha, importe, referencia y período de transferencia; estado financiero de diciembre; fecha de corte; y renovación de enero, las operaciones aprobables serán: (1) localizar duplicados por tenant/período/referencia, (2) decidir noviembre, (3) evaluar diciembre independientemente de enero, (4) crear diciembre solo con confirmación, y (5) crear enero solo con renovación vigente. Septiembre/octubre se preservan y noviembre no se registra ahora.

## Tarjeta definitiva de aprobación de respaldo — no ejecutar

- **Proyecto de origen confirmado por el procedimiento histórico:** `alquileres-la-casona`. El bucket de origen debe leerse en Firebase/Cloud Storage al momento autorizado; no se debe inferir un nombre.
- **Destino aislado:** un proyecto GCP nuevo o explícitamente designado por el propietario, `<ISOLATED_PROJECT_ID>`, con Firebase habilitado; nunca el emulador habitual.
- **Bucket autorizado:** `<BACKUP_BUCKET>` creado en una región aprobada, IAM mínimo para la operación y cifrado administrado; no guardar dumps en el repositorio ni en el equipo.
- **Alcance:** Firestore completo (documentos, colecciones, metadatos de exportación), Storage completo (objetos y metadatos), Firebase Auth mediante export/import oficial separado si se requiere validar usuarios; no incluir secretos ni credenciales en el informe.
- **Consistencia:** congelar escrituras productivas durante cada export o registrar una ventana de corte; ejecutar Firestore y Storage en una ventana identificada, conservar timestamp/manifest y documentar cualquier escritura posterior como delta no respaldado.
- **Configuración necesaria:** reglas Firestore/Storage, índices `firestore.indexes.json`, configuración de Functions y variables/secretos deben versionarse o anotarse por separado; nunca incluir valores secretos en el backup card.
- **Costos estimados antes de aprobar:** Firestore export/import + Storage temporal + operaciones y eventual egress; importe exacto depende del tamaño de documentos/objetos, región y retención. El propietario debe obtener la cotización de Billing para esos parámetros antes de autorizar; no se puede inventar un monto sin medir producción.
- **Retención propuesta:** 30 días, dos copias con timestamps distintos durante la ventana de transición; eliminación posterior requiere autorización separada.
- **Export Firestore:** `gcloud firestore export gs://<BACKUP_BUCKET>/firestore/<TIMESTAMP> --project=alquileres-la-casona --database='(default)'`.
- **Copia Storage:** `gcloud storage rsync gs://<PRODUCTION_STORAGE_BUCKET> gs://<BACKUP_BUCKET>/storage/<TIMESTAMP> --recursive`.
- **Restauración comprobable y aislada:** `gcloud firestore import gs://<BACKUP_BUCKET>/firestore/<TIMESTAMP> --project=<ISOLATED_PROJECT_ID> --database='(default)'`; copiar Storage al bucket aislado, aplicar reglas/índices/configuración sin secretos, comprobar conteos, documentos representativos, archivos y login de prueba sintético.
- **Auth:** no restaurar usuarios productivos al emulador; si se requiere prueba de Auth, usar el flujo oficial en el proyecto aislado, con autorización específica y datos protegidos.
- **Autorización necesaria:** proyecto aislado, bucket, ventana de corte, retención, presupuesto y alcance Auth.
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
