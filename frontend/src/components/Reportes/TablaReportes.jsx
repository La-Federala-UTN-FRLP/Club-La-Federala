// src/components/Reportes/TablaReportes.jsx
// Tabla de solo lectura para los reportes (39.2 a 39.4). A diferencia de TablaBase no tiene
// checkbox, selección ni selector de columnas. Pagina en el cliente: recibe la lista completa
// y solo dibuja la página visible, así que quien la usa sigue teniendo todas las filas para
// sus totales y su exportación.
// Reutiliza las clases tl-* de la tabla de lotes para no inventar un estilo nuevo.

import Paginacion from "./Paginacion";
import usePaginacion from "./usePaginacion";
import "../Table/TablaLotes/TablaLotes.css";

/**
 * @typedef {object} ColumnaReporte
 * @property {string} clave - Identificador de la columna; sin `render`, es la clave de la fila
 * @property {string} titulo - Encabezado visible
 * @property {"left"|"right"|"center"} [align="left"] - Alineación de encabezado y celda
 * @property {(fila: object) => React.ReactNode} [render] - Contenido de la celda
 */

/**
 * @param {object} props
 * @param {ColumnaReporte[]} props.columnas
 * @param {object[]} props.filas - La lista COMPLETA; la tabla recorta la página visible
 * @param {string} props.gridTemplate - Valor de grid-template-columns: `.tl-tr` es grid y no
 *   define columnas propias, así que van inline (mismo enfoque que TablaBase).
 * @param {(fila: object, indice: number) => string|number} [props.filaKey] - Key de cada fila
 * @param {string} [props.vacio] - Texto cuando no hay filas
 * @param {boolean} [props.paginada=true] - Con false se dibujan todas las filas, sin barra
 * @param {unknown} [props.claveReinicio] - Al cambiar (por referencia) vuelve a la página 1.
 *   Las vistas pasan `datos`, que cambia en cada Generar. Ver `usePaginacion`.
 */
export default function TablaReportes({
  columnas = [],
  filas = [],
  gridTemplate,
  filaKey,
  vacio = "No hay datos para mostrar.",
  paginada = true,
  claveReinicio,
}) {
  const estiloGrilla = { gridTemplateColumns: gridTemplate };
  const sinFilas = filas.length === 0;

  const paginacion = usePaginacion(filas.length, { claveReinicio });
  const visibles = paginada ? filas.slice(paginacion.inicio, paginacion.fin) : filas;
  // El índice que recibe `filaKey` es el de la lista completa, no el de la página: así una key
  // por índice no se repite entre páginas.
  const desplazamiento = paginada ? paginacion.inicio : 0;

  // La barra va FUERA de `.tl-table` y no adentro: la tabla de cuotas tiene scroll horizontal
  // propio (Reportes.css), y adentro la paginación se correría junto con las columnas.
  return (
    <>
      <div className="tl-table tabla-reportes">
        <div className="tl-thead">
          <div className="tl-tr" style={estiloGrilla}>
            {columnas.map((columna) => (
              <div key={columna.clave} className={`tl-th tl-th--${columna.align || "left"}`}>
                {columna.titulo}
              </div>
            ))}
          </div>
        </div>

        <div className="tl-tbody">
          {sinFilas && <div className="tl-empty">{vacio}</div>}

          {!sinFilas &&
            visibles.map((fila, i) => {
              const indice = desplazamiento + i;
              return (
                <div
                  key={filaKey ? filaKey(fila, indice) : indice}
                  className="tl-tr"
                  style={estiloGrilla}
                >
                  {columnas.map((columna) => {
                    const contenido = columna.render ? columna.render(fila) : fila[columna.clave];
                    const vacia = contenido === null || contenido === undefined || contenido === "";
                    return (
                      <div
                        key={columna.clave}
                        data-col={columna.clave}
                        className={`tl-td tl-td--${columna.align || "left"}`}
                      >
                        {vacia ? "—" : contenido}
                      </div>
                    );
                  })}
                </div>
              );
            })}
        </div>
      </div>

      {paginada && (
        <Paginacion
          total={filas.length}
          pagina={paginacion.pagina}
          totalPaginas={paginacion.totalPaginas}
          tamanio={paginacion.tamanio}
          inicio={paginacion.inicio}
          fin={paginacion.fin}
          onPagina={paginacion.irAPagina}
          onTamanio={paginacion.cambiarTamanio}
        />
      )}
    </>
  );
}
