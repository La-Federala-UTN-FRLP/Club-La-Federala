# Issue 410 · Rendimiento y experiencia de usuario

Rama `perf/410-rendimiento-ux`, creada en un worktree propio desde `origin/main`. SHA base `a3b5c927b4a18fdfc13fbe9a5a1e3091c3bdcdb6`, cotejado con el `main` canónico. El listado de PR abiertos estaba vacío al iniciar. Los escenarios emplean datos sintéticos, respuestas HTTP simuladas, almacenamiento simulado en las pruebas y PostgreSQL 17 local descartable.

## Resolución del diagnóstico v1.0

| Hallazgo | Reproducción | Resolución |
|---|---|---|
| A2-004 | Cada fila con menú de operaciones pidió `GET /prioridades?loteId=…&estado=ACTIVA` aunque `GET /lotes` ya informaba `prioridad`. | La tabla usa el arreglo de prioridades activas conservado por el adaptador. `[]` habilita Registrar Prioridad en los estados que lo permiten. Cualquier registro, incluso `{id}`, acredita que hay una prioridad. Un campo ausente o inválido deja la acción deshabilitada con una explicación. |
| A1-007 | Cada uno de los cinco formularios descargó el padrón accesible al abrir y filtró la copia en el navegador. | Selector compartido con búsqueda remota acotada. Los formularios guardan los IDs y mantienen los datos de las personas seleccionadas por separado. Ventas consume los compradores incluidos en su propia respuesta. |
| A2-003 | El mapa consultó ventas de un lote vendido para INMOBILIARIA y TÉCNICO. INMOBILIARIA además recibió la acción «Ver Venta». | El panel aplica el permiso de lectura antes de consultar. Solo ofrece abrir una operación que la lectura autorizada devolvió. Registrar Reserva, Editar lote y Ver Detalle Completo tienen sus propios permisos. |

El listado y el detalle del lote comparten la misma proyección de prioridad activa. Tras un alta de prioridad, reserva o venta desde el tablero, una lectura puntual del **lote modificado** actualiza la fila con la respuesta del servidor. El listado, la paginación y el filtrado consumen esa proyección sin lecturas de prioridad por fila. El servidor conserva la validación comercial frente a cambios concurrentes. Una prioridad ajena o de CCLF se reduce a su ID para la inmobiliaria.

## Búsqueda remota

- El campo envía `GET /personas?q=…&limit=10` tras **300 ms** sin cambios en el término normalizado y con al menos **dos letras o dígitos**. Los espacios repetidos se colapsan. Durante la espera se muestra «Buscando…». Se distinguen el resultado vacío y el error sin reintentos automáticos.
- El transporte HTTP existente recibe `AbortSignal`. Al cambiar la búsqueda, cerrar el selector, cambiar de entidad o cambiar de usuario, se cancela la petición y se descarta cualquier respuesta tardía. El transporte conserva el tratamiento de 401 y 403. La identidad de sesión delimita también los formularios con selecciones.
- PostgreSQL busca todos los términos como subcadenas literales entre nombre, apellido, razón social, tipo y valor de identificador, CUIL histórico, email y contacto. Ignora mayúsculas y marcas diacríticas y admite identificadores numéricos con puntos o guiones. El contrato de respuesta sigue siendo `{success, message, personas, total}`. El orden es fecha de alta descendente y, en empate, ID descendente. El límite se aplica a las coincidencias autorizadas y `total` cuenta el conjunto completo.
- En la línea base, el servidor comparaba una cadena contra un campo y el adaptador de frontend omitía `q`. El filtro local sí cruzaba términos entre campos e ignoraba tildes. Se recuperó esa capacidad en PostgreSQL 17 con funciones incorporadas y parámetros enlazados. La consulta usa la vista, el estado y la inmobiliaria autorizados antes de filtrar y limitar. La carga de relaciones vuelve a aplicar el filtro Prisma.
- ADMINISTRADOR y GESTOR pueden listar estados operativos según el contrato existente. TÉCNICO recibe personas operativas. La API fuerza `MIS_CLIENTES` para INMOBILIARIA y excluye personas ajenas, eliminadas, miembros familiares, propietarios, copropietarios e inquilinos activos. Las búsquedas de formularios usan las vistas y estados predeterminados. La pantalla Personas conserva su listado completo para administración y filtrado local.
- La selección simple conserva el ID y su etiqueta mientras se escribe o borra otro término. Escape o salir del campo vuelve a mostrar la selección sin la consulta en curso. Los selectores múltiples muestran la lista elegida aparte y excluyen del resultado a las personas ya elegidas y, en copropiedad, al titular principal. La exclusión visual opera sobre los diez resultados recibidos, por lo que se puede precisar el término si los primeros resultados ya están seleccionados.

