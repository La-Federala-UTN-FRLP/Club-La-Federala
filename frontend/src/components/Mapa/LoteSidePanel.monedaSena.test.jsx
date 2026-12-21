// AI-080 (revisión del PR #459): la reserva que se lleva al mapa desde la tabla conserva la seña y su
// moneda, y el panel la muestra en esa moneda (antes la metadata no traía la seña y el panel suponía USD).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getLoteById } from "../../lib/api/lotes";
import { endSession, startSession } from "../../lib/auth/session";
import { useMapaSeleccion } from "../../hooks/useMapaSeleccion";
import LoteSidePanel from "./LoteSidePanel";
import TablaReservas from "../Table/TablaReservas/TablaReservas";

// El toast tiene que ser estable: el panel lo usa en dependencias de efectos.
const { auth, toastEstable } = vi.hoisted(() => ({
  auth: { user: { id: 1, role: "ADMINISTRADOR", inmobiliariaId: null } },
  toastEstable: { error: () => {}, info: () => {} },
}));

vi.mock("../../app/providers/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("../../app/providers/ToastProvider", () => ({ useToast: () => toastEstable }));
vi.mock("../../lib/api/lotes", async (importOriginal) => ({ ...(await importOriginal()), getLoteById: vi.fn() }));
vi.mock("../../lib/api/archivos", async (importOriginal) => ({
  ...(await importOriginal()),
  getArchivosByLote: vi.fn(async () => []),
  getFileSignedUrl: vi.fn(async () => null),
}));
vi.mock("../../lib/api/reservas", async (importOriginal) => ({
  ...(await importOriginal()),
  getReservaActivaByLoteId: vi.fn(async () => null),
}));
vi.mock("../../lib/api/ventas", async (importOriginal) => ({
  ...(await importOriginal()),
  getVentaAsociadaByLoteId: vi.fn(async () => null),
}));
// Se captura la proyección que la tabla le pasa al hook de "Ver en mapa".
vi.mock("../../hooks/useMapaSeleccion", () => ({
  useMapaSeleccion: vi.fn(() => ({ openPreview: vi.fn(), closePreview: vi.fn(), goToMapaCompleto: vi.fn(), previewOpen: false, previewMapIds: [] })),
}));

const texto = (s) => String(s).replace(/\u00a0/g, " ");

beforeAll(() => {
  if (typeof window.matchMedia !== "function") {
    window.matchMedia = (query) => ({
      matches: false, media: query, onchange: null, addEventListener: () => {}, removeEventListener: () => {},
      addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    });
  }
});

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  startSession();
});

afterEach(() => {
  endSession();
  vi.unstubAllGlobals();
});

describe("TablaReservas → mapa", () => {
  // Fila tal como la arma lib/api/reservas (fromApi): la seña viene como `seña`.
  const fila = (extra) => ({
    id: 3, numero: "R-1", estado: "ACTIVA", estadoOperativo: "OPERATIVO", loteId: 9, lote: { id: 9, mapId: "Lote4-1" },
    cliente: { nombre: "Ana", apellido: "Paz" }, moneda: "USD", seña: "1500000", monedaSena: "ARS", ...extra,
  });
  const metadata = (row) => {
    render(<MemoryRouter><TablaReservas reservas={[row]} data={[row]} lotes={[]} selectedIds={[]} onSelectedChange={vi.fn()} /></MemoryRouter>);
    return vi.mocked(useMapaSeleccion).mock.calls.at(-1)[0].getMetadata(row);
  };

  it("la metadata lleva la seña y la moneda de la seña, no la de la oferta", () => {
    expect(metadata(fila())).toMatchObject({ montoSeña: "1500000", monedaSena: "ARS" });
  });

  it("sin seña o sin moneda en la fila: null, no se supone una", () => {
    expect(metadata(fila({ seña: null, monedaSena: null }))).toMatchObject({ montoSeña: null, monedaSena: null });
  });
});

describe("LoteSidePanel: seña de la reserva seleccionada", () => {
  const abrir = async (item) => {
    vi.mocked(getLoteById).mockResolvedValue({ data: { id: 9, numero: 9, estado: "RESERVADO", subestado: "NO_CONSTRUIDO", fraccion: { numero: 1 } } });
    const mapHighlight = { source: "reservas", metaByLoteId: { 9: [{ type: "reserva", reservaId: 3, numero: "R-1", estado: "ACTIVA", ...item }] } };
    await act(async () => {
      render(<MemoryRouter><LoteSidePanel show onHide={() => {}} selectedLotId={9} mapHighlight={mapHighlight} /></MemoryRouter>);
    });
    fireEvent.click(screen.getByRole("button", { name: /Mostrar información de reservas/ }));
  };

  it.each([
    ["en ARS aunque la oferta sea en USD", { montoSeña: "1500000", monedaSena: "ARS" }, "$ 1.500.000,00"],
    ["en USD", { montoSeña: 1000, monedaSena: "USD" }, "US$ 1.000,00"],
    ["sin la moneda en la metadata: sin símbolo (no supone USD)", { montoSeña: 900, monedaSena: null }, "900,00"],
  ])("la seña se muestra %s", async (_caso, item, esperado) => {
    await abrir(item);
    expect(texto(screen.getByTestId("reserva-sena").textContent)).toBe(esperado);
  });

  it("sin seña no muestra la fila", async () => {
    await abrir({ montoSeña: null, monedaSena: "USD" });
    expect(screen.queryByTestId("reserva-sena")).toBeNull();
    expect(screen.getByText("R-1")).toBeInTheDocument();
  });
});
