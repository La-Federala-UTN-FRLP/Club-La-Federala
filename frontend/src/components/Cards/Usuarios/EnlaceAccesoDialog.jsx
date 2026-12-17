// Diálogo para generar (o volver a generar) un enlace de activación o de recuperación.
// Mismo marco y footer que los diálogos de confirmación (EliminarBase): Cancelar y, a su derecha, la
// acción. Generado el enlace (se muestra una sola vez), el footer queda solo con "Listo".
import EnlaceAccesoPanel, { Destinatario, textoGenerar } from "./EnlaceAccesoPanel";
import { useEmisionEnlace } from "./useEmisionEnlace";
import useDialogoTeclado from "../Base/useDialogoTeclado";
import "../Base/cards.css";
import "./usuarios.css";

export default function EnlaceAccesoDialog({ usuario, tipo, emitir, onClose }) {
  const emision = useEmisionEnlace(() => emitir(usuario, tipo));
  const ocupado = emision.fase === "generando";
  const ref = useDialogoTeclado(true, ocupado ? undefined : onClose);
  const titulo = tipo === "ACTIVACION" ? "Enlace de activación" : "Recuperar acceso";

  return (
    <div className="c-backdrop" role="presentation" onClick={ocupado || emision.enlace ? undefined : onClose}>
      <section className="c-card" role="dialog" aria-modal="true" aria-labelledby="usr-enlace-title" ref={ref} tabIndex={-1} onClick={(e) => e.stopPropagation()} style={{ width: "min(640px, 92vw)" }}>
        <header className="c-header">
          <h2 id="usr-enlace-title" className="c-title">{titulo}</h2>
          <span />
          <button type="button" className="cclf-btn-close" onClick={onClose} aria-label="Cerrar" disabled={ocupado}>
            <span className="cclf-btn-close__x">×</span>
          </button>
        </header>
        <div className="c-body">
          <Destinatario usuario={usuario} />
          <EnlaceAccesoPanel usuario={usuario} tipo={tipo} emision={emision} />
        </div>
        <div className="c-divider" aria-hidden="true" />
        <footer className="c-footer usr-scope">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={ocupado}>
            {emision.enlace ? "Listo" : "Cancelar"}
          </button>
          {!emision.enlace && (
            <button type="button" className="btn btn-primary" onClick={emision.generar} disabled={ocupado}>
              {textoGenerar(emision.fase, tipo)}
            </button>
          )}
        </footer>
      </section>
    </div>
  );
}
