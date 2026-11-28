# Estado QA local · 27/11/2026

- **Fecha:** 2026-11-27 · **Ambiente:** Local (base QA en Docker `federala-qa-db`, datos de `npm run seed:qa`; ver [preparación del entorno](preparacion-entorno-qa.md)).
- **Base de código:** `main` al 27/11 (incluye #375, #376 y #377, commit `4e1338e`).
- **Issues:** cierra #299 y #300. Quedan abiertos #301 y #302, que dependen de staging.
- **Estado general:** 187 casos PASS y 0 FAIL. Sin bugs P0, P1 ni P2 abiertos: quedan 2 bugs P3.

## Alcance

QA funcional en ambiente local sobre la guía de QA (341 casos): PostgreSQL 16 en Docker (`federala-qa-db`), datos de `npm run seed:qa` y backend QA en el puerto 3001. Cubre la regresión sobre `main` al 27/11 (incluye #375, #376 y #377, commit `4e1338e`), por API (`qa:api`) y en el navegador.

No incluye lo que necesita storage real ni los recorridos E2E: se verifica en staging (ver [Pendiente en staging](#pendiente-en-staging)).

## Resumen del registro

| Estado | Casos |
|---|---|
| PASS | 187 |
| FAIL | 0 |
| Sin ejecutar | 154 |
| **Total** | **341** |

## Resultado por módulo

| Módulo | PASS | FAIL | Sin ejecutar | Total |
|---|---|---|---|---|
| 01 Acceso | 13 | 0 | 7 | 20 |
| 02 Tablero | 8 | 0 | 11 | 19 |
| 03 Lotes | 9 | 0 | 15 | 24 |
| 04 Mapa | 7 | 0 | 12 | 19 |
| 05 Personas | 19 | 0 | 8 | 27 |
| 06 Inmobiliarias | 9 | 0 | 7 | 16 |
| 07 Reservas | 29 | 0 | 1 | 30 |
| 08 Prioridades | 22 | 0 | 1 | 23 |
| 09 Ventas | 21 | 0 | 2 | 23 |
| 10 Pagos | 30 | 0 | 2 | 32 |
| 11 Documentos | 3 | 0 | 26 | 29 |
| 12 Usuarios | 5 | 0 | 11 | 16 |
| 13 Expiraciones | 7 | 0 | 5 | 12 |
| 14 Reportes e IA | 0 | 0 | 10 | 10 |
| 15 Transversal | 5 | 0 | 20 | 25 |
| 16 E2E | 0 | 0 | 16 | 16 |
| **Total** | **187** | **0** | **154** | **341** |

## Regresión del 27/11

### API (`qa:api`)

- `npm run qa:api`: **38/38 casos PASS** (106 subcasos, 0 FAIL), con restauración de datos OK.
- Detalle en [api-permisos-2026-11-27.md](resultados/api-permisos-2026-11-27.md) y [api-permisos-2026-11-27.csv](resultados/api-permisos-2026-11-27.csv).

### Navegador

| Área | Prueba | Resultado |
|---|---|---|
| Acceso | Login | OK |
| Acceso | Request con token inválido (401) | Cierra la sesión y redirige a `/login` |
| Archivos | Subir un formato no permitido | 400 |
| Archivos | Boleto sin venta | 400 |
| Archivos | Listar y aprobar | OK |
| Reportes | Inventario y catálogo de fracciones | OK |
| Reportes | Filtros inválidos | 400 de validación |
| Reportes | Exportar a Excel | Descarga el `.xlsx` con el nombre correcto |

## Bugs

28 bugs registrados.

| Estado | Bugs | Cantidad |
|---|---|---|
| Corregidos o validados | 1 a 12, 14 a 18, 20, 22 a 25 y 27 | 23 |
| Descartados por decisión del equipo | 19, 21 y 26 | 3 |
| Abiertos | 13 y 28 | 2 |

**Re-test del 27/11 en el navegador:** bugs 8, 10, 12 y 16 → PASS.

**Abiertos (P3)**

| Bug | Caso | Descripción |
|---|---|---|
| Bug 13 | — | Después del logout, el botón Atrás del navegador muestra la vista cacheada, sin exponer datos nuevos. |
| Bug 28 | VEN-08 | Si se carga un número de venta repetido, la API responde 409 con el mensaje genérico "Violación de unicidad." en lugar de avisar que ese número ya existe. |

## Pendiente en staging

Por esto los issues #301 y #302 quedan abiertos.

### Storage real (#301)

Casos que necesitan subir, firmar o borrar binarios: DOC-03, DOC-04, DOC-08, DOC-09, DOC-17, DOC-19, DOC-20, DOC-26, DOC-27, DOC-29, LOT-43, MAP-06 y MAP-07.

### Recorridos E2E (#302)

E2E-01 a E2E-16.

### Observaciones a verificar en staging

- Subir un archivo a un lote inexistente responde 500.
- Se puede purgar un archivo activo por API.
- El tipo MIME se valida según lo que declara el navegador.
- Verificar que CORS exponga `Content-Disposition`, que necesita el nombre del archivo exportado.

## Limitaciones del entorno local

El storage es dummy: `.env.qa` usa valores ficticios de `SUPABASE_*`, así que subir, firmar URL y purgar archivos responden 500. Los archivos del seed son solo metadata. Detalle en [Storage desactivado](preparacion-entorno-qa.md#storage-desactivado).
