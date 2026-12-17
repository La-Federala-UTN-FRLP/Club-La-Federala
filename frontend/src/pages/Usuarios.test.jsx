// Página Usuarios con el adapter simulado: carga, filtros, alcance del gestor, inmobiliarias de baja y el
// resultado de cada operación según lo que responde el backend.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ToastProvider from "../app/providers/ToastProvider";
import * as api from "../lib/api/usuarios";
import Usuarios from "./Usuarios";

const auth = vi.hoisted(() => ({ user: null, refresh: null }));
vi.mock("../app/providers/AuthProvider", () => ({ useAuth: () => auth }));
vi.mock("../lib/api/usuarios");
vi.mock("../lib/api/inmobiliarias", () => ({
  getAllInmobiliarias: vi.fn(async () => ({ data: [{ id: 3, nombre: "Norte", estado: "OPERATIVO" }] })),
}));

const ADMIN = { id: 1, username: "Admin", email: "admin@x.test", role: "ADMINISTRADOR", estado: "ACTIVO", createdAt: "2026-01-01", inmobiliaria: null };
const GESTORA = { id: 2, username: "Gestora", email: "gestora@x.test", role: "GESTOR", estado: "ACTIVO", createdAt: "2026-01-01", inmobiliaria: null };
const TECNICO = { id: 3, username: "Técnico Uno", email: "tecnico@x.test", role: "TECNICO", estado: "INACTIVO", createdAt: "2026-01-01", inmobiliaria: null };
const NORTE = { id: 4, username: "Quique", email: "quique@x.test", role: "INMOBILIARIA", estado: "ACTIVO", createdAt: "2026-01-01", inmobiliaria: { id: 3, nombre: "Norte", estadoOperativo: "OPERATIVO" } };
const AROMOS = { id: 5, username: "María", email: "maria@x.test", role: "INMOBILIARIA", estado: "ACTIVO", createdAt: "2026-01-01", inmobiliaria: { id: 9, nombre: "Aromos", estadoOperativo: "ELIMINADO" } };
const TODOS = [ADMIN, GESTORA, TECNICO, NORTE, AROMOS];

const fila = (nombre) => screen.getByText(nombre).closest(".tl-tr");
const enDialogo = () => within(screen.getByRole("dialog"));
const conflicto = (message) => Object.assign(new Error(message), { status: 409 });

function montar(ruta = "/usuarios") {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <ToastProvider><Usuarios /></ToastProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  auth.user = { ...ADMIN, inmobiliariaId: null };
  auth.refresh = vi.fn(async () => {});
  api.listarUsuarios.mockResolvedValue(TODOS);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("carga", () => {
  it("muestra el listado real, una sola consulta, sin pedidos por fila", async () => {
    montar();
    expect(await screen.findByText("Quique")).toBeVisible();
    expect(api.listarUsuarios).toHaveBeenCalledTimes(1);
  });

  it("un error de carga se informa con reintento, sin mostrarse como listado vacío", async () => {
    api.listarUsuarios.mockRejectedValueOnce(Object.assign(new Error("No se pudo conectar con el servidor."), { status: 0 }));
    montar();
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar los usuarios. No se pudo conectar con el servidor.");
    expect(screen.queryByText("Todavía no hay usuarios cargados.")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Quique")).toBeVisible();
  });

  it("distingue un listado vacío de un filtro sin coincidencias", async () => {
    api.listarUsuarios.mockResolvedValueOnce([]);
    const { unmount } = montar();
    expect(await screen.findByText("Todavía no hay usuarios cargados.")).toBeVisible();
    unmount();
    montar("/usuarios?inmobiliariaId=77");
    expect(await screen.findByText("Ningún usuario coincide con los filtros.")).toBeVisible();
  });
});

describe("filtro desde la ficha de inmobiliaria", () => {
  it("?inmobiliariaId= filtra y el alta propone esa inmobiliaria si está operativa", async () => {
    montar("/usuarios?inmobiliariaId=3");
    expect(await screen.findByText("Quique")).toBeVisible();
    expect(screen.queryByText("María")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "+ Nuevo usuario" }));
    expect(document.querySelector("#usr-nuevo-rol")).toHaveTextContent("Inmobiliaria");
    expect(document.querySelector("#usr-nuevo-inmobiliariaId")).toHaveTextContent("Norte");
  });

  it.each(["abc", "-1", "0", "1e3"])("ignora un id inválido (%s)", async (id) => {
    montar(`/usuarios?inmobiliariaId=${id}`);
    expect(await screen.findByText("Quique")).toBeVisible();
    expect(screen.getByText("María")).toBeVisible();
  });
});

