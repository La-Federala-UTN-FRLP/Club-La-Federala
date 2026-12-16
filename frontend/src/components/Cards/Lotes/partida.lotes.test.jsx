// Partida inmobiliaria del lote (#429): campo opcional en el alta y el editor, rótulos de partido y
// partida en las tarjetas y la tabla, y búsqueda por partida.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoteCrearCard from "./LoteCrearCard.jsx";
import LoteEditarCard from "./LoteEditarCard.jsx";
import LoteVerCard from "./LoteVerCard.jsx";
import TablaLotes from "../../Table/TablaLotes/TablaLotes.jsx";
import { getNumPartida } from "../../Table/TablaLotes/utils/getters.js";
import { createLote, getLoteById, updateLote } from "../../../lib/api/lotes.js";
import { loteCreateSchema, PARTIDA_MAX, validarPartida } from "../../../lib/validations/loteCreate.schema.js";
import { applyLoteFilters } from "../../../utils/applyLoteFilters.js";
import { applySearch } from "../../../utils/search/searchCore.js";
import { getLoteSearchFields } from "../../../utils/search/fields/loteSearchFields.js";

const PERSONA = { id: 5, nombre: "Pedro", apellido: "Principal", identificadorTipo: "DNI", identificadorValor: "500" };
const PARTIDA = "062-012345-6";
const ERROR_CARACTERES = "El número de partida solo puede tener dígitos, guiones y barras";
const ERROR_REPETIDA = "Ya existe otro lote con esa partida en el mismo partido.";
const conflicto = (message) => Object.assign(new Error(message), { statusCode: 409 });
const ERROR_LARGO = `El número de partida no puede superar los ${PARTIDA_MAX} caracteres`;

const auth = vi.hoisted(() => ({ role: "ADMINISTRADOR" }));

vi.mock("../../../lib/api/lotes.js", () => ({ createLote: vi.fn(), updateLote: vi.fn(), getLoteById: vi.fn() }));
vi.mock("../../../lib/api/fracciones.js", () => ({
  getAllFracciones: vi.fn(async () => ({ success: true, data: { fracciones: [{ id: 30, numero: 3 }] } })),
}));
vi.mock("../../../lib/api/personas.js", () => ({ getAllPersonas: vi.fn(async () => ({ personas: [PERSONA] })) }));
vi.mock("../../../lib/api/ventas.js", () => ({ getVentaAsociadaByLoteId: vi.fn().mockResolvedValue(null) }));
vi.mock("../../../lib/api/reservas.js", () => ({ getReservaActivaByLoteId: vi.fn().mockResolvedValue(null) }));
vi.mock("../../../lib/api/prioridades", () => ({ getAllPrioridades: vi.fn(async () => ({ data: [] })) }));
vi.mock("../../../lib/api/archivos.js", () => ({
  uploadArchivo: vi.fn(),
  getArchivosByLote: vi.fn().mockResolvedValue([]),
  deleteArchivo: vi.fn(),
  getFileSignedUrl: vi.fn(),
}));
vi.mock("../../../app/providers/ToastProvider.jsx", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock("../../../app/providers/AuthProvider.jsx", () => ({ useAuth: () => ({ user: { id: 1, role: auth.role } }) }));
vi.mock("../Documentos/DocumentoVerCard.jsx", () => ({ default: () => null }));
vi.mock("../../Mapa/MapaInteractivo", () => ({ default: () => null }));

const lote = (extra = {}) => ({
  id: 1,
  numero: 3,
  fraccion: { numero: 2 },
  tipo: "LOTE_VENTA",
  estado: "DISPONIBLE",
  subestado: "NO_CONSTRUIDO",
  numPartido: 62,
  partida: null,
  propietarioId: 5,
  propietario: PERSONA,
  copropietarios: [],
  superficie: 450,
  precio: 1000,
  descripcion: "",
  deuda: false,
  ubicacion: { calle: "MACA", numero: 10 },
  alquilerActivo: null,
  ocupacion: "NO_ALQUILADO",
  ...extra,
});

/** Fila de una tarjeta (rótulo + valor o campo) por su rótulo exacto. */
const fila = (rotulo) => screen.getByText(rotulo, { selector: ".field-label" }).closest(".field-row");
const campo = (rotulo) => within(fila(rotulo)).getByRole(/Partido|Parcela|Precio/.test(rotulo) ? "spinbutton" : "textbox");

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  auth.role = "ADMINISTRADOR";
  updateLote.mockImplementation(async (id, payload) => ({ data: { ...lote({ id }), ...payload } }));
});

