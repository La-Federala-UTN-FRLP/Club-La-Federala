// Respuestas tardías (#411) y autorización por acción en el panel del mapa (#410).
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getLoteById } from "../../lib/api/lotes";
import { getReservaActivaByLoteId } from "../../lib/api/reservas";
import { getVentaAsociadaByLoteId } from "../../lib/api/ventas";
import { getArchivosByLote, getFileSignedUrl } from "../../lib/api/archivos";
import { endSession, startSession } from "../../lib/auth/session";
import LoteSidePanel from "./LoteSidePanel";

const { toastEstable, auth } = vi.hoisted(() => ({
  toastEstable: { error: () => {}, info: () => {} },
  auth: { user: { id: 1, role: "ADMINISTRADOR" } },
}));

vi.mock("../../app/providers/AuthProvider", () => ({ useAuth: () => auth }));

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
const panel = (selectedLotId, props) => (
  <MemoryRouter>
    <LoteSidePanel show onHide={() => {}} selectedLotId={selectedLotId} {...props} />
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
    auth.user = { id: 1, role: "ADMINISTRADOR", inmobiliariaId: 1 };
    vi.mocked(getLoteById).mockReset();
    vi.mocked(getReservaActivaByLoteId).mockReset().mockResolvedValue(null);
    vi.mocked(getVentaAsociadaByLoteId).mockReset().mockResolvedValue(null);
    vi.mocked(getArchivosByLote).mockReset().mockResolvedValue([]);
    vi.mocked(getFileSignedUrl).mockReset().mockResolvedValue(null);
    startSession();
  });

  afterEach(() => {
    endSession();
    vi.unstubAllGlobals();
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
  const roles = ["ADMINISTRADOR", "GESTOR", "INMOBILIARIA", "TECNICO"];
  const estados = ["DISPONIBLE", "EN_PROMOCION", "CON_PRIORIDAD", "RESERVADO", "VENDIDO", "NO_DISPONIBLE", "ALQUILADO"];
  it.each(roles.flatMap((role) => estados.map((estado) => [role, estado])))(
    "%s en %s consulta y ofrece la acción según el permiso efectivo",
    async (role, estado) => {
      auth.user = { ...auth.user, role };
      const puedeVender = role === "ADMINISTRADOR" || role === "GESTOR";
      const puedeReservar = role !== "TECNICO";
      getLoteById.mockResolvedValue({ data: { ...lote(1), estado } });
      getReservaActivaByLoteId.mockResolvedValue({ id: 8, inmobiliariaId: 1 });
      getVentaAsociadaByLoteId.mockResolvedValue({ id: 9 });
      await act(async () => { render(panel(1)); });

      const estadoReservable = ["DISPONIBLE", "EN_PROMOCION", "CON_PRIORIDAD"].includes(estado);
      expect(Boolean(screen.queryByRole("button", { name: "Reservar" }))).toBe(estadoReservable && puedeReservar);
      expect(Boolean(screen.queryByRole("button", { name: "Ver Reserva" }))).toBe(estado === "RESERVADO" && puedeReservar);
      expect(Boolean(screen.queryByRole("button", { name: "Ver Venta" }))).toBe(estado === "VENDIDO" && puedeVender);
      expect(Boolean(screen.queryByRole("button", { name: /Editar información del lote/ }))).toBe(role !== "INMOBILIARIA");
      expect(screen.getByRole("button", { name: "Ver Detalle Completo" })).toBeEnabled();
      expect(getReservaActivaByLoteId).toHaveBeenCalledTimes(estado === "RESERVADO" && puedeReservar ? 1 : 0);
      expect(getVentaAsociadaByLoteId).toHaveBeenCalledTimes(estado === "VENDIDO" && puedeVender ? 1 : 0);
    },
  );

  it("no abre reserva ajena ni repite la petición al consultar el detalle", async () => {
    auth.user = { ...auth.user, role: "INMOBILIARIA" };
    getLoteById.mockResolvedValue({ data: { ...lote(1), estado: "RESERVADO" } });
    getReservaActivaByLoteId.mockResolvedValue({ id: 8, inmobiliariaId: 2 });
    await act(async () => { render(panel(1)); });
    expect(screen.queryByRole("button", { name: "Ver Reserva" })).not.toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Ver Detalle Completo" })); });
    expect(screen.queryByRole("button", { name: "Ver Reserva" })).not.toBeInTheDocument();
    expect(getReservaActivaByLoteId).toHaveBeenCalledTimes(1);
  });

  it("descarta una denegación por ownership y conserva el estado comercial", async () => {
    auth.user = { ...auth.user, role: "INMOBILIARIA" };
    getLoteById.mockResolvedValue({ data: { ...lote(1), estado: "RESERVADO" } });
    getReservaActivaByLoteId.mockRejectedValue(Object.assign(new Error("Reserva ajena"), { status: 403 }));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await act(async () => { render(panel(1)); });
      expect(screen.getByText(/^reservado$/i)).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Ver Reserva" })).not.toBeInTheDocument();
      expect(getReservaActivaByLoteId).toHaveBeenCalledTimes(1);
    } finally {
      log.mockRestore();
    }
  });

  it("ignora una venta pendiente tras cerrar y reabrir con otra sesión", async () => {
    const venta = diferido();
    getLoteById.mockResolvedValue({ data: { ...lote(1), estado: "VENDIDO" } });
    getVentaAsociadaByLoteId.mockReturnValue(venta.promesa);
    let view;
    await act(async () => { view = render(panel(1)); });
    expect(getVentaAsociadaByLoteId).toHaveBeenCalledTimes(1);
    view.rerender(panel(1, { show: false }));
    auth.user = { id: 2, role: "INMOBILIARIA", inmobiliariaId: 2 };
    await act(async () => { view.rerender(panel(1)); });
    await act(async () => { venta.resolver({ id: 9 }); await venta.promesa; });
    expect(screen.queryByRole("button", { name: "Ver Venta" })).not.toBeInTheDocument();
    expect(getVentaAsociadaByLoteId).toHaveBeenCalledTimes(1);
  });

  it("descarta el detalle recibido durante el reingreso de la misma cuenta", async () => {
    const json = diferido();
    const anterior = new Response();
    const leerJson = vi.spyOn(anterior, "json").mockReturnValue(json.promesa);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(anterior).mockImplementationOnce(async () =>
      Response.json({ data: { ...lote(1), descripcion: "Datos de la sesión vigente" } }),
    ));
    const api = await vi.importActual("../../lib/api/lotes");
    getLoteById.mockImplementation(api.getLoteById);

    let view;
    await act(async () => { view = render(panel(1)); });
    expect(leerJson).toHaveBeenCalledOnce();

    endSession();
    startSession(); // Id, rol e inmobiliaria siguen siendo los mismos.
    await act(async () => { json.resolver({ data: { ...lote(1), descripcion: "Datos de la sesión anterior" } }); });
    expect(screen.queryByText(/Lote N° 1/)).not.toBeInTheDocument();
    expect(getArchivosByLote).not.toHaveBeenCalled();

    view.rerender(panel(1, { show: false }));
    await act(async () => { view.rerender(panel(1)); });
    expect(screen.getByText(/Lote N° 1/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar descripción" }));
    expect(screen.getByText("Datos de la sesión vigente")).toBeInTheDocument();
  });

  it("muestra la imagen del lote vigente y usa su firma renovada", async () => {
    getLoteById.mockImplementation(async (id) => ({ data: lote(id) }));
    getArchivosByLote.mockImplementation(async (id) => [{ id: id + 20, tipo: "IMAGEN" }]);
    getFileSignedUrl
      .mockResolvedValueOnce({ url: "https://fixture.test/primera", expiresAt: "2025-01-01T00:00:00Z" })
      .mockResolvedValueOnce({ url: "https://fixture.test/renovada", expiresAt: "2099-01-01T00:00:00Z" })
      .mockResolvedValueOnce({ url: "https://fixture.test/segundo-lote", expiresAt: "2099-01-01T00:00:00Z" });
    let view;
    await act(async () => { view = render(panel(1)); });
    const img = screen.getByRole("img", { name: "Imagen 1 de 1" });
    expect(img).toHaveAttribute("src", "https://fixture.test/primera");
    await act(async () => { fireEvent.error(img); });
    expect(img).toHaveAttribute("src", "https://fixture.test/renovada");
    await act(async () => { view.rerender(panel(2)); });
    expect(screen.getByRole("img", { name: "Imagen 1 de 1" })).toHaveAttribute("src", "https://fixture.test/segundo-lote");
    expect(getFileSignedUrl.mock.calls.map(([id]) => id)).toEqual([21, 21, 22]);
  });
});