| Formulario | Fuente y comportamiento verificado |
|---|---|
| LoteCrearCard | Conserva carga de fracciones y validación de alta. El principal y los copropietarios se seleccionan con la misma búsqueda. Cambiar a un principal ya elegido como copropietario lo retira de ese conjunto. |
| LoteEditarCard | Conserva referencia del lote, titular principal, copropietarios e inquilino informado, incluso en asociaciones históricas. Distingue `[]` de copropietarios desconocidos. Las pruebas de #427 y PR #433 cubren promoción de copropietario y precondiciones de titularidad. |
| ReservaCrearCard | Busca al cliente en el ámbito efectivo del usuario. Conserva lote fijado, validaciones y montos. El cuerpo HTTP conserva `clienteId` y el adaptador envía `inmobiliariaId: null` cuando la inmobiliaria se deriva del actor. |
| VentaCrearCard | Conserva compradores múltiples, lote y catálogo de inmobiliarias. La reserva activa aporta oferta inicial y moneda, la aceptada aporta oferta actual y moneda. El cuerpo conserva comprador principal, lista de compradores y montos. |
| VentaEditarCard | La venta de detalle aporta compradores existentes. Se conservan las asociaciones históricas al agregar compradores y se mantienen los requisitos de edición, corrección financiera y documentación. |

## Permisos del panel del mapa

| Acción | Capacidad | Condición de presentación y lectura |
|---|---|---|
| Reservar | `RES_CREATE` | Lote DISPONIBLE, EN_PROMOCION o CON_PRIORIDAD. Las reglas de creación y el ownership se validan en el servidor. |
| Ver Reserva | `RES_VIEW` | Lote RESERVADO. El listado de reservas activas se encuentra acotado por lote y ownership. Inmobiliaria necesita una reserva de su inmobiliaria para mostrar la acción. El detalle completo del lote reutiliza el resultado del panel. |
| Ver Venta | `SALE_VIEW` | Lote VENDIDO con venta devuelta por listado. ADMINISTRADOR y GESTOR tienen acceso al listado y al detalle de ventas. |
| Editar lote | `LOT_EDIT` | ADMINISTRADOR, GESTOR y TÉCNICO conservan el editor con sus restricciones por campo. |
| Ver Detalle Completo | `LOT_VIEW` | Los cuatro roles pueden ver el lote cuando el servidor lo devuelve. Sigue visible el estado comercial con los campos autorizados. |

El ingreso a un módulo y el permiso de la acción se comprueban por separado. La ruta de ventas propias de una inmobiliaria tiene otro contrato y queda fuera de esta vista. Una reserva vacía o denegada no habilita el detalle de la operación. El panel conserva el descarte de respuestas de otro lote o sesión y la renovación de la firma de la imagen visible. La matriz ejercita 28 combinaciones de rol y estado, incluyendo ALQUILADO como caso defensivo. En el modelo vigente, ALQUILADO también se representa mediante el campo de ocupación.

## Medición comparativa

La prueba `frontend/src/issue410.medicion.test.jsx` renderiza componentes reales con Vitest y jsdom e intercepta `fetch` detrás del transporte y los adaptadores reales. El servidor simulado devuelve el contrato y los estados esperados para cada fixture. Cuenta solicitudes iniciadas, registros del JSON y bytes UTF-8 del JSON antes de compresión. Incluye el listado de lotes y las lecturas automáticas del panel. Para personas contabiliza solo tráfico de `/personas`. El flujo de 50 filas empieza con 25 y cambia el tamaño a 50. La búsqueda envía siete cambios de texto de `p` a `persona`, separados por 40 ms en un reloj controlado, y avanza tras la última pulsación.

