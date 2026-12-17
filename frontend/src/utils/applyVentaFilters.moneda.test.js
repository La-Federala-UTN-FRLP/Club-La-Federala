// AI-067: filtro por moneda pactada y rango de monto sobre una sola moneda, sin conversiones.
import { describe, expect, it } from "vitest";
import { applyVentaFilters } from "./applyVentaFilters.js";

const v = (id, moneda, monto) => ({ id, moneda, monto, estado: "INICIADA", estadoOperativo: "OPERATIVO" });
const ROWS = [v(1, "USD", 50000), v(2, "ARS", 45600000), v(3, "USD", 90000), v(4, "ARS", 60000)];
const ids = (rows) => rows.map((r) => r.id);

describe("applyVentaFilters — moneda (AI-067)", () => {
  it("sin filtro de moneda ni rango: todas", () => {
    expect(ids(applyVentaFilters(ROWS, {}))).toEqual([1, 2, 3, 4]);
  });
  it("filtra por moneda", () => {
    expect(ids(applyVentaFilters(ROWS, { monedas: ["ARS"] }))).toEqual([2, 4]);
    expect(ids(applyVentaFilters(ROWS, { monedas: ["USD", "ARS"] }))).toEqual([1, 2, 3, 4]);
  });
  it("el rango se aplica sobre la moneda elegida: 60000 ARS no entra en un rango en USD", () => {
    expect(ids(applyVentaFilters(ROWS, { montoMin: 40000, montoMax: 70000 }))).toEqual([1]);
    expect(ids(applyVentaFilters(ROWS, { monedas: ["ARS"], montoMin: 40000, montoMax: 70000 }))).toEqual([4]);
    expect(ids(applyVentaFilters(ROWS, { monedas: ["ARS"], montoMin: 1000000 }))).toEqual([2]);
  });
  it("con ambas monedas elegidas el rango se aplica en USD (nunca mezcla escalas)", () => {
    expect(ids(applyVentaFilters(ROWS, { monedas: ["USD", "ARS"], montoMin: 40000 }))).toEqual([1, 3]);
  });
});

// #430 (AI-071): el plan puede estar en otra moneda; el filtro usa solo la moneda de la venta.
describe("applyVentaFilters — moneda de la venta, no la del plan (#430)", () => {
  const conPlan = [
    { ...v(1, "USD", 50000), planPagos: [{ id: 7, moneda: "ARS" }] },
    { ...v(2, "ARS", 15000000), planPagos: [{ id: 8, moneda: "USD" }] },
  ];
  it("una venta en USD con plan en ARS se filtra como USD", () => {
    expect(ids(applyVentaFilters(conPlan, { monedas: ["USD"] }))).toEqual([1]);
    expect(ids(applyVentaFilters(conPlan, { monedas: ["ARS"] }))).toEqual([2]);
  });
  it("una venta sin moneda no se asume en ninguna: no entra en el filtro ni en el rango", () => {
    const sinMoneda = [{ id: 9, monto: 50000, estado: "INICIADA", estadoOperativo: "OPERATIVO", planPagos: [{ id: 1, moneda: "USD" }] }];
    expect(ids(applyVentaFilters(sinMoneda, {}))).toEqual([9]);
    expect(ids(applyVentaFilters(sinMoneda, { monedas: ["USD"] }))).toEqual([]);
    expect(ids(applyVentaFilters(sinMoneda, { montoMin: 1 }))).toEqual([]);
  });
});