describe("validación (mismas reglas que el backend)", () => {
  it.each(["", "   ", null, undefined, PARTIDA, "0001234", "62/12345", "1".repeat(PARTIDA_MAX)])("acepta %j", (valor) => {
    expect(validarPartida(valor)).toBeNull();
  });

  it.each([["12A", ERROR_CARACTERES], ["1 2", ERROR_CARACTERES], ["1".repeat(PARTIDA_MAX + 1), ERROR_LARGO]])("rechaza %j", (valor, mensaje) => {
    expect(validarPartida(valor)).toBe(mensaje);
  });

  it("el schema del alta no la exige y sí exige el partido, con su nombre", () => {
    const { error } = loteCreateSchema.safeParse({ numPartido: "", partida: "" });
    const porCampo = Object.fromEntries(error.issues.map((i) => [i.path[0], i.message]));
    expect(porCampo).not.toHaveProperty("partida");
    expect(porCampo.numPartido).toBe("El número de partido es obligatorio");
  });
});

describe("LoteCrearCard", () => {
  const elegir = async (u, rotulo, opcion) => {
    await u.click(within(fila(rotulo)).getByRole("button"));
    await u.click(within(fila(rotulo)).getByRole("option", { name: opcion }));
  };
  const completar = async (u) => {
    await u.type(campo("N° de Parcela *"), "7");
    await elegir(u, "Tipo *", "Lote Venta");
    await elegir(u, "Estado *", "Disponible");
    await elegir(u, "Sub-Estado *", "Construido");
    await elegir(u, "Fracción *", "Fracción 3");
    await u.type(screen.getByRole("textbox", { name: "Propietario *" }), "Pedro");
    await u.click(await screen.findByRole("button", { name: /Pedro Principal/ }));
    await u.type(campo("Precio *"), "1000");
  };

  it.each([
    ["sin partida no la envía", "", undefined],
    ["con partida la envía como texto, aparte del partido", PARTIDA, PARTIDA],
  ])("crear %s", async (_caso, escrita, enviada) => {
    createLote.mockResolvedValue({ data: { id: 10 } });
    const u = userEvent.setup();
    render(<LoteCrearCard open onCancel={vi.fn()} onCreated={vi.fn()} />);
    await completar(u);
    if (escrita) await u.type(campo("N° de Partida"), escrita);
    await u.click(screen.getByRole("button", { name: "Crear Lote" }));

    await waitFor(() => expect(createLote).toHaveBeenCalledTimes(1));
    const payload = createLote.mock.calls[0][0];
    expect(payload).toMatchObject({ numero: 7, numPartido: 62, fraccionId: 30, propietarioId: 5 });
    expect(payload.partida).toBe(enviada);
  });

  it("rotula el partido como obligatorio y la partida como opcional", () => {
    render(<LoteCrearCard open onCancel={vi.fn()} onCreated={vi.fn()} />);
    expect(within(fila("N° de Partido *")).getByPlaceholderText("N° de partido")).toBeInTheDocument();
    expect(within(fila("N° de Partida")).getByPlaceholderText("N° de partida")).toBeInTheDocument();
    expect(screen.queryByText("N° de Partida *")).not.toBeInTheDocument();
  });

  it("el partido arranca en 62, se puede cambiar y Restablecer lo vuelve a 62", async () => {
    createLote.mockResolvedValue({ data: { id: 10 } });
    const u = userEvent.setup();
    render(<LoteCrearCard open onCancel={vi.fn()} onCreated={vi.fn()} />);
    expect(campo("N° de Partido *")).toHaveValue(62);

    await u.clear(campo("N° de Partido *"));
    await u.type(campo("N° de Partido *"), "70");
    await u.click(screen.getByRole("button", { name: /restablecer/i }));
    expect(campo("N° de Partido *")).toHaveValue(62);

    await completar(u);
    await u.clear(campo("N° de Partido *"));
    await u.type(campo("N° de Partido *"), "70");
    await u.click(screen.getByRole("button", { name: "Crear Lote" }));
    await waitFor(() => expect(createLote).toHaveBeenCalledTimes(1));
    expect(createLote.mock.calls[0][0].numPartido).toBe(70);
  });

  it.each([
    ["de partida repetida se muestra en la partida", ERROR_REPETIDA, "N° de Partida", ERROR_REPETIDA],
    ["de parcela y fracción se sigue mostrando en la parcela", "Ya existe un lote con el número 7 en la fracción 3", "N° de Parcela *", "El lote creado ya existe con ese N° de parcela y fracción."],
  ])("el 409 %s", async (_caso, mensaje, rotulo, mostrado) => {
    createLote.mockRejectedValue(conflicto(mensaje));
    const u = userEvent.setup();
    render(<LoteCrearCard open onCancel={vi.fn()} onCreated={vi.fn()} />);
    await completar(u);
    await u.type(campo("N° de Partida"), "234567");
    await u.click(screen.getByRole("button", { name: "Crear Lote" }));
    expect(fila(rotulo).parentElement).toContainElement(await screen.findByText(mostrado));
  });

  it("una partida inválida muestra su error al escribirla", async () => {
    render(<LoteCrearCard open onCancel={vi.fn()} onCreated={vi.fn()} />);
    await userEvent.type(screen.getByPlaceholderText("N° de partida"), "12A");
    expect(await screen.findByText(ERROR_CARACTERES)).toBeInTheDocument();
  });
});

