// Sesiones abiertas: la actual primero y sin botón; las demás se cierran con confirmación.
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CuentaSesiones from "./CuentaSesiones";

const { toast } = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("../../app/providers/ToastProvider", () => ({ useToast: () => toast }));

const ahora = Date.now();
const sesion = (id, dispositivo, actual = false) => ({
  id, dispositivo, actual,
  createdAt: new Date(ahora - 3_600_000).toISOString(),
  lastActivityAt: new Date(ahora - 60_000).toISOString(),
  expiresAt: new Date(ahora + 8 * 3_600_000).toISOString(),
  venceAt: new Date(ahora + 29 * 60_000).toISOString(),
});
// En el orden del backend: la actual no es la primera.
const SESIONES = [sesion(38, "Safari · iOS"), sesion(41, "Chrome · Windows", true), sesion(29, null)];
const error = (status, message) => Object.assign(new Error(message), { status });

/** Backend en memoria: cerrar una sesión la saca de las vigentes, como el real. */
function montar(servicio = {}) {
  let vigentes = [...SESIONES];
  const s = {
    listarSesiones: vi.fn(async () => vigentes),
    revocarSesion: vi.fn(async (id) => {
      const estaba = vigentes.some((v) => v.id === id);
      vigentes = vigentes.filter((v) => v.id !== id);
      return { revocada: estaba };
    }),
    revocarOtrasSesiones: vi.fn(async () => {
      const revocadas = vigentes.filter((v) => !v.actual).length;
      vigentes = vigentes.filter((v) => v.actual);
      return { revocadas };
    }),
    ...servicio,
  };
  const vista = render(<CuentaSesiones {...s} />);
  return { ...s, vista, vencer: (id) => { vigentes = vigentes.filter((v) => v.id !== id); } };
}
const items = () => within(screen.getByRole("list", { name: "Sesiones abiertas" })).getAllByRole("listitem");
const confirmarEnDialogo = (nombre) => userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: nombre }));

