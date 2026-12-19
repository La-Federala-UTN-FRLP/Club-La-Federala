// Contrato de POST /auth/activar y /auth/recuperar: solo un 200 con { success: true, message } es éxito.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiUsarEnlace, ENLACE_RESULTADO_INCIERTO } from "./api";

const TOKEN = "A".repeat(43);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("apiUsarEnlace", () => {
  it.each(["ACTIVACION", "RECUPERACION"])("%s acepta el 200 del contrato", async (tipo) => {
    fetch.mockResolvedValue(Response.json({ success: true, message: "Listo." }));
    await expect(apiUsarEnlace(tipo, { token: TOKEN, password: "clave-nueva" })).resolves.toBeUndefined();
  });

  it.each([
    ["JSON inválido", () => new Response("{", { status: 200, headers: { "Content-Type": "application/json" } })],
    ["HTML", () => new Response("<html>spa</html>", { status: 200, headers: { "Content-Type": "text/html" } })],
    ["sin message", () => Response.json({ success: true })],
    ["success false", () => Response.json({ success: false, message: "no" })],
    ["tipos incorrectos", () => Response.json({ success: "true", message: 1 })],
    ["201 inesperado", () => Response.json({ success: true, message: "Listo." }, { status: 201 })],
    ["204 inesperado", () => new Response(null, { status: 204 })],
  ])("un 2xx con %s no se toma como éxito ni como fracaso", async (_caso, respuesta) => {
    fetch.mockResolvedValue(respuesta());
    await expect(apiUsarEnlace("ACTIVACION", { token: TOKEN, password: "clave-nueva" }))
      .rejects.toMatchObject({ resultadoIncierto: true, message: ENLACE_RESULTADO_INCIERTO });
  });
});
