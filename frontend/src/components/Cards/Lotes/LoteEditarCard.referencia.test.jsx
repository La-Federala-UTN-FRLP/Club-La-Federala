// Editor de lotes (#396, PR #426): el payload se arma contra la referencia que efectivamente
// inicializó el formulario. En el Dashboard el editor se abre con la fila del listado y después
// llega el detalle fresco del mismo lote (misma id, objeto nuevo): estas pruebas reproducen ese
// flujo cambiando la prop `lote` del componente real e inspeccionan el payload enviado.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LoteEditarCard from "./LoteEditarCard.jsx";
import { updateLote } from "../../../lib/api/lotes.js";

vi.mock("../../../lib/api/lotes.js", () => ({ updateLote: vi.fn(), getLoteById: vi.fn() }));
vi.mock("../../../lib/api/ventas.js", () => ({ getVentaAsociadaByLoteId: vi.fn().mockResolvedValue(null) }));
vi.mock("../../../lib/api/personas.js", () => ({ getAllPersonas: vi.fn().mockResolvedValue({ personas: [] }) }));
vi.mock("../../../lib/api/archivos.js", () => ({
  uploadArchivo: vi.fn(),
  getArchivosByLote: vi.fn().mockResolvedValue([]),
  deleteArchivo: vi.fn(),
  getFileSignedUrl: vi.fn(),
}));
vi.mock("../../../app/providers/ToastProvider.jsx", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock("../../../app/providers/AuthProvider.jsx", () => ({ useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }) }));

/** Lote tal como lo entrega el adaptador del frontend (fromApi). */
const lote = (extra = {}) => ({
  id: 1,
  numero: 3,
  fraccion: { numero: 2 },
  tipo: "LOTE_VENTA",
  estado: "DISPONIBLE",
  subestado: "NO_CONSTRUIDO",
  numPartido: 62,
  propietarioId: 5,
  superficie: 450,
  precio: 1000,
  descripcion: "",
  deuda: false,
  ubicacion: null,
  alquilerActivo: null,
  ocupacion: "NO_ALQUILADO",
  ...extra,
});

const alquilado = (alquilerId, inquilinoId, extra = {}) =>
  lote({ alquilerActivo: { id: alquilerId, inquilino: { id: inquilinoId, nombre: "Ana" } }, ocupacion: "ALQUILADO", inquilinoId, ...extra });

function montar(inicial) {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  const props = { lotes: [], onSaved, onCancel };
  const view = render(<LoteEditarCard open lote={inicial} loteId={inicial.id} {...props} />);
  /** Nueva prop `lote` (como hace el Dashboard al llegar el detalle o tras guardar). */
  const actualizar = (nuevo, open = true) => view.rerender(<LoteEditarCard open={open} lote={nuevo} loteId={nuevo.id} {...props} />);
  return { onSaved, onCancel, actualizar };
}

const usuario = () => userEvent.setup();
const descripcion = () => screen.getByPlaceholderText("Notas relevantes del lote…");
const guardar = (u) => u.click(screen.getByRole("button", { name: "Guardar cambios" }));
const elegir = async (u, actual, opcion) => {
  await u.click(screen.getByRole("button", { name: actual }));
  await u.click(screen.getByRole("option", { name: opcion }));
};
const payloadEnviado = async () => {
  await waitFor(() => expect(updateLote).toHaveBeenCalledTimes(1));
  return updateLote.mock.calls[0];
};

beforeEach(() => {
  vi.clearAllMocks();
  updateLote.mockImplementation(async (id, payload) => ({ data: { ...lote({ id }), ...payload } }));
});

