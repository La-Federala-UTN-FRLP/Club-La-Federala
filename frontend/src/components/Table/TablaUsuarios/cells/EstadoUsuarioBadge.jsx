// Estado de una cuenta con los badges de las demás tablas (tl-badge).
import { estadoLabel } from "../../../../utils/usuarios";

const VARIANTE = { ACTIVO: "success", PENDIENTE_ACTIVACION: "info", INACTIVO: "muted" };

export default function EstadoUsuarioBadge({ estado }) {
  return <span className={`tl-badge tl-badge--${VARIANTE[estado] ?? "muted"}`}>{estadoLabel(estado)}</span>;
}
