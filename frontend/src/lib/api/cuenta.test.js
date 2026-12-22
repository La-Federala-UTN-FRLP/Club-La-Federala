// Adapter de Mi cuenta contra el contrato real del backend (documentacionApi.yaml), con fetch simulado.
// Contraseñas ficticias.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endSession, getSession, onSessionExpired, startSession } from "../auth/session";
import * as api from "./cuenta";

const USER = { id: 7, username: "Ana María", email: "ana@correo.test", role: "TECNICO", inmobiliariaId: null, createdAt: "2026-12-01T10:00:00Z" };
const SESION = {
  id: 41, createdAt: "2026-12-21T10:00:00.000Z", lastActivityAt: "2026-12-21T11:00:00.000Z",
  expiresAt: "2026-12-21T22:00:00.000Z", venceAt: "2026-12-21T11:30:00.000Z", dispositivo: "Chrome · Windows", actual: true,
};
const OTRA = { ...SESION, id: 38, dispositivo: null, actual: false };
const PASSWORDS = { passwordActual: "clave actual de prueba", passwordNueva: "una frase nueva de prueba" };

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
const falla = (promesa) => promesa.then(() => { throw new Error("se esperaba un error"); }, (e) => e);

describe("rutas, métodos y cuerpos", () => {
  it("usa el transporte común: mismas rutas del contrato, CSRF en las escrituras y solo los campos del contrato", async () => {
    fetch
      .mockResolvedValueOnce(responder(200, { success: true, data: { user: USER } }))
      .mockResolvedValueOnce(responder(200, { success: true, message: "Contraseña actualizada." }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { sesiones: [OTRA, SESION] } }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { revocada: true } }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { revocadas: 1 } }));

    expect(await api.actualizarPerfil({ username: "Ana María" })).toEqual(USER);
    await api.cambiarPassword(PASSWORDS);
    expect(await api.listarSesiones()).toEqual([OTRA, SESION]);
    expect(await api.revocarSesion(38)).toEqual({ revocada: true });
    expect(await api.revocarOtrasSesiones()).toEqual({ revocadas: 1 });

    expect([0, 1, 2, 3, 4].map((n) => `${llamada(n).method} ${llamada(n).url}`)).toEqual([
      "PATCH /api/cuenta/perfil", "POST /api/cuenta/password", "GET /api/cuenta/sesiones",
      "PATCH /api/cuenta/sesiones/38/revocar", "PATCH /api/cuenta/sesiones/revocar-otras",
    ]);
    expect(llamada(0).body).toEqual({ username: "Ana María" });
    // La confirmación de la contraseña nueva no viaja: la controla el formulario.
    expect(llamada(1).body).toEqual(PASSWORDS);
    for (const n of [0, 1, 3, 4]) expect(llamada(n).headers["X-CSRF-Protection"]).toBe("1");
    expect(llamada(2).headers["X-CSRF-Protection"]).toBeUndefined();
    expect(llamada(0).credentials).toBe("same-origin");
  });

  it("la lista conserva solo los campos del contrato", async () => {
    fetch.mockResolvedValueOnce(responder(200, { success: true, data: { sesiones: [{ ...SESION, tokenHash: "x", ip: "1.2.3.4" }] } }));
    expect(await api.listarSesiones()).toEqual([SESION]);
  });

  it("un id de sesión inválido no sale del navegador", async () => {
    await expect(api.revocarSesion("38/../otra")).rejects.toThrow("Id de sesión inválido");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("respuestas que no cumplen el contrato", () => {
  it("un perfil sin la cuenta no confirma el cambio", async () => {
    fetch.mockResolvedValueOnce(responder(200, { success: true, data: {} }));
    const e = await falla(api.actualizarPerfil({ username: "Otra" }));
    expect(e.resultadoIncierto).toBe(true);
    expect(e.message).toMatch(/No se pudo confirmar si se guardó tu nombre/);
  });

  it("una lista sin sesión actual, con dos actuales o con datos inválidos es un error del servicio", async () => {
    for (const sesiones of [[OTRA], [SESION, { ...SESION, id: 2 }], [{ ...SESION, venceAt: "mañana" }], "nada"]) {
      fetch.mockResolvedValueOnce(responder(200, { success: true, data: { sesiones } }));
      expect((await falla(api.listarSesiones())).status).toBe(200);
    }
  });

  it("revocar sin el booleano y revocar-otras sin un entero no se interpretan", async () => {
    fetch
      .mockResolvedValueOnce(responder(200, { success: true, data: { revocada: "si" } }))
      .mockResolvedValueOnce(responder(200, { success: true, data: { revocadas: -1 } }));
    expect((await falla(api.revocarSesion(38))).message).toMatch(/servidor no pudo/);
    expect((await falla(api.revocarOtrasSesiones())).message).toMatch(/servidor no pudo/);
  });
});

describe("cambio de contraseña: cada respuesta del backend", () => {
  it("contraseña actual incorrecta: 400 con su código; no cierra la sesión", async () => {
    fetch.mockResolvedValueOnce(responder(400, { success: false, code: "PASSWORD_ACTUAL_INCORRECTA", message: "La contraseña actual no es correcta." }));
    const e = await falla(api.cambiarPassword(PASSWORDS));
    expect(e).toMatchObject({ status: 400, code: "PASSWORD_ACTUAL_INCORRECTA", message: "La contraseña actual no es correcta." });
    expect(e.resultadoIncierto).toBeUndefined();
    expect(expirada).not.toHaveBeenCalled();
  });

  it("nueva inválida o débil: el error queda en su campo", async () => {
    fetch.mockResolvedValueOnce(responder(400, {
      success: false, code: "VALIDATION_ERROR", message: "Datos inválidos",
      errors: [{ field: "passwordNueva", message: "Esa contraseña es demasiado común" }],
    }));
    const e = await falla(api.cambiarPassword(PASSWORDS));
    expect(e.campos).toEqual({ passwordNueva: "Esa contraseña es demasiado común" });
    expect(e.code).toBe("VALIDATION_ERROR");
  });

  it("conflicto: 409 con el mensaje del backend", async () => {
    fetch.mockResolvedValueOnce(responder(409, { success: false, code: "CONFLICT", message: "La contraseña de la cuenta cambió mientras se procesaba el pedido." }));
    expect(await falla(api.cambiarPassword(PASSWORDS))).toMatchObject({ status: 409, code: "CONFLICT" });
  });

  it("límite de intentos: 429 con Retry-After en segundos", async () => {
    fetch
      .mockResolvedValueOnce(responder(429, { success: false, code: "TOO_MANY_REQUESTS", message: "Demasiados intentos." }, { "Retry-After": "120" }))
      .mockResolvedValueOnce(responder(429, { success: false, code: "TOO_MANY_REQUESTS" }));
    expect(await falla(api.cambiarPassword(PASSWORDS))).toMatchObject({ status: 429, retryAfterSeconds: 120 });
    expect((await falla(api.cambiarPassword(PASSWORDS))).retryAfterSeconds).toBeNull();
  });

  it("sesión inválida: 401 cierra la sesión local, como en el resto de la aplicación", async () => {
    const sesion = getSession();
    fetch.mockResolvedValueOnce(responder(401, { success: false, code: "SESION_INVALIDA" }));
    const e = await falla(api.cambiarPassword(PASSWORDS));
    // http() cierra la sesión; como cambió durante el pedido, withCurrentSession lo informa como AbortError.
    expect(e.status === 401 || e.name === "AbortError").toBe(true);
    expect(e.resultadoIncierto).toBeUndefined();
    expect(expirada).toHaveBeenCalledTimes(1);
    expect(getSession()).not.toBe(sesion);
  });

  it("sin respuesta, un 5xx o un 2xx ilegible: resultado incierto, nunca un éxito ni un fracaso", async () => {
    fetch
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(responder(502, { message: "Bad gateway" }))
      .mockResolvedValueOnce(new Response("<!doctype html>", { status: 200, headers: { "Content-Type": "text/html" } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    for (let i = 0; i < 4; i += 1) {
      const e = await falla(api.cambiarPassword(PASSWORDS));
      expect(e.resultadoIncierto).toBe(true);
    }
    expect(fetch).toHaveBeenCalledTimes(4); // ninguno se reintentó
    expect(expirada).not.toHaveBeenCalled();
  });

  it("ningún error lleva las contraseñas", async () => {
    fetch.mockResolvedValueOnce(responder(400, { success: false, code: "PASSWORD_ACTUAL_INCORRECTA", message: "La contraseña actual no es correcta." }));
    const e = await falla(api.cambiarPassword(PASSWORDS));
    const texto = JSON.stringify({ ...e, message: e.message });
    expect(texto).not.toContain(PASSWORDS.passwordActual);
    expect(texto).not.toContain(PASSWORDS.passwordNueva);
  });
});

describe("sesiones", () => {
  it("revocar: 404 (no existe o es de otra cuenta) y 409 SESION_ACTUAL llegan con su status", async () => {
    fetch
      .mockResolvedValueOnce(responder(404, { success: false, code: "NOT_FOUND", message: "La sesión no existe." }))
      .mockResolvedValueOnce(responder(409, { success: false, code: "SESION_ACTUAL", message: "Esta es la sesión que estás usando." }));
    expect(await falla(api.revocarSesion(99))).toMatchObject({ status: 404, message: "La sesión no existe." });
    expect(await falla(api.revocarSesion(41))).toMatchObject({ status: 409, code: "SESION_ACTUAL" });
  });

  it("revocar una ya cerrada es idempotente: revocada false", async () => {
    fetch.mockResolvedValueOnce(responder(200, { success: true, data: { revocada: false } }));
    expect(await api.revocarSesion(38)).toEqual({ revocada: false });
  });

  it("sin conexión: un error que dice que no hubo respuesta", async () => {
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect(await falla(api.listarSesiones())).toMatchObject({ status: 0, sinRespuesta: true });
  });

  it("una respuesta que llega después de un cambio de sesión se descarta", async () => {
    let responderLista;
    fetch.mockImplementationOnce(() => new Promise((r) => { responderLista = r; }));
    const pedido = api.listarSesiones();
    startSession(); // otra identidad mientras tanto
    responderLista(responder(200, { success: true, data: { sesiones: [SESION] } }));
    expect((await falla(pedido)).name).toBe("AbortError");
  });

  it("una consulta cancelada se propaga como AbortError", async () => {
    const controller = new AbortController();
    fetch.mockImplementationOnce((_url, { signal }) => new Promise((_r, rechazar) => {
      signal.addEventListener("abort", () => rechazar(new DOMException("cancelada", "AbortError")));
    }));
    const pedido = api.listarSesiones({ signal: controller.signal });
    controller.abort();
    expect((await falla(pedido)).name).toBe("AbortError");
  });
});