describe("LoteEditarCard — datos frescos del mismo lote antes de editar", () => {
  it("No Disponible → Disponible por otro operador: editar solo la descripción no reenvía el estado", async () => {
    const u = usuario();
    const { actualizar } = montar(lote({ estado: "NO_DISPONIBLE" }));
    actualizar(lote({ estado: "DISPONIBLE" }));

    await u.type(descripcion(), "Con cerco");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "Con cerco" }]);
    expect(screen.getByRole("button", { name: "Disponible" })).toBeInTheDocument(); // el formulario muestra el dato fresco
  });

  it("precio cambiado por otra operación: editar solo la descripción no reenvía el precio", async () => {
    const u = usuario();
    const { actualizar } = montar(lote({ precio: 1000 }));
    actualizar(lote({ precio: 1200 }));

    await u.type(descripcion(), "Con cerco");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "Con cerco" }]);
    expect(screen.getByPlaceholderText("USD")).toHaveValue(1200);
  });

  it.each([
    ["se alquiló", lote(), alquilado(40, 8)],
    ["se finalizó el alquiler", alquilado(40, 8), lote()],
    ["cambió el inquilino", alquilado(40, 8), alquilado(41, 9)],
  ])("ocupación (%s): editar solo la descripción no toca el alquiler", async (_caso, viejo, fresco) => {
    const u = usuario();
    const { actualizar } = montar(viejo);
    actualizar(fresco);

    await u.type(descripcion(), "Con cerco");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "Con cerco" }]);
  });

  it("un cambio comercial intencional hecho después usa como esperado el dato fresco que vio", async () => {
    const u = usuario();
    const { actualizar } = montar(lote({ estado: "NO_DISPONIBLE" }));
    actualizar(lote({ estado: "DISPONIBLE" }));

    await elegir(u, "Disponible", "No Disponible");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { estado: "No Disponible", estadoEsperado: "Disponible" }]);
  });

  it("finalizar el alquiler después de recibir el dato fresco informa el alquiler fresco", async () => {
    const u = usuario();
    const { actualizar } = montar(alquilado(40, 8));
    actualizar(alquilado(41, 9));

    await elegir(u, "Alquilado", "No alquilado");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { ocupacion: "NO_ALQUILADO", alquilerActivoEsperadoId: 41 }]);
  });
});

describe("LoteEditarCard — datos frescos cuando el usuario ya modificó el formulario", () => {
  it("conserva lo que el usuario cargó y no convierte el dato fresco en un cambio", async () => {
    const u = usuario();
    const { actualizar } = montar(lote({ estado: "DISPONIBLE", precio: 1000 }));
    await u.type(descripcion(), "Con cerco");

    actualizar(lote({ estado: "NO_DISPONIBLE", precio: 1200 }));
    await guardar(u);

    expect(descripcion()).toHaveValue("Con cerco");
    expect(await payloadEnviado()).toEqual([1, { descripcion: "Con cerco" }]);
  });

  it("los valores esperados son los de la referencia que se editó: el backend puede rechazar el cambio viejo", async () => {
    const u = usuario();
    const { actualizar } = montar(lote({ precio: 1000 }));
    await u.type(descripcion(), "Con cerco");
    actualizar(lote({ precio: 1200 }));

    const precio = screen.getByPlaceholderText("USD");
    await u.clear(precio);
    await u.type(precio, "1500");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "Con cerco", precio: 1500, precioEsperado: 1000 }]);
  });

  it("la identidad del alquiler esperado es la del formulario editado, no la que llegó después", async () => {
    const u = usuario();
    const { actualizar } = montar(alquilado(40, 8));
    await u.type(descripcion(), "Con cerco");
    actualizar(alquilado(41, 9));

    await elegir(u, "Alquilado", "No alquilado");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "Con cerco", ocupacion: "NO_ALQUILADO", alquilerActivoEsperadoId: 40 }]);
  });

  it("Restablecer descarta lo cargado y toma el dato vigente como nueva referencia", async () => {
    const u = usuario();
    const { actualizar } = montar(lote({ estado: "DISPONIBLE" }));
    await u.type(descripcion(), "Con cerco");
    actualizar(lote({ estado: "NO_DISPONIBLE" }));

    await u.click(screen.getByRole("button", { name: "Restablecer" }));
    await u.type(descripcion(), "Arbolado");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "Arbolado" }]);
    expect(screen.getByRole("button", { name: "No Disponible" })).toBeInTheDocument();
  });
});