describe("qué se ofrece", () => {
  it("el gestor solo administra cuentas TECNICO e INMOBILIARIA", async () => {
    auth.user = { ...GESTORA, inmobiliariaId: null };
    montar();
    await screen.findByText("Quique");
    expect(within(fila("Admin")).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Ver usuario"]);
    expect(within(fila("Gestora")).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Ver usuario"]);
    expect(within(fila("Quique")).getByRole("button", { name: "Editar usuario" })).toBeVisible();
  });

  it("una inmobiliaria de baja se marca y no ofrece enlaces (la cuenta no puede usarlos)", async () => {
    montar();
    await screen.findByText("María");
    expect(within(fila("María")).getByText("De baja · sin acceso")).toBeVisible();
    await userEvent.click(within(fila("María")).getByRole("button", { name: /Gestionar acceso/ }));
    expect(screen.queryByRole("button", { name: "Recuperar acceso" })).toBeNull();
    expect(screen.getByRole("button", { name: "Invalidar enlaces de acceso" })).toBeVisible();
  });
});

describe("operaciones", () => {
  it("reactivar muestra el estado que devuelve el backend (pendiente si nunca se activó)", async () => {
    api.reactivarUsuario.mockResolvedValue({ ...TECNICO, estado: "PENDIENTE_ACTIVACION" });
    montar();
    await screen.findByText("Técnico Uno");
    await userEvent.click(within(fila("Técnico Uno")).getByRole("button", { name: "Reactivar usuario" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Reactivar usuario" }));
    expect(await screen.findByText("Técnico Uno quedó pendiente de activación")).toBeVisible();
    expect(within(fila("Técnico Uno")).getByText("Pendiente de activación")).toBeVisible();
  });

  it("el último administrador: el 409 queda en el diálogo y el listado se vuelve a leer", async () => {
    api.desactivarUsuario.mockRejectedValue(conflicto("Debe quedar al menos un ADMINISTRADOR activo en el sistema"));
    montar();
    await screen.findByText("Admin");
    await userEvent.click(within(fila("Admin")).getByRole("button", { name: "Desactivar usuario" }));
    const dialogo = screen.getByRole("dialog");
    expect(dialogo).toHaveTextContent("¿Desactivar tu propia cuenta");
    await userEvent.click(within(dialogo).getByRole("button", { name: "Desactivar usuario" }));
    expect(await within(dialogo).findByText(/Debe quedar al menos un ADMINISTRADOR activo/)).toBeVisible();
    expect(screen.getByRole("dialog")).toBe(dialogo);
    await waitFor(() => expect(api.listarUsuarios).toHaveBeenCalledTimes(2));
    expect(auth.refresh).not.toHaveBeenCalled();
  });

  it("invalidar sin enlaces vigentes es un resultado, no un error", async () => {
    api.revocarEnlaces.mockResolvedValue(0);
    montar();
    await screen.findByText("Quique");
    await userEvent.click(within(fila("Quique")).getByRole("button", { name: /Gestionar acceso/ }));
    await userEvent.click(screen.getByRole("button", { name: "Invalidar enlaces de acceso" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Invalidar enlaces" }));
    expect(await screen.findByText("Quique no tenía enlaces vigentes")).toBeVisible();
  });

  it("editar la propia cuenta avisa que cierra la sesión y después vuelve a leer la identidad", async () => {
    api.actualizarUsuario.mockResolvedValue({ ...ADMIN, email: "nuevo@x.test" });
    montar();
    await screen.findByText("Admin");
    await userEvent.click(within(fila("Admin")).getByRole("button", { name: "Editar usuario" }));
    const email = enDialogo().getByLabelText("Email");
    await userEvent.clear(email);
    await userEvent.type(email, "nuevo@x.test");
    expect(screen.getByText(/Es tu cuenta: al guardar se cierran todas tus sesiones/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(auth.refresh).toHaveBeenCalledTimes(1));
    expect(api.actualizarUsuario).toHaveBeenCalledWith(1, { email: "nuevo@x.test" });
  });

  it("un 409 al editar deja el formulario abierto con lo escrito y sin informar éxito", async () => {
    api.actualizarUsuario.mockRejectedValue(conflicto("Email ya registrado"));
    montar();
    await screen.findByText("Quique");
    await userEvent.click(within(fila("Quique")).getByRole("button", { name: "Editar usuario" }));
    const email = enDialogo().getByLabelText("Email");
    await userEvent.clear(email);
    await userEvent.type(email, "gestora@x.test");
    await userEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    expect(await screen.findByText("Email ya registrado")).toBeVisible();
    expect(enDialogo().getByLabelText("Email")).toHaveValue("gestora@x.test");
    expect(screen.queryByText("Usuario actualizado")).toBeNull();
  });

  it("guardar sin cambios no llama al backend", async () => {
    montar();
    await screen.findByText("Quique");
    await userEvent.click(within(fila("Quique")).getByRole("button", { name: "Editar usuario" }));
    await userEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.actualizarUsuario).not.toHaveBeenCalled();
  });

  it("el alta agrega la cuenta devuelta por el backend al listado", async () => {
    api.crearUsuario.mockResolvedValue({ id: 10, username: "Nueva", email: "nueva@x.test", role: "TECNICO", estado: "PENDIENTE_ACTIVACION", createdAt: "2026-12-17", inmobiliaria: null });
    montar();
    await screen.findByText("Quique");
    await userEvent.click(screen.getByRole("button", { name: "+ Nuevo usuario" }));
    await userEvent.type(enDialogo().getByLabelText("Nombre"), "Nueva");
    await userEvent.type(enDialogo().getByLabelText("Email"), "nueva@x.test");
    await userEvent.click(document.querySelector("#usr-nuevo-rol"));
    await userEvent.click(screen.getByRole("option", { name: "Técnico" }));
    await userEvent.click(screen.getByRole("button", { name: "Crear usuario" }));
    expect(await screen.findByText("La cuenta se creó correctamente.")).toBeVisible();
    // "Cerrar" del footer (el del encabezado es la ×, con el mismo nombre accesible).
    await userEvent.click(within(document.querySelector(".cclf-footer")).getByRole("button", { name: "Cerrar" }));
    expect(fila("Nueva")).toBeTruthy();
    expect(api.listarUsuarios).toHaveBeenCalledTimes(1);
  });
});
