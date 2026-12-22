// Mi perfil: solo el nombre se edita; el resto se muestra como datos.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fmtFecha } from "../../utils/usuarios";
import CuentaPerfil from "./CuentaPerfil";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("../../app/providers/ToastProvider", () => ({ useToast: () => toast }));

const GESTOR = { id: 2, username: "Mariana Quiroga", email: "mquiroga@lafederala.test", role: "GESTOR", createdAt: "2026-03-02T12:00:00.000Z", inmobiliariaId: null, inmobiliariaNombre: null };
const INMO = { ...GESTOR, id: 3, role: "INMOBILIARIA", inmobiliariaId: 7, inmobiliariaNombre: "Inmobiliaria del Oeste Bonaerense S.R.L." };

function montar(usuario = GESTOR, actualizarPerfil = vi.fn(async ({ username }) => ({ ...usuario, username }))) {
  const onActualizado = vi.fn(async () => {});
  const vista = render(<CuentaPerfil usuario={usuario} actualizarPerfil={actualizarPerfil} onActualizado={onActualizado} />);
  // Lo que hace AuthProvider cuando cambia la identidad: la misma pantalla recibe otro usuario.
  const nuevaIdentidad = (otro) => vista.rerender(<CuentaPerfil usuario={otro} actualizarPerfil={actualizarPerfil} onActualizado={onActualizado} />);
  return {
    actualizarPerfil, onActualizado, nuevaIdentidad,
    nombre: screen.getByLabelText("Nombre"),
    guardar: screen.getByRole("button", { name: "Guardar cambios" }),
    cancelar: screen.getByRole("button", { name: "Cancelar" }),
  };
}

describe("Mi perfil", () => {
  beforeEach(() => vi.clearAllMocks());

  it("el nombre es el único campo; email, rol y fecha son datos, y la inmobiliaria solo para INMOBILIARIA", () => {
    montar();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByText(GESTOR.email)).toBeVisible();
    expect(screen.getByText("Gestor")).toBeVisible();
    expect(screen.getByText(fmtFecha(GESTOR.createdAt))).toBeVisible();
    expect(screen.queryByText("Inmobiliaria")).toBeNull();
  });

  it("muestra la inmobiliaria de una cuenta INMOBILIARIA", () => {
    montar(INMO);
    expect(screen.getByText(INMO.inmobiliariaNombre)).toBeVisible();
  });

  it("Guardar solo se habilita con un cambio válido; espacios alrededor no cuentan como cambio", async () => {
    const { nombre, guardar, cancelar } = montar();
    expect(guardar).toBeDisabled();
    expect(cancelar).toBeDisabled();
    await userEvent.type(nombre, "  ");
    expect(guardar).toBeDisabled();
    expect(cancelar).toBeEnabled();
    await userEvent.clear(nombre);
    expect(screen.getByText("El nombre es obligatorio")).toBeVisible();
    expect(nombre).toHaveAttribute("aria-invalid", "true");
    expect(guardar).toBeDisabled();
    await userEvent.type(nombre, "x".repeat(31));
    expect(screen.getByText("El nombre no puede exceder los 30 caracteres")).toBeVisible();
    expect(guardar).toBeDisabled();
  });

  it("Cancelar vuelve al nombre guardado", async () => {
    const { nombre, cancelar } = montar();
    await userEvent.clear(nombre);
    await userEvent.type(nombre, "Otro");
    await userEvent.click(cancelar);
    expect(nombre).toHaveValue(GESTOR.username);
  });

  it("guarda el nombre recortado, con caracteres Unicode, avisa y relee la identidad", async () => {
    const { nombre, guardar, actualizarPerfil, onActualizado } = montar();
    await userEvent.clear(nombre);
    await userEvent.type(nombre, "  Mariana Ñandú 🌿 ");
    await userEvent.click(guardar);
    expect(actualizarPerfil).toHaveBeenCalledWith({ username: "Mariana Ñandú 🌿" });
    await waitFor(() => expect(onActualizado).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("Guardamos tu nombre.");
    expect(nombre).toHaveValue("Mariana Ñandú 🌿");
    // Lo guardado es la nueva base: no queda nada para guardar ni cancelar.
    expect(guardar).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
  });

  it("si releer la identidad falla, el nombre igual queda guardado", async () => {
    const { nombre, guardar, onActualizado } = montar();
    onActualizado.mockRejectedValueOnce(new Error("Sin conexión"));
    await userEvent.clear(nombre);
    await userEvent.type(nombre, "Otro nombre");
    await userEvent.click(guardar);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Guardamos tu nombre."));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(guardar).toBeDisabled();
  });

  it("un segundo envío inmediato no duplica la escritura", async () => {
    let terminar;
    const actualizar = vi.fn(() => new Promise((r) => { terminar = r; }));
    const { nombre, guardar } = montar(GESTOR, actualizar);
    await userEvent.clear(nombre);
    await userEvent.type(nombre, "Otro nombre");
    fireEvent.click(guardar);
    fireEvent.click(guardar);
    expect(actualizar).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Guardando…" })).toBeDisabled();
    await act(async () => terminar({ ...GESTOR, username: "Otro nombre" }));
  });

  it("muestra el error del servidor junto al campo, o el general si no es de un campo, y conserva lo escrito", async () => {
    const actualizar = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("Revisá los datos ingresados."), { status: 400, campos: { username: "Nombre no permitido" } }))
      .mockRejectedValueOnce(Object.assign(new Error("Sin conexión"), { status: 0, sinRespuesta: true }));
    const { nombre, guardar } = montar(GESTOR, actualizar);
    await userEvent.clear(nombre);
    await userEvent.type(nombre, "Otro nombre");
    await userEvent.click(guardar);
    expect(await screen.findByText("Nombre no permitido")).toBeVisible();
    await userEvent.type(nombre, "!");
    await userEvent.click(guardar);
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo confirmar el cambio");
    expect(nombre).toHaveValue("Otro nombre!");
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("con la sesión cerrada (401) no muestra un error propio: AuthProvider lleva al login", async () => {
    const { nombre, guardar } = montar(GESTOR, vi.fn().mockRejectedValue(Object.assign(new Error("Sesión expirada"), { status: 401 })));
    await userEvent.clear(nombre);
    await userEvent.type(nombre, "Otro nombre");
    await userEvent.click(guardar);
    await waitFor(() => expect(guardar).toBeEnabled());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("si otra pestaña cambia el nombre: un campo sin editar lo muestra, uno que se está editando se conserva", async () => {
    const primero = montar();
    primero.nuevaIdentidad({ ...GESTOR, username: "Mariana Q." });
    expect(primero.nombre).toHaveValue("Mariana Q.");
    expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeDisabled();

    await userEvent.clear(primero.nombre);
    await userEvent.type(primero.nombre, "Lo que estoy escribiendo");
    primero.nuevaIdentidad({ ...GESTOR, username: "Mariana Quiroga Paz" });
    expect(primero.nombre).toHaveValue("Lo que estoy escribiendo");
    // Cancelar vuelve al nombre vigente, no al de cuando se abrió la pantalla.
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(primero.nombre).toHaveValue("Mariana Quiroga Paz");
  });
});
