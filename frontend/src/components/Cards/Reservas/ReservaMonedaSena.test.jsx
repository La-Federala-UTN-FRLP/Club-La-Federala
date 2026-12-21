// AI-080 (#447): la seña tiene moneda propia. Alta: selector que sigue a la moneda de la oferta hasta que el
// usuario lo toca. Edición: selector independiente, bloqueado si una venta consumió la reserva. Ficha y
// tabla: cada importe en su moneda, sin convertir.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import ReservaCrearCard from "./ReservaCrearCard";
import ReservaEditarCard from "./ReservaEditarCard";
import ReservaVerCard from "./ReservaVerCard";
import { reservasTablePreset } from "../../Table/TablaReservas/presets/reservas.table.jsx";
import { getReservaById, updateReserva } from "../../../lib/api/reservas.js";

const usuario = { id: 1, role: "ADMINISTRADOR" };
vi.mock("../../../app/providers/AuthProvider.jsx", () => ({ useAuth: () => ({ user: usuario }) }));
vi.mock("../../../lib/api/reservas.js", () => ({ createReserva: vi.fn(), getReservaById: vi.fn(), updateReserva: vi.fn() }));
vi.mock("../../../lib/api/lotes.js", () => ({
  getAllLotes: vi.fn(async () => ({ data: [{ id: 9, mapId: "Lote4-1", estado: "DISPONIBLE" }] })),
}));
vi.mock("../../../lib/api/inmobiliarias.js", () => ({ getAllInmobiliarias: vi.fn(async () => ({ data: [] })) }));

const texto = (s) => String(s).replace(/\u00a0/g, " ");
const selOferta = () => screen.getByRole("combobox", { name: "Moneda de la reserva" });
const selSena = () => screen.getByRole("combobox", { name: "Moneda de la seña" });

const reserva = {
  id: 3, numero: "R-001", estado: "ACTIVA", estadoOperativo: "OPERATIVO", ventaId: null,
  fechaReserva: "2030-03-01T12:00:00.000Z", fechaFinReserva: "2030-03-16T12:00:00.000Z",
  seña: 1500000, moneda: "USD", monedaSena: "ARS", ofertaInicial: 10000, ofertaActual: 10000,
  clienteId: 15, cliente: { id: 15, nombre: "Ana", apellido: "Paz" },
  loteId: 9, lote: { id: 9, numero: 4, fraccion: { numero: 1 } }, inmobiliariaId: null,
};

beforeEach(() => vi.clearAllMocks());

describe("ReservaCrearCard", () => {
  const abrir = async () => {
    render(<ReservaCrearCard open onCancel={vi.fn()} onCreated={vi.fn()} />);
    await screen.findByRole("combobox", { name: "Moneda de la seña" });
  };

  it("por defecto es la de la oferta y la sigue mientras no se la elige", async () => {
    const user = userEvent.setup();
    await abrir();
    expect([selOferta().value, selSena().value]).toEqual(["USD", "USD"]);
    await user.selectOptions(selOferta(), "ARS");
    expect(selSena().value).toBe("ARS");
    await user.selectOptions(selOferta(), "USD");
    expect(selSena().value).toBe("USD");
  });

  it("una vez elegida queda fija y conserva el importe, aunque cambie la de la oferta", async () => {
    const user = userEvent.setup();
    await abrir();
    const monto = screen.getByRole("spinbutton", { name: "Monto de la seña" });
    await user.type(monto, "1500000");
    await user.selectOptions(selSena(), "ARS");
    await user.selectOptions(selOferta(), "ARS");
    await user.selectOptions(selOferta(), "USD");
    expect([selOferta().value, selSena().value, monto.value]).toEqual(["USD", "ARS", "1500000"]);
  });
});

