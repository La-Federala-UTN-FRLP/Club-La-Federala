// AI-063 / R-02: una reserva consumida por una venta conserva seña, cliente, fechas y estado. Se
// prueba el editor real: qué campos quedan en solo lectura y qué payload envía.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReservaEditarCard from "./ReservaEditarCard";
import { getReservaById, updateReserva } from "../../../lib/api/reservas.js";

// Usuario estable entre renders, como el del provider real (el editor resetea el formulario si cambia).
const usuario = { id: 1, role: "ADMINISTRADOR" };
vi.mock("../../../app/providers/AuthProvider.jsx", () => ({
  useAuth: () => ({ user: usuario }),
}));

vi.mock("../../../lib/api/reservas.js", () => ({
  getReservaById: vi.fn(),
  updateReserva: vi.fn(),
}));

const MENSAJE_409 =
  "La reserva ya fue consumida por una venta: su seña, cliente, fechas y estado forman parte de esa venta y no se pueden modificar. No se hicieron cambios.";

const reservaBase = {
  id: 3, numero: "R-001", estado: "ACTIVA", estadoOperativo: "OPERATIVO", ventaId: null,
  fechaReserva: "2030-03-01T12:00:00.000Z", fechaFinReserva: "2030-03-16T12:00:00.000Z",
  sena: 1000, ofertaInicial: 10000, clienteId: 15, cliente: { id: 15, nombre: "Ana", apellido: "Paz" },
  loteId: 9, lote: { id: 9, numero: 4, fraccion: { numero: 1 } }, inmobiliariaId: null,
};

/** Abre el editor por id: el formulario se carga una sola vez, con la reserva que devuelve el servidor. */
function renderCard(reserva, onSaved = vi.fn()) {
  getReservaById.mockResolvedValue({ success: true, data: reserva });
  render(<ReservaEditarCard open reservaId={reserva.id} onCancel={vi.fn()} onSaved={onSaved} />);
  return { onSaved };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ReservaEditarCard — reserva consumida por una venta", () => {
  const consumida = { ...reservaBase, estado: "ACEPTADA", ventaId: 44 };

  it("muestra seña, fechas y estado como solo lectura y explica por qué", async () => {
    renderCard(consumida);

    expect(await screen.findByText(/Reserva consumida por una venta\./)).toBeInTheDocument();
    expect(screen.getByText(/Solo se puede actualizar el número de reserva\./)).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "Seña" })).toBeDisabled();
    // Fecha y plazo se muestran como texto, sin inputs de fecha.
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(0);
  });

  it("al guardar envía solo el número de reserva", async () => {
    const user = userEvent.setup();
    updateReserva.mockResolvedValue({ success: true, data: { ...consumida, numero: "R-002" } });
    renderCard(consumida);

    const numero = await screen.findByPlaceholderText("Ej: RES-2025-01");
    await waitFor(() => expect(numero).toHaveValue("R-001"));
    await user.clear(numero);
    await user.type(numero, "R-002");
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(updateReserva).toHaveBeenCalledWith(3, { numero: "R-002" });
  });
});

describe("ReservaEditarCard — formulario abierto antes de que la venta consuma la reserva", () => {
  it("envía la seña modificada y muestra el rechazo del servidor sin cerrar el formulario", async () => {
    const user = userEvent.setup();
    vi.spyOn(console, "error").mockImplementation(() => {});
    updateReserva.mockRejectedValue(Object.assign(new Error(MENSAJE_409), { statusCode: 409 }));
    const { onSaved } = renderCard(reservaBase);

    const sena = await screen.findByRole("spinbutton", { name: "Seña" });
    expect(sena).toBeEnabled();
    await waitFor(() => expect(sena).toHaveValue(1000));
    // jsdom no admite selección en inputs numéricos: se reemplaza el valor directamente.
    fireEvent.change(sena, { target: { value: "2500" } });
    await user.click(screen.getByRole("button", { name: "Guardar cambios" }));

    // AI-080: la seña que se vio va como esperada (el fixture no trae monedaSena: no se envía la moneda).
    expect(updateReserva).toHaveBeenCalledWith(3, { seña: 2500, senaEsperada: 1000 });
    expect(await screen.findByText(MENSAJE_409)).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
  });
});
