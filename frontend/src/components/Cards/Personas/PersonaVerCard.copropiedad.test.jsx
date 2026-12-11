// Ficha de persona (#427): la sección PROPIETARIO lista los lotes donde es propietaria principal y
// donde es copropietaria, indicando el rol de cada uno.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import PersonaVerCard from "./PersonaVerCard.jsx";

const DETALLE = {
  id: 30,
  nombre: "Ana",
  apellido: "Copro",
  identificadorTipo: "DNI",
  identificadorValor: "700",
  estado: "OPERATIVO",
  lotesPropios: [{ id: 1, numero: 5, fraccionNumero: 1 }],
  lotesCopropiedad: [{ id: 2, numero: 6, fraccionNumero: 3 }],
  _count: { lotesPropios: 1, lotesCopropiedad: 1, lotesAlquilados: 0, alquileres: 0, Reserva: 0, Venta: 0 },
};

vi.mock("../../../lib/api/personas", () => ({ getPersona: vi.fn(async () => DETALLE) }));
vi.mock("../../../lib/api/lotes", () => ({ getLoteById: vi.fn() }));
vi.mock("../../../lib/api/reservas", () => ({ getReservaById: vi.fn() }));
vi.mock("../../../lib/api/ventas", () => ({ getVentaById: vi.fn() }));
vi.mock("../../../app/providers/AuthProvider", () => ({ useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }) }));
vi.mock("../Lotes/LoteVerCard", () => ({ default: () => null }));
vi.mock("../Reservas/ReservaVerCard", () => ({ default: () => null }));
vi.mock("../Ventas/VentaVerCard", () => ({ default: () => null }));

describe("PersonaVerCard — lotes en copropiedad (#427)", () => {
  it("cuenta y lista los lotes propios y en copropiedad con su rol", async () => {
    const u = userEvent.setup();
    render(<PersonaVerCard open persona={{ id: 30 }} onClose={vi.fn()} />);

    const seccion = await screen.findByRole("button", { name: /PROPIETARIO\s*\(2\)/ });
    await u.click(seccion);

    expect(screen.getByText("Lote 5 - 1")).toBeInTheDocument();
    expect(screen.getByText("Propietario principal")).toBeInTheDocument();
    expect(screen.getByText("Lote 6 - 3")).toBeInTheDocument();
    expect(screen.getByText("Copropietario")).toBeInTheDocument();
  });
});