describe("LoteEditarCard — sesiones de edición", () => {
  it("otro lote reinicia el formulario y la referencia", async () => {
    const u = usuario();
    const { actualizar } = montar(lote({ id: 1, descripcion: "Uno", estado: "NO_DISPONIBLE" }));
    await u.type(descripcion(), " editado");

    actualizar(lote({ id: 2, descripcion: "Dos", estado: "DISPONIBLE" }));
    expect(descripcion()).toHaveValue("Dos");
    await u.type(descripcion(), " editado");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([2, { descripcion: "Dos editado" }]);
  });

  it("sin cambios no se llama al backend, tampoco después de recibir datos frescos", async () => {
    const u = usuario();
    const { actualizar, onSaved } = montar(lote({ estado: "NO_DISPONIBLE" }));
    actualizar(lote({ estado: "DISPONIBLE", precio: 1200 }));

    await guardar(u);

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(updateLote).not.toHaveBeenCalled();
  });

  it("deshacer un cambio no lo envía", async () => {
    const u = usuario();
    montar(lote({ precio: 1000 }));
    const precio = screen.getByPlaceholderText("USD");
    await u.clear(precio);
    await u.type(precio, "1500");
    await u.clear(precio);
    await u.type(precio, "1000");
    await u.type(descripcion(), "x");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "x" }]);
  });
});

describe("LoteEditarCard — reabrir después de guardar sin recargar", () => {
  /** Guarda una edición descriptiva y reabre el editor como lo hace el Dashboard (fila fusionada). */
  async function guardarYReabrir(u, abierto, respuesta) {
    updateLote.mockResolvedValueOnce({ data: respuesta });
    const { actualizar, onSaved, onCancel } = montar(abierto);
    await u.type(descripcion(), "Con cerco");
    await guardar(u);
    await waitFor(() => expect(onCancel).toHaveBeenCalled(), { timeout: 3000 }); // cierre tras la animación
    const fila = { ...abierto, ...onSaved.mock.calls[0][0] }; // mergeUpdatedLote del Dashboard
    actualizar(fila, false);
    actualizar(fila, true);
    updateLote.mockClear();
    return fila;
  }

  it("con el alquiler activo en la respuesta del PUT, finalizarlo informa ese alquiler (sin 409 falso)", async () => {
    const u = usuario();
    await guardarYReabrir(u, alquilado(40, 8), alquilado(40, 8, { descripcion: "Con cerco" }));

    await elegir(u, "Alquilado", "No alquilado");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { ocupacion: "NO_ALQUILADO", alquilerActivoEsperadoId: 40 }]);
  });

  it("si la respuesta no informa el alquiler activo, la ausencia no se toma como 'sin alquiler'", async () => {
    const u = usuario();
    const { alquilerActivo: _omitido, ...sinAlquiler } = alquilado(40, 8, { descripcion: "Con cerco" });
    await guardarYReabrir(u, alquilado(40, 8), sinAlquiler);

    await elegir(u, "Alquilado", "No alquilado");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { ocupacion: "NO_ALQUILADO", alquilerActivoEsperadoId: 40 }]);
  });

  it("la reapertura parte de lo guardado: una edición descriptiva no reenvía nada comercial", async () => {
    const u = usuario();
    await guardarYReabrir(u, lote({ estado: "NO_DISPONIBLE" }), lote({ estado: "NO_DISPONIBLE", descripcion: "Con cerco" }));

    expect(descripcion()).toHaveValue("Con cerco");
    await u.type(descripcion(), " y arbolado");
    await guardar(u);

    expect(await payloadEnviado()).toEqual([1, { descripcion: "Con cerco y arbolado" }]);
  });
});
