// src/components/Reportes/AiButton.jsx
// Botón de las funciones de IA de Reportes ("Resumen para la reunión" y "Generar resumen").
//
// Un solo lugar para lo que las distingue: el ícono de destellos, el degradado verde del club →
// dorado y el estado de carga. Es un <button> propio y no el `Button` de react-bootstrap por lo
// mismo que BotonExportar: sin `.btn` no hay reglas de Bootstrap que pisen hover y foco.
//
// Dos tonos porque los dos botones viven sobre fondos opuestos: el del encabezado sobre la
// pantalla clara y el de "Generar resumen" sobre la tarjeta verde oscura del resumen.

import { Sparkles } from "lucide-react";
import "./AiButton.css";

const TEXTO_CARGANDO = "Generando…";

/**
 * @param {object} props
 * @param {"claro"|"oscuro"} [props.tono="claro"] - Fondo sobre el que va el botón
 * @param {boolean} [props.cargando=false] - Muestra spinner + `textoCargando` y deshabilita
 * @param {string} [props.textoCargando="Generando…"]
 * @param {boolean} [props.disabled=false]
 * @param {"button"|"submit"} [props.type="button"]
 * @param {string} [props.className]
 * @param {React.ReactNode} props.children - Texto del botón en reposo
 */
export default function AiButton({
  tono = "claro",
  cargando = false,
  textoCargando = TEXTO_CARGANDO,
  disabled = false,
  type = "button",
  className = "",
  children,
  ...resto
}) {
  const clases = ["ai-boton", `ai-boton--${tono}`, className].filter(Boolean).join(" ");

  return (
    <button
      {...resto}
      type={type}
      className={clases}
      // `cargando` deshabilita acá y no solo en quien llama: dos clics no pueden disparar dos
      // pedidos al modelo, que tiene cupo diario.
      disabled={disabled || cargando}
      aria-busy={cargando ? "true" : undefined}
    >
      {cargando ? (
        <span className="ai-boton__spinner" aria-hidden="true" />
      ) : (
        // Decorativo: el texto ya dice qué hace el botón.
        <Sparkles className="ai-boton__icono" size={18} strokeWidth={1.8} aria-hidden="true" />
      )}
      <span>{cargando ? textoCargando : children}</span>
    </button>
  );
}