describe("Sesiones", () => {
  beforeEach(() => vi.clearAllMocks());

  it("carga y muestra la actual primero, marcada y sin botón propio; un dispositivo sin etiqueta es desconocido", async () => {
    montar();
    expect(screen.getByRole("status")).toHaveTextContent("Cargando sesiones…");
    await screen.findByRole("list", { name: "Sesiones abiertas" });
    const [primera, segunda, tercera] = items();
    expect(primera).toHaveTextContent("Chrome · Windows");
    expect(primera).toHaveTextContent("Esta sesión");
    expect(primera).toHaveTextContent("En uso ahora");
    expect(within(primera).queryByRole("button")).toBeNull();
    expect(segunda).toHaveTextContent("Safari · iOS");
    expect(within(segunda).getByRole("button", { name: "Cerrar la sesión de Safari · iOS" })).toBeVisible();
    expect(tercera).toHaveTextContent("Dispositivo desconocido");
    expect(screen.getByText(/usá/)).toHaveTextContent("Para cerrar esta sesión, usá Cerrar sesión en el menú de tu perfil.");
  });

  it("cierra una sesión después de confirmarlo y vuelve a pedir la lista", async () => {
    const { revocarSesion, listarSesiones } = montar();
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar la sesión de Safari · iOS" }));
    const dialogo = screen.getByRole("dialog");
    expect(dialogo).toHaveTextContent("¿Cerrar la sesión de Safari · iOS?");
    expect(dialogo).toHaveTextContent("Quien la esté usando va a tener que volver a iniciar sesión.");
    await confirmarEnDialogo("Cerrar sesión");
    expect(revocarSesion).toHaveBeenCalledWith(38);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast.success).toHaveBeenCalledWith("Cerramos la sesión de Safari · iOS.");
    await waitFor(() => expect(listarSesiones).toHaveBeenCalledTimes(2));
    expect(items()).toHaveLength(2);
    expect(items().some((i) => i.textContent.includes("Safari"))).toBe(false);
    // La recarga no vuelve a mostrar "Cargando…".
    expect(screen.queryByText("Cargando sesiones…")).toBeNull();
  });

  it("una sesión que venció o se cerró mientras tanto: lo avisa sin tratarlo como error (idempotente)", async () => {
    const { vencer } = montar();
    await screen.findByRole("list", { name: "Sesiones abiertas" });
    vencer(38);
    await userEvent.click(screen.getByRole("button", { name: "Cerrar la sesión de Safari · iOS" }));
    await confirmarEnDialogo("Cerrar sesión");
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("La sesión de Safari · iOS ya estaba cerrada o venció."));
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(items()).toHaveLength(2));
  });

  it("una sesión que ya no existe (404): la quita y lo avisa", async () => {
    montar({ revocarSesion: vi.fn().mockRejectedValue(error(404, "La sesión no existe.")) });
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar la sesión de Dispositivo desconocido" }));
    await confirmarEnDialogo("Cerrar sesión");
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("La sesión de Dispositivo desconocido ya no existe."));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("un error deja el diálogo abierto con el mensaje y la sesión en la lista", async () => {
    montar({ revocarSesion: vi.fn().mockRejectedValue(error(500, "El servidor no pudo completar la operación.")) });
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar la sesión de Safari · iOS" }));
    await confirmarEnDialogo("Cerrar sesión");
    expect(await within(screen.getByRole("dialog")).findByText("El servidor no pudo completar la operación.")).toBeVisible();
    expect(items()).toHaveLength(3);
  });

  it("una segunda confirmación inmediata no duplica el cierre", async () => {
    let terminar;
    const revocar = vi.fn(() => new Promise((r) => { terminar = r; }));
    montar({ revocarSesion: revocar });
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar la sesión de Safari · iOS" }));
    const boton = within(screen.getByRole("dialog")).getByRole("button", { name: "Cerrar sesión" });
    fireEvent.click(boton);
    fireEvent.click(boton);
    expect(revocar).toHaveBeenCalledTimes(1);
    await act(async () => terminar({ revocada: true }));
  });

  it("con la sesión cerrada (401) no muestra un error propio: AuthProvider lleva al login", async () => {
    montar({ revocarSesion: vi.fn().mockRejectedValue(error(401, "Sesión expirada")) });
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar la sesión de Safari · iOS" }));
    await confirmarEnDialogo("Cerrar sesión");
    await waitFor(() => expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Cerrar sesión" })).toBeEnabled());
    expect(within(screen.getByRole("dialog")).queryByText("Sesión expirada")).toBeNull();
  });

  it("cierra todas las demás, informa cuántas cerró el backend y conserva la actual", async () => {
    const { revocarOtrasSesiones } = montar();
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar las demás sesiones" }));
    const dialogo = screen.getByRole("dialog");
    expect(dialogo).toHaveTextContent("Se van a cerrar 2 sesiones en otros dispositivos o navegadores.");
    expect(dialogo).toHaveTextContent("Esta sesión sigue abierta.");
    await confirmarEnDialogo("Cerrar las demás");
    expect(revocarOtrasSesiones).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(items()[0]).toHaveTextContent("Esta sesión");
    expect(toast.success).toHaveBeenCalledWith("Cerramos 2 sesiones. Esta sigue abierta.");
    expect(screen.queryByRole("button", { name: "Cerrar las demás sesiones" })).toBeNull();
    expect(screen.getByText("No hay otras sesiones abiertas con tu cuenta.")).toBeVisible();
  });

  it("cerrar las demás cuando ya habían vencido: el backend no cierra ninguna y lo dice", async () => {
    montar({ revocarOtrasSesiones: vi.fn(async () => ({ revocadas: 0 })) });
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar las demás sesiones" }));
    await confirmarEnDialogo("Cerrar las demás");
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith(expect.stringContaining("No había otras sesiones abiertas")));
  });

  it("sin otras sesiones no ofrece cerrarlas", async () => {
    montar({ listarSesiones: vi.fn(async () => [SESIONES[1]]) });
    await screen.findByRole("list", { name: "Sesiones abiertas" });
    expect(screen.queryByRole("button", { name: "Cerrar las demás sesiones" })).toBeNull();
    expect(screen.getByText("No hay otras sesiones abiertas con tu cuenta.")).toBeVisible();
  });

  it("si la carga falla, muestra el error y permite reintentar", async () => {
    const listar = vi.fn().mockRejectedValueOnce(error(500, "El servidor no pudo completar la operación.")).mockResolvedValueOnce([SESIONES[1]]);
    montar({ listarSesiones: listar });
    expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar las sesiones.");
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    await screen.findByRole("list", { name: "Sesiones abiertas" });
    expect(items()).toHaveLength(1);
    expect(listar).toHaveBeenCalledTimes(2);
  });

  it("si falla la recarga posterior a un cierre, queda la lista ya actualizada", async () => {
    const listar = vi.fn().mockResolvedValueOnce(SESIONES).mockRejectedValueOnce(error(0, "Sin conexión"));
    montar({ listarSesiones: listar });
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar la sesión de Safari · iOS" }));
    await confirmarEnDialogo("Cerrar sesión");
    await waitFor(() => expect(listar).toHaveBeenCalledTimes(2));
    expect(items()).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("al salir de la pantalla cancela la consulta: una respuesta tardía no modifica nada", async () => {
    let responder;
    let senal;
    const { vista } = montar({ listarSesiones: vi.fn(({ signal }) => { senal = signal; return new Promise((r) => { responder = r; }); }) });
    expect(senal.aborted).toBe(false);
    vista.unmount();
    expect(senal.aborted).toBe(true);
    await act(async () => responder(SESIONES));
  });
});
