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
**Condiciones protegidas (aprobado, AI-063).** Desde que la venta la consume, aunque todavía no tenga plan y aunque después se cancele, la reserva no cambia de seña, moneda de la seña (AI-080), cliente, oferta, fecha de reserva, plazo, estado ni vínculos (lote, inmobiliaria, venta): un cambio efectivo se rechaza completo (409; el estado conserva el 400 de D2.2) y reenviar el mismo valor no es un cambio. El número de reserva sigue siendo editable: es un identificador interno que no interviene en importes, cliente ni venta. La edición se decide con el lote bloqueado, como la venta que la consume: si la venta confirma primero, la edición se rechaza; si la edición confirma primero, la venta usa la reserva editada y se revierte si ya no coincide el cliente validado. Corregir una seña o un cliente consumidos requeriría una operación explícita que no existe. La corrección del monto de la venta (RN-008) tampoco modifica la reserva: la oferta queda como estaba y la diferencia consta en el registro de la corrección.
**R-04 — Venta durante una contraoferta.** No se concreta una venta sobre un lote con una reserva vigente (no consumida) en Contraoferta. La negociación se resuelve primero con las operaciones existentes: si la reserva pasa a Aceptada, la venta sale desde la reserva; si se cierra con una transición válida (rechazo o expiración), puede hacerse una venta directa cuando el lote lo permita. Intentar vender no consume ni cierra la negociación.
**Vigencia comercial.** Ocupan el lote las reservas Activa, Contraoferta o Aceptada sin venta asociada (`whereReservaOcupaLote`); lo usan el alta de reservas, la venta, la reactivación y la liberación del lote. Los listados históricos siguen mostrando las reservas consumidas.
Una venta queda asociada al lote con el que se creó; no se traslada a otro lote (#397).
**Moneda de la reserva (AI-067, aprobado).** La reserva tiene moneda pactada (ARS o USD, USD por defecto); la oferta inicial y las contraofertas están en esa moneda (la seña tiene la suya, ver abajo), y una oferta preparada en otra moneda se rechaza (409). El precio de lista del lote y las promociones siguen en USD. La moneda se rectifica solo en una reserva sin seña, sin venta, no eliminada y sin negociación (una sola oferta registrada): moneda y oferta nueva van juntas (sin oferta, 400), y la oferta inicial, la actual y el registro de la oferta inicial pasan al importe nuevo sin conversión. Con seña, contraofertas o consumida se rechaza (409). Se decide con el lote bloqueado, como la venta que la consume: si la venta confirma primero, la rectificación se rechaza; si la rectificación confirma primero, la venta se rechaza (409) porque ya no coinciden la moneda ni la oferta que validó. Una reserva consumida conserva su moneda y sus condiciones. La venta desde la reserva hereda su moneda.
**Moneda de la seña (decisión del Club C-04/R-07, #447, AI-080).** La seña puede recibirse en una moneda distinta de la oferta y no se convierte. Tiene moneda propia (ARS o USD): si no se indica, es la de la reserva. Se edita por separado de la moneda de la oferta mientras ninguna venta haya consumido la reserva, y cambiarla no modifica el importe de la seña. Importe y moneda se editan como un par, con control de edición concurrente: la pantalla informa la seña que vio al abrir el formulario y, si otra operación cambió el importe o la moneda mientras tanto, la edición se rechaza (409) sin cambios, en lugar de pisar ese cambio o dejar el importe en una moneda que el usuario no eligió. Un importe enviado sin su moneda se entiende en la moneda de la reserva, como antes de esta regla, y se rechaza si la seña está en otra. Las reservas anteriores a esta regla quedaron con la seña en la moneda de la reserva. La seña cuenta para la venta solo si la moneda de la seña, la de la venta y la del plan son la misma; si no, no se resta ni se suma a lo pagado, porque no hay tipo de cambio (RN-008). La venta no guarda una copia: muestra la seña de la reserva que consumió, en su moneda.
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
El backend limita reservas y prioridades al alcance de la inmobiliaria. Todas las cuentas de una misma inmobiliaria comparten ese alcance (RN-010).
### Justificación
Protege información entre agencias.
### Impacto en el sistema
Sesión, autorización y servicios.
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

**Propuesta R-12 en revisión (#408, #420).** La purga de documentos queda reservada a ADMINISTRADOR y requiere baja lógica previa. Un archivo operativo conserva su binario y su registro si se intenta purgar. GESTOR y ADMINISTRADOR pueden restaurar una fila en papelera cuando el objeto sigue disponible. La propuesta está implementada para revisión local y requiere aceptación colectiva.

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

## RN-006 - El editor de lotes no reemplaza las operaciones comerciales
### Descripción
Desde el editor de lotes se asignan manualmente Disponible, No Disponible y Vendido (R-01, #396). Reservado, En Promoción y Con Prioridad resultan de su operación (reserva, promoción, prioridad) y no se asignan desde el editor. Vendido exige una venta registrada. Disponible no deja sin efecto una venta, una reserva vigente, una prioridad activa ni la promoción activa de un lote En Promoción: cada una se termina con su operación. El pase a No Disponible conserva sus reglas (venta en curso operativa → se cancela primero; cancelación de reservas y prioridades activas en la misma transacción).
**Habilitar un lote No Disponible:** sin promoción aplicable vuelve a Disponible; con una promoción activa y vigente vuelve a En Promoción (sin extender su fin); una promoción activa pero vencida se finaliza en ese momento, aunque el job todavía no la haya procesado, y el lote vuelve a Disponible. Una promoción quitada antes no se recupera, y el precio modificado después de aplicar la promoción no se pisa (RN-005).
**Alta habitual:** un lote nuevo solo se crea Disponible o No Disponible. El alta habitual no es el procedimiento de importación de datos históricos (#315).
El editor envía solo los campos que el usuario modificó. Un cambio de estado, precio u ocupación informa además, obligatoriamente, el valor que vio al abrir el formulario: si otra operación lo cambió mientras tanto, el cambio se rechaza sin escribir nada. Los campos modificados y los valores esperados se calculan contra los mismos datos que muestra el formulario. Si llegan datos más recientes del lote antes de que el usuario modifique algo, el formulario los adopta; si ya modificó algo, conserva lo cargado y los datos sobre los que editó, y un dato reciente nunca se interpreta como un cambio del usuario.
### Justificación
Una edición descriptiva no debe deshacer una operación comercial registrada después de abrir el formulario, ni el editor servir para saltear las validaciones de reservas, ventas, promociones y prioridades.
### Impacto en el sistema
`updatedLote` (transacción con el lote bloqueado), regla `evaluarTransicionManualLote`, editor de lotes del frontend (`LoteEditarCard`, `lotePayload.js`).
### Ejemplo
Un usuario abre el editor de un lote Disponible; otra persona lo reserva; el primero corrige la descripción y guarda: la descripción se guarda y el lote sigue Reservado.
### Estado
Vigente

## RN-007 - Un lote tiene como máximo un alquiler activo
### Descripción
Un alquiler activo es el que está en estado Activo; como máximo uno por lote (#398). La ocupación se gestiona desde el lote: Alquilado crea el alquiler activo o, con otro inquilino, finaliza el anterior y crea uno nuevo; No alquilado lo finaliza. Los alquileres finalizados se conservan como historial.
**Disponibilidad comercial y ocupación son independientes.** Pasar un lote a No Disponible no finaliza su alquiler ni cambia el inquilino, su historial ni sus condiciones. En un lote No Disponible el alquiler existente se conserva y se puede finalizar, pero no se crea uno nuevo ni se cambia de inquilino (cambiarlo implica finalizar el alquiler y crear otro); el rechazo no modifica el alquiler vigente ni su historial.
**Datos heredados:** si un lote tiene más de un alquiler activo, no se elige ni se finaliza ninguno automáticamente; los cambios de ocupación se rechazan hasta conciliarlo (#315). Las demás ediciones del lote siguen funcionando.
**Inquilino:** la persona tiene que existir y estar activa en el momento en que se crea el alquiler. Una baja de la persona que confirma mientras tanto impide el alquiler, y una persona con un alquiler activo no se da de baja. La respuesta de cada actualización del lote informa el alquiler activo resultante.
### Justificación
La ocupación del lote y su inquilino deben ser unívocos.
### Impacto en el sistema
`Alquiler`, `updatedLote` (`sincronizarAlquiler` y `revalidarInquilino`, con el lote bloqueado), `eliminarPersona` (con la persona bloqueada).
### Ejemplo
Dos personas marcan el mismo lote como alquilado a la vez: queda un solo alquiler activo.

### Estado
Vigente

## RN-008 - Pagos y planes se deciden sobre la situación financiera vigente de la venta
### Descripción
Una venta tiene como máximo un plan de pagos vigente (`esVigente`), versionado. Reglas recuperadas del comportamiento implementado (AI-038, AI-061, AI-063); las aprobadas explícitamente se indican:
- **Registrar un pago:** solo sobre la primera cuota con saldo del plan vigente y por un monto que no supere su saldo. Un pago parcial deja la cuota en Pago parcial; el que completa el saldo, en Paga. El estado de cobro de la venta se recalcula en la misma operación (Pago completo cuando el plan vigente no tiene saldo). Una venta eliminada o cancelada no admite pagos ni recargos y conserva los ya registrados (PAG-28, decisión del equipo). Tampoco los admite una financiación que requiere revisión (ver abajo).
  - **Importes (#401, AI-064):** pagos, recargos, cuotas, total y anticipo del plan admiten hasta dos decimales, como se guardan; con más, se rechazan (400) en lugar de redondearse en silencio. El pagado, el exigible y el saldo de la cuota se calculan exactos en centavos: el pago que completa el saldo la deja Paga cualquiera sea la combinación de importes parciales. Toda comparación de importes es exacta al centavo, sin tolerancia (aprobado, cierre de #401): la suma de las cuotas frente al capital del plan, el plan inicial frente a venta − seña, el monto de la venta frente a la oferta de la reserva, el saldo refinanciado, las correcciones de monto y la coherencia de la base. En un plan de 1.000, cuotas que suman 999,99 o 1.000,01 se rechazan a cualquier escala. El redondeo solo interviene al repartir el capital en cuotas: la pantalla genera el cronograma con el resto en la última cuota, indica cuánto sobra o falta si el operador edita los importes y, si el reparto automático no cuadra, no lo carga: si el capital no alcanza para un centavo por cuota, pide menos cuotas; si el límite es del reparto automático, sugiere menos cuotas o ajustar los importes si el tipo de plan lo permite (sin mínimos comerciales).
- **Plan inicial:** solo si la venta no tiene plan vigente. Tiene moneda propia (#430, AI-071): se elige al crearlo, y la propuesta es la moneda de la venta. Si está en la moneda de la venta, cubre exactamente el monto de la venta menos la seña de la reserva consumida. Si el plan está en otra moneda, o si la seña está en otra moneda que la venta (#447, AI-080), su total se carga a mano y no se controla contra el monto ni la seña, porque no hay tipo de cambio. A diferencia de la corrección de monto, que con la seña en otra moneda no admite un importe mayor que el monto nuevo, el plan inicial no tiene ese tope: si debe tenerlo es una decisión de negocio pendiente de confirmación (AI-080). Si la moneda de la venta cambió mientras se armaba el plan, el alta se rechaza (409).
- **Reemplazo de plan:** cuando el plan vigente tiene saldo. El plan nuevo (versión siguiente, misma moneda) refinancia el saldo real del plan vigente: Σ exigible de sus cuotas (con recargos) − Σ pagos imputados a él. El plan anterior queda Reemplazado, con su id, cuotas, vencimientos, recargos y pagos sin cambios; los pagos no se trasladan al plan nuevo. Ningún plan se edita ni se elimina.
  - **Corrección de un plan (aprobado, R-14 / #400, AI-063):** un plan vigente sin pagos se corrige con el mismo reemplazo versionado. La pantalla lo llama "Corregir plan" si la venta no tiene ningún pago registrado y "Reemplazar plan" si tiene pagos, también en versiones anteriores (es una refinanciación). Los recargos forman parte del saldo y no se pueden perdonar con una corrección.
  - **Origen y motivo (aprobado, AI-063):** cada versión nueva registra su origen y un motivo obligatorio. Sin pagos en la venta, el operador elige Corrección del plan (se cargó mal) o Refinanciación (cambian las condiciones); con pagos, solo Refinanciación. El plan inicial es Plan inicial y no pide motivo; la corrección de monto crea una versión Corrección de monto. El responsable es el usuario autenticado, nunca un dato enviado por la pantalla. Origen y motivo no se editan después.
  - **Historial y deuda:** solo las cuotas del plan vigente son exigibles; las de planes reemplazados se consultan como historial y no reciben pagos ni recargos ni aparecen en los reportes de cuotas vencidas. El historial muestra por versión su número, origen, fecha, responsable, motivo, importe y vigencia, cuándo se reemplazó y, si la creó una corrección de monto, el monto anterior y el nuevo, la seña considerada y las versiones. Las versiones creadas antes de registrar el origen se muestran como "Operación histórica — motivo no registrado": no se infiere un origen que no consta.
  - **Saldo a refinanciar:** la pantalla de pagos usa el mismo importe que valida el servidor (`planificacion.saldoReemplazo`).
  - **Financiación que requiere revisión (aprobado, #315, AI-063):** la base es coherente si el plan inicial (versión 1) más la seña de la reserva consumida coincide con el monto inicial de la venta (el anterior a la primera corrección de monto registrada, o el actual si no hubo; esta comparación no se hace con el plan o la seña en otra moneda que la venta, AI-080), cada corrección de monto registrada encadena con la anterior, con la seña, la moneda y los importes de sus dos versiones y, la última, con el monto actual, y cada versión que no es una corrección de monto financia exactamente el saldo que quedaba en la anterior (cuotas con recargos menos los pagos imputados a ella). Además, el capital de las cuotas de cada versión suma su importe nominal (el total planificado, menos el anticipo en cuotas fijas y personalizado); los recargos son conceptos adicionales y no cuentan (#401, AI-064). Todas estas comparaciones son exactas al centavo. Además, la venta tiene a lo sumo un plan vigente y sus versiones van de la 1 en adelante sin saltos (revisión del PR #434). Si no (plan heredado con la seña incluida, seña o monto editados después del plan, corrección que no encaja, refinanciación por un importe distinto del saldo, cuotas que no suman el importe de su versión, pago imputado al plan anterior después de reemplazarlo, una versión faltante o más de un plan vigente), la deuda no es determinable: el servidor rechaza pagos, recargos, corrección o reemplazo del plan y corrección de monto (409, sin escrituras), y lo vuelve a comprobar con la venta bloqueada. Tampoco crea la versión que falta: el alta del plan se rechaza si la venta tiene un historial incompleto. Con más de un plan vigente no elige ninguno, no los desactiva ni los suma. La pantalla muestra la causa y no ofrece esas acciones. Presenta los saldos como no confirmados o, con más de un plan vigente, como no determinables, y permite consultar cada versión. La consulta y el historial siguen disponibles; no se cancela nada ni cambia el estado de cobro. Los casos se concilian uno por uno, sin corrección automática.
  - **Ventas en revisión en los reportes (#436, AI-084):** una venta cuya financiación requiere revisión, por cualquiera de sus causas, no suma en el reporte de cuotas vencidas, en su Excel ni en el resumen para la reunión: sus cuotas no cuentan en el saldo vencido, las cantidades, los tramos ni las filas. El reporte y el Excel la listan aparte, en "Ventas en revisión", con el motivo y sin ningún importe, porque su deuda no es determinable; el resumen recibe solo la cantidad. Se listan únicamente las ventas que habrían entrado al reporte con los filtros elegidos, es decir, con alguna cuota vencida con saldo de un plan vigente en esa moneda. La revisión se evalúa sobre todos los planes de la venta, en cualquier moneda, con la misma regla que la pantalla de pagos.
- **Venta cancelada (aprobado, cierre de #399):** no admite crear ni reemplazar planes. Su plan vigente, sus cuotas, sus pagos y sus saldos quedan como estaban: la cancelación no cierra planes ni recalcula nada.
- **Monto de la venta (aprobado, cierre de #399):**
  - No se modifica mientras la venta tenga un plan vigente en su misma moneda, con o sin pagos, aunque esté saldado. El plan se armó sobre ese monto y las cuotas no se ajustan solas. Un plan vigente en otra moneda no se armó sobre el monto, así que no lo bloquea (#430, AI-071; a confirmar en la revisión del PR).
  - Reenviar el mismo monto o editar otros campos de la venta no se bloquea.
  - El editor de ventas deshabilita el campo y explica el motivo cuando los datos de la venta indican un plan vigente en su moneda. Con un plan vigente la moneda de la venta no se ofrece para cambiar.
  - **Corrección de monto (aprobado, AI-063):** un monto mal cargado se corrige con una operación explícita, no con la edición de la venta. Solo en una venta Iniciada, con plan vigente, sin pagos registrados ni recargos en ninguna versión, sin boleto ni escritura cargados y con la financiación coherente; el monto nuevo es distinto del actual y mayor que la seña. Se indica el monto y el plan que se estaban viendo (si otra operación los cambió, se rechaza sin cambios) y un motivo. En una sola operación cambia el monto, el plan vigente pasa a Reemplazado y se crea la versión siguiente por monto nuevo − seña, y queda registrada la corrección (monto anterior y nuevo, seña considerada, moneda y versiones; motivo, responsable y fecha son los de la versión nueva). La reserva (oferta, seña, cliente) no cambia. Con boleto, escriturada, cancelada o eliminada no se corrige. El registro de un boleto o una escritura y la corrección se ordenan con el lock de la venta: la corrección que llega después del documento se rechaza, y el documento que llega durante una corrección queda registrado después de ella. Con el plan vigente en otra moneda que la venta no hay corrección de monto (409: "El plan está en X y la venta en Y: corregí el monto de la venta y, si hace falta, reemplazá el plan"), porque el plan no se calcula desde el monto (#430, AI-071). **Seña en otra moneda (aprobado, opción C de la revisión del PR #459, AI-080):** con la seña en otra moneda que la venta no hay tipo de cambio para saber cuánto de la seña cubre la venta, así que el sistema no fija el importe de la versión nueva (ni el monto nuevo completo ni la diferencia que tenía el plan anterior): lo indica el operador, en la moneda de la venta, mayor que 0 y como máximo el monto nuevo, y el cronograma debe sumarlo. La pantalla muestra el monto anterior y el nuevo, la seña en su moneda, el importe del plan vigente, que no hay pagos (la corrección no procede con pagos) y el saldo pendiente resultante, que es el importe indicado. La seña no se descuenta ni se suma a lo pagado y la corrección registra la seña considerada en 0; el importe elegido queda en la versión del plan, que no se edita. Sin seña o con la seña en la moneda de la venta, el importe sigue siendo monto nuevo − seña y no se indica.
- **Estado de cobro:** indicador de la venta con tres valores, Pendiente, En curso y Pago completo. No es el saldo financiero: el saldo surge de las cuotas y los pagos del plan vigente, y el estado de cobro no lo modifica.
  - **Edición manual:** Administrador y Gestor pueden fijarlo a mano desde el editor de ventas, por pedido explícito del cliente. La pantalla no lo ofrece en ventas canceladas; la API no impone esa restricción. Editarlo no toca cuotas, pagos ni saldo.
  - **Recálculo automático:** ocurre solo al registrar un pago, al aplicar un recargo, al reemplazar o corregir el plan y al corregir el monto (que, sin pagos, lo deja en Pendiente aunque se hubiera fijado otro valor a mano). Es Pago completo si el saldo del plan vigente es 0, Pendiente si la venta no tiene ningún pago registrado y En curso en otro caso. Los pagos que cuentan son todos los de la venta, también los imputados a planes reemplazados; la seña de la reserva no interviene. Antes de AI-063, pago y recargo contaban solo los pagos del plan vigente, y un recargo sobre un plan nuevo sin pagos dejaba en Pendiente una venta con pagos anteriores.
  - **Sin recálculo:** el alta del plan inicial, la cancelación y los demás cambios de la venta no lo recalculan; conserva el valor anterior, manual o calculado.
  - **Sobrescritura:** un valor fijado a mano se sobrescribe sin aviso en la próxima operación que lo recalcula.
  - **Efectos:** se muestra en la tabla, la ficha y la pantalla de pagos de la venta. Escriturado más Pago completo es la condición de venta finalizada, que habilita su baja.
- **Concurrencia (#399):** pagos, recargos, alta y reemplazo de plan, cambios de estado y cambios de monto de una misma venta se aplican de a uno, cada uno sobre el plan, las cuotas, los pagos y el estado confirmados en ese momento. Si la situación cambió desde que el operador la consultó, la operación se rechaza sin modificar nada y se informa que hay que actualizar:
  - un pago o recargo sobre una cuota cuyo plan fue reemplazado no se registra;
  - un reemplazo preparado sobre un plan que otra operación ya reemplazó, o sobre un saldo que cambió por un pago o recargo, no se confirma;
  - un formulario de reemplazo abierto antes de un pago sobre el mismo plan se rechaza: la suma de sus cuotas ya no coincide con el saldo real;
  - de dos altas simultáneas del plan inicial, solo una lo crea;
  - un alta o reemplazo que llega después de cancelar la venta se rechaza, y un cambio de monto que llega después del alta del plan, también;
  - una corrección de monto preparada sobre un monto o un plan que otra operación cambió (otra corrección, un reemplazo) no se confirma, y la que llega después de un pago, un recargo, la cancelación o el paso a Con boleto se rechaza; un pago, recargo o reemplazo preparado antes de una corrección de monto se rechaza porque el plan ya no es el vigente.
- **Restricción de base (aprobada, pendiente de activación):** índice único para que la base no admita dos planes vigentes de la misma venta. La activación coordinada se describe en `Backend/migraciones-pendientes/20261210130000_plan_vigente_unico_por_venta/ACTIVACION.md`.
  - un alta o reemplazo que llega después de cancelar la venta se rechaza, y un cambio de monto que llega después del alta del plan, también.
- **Restricción de base (aprobada, pendiente de activación):** índice único para que la base no admita dos planes vigentes de la misma venta. La activación coordinada se describe en `Backend/migraciones-pendientes/README.md`, junto con los índices de reservas y alquileres.

- **Vencimiento de una cuota (aprobado, #348, AI-067):** una cuota con saldo está vencida cuando su fecha de vencimiento es anterior al día actual en Buenos Aires. La que vence hoy no está vencida durante todo ese día, aunque el servidor (en UTC) ya esté en el día siguiente. La misma regla decide la marca de vencida y el contador de la pantalla de pagos, la habilitación del recargo por mora y el reporte de cuotas vencidas. La fecha de vencimiento es una fecha calendario: se toma y se muestra tal como se cargó, sin correrla por la zona horaria. Una cuota pagada nunca está vencida; una con pago parcial sigue la misma regla.
- **Moneda de la venta (#355, AI-067, aprobado):** la venta tiene moneda pactada propia (`Venta.moneda`, ARS o USD, USD por defecto), que es la fuente autoritativa de su monto, de las pantallas y de los reportes. La venta directa puede pactarse en ARS aunque el precio de lista del lote esté en USD; la venta desde una reserva hereda obligatoriamente la moneda de la reserva (pedir otra es 400). Nunca se convierte entre pesos y dólares.
- **Moneda de los reportes de ventas (#446, AI-085):** el reporte de ventas por período, su Excel y las ventas del resumen con IA se piden siempre en una sola moneda (ARS o USD) y cuentan solo las ventas pactadas en ella (`Venta.moneda`), sin mirar la del plan ni la de la seña. ARS y USD no se convierten, ni se suman, ni se comparan.
- **Moneda del plan (#430, AI-071, aprobado; reemplaza la herencia obligatoria de AI-067):** el plan tiene moneda propia, ARS o USD. Se elige en el alta y por defecto es la de la venta. Todas las versiones del plan están en la misma moneda: el reemplazo y la corrección conservan la del plan vigente (pedir otra es 409). Cuotas, pagos, recargos y saldos están siempre en la moneda del plan; el monto de la venta, en la de la venta, y la seña, en la suya (AI-080). Con monedas distintas no se compara ni se suma entre ellas: el total del plan no se controla contra venta − seña, la seña no se suma a lo pagado ni se resta del saldo, y la pantalla de pagos lo indica ("Venta en USD · plan en ARS · seña en ARS"). El reporte de ventas por período se pide en la moneda de la venta y el de cuotas vencidas, en la del plan.
- **Seña en otra moneda (decisión del Club C-04/R-07, #447, AI-080):** la seña se imputa a la venta solo si la moneda de la seña, la de la venta y la del plan coinciden. Si la seña está en otra moneda que la venta, no se descuenta aunque el plan esté en la moneda de la seña: el total del plan se carga a mano, no se controla contra el monto y la venta no queda en revisión por esa diferencia. El formulario del plan lo avisa y el historial muestra la seña en su moneda. En una corrección de monto, el importe del plan nuevo lo indica el operador (ver "Corrección de monto"). Nunca se suman pesos y dólares. El monto de la venta sigue protegido mientras haya un plan vigente en su misma moneda.
- **Rectificación de la moneda de la venta (AI-067, aprobado):** solo en una venta directa sin ningún plan, sin reserva consumida y sin boleto ni escritura operativos; es explícita (moneda y monto en el mismo pedido; sin monto, 400) y atómica, y el monto no se reinterpreta. Con plan, reserva o documento contractual se rechaza completa (409). Reenviar la moneda vigente no es un cambio. Se decide con la venta bloqueada, igual que el alta del plan y el registro del boleto o la escritura: lo que confirma primero gana y el otro se rechaza o ve la moneda nueva.
- **Revisión por moneda (M3, AI-071; reemplaza la causa de AI-067):** un plan en otra moneda que la venta ya no requiere revisión. La requiere una venta cuyas versiones del plan no están todas en la misma moneda (causa `MONEDA_PLANES_DISTINTAS`); no se registran pagos ni recargos hasta resolverla. Con el plan y la seña en la moneda de la venta se comparan, como antes, el plan inicial y las correcciones de monto contra monto y seña. Con la seña en otra moneda (AI-080) no se comparan el plan inicial ni el plan previo a una corrección, pero sí que cada corrección encadene con la anterior y con el monto actual y que su versión financie un importe positivo que no supere el monto nuevo de esa corrección (el importe lo indicó el operador, opción C). Con otra moneda esas comparaciones no se hacen, y una corrección de monto registrada es inconsistente (`CORRECCION_MONTO_INCONSISTENTE`). El saldo refinanciado entre versiones y la suma de las cuotas se comparan siempre, porque están en la moneda del plan.

Ninguna operación modifica retroactivamente pagos, fechas, importes, señas, montos de venta ni planes históricos.
### Justificación
El saldo refinanciado tiene que incluir todos los pagos confirmados: si un pago queda fuera del cálculo, o se imputa a un plan ya reemplazado, el cliente debería dos veces el mismo importe.
### Impacto en el sistema
`pago.service`, `pagoPlanReemplazo.service`, `pagoCorreccionMonto.service`, `pago.shared` (`evaluarBaseFinanciacion`), `PlanPago.origen`/`motivo` y `CorreccionMontoVenta`, `ventaLock.ts` (bloqueo de la venta, también usado por los cambios de estado y de monto de `venta.service`), `pago.validation` (`planVigenteEsperadoId`), pantalla de pagos y editor de la venta.
### Ejemplo
Corrección: venta de $10.000 con seña de $1.000 y plan v1 de $9.000 en 2 cuotas, sin pagos. Corregirlo a 3 cuotas crea v2 por $9.000; v1 queda Reemplazado con sus cuotas y la deuda exigible sigue siendo $9.000. Si v1 tenía un recargo de $300, v2 es de $9.300.

Corrección de monto: venta Iniciada de $10.000 con seña de $1.000 y plan v1 de $9.000 sin pagos ni recargos. El monto correcto era $11.000: la venta pasa a $11.000, v1 queda Reemplazado y v2 (Corrección de monto) es de $10.000; la reserva sigue con su oferta y su seña. Si ya hubiera un pago, la corrección se rechaza y el saldo solo puede refinanciarse.

Concurrencia: venta de $9.000 con plan de 3 cuotas de $3.000 y un pago de $1.000. Un operador prepara un reemplazo por el saldo de $8.000 mientras otro registra $500. Si el pago confirma primero, el reemplazo se rechaza: el saldo ya es $7.500. Si el reemplazo confirma primero, el pago se rechaza y la cuota del plan anterior queda como estaba. En ningún caso la deuda total supera los $9.000.


## RN-009 - Un lote puede tener copropietarios además de su propietario principal
### Descripción
Un lote tiene siempre un **propietario principal** (`propietarioId`, obligatorio) y puede tener cero o más **copropietarios** (#427). Es el mismo modelo que los compradores de una venta: el principal es el titular de referencia y los copropietarios comparten la titularidad.
- **Alta y edición:** los copropietarios se informan como una lista de personas (`copropietarioIds`). La lista no repite personas y no incluye al propietario principal. Cada persona tiene que existir. No se exige que esté activa, igual que para el principal.
- **Reemplazo explícito:** al editar, la lista enviada reemplaza el conjunto completo (una lista vacía los quita a todos). Si no se envía, los copropietarios quedan como estaban. El sistema nunca agrega ni quita copropietarios por su cuenta.
- **Cambio de principal:** si el nuevo propietario principal era copropietario, la misma edición tiene que enviar la lista de copropietarios sin él; si no, se rechaza. El editor de lotes lo quita de la lista automáticamente y envía los dos cambios juntos. El principal anterior no queda como copropietario salvo que la edición lo agregue explícitamente; el editor lo advierte.
- **Titularidad vista (PR #433):** la titularidad es el principal y el conjunto de copropietarios juntos. Quien la cambia (principal, copropietarios o ambos) informa la que vio al abrir el formulario (`propietarioEsperadoId` y `copropietarioIdsEsperados`; una lista vacía significa "sin copropietarios" y el orden no importa). Si falta, se rechaza (400); si otra operación la cambió mientras tanto, se rechaza sin aplicar nada de la edición (409) y el operador revisa los datos vigentes. Nunca se pierde en silencio una copropiedad agregada o quitada por otra persona. Una edición que no toca la titularidad no la informa.
- **Consultas:** el filtro por propietario y la búsqueda de texto de lotes encuentran a la persona tanto como principal como copropietaria. La ficha de la persona lista sus lotes indicando el rol, y la persona cuenta como propietaria en el listado de personas.
- **Privacidad:** la inmobiliaria ve nombre y razón social de los copropietarios, pero no sus documentos, igual que con el principal.
- **Bajas:** una persona copropietaria de algún lote no se puede eliminar definitivamente. La baja lógica no se bloquea, igual que para el principal. Al eliminar un lote se elimina su vínculo con los copropietarios.
- **Operaciones comerciales:** reservas, ventas, reportes y permisos no cambian: siguen tomando al propietario principal.
### Justificación
Los lotes en condominio (por ejemplo, de cónyuges o hermanos) se cargaban con un solo titular y los demás quedaban anotados en la descripción, sin vínculo con la Persona.
### Impacto en el sistema
`Lote.copropietarios` (relación M:N `_LoteCopropietarios`), `lote.validation` (`copropietarioIds`), `lote.service` (alta, `updatedLote` con el lote bloqueado y los copropietarios con `FOR KEY SHARE`, filtros y ocultamiento para inmobiliaria), `persona.service` (borrado definitivo, ficha y vistas), editor, alta, ficha y tabla de lotes, ficha de la persona.
### Ejemplo
El lote 15 es de Ana (principal) y de Bruno (copropietario). Filtrar lotes por Bruno devuelve el lote 15; la tabla muestra "Ana + 1". Si se cambia el principal a Bruno, la edición quita a Bruno de los copropietarios (y puede agregar a Ana). Bruno no se puede eliminar definitivamente mientras figure en el lote.

Dos operadores abren el lote 15 a la vez. El primero agrega a Carlos y guarda. El segundo, desde su formulario anterior, agrega a Daniela: se rechaza porque la titularidad que vio (Ana; Bruno) ya no es la vigente (Ana; Bruno, Carlos). Carlos se conserva y el segundo operador puede restablecer el formulario y agregar a Daniela sobre los datos actuales.

### Estado
Vigente

## RN-010 - Las cuentas identifican a personas; la representación comercial es de la inmobiliaria
### Descripción
Una inmobiliaria puede tener cero, una o varias cuentas de acceso (#402).
- **Alcance compartido:** todas las cuentas de una inmobiliaria tienen los mismos permisos y ven los mismos registros, sin importar quién los cargó. No hay roles internos ni jerarquías.
- **Titularidad:** ventas, reservas, prioridades, clientes, comisiones y límites son de la inmobiliaria. Pantallas y reportes muestran la inmobiliaria, no a la persona que operó. Desactivar o reasignar una cuenta no cambia la titularidad.
- **Rol e inmobiliaria:** una cuenta INMOBILIARIA pertenece a exactamente una inmobiliaria; las demás, a ninguna. No se vinculan cuentas a una inmobiliaria dada de baja.
- **Estados:** solo entra una cuenta activa. Las cuentas se desactivan y reactivan, no se borran, y su email no pasa a otra identidad.
- **Baja de la inmobiliaria:** corta el acceso de sus cuentas sin cambiar el estado de cada una; reactivarla no reactiva cuentas inactivas.
- **Contraseña:** la elige el titular con un enlace de un solo uso que le entrega un operador, para activar la cuenta (48 horas) o para recuperar el acceso (30 minutos). Quien administra nunca la conoce. El titular también puede cambiarla sabiendo la actual, y eso cierra todas sus sesiones. Los mismos cambios que cierran sesiones invalidan los enlaces.
- **Sesiones:** desactivar una cuenta, recuperarla con un enlace, cambiar su rol, email o inmobiliaria, o dar de baja su inmobiliaria cierra sus sesiones en el momento. Reactivarla no las recupera: hay que volver a entrar. El titular ve sus sesiones abiertas y puede cerrar cualquiera de las otras, o todas menos la que está usando.
- **Administración:** el ADMINISTRADOR administra cualquier cuenta; el GESTOR, solo las de TECNICO e INMOBILIARIA. Siempre queda al menos un administrador activo. Si una base no tiene ninguno, el primero se crea con un procedimiento interno: queda pendiente y su titular elige la contraseña con un enlace de activación, como cualquier cuenta ([runbook](../cloud/inicializacion-administrador.md)).
### Justificación
Cada persona entra con su propia cuenta, sin compartir contraseñas, y la operación comercial sigue siendo de la inmobiliaria.
### Impacto en el sistema
`User.inmobiliariaId`, `User.estado`, `Sesion`, `EnlaceAcceso`, `AuditoriaUsuario`, `usuario.service`, login y `authenticate`. Diseño en [identidad-y-acceso.md](../architecture/identidad-y-acceso.md).
### Ejemplo
Quique y María son de Inmobiliaria Norte. Quique carga una reserva: es de Inmobiliaria Norte y María puede verla y operar sobre ella. Si se desactiva la cuenta de Quique, la reserva no cambia.
### Estado
Vigente
