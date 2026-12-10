# D9 — Runbook de despliegue (no ejecutar)

## Precondiciones

- Aprobación explícita del propietario para despliegue.
- SEC-001 contenido o excepción documentada.
- Política `financialSync` aprobada.
- Confirmaciones de Departamento 1 y fecha de corte diciembre/enero.
- Release candidate identificado por commit y worktree limpio.
- No usar `scripts/backup-production.ps1`: contiene credenciales inline expuestas.

## 1. Identificar producción y comparar

1. Obtener el proyecto Firebase productivo por el canal autorizado, sin copiar secretos.
2. Registrar versión de Hosting/Functions desplegada, hashes de artefactos, reglas e índices.
3. Comparar contra el commit candidato mediante `git diff <producción-documentada>..<candidate>`. No usar `firebase deploy --dry-run` por suposición: primero ejecutar `firebase --version` y `firebase deploy --help`, confirmar que la versión instalada documenta explícitamente esa opción y probarla únicamente en un proyecto aislado; si no está documentada, omitirla.
4. Confirmar compatibilidad frontend/backend: nombres de callable, campos de pagos, recibos, reglas e índices.

## 2. Respaldo y restauración aislada

1. Usar exportación oficial de Firestore y respaldo de Storage con identidad de mínimo privilegio.
2. Guardar el respaldo fuera del repositorio, cifrado y con acceso restringido.
3. Restaurar una copia en un proyecto aislado; verificar conteos, documentos representativos, archivos PDF y reglas aplicables.
4. Registrar hash, fecha, proyecto origen/destino y resultado sin incluir datos sensibles en el reporte.
5. El respaldo no autoriza todavía el despliegue.

## 3. Orden de despliegue

La nueva lectura tenant usa `tenantBankAccounts/{ownerScope}` y las reglas deben existir antes de que el frontend la consuma. Functions no depende técnicamente del orden de reglas para inicializar, pero el Hosting nuevo no debe publicarse antes de que rules/indexes y Functions estén saludables.

1. Validar configuración de secretos en el proveedor; no imprimir valores.
2. Aplicar Firestore rules/indexes y Storage rules solo si el diff fue revisado; esperar índices y verificar que la regla scoped rechace otro propietario y usuarios anónimos.
3. Desplegar Functions y esperar estado saludable.
4. Desplegar Hosting.
5. Ejecutar smoke tests contra un entorno autorizado: login admin/tenant, lectura de cargos, depósito, efectivo, recibo, historial y rechazo de métodos incompatibles. Los tests que escriben requieren autorización específica y fixtures aislados.

## 4. Transición diciembre/enero y Departamento 1

- No ejecutar scheduler como parte del despliegue.
- Mantener septiembre/octubre.
- No registrar noviembre sin fecha, importe, referencia y confirmación.
- No crear diciembre automáticamente si su estado no fue confirmado.
- Crear enero solo si la renovación está confirmada y el contrato vigente.
- Durante la transición, generar cargos por el período explícito y revisar duplicados por `tenantId_period`.

## 5. Protección financiera post-despliegue

- Antes del corte, anotar el último ID/fecha de pago y recibo observado; no borrar ni reescribirlo.
- Si se registran pagos durante la ventana, congelar solo nuevas operaciones con aviso explícito; no eliminar pagos existentes.
- Verificar que cash conserve `financialSyncStatus: not_applicable` y que depósitos no entren como alquiler ordinario.
- Cualquier error financiero debe quedar en revisión manual; no reintentar a ciegas ni cambiar el método del pago.

## 6. Rollback

Rollback de código únicamente: volver a la versión anterior de Functions/Hosting y verificar smoke tests. No restaurar una base completa como rollback automático.

- No eliminar cargos, pagos, recibos o depósitos registrados después del despliegue.
- Congelar temporalmente nuevas escrituras solo si el propietario lo autoriza y existe comunicación al usuario.
- Comparar el estado actual con el último respaldo y preservar documentos posteriores.
- Corregir código/configuración y reanudar operaciones después de verificar integridad.

## Verificación financiera y smoke tests

No probar `financialSync` contra el bot real. La prueba depende de la política aprobada: alternativa A usa un mock que recibe un ingreso de alquiler con método `cash`; alternativa B verifica que cash quede fuera y que exista un reporte de conciliación. Los depósitos solo se mockean como garantía separada si la API externa soporta ese concepto.

## Estado

Procedimiento preparado, no ejecutado. Producción no modificada, sin push y sin deploy.
