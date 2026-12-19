// Adapter de Usuarios contra el contrato real del backend (documentacionApi.yaml), con fetch simulado.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endSession, getSession, onSessionExpired, startSession } from "../auth/session";
import * as api from "./usuarios";

const TOKEN = "A".repeat(43);
const CUENTA = { id: 5, username: "Ana", email: "ana@correo.test", role: "TECNICO", estado: "PENDIENTE_ACTIVACION", createdAt: "2026-12-01T10:00:00Z", inmobiliaria: null };

const responder = (status, body, headers) => Response.json(body, { status, headers });
let expirada;
let desuscribir;

beforeEach(() => {
  startSession();
  expirada = vi.fn();
  desuscribir = onSessionExpired(expirada);
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  desuscribir();
  endSession();
  vi.unstubAllGlobals();
});

const llamada = (n = 0) => ({ url: fetch.mock.calls[n][0], ...fetch.mock.calls[n][1], body: JSON.parse(fetch.mock.calls[n][1].body ?? "null") });

describe("forma de las respuestas", () => {
  it("listado, alta (data.usuario), edición y estado (data.user) y revocación (data.revocados)", async () => {
    fetch
      .mockResolvedValueOnce(responder(200, { success: true, data: [CUENTA] }))
      .mockResolvedValueOnce(responder(201, { success: true, data: { usuario: CUENTA, message: "ok" } }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { user: { ...CUENTA, username: "Otra" }, message: "ok" } }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { user: { ...CUENTA, estado: "INACTIVO" } } }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { user: { ...CUENTA, estado: "PENDIENTE_ACTIVACION" } } }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { revocados: 0 } }));

    expect(await api.listarUsuarios()).toEqual([CUENTA]);
    expect(await api.crearUsuario({ username: "Ana", email: "ana@correo.test", rol: "TECNICO", inmobiliariaId: null })).toEqual(CUENTA);
    expect((await api.actualizarUsuario(5, { username: "Otra" })).username).toBe("Otra");
    expect((await api.desactivarUsuario(5)).estado).toBe("INACTIVO");
    expect((await api.reactivarUsuario(5)).estado).toBe("PENDIENTE_ACTIVACION"); // el backend decide, no se asume ACTIVO
    expect(await api.revocarEnlaces(5)).toBe(0);

    expect([0, 1, 2, 3, 4, 5].map((n) => `${llamada(n).method} ${llamada(n).url}`)).toEqual([
      "GET /api/usuarios", "POST /api/usuarios", "PUT /api/usuarios/5",
      "PATCH /api/usuarios/5/desactivar", "PATCH /api/usuarios/5/reactivar", "PATCH /api/usuarios/5/enlaces/revocar",
    ]);
    expect(llamada(1).headers["X-CSRF-Protection"]).toBe("1");
  });

  it("solo envía los campos del contrato: nunca password ni estado", async () => {
    fetch.mockResolvedValue(responder(201, { success: true, data: { usuario: CUENTA } }));
    await api.crearUsuario({ username: "Ana", email: "a@b.test", rol: "TECNICO", inmobiliariaId: null, password: "x", estado: "ACTIVO" });
    expect(llamada().body).toEqual({ username: "Ana", email: "a@b.test", rol: "TECNICO", inmobiliariaId: null });
    fetch.mockResolvedValue(responder(200, { success: true, data: { user: CUENTA } }));
    await api.actualizarUsuario(5, { username: "Ana" });
    expect(llamada(1).body).toEqual({ username: "Ana" });
  });

  it.each([["ACTIVACION", "activacion"], ["RECUPERACION", "recuperacion"]])("emite %s y devuelve solo token, tipo y vencimiento", async (tipo, ruta) => {
    fetch.mockResolvedValue(responder(201, { success: true, data: { token: TOKEN, tipo, expiresAt: "2026-12-20T10:00:00Z", extra: 1 } }));
    expect(await api.emitirEnlace(5, tipo)).toEqual({ token: TOKEN, tipo, expiresAt: "2026-12-20T10:00:00Z" });
    expect(llamada()).toMatchObject({ url: `/api/usuarios/5/enlaces/${ruta}`, method: "POST" });
  });

  it.each([
    ["token con otra forma", { token: "no-es-una-credencial", tipo: "ACTIVACION", expiresAt: "2026-12-20T10:00:00Z" }],
    ["otro tipo", { token: TOKEN, tipo: "RECUPERACION", expiresAt: "2026-12-20T10:00:00Z" }],
    ["sin vencimiento", { token: TOKEN, tipo: "ACTIVACION" }],
  ])("una emisión con %s no se usa para armar un enlace", async (_caso, data) => {
    fetch.mockResolvedValue(responder(201, { success: true, data }));
    await expect(api.emitirEnlace(5, "ACTIVACION")).rejects.toMatchObject({ message: expect.stringMatching(/servidor/) });
  });
});