| Lotes renderizados | Listado antes → después | Solicitudes adicionales de prioridad | Total antes → después |
|---:|---:|---:|---:|
| 10 | 1 → 1 | 10 → 0 | 11 → 1 |
| 25 | 1 → 1 | 25 → 0 | 26 → 1 |
| 50 | 1 → 1 | 50 → 0 | 51 → 1 |

| Métrica de `/personas` por formulario | Antes | Después |
|---|---:|---:|
| Registros al abrir | 250 | 0 |
| Solicitudes al abrir | 1 | 0 |
| Registros durante la búsqueda | 0, filtrado local del padrón | 10 |
| Solicitudes por secuencia de escritura | 0 | 1 |
| Bytes de respuesta al abrir | 37.810 | 0 |
| Bytes de respuesta durante la búsqueda | 0 | 1.508 |

La tabla se aplica a cada formulario por separado. La secuencia completa de apertura y una búsqueda pasó de 37.810 a 1.508 bytes de personas con este fixture. Escribir durante más tiempo, con pausas de 300 ms o más, puede iniciar varias búsquedas. El caso controlado de dos respuestas fuera de orden comprueba que solo la última actualiza los resultados.

| Escenario del mapa, al abrir | Solicitudes antes → después | Consulta de operación | 403 simulado |
|---|---:|---|---:|
| INMOBILIARIA, lote VENDIDO | 3 → 2 | Ventas → ninguna | 1 → 0 |
| ADMINISTRADOR, lote VENDIDO | 3 → 3 | Ventas → Ventas | 0 → 0 |
| GESTOR, lote RESERVADO | 3 → 3 | Reservas → Reservas | 0 → 0 |
| TÉCNICO, lote VENDIDO | 3 → 2 | Ventas → ninguna | 1 → 0 |

Los conteos son observaciones del arnés local. Las pruebas de PostgreSQL ejercitan búsqueda, filtros y proyección real. La latencia productiva, la compresión y la distribución de volumen de un entorno desplegado quedan sin medición.

### Reproducción

Ejecutar desde `frontend` en la rama. Para la medición anterior, extraer `frontend` del SHA base en un directorio temporal, copiar solo la prueba de medición y usar el mismo lockfile y dependencias. Activar `ISSUE410_BASELINE` exclusivamente para esa copia. Los valores de las tablas se obtienen de las líneas JSON.

```powershell
$env:ISSUE410_MEASURE = '1'
npm.cmd test -- src/issue410.medicion.test.jsx

# En la copia del SHA base
$env:ISSUE410_BASELINE = '1'
npm.cmd test -- src/issue410.medicion.test.jsx
```

## Pruebas y evidencia

| Validación | Resultado local |
|---|---|
| Medición sobre la base | 12/12 |
| Vitest general | 377/377 en 42 archivos, incluidas las pruebas dirigidas de lotes, cinco formularios, ventas, mapa, sesión y documentos. |
| ESLint baseline y pruebas del baseline | 0 errores nuevos. 86 errores heredados frente a un baseline de 96, 49 advertencias y 12/12 pruebas del baseline. Archivo de baseline sin cambios y comparación contra el SHA base aprobada. |
| Guardas de preparación y transporte | 9/9 |
| Build Vite y Hosting | Build estándar y Hosting con URL ficticia aprobados. El guard rechazó Hosting sin URL con exit 1. Se verificó la URL ficticia en el bundle y la existencia de dist/index.html. Vite informó el aviso de tamaño de chunks. |
| Prisma validate, typecheck y build | Aprobados en Windows, incluida generación y copia del cliente en el build. |
| Jest unitario, contratos HTTP y paridad OpenAPI | 4.747/4.747 en 131 suites |
| Integración PostgreSQL 17 | 478/478 en 29 suites con PostgreSQL 17.12 y las 74 migraciones de la base. |
| Docker | Builds runtime y migrate linux/amd64 como usuario node, 74 migraciones sobre una base vacía y reejecución sin pendientes. Job de expiraciones en la base descartable, arranque sin red, /health 200 con no-store y salida 0 con SIGTERM. |
| Git | `git diff --check` y revisión de alcance del diff. |

