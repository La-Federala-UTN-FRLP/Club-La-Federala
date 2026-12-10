// #399 / RN-008: con un plan de pagos vigente el monto de la venta no se puede editar. El editor lo
// detecta con el `planPagos` (solo vigente) que ya trae la venta, sin consultas adicionales.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import VentaEditarCard from "./VentaEditarCard.jsx";
import { getVentaById } from "../../../lib/api/ventas.js";
import { MENSAJE_MONTO_BLOQUEADO_POR_PLAN } from "../../../utils/ventaState";

vi.mock("../../../lib/api/ventas.js", () => ({
  getVentaById: vi.fn(),
  updateVenta: vi.fn(),
}));
vi.mock("../../../lib/api/inmobiliarias.js", () => ({ getAllInmobiliarias: vi.fn().mockResolvedValue({ data: [] }) }));
vi.mock("../../../lib/api/personas.js", () => ({ getAllPersonas: vi.fn().mockResolvedValue({ data: [] }) }));

const venta = (extra = {}) => ({
  id: 1,
  numero: "V-1",
  monto: 9000,
  estado: "INICIADA",
  estadoCobro: "PENDIENTE",
  estadoOperativo: "OPERATIVO",
  fechaVenta: "2026-01-10T12:00:00.000Z",
  compradores: [],
  lote: { id: 3, mapId: "L-3" },
  planPagos: [],
  ...extra,
});

const abrir = async (v) => {
  getVentaById.mockResolvedValue({ data: v });
  render(<VentaEditarCard open venta={v} inmobiliarias={[{ id: 1, nombre: "Inmo" }]} onCancel={() => {}} />);
  await waitFor(() => expect(getVentaById).toHaveBeenCalled());
  return screen.getByLabelText("Monto");
};

describe("VentaEditarCard — monto con plan de pagos vigente", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sin plan vigente el monto es editable y no muestra la explicación", async () => {
    const input = await abrir(venta());

    expect(input).toBeEnabled();
    expect(screen.queryByText(MENSAJE_MONTO_BLOQUEADO_POR_PLAN)).not.toBeInTheDocument();
  });

  it("con plan vigente el monto queda bloqueado y se explica el motivo", async () => {
    const input = await abrir(venta({ planPagos: [{ id: 7 }] }));

    expect(input).toBeDisabled();
    expect(input).toHaveValue(9000);
    expect(screen.getByText(MENSAJE_MONTO_BLOQUEADO_POR_PLAN)).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-describedby", "venta-monto-bloqueado");
  });
});
