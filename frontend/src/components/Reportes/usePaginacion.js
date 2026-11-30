// src/components/Reportes/usePaginacion.js
// Estado de la paginación en el cliente de una lista que ya llegó completa.
//
// Los tres endpoints de reportes devuelven el universo filtrado entero (sin `page`/`limit` en el
// contrato) y los totales vienen calculados sobre ese universo, así que paginar es solo recortar
// lo que se dibuja: las tarjetas de totales y la exportación siguen usando todos los datos.

import { useState } from "react";

export const TAMANIOS_PAGINA = [10, 25, 50];
export const TAMANIO_PAGINA_DEFAULT = 25;

/**
 * @param {number} total - Cantidad de filas de la lista completa
 * @param {object} [opciones]
 * @param {number} [opciones.tamanioInicial=25]
 * @param {unknown} [opciones.claveReinicio] - Cuando cambia (por referencia), se vuelve a la
 *   página 1. Las vistas pasan `datos`, que es un objeto nuevo por cada Generar: así un filtro
 *   nuevo o la misma consulta regenerada arrancan siempre desde el principio. Tiene que ser una
 *   referencia estable entre renders (nunca un `?? []` armado en el render).
 * @returns {{pagina: number, totalPaginas: number, tamanio: number, inicio: number, fin: number,
 *   irAPagina: (pagina: number) => void, cambiarTamanio: (tamanio: number) => void}}
 *   `inicio` es inclusivo y `fin` exclusivo, listos para `slice(inicio, fin)`.
 */
export default function usePaginacion(
  total,
  { tamanioInicial = TAMANIO_PAGINA_DEFAULT, claveReinicio } = {}
) {
  const [pagina, setPagina] = useState(1);
  const [tamanio, setTamanio] = useState(tamanioInicial);

  // Reinicio durante el render y no en un efecto: con un efecto se dibujaría un frame con la
  // página vieja sobre los datos nuevos (por ejemplo, "Mostrando 276–300 de 12").
  const [claveVista, setClaveVista] = useState(claveReinicio);
  if (claveVista !== claveReinicio) {
    setClaveVista(claveReinicio);
    setPagina(1);
  }

  const totalPaginas = Math.max(1, Math.ceil(total / tamanio));
  // Acotada al rango por si la lista se achicó sin cambiar la clave de reinicio.
  const actual = Math.min(Math.max(1, pagina), totalPaginas);
  const inicio = (actual - 1) * tamanio;
  const fin = Math.min(inicio + tamanio, total);

  const irAPagina = (nueva) => setPagina(Math.min(Math.max(1, nueva), totalPaginas));

  // Cambiar cuántas filas se ven también vuelve a la 1: quedarse en la "página 7" con otro
  // tamaño muestra un tramo que no tiene relación con el que se estaba leyendo.
  const cambiarTamanio = (nuevo) => {
    setTamanio(nuevo);
    setPagina(1);
  };

  return { pagina: actual, totalPaginas, tamanio, inicio, fin, irAPagina, cambiarTamanio };
}
