// src/components/Reportes/SelectorMoneda.jsx
// Selector de moneda de los reportes que viven en una sola moneda: ventas por período y cuotas
// vencidas. El backend no convierte, así que elegir la moneda es elegir qué reporte se pide.

import { useRef } from "react";
import { MONEDAS } from "./etiquetas";

/**
 * Selector de moneda: un segmented control de dos opciones.
 *
 * Es un `radiogroup` y no dos botones sueltos porque elegir la moneda es elegir una de dos
 * alternativas excluyentes, no disparar dos acciones. Eso trae el teclado que corresponde: un
 * solo tabstop (roving tabindex: solo la opción activa es alcanzable con Tab) y las flechas
 * para moverse entre las opciones, con el foco siguiendo a la selección.
 */
export default function SelectorMoneda({ valor, onCambiar, idEtiqueta }) {
  const opciones = useRef([]);

  const mover = (paso) => {
    const actual = MONEDAS.indexOf(valor);
    const siguiente = (actual + paso + MONEDAS.length) % MONEDAS.length;
    onCambiar(MONEDAS[siguiente]);
    // En un radiogroup la flecha mueve el foco y la selección a la vez.
    opciones.current[siguiente]?.focus();
  };

  const alPresionar = (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      mover(1);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      mover(-1);
    }
  };

  return (
    <div className="reporte-moneda" role="radiogroup" aria-labelledby={idEtiqueta}>
      {MONEDAS.map((moneda, indice) => {
        const activa = moneda === valor;
        return (
          <button
            key={moneda}
            // `type="button"`: adentro de la tarjeta de filtros, que es un <form>, el default
            // sería "submit" y tocar la moneda dispararía la consulta.
            type="button"
            role="radio"
            aria-checked={activa}
            tabIndex={activa ? 0 : -1}
            ref={(el) => {
              opciones.current[indice] = el;
            }}
            className={`reporte-moneda__opcion${activa ? " reporte-moneda__opcion--activa" : ""}`}
            onClick={() => onCambiar(moneda)}
            onKeyDown={alPresionar}
          >
            {moneda}
          </button>
        );
      })}
    </div>
  );
}
