import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import TablaLotes from "./TablaLotes";

const auth = vi.hoisted(() => ({ user: { id: 1, role: "ADMINISTRADOR" } }));
vi.mock("../../../app/providers/AuthProvider", () => ({ useAuth: () => auth }));
beforeEach(() => { auth.user.role = "ADMINISTRADOR"; });
vi.mock("../../Mapa/MapaInteractivo", () => ({ default: () => null }));

const lote = { id: 7, numero: 3, fraccion: { numero: 2 }, estado: "DISPONIBLE", prioridad: [] };
const abrir = () => fireEvent.click(screen.getByRole("button", { name: /Registrar operaci.n/ }));
const accion = (name) => screen.getByRole("button", { name });
const tabla = (datos, onRegistrarOperacion) => (
  <MemoryRouter>
    <TablaLotes lotes={datos} userKey="prioridad-test" onRegistrarOperacion={onRegistrarOperacion} />
  </MemoryRouter>
);

it.each([
  ["DISPONIBLE", [], true, true, true],
  ["EN_PROMOCION", [], true, true, true],
  ["DISPONIBLE", [{ id: 8, ownerType: "INMOBILIARIA", inmobiliariaId: 3 }], false, true, true],
  ["EN_PROMOCION", [{ id: 8 }], false, true, true],
  ["CON_PRIORIDAD", [{ id: 8 }], false, true, true],
  ["RESERVADO", [], false, false, true],
  ["VENDIDO", [], false, false, false],
  ["NO_DISPONIBLE", [], false, false, false],
  ["ALQUILADO", [], false, false, false],
])("%s con prioridad %j aplica las restricciones comerciales", (estado, prioridad, puedePrioridad, puedeReserva, puedeVenta) => {
  render(tabla([{ ...lote, estado, prioridad }]));
  abrir();
  expect(accion("Registrar Prioridad").disabled).toBe(!puedePrioridad);
  expect(accion("Registrar Reserva").disabled).toBe(!puedeReserva);
  expect(accion("Registrar Venta").disabled).toBe(!puedeVenta);
  if (prioridad.length) expect(accion("Registrar Prioridad")).toHaveAttribute("title", "Este lote ya tiene una prioridad activa.");
});

it("la fila adopta la prioridad actualizada y preserva la diferencia entre vacío y desconocido", () => {
  const onRegistrarOperacion = vi.fn();
  const { rerender } = render(tabla([{ ...lote, prioridad: undefined }], onRegistrarOperacion));
  abrir();
  expect(accion("Registrar Prioridad")).toBeDisabled();
  expect(accion("Registrar Prioridad")).toHaveAttribute("title", "No se pudo confirmar la prioridad activa del lote.");
  rerender(tabla([lote], onRegistrarOperacion));
  fireEvent.click(accion("Registrar Prioridad"));
  expect(onRegistrarOperacion).toHaveBeenCalledWith("prioridad", lote);

  rerender(tabla([{ ...lote, estado: "CON_PRIORIDAD", prioridad: [{ id: 12 }] }], onRegistrarOperacion));
  abrir();
  expect(accion("Registrar Prioridad")).toBeDisabled();
  rerender(tabla([{ ...lote, estado: "RESERVADO" }], onRegistrarOperacion));
  expect(accion("Registrar Reserva")).toBeDisabled();
  rerender(tabla([{ ...lote, estado: "VENDIDO" }], onRegistrarOperacion));
  expect(accion("Registrar Venta")).toBeDisabled();
});

it("al paginar y cambiar el conjunto filtrado toma el dato de la nueva fila", () => {
  const datos = Array.from({ length: 26 }, (_, i) => ({ ...lote, id: i + 1, numero: i + 1 }));
  datos[25].prioridad = [{ id: 91 }];
  const { rerender } = render(tabla(datos));
  fireEvent.click(screen.getByRole("button", { name: /Siguiente/ }));
  abrir();
  expect(accion("Registrar Prioridad")).toBeDisabled();

  rerender(tabla([datos[0]]));
  abrir();
  expect(accion("Registrar Prioridad")).toBeEnabled();
});

it.each(["INMOBILIARIA", "TECNICO"])("%s conserva su permiso de operaciones por fila", (role) => {
  auth.user.role = role;
  render(tabla([lote], vi.fn()));
  expect(screen.queryByRole("button", { name: /Registrar operaci.n/ })).not.toBeInTheDocument();
});
