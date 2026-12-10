// Acción de promoción por fila (#393, R-03.6): una promoción activa se puede ver y quitar aunque el
// lote esté reservado o con prioridad; en otros estados sin promoción la acción queda deshabilitada.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import TablaLotes from "./TablaLotes";

vi.mock("../../../app/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }),
}));

vi.mock("../../Mapa/MapaInteractivo", () => ({ default: () => null }));

vi.mock("../../../lib/api/prioridades", () => ({
  getAllPrioridades: vi.fn(async () => ({ data: [] })),
}));

const PROMO = { id: 9, precioPromocional: 800, precioAnterior: 1000, inicio: "2026-12-01", fin: null };

const lote = (estado, promocionActiva = null) => ({
  id: 7,
  numero: 3,
  fraccion: { numero: 2 },
  estado,
  precio: 1000,
  promocionActiva,
});

function renderTabla(l) {
  const onAplicarPromo = vi.fn();
  render(
    <MemoryRouter>
      <TablaLotes lotes={[l]} onAplicarPromo={onAplicarPromo} userKey="test" />
    </MemoryRouter>,
  );
  return { onAplicarPromo };
}

beforeEach(() => {
  localStorage.clear();
});

describe("TablaLotes — acción de promoción", () => {
  it.each(["RESERVADO", "CON_PRIORIDAD"])(
    "lote %s con promoción activa: muestra la acción habilitada y la abre en modo ver",
    async (estado) => {
      const l = lote(estado, PROMO);
      const { onAplicarPromo } = renderTabla(l);

      const boton = screen.getByRole("button", { name: "En promoción" });
      expect(boton).toBeEnabled();
      expect(boton).toHaveAttribute("data-tooltip", "Ver Promoción");

      await userEvent.click(boton);
      expect(onAplicarPromo).toHaveBeenCalledWith(l, "ver");
    },
  );

  it("lote EN_PROMOCION: la acción sigue disponible en modo ver", () => {
    renderTabla(lote("EN_PROMOCION", PROMO));
    expect(screen.getByRole("button", { name: "En promoción" })).toBeEnabled();
  });

  it("lote DISPONIBLE: la acción es aplicar", () => {
    renderTabla(lote("DISPONIBLE"));
    expect(screen.getByRole("button", { name: "Aplicar Promoción" })).toBeEnabled();
  });

  it.each(["RESERVADO", "CON_PRIORIDAD", "VENDIDO", "NO_DISPONIBLE"])(
    "lote %s sin promoción activa: la acción no está disponible",
    async (estado) => {
      const { onAplicarPromo } = renderTabla(lote(estado));

      expect(screen.queryByRole("button", { name: "En promoción" })).not.toBeInTheDocument();
      const boton = screen.getByRole("button", { name: "Aplicar Promoción" });
      expect(boton).toBeDisabled();
      await userEvent.click(boton);
      expect(onAplicarPromo).not.toHaveBeenCalled();
    },
  );

  it("lote VENDIDO con promoción activa heredada: la acción no se habilita", () => {
    renderTabla(lote("VENDIDO", PROMO));
    expect(screen.queryByRole("button", { name: "En promoción" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Aplicar Promoción" })).toBeDisabled();
  });
});
