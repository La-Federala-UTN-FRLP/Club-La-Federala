// Una sesión abierta de la cuenta. La actual no tiene botón propio: se cierra con "Cerrar sesión" del menú
// de perfil (LogoutButton), que además borra la cookie y avisa a las otras pestañas.
import { Monitor, MonitorSmartphone, TabletSmartphone } from "lucide-react";
import { etiquetaDispositivo, momento, tipoDeDispositivo } from "../../utils/cuenta";

// Android o iOS pueden ser teléfono o tableta: el ícono muestra los dos. Sin sistema, uno genérico.
const ICONOS = { computadora: Monitor, movil: TabletSmartphone, desconocido: MonitorSmartphone };

export default function SesionItem({ sesion, ahora, cerrando, onCerrar }) {
  const Icono = ICONOS[tipoDeDispositivo(sesion.dispositivo)];
  const etiqueta = etiquetaDispositivo(sesion.dispositivo);
  // venceAt es lo primero entre el límite de 12 horas y la inactividad: solo en el segundo caso la actividad lo corre.
  const porInactividad = new Date(sesion.venceAt).getTime() < new Date(sesion.expiresAt).getTime();
  return (
    <li className={`mc-sesion${sesion.actual ? " mc-sesion--actual" : ""}`}>
      <span className="mc-sesion__icono" aria-hidden><Icono /></span>
      <div className="mc-sesion__datos">
        <p className="mc-sesion__titulo">
          <span className={sesion.dispositivo ? undefined : "mc-sesion__desconocido"}>{etiqueta}</span>
          {sesion.actual && <span className="mc-sesion__actual">Esta sesión</span>}
        </p>
        <p className="mc-sesion__meta">
          {sesion.actual ? "En uso ahora" : `Última actividad ${momento(sesion.lastActivityAt, ahora)}`}
        </p>
        <p className="mc-sesion__meta mc-sesion__meta--suave">
          Iniciada {momento(sesion.createdAt, ahora)} · Vence {momento(sesion.venceAt, ahora)}
          {porInactividad && " si no hay actividad"}
        </p>
      </div>
      {!sesion.actual && (
        <button
          type="button"
          className="btn btn-ghost mc-sesion__cerrar"
          onClick={() => onCerrar(sesion)}
          disabled={cerrando}
          aria-label={`Cerrar la sesión de ${etiqueta}`}
        >
          Cerrar sesión
        </button>
      )}
    </li>
  );
}
