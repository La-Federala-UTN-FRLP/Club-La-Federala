import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ReservaCrearCard from "./Reservas/ReservaCrearCard";
import VentaCrearCard from "./Ventas/VentaCrearCard";
import VentaEditarCard from "./Ventas/VentaEditarCard";

const { auth, toast } = vi.hoisted(() => ({
  auth: { user: null },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../../app/providers/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("../../app/providers/ToastProvider", () => ({ useToast: () => toast }));

const lote = { id: 4, numero: 4, mapId: "L-4", estado: "DISPONIBLE" };
const anterior = { id: 11, nombre: "Comprador", apellido: "Histórico", estadoOperativo: "ELIMINADO" };
const venta = { id: 2, numero: "V-410", estado: "INICIADA", estadoCobro: "PENDIENTE", estadoOperativo: "OPERATIVO",
  fechaVenta: "2026-12-15T12:00:00Z", monto: 15000, moneda: "USD", tipoPago: "CONTADO",
  loteId: lote.id, compradores: [anterior], comprador: anterior };
const personas = [
  { idPersona: 20, nombre: "Beatriz", apellido: "Sintética", estado: "OPERATIVO" },
  { idPersona: 21, nombre: "Carla", apellido: "Sintética", estado: "OPERATIVO" },
];
const solicitudes = [];
let reserva;
let loteComercial;

function setupFetch(path, options) {
  const url = new URL(path, "http://fixture.test");
  const route = url.pathname.replace(/^\/api/, "");
  const method = options.method;
  solicitudes.push({ route, method, query: url.search, body: options.body && JSON.parse(options.body) });
  let json = { success: true, data: [] };
  if (method === "GET") {
    if (route === "/personas") {
      const q = url.searchParams.get("q")?.toLowerCase();
      json = { personas: personas.filter((p) => p.nombre.toLowerCase().startsWith(q)), total: 1 };
    }
    if (route === "/lotes") json = { data: { lotes: [loteComercial] } };
    if (route === "/lotes/4") json = { data: loteComercial };
    if (route === "/ventas/2") json = { data: venta };
    if (route === "/reservas") json = { success: true, data: reserva ? [reserva] : [] };
  } else {
    json = { success: true, data: route === "/reservas" ? { id: 6, loteId: 4 } : venta };
  }
  return Promise.resolve(new Response(JSON.stringify(json), { status: 200 }));
}

const open = (card) => act(async () => { render(<MemoryRouter>{card}</MemoryRouter>); });
const edit = (element, value) => fireEvent.change(element, { target: { value } });
const seleccionar = async (input, q, label) => {
  edit(input, q);
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  fireEvent.click(screen.getByRole("button", { name: label }));
};
const submit = (name) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });
const requestBody = (route, method) => solicitudes.find((r) => r.method === method && r.route === route)?.body;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  vi.stubGlobal("fetch", vi.fn(setupFetch));
  auth.user = { id: 3, role: "ADMINISTRADOR", inmobiliariaId: 1 };
  solicitudes.length = 0;
  reserva = null;
  loteComercial = lote;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("ReservaCrear envía el cliente remoto y conserva el lote fijo y el tenant del usuario", async () => {
  auth.user = { ...auth.user, role: "INMOBILIARIA" };
  const { container } = render(<MemoryRouter><ReservaCrearCard open loteIdPreSeleccionado={4} lockLote /></MemoryRouter>);
  await act(async () => {});
  await seleccionar(screen.getByRole("textbox", { name: "COMPRADOR" }), "bea", /Beatriz/);
  edit(screen.getByPlaceholderText("Ej: RES-2025-01"), "RES-410");
  edit(container.querySelector("input[name=plazoReserva]"), "2026-12-24");
  edit(container.querySelector("input[name=ofertaInicial]"), "12000");
  await submit("Confirmar Reserva");
  expect(requestBody("/reservas", "POST")).toMatchObject({
    clienteId: 20, loteId: 4, numero: "RES-410", ofertaInicial: 12000, moneda: "USD",
  });
  expect(requestBody("/reservas", "POST")).toHaveProperty("inmobiliariaId", null);
});

it("VentaCrear envía dos compradores y mantiene los importes y moneda de la reserva", async () => {
  loteComercial = { ...lote, estado: "RESERVADO" };
  reserva = { id: 6, numero: "R-6", loteId: 4, estado: "ACTIVA", estadoOperativo: "OPERATIVO",
    ofertaActual: 12500, ofertaInicial: 13000, moneda: "ARS", inmobiliariaId: 1 };
  await open(<VentaCrearCard open loteIdPreSeleccionado={4} lockLote />);
  await seleccionar(screen.getByRole("textbox", { name: "Compradores" }), "bea", /Beatriz/);
  await seleccionar(screen.getByRole("textbox", { name: "Compradores" }), "car", /Carla/);
  edit(screen.getByPlaceholderText("Ej: CCLF-2025-01"), "V-410");
  edit(screen.getByPlaceholderText("Ej: Contado, Transferencia, Mixto"), "CONTADO");
  await submit("Confirmar Venta");
  expect(requestBody("/ventas", "POST")).toMatchObject({
    loteId: 4, compradorId: 20, compradores: [{ personaId: 20 }, { personaId: 21 }],
    monto: 13000, moneda: "ARS", inmobiliariaId: 1, tipoPago: "CONTADO",
  });
  expect(requestBody("/ventas", "POST")).not.toHaveProperty("reservaId");
});

it("VentaEditar conserva comprador histórico y envía nuevos compradores sin editar monto", async () => {
  await open(<VentaEditarCard open venta={venta} />);
  expect(screen.getByText("Comprador Histórico")).toBeInTheDocument();
  await seleccionar(screen.getByRole("textbox", { name: "Compradores" }), "car", /Carla/);
  await submit("Guardar cambios");
  expect(requestBody("/ventas/2", "PUT")).toMatchObject({ compradores: [{ personaId: 11 }, { personaId: 21 }] });
  expect(requestBody("/ventas/2", "PUT")).not.toHaveProperty("monto");
});
