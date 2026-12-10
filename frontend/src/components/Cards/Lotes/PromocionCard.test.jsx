// Tarjeta de promoción en modo "ver" (#393, R-03.6): estado sin promoción activa y finalización
// manual que no cancela la reserva o prioridad del lote.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apiLotes from "../../../lib/api/lotes.js";
import PromocionCard from "./PromocionCard";

vi.mock("../../../lib/api/lotes.js", () => ({
  aplicarPromocion: vi.fn(),
  quitarPromocion: vi.fn(),
  getPromocionActiva: vi.fn(),
}));

const PROMO = {
  id: 9,
  precioPromocional: 800,
  precioAnterior: 1000,
  inicio: "2026-12-01T12:00:00.000Z",
  fin: null,
  explicacion: null,
};

const lote = (estado) => ({ id: 7, numero: 3, fraccion: { numero: 2 }, estado });

function renderCard(l) {
  const onCreated = vi.fn();
  const onCancel = vi.fn();
  render(<PromocionCard open modo="ver" lote={l} onCreated={onCreated} onCancel={onCancel} />);
  return { onCreated, onCancel };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PromocionCard — modo ver", () => {
  it("sin promoción activa: lo informa y no ofrece quitar", async () => {
    apiLotes.getPromocionActiva.mockResolvedValue({ data: null });

    renderCard(lote("RESERVADO"));

    expect(await screen.findByText("Este lote ya no tiene una promoción activa.")).toBeInTheDocument();
    expect(screen.queryByText(/Cargando información/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Quitar Promoción" })).not.toBeInTheDocument();
  });

  it("si la consulta falla, no queda cargando indefinidamente", async () => {
    apiLotes.getPromocionActiva.mockRejectedValue(new Error("falló"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    renderCard(lote("CON_PRIORIDAD"));

    expect(await screen.findByText("Este lote ya no tiene una promoción activa.")).toBeInTheDocument();
  });

  it.each(["RESERVADO", "CON_PRIORIDAD"])(
    "lote %s: quitar avisa que la operación no se modifica y solo finaliza la promoción",
    async (estado) => {
      apiLotes.getPromocionActiva.mockResolvedValue({ data: PROMO });
      apiLotes.quitarPromocion.mockResolvedValue({ data: PROMO });
      const { onCreated } = renderCard(lote(estado));

      await userEvent.click(await screen.findByRole("button", { name: "Quitar Promoción" }));

      expect(
        screen.getByText(/la reserva o prioridad vigente no se modifica/),
      ).toBeInTheDocument();
      expect(screen.queryByText("El lote volverá a su precio y estado anterior.")).not.toBeInTheDocument();

      const confirmar = screen.getAllByRole("button", { name: "Quitar Promoción" }).at(-1);
      await userEvent.click(confirmar);

      // Única llamada: finalizar la promoción. No hay llamadas a reservas ni prioridades.
      expect(apiLotes.quitarPromocion).toHaveBeenCalledTimes(1);
      expect(apiLotes.quitarPromocion).toHaveBeenCalledWith(7);
      expect(apiLotes.aplicarPromocion).not.toHaveBeenCalled();
      expect(onCreated).toHaveBeenCalled();
    },
  );

  it("lote EN_PROMOCION: avisa que vuelve a su precio y estado anterior", async () => {
    apiLotes.getPromocionActiva.mockResolvedValue({ data: PROMO });
    renderCard(lote("EN_PROMOCION"));

    await userEvent.click(await screen.findByRole("button", { name: "Quitar Promoción" }));

    expect(screen.getByText("El lote volverá a su precio y estado anterior.")).toBeInTheDocument();
  });
});