Pruebas nuevas en `TablaLotes.prioridad.test.jsx`, `PersonaSearchSelect.test.jsx`, `personasRemotas.payload.test.jsx`, `issue410.medicion.test.jsx` e `issue410.rendimiento.int.test.ts`. `LoteSidePanel.test.jsx` mantiene el escenario de #411 y agrega RBAC, ownership, cambio de sesión, cierre y reapertura, descarte y renovación de imagen. Las pruebas existentes de titularidad, copropietarios y partida esperan ahora la llegada de resultados remotos y mantienen sus aserciones de dominio.

Durante la validación se corrigieron fixtures de medición y pruebas que asumían IDs, tiempos o payloads distintos del contrato real. La primera corrida dirigida sin adaptar esperas de búsqueda dio 10 fallos de interacción. Los fallos de los fixtures nuevos incluyeron `id` en vez de `idPersona`, reutilización de un `Response` consumido y una consulta con un término presente en los propios datos sintéticos. También se corrigió un temporizador del editor que sobrevivía al desmontaje. El primer build local con Jest activo falló con EPERM al reemplazar el motor Prisma. Pasó al repetirlo después de la integración.

## Revalidación después de D4.2

El PR #449 se integró a `main` en `ecbddd7d2228f8c31685b38a4d3346cc3bec48f8`. La rama de #410 incorporó esa base en `4c085cd`. Las cifras de la sección anterior documentan la validación original. Esta sección registra la compatibilidad con D4.2 solicitada en la revisión de #450.

- Las pruebas del mapa usan `startSession` y `endSession` de `session.js`. La prueba de imagen sigue verificando la renovación de la firma.
- El selector y el panel reutilizan la identidad efectiva del transporte de D4.2 hasta terminar de leer y normalizar la respuesta. Las pruebas mantienen la misma cuenta, rol e inmobiliaria y simulan un cambio de sesión con el JSON del lote o de las personas todavía pendiente. La información anterior se descarta, y el mismo panel y buscador aceptan datos de la sesión vigente.
- Una respuesta 401 tardía queda descartada por el transporte. También se descarta un 403 anterior si el cuerpo llega después del reingreso. El buscador omite los avisos de esas solicitudes canceladas. La cobertura de `AuthProvider` y del transporte verifica también el 401 vigente, la conservación de la sesión ante 403 y el cierre de sesión. Las suites de sesiones del backend cubren expiración y revocación.
- La referencia de #410 es **AI-073**. AI-071 y AI-072 corresponden a D4.2.
- La corrida inicial tras incorporar D4.2 falló al resolver `auth/token` en la prueba del mapa. Una vez actualizado el fixture, tres regresiones fallaron antes de extender el descarte hasta el cuerpo de la respuesta. Una prueba adicional detectó y cubrió el caso de un 403 con cuerpo tardío. La primera corrida de typecheck local usó un cliente Prisma generado antes de D4.2. Pasó después de regenerar el cliente.

Se repitió la medición sobre `ecbddd7` sin #410 y sobre la rama adaptada. El mismo arnés pasó 12/12 en cada versión y reprodujo los conteos de la sección anterior. Para personas cuenta únicamente `GET /personas`. La señal de actividad `HEAD /personas?limit=1` es parte de D4.2 y se verifica en la suite de actividad por separado. El arnés simula el contexto de autenticación y cuenta tráfico de los componentes evaluados.

