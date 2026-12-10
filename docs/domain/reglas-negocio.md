# Reglas de negocio

## RN-001 - La reserva bloquea temporalmente un lote
### Descripción
Una reserva registra el estado previo del lote y una fecha de finalización.
Ocupan el lote las reservas en negociación o aceptadas (Activa, Contraoferta, Aceptada) que no fueron consumidas por una venta; como máximo una por lote. Las transiciones de una reserva (cancelar, rechazar, expirar, reactivar, ofertar, aceptar) se confirman contra su estado vigente: si otra operación la cambió antes, la segunda no la pisa. Reactivar una reserva exige que el lote siga Disponible o En Promoción, sin otra reserva vigente ni prioridad activa (#394).
### Justificación
Evita inconsistencias de disponibilidad durante una negociación.
### Impacto en el sistema
`Reserva`, `Lote`, servicios y jobs de expiración.
### Ejemplo
Un lote disponible queda reservado hasta resolución o vencimiento.
### Estado
Vigente

## RN-002 - Una venta puede consumir una única reserva
### Descripción
Una reserva puede asociarse de forma única a una venta.
**R-02 — Reserva consumida.** La condición de consumida se determina por su vínculo con la venta. Una reserva consumida conserva su estado original (por ejemplo, Aceptada), su vínculo con la venta, sus ofertas, seña e importes, también cuando esa venta se cancela: no pasa a Cancelada ni a un estado nuevo. Es historial: no ocupa comercialmente el lote, no bloquea nuevas reservas ni otras operaciones, no puede reactivarse, renegociarse ni volver a consumirse, y no recupera vigencia al cancelarse la venta. Cuando la cancelación libera el lote, puede iniciarse una nueva operación comercial (#395).
**R-04 — Venta durante una contraoferta.** No se concreta una venta sobre un lote con una reserva vigente (no consumida) en Contraoferta. La negociación se resuelve primero con las operaciones existentes: si la reserva pasa a Aceptada, la venta sale desde la reserva; si se cierra con una transición válida (rechazo o expiración), puede hacerse una venta directa cuando el lote lo permita. Intentar vender no consume ni cierra la negociación.
**Vigencia comercial.** Ocupan el lote las reservas Activa, Contraoferta o Aceptada sin venta asociada (`whereReservaOcupaLote`); lo usan el alta de reservas, la venta, la reactivación y la liberación del lote. Los listados históricos siguen mostrando las reservas consumidas.
Una venta queda asociada al lote con el que se creó; no se traslada a otro lote (#397).
### Justificación
Mantiene la trazabilidad comercial.
### Impacto en el sistema
`Reserva`, `Venta` y servicio de ventas.
### Ejemplo
Al concretarse una venta desde una reserva, ambas quedan vinculadas.
### Estado
Vigente

## RN-003 - La inmobiliaria opera solo sus datos comerciales
### Descripción
El backend limita reservas y prioridades al alcance de la inmobiliaria.
### Justificación
Protege información entre agencias.
### Impacto en el sistema
JWT, autorización y servicios.
### Ejemplo
Una inmobiliaria no consulta reservas de otra.
### Estado
Vigente

## RN-004 - La eliminación lógica conserva historial operativo
### Descripción
Las entidades relevantes usan `estadoOperativo` y `fechaBaja`.
### Justificación
Preserva trazabilidad y relaciones.
### Impacto en el sistema
Lotes, personas, reservas, ventas, inmobiliarias, prioridades y archivos.
### Ejemplo
Una persona asociada se desactiva sin borrarse físicamente.
### Estado
Vigente

## RN-005 - Las promociones restauran el contexto del lote
### Descripción
Una promoción conserva precio y estado anteriores del lote para restaurarlos al cerrarse. Su ciclo comercial (R-03, #393):
- **Reservas y prioridades (R-03.1, R-03.2):** reservar o dar prioridad no consume ni congela la promoción; conserva su fecha de fin original. Al terminar la reserva o la prioridad, el lote vuelve a En Promoción solo si existe una promoción activa y vigente; si venció o se quitó, vuelve a Disponible con el precio de lista. Nunca se restaura En Promoción a partir del estado que tenía el lote al crear la operación. Una promoción vencida que el job todavía no procesó se cierra en ese momento.
- **Ventas (R-03.3):** crear una venta consume la promoción aplicable y la cierra definitivamente en la misma transacción. La promoción queda como historial (no se borra) y deja de figurar como activa; el lote queda Vendido.
- **Cancelación de ventas (R-03.4):** cancelar una venta no reactiva la promoción, aunque no haya llegado a su fin original. El lote vuelve a Disponible con el precio de lista, respetando cambios válidos posteriores.
- **Expiración (R-03.5):** al llegar la fecha de fin, la promoción se cierra siempre y definitivamente; no queda pendiente ni se reprocesa. Un lote En Promoción vuelve a Disponible; un lote reservado, con prioridad, vendido o no disponible conserva su estado.
- **Finalización manual (R-03.6):** quitar una promoción está permitido aunque el lote esté reservado o con prioridad. No cancela la reserva ni la prioridad, no altera sus condiciones económicas ni cambia el estado del lote; al terminar esa operación el lote ya no vuelve a En Promoción.

En todo cierre:
- el estado vuelve al anterior solo si el lote sigue En Promoción;
- el precio de lista vuelve solo si el lote conserva el precio promocional; un precio editado después por un administrador no se pisa;
- cerrar dos veces la misma promoción no tiene efectos adicionales, y una promoción ya cerrada no modifica una posterior.
- una operación anterior que termina tarde (reintento de cancelación de una venta, fin tardío de una reserva o prioridad) no libera el lote, no cierra promociones ni cambia precios de una operación posterior.

Vigencia: una promoción activa es vigente mientras no tenga fin o su fin sea posterior al momento evaluado; es la misma semántica del job de expiración (vence con `fin <= ahora`). Si el día de fin se incluye o no (R-06, #348) no está decidido y no forma parte de esta regla.

**Invariante económico:** precio de lista, precio promocional, monto de la venta, ofertas, señas, planes y cuotas son valores distintos. Cerrar una promoción puede restaurar el precio de lista del lote, pero nunca modifica retroactivamente montos registrados: el monto de una venta es el informado al crearla (desde una reserva, el de sus ofertas) y no se recalcula desde el precio del lote.
### Justificación
Una condición temporal no debe alterar el inventario permanentemente, ni deshacer una operación comercial registrada, ni reaparecer después de haber terminado.
### Impacto en el sistema
`Promocion`, `Lote`, `promocion.service` (cierre común de expiración, quitar y venta; liberación del lote al terminar reservas y prioridades), reglas `decidirCierrePromocion`, `promocionVigente` y `estadoLoteAlLiberar`, `reserva.service`, `prioridad.service`, `venta.service` y job de expiración.
### Ejemplo
Un lote de $1.000 en promoción a $800 se reserva. La promoción vence durante la reserva: se cierra, el lote sigue Reservado con precio de lista $1.000 y la oferta de $800 de la reserva no cambia. Al cancelarse la reserva el lote queda Disponible a $1.000. Si en cambio la reserva se cancela antes del vencimiento, el lote vuelve a En Promoción a $800.
### Estado
Vigente
