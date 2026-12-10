# D9 — SEC-001 y financialSync

## Alcance

Documento de preparación. No rota, revoca ni modifica credenciales productivas y no realiza llamadas financieras.

## SEC-001: inventario confirmado en el repositorio

| Servicio | Configuración | Tratamiento | Riesgo operativo |
|---|---|---|---|
| Firebase | `firebaseConfig` pública del frontend | No es secreto por sí sola; revisar dominio, reglas y restricciones | Confundir configuración pública con credenciales privadas |
| Firebase Admin / despliegue | cuentas gcloud, service accounts y archivos locales | Rotar/revocar solo después de inventario y acceso del propietario | Puede cortar deploys y emuladores |
| Mercado Pago | `MERCADO_PAGO_ACCESS_TOKEN`, `MERCADO_PAGO_WEBHOOK_SECRET` | Rotar y revocar tokens privados en el panel del proveedor | Checkout/webhooks y confirmaciones pueden interrumpirse |
| SMTP | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Cambiar contraseña/app-password y validar envío por canal seguro | Recibos y avisos por email pueden quedar pendientes |
| Twilio | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_FROM` | Rotar auth token; validar número/origen | SMS fallback puede interrumpirse |
| WhatsApp/Meta | `WHATSAPP_CLOUD_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_BUSINESS_ACCOUNT_ID` | Revocar token anterior y emitir uno nuevo con permisos mínimos | Avisos WhatsApp pueden interrumpirse |
| Claude | `CLAUDE_API_KEY` | Revocar y emitir nueva key con límites | Funciones asistidas pueden fallar |
| Integración financiera | `FINANCIAL_BOT_API_URL`, `FINANCIAL_BOT_API_SECRET` | Rotar secreto en ambos extremos y probar staging/local | Sincronización financiera puede quedar en error |

### Hallazgos de riesgo

- `scripts/backup-production.ps1` contiene material productivo inline y **no debe ejecutarse**. Debe reemplazarse por un procedimiento sin secretos en archivos.
- `scripts/auditoria.ps1` puede incluir contenidos completos de archivos `CREDENCIALES*`; no compartir reportes generados sin sanitizar.
- El repositorio no contiene prueba de rotación/revocación ya realizada. SEC-001 queda **NO REMEDIADO**.

### Procedimiento por servicio

1. El propietario abre el panel del proveedor y revoca/rota el secreto anterior sin copiarlo en chat, tickets ni repositorio.
2. Codex modifica únicamente la configuración autorizada del entorno, usando un canal seguro o el mecanismo oficial de secretos de Firebase; nunca recibe ni imprime el valor.
3. Se ejecuta una prueba mínima en entorno aislado/staging con valores sintéticos o secretos nuevos de prueba.
4. Se verifica el resultado observable: autenticación, webhook, email, SMS, WhatsApp, Claude o sync financiero según corresponda.
5. Se registra fecha, proveedor, identificador no sensible, responsable y resultado; no se registra el secreto.

### Fichas ejecutables SEC-001

| Orden | Servicio/credencial | Responsable | Acción | Sustitución | Verificación | Revocación/riesgo |
|---|---|---|---|---|---|---|
| 1 | Firebase/gcloud/service accounts | Propietario + administrador Firebase | Identificar cuentas activas y archivos locales; retirar copias expuestas | Nueva identidad de mínimo privilegio en Secret Manager/Firebase | Login/deploy en staging y lectura de logs sin valores | Revocar anterior después de prueba; puede bloquear deploy |
| 2 | Mercado Pago token/webhook secret | Propietario en Mercado Pago | Emitir credenciales nuevas y actualizar configuración autorizada | Configuración segura del entorno | Webhook/checkout sintético en staging | Revocar anterior después de recepción validada; puede cortar pagos |
| 3 | SMTP user/password | Propietario + proveedor de correo | Cambiar password/app-password | Secret manager/env seguro | Envío de prueba a buzón sintético | Revocar anterior; recibos email pueden quedar pendientes |
| 4 | Twilio SID/token/origen | Propietario en Twilio | Rotar token y validar origen | Secret manager/env seguro | SMS de prueba a número autorizado | Revocar anterior; SMS fallback se interrumpe |
| 5 | WhatsApp token/IDs | Propietario Meta | Rotar token con permisos mínimos | Secret manager/env seguro | Mensaje de prueba autorizado | Revocar anterior; avisos WhatsApp se interrumpen |
| 6 | Claude API key | Propietario Anthropic | Revocar y emitir key limitada | Secret manager/env seguro | Llamada de staging con límite | Revocar anterior; funciones IA fallan hasta actualizar |
| 7 | Financial bot secret | Propietario del bot + Codex configura sin ver valor | Rotar en ambos extremos | Secret manager/env seguro | Mock/staging `syncRentalPayment` | Revocar anterior; sync queda en error hasta coordinar |

Cada ficha requiere autorización específica, registro de identificador no sensible y resultado. No se copia ningún valor secreto en chat, commits, reportes o logs.

### Decisión requerida al propietario

Autorizar por separado: (a) inventario/contención, (b) rotación por proveedor, (c) despliegue de configuración nueva, y (d) verificación post-rotación. La rotación puede interrumpir el servicio indicado hasta completar ambos extremos.

## financialSync: comportamiento actual

- Solo sincroniza pagos que pasan a `approved` o `provider_confirmed`.
- La función callable exige `admin`/`superadmin` y recibe `paymentId`.
- Envía a `${FINANCIAL_BOT_API_URL}/syncRentalPayment` los campos `paymentId`, propietario, importe, fecha, unidad, inquilino, medio y período.
- El secreto viaja en `x-n8n-secret`; nunca debe exponerse en logs.
- Un pago en efectivo se marca `financialSyncStatus: "not_applicable"`; el trigger lo excluye y la callable lo rechaza. No se clasifica como transferencia.
- Un depósito de garantía no debe contabilizarse como ingreso ordinario de alquiler; requiere una política contable explícita antes de sincronizarlo.
- Si la sincronización falla, el pago queda con `financialSyncStatus: "error"`. La eliminación de un pago sincronizado marca `financeReversalRequired`, pero no se encontró una reversión externa implementada.

### Decisión pendiente

El propietario debe confirmar si el sistema financiero registra efectivo y depósitos en cuentas/categorías separadas. Hasta esa decisión, no cambiar `not_applicable`, no enviar efectivo al flujo de alquileres y no realizar llamadas financieras reales.
