import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import process from "node:process";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoteCrearCard from "./components/Cards/Lotes/LoteCrearCard";
import LoteEditarCard from "./components/Cards/Lotes/LoteEditarCard";
import ReservaCrearCard from "./components/Cards/Reservas/ReservaCrearCard";
import VentaCrearCard from "./components/Cards/Ventas/VentaCrearCard";
import VentaEditarCard from "./components/Cards/Ventas/VentaEditarCard";
import TablaLotes from "./components/Table/TablaLotes/TablaLotes";
import LoteSidePanel from "./components/Mapa/LoteSidePanel";
import { getAllLotes } from "./lib/api/lotes";

const { state, toast } = vi.hoisted(() => ({
  state: { user: null },
  toast: { error: vi.fn(), info: vi.fn() },
}));
vi.mock("./app/providers/AuthProvider", () => ({ useAuth: () => state }));
vi.mock("./app/providers/ToastProvider", () => ({ useToast: () => toast }));
vi.mock("./components/Mapa/MapaInteractivo", () => ({ default: () => null }));

const base = process.env.ISSUE410_BASELINE === "1";
const requests = [];
const lotes = Array.from({ length: 50 }, (_, i) => ({
  id: i + 1, numero: i + 1, estado: "DISPONIBLE", prioridad: [],
  fraccion: { numero: 1 }, propietarioId: 1, copropietarios: [],
}));
const personas = Array.from({ length: 250 }, (_, i) => ({
  id: i + 1, nombre: "Persona", apellido: `Sintetica ${i + 1}`, estadoOperativo: "OPERATIVO",
  identificadorTipo: "DNI", identificadorValor: String(10000000 + i),
}));
const venta = { id: 1, estado: "INICIADA", monto: 100, compradores: [personas[0]] };
let loteActual;
let lotesRespuesta;

function responder(path, { method } = {}) {
  const url = new URL(path, "http://fixture.test");
  const route = url.pathname.replace(/^\/api/, "");
  let status = 200;
  let payload = { data: [] };
  if (route === "/lotes") payload = { data: { lotes: lotesRespuesta } };
  if (route === "/lotes/1") payload = { data: loteActual };
  if (route === "/ventas/1") payload = { data: venta };
  if (route === "/personas") {
    const q = url.searchParams.get("q");
    const limit = Number(url.searchParams.get("limit")) || personas.length;
    const matching = personas.filter((p) => !q || p.nombre.toLowerCase().includes(q.toLowerCase()));
    payload = { personas: matching.slice(0, limit).map(({ id, ...p }) => ({ ...p, idPersona: id })), total: matching.length };
  }
  if (route === "/ventas" && !["GESTOR", "ADMINISTRADOR"].includes(state.user.role)) {
    status = 403;
    payload = { message: "Acceso denegado" };
  }
  const body = JSON.stringify(payload);
  requests.push({ route, method, query: url.search, status, bytes: new TextEncoder().encode(body).length,
    records: payload.personas?.length ?? 0 });
  return Promise.resolve(new Response(body, { status }));
}

const view = (children) => <MemoryRouter>{children}</MemoryRouter>;
const personasGets = () => requests.filter((r) => r.route === "/personas" && r.method === "GET");
const log = (metric) => { if (process.env.ISSUE410_MEASURE === "1") console.log(JSON.stringify(metric)); };

beforeEach(() => {
  requests.length = 0;
  state.user = { id: 1, role: "ADMINISTRADOR", inmobiliariaId: 1 };
  loteActual = lotes[0];
  lotesRespuesta = lotes;
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(responder));
  vi.stubGlobal("matchMedia", () => ({
    matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("issue 410 - medicion local en el limite de fetch", () => {
  it.each([10, 25, 50])("tabla con %s filas", async (size) => {
    lotesRespuesta = lotes.slice(0, size);
    const { data } = await getAllLotes();
    await act(async () => {
      render(view(<TablaLotes lotes={data} userKey="issue410" onRegistrarOperacion={vi.fn()} />));
    });
    if (size === 50) {
      fireEvent.click(screen.getByRole("button", { name: /25/ }));
      await act(async () => {
        fireEvent.click(within(screen.getByRole("listbox")).getByRole("button", { name: "50" }));
      });
    }
    expect(screen.getAllByRole("button", { name: /Registrar operaci.n/ })).toHaveLength(size);
    const list = requests.filter((r) => r.route === "/lotes").length;
    const extra = requests.filter((r) => r.route === "/prioridades").length;
    log({ size, list, extra, total: requests.length });
    expect(list).toBe(1);
    expect(extra).toBe(base ? size : 0);
  });

  it.each([
    ["LoteCrear", () => <LoteCrearCard open />],
    ["LoteEditar", () => <LoteEditarCard open lote={loteActual} />],
    ["ReservaCrear", () => <ReservaCrearCard open />],
    ["VentaCrear", () => <VentaCrearCard open />],
    ["VentaEditar", () => <VentaEditarCard open venta={venta} />],
  ])("%s al abrir y escribir", async (form, card) => {
    vi.useFakeTimers();
    await act(async () => { render(view(card())); });
    const apertura = personasGets();
    const input = screen.getAllByPlaceholderText(/Buscar por nombre|Agregar otro comprador/i)[0];
    for (const value of ["p", "pe", "per", "pers", "perso", "person", "persona"]) {
      fireEvent.change(input, { target: { value } });
      await act(async () => { await vi.advanceTimersByTimeAsync(40); });
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(299); });
    const busqueda = personasGets().slice(apertura.length);
    log({ form, apertura, busqueda });
    expect(apertura).toHaveLength(base ? 1 : 0);
    expect(busqueda).toHaveLength(base ? 0 : 1);
    if (!base) {
      const params = new URLSearchParams(busqueda[0].query);
      expect(params.get("q")).toBe("persona");
      expect(params.get("limit")).toBe("10");
      expect(busqueda[0].records).toBe(10);
    }
  });

  it.each([
    ["INMOBILIARIA", "VENDIDO", "/ventas", 403],
    ["ADMINISTRADOR", "VENDIDO", "/ventas", 200],
    ["GESTOR", "RESERVADO", "/reservas", 200],
    ["TECNICO", "VENDIDO", "/ventas", 403],
  ])("mapa, %s en %s", async (role, estado, operation, status) => {
    state.user = { ...state.user, role };
    loteActual = { ...loteActual, estado };
    await act(async () => { render(view(<LoteSidePanel show selectedLotId={1} />)); });
    const extra = requests.filter((r) => r.route === operation);
    log({ role, estado, routes: requests.map(({ route, status: code }) => [route, code]) });
    expect(extra.map((r) => r.status)).toEqual(base || status === 200 ? [status] : []);
    if (role === "INMOBILIARIA") {
      expect(Boolean(screen.queryByRole("button", { name: "Ver Venta" }))).toBe(base);
    }
  });
});
