# Evidencia de la issue #413

Relevamiento sobre `main` remoto `471ed70`, actualizado a `a652f0e` con [#439](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/pull/439).
El diagnóstico integral v1.0 parte de `bd8b725`. La verificación usa fixtures y
PostgreSQL 17 descartable de loopback con las migraciones versionadas.

## Listado de inmobiliarias · A1-009 y A2-009

`GET /api/inmobiliarias` admite `estadoOperativo=OPERATIVO|ELIMINADO` para ADMINISTRADOR y
GESTOR. Si se omite, devuelve operativas. El listado ordena por ID ascendente y entrega
todas las filas del estado solicitado. La API ignora claves desconocidas como `estado`,
`pageSize` y `q`. La pantalla de administración ya pedía `estadoOperativo`. El filtro de
Personas y el editor de Persona todavía enviaban `estado`. Además, el backend contaba
todos los estados y el adaptador no leía `data.total`.

Las regresiones previas al cambio reprodujeron un total simulado de 11 con 2, 1 o 0
coincidencias y un `meta.total` de 0 con una fila en el resultado de la API. El servicio
ahora deriva `total` de las mismas filas que devuelve, en una sola consulta de
inmobiliarias. La búsqueda y los filtros de rango siguen en el cliente, y la paginación
usa todo el conjunto resultante. Las pruebas cubren ambos estados, valores inválidos,
filtro vacío, alcance de roles y navegación entre páginas. La búsqueda se conserva
al cambiar de estado, incluso cuando la barra se vuelve a montar tras la recarga.

## Catálogo de fracciones · A1-012

`GET /api/fracciones` pide `take: 10` en orden ascendente por ID, incluye los lotes y
devuelve el total de la tabla. La decisión D5 de [arquitectura](../architecture/backend.md#listados-d5)
documenta ocho fracciones como máximo. El [inventario del mapa canónico](../cloud/g4/dataset-demo-staging.md#mapa)
registra ocho grupos, numerados 3, 4, 6, 7, 8, 11, 14 y 15. El seed local de
lotes crea tres fracciones como datos de ejemplo. La comprobación HTTP sobre PostgreSQL
descartable devolvió 8 de 8 con el catálogo de referencia y comprobó la presencia de lotes
embebidos. Con tres filas sintéticas adicionales, devolvió 10 con un total de 11.
La evidencia disponible del dominio queda dentro del tope.

Alta de lote consume el identificador y número. Reportes también usa esos campos y
avisa si `total` supera la cantidad recibida. Ninguno de los dos usa los lotes embebidos.
Aumentar el tope con la respuesta actual podría aumentar el volumen de lotes por
consulta. Se conservan el tope y el payload publicado. Si cambia el inventario, el dato
para reevaluarlo es el total de fracciones que debe mostrar el catálogo, validado por
el Club. Se usó documentación y el mapa versionado para la evidencia.

## Subida de archivos · CON-06

El [QA local](estado-qa-local-2026-11-27.md#storage-real-301) trabajó con un
almacenamiento desactivado. El [QA de staging histórico](estado-qa-staging-2026-11-29.md)
registró DOC-05 como falla. En la reproducción actual un GESTOR subió un PDF válido
de tipo PLANO con un lote inexistente. La API intentó escribir el binario, PostgreSQL
rechazó la metadata por la FK de lote y el controlador respondió
`500 INTERNAL_ERROR` con `Error al subir archivo`. La compensación ya intentaba borrar
el binario. El BOLETO de prueba para un lote inexistente respondía `400` por la venta
inexistente antes de comprobar el lote.

Ahora ambos casos devuelven `404 NOT_FOUND` con `Lote no encontrado` antes de escribir
en almacenamiento. La prueba del borrado concurrente una vez iniciada la subida
confirma que se elimina el objeto recién escrito y que la metadata y el objeto del
otro lote quedan intactos. La compensación conserva su semántica ante un fallo del
proveedor y deja el error de limpieza en el log.

## Limpieza · A1-013, A1-014 y A2-010

Se retiraron `SidePanel` y `RoleSwitcher`, sin importadores, y el valor de configuración
que usaba exclusivamente el selector de rol. El guard de Hosting sigue rechazando
configuraciones heredadas inválidas. Se retiraron funciones y parámetros sin uso en
la interfaz, el adaptador de detalle de fracción sin consumidor, y el conteo de lotes
que se descartaba antes de responder.

El diagnóstico identifica `GET /api/reservas/inmob/:id` como heredado. Es una ruta
publicada en OpenAPI y el harness de QA verifica que una inmobiliaria no pueda
consultar las reservas de otra. También permite a ADMINISTRADOR/GESTOR consultar un
ID concreto e incluye ambos estados operativos, mientras el listado general arma
otro contrato. Se quitó el chequeo inalcanzable después de `findMany` y se conservó
la ruta. Para retirarla haría falta confirmar el retiro del contrato y el destino
de esa consulta para sus consumidores.