describe("ReservaEditarCard", () => {
  const abrir = async (r) => {
    getReservaById.mockResolvedValue({ success: true, data: r });
    updateReserva.mockResolvedValue({ success: true, data: r });
    render(<ReservaEditarCard open reservaId={r.id} onCancel={vi.fn()} onSaved={vi.fn()} />);
    const sena = await screen.findByRole("spinbutton", { name: "Seña" });
    await waitFor(() => expect(sena).toHaveValue(r.seña ?? null));
    return sena;
  };
  const guardar = (user) => user.click(screen.getByRole("button", { name: "Guardar cambios" }));

  // Revisión del PR #459: cada cambio de la seña lleva el par (importe, moneda) que se vio al abrir; la
  // moneda solo viaja como valor nuevo si el usuario la cambió.
  const VISTA = { senaEsperada: 1500000, monedaSenaEsperada: "ARS" };

  it("cambiar solo la moneda de la seña envía la moneda nueva y la seña que se vio", async () => {
    const user = userEvent.setup();
    await abrir(reserva);
    expect(selSena().value).toBe("ARS");
    await user.selectOptions(selSena(), "USD");
    await guardar(user);
    expect(updateReserva).toHaveBeenCalledWith(3, { monedaSena: "USD", ...VISTA });
  });

  it("cambiar solo el importe no reenvía la moneda: manda la que se vio como esperada", async () => {
    const user = userEvent.setup();
    const sena = await abrir(reserva);
    fireEvent.change(sena, { target: { value: "1600000" } });
    await guardar(user);
    expect(updateReserva).toHaveBeenCalledWith(3, { seña: 1600000, ...VISTA });
  });

  it("sin cambios en la seña no envía ni la seña ni los esperados", async () => {
    const user = userEvent.setup();
    await abrir(reserva);
    const numero = screen.getByPlaceholderText("Ej: RES-2025-01");
    await user.clear(numero);
    await user.type(numero, "R-002");
    await guardar(user);
    expect(updateReserva).toHaveBeenCalledWith(3, { numero: "R-002" });
  });

  it("409 porque otra edición cambió la seña: muestra el aviso y no cierra", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    getReservaById.mockResolvedValue({ success: true, data: reserva });
    updateReserva.mockRejectedValue(Object.assign(new Error("La seña de la reserva cambió mientras se editaba"), { status: 409 }));
    render(<ReservaEditarCard open reservaId={3} onCancel={onCancel} onSaved={vi.fn()} />);
    const sena = await screen.findByRole("spinbutton", { name: "Seña" });
    await waitFor(() => expect(sena).toHaveValue(1500000));
    fireEvent.change(sena, { target: { value: "1600000" } });
    await guardar(user);
    expect(await screen.findByText(/La seña de la reserva cambió mientras se editaba/)).toBeInTheDocument();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("sin seña: al rectificar la moneda de la oferta, la de la seña la sigue", async () => {
    const user = userEvent.setup();
    await abrir({ ...reserva, seña: null, monedaSena: "USD" });
    await user.selectOptions(selOferta(), "ARS");
    expect(selSena().value).toBe("ARS");
    await user.type(screen.getByRole("spinbutton", { name: "Oferta acordada en ARS" }), "9000000");
    await guardar(user);
    expect(updateReserva).toHaveBeenCalledWith(3, {
      moneda: "ARS", ofertaInicial: 9000000, monedaSena: "ARS", senaEsperada: null, monedaSenaEsperada: "USD",
    });
  });

  it("consumida por una venta: selector deshabilitado, con su moneda y la explicación", async () => {
    await abrir({ ...reserva, estado: "ACEPTADA", ventaId: 44 });
    expect(selSena()).toBeDisabled();
    expect(selSena().value).toBe("ARS");
    expect(screen.getByText(/La seña y su moneda forman parte de la venta que consumió la reserva/)).toBeInTheDocument();
  });
});

describe("ficha y tabla", () => {
  const valor = (etiqueta) => texto(screen.getByText(etiqueta).parentElement.querySelector(".field-value").textContent);

  it("ReservaVerCard: la seña en su moneda y el indicador cuando difiere de la oferta", () => {
    render(<ReservaVerCard open onClose={vi.fn()} reserva={reserva} />);
    expect(valor("OFERTA INICIAL")).toBe("US$ 10.000,00");
    expect(valor("SEÑA")).toBe("$ 1.500.000,00");
    expect(screen.getByText("Oferta en USD · seña en ARS")).toBeInTheDocument();
  });

  it("ReservaVerCard: misma moneda, o sin seña, sin indicador", () => {
    const { rerender } = render(<ReservaVerCard open onClose={vi.fn()} reserva={{ ...reserva, seña: 1000, monedaSena: "USD" }} />);
    expect(valor("SEÑA")).toBe("US$ 1.000,00");
    expect(screen.queryByText(/Oferta en/)).toBeNull();
    rerender(<ReservaVerCard open onClose={vi.fn()} reserva={{ ...reserva, seña: null }} />);
    expect(screen.queryByText(/Oferta en/)).toBeNull();
  });

  it("tabla de reservas: la seña en su moneda", () => {
    const columna = reservasTablePreset.columns.find((c) => c.id === "seña");
    expect(texto(columna.accessor({ sena: "1500000", moneda: "USD", monedaSena: "ARS" }))).toBe("$ 1.500.000,00");
    expect(texto(columna.accessor({ sena: "1000", moneda: "USD", monedaSena: "USD" }))).toBe("US$ 1.000,00");
    expect(columna.accessor({ sena: null, monedaSena: "ARS" })).toBe("—");
  });
});