| Validación sobre D4.2 | Resultado |
| --- | --- |
| Vitest general | 428/428 en 45 archivos. |
| Vitest dirigido | 112/112 en 7 archivos, con sesión efectiva, mapa, buscador, documentos, transporte, actividad y medición. |
| ESLint y guardas | 0 errores nuevos de ESLint. Pruebas del baseline 12/12 y guardas de preparación 9/9. |
| Builds estándar y Hosting | Aprobados. Hosting rechazó el flag de desarrollo y el bundle pasó la comprobación de mismo origen. |
| Prisma, typecheck y build del backend | Aprobados con el cliente regenerado de D4.2. |
| Jest dirigido | 172/172 en 7 suites de identidad, cookies, CSRF, OpenAPI y filtros de personas. |
| PostgreSQL descartable | 50/50 en 4 suites de rendimiento, sesiones, concurrencia y ciclo documental con PostgreSQL 17.12 y 75 migraciones aplicadas. |

## Criterios de aceptación

| Criterio | Estado | Evidencia | Límite |
|---|---|---|---|
| CA-01 · Prioridad por fila | Verificado local | Medición 10, 25 y 50 filas. | Conteo HTTP con respuestas simuladas. |
| CA-02 · Restricciones y sanitización | Verificado local | Menú, estados, contrato ausente, cambios de fila y PostgreSQL con prioridad propia y ajena. | Fixtures sintéticos. |
| CA-03 · Cinco aperturas | Verificado local | Cero solicitudes de personas al abrir los cinco formularios. | jsdom. |
| CA-04 · Búsqueda remota | Verificado local | `q`, `limit`, debounce y orden de búsqueda en PostgreSQL 17. | Sin medición de latencia de red real. |
| CA-05 · Selecciones y relaciones previas | Verificado local | Referencia de lote, selector múltiple y comprador histórico en payload de edición. | Asociaciones representativas. |
| CA-06 · Respuestas y sesión | Verificado local | Abortos y promesas controladas al cambiar búsqueda, entidad o sesión y al cerrar. | Transporte simulado en frontend. |
| CA-07 · Payload y dominio | Verificado local | Alta y edición de lote, reserva, venta, titularidad esperada y regresiones monetarias y documentales. | Validación local con fixtures. |
| CA-08 · Consultas y acciones del mapa | Verificado local | Matriz 4 × 7, requests observadas y cobertura de acceso alternativo. | Estado HTTP simulado del mapa; rutas verificadas en las pruebas backend. |
| CA-09 · Aislamiento | Verificado local | Dos inmobiliarias en PostgreSQL y reserva ajena o denegada en el panel. | Base descartable y datos ficticios. |
| CA-10 · Medición | Verificado local | Arnés reutilizable, línea base, medición posterior y bytes del JSON sintético. | Métricas reproducen el fixture. |
| CA-11 · Regresiones | Verificado local | Suites, builds y guardas registrados arriba. | Validación local. |
| CA-12 · Documentación | Verificado local | Informe QA, OpenAPI y AI-073. | Revisión independiente pendiente. |

## Riesgos y limitaciones

La búsqueda por subcadenas normalizadas puede recorrer los registros del ámbito consultado para calcular `total`. El límite reduce lo transferido y la carga de relaciones. El costo de consulta con un padrón representativo queda por medir. Los filtros de vista se expresan en SQL para el conteo y se revalidan en Prisma para hidratar los resultados. Los cambios futuros en esas vistas deben conservar la paridad. La selección múltiple descarta duplicados después del límite y puede requerir un término más específico. El texto de búsqueda viaja en la URL según el contrato vigente. Falta verificar el tratamiento de URLs en los registros de infraestructura. Se mantiene el riesgo residual de purga documentado en AI-069. La revisión independiente y la validación en infraestructura desplegada están pendientes.

## Archivos modificados

