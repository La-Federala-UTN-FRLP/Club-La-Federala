# Modelo de datos

La fuente del modelo es [`Backend/prisma/schema.prisma`](../../Backend/prisma/schema.prisma).

| Entidad | Responsabilidad | Relaciones principales |
|---|---|---|
| User | Identidad de acceso: credenciales, rol y estado ([identidad-y-acceso.md](identidad-y-acceso.md)). | Persona, inmobiliaria (N:1), archivos. |
| AuditoriaUsuario | Eventos administrativos de cuentas. | Actor (nulo si la operación se hizo con un enlace) y usuario afectado. |
| Sesion | Sesiones de acceso; guarda el hash de la credencial. | Usuario. |
| EnlaceAcceso | Enlaces de activación y recuperación; guarda el hash de la credencial. | Usuario y operador que lo emitió. |
| Persona | Persona física/jurídica y grupo familiar. | Lotes, reservas, ventas, alquileres. |
| Lote | Inventario territorial y comercial. | Fracción, ubicación, propietario, reservas, ventas, prioridades, promociones y archivos. |
| Reserva | Negociación temporal. | Lote, cliente, inmobiliaria, ofertas y venta. |
| Venta | Operación comercial. | Lote, comprador, inmobiliaria, reserva, archivos y pagos. |
| PlanPago / CuotaPlanPago / PagoRegistrado | Cobranza versionada. | Venta, cuotas y pagos. |
| Inmobiliaria | Agencia asociada. | Usuarios, clientes, reservas, ventas y prioridades. |
| Prioridad / Promocion | Condiciones temporales del lote. | Lote e inmobiliaria según corresponda. |
| Archivos | Metadatos documentales. | Lote, venta, usuario. |
| Fraccion / Ubicacion / Alquiler | Organización espacial y ocupación. | Lote y persona. |

```mermaid
erDiagram
  INMOBILIARIA o|--o{ USER : "accede con"
  USER ||--o{ AUDITORIA_USUARIO : registra
  INMOBILIARIA ||--o{ RESERVA : gestiona
  PERSONA ||--o{ LOTE : posee
  PERSONA ||--o{ RESERVA : solicita
  LOTE ||--o{ RESERVA : recibe
  LOTE ||--o{ VENTA : vende
  RESERVA o|--o| VENTA : consume
  VENTA ||--o{ PLAN_PAGO : tiene
  PLAN_PAGO ||--o{ CUOTA_PLAN_PAGO : contiene
  LOTE ||--o{ ARCHIVOS : documenta
```

## Restricciones y estados

- Identificadores de persona, números de fracción/reserva/venta/prioridad y email de usuario son únicos según el esquema. El nombre visible del usuario (`username`) puede repetirse.
- Un usuario tiene inmobiliaria si y solo si su rol es `INMOBILIARIA` (`CHECK` de la base).
- Un usuario tiene como mucho un enlace de acceso sin usar ni revocar de cada tipo (índice único parcial, solo en la migración).
- Una reserva se vincula de forma única a su venta consumidora; cuotas únicas por plan y número.
- Estados relevantes: lote, reserva, venta, prioridad, cobro y estado operativo (`OPERATIVO`/`ELIMINADO`).