describe("LoteEditarCard", () => {
  const montar = (l) => render(<LoteEditarCard open lote={l} loteId={l.id} lotes={[]} onSaved={vi.fn()} onCancel={vi.fn()} />);
  const guardar = () => userEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
  const payload = async () => {
    await waitFor(() => expect(updateLote).toHaveBeenCalledTimes(1));
    return updateLote.mock.calls[0][1];
  };

  it("rotula partido y partida por separado, cada uno con su valor", () => {
    montar(lote({ partida: PARTIDA }));
    expect(campo("N° de Partido")).toHaveValue(62);
    expect(campo("N° de Partida")).toHaveValue(PARTIDA);
  });

  it("el partido se puede cambiar después de creado el lote", async () => {
    montar(lote());
    await userEvent.clear(campo("N° de Partido"));
    await userEvent.type(campo("N° de Partido"), "70");
    await guardar();
    expect(await payload()).toEqual({ numPartido: 70 });
  });

  it("agrega la partida a un lote creado sin ella", async () => {
    montar(lote());
    expect(campo("N° de Partida")).toHaveValue("");
    await userEvent.type(campo("N° de Partida"), ` ${PARTIDA} `);
    await guardar();
    expect(await payload()).toEqual({ partida: PARTIDA });
  });

  it("vaciarla la borra (null)", async () => {
    montar(lote({ partida: PARTIDA }));
    await userEvent.clear(campo("N° de Partida"));
    await guardar();
    expect(await payload()).toEqual({ partida: null });
  });

  it("una partida inválida no se envía; al corregirla desaparece el error", async () => {
    montar(lote());
    await userEvent.type(campo("N° de Partida"), "12A");
    await guardar();
    expect(screen.getByText(ERROR_CARACTERES)).toBeInTheDocument();
    expect(updateLote).not.toHaveBeenCalled();

    await userEvent.type(campo("N° de Partida"), "{Backspace}");
    expect(screen.queryByText(ERROR_CARACTERES)).not.toBeInTheDocument();
    await guardar();
    expect(await payload()).toEqual({ partida: "12" });
  });

  it("el 409 de partida repetida se muestra en el campo, sin pedir Restablecer, y se puede corregir el partido", async () => {
    updateLote.mockRejectedValueOnce(conflicto(ERROR_REPETIDA));
    montar(lote());
    await userEvent.type(campo("N° de Partida"), "234567");
    await guardar();
    expect(fila("N° de Partida").parentElement).toContainElement(await screen.findByText(ERROR_REPETIDA));
    expect(screen.queryByText(/Usá «Restablecer»/)).not.toBeInTheDocument();
    expect(getLoteById).not.toHaveBeenCalled();

    await userEvent.clear(campo("N° de Partido"));
    await userEvent.type(campo("N° de Partido"), "55");
    expect(screen.queryByText(ERROR_REPETIDA)).not.toBeInTheDocument();
    await guardar();
    await waitFor(() => expect(updateLote).toHaveBeenCalledTimes(2));
    expect(updateLote.mock.calls[1][1]).toEqual({ numPartido: 55, partida: "234567" });
  });

  it("una partida ya guardada con otro formato no impide editar otro campo", async () => {
    montar(lote({ partida: "ARBA 123" }));
    await userEvent.type(screen.getByPlaceholderText("Notas relevantes del lote…"), "x");
    await guardar();
    expect(await payload()).toEqual({ descripcion: "x" });
  });

  it("TECNICO la ve en solo lectura", () => {
    auth.role = "TECNICO";
    montar(lote({ partida: PARTIDA }));
    expect(campo("N° de Partida")).toBeDisabled();
  });
});

