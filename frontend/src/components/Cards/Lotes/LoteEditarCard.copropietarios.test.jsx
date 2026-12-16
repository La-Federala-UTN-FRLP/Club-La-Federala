// Editor de lotes — copropietarios (#427). Componente real: el selector múltiple excluye al principal,
// el payload lleva copropietarioIds solo si el usuario cambió el conjunto (lotePayload.js) y elegir
// como principal a un copropietario lo quita de la lista en la misma edición.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoteEditarCard from "./LoteEditarCard.jsx";
import { updateLote } from "../../../lib/api/lotes.js";

const PERSONAS = [
  { id: 5, nombre: "Pedro", apellido: "Principal", identificadorTipo: "DNI", identificadorValor: "500" },
  { id: 7, nombre: "Ana", apellido: "Copro", identificadorTipo: "DNI", identificadorValor: "700" },
  { id: 8, nombre: "Beto", apellido: "Copro", identificadorTipo: "DNI", identificadorValor: "800" },
  { id: 9, nombre: "Ceci", apellido: "Nueva", identificadorTipo: "DNI", identificadorValor: "900" },
];

vi.mock("../../../lib/api/lotes.js", () => ({ updateLote: vi.fn(), getLoteById: vi.fn() }));
vi.mock("../../../lib/api/ventas.js", () => ({ getVentaAsociadaByLoteId: vi.fn().mockResolvedValue(null) }));
vi.mock("../../../lib/api/personas.js", () => ({ getAllPersonas: vi.fn(async ({ q }) => ({
  personas: PERSONAS.filter((p) => [p.nombre, p.apellido].join(' ').toLowerCase().includes(q.toLowerCase())),
})) }));
vi.mock("../../../lib/api/archivos.js", () => ({
  uploadArchivo: vi.fn(),
  getArchivosByLote: vi.fn().mockResolvedValue([]),
  deleteArchivo: vi.fn(),
  getFileSignedUrl: vi.fn(),
}));
vi.mock("../../../app/providers/ToastProvider.jsx", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock("../../../app/providers/AuthProvider.jsx", () => ({ useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }) }));

const lote = (extra = {}) => ({
  id: 1,
  numero: 3,
  fraccion: { numero: 2 },
  tipo: "LOTE_VENTA",
  estado: "DISPONIBLE",
  subestado: "NO_CONSTRUIDO",
  numPartido: 62,
  propietarioId: 5,
  propietario: PERSONAS[0],
  copropietarios: [PERSONAS[1], PERSONAS[2]],
  superficie: 450,
  precio: 1000,
  descripcion: "",
  deuda: false,
  ubicacion: null,
  alquilerActivo: null,
  ocupacion: "NO_ALQUILADO",
  ...extra,
});

const montar = (inicial) => render(<LoteEditarCard open lote={inicial} loteId={inicial.id} lotes={[]} onSaved={vi.fn()} onCancel={vi.fn()} />);
const usuario = () => userEvent.setup();
const guardar = (u) => u.click(screen.getByRole("button", { name: "Guardar cambios" }));
const payloadEnviado = async () => {
  await waitFor(() => expect(updateLote).toHaveBeenCalledTimes(1));
  return updateLote.mock.calls[0][1];
};
/** Titularidad que vio el formulario al abrirse (PR #433): Pedro principal, Ana y Beto copropietarios. */
const VIO = { propietarioEsperadoId: 5, copropietarioIdsEsperados: [7, 8] };
const bloqueCopropietarios = () => screen.getByText("Copropietarios").closest(".buyersBlock");
/** Espera a que la lista de personas esté cargada (el principal se muestra por nombre). */
const personasCargadas = () => screen.findByDisplayValue("Pedro Principal");

beforeEach(() => {
  vi.clearAllMocks();
  updateLote.mockImplementation(async (id, payload) => ({ data: { ...lote({ id }), ...payload } }));
});

describe("LoteEditarCard — copropietarios (#427)", () => {
  it("muestra los copropietarios del lote", async () => {
    montar(lote());
    await personasCargadas();
    const bloque = within(bloqueCopropietarios());
    expect(bloque.getByText("Ana Copro")).toBeInTheDocument();
    expect(bloque.getByText("Beto Copro")).toBeInTheDocument();
  });

  it("una edición descriptiva no envía copropietarioIds", async () => {
    const u = usuario();
    montar(lote());
    await personasCargadas();
    await u.type(screen.getByPlaceholderText("Notas relevantes del lote…"), "Con cerco");
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ descripcion: "Con cerco" });
  });

  it("quitar un copropietario envía el conjunto resultante", async () => {
    const u = usuario();
    montar(lote());
    await personasCargadas();
    const [quitarAna] = within(bloqueCopropietarios()).getAllByTitle("Quitar copropietario");
    await u.click(quitarAna);
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ copropietarioIds: [8], ...VIO });
  });

  it("agregar un copropietario: el principal no se ofrece y se envía el conjunto completo", async () => {
    const u = usuario();
    montar(lote());
    await personasCargadas();
    const buscador = within(bloqueCopropietarios()).getByPlaceholderText("Agregar otro copropietario…");

    await u.type(buscador, "Principal");
    expect(await within(bloqueCopropietarios()).findByText("Sin resultados")).toBeInTheDocument();

    await u.clear(buscador);
    await u.type(buscador, "Ceci");
    await u.click(await within(bloqueCopropietarios()).findByRole("button", { name: /Ceci Nueva/ }));
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ copropietarioIds: [7, 8, 9], ...VIO });
  });

  it("elegir como principal a un copropietario lo quita de la lista y envía ambos cambios", async () => {
    const u = usuario();
    montar(lote());
    const principal = await personasCargadas();
    await u.clear(principal);
    await u.type(principal, "Ana");
    await u.click(await screen.findByRole("button", { name: /Ana Copro/ }));

    expect(within(bloqueCopropietarios()).queryByText("Ana Copro")).not.toBeInTheDocument();
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ propietarioId: 7, copropietarioIds: [8], ...VIO });
  });

  it("si el lote no informa sus copropietarios, el selector queda deshabilitado y no se envían", async () => {
    const u = usuario();
    montar(lote({ copropietarios: undefined }));
    await personasCargadas();
    expect(within(bloqueCopropietarios()).queryByPlaceholderText(/copropietario/)).not.toBeInTheDocument();
    await u.type(screen.getByPlaceholderText("Notas relevantes del lote…"), "x");
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ descripcion: "x" });
  });

  it("la respuesta del guardado con los copropietarios resultantes se adopta como nuevo detalle", async () => {
    const u = usuario();
    const onSaved = vi.fn();
    render(<LoteEditarCard open lote={lote()} loteId={1} lotes={[]} onSaved={onSaved} onCancel={vi.fn()} />);
    await personasCargadas();
    updateLote.mockResolvedValueOnce({ data: lote({ copropietarios: [PERSONAS[2]] }) });
    await u.click(within(bloqueCopropietarios()).getAllByTitle("Quitar copropietario")[0]);
    await guardar(u);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0][0].copropietarios).toEqual([PERSONAS[2]]);
  });
});
