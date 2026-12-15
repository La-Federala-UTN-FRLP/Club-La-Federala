// Editor de lotes — titularidad esperada (PR #433). Componente real: cada cambio de propietario
// principal o de copropietarios informa la titularidad que inicializó la sesión de edición
// (propietarioEsperadoId, copropietarioIdsEsperados), nunca la de una prop más nueva que el formulario
// no muestra. Un 409 del backend no se presenta como éxito ni se reintenta.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoteEditarCard from "./LoteEditarCard.jsx";
import { getLoteById, updateLote } from "../../../lib/api/lotes.js";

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

/** Pedro principal; Ana y Beto copropietarios, salvo que el test diga otra cosa. */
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

function montar(inicial) {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  const props = { lotes: [], onSaved, onCancel };
  const view = render(<LoteEditarCard open lote={inicial} loteId={inicial.id} {...props} />);
  /** Nueva prop `lote` con la misma id (detalle fresco que llega mientras el editor está abierto). */
  const actualizar = (nuevo) => view.rerender(<LoteEditarCard open lote={nuevo} loteId={nuevo.id} {...props} />);
  return { onSaved, onCancel, actualizar };
}

const usuario = () => userEvent.setup();
const guardar = (u) => u.click(screen.getByRole("button", { name: "Guardar cambios" }));
const payloadEnviado = async () => {
  await waitFor(() => expect(updateLote).toHaveBeenCalledTimes(1));
  return updateLote.mock.calls[0][1];
};
const bloque = () => within(screen.getByText("Copropietarios").closest(".buyersBlock"));
const personasCargadas = () => screen.findByDisplayValue("Pedro Principal");
const elegirPrincipal = async (u, texto, opcion) => {
  const input = await personasCargadas();
  await u.clear(input);
  await u.type(input, texto);
  await u.click(await screen.findByRole("button", { name: opcion }));
};
const agregarCopropietario = async (u, texto, opcion) => {
  const buscador = bloque().getByPlaceholderText(/Agregar (otro )?copropietario/);
  await u.type(buscador, texto);
  await u.click(await bloque().findByRole("button", { name: opcion }));
};
const vio = (propietarioEsperadoId, copropietarioIdsEsperados) => ({ propietarioEsperadoId, copropietarioIdsEsperados });

beforeEach(() => {
  vi.clearAllMocks();
  updateLote.mockImplementation(async (id, payload) => ({ data: { ...lote({ id }), ...payload } }));
});

describe("LoteEditarCard — titularidad esperada (PR #433)", () => {
  it("cambiar solo el principal informa la titularidad vista sin enviar los copropietarios", async () => {
    const u = usuario();
    montar(lote());
    await elegirPrincipal(u, "Ceci", /Ceci Nueva/);
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ propietarioId: 9, ...vio(5, [7, 8]) });
  });

  it("al cambiar el principal se aclara que el anterior deja de ser titular, salvo que se lo agregue", async () => {
    const u = usuario();
    montar(lote());
    await elegirPrincipal(u, "Ana", /Ana Copro/);
    expect(screen.getByRole("note")).toHaveTextContent("Pedro Principal dejará de ser titular del lote");

    // Conservar al anterior como copropietario es explícito: la edición lo envía en el conjunto.
    await agregarCopropietario(u, "Pedro", /Pedro Principal/);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    await guardar(u);
    // Ana pasó a principal (el editor la quitó de la lista); los esperados son los originales.
    expect(await payloadEnviado()).toEqual({ propietarioId: 7, copropietarioIds: [5, 8], ...vio(5, [7, 8]) });
  });

  it("titularidad inicial vacía: agregar el primer copropietario informa []", async () => {
    const u = usuario();
    montar(lote({ copropietarios: [] }));
    await personasCargadas();
    await agregarCopropietario(u, "Ceci", /Ceci Nueva/);
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ copropietarioIds: [9], ...vio(5, []) });
  });

  it("dato fresco del mismo lote con el formulario intacto: formulario y referencia lo adoptan juntos", async () => {
    const u = usuario();
    const { actualizar } = montar(lote());
    await personasCargadas();
    actualizar(lote({ copropietarios: [PERSONAS[1], PERSONAS[2], PERSONAS[3]] }));
    await waitFor(() => expect(bloque().getByText("Ceci Nueva")).toBeInTheDocument());

    const quitarBeto = bloque().getAllByTitle("Quitar copropietario")[1];
    await u.click(quitarBeto);
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ copropietarioIds: [7, 9], ...vio(5, [7, 8, 9]) });
  });

  it("dato fresco con el formulario ya modificado: se conservan lo cargado y la referencia original", async () => {
    const u = usuario();
    const { actualizar } = montar(lote());
    await personasCargadas();
    await u.click(bloque().getAllByTitle("Quitar copropietario")[0]); // quita a Ana

    actualizar(lote({ copropietarios: [PERSONAS[1], PERSONAS[2], PERSONAS[3]] }));
    expect(bloque().queryByText("Ceci Nueva")).not.toBeInTheDocument();
    expect(bloque().queryByText("Ana Copro")).not.toBeInTheDocument();

    await guardar(u);
    // Los esperados son los que inicializaron el formulario: el backend detecta que Ceci se agregó (409).
    expect(await payloadEnviado()).toEqual({ copropietarioIds: [8], ...vio(5, [7, 8]) });
  });

  it("una edición solo descriptiva no envía titularidad", async () => {
    const u = usuario();
    montar(lote());
    await personasCargadas();
    await u.type(screen.getByPlaceholderText("Notas relevantes del lote…"), "Con cerco");
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ descripcion: "Con cerco" });
  });

  it("sin los copropietarios del lote, principal y copropietarios quedan deshabilitados y no se envía titularidad", async () => {
    const u = usuario();
    montar(lote({ copropietarios: undefined }));
    const principal = await personasCargadas();
    expect(principal).toBeDisabled();
    expect(bloque().queryByPlaceholderText(/copropietario/)).not.toBeInTheDocument();

    await u.type(screen.getByPlaceholderText("Notas relevantes del lote…"), "x");
    await guardar(u);
    expect(await payloadEnviado()).toEqual({ descripcion: "x" });
  });

  it("sin cambios no se llama al backend", async () => {
    const u = usuario();
    const { onSaved } = montar(lote());
    await personasCargadas();
    await guardar(u);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(updateLote).not.toHaveBeenCalled();
  });
});

