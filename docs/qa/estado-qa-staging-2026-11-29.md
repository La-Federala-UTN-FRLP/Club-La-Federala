# Estado QA staging · 29/11/2026

- **Fecha:** 2026-11-29 · **Ambiente:** Staging (Firebase Hosting `la-federala-staging-utn.web.app`, Cloud Run `federala-staging-api`, Cloud SQL privado y bucket GCS privado).
- **Base de código:** `main` en `12b9289` (incluye #383 a #386).
- **Datos:** dataset de demostración del PR #386, más los datos de prueba con prefijo `QA-E2E` (ver [Datos creados en staging](#datos-creados-en-staging)).
- **Issues:** cierra #301; aporta evidencia a #302, que queda abierta (faltan 10 recorridos y la cadena completa con documento). Estado local previo: [estado-qa-local-2026-11-27.md](estado-qa-local-2026-11-27.md).
- **Estado general:** 0 bugs P0 y 0 P1 abiertos. Quedan abiertos 1 bug P2 (bug 30) y 3 bugs P3 (13, 28 y 29).

## Catálogos de casos

Los identificadores (DOC-xx, E2E-xx, REP-xx) corresponden a la Guía de QA funcional v1.0 (341 casos), que es la base del registro Excel de QA. No son los IDs de la matriz G4 del PR #380 (52 casos), aunque algunos coinciden en el nombre.

La tabla muestra qué casos de la guía se usaron en esta corrida para cada área de la matriz G4. Es una correspondencia por área, no uno a uno.

| Área G4 | Casos de la guía usados en esta corrida |
|---|---|
| Sesión y roles | E2E-13 y E2E-14 |
| Agencia A y espejo B | E2E-14 y DOC-02 |
| Documentos | Los casos ejecutados entre DOC-01 y DOC-19 |
| Cadena comercial | E2E-02, E2E-05 y E2E-06 |
| Reportes | REP-07 |

## Evidencia

Resultados por caso en el registro Excel de QA del equipo (`La_Federala_QA_Registro.xlsx`, hojas Casos y Bugs), actualizado el 29/11.

## Smoke

| Prueba | Resultado |
|---|---|
| `GET /health` | 200 |
| Request sin token | 401 |
| Request con token inválido | 401 |
| Login con campos vacíos | 400 |
| CORS desde Hosting | OK |

## Roles

Se probó con los 5 usuarios demo del dataset, uno por rol.

| Rol | Verificado |
|---|---|
| ADMINISTRADOR | Ve todo: 311 lotes, 26 reservas, 20 ventas, 63 personas, 3 inmobiliarias, 16 prioridades, 8 usuarios y 9 fracciones. |
| GESTOR | Ve todo, incluida la deuda y los lotes NO_DISPONIBLE. Documentos de venta y URL firmada: 200. Reportes OK. |
| TECNICO | Lotes sin deuda; filtro por deudor → 400. Reservas, ventas, prioridades, inmobiliarias, usuarios y reportes → 403. Boleto → 404; plano → 200. Menú: solo Personas. Tabla de lotes con ID, Estado, Subestado y Superficie. |
| INMOBILIARIA A (id 1) | 307 lotes, sin NO_DISPONIBLE ni deuda. Solo ve documentos de sus ventas (2, 7 y 13). Boleto ajeno y URL firmada ajena → 404; archivos de una venta ajena → 404. Usuarios, inmobiliarias y ventas → 403. |
| INMOBILIARIA B (id 3) | Solo sus 4 reservas, 2 prioridades y 10 clientes. Documentos de la inmobiliaria A → 404. |

## Archivos con GCS real (#301)

| Prueba | Resultado |
|---|---|
| Subir IMAGEN y PLANO | 201 |
| URL firmada y descarga | 200; el contenido descargado coincide con el subido |
| Plano del dataset (PDF de 1,3 KB) en la pantalla | Llega completo desde GCS (PDF válido) al visor de la pantalla, que muestra sus aprobaciones. |
| Sustituir un PLANO | 200; el anterior queda ELIMINADO |
| Sustituir una IMAGEN | 400 (la regla no lo permite) |
| Eliminar → restaurar → eliminar → purgar | 204 / 200 / 204 / 204; después, 404 |
| INMOBILIARIA: aprobar, eliminar, purgar y restaurar | 403 |
| `Content-Disposition` desde el navegador | Visible: el Excel se descarga como `reporte-inventario_corte-2026-11-29.xlsx` |

Los archivos de prueba se purgaron al terminar. La exposición de `Content-Disposition` en CORS era una observación pendiente del estado local del 27/11: queda verificada.

**Casos del registro**

| Estado | Casos |
|---|---|
| PASS | DOC-01, DOC-02, DOC-03, DOC-04, DOC-08, DOC-09, DOC-10, DOC-13, DOC-14, DOC-15, DOC-17 y DOC-19 |
| FAIL | DOC-05 (bug 29) |

## Recorridos E2E (#302)

Sobre el lote 15-41, con la reserva 27 (`QA-E2E-R1`) y la venta 21 (`QA-E2E-V1`).

La cadena ejecutada fue Reserva → Venta → Plan → Pago, con un cliente del dataset. El paso Documento y el alta de Persona no se encadenaron en esta corrida.

| Paso | Resultado |
|---|---|
| Reserva `QA-E2E-R1` | 201; el lote queda RESERVADO |
| Segunda reserva sobre el mismo lote | 400 |
| Contraoferta y aceptación | Reserva ACEPTADA, con 3 ofertas |
| Venta sin el cliente de la reserva entre los compradores | 400 |
| Venta `QA-E2E-V1` | 201; el lote queda VENDIDO |
| Segunda venta sobre el mismo lote | 400 |
| Plan con un total distinto de venta − seña | 400 |
| Plan de 2 cuotas (cuotas 110 y 111) | 201 |
| Pago parcial de la cuota 1 (`QA-E2E-P1`, 10.000) | 201 |
| Pago mayor al saldo (20.000) | 409; no se registra |
| Pago del resto de la cuota 1 (`QA-E2E-P3`, 12.125) | 201; la cuota 1 queda PAGA |
| Recargo sobre una cuota no vencida | 409 |
| Pago parcial de la cuota 2 (`QA-E2E-P4`, 5.000) | 201 |
| Reporte de ventas | Incluye la venta 21 |

**Cifras de la venta 21 (USD)**

| Concepto | Monto |
|---|---|
| Venta (precio del lote 44.750 + 500 de la contraoferta aceptada) | 45.250 |
| Seña | 1.000 |
| Plan (venta − seña), en 2 cuotas de 22.125 | 44.250 |

| Etapa | Pagado | Pendiente |
|---|---|---|
| Al terminar el recorrido E2E (1.000 + 10.000 + 12.125 + 5.000) | 28.125 | 17.125 |
| Después de la prueba de concurrencia (+10.000 de `QA-E2E-C1`) | 38.125 | 7.125 |

**Casos del registro en PASS:** E2E-02, E2E-05, E2E-06, E2E-13, E2E-14 y REP-07.

## Concurrencia

Re-test de los bugs 18, 22, 23 y 24, que quedan validados en staging.

| Prueba | Resultado | Bug |
|---|---|---|
| 2 reservas simultáneas sobre el lote 15-40 | Una 201 (reserva 28, `QA-E2E-R4`) y otra 409 | Bug 18 |
| 3 ventas simultáneas sobre el lote 15-40 | Una 201 (venta 22, `QA-E2E-V3`) y dos 409 | Bug 23 |
| 2 pagos simultáneos de 10.000 sobre la cuota 2 de la venta 21 (saldo 17.125) | Uno 201 (`QA-E2E-C1`) y otro 409; sin sobrecobro | Bug 22 |
| Pasar a No Disponible el lote 15-40, con venta en curso | 409 | Bug 24 |

Los requests rechazados con 409 no crearon registros.

## Bugs y observaciones

0 bugs P0 y 0 P1 abiertos. Quedan abiertos 1 bug P2 (bug 30) y 3 bugs P3 (13, 28 y 29).

**Abiertos**

| Bug | Prioridad | Caso | Descripción |
|---|---|---|---|
| Bug 13 | P3 | — | Después del logout, el botón Atrás del navegador muestra la vista cacheada, sin exponer datos nuevos. |
| Bug 28 | P3 | VEN-08 | Un número de venta repetido responde 409 con el mensaje genérico "Violación de unicidad." en lugar de avisar que ese número ya existe. |
| Bug 29 | P3 | DOC-05 | Subir un archivo a un lote inexistente responde 500. |
| Bug 30 | P2 | DOC-07 | Se acepta un archivo con un tipo MIME falso: se valida según lo que declara el navegador. |

**Riesgo residual del bug 30**

- **Riesgo:** un usuario con permiso de subida puede subir contenido disfrazado (un tipo de archivo que no es el que declara) que después otro usuario descarga.
- **Controles vigentes:** autenticación y RBAC para subir (ADMINISTRADOR, GESTOR y TECNICO); lista de extensiones permitidas; límite de tamaño; bucket privado; URL firmada temporal. Los objetos se sirven desde `storage.googleapis.com` como `application/octet-stream`, fuera del origen de la aplicación.
- **Control faltante:** validar el contenido real del archivo.

Se acepta como P2 abierto para staging, con aceptación explícita del equipo en este PR.

**Observaciones**

- Se puede purgar un archivo activo sin darlo de baja antes. Falta decidir si se exige la baja previa.
- Los objetos se sirven como `application/octet-stream`.
- El lote de prueba 958818111-1 tiene una reserva y una prioridad, y no se puede borrar desde la aplicación.
- Al intentar borrar un lote con historia, el mensaje "No pude eliminar el lote" no indica el motivo.

## No ejecutado

| Casos | Motivo |
|---|---|
| DOC-20 y DOC-27 | Requieren una falla del storage, que no se provoca en staging. |
| DOC-21 y DOC-22 | Las aprobaciones se vieron en el plano del dataset, pero no se cambió ninguna desde la pantalla. |
| DOC-29 | No se esperó a que venciera la firma para reabrir el archivo. |
| E2E-03, E2E-04, E2E-07, E2E-08, E2E-09, E2E-10, E2E-11, E2E-12, E2E-15 y E2E-16 | Sin ejecutar en esta corrida. |
| REP-08 a REP-10 | Requieren llamar al proveedor de IA real (costo y cupo diario); quedan fuera de esta corrida. |

## Datos creados en staging

Todos los registros de prueba llevan el prefijo `QA-E2E`. Los requests rechazados (`QA-E2E-R3`, `QA-E2E-V4`, `QA-E2E-V5`, `QA-E2E-P2` y `QA-E2E-C2`) no crearon registros.

| Tipo | Registros | Origen |
|---|---|---|
| Reservas | 27 (`QA-E2E-R1`) y 28 (`QA-E2E-R4`) | Recorrido E2E y concurrencia |
| Ventas | 21 (`QA-E2E-V1`) y 22 (`QA-E2E-V3`) | Recorrido E2E y concurrencia |
| Plan de pago | Venta 21, cuotas 110 y 111 | Recorrido E2E |
| Pagos (venta 21) | `QA-E2E-P1`, `QA-E2E-P3` y `QA-E2E-P4` | Recorrido E2E |
| Pagos (venta 21) | `QA-E2E-C1` | Concurrencia |
| Lotes | 15-41 y 15-40 quedaron VENDIDOS | Recorrido E2E y concurrencia |

**Decisión:** se conservan como evidencia trazable de los recorridos. Están identificados con el prefijo `QA-E2E`, no afectan la demo y su limpieza queda a cargo del equipo con las herramientas de administración.
