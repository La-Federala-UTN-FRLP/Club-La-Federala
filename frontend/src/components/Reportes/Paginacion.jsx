// src/components/Reportes/Paginacion.jsx
// Barra de paginación de las tablas de reportes: filas por página, "Mostrando X–Y de N" y
// Anterior / Siguiente. Es solo presentación: el estado lo lleva `usePaginacion`.
//
// Reutiliza `.tl-btn` de la tabla de lotes (TablaLotes.css, que TablaReportes ya importa) para
// que los botones se vean como los del resto del sistema. El selector es un `<select>` nativo y
// no `PageSizeDropdown`: ese no tiene rótulo accesible ni se maneja con teclado.

import { useId } from "react";
import { TAMANIOS_PAGINA } from "./usePaginacion";
import "./Paginacion.css";

/**
 * @param {object} props
 * @param {number} props.total - Filas de la lista completa
 * @param {number} props.pagina - Página actual (desde 1)
 * @param {number} props.totalPaginas
 * @param {number} props.tamanio - Filas por página
 * @param {number} props.inicio - Índice de la primera fila visible (inclusivo)
 * @param {number} props.fin - Índice de la última fila visible (exclusivo)
 * @param {(pagina: number) => void} props.onPagina
 * @param {(tamanio: number) => void} props.onTamanio
 * @param {number[]} [props.opciones=[10, 25, 50]]
 */
export default function Paginacion({
  total,
  pagina,
  totalPaginas,
  tamanio,
  inicio,
  fin,
  onPagina,
  onTamanio,
  opciones = TAMANIOS_PAGINA,
}) {
  const idSelector = useId();

  // Sin filas no hay nada que paginar: la tabla ya muestra su texto de vacío.
  if (total === 0) return null;

  return (
    <nav className="reporte-paginacion" aria-label="Paginación de la tabla">
      <div className="reporte-paginacion__tamanio">
        <label htmlFor={idSelector}>Filas por página</label>
        <select
          id={idSelector}
          className="reporte-paginacion__select"
          value={tamanio}
          onChange={(e) => onTamanio(Number(e.target.value))}
        >
          {opciones.map((opcion) => (
            <option key={opcion} value={opcion}>
              {opcion}
            </option>
          ))}
        </select>
      </div>

      {/* `aria-live` para que un lector de pantalla anuncie el tramo nuevo al pasar de página */}
      <p className="reporte-paginacion__rango" aria-live="polite">
        Mostrando {inicio + 1}–{fin} de {total}
      </p>

      <div className="reporte-paginacion__botones">
        <button
          type="button"
          className="tl-btn tl-btn--ghost"
          onClick={() => onPagina(pagina - 1)}
          disabled={pagina <= 1}
        >
          ‹ Anterior
        </button>
        <span className="reporte-paginacion__pagina">
          Página {pagina} de {totalPaginas}
        </span>
        <button
          type="button"
          className="tl-btn tl-btn--ghost"
          onClick={() => onPagina(pagina + 1)}
          disabled={pagina >= totalPaginas}
        >
          Siguiente ›
        </button>
      </div>
    </nav>
  );
}