describe("LoteEditarCard — conflicto de titularidad (409)", () => {
  const MENSAJE = "El lote cambió desde que abriste el formulario (otra operación modificó el propietario principal o los copropietarios). Revisá los datos y volvé a intentarlo.";
  const conflicto = () => Object.assign(new Error(MENSAJE), { statusCode: 409 });

  it("muestra el mensaje, no informa éxito, no reintenta y permite revisar los datos vigentes", async () => {
    const u = usuario();
    const { onSaved, onCancel } = montar(lote());
    await personasCargadas();
    updateLote.mockRejectedValueOnce(conflicto());
    getLoteById.mockResolvedValueOnce({ data: lote({ copropietarios: [PERSONAS[1], PERSONAS[2], PERSONAS[3]] }) });

    await u.click(bloque().getAllByTitle("Quitar copropietario")[0]);
    await guardar(u);

    expect(await screen.findByText(/cambió desde que abriste el formulario/)).toHaveTextContent("Restablecer");
    await waitFor(() => expect(getLoteById).toHaveBeenCalledWith(1));
    expect(updateLote).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.queryByText("¡Lote guardado exitosamente!")).not.toBeInTheDocument();
    // Lo cargado por el usuario se conserva hasta que decida restablecer.
    expect(bloque().queryByText("Ana Copro")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeEnabled();

    await u.click(screen.getByRole("button", { name: "Restablecer" }));
    expect(bloque().getByText("Ana Copro")).toBeInTheDocument();
    expect(bloque().getByText("Ceci Nueva")).toBeInTheDocument();

    // La nueva edición parte de la titularidad vigente.
    await u.click(bloque().getAllByTitle("Quitar copropietario")[0]);
    await guardar(u);
    await waitFor(() => expect(updateLote).toHaveBeenCalledTimes(2));
    expect(updateLote.mock.calls[1][1]).toEqual({ copropietarioIds: [8, 9], ...vio(5, [7, 8, 9]) });
  });

  it("otros errores conservan el mensaje del backend sin recargar el lote", async () => {
    const u = usuario();
    montar(lote());
    await personasCargadas();
    updateLote.mockRejectedValueOnce(Object.assign(new Error("Datos inválidos"), { statusCode: 400 }));
    await u.click(bloque().getAllByTitle("Quitar copropietario")[0]);
    await guardar(u);
    expect(await screen.findByText("Datos inválidos")).toBeInTheDocument();
    expect(getLoteById).not.toHaveBeenCalled();
  });
});
