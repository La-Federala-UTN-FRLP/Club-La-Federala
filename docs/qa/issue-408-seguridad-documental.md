# Evidencia de la issue #408

Rama `fix/408-seguridad-documental`. Base `128c18ac3e6b6b911b1a73644a59a988b17069a1`, coincidente en `origin/main` y el repositorio oficial al verificar. Incluye el merge `ef2d3d4` de #441 y los cambios financieros de #442. La copia principal tenía trabajo sin seguimiento y se usó un worktree independiente. Se revisaron las ramas relevantes y los PR abiertos del repositorio oficial. No se detectó un PR abierto sobre el módulo documental.

[Issue #408](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/issues/408) · [PR #441](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/pull/441) · [T-09 / #409](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/issues/409) · [R-12 / #420](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/issues/420) · [C-09 / #421](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/issues/421)

## Matriz de resolución

Los comportamientos históricos se corroboraron en el código base. La ejecución local verificó las defensas sobre el código corregido con fixtures sintéticos, PostgreSQL local y almacenamiento simulado.

| Referencia | Problema reproducido | Solución | Evidencia | Riesgo residual | Estado |
|---|---|---|---|---|---|
| A6-001 | El validador base no inspeccionaba el buffer. | Validación central de correspondencia entre extensión, MIME y firma inicial. | Jest de los cuatro formatos. Pruebas HTTP de subida y sustitución inválidas en PostgreSQL 17 con cero escrituras. | Firma compatible con un documento malformado o con contenido activo. Los archivos previos no se revalidan. | CORREGIDO |
| A6-002 | La base daba 3600 s y calculaba `expiresAt` después de firmar. | 300/900 s por tipo persistido. Vencimiento conservador, respuesta `no-store`, renovación bajo demanda. | Contrato HTTP, reloj controlado, SDK simulados y Vitest del visor, descarga y renovación. | Una firma previamente emitida dura hasta su vencimiento. Las descargas ya realizadas siguen siendo copias. | CORREGIDO |
| RC1-X09 | El servicio base borraba el objeto incluso cuando la fila estaba operativa. | `409` antes de storage y lock de fila al decidir. | HTTP de activo, RBAC, dos purgas, baja, sustitución y restauración concurrentes en PostgreSQL 17. | Resultado remoto indeterminado si se corta una petición después de enviarla. | CORREGIDO |
| CON-03 | MIME y extensión admitidos no acreditaban el formato de sus bytes. | Rechazo `400 BAD_REQUEST` cuando los tres datos no corresponden. | PNG como JPEG, JPEG con extensión PDF, texto como PDF, vacío, firmas truncadas y RIFF ajeno a WebP. | Detección inicial de formato. | VERIFICADO |
| T-09 | Ventana documental de una hora y credenciales tratadas como respuestas ordinarias. | TTL por tipo, transferencia directa, renovación y política de caché de la emisión. | Los cinco tipos, ambos proveedores simulados y controles de acceso para inmobiliaria, técnico, lote no disponible y archivo eliminado. | Cabeceras generales y CSP en #409. Sin validación contra GCS real. | PARCIALMENTE SATISFECHO |
| R-12 | La interfaz exigía baja previa y la API no. | Baja previa en el servicio. Purga reservada a ADMINISTRADOR. | `409` operativo, `204` eliminado, `403` por rol, `404` si ya no existe. | Aceptación formal de la regla en #420. | IMPLEMENTADO PENDIENTE DE APROBACIÓN |
| C-09 | El diagnóstico plantea consultar al Club por aceptar archivos sin verificación de contenido. | Se implementó una comprobación inicial y se registraron sus límites. | Casos unitarios y HTTP sin documentos reales. | Aceptación del riesgo residual por el Club pendiente. | PARCIALMENTE SATISFECHO |

## Comportamiento probado

- **D1.** PDF requiere `%PDF-` en el byte cero. JPEG exige `FF D8 FF`, PNG sus ocho bytes de firma y WebP `RIFF`, `WEBP` en offset 8 y un primer chunk identificador `VP8 `, `VP8L` o `VP8X` con longitud y padding coherentes con el contenedor. Las extensiones y MIME se comparan en minúsculas. `.jpg` y `.jpeg` son equivalentes. Se conserva el máximo de 20 MB. La verificación usa lecturas de Buffer y vistas de sus cabeceras. La sustitución autoriza por tipo antes de examinar el contenido, así que un técnico recibe el mismo 404 para un contractual protegido y un ID inexistente. Siguen vigentes el chequeo del lote, la relación venta–lote, el manejo de P2003 y la compensación de #441. [Especificación RIFF de WebP](https://developers.google.com/speed/webp/docs/riff_container)
- **D2.** BOLETO, ESCRITURA y OTRO emiten hasta 300 s. PLANO e IMAGEN emiten hasta 900 s. La respuesta conserva `signedUrl`, `signedURL` y `expiresAt`, calculado antes de firmar y redondeado hacia abajo a segundos. Se usa un margen de 5 s en el cliente. La respuesta de emisión lleva `Cache-Control: no-store`. El visor sigue haciendo un `fetch` completo sin JWT al proveedor y obtiene un Blob. El PDF embebido consume esa URL local y la expiración remota no corta la lectura local. Descargar hace un pedido nuevo a la API. Los carruseles de mapa y lote y las miniaturas del editor guardan IDs y transfieren la imagen visible directamente en `img`. Solo ante error de imagen cerca del vencimiento se intenta una segunda emisión. Un 401 vigente sigue cerrando sesión. Los 403 y 404 de renovación se muestran sin reintentar. El cierre, cambio de usuario y desmontaje descartan solicitudes tardías y liberan las URLs locales. [GCS V4](https://docs.cloud.google.com/storage/docs/access-control/signed-urls) · [Supabase Storage](https://supabase.com/docs/reference/javascript/storage-from-createsignedurl)
- **D3.** Purga y restauración leen el estado bajo `FOR UPDATE` sobre la fila de Archivo. La purga solo toma Archivo. La restauración contractual toma Venta antes de Archivo, en el protocolo que preserva las correcciones de monto. Baja y sustitución compiten mediante escrituras condicionadas a `OPERATIVO`. Si la baja o sustitución se confirma primero, la purga puede borrar el objeto histórico, nunca el objeto de reemplazo con un ID y clave distintos. Si la purga se confirma primero, el segundo intento devuelve 404 y no llama a almacenamiento. Si se restaura primero, la purga devuelve 409. Las pruebas esperan bloqueos observables en PostgreSQL y coordinan las operaciones del proveedor con promesas. [Bloqueos de PostgreSQL 17](https://www.postgresql.org/docs/17/explicit-locking.html)

La adquisición de una transacción espera hasta 5 s, los locks hasta 5 s por espera y la transacción tiene un presupuesto de 30 s. El cliente GCS del ciclo de vida usa 10 s de timeout HTTP y desactiva sus reintentos automáticos. El cliente Supabase limita la petición a 10 s con señal de aborto. La confirmación del proveedor ocurre mientras se retiene el lock. Un fallo inequívoco del proveedor conserva la fila eliminada y responde 500. Si el objeto ya desapareció y PostgreSQL falla, la fila queda en papelera. Restaurar consulta la presencia del objeto con el lock tomado y devuelve 409 si está ausente. Otra purga completa la limpieza. El trigger diferido de prueba fuerza ese fallo al confirmar la transacción. [Lecturas posteriores a un borrado confirmado en GCS](https://docs.cloud.google.com/storage/docs/consistency)

### Riesgo residual de purga

1. Se inicia la eliminación del objeto en Storage.
2. La solicitud alcanza el timeout local mientras el proveedor sigue procesándola.
3. PostgreSQL revierte la transacción y libera el lock.
4. Se solicita restaurar el documento.
5. El proveedor todavía informa que el objeto existe.
6. La restauración se confirma en PostgreSQL y la fila queda `OPERATIVO`.
7. El proveedor aplica posteriormente la eliminación original.

El resultado puede ser un documento `OPERATIVO` cuyo objeto ya no existe. El lock serializa las operaciones sobre la fila de PostgreSQL. La eliminación en Storage tiene su propio resultado, fuera de la transacción de la base.

**Decisión de integridad pendiente de evaluación antes del go-live.** Las alternativas para evaluar son una intención durable de purga con reconciliación y la restauración hacia una nueva clave de almacenamiento. Ambas quedan como propuestas para revisión.

## Validaciones locales

- **Backend.** Prisma 6.18.0 `validate`, `typecheck` de aplicación y tests, y `npm run build`. Contratos HTTP y paridad OpenAPI ejecutados. Jest general, 131 suites y 4719/4719. Retest dirigido de rutas y OpenAPI, cinco suites y 129/129.
- **PostgreSQL.** 17.12 en contenedor descartable vinculado a loopback. El guard verificó el nombre y servidor efectivos. Se aplicaron 73 migraciones. Suite general de integración con 25 suites y 445 pruebas aprobadas. Después de agregar el orden inverso restauración–corrección, el retest dirigido de subida, ciclo documental y corrección financiera aprobó 40/40 en tres suites.
- **Frontend.** Vitest de visor, renovación, cambio de sesión, descarte de solicitudes y limpieza local, junto con regresión de mapa y lotes. Dirigida inicial corregida a 77/77 en seis archivos. Suite general de 38 archivos y 309 pruebas. ESLint sin errores nuevos (93 frente a baseline de 96). Tests del baseline 12/12 y preparación 9/9. Builds estándar y Hosting aprobados. Con URL ficticia se verificó el artefacto y sin URL el guard rechazó el build con código 1.
- **Docker.** Imágenes locales backend `runtime` y `migrate` y frontend de desarrollo construidas para linux/amd64. Se verificaron usuario `node`, arquitectura, comando y contenido de las imágenes backend. Se aplicaron y reejecutaron 73 migraciones en otra base aislada en red interna, se ejecutó el job de vencimientos y se comprobó `/health` `200 no-store` con la red deshabilitada y SIGTERM con código 0.
- **Git.** El diff está acotado al módulo documental, sus consumidores, pruebas y documentación. No se modificaron el esquema, el lockfile ni los workflows. `git diff --check` y comparación del baseline ESLint sin cambios.

La primera ejecución unitaria detectó mocks de Prisma que no representaban la transacción y el lock de restauración y purga. El retest conserva las afirmaciones originales y también verifica que el error del proveedor pase por el adaptador. La primera ejecución de Vitest usó una segunda firma cuyo vencimiento se calculó antes de avanzar el reloj. Se preparó su respuesta al momento de solicitarla. El guard de preparación se actualizó con la fecha de expiración y sigue verificando el mismo Bearer y JSON. El primer Docker build detectó una API de JavaScript fuera del target de TypeScript y el primer build nativo en Windows coincidió con Jest en uso del motor de Prisma (EPERM). Se ajustó la comprobación de propiedad al target y se repitió el build nativo en secuencia. Los builds de Vite reportaron advertencias de Rollup y tamaño del chunk. Las auditorías informativas de los builds Docker reportaron vulnerabilidades en dependencias sin cambios en sus manifiestos.

**Revisión previa a publicación (2026-12-15).** Se verificó `main` canónico en `128c18ac` y que AI-069 sigue a AI-068. Pasaron 238 pruebas dirigidas de backend, 40 de integración sobre PostgreSQL 17.12 descartable, 309 de Vitest y 9 del guard de preparación. El retest comprobó cero escrituras ante rechazo y conservación del archivo sustituido, TTL por metadata y vencimiento con reloj controlado, ausencia de Bearer en el proveedor, manejo de 401 y único reintento de imagen, y ambos órdenes de restauración contractual y corrección de monto.

Las pruebas HTTP de integración usaron identidades sintéticas reales en la base descartable. Los adaptadores de GCS y Supabase se verificaron contra dobles de sus SDK. El visor se verificó en jsdom y no hubo validación física del visor PDF, IAM, CORS ni latencia de almacenamiento sobre infraestructura desplegada.

## Archivos y pruebas

| Área | Archivos |
|---|---|
| Backend | `Backend/src/utils/file.upload.validation.ts`, `routes/files.routes.ts`, `controllers/file.controller.ts`, `services/file.service.ts`, `storage/object-storage.ts`, `storage/gcs-storage.provider.ts`, `storage/supabase-storage.provider.ts` |
| Frontend | `frontend/src/lib/api/archivos.js`, `lib/http/http.js`, `components/Cards/Documentos/DocumentoVerCard.jsx`, `ImagenDocumental.jsx`, `components/Cards/Lotes/LoteVerCard.jsx`, `LoteEditarCard.jsx`, `LoteImageUploader.jsx`, `components/Mapa/LoteSidePanel.jsx`, `LoteImageCarousel.jsx` |
| Nuevos | `Backend/tests/unit/validations/file.upload.validation.test.ts`, `Backend/tests/support/documentFiles.ts`, `Backend/tests/integration/files.lifecycle.int.test.ts`, `frontend/src/components/Cards/Documentos/documentos.firma.test.jsx` |
| Ampliados o adaptados | `Backend/tests/integration/files.upload.int.test.ts`, `correccionMonto.concurrencia.int.test.ts`, `Backend/tests/unit/routes/files.params.routes.test.ts`, `files.errors.routes.test.ts`, `Backend/tests/unit/security/files.tipo.authz.test.ts`, `files.storage-errors.routes.test.ts`, `f5.error-detail.test.ts`, `Backend/tests/unit/services/file.storage.test.ts`, `Backend/tests/unit/storage/storage.providers.test.ts`, `frontend/tests/preparation.test.mjs` |
| Documentación | `AI-DECISIONS.md` (AI-069), `Backend/documents/documentacionApi.yaml`, `docs/domain/reglas-negocio.md`, `docs/architecture/backend.md`, `docs/architecture/frontend.md` y esta evidencia |

## Descripción del PR lista para publicar

**Título** `fix(files): validar archivos y proteger emisión y purga documental`

<!-- Inicio de la descripción del PR -->

Refs #408

### Cambios

- Valida la correspondencia entre extensión, MIME y firma binaria en subida y sustitución de PDF, JPEG, PNG y WebP. Conserva el límite de 20 MB, la autorización por tipo y la compensación de #441.
- Reduce las URLs firmadas a 300 segundos para BOLETO, ESCRITURA y OTRO, y a 900 para PLANO e IMAGEN. El visor mantiene la lectura desde Blob. Descargar y mostrar una nueva imagen solicitan una autorización vigente.
- Requiere baja previa para purgar. Purga y restauración se serializan en PostgreSQL y la restauración contractual mantiene el lock de Venta. Si se confirmó la eliminación del objeto y falló la persistencia, la restauración queda bloqueada y la purga se puede reintentar.

### Validación

Pruebas unitarias, HTTP y OpenAPI. Integración y concurrencia sobre PostgreSQL 17 descartable con almacenamiento simulado. Vitest, build estándar y Hosting, guardas de preparación y builds Docker locales. La revisión previa a publicación aprobó 238 pruebas dirigidas de backend, 40 de integración, 309 de Vitest y 9 del guard de preparación. Las pruebas no incluyeron GCS real ni validación física del visor PDF en un navegador real. El detalle y los resultados están en [evidencia de #408](docs/qa/issue-408-seguridad-documental.md).

### Revisión pendiente

- **R-12** requiere aceptación colectiva. C-09 registra el control implementado y mantiene pendiente cualquier aceptación global del riesgo residual por el Club.
- **T-09** queda parcialmente satisfecho en el alcance documental. Las cabeceras generales y CSP siguen pendientes en #409.
- **Firmas binarias y URLs.** Las firmas de archivo comprueban el formato inicial, sin validar el documento completo ni detectar malware. Las URLs ya emitidas conservan su vigencia residual.
- **Integridad antes del go-live.** Un borrado remoto de resultado indeterminado puede aplicarse después del timeout local, del rollback en PostgreSQL y de una restauración que todavía vio el objeto. En ese caso queda un documento `OPERATIVO` sin objeto. El lock cubre la fila de PostgreSQL. Se deben evaluar una intención durable de purga con reconciliación y la restauración hacia una nueva clave de almacenamiento.

La apertura de este PR habilita la revisión técnica y colectiva. La aprobación definitiva sigue pendiente.

<!-- Fin de la descripción del PR -->
