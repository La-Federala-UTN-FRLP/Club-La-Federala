// Regresión del punto A del issue #411: la "carrera del panel del mapa" no es reproducible.
//
// Por qué no lo es: el efecto que carga el lote (src/components/Mapa/LoteSidePanel.jsx L137-229)
// declara `let active = true` y devuelve `() => { active = false }`. Cada `await` del efecto está
// seguido de un `if (!active) return;` (L144, 152, 171, 191, 195, 203, 207, 217), así que cuando
// cambia `selectedLotId` React corre la limpieza del efecto viejo ANTES de volver a ejecutarlo:
// la respuesta tardía del lote anterior ya no puede escribir estado. Lo mismo hace `handleReserve`
// con el contador `reserveOpSeq` + `isStale()` (L111, L325-327, L354). Esto se corrigió en el
// commit e814b33 "fix(mapa): corrige reservas y sincronización del panel lateral (#244)".
//
// Este test fija esa garantía: selecciona el lote 1, cambia al 2, y resuelve las respuestas en
// orden invertido (primero la del 2, después la tardía del 1). El panel tiene que seguir en el 2.
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getLoteById } from "../../lib/api/lotes";
import LoteSidePanel from "./LoteSidePanel";

// Un único objeto de toast para todos los renders: el fallback `useToast() || { error: () => {} }`
// de L75 crea un objeto nuevo en cada render y `showError` está en las dependencias del efecto
// (L230), así que sin un valor estable el efecto se volvería a disparar en bucle.
const { toastEstable } = vi.hoisted(() => ({
  toastEstable: { error: () => {}, info: () => {} },
}));

vi.mock("../../app/providers/ToastProvider", () => ({
  useToast: () => toastEstable,
}));

// Se conserva el resto del módulo real (lo usan las cards que el panel importa) y se reemplaza
// solo lo que pide el efecto.
vi.mock("../../lib/api/lotes", async (importOriginal) => ({
  ...(await importOriginal()),
  getLoteById: vi.fn(),
}));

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

/** Promesa que resuelve recién cuando el test lo decide. */
const diferido = () => {
  let resolver;
  const promesa = new Promise((res) => {
    resolver = res;
  });
  return { promesa, resolver };
};

const lote = (id) => ({
  id,
  numero: id,
  estado: "DISPONIBLE",
  subestado: "NO_CONSTRUIDO",
  fraccion: { numero: 1 },
});

// El panel usa useNavigate(), así que necesita un Router aunque el test no navegue.
const panel = (selectedLotId) => (
  <MemoryRouter>
    <LoteSidePanel show onHide={() => {}} selectedLotId={selectedLotId} />
  </MemoryRouter>
);

describe("LoteSidePanel: respuestas fuera de orden al cambiar de lote", () => {
  // jsdom no trae matchMedia y el <Offcanvas> de react-bootstrap lo usa (useBreakpoint).
  // Se define acá y no en el setup común para no cambiar el entorno de los demás tests.
  beforeAll(() => {
    if (typeof window.matchMedia !== "function") {
      window.matchMedia = (query) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      });
    }
  });

  beforeEach(() => {
    vi.mocked(getLoteById).mockReset();
  });

  it("muestra el lote seleccionado aunque la respuesta del anterior llegue después", async () => {
    const primera = diferido();
    const segunda = diferido();
    vi.mocked(getLoteById).mockImplementation((id) =>
      String(id) === "1" ? primera.promesa : segunda.promesa
    );

    // Se selecciona el lote 1 y, antes de que conteste, se pasa al lote 2.
    const { rerender } = render(panel(1));
    rerender(panel(2));

    // Primero contesta el lote 2 (el vigente) y después, tarde, el lote 1. Tras cada respuesta
    // se espera dentro de act() para que React procese el re-render antes de la aserción: si no,
    // la aserción podría correr antes de que el estado tardío se pintara y no probaría nada.
    segunda.resolver({ data: lote(2) });
    await act(async () => {
      await segunda.promesa;
    });
    expect(screen.getByText(/Lote N° 2/)).toBeInTheDocument();

    primera.resolver({ data: lote(1) });
    await act(async () => {
      await primera.promesa;
    });

    // La respuesta tardía del lote 1 no pisa al lote vigente.
    expect(screen.getByText(/Lote N° 2/)).toBeInTheDocument();
    expect(screen.queryByText(/Lote N° 1\b/)).not.toBeInTheDocument();
  });
});
