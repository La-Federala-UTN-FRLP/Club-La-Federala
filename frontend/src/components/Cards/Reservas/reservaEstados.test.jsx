// R-02 en el frontend: la reserva consumida por una venta se distingue de una vigente con el mismo
// estado y no ofrece acciones que el backend rechaza. No hay estado nuevo: se deriva de ventaId.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import StatusBadge from "../../Table/TablaReservas/cells/StatusBadge.jsx";
import { fromApi } from "../../../lib/api/reservas.js";
import { esReservaConsumida, estadosReservaDisponibles } from "./reservaEstados.js";

const valores = (opciones) => opciones.map((o) => o.value);

describe("esReservaConsumida", () => {
  it("se deriva del vínculo con la venta", () => {
    expect(esReservaConsumida({ estado: "ACEPTADA", ventaId: 9 })).toBe(true);
    expect(esReservaConsumida({ estado: "ACEPTADA", ventaId: null })).toBe(false);
    expect(esReservaConsumida({ estado: "ACEPTADA" })).toBe(false);
    expect(esReservaConsumida({ consumida: true })).toBe(true);
  });

  it("fromApi conserva ventaId y marca la reserva como consumida", () => {
    expect(fromApi({ id: 1, estado: "ACEPTADA", ventaId: 9 })).toMatchObject({ estado: "ACEPTADA", ventaId: 9, consumida: true });
    expect(fromApi({ id: 2, estado: "ACEPTADA", ventaId: null })).toMatchObject({ ventaId: null, consumida: false });
  });
});

describe("estadosReservaDisponibles", () => {
  it("una reserva ACEPTADA vigente ofrece rechazar o cancelar", () => {
    expect(valores(estadosReservaDisponibles("ACEPTADA"))).toEqual(["CANCELADA", "ACEPTADA", "RECHAZADA"]);
  });

  it("una reserva consumida solo muestra su estado actual (no se reactiva ni se cancela)", () => {
    expect(valores(estadosReservaDisponibles("ACEPTADA", { consumida: true }))).toEqual(["ACEPTADA"]);
  });

  it("conserva las transiciones manuales existentes", () => {
    expect(valores(estadosReservaDisponibles("CANCELADA"))).toEqual(["ACTIVA", "CANCELADA"]);
    expect(valores(estadosReservaDisponibles("CONTRAOFERTA"))).toEqual(["CONTRAOFERTA"]);
    expect(valores(estadosReservaDisponibles("EXPIRADA"))).toEqual(["ACTIVA", "EXPIRADA"]);
  });
});

describe("StatusBadge de reservas", () => {
  it("una reserva ACEPTADA vigente muestra solo su estado", () => {
    render(<StatusBadge value="ACEPTADA" />);
    expect(screen.getByText("Aceptada")).toHaveAttribute("title", "Aceptada");
  });

  it("una reserva consumida conserva su estado e indica que tiene venta", () => {
    render(<StatusBadge value="ACEPTADA" consumida />);
    const badge = screen.getByText("Aceptada · con venta");
    expect(badge.getAttribute("title")).toMatch(/consumida por una venta/);
  });
});
