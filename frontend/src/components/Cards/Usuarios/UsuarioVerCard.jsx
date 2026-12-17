// Detalle de una cuenta con las acciones de acceso que corresponden a su estado. Mismo marco que la ficha
// de inmobiliaria (cclf-card, venta-grid). Sin historial ni auditoría.
import { KeyRound, Link2Off, RotateCcw, UserX } from "lucide-react";
import useDialogoTeclado from "../Base/useDialogoTeclado";
import EstadoUsuarioBadge from "../../Table/TablaUsuarios/cells/EstadoUsuarioBadge.jsx";
import { accionesDeCuenta, ENLACES, fmtFecha, rolLabel } from "../../../utils/usuarios";
import "../Base/cards.css";
import "./usuarios.css";

const TEXTO_ACCESO = {
  PENDIENTE_ACTIVACION: "Todavía no eligió su contraseña. Generá un enlace de activación y compartilo con la persona.",
  ACTIVO: "Puede iniciar sesión. Si olvidó su contraseña, generá un enlace de recuperación.",
  INACTIVO: "No puede iniciar sesión. Reactivarla no recupera sesiones ni enlaces anteriores.",
};

function Fila({ label, children }) {
  return (
    <div className="field-row">
      <div className="field-label">{label}</div>
      <div className="field-value" style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>{children}</div>
    </div>
  );
}

export default function UsuarioVerCard({ usuario, puedeAdministrar, inmobiliariaDeBaja, onAccion, onClose }) {
  const ref = useDialogoTeclado(true, onClose);
  const acciones = accionesDeCuenta(usuario, { puedeAdministrar, inmobiliariaDeBaja });
  const tiene = (a) => acciones.includes(a);
  const tipo = tiene("ACTIVACION") ? "ACTIVACION" : tiene("RECUPERACION") ? "RECUPERACION" : null;

  return (
    <div className="cclf-overlay" onClick={onClose}>
      <div className="cclf-card" role="dialog" aria-modal="true" aria-labelledby="usr-ver-title" ref={ref} tabIndex={-1}
        onClick={(e) => e.stopPropagation()} style={{ width: "min(900px, 92vw)" }}>
        <div className="cclf-card__header">
          <h2 id="usr-ver-title" className="cclf-card__title">{usuario.username}</h2>
          <div className="cclf-card__actions">
            {tiene("editar") && (
              <button type="button" className="cclf-tab thin" onClick={() => onAccion("editar", usuario)}>Editar usuario</button>
            )}
            <button type="button" className="cclf-btn-close" onClick={onClose} aria-label="Cerrar">
              <span className="cclf-btn-close__x">×</span>
            </button>
          </div>
        </div>

        <div className="cclf-card__body">
          <h3 className="venta-section-title">Información de la cuenta</h3>
          <div className="venta-grid" style={{ ["--sale-label-w"]: "150px" }}>
            <div className="venta-col">
              <Fila label="Nombre">{usuario.username}</Fila>
              <Fila label="Email">{usuario.email}</Fila>
              <Fila label="Rol">{rolLabel(usuario.role)}</Fila>
            </div>
            <div className="venta-col">
              <Fila label="Inmobiliaria">{usuario.inmobiliaria?.nombre ?? <span style={{ color: "#6B7280" }}>No corresponde</span>}</Fila>
              <Fila label="Estado"><EstadoUsuarioBadge estado={usuario.estado} /></Fila>
              <Fila label="Fecha de alta">{fmtFecha(usuario.createdAt)}</Fila>
            </div>
          </div>

          {inmobiliariaDeBaja && (
            <div className="venta-alert venta-alert--warning" style={{ margin: "20px 0 0" }}>
              {usuario.inmobiliaria.nombre} está dada de baja: la cuenta no puede iniciar sesión aunque su estado
              sea {usuario.estado === "ACTIVO" ? "Activo" : "este"}. No se pueden generar enlaces hasta que la
              inmobiliaria se reactive.
            </div>
          )}

          <section className="usr-seccion" aria-labelledby="usr-ver-acceso">
            <h3 id="usr-ver-acceso" className="venta-section-title">Acceso</h3>
            <p className="usr-texto">{TEXTO_ACCESO[usuario.estado]}</p>
            {puedeAdministrar ? (
              <div className="usr-acciones usr-scope">
                {tipo && (
                  <button type="button" className="btn btn-primary" onClick={() => onAccion(tipo, usuario)}>
                    <KeyRound size={16} aria-hidden /> {ENLACES[tipo].boton}
                  </button>
                )}
                {tiene("invalidar") && (
                  <button type="button" className="btn btn-ghost" onClick={() => onAccion("invalidar", usuario)}>
                    <Link2Off size={16} aria-hidden /> Invalidar enlaces de acceso
                  </button>
                )}
                {tiene("desactivar") && (
                  <button type="button" className="btn btn-ghost" onClick={() => onAccion("desactivar", usuario)}>
                    <UserX size={16} aria-hidden /> Desactivar usuario
                  </button>
                )}
                {tiene("reactivar") && (
                  <button type="button" className="btn btn-primary" onClick={() => onAccion("reactivar", usuario)}>
                    <RotateCcw size={16} aria-hidden /> Reactivar usuario
                  </button>
                )}
              </div>
            ) : (
              <p className="usr-texto usr-texto--muted">
                Solo un Administrador puede administrar cuentas {rolLabel(usuario.role)}.
              </p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