describe("errores", () => {
  it("400 de validación: mensaje por campo y `campos` para el formulario", async () => {
    fetch.mockResolvedValue(responder(400, { code: "VALIDATION_ERROR", message: "Datos inválidos", errors: [{ field: "email", message: "El correo electrónico no es válido" }] }));
    await expect(api.crearUsuario({ email: "x" })).rejects.toMatchObject({ status: 400, campos: { email: "El correo electrónico no es válido" } });
  });

  it.each([
    [403, "Solo un ADMINISTRADOR puede asignar el rol GESTOR"],
    [404, "Usuario no encontrado"],
    [409, "Debe quedar al menos un ADMINISTRADOR activo en el sistema"],
    [409, "Email ya registrado"],
  ])("%i conserva el mensaje del backend y no cierra la sesión", async (status, message) => {
    const sesion = getSession();
    fetch.mockResolvedValue(responder(status, { success: false, message }));
    await expect(api.desactivarUsuario(1)).rejects.toMatchObject({ status, message });
    expect(getSession()).toBe(sesion);
    expect(expirada).not.toHaveBeenCalled();
  });

  it("500 no muestra detalles internos", async () => {
    fetch.mockResolvedValue(responder(500, { message: "PrismaClientKnownRequestError at ..." }));
    await expect(api.listarUsuarios()).rejects.toMatchObject({ status: 500, message: expect.not.stringMatching(/Prisma/) });
  });

  it("sin respuesta: `sinRespuesta`, para no repetir un alta que pudo haberse hecho", async () => {
    fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    await expect(api.crearUsuario({ username: "Ana" })).rejects.toMatchObject({ status: 0, sinRespuesta: true, message: expect.stringMatching(/conectar/) });
  });

  it.each([
    ["HTML", () => new Response("<html>spa</html>", { status: 201, headers: { "Content-Type": "text/html" } })],
    ["sin usuario", () => responder(201, { success: true, data: {} })],
    ["JSON inválido", () => new Response("{", { status: 201, headers: { "Content-Type": "application/json" } })],
  ])("un 2xx de alta %s es resultado incierto, no un alta confirmada ni un rechazo", async (_caso, respuesta) => {
    fetch.mockResolvedValue(respuesta());
    await expect(api.crearUsuario({ username: "Ana", email: "ana@correo.test", rol: "TECNICO", inmobiliariaId: null }))
      .rejects.toMatchObject({ resultadoIncierto: true, message: expect.stringMatching(/Revisá el listado/) });
  });

  it("401: el mecanismo de D4.2 cierra la sesión una sola vez", async () => {
    fetch.mockResolvedValue(responder(401, { code: "SESION_INVALIDA" }));
    await expect(api.listarUsuarios()).rejects.toBeTruthy();
    expect(expirada).toHaveBeenCalledTimes(1);
  });
});

describe("respuestas de otra sesión", () => {
  it("una emisión que termina de llegar después de cambiar la sesión no entrega la credencial", async () => {
    let entregarCuerpo;
    const cuerpo = new Promise((r) => { entregarCuerpo = r; });
    // Los headers llegan con la sesión original; el cuerpo, después del cambio.
    fetch.mockResolvedValue({ ok: true, status: 201, json: () => cuerpo, headers: new Headers() });
    const emision = api.emitirEnlace(5, "ACTIVACION");
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    startSession(); // otra identidad (login, logout o vencimiento)
    entregarCuerpo({ success: true, data: { token: TOKEN, tipo: "ACTIVACION", expiresAt: "2026-12-20T10:00:00Z" } });
    await expect(emision).rejects.toMatchObject({ name: "AbortError" });
  });
});
