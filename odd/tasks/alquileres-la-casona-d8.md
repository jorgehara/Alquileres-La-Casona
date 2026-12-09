# Alquileres La Casona D8 — local acceptance

Authorized isolated local acceptance for RF-01..RF-04. No push, deploy, production writes, real credentials, or original-worktree changes.

## Specs

1. "Cerrar las pruebas funcionales de depósitos y efectivo."
2. "Ejecutar la integración pendiente del generador mensual."
3. "Probar: Generación de diciembre 2026. Generación de enero 2027. Cambio de año. Vencimiento entre los días 1 y 10. Contrato activo. Contrato finalizado el 31/12/2026. Contrato vigente en enero. Obligación mensual existente. Ejecución repetida. Ejecución concurrente. Pago atrasado de un período anterior."
4. "Preparar y probar localmente la transición desde la modalidad anterior hacia la nueva."
5. "No crear cargos reales. No ejecutar el scheduler productivo."
6. "Preparar una ficha concreta de regularización" for Department 1 without changing September/October or registering November without confirmation.
7. "Generar un único informe: docs/newversion/alquileres-la-casona-d8-local-acceptance.html"

## Tasks

- T1 S1-S3 route: implement deterministic local clock seam and RF-02 emulator matrix; commit pending.
- T2 S4-S5 route: produce synthetic transition dry-run plan without writes; commit pending.
- T3 S6 route: write Department 1 reconciliation sheet/report section; commit pending.
- T4 S7 route: run final checks and update D8 report; commit pending.

## Log

L1: "# ALQUILERES-LA-CASONA — D8 FINAL LOCAL ACCEPTANCE"
L2: Owner accepts 17ceb84 D7 evidence and authorizes local corrections, emulators, synthetic fixtures, Playwright, functional tests, local commits, and evidence generation; prohibits push, deploy, production writes, real data, production credentials, and original-worktree changes.
