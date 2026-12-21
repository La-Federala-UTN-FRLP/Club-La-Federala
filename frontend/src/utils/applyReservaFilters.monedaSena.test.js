// AI-080 (revisión del PR #459): filtro por moneda de la seña y rango de seña sobre una sola moneda, sin
// conversiones. Las reservas sin seña no entran en un filtro de seña.
import { describe, expect, it } from "vitest";
import { applyReservaFilters } from "./applyReservaFilters.js";

const r = (id, moneda, seña, monedaSena) => ({ id, moneda, seña, monedaSena, estado: "ACTIVA", estadoOperativo: "OPERATIVO" });
// 2 y 3: oferta en USD con la seña en ARS. 5: sin seña. 6: la fila no trae la moneda de la seña.
const ROWS = [
  r(1, "USD", 1000, "USD"),
  r(2, "USD", 1500000, "ARS"),
  r(3, "USD", 800, "ARS"),
  r(4, "ARS", 2000, "USD"),
  r(5, "USD", null, "USD"),
  r(6, "USD", 900, null),
];
const ids = (rows) => rows.map((x) => x.id);
const rango = (min, max) => ({ seña: { min, max } });

describe("applyReservaFilters — seña con moneda propia (AI-080)", () => {
  it("sin filtro de seña: todas, también las que no tienen seña", () => {
    expect(ids(applyReservaFilters(ROWS, {}))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ids(applyReservaFilters(ROWS, { monedaSena: null, ...rango(null, null) }))).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("la moneda de la seña filtra por la de la seña, no por la de la oferta", () => {
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "ARS" }))).toEqual([2, 3]);
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "USD" }))).toEqual([1, 4]);
  });

  it("el rango se aplica sobre la moneda elegida: 800 ARS no entra en un rango en USD", () => {
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "USD", ...rango(500, 1500) }))).toEqual([1]);
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "ARS", ...rango(500, 1500) }))).toEqual([3]);
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "ARS", ...rango(1000000, null) }))).toEqual([2]);
  });

  it("sin moneda elegida, el rango es en USD (lo indican el chip y la escala): nunca mezcla monedas", () => {
    expect(ids(applyReservaFilters(ROWS, rango(500, 3000)))).toEqual([1, 4]);
    expect(ids(applyReservaFilters(ROWS, rango(null, 1500)))).toEqual([1]);
  });

  it("una reserva sin seña no entra en un filtro de seña, aunque el mínimo sea 0", () => {
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "USD", ...rango(0, 5000) }))).not.toContain(5);
    expect(ids(applyReservaFilters(ROWS, rango(null, 5000)))).not.toContain(5);
  });

  it("si la fila no trae la moneda de la seña, no se le supone la de la reserva", () => {
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "USD" }))).not.toContain(6);
    expect(ids(applyReservaFilters(ROWS, rango(500, 1500)))).not.toContain(6);
  });

  it("una moneda inválida no filtra (no se interpreta como ninguna)", () => {
    expect(ids(applyReservaFilters(ROWS, { monedaSena: "EUR" }))).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