```text
AI-DECISIONS.md
Backend/documents/documentacionApi.yaml
Backend/src/services/lote.service.ts
Backend/src/services/persona.service.ts
Backend/tests/integration/issue410.rendimiento.int.test.ts
Backend/tests/unit/services/persona.copropiedad.test.ts
docs/qa/issue-410-rendimiento-ux.md
frontend/src/components/Cards/Lotes/LoteCrearCard.jsx
frontend/src/components/Cards/Lotes/LoteEditarCard.copropietarios.test.jsx
frontend/src/components/Cards/Lotes/LoteEditarCard.jsx
frontend/src/components/Cards/Lotes/LoteEditarCard.titularidad.test.jsx
frontend/src/components/Cards/Lotes/LoteVerCard.jsx
frontend/src/components/Cards/Lotes/PersonaSearchSelect.jsx
frontend/src/components/Cards/Lotes/PersonaSearchSelect.test.jsx
frontend/src/components/Cards/Lotes/partida.lotes.test.jsx
frontend/src/components/Cards/Reservas/ReservaCrearCard.jsx
frontend/src/components/Cards/Ventas/CompradoresMultiSelect.jsx
frontend/src/components/Cards/Ventas/VentaCrearCard.jsx
frontend/src/components/Cards/Ventas/VentaEditarCard.jsx
frontend/src/components/Cards/personasRemotas.payload.test.jsx
frontend/src/components/Mapa/LoteSidePanel.jsx
frontend/src/components/Mapa/LoteSidePanel.test.jsx
frontend/src/components/Table/TablaLotes/TablaLotes.jsx
frontend/src/components/Table/TablaLotes/TablaLotes.prioridad.test.jsx
frontend/src/hooks/usePersonaSearch.js
frontend/src/issue410.medicion.test.jsx
frontend/src/lib/api/personas.js
frontend/src/lib/http/http.js
frontend/src/pages/Dashboard.jsx
frontend/src/pages/Ventas.jsx
```

## Descripción del PR

```markdown
## Qué problema resuelve

Tres hallazgos de rendimiento y UX del diagnóstico v1.0 en el tablero de lotes, los formularios comerciales y el panel del mapa.

## Qué se cambió

- Usa la prioridad activa ya informada por el lote y refresca la fila afectada después de una operación.
- Migra cinco formularios a búsqueda remota compartida y conserva seleccionados e históricos.
- Verifica permisos de creación y lectura en los puntos que consultan o abren operaciones del mapa.
- Registra mediciones, pruebas y cambios efectivos del contrato en la documentación.

## Por qué esta solución

El listado de lotes ya contiene la prioridad y PostgreSQL permite búsqueda acotada dentro del ámbito autorizado. Las capacidades RBAC coinciden con las rutas usadas por el panel y dejan las verificaciones de ownership en el servidor.

## Cómo se validó

- Reproducción instrumentada en el SHA base y en la rama.
- Suites de frontend y backend, contratos OpenAPI, PostgreSQL 17, builds y Docker según las tablas de evidencia. La revalidación tras D4.2 está registrada en este informe.

## Limitaciones

D4.2 se integró mediante #449 y la rama se adaptó a la identidad de sesión vigente. La integración de #450 queda sujeta a la revisión independiente y los checks del SHA actualizado. La latencia productiva queda pendiente.

## Documentación afectada

`docs/qa/issue-410-rendimiento-ux.md`, `Backend/documents/documentacionApi.yaml` y `AI-DECISIONS.md`.

## Issue relacionado

Refs #410

---

## Checklist del autor

- [x] La rama parte de `main` actualizado y tiene un único propósito
- [x] Los commits siguen `tipo(scope): descripción`
- [x] No incluí secretos, `.env` ni archivos ajenos a la tarea
- [x] Documenté las validaciones ejecutadas y el resultado
- [x] Actualicé documentación o ADR si el comportamiento o una decisión cambió
- [x] Si usé IA de forma relevante (código, arquitectura, seguridad o decisión técnica), lo registré en `AI-DECISIONS.md`
- [ ] Actualicé el tablero de GitHub Projects (Backlog / In Progress / Review / Done)

### Configuración y seguridad

- [x] No expuse credenciales, tokens ni URLs con secretos
- [x] Revisé impacto de autorización / datos personales si el cambio toca Auth, Persona, Inmobiliaria o archivos

---

## Checklist del reviewer

- [ ] El alcance coincide con lo que describe el PR
- [ ] Revisé las validaciones o la evidencia indicada
- [ ] No hay cambios ajenos a la tarea
- [ ] Las conversaciones relevantes del PR están resueltas
```
