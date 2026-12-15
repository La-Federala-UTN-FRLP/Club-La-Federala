import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { endSession, getSession, onSessionExpired, startSession } from "../auth/session";
import { http, httpJson } from "./http";

function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

let expired;
let unsubscribe;

beforeEach(() => {
  startSession();
  expired = vi.fn();
  unsubscribe = onSessionExpired(expired);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({})));
});

afterEach(() => {
  unsubscribe();
  endSession();
  vi.unstubAllGlobals();
});

test.each(["POST", "PUT", "PATCH", "DELETE"])("%s lleva la cabecera CSRF", async (method) => {
  await http("/lotes/1", { method });
  expect(fetch.mock.calls[0]).toEqual(["/api/lotes/1", expect.objectContaining({ method, credentials: "same-origin" })]);
  expect(fetch.mock.calls[0][1].headers).toEqual({ "Content-Type": "application/json", "X-CSRF-Protection": "1" });
});

test("una lectura no lleva CSRF ni Authorization, y cuenta como actividad", async () => {
  await http("/lotes");
  expect(fetch.mock.calls[0][1].headers).toEqual({ "Content-Type": "application/json" });
});

test("una solicitud automática se marca como pasiva", async () => {
  await http("/lotes", { passive: true });
  expect(fetch.mock.calls[0][1].headers["X-Session-Activity"]).toBe("passive");
  expect(fetch.mock.calls[0][1]).not.toHaveProperty("passive");
});

test.each(["https://storage.googleapis.com/doc?X-Goog-Signature=1", "//otro.example", "lotes"])(
  "no envía nada fuera de nuestra API: %s",
  async (path) => {
    await expect(http(path, { method: "POST" })).rejects.toThrow("Ruta de API inválida");
    expect(fetch).not.toHaveBeenCalled();
  },
);

test("un 403 no cierra la sesión", async () => {
  fetch.mockResolvedValue(Response.json({ code: "FORBIDDEN" }, { status: 403 }));
  expect((await http("/usuarios")).status).toBe(403);
  expect(expired).not.toHaveBeenCalled();
  expect(getSession().active).toBe(true);
});

test("varios 401 de la misma sesión la cierran una sola vez", async () => {
  fetch.mockImplementation(async () => Response.json({}, { status: 401 }));
  const results = await Promise.allSettled([http("/lotes"), http("/personas"), httpJson("/ventas")]);
  expect(results.every((r) => r.status === "rejected")).toBe(true);
  expect(expired).toHaveBeenCalledTimes(1);
  expect(getSession().active).toBe(false);
});

test("un 401 de una solicitud cancelada no cierra la sesión", async () => {
  const controller = new AbortController();
  const pending = deferred();
  fetch.mockReturnValue(pending.promise);
  const request = http("/lotes", { signal: controller.signal });
  controller.abort();
  pending.resolve(Response.json({}, { status: 401 }));
  await expect(request).rejects.toMatchObject({ status: 401 });
  expect(expired).not.toHaveBeenCalled();
});

test.each([200, 401])("una respuesta %s de la sesión anterior se descarta y no toca la nueva", async (status) => {
  const pending = deferred();
  fetch.mockReturnValue(pending.promise);
  const request = http("/lotes");
  endSession();
  startSession();
  const nueva = getSession();
  pending.resolve(Response.json([{ ajeno: true }], { status }));
  await expect(request).rejects.toMatchObject({ name: "AbortError" });
  expect(expired).not.toHaveBeenCalled();
  expect(getSession()).toBe(nueva);
});
