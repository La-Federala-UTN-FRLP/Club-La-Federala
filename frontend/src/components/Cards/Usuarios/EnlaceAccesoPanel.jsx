// Generación de un enlace de activación o recuperación, en sus cuatro momentos: antes de generarlo,
// generando, generado (con copiar y vencimiento) y error (reintentar solo la generación). La credencial
// la conserva useEmisionEnlace; acá solo se muestra.
// Lo usan el diálogo de acceso y la confirmación del alta. El botón que genera va en el footer de cada
// diálogo (textoGenerar da su texto según la fase); acá queda el contenido.
import { useEffect, useRef, useState } from "react";
import { Check, Clock, Copy } from "lucide-react";
import EstadoUsuarioBadge from "../../Table/TablaUsuarios/cells/EstadoUsuarioBadge.jsx";
import { ENLACES, fmtFechaHora, iniciales, rolLabel, urlDeEnlace } from "../../../utils/usuarios";
import "../../Table/TablaLotes/TablaLotes.css"; // .tl-btn--soft (el de "Nuevo usuario") y .tl-badge

// El botón que genera se deshabilita mientras espera y pierde el foco: al terminar, el foco pasa al resultado
// (el error, o Copiar) para que el teclado no vuelva al principio de la página.
function useFocoAlMostrar(visible) {
  const ref = useRef(null);
  useEffect(() => { if (visible) ref.current?.focus(); }, [visible]);
  return ref;
}

/** Resumen compacto de una cuenta: el destinatario del enlace y, en el alta, la cuenta creada. */
export function Destinatario({ usuario }) {
  const inmobiliaria = usuario?.inmobiliaria?.nombre;
  return (
    <div className="usr-destino">
      <span className="usr-destino__avatar" aria-hidden>{iniciales(usuario?.username, usuario?.email)}</span>
      <span className="usr-destino__datos">
        <span className="usr-destino__nombre">{usuario?.username}</span>
        <span className="usr-destino__email">{usuario?.email}</span>
        <span className="usr-destino__rol">{rolLabel(usuario?.role)}{inmobiliaria ? ` · ${inmobiliaria}` : ""}</span>
      </span>
      {usuario?.estado && (
        <span className="usr-destino__estado"><EstadoUsuarioBadge estado={usuario.estado} /></span>
      )}
    </div>
  );
}

/** Texto del botón del footer que genera el enlace. */
export function textoGenerar(fase, tipo) {
  if (fase === "generando") return "Generando…";
  if (fase === "error") return "Reintentar";
  return ENLACES[tipo].boton;
}

/** Qué pasa al generar y al usar el enlace. Lo que el backend no informa (si hay uno vigente) no se afirma. */
export function Consecuencias({ tipo }) {
  const e = ENLACES[tipo];
  return (
    <ul className="usr-lista">
      <li>{e.finalidad} Vale por {e.vigencia} y sirve una sola vez.</li>
      <li>Si había otro enlace de {tipo === "ACTIVACION" ? "activación" : "recuperación"} sin usar, deja de servir.</li>
      {tipo === "RECUPERACION" && (
        <>
          <li>La contraseña actual sigue valiendo hasta que se use el enlace.</li>
          <li>Al usarlo, se cierran todas las sesiones abiertas de la persona.</li>
        </>
      )}
    </ul>
  );
}

function EnlaceGenerado({ usuario, enlace, onRegenerar, etiquetaVisible }) {
  const url = urlDeEnlace(enlace.tipo, enlace.token);
  // "copiado" solo si el portapapeles lo confirmó; "manual" si no se pudo y el enlace quedó seleccionado.
  const [copia, setCopia] = useState(null);
  const inputRef = useRef(null);
  const copiarRef = useFocoAlMostrar(true);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copiar() {
    clearTimeout(timer.current);
    try {
      // Sin Clipboard API (contexto no seguro o navegador sin permiso) es un fallo más, no un éxito.
      if (!navigator.clipboard?.writeText) throw new Error("Sin portapapeles");
      await navigator.clipboard.writeText(url);
      setCopia("copiado");
      timer.current = setTimeout(() => setCopia(null), 2500);
    } catch {
      setCopia("manual");
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }

  return (
    <div className="usr-scope">
      <label className={`usr-texto${etiquetaVisible ? "" : " visually-hidden"}`} htmlFor="usr-enlace-url" style={{ display: "block", marginBottom: 0 }}>
        <strong>{ENLACES[enlace.tipo].titulo}</strong> para {usuario.username}
      </label>
      <div className="usr-enlace">
        <input id="usr-enlace-url" ref={inputRef} className="usr-enlace__input" value={url} readOnly onFocus={(e) => e.target.select()} />
        <button ref={copiarRef} type="button" className={`tl-btn tl-btn--soft usr-copiar${copia === "copiado" ? " is-copiado" : ""}`} onClick={copiar}>
          {copia === "copiado" ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
          {copia === "copiado" ? "Copiado" : "Copiar enlace"}
        </button>
      </div>
      <p className={`usr-copia-aviso${copia === "manual" ? "" : " visually-hidden"}`} aria-live="polite">
        {copia === "copiado" && "Enlace copiado."}
        {copia === "manual" && "No se pudo copiar automáticamente. El enlace quedó seleccionado: copialo con Ctrl+C."}
      </p>
      <p className="usr-vence">
        <Clock size={16} aria-hidden />
        {/* El vencimiento es el que informó el backend; no se recalcula ni se afirma que siga vigente. */}
        <span>Vence el <strong>{fmtFechaHora(enlace.expiresAt)}</strong></span>
      </p>
      <div className="venta-alert venta-alert--warning" style={{ marginBottom: 12 }}>
        Compartilo solo con {usuario.username}, por un canal privado: quien tenga el enlace puede elegir la
        contraseña de la cuenta. No se vuelve a mostrar; si se pierde, generá uno nuevo.
      </div>
      <p className="usr-texto usr-texto--muted" style={{ margin: 0 }}>
        ¿Se compartió por error?{" "}
        <button type="button" className="usr-link" onClick={onRegenerar}>Generar uno nuevo</button>{" "}
        y este deja de servir.
      </p>
    </div>
  );
}

// `etiquetaVisible={false}` cuando el diálogo ya titula la sección (la etiqueta queda para lectores de pantalla).
export default function EnlaceAccesoPanel({ usuario, tipo, emision, mostrarConsecuencias = true, etiquetaVisible = true }) {
  const { fase, enlace, error, generar } = emision;
  const errorRef = useFocoAlMostrar(fase === "error");
  if (enlace) return <EnlaceGenerado usuario={usuario} enlace={enlace} onRegenerar={generar} etiquetaVisible={etiquetaVisible} />;
  return (
    <div className="usr-scope">
      {mostrarConsecuencias && <Consecuencias tipo={tipo} />}
      {fase === "error" && (
        <div ref={errorRef} tabIndex={-1} className="usr-error" role="alert">
          No se pudo generar el enlace. {error}
        </div>
      )}
    </div>
  );
}
