# D9 — Demostración local

Todos los datos son sintéticos. El proyecto Firebase es `demo-alquileres-la-casona`.

## Inicio

Desde `Alquileres-La-Casona-rf04`:

```bash
npm run build:functions
firebase emulators:start --project demo-alquileres-la-casona --only auth,firestore,functions,hosting,storage
```

En otra terminal, con los emuladores ya arriba:

```bash
node scripts/prepare-d9-demo.mjs
```

URL: http://127.0.0.1:5000/

La preparación borra únicamente las colecciones del emulador y recrea el escenario sintético. Falla antes de limpiar si `GCLOUD_PROJECT` no es `demo-alquileres-la-casona` o si Firestore/Auth/Storage/Functions no apuntan a hosts locales.

## Credenciales sintéticas

- Administrador: `d9-admin@example.test` / `D9Demo123!`
- Inquilino: `d9-tenant@example.test` / `D9Demo123!`

No son credenciales productivas.

## Escenario

- Inquilino: `d9-demo-tenant`, Inquilino Sintético D9.
- Unidad activa: `d9-demo-unit`, Departamento Demo D9.
- Contrato vigente: 2026-01-01 a 2027-12-31.
- Obligación actual pendiente: `d9-demo-current`, período calculado al ejecutar el reset con `America/Argentina/Buenos_Aires`.
- Obligación histórica vencida: `d9-demo-historical`, período inmediatamente anterior al actual.
- Escenario separado de cambio de año: `demoScenarios/d9-january-2027`, no se presenta como cargo del mes actual.

## Recorrido

1. Entrar como administrador.
2. Abrir **Registrar depósito de garantía**, seleccionar el inquilino, cargar importe y fecha, confirmar y descargar el recibo. Verificar que `d9-demo-current` siga pendiente.
3. Abrir **Registrar pago en efectivo**, seleccionar `d9-demo-current`, confirmar el importe exacto, descargar el recibo y consultar historial.
4. Cerrar sesión y entrar como inquilino para revisar el cargo actual, la obligación histórica y el historial de recibos.
5. RF-02: consultar la evidencia de diciembre 2026/enero 2027 en `evidence/d8-rf02-generator.json`; el cargo demo usa el mes actual de Buenos Aires y enero 2027 queda en `demoScenarios/d9-january-2027`; no ejecutar el scheduler productivo.
6. RF-03: revisar únicamente la simulación sin escritura en `evidence/d8-transition-dry-run.json`.

## Reinicio de datos

Con los emuladores arriba:

```bash
node scripts/prepare-d9-demo.mjs
```

Esto restablece el escenario. Para detener:

```bash
Ctrl+C
```

No usar este procedimiento contra un proyecto Firebase productivo.