describe("LoteVerCard", () => {
  const ver = (l) => render(<LoteVerCard open lote={l} onClose={vi.fn()} />);

  it("muestra la partida y el partido, cada uno con su rótulo", () => {
    ver(lote({ partida: PARTIDA }));
    expect(fila("N° DE PARTIDO")).toHaveTextContent("62");
    expect(fila("N° DE PARTIDA")).toHaveTextContent(PARTIDA);
  });

  it("sin partida no muestra el partido en su lugar", () => {
    ver(lote());
    expect(fila("N° DE PARTIDA")).toHaveTextContent("Sin información");
  });
});

describe("TablaLotes", () => {
  it("getNumPartida devuelve la partida, nunca el partido", () => {
    expect(getNumPartida(lote({ partida: PARTIDA }))).toBe(PARTIDA);
    expect(getNumPartida(lote())).toBe("");
    expect(getNumPartida(null)).toBe("");
  });

  it("la columna N° Partida muestra la partida y queda vacía si no hay", () => {
    // No está entre las columnas por defecto: se elige desde el selector de columnas (preferencia guardada).
    localStorage.setItem("tablaLotes:columns:v7", JSON.stringify(["id", "numPartida"]));
    const { container } = render(
      <MemoryRouter>
        <TablaLotes lotes={[lote({ partida: PARTIDA }), lote({ id: 2 })]} userKey="test" />
      </MemoryRouter>,
    );
    expect(screen.getAllByText("N° Partida").length).toBeGreaterThan(0);
    const celdas = [...container.querySelectorAll('.tl-tbody [data-col="numPartida"]')].map((c) => c.textContent);
    expect(celdas.sort()).toEqual(["", PARTIDA]);
  });
});

describe("búsqueda por partida", () => {
  const lotes = [lote({ partida: PARTIDA }), lote({ id: 2, partida: "999" }), lote({ id: 3 })];
  const ids = (l) => l.map((x) => x.id);

  it.each([[PARTIDA, [1]], ["012345", [1]], ["62/1", []]])("%s", (q, esperado) => {
    expect(ids(applySearch(lotes, q, getLoteSearchFields))).toEqual(esperado);
    expect(ids(applyLoteFilters(lotes, { q }))).toEqual(esperado);
  });
});
