// Pantallas públicas /activar y /recuperar con AuthProvider real y fetch simulado: la credencial se lee del
// fragmento, se quita de la URL, vive solo en memoria y se usa recién al enviar.
import { StrictMode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../app/providers/AuthProvider";
import ToastProvider from "../app/providers/ToastProvider";
import UsarEnlace from "./UsarEnlace";

const TOKEN = "Zq9_-".repeat(8) + "abc";
const OTRA = { id: 9, username: "Beto", email: "beto@x.test", role: "GESTOR", inmobiliariaId: null };

let sesion; // usuario de /auth/me, o null
let respuestas; // por ruta: función que devuelve un Response
let ubicacion;

function Ubicacion() {
  const navegar = useNavigate();
  ubicacion = { ...useLocation(), navegar };
  return null;
}

function montar(ruta, { strict = false } = {}) {
  const arbol = (
    <MemoryRouter initialEntries={[ruta]}>
      <AuthProvider>
        <ToastProvider>
          <Ubicacion />
          <Routes>
            <Route path="/activar" element={<UsarEnlace tipo="ACTIVACION" />} />
            <Route path="/recuperar" element={<UsarEnlace tipo="RECUPERACION" />} />
            <Route path="/login" element={<p>Pantalla de login</p>} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{arbol}</StrictMode> : arbol);
}

const pedidos = (ruta) => fetch.mock.calls.filter(([url]) => url === `/api${ruta}`);
const cuerpo = (ruta, n = 0) => JSON.parse(pedidos(ruta)[n][1].body);

async function elegir(password = "clave-nueva-1", confirmacion = password) {
  await userEvent.type(await screen.findByLabelText("Contraseña nueva"), password);
  await userEvent.type(screen.getByLabelText("Repetí la contraseña"), confirmacion);
}
const enviar = (nombre = "Activar cuenta") => userEvent.click(screen.getByRole("button", { name: nombre }));

beforeEach(() => {
  sesion = null;
  respuestas = {};
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    const ruta = url.replace(/^\/api/, "");
    if (ruta === "/auth/me") return sesion ? Response.json({ data: { user: sesion } }) : Response.json({}, { status: 401 });
    if (ruta === "/auth/logout") return new Response(null, { status: 204 });
    if (respuestas[ruta]) return respuestas[ruta]();
    throw new Error(`Solicitud inesperada: ${url}`);
  }));
  vi.spyOn(Storage.prototype, "setItem");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("el enlace", () => {
  it.each([false, true])("se lee del fragmento, se quita de la URL y se envía solo al guardar (StrictMode: %s)", async (strict) => {
    respuestas["/auth/activar"] = () => Response.json({ success: true, message: "Cuenta activada." });
    montar(`/activar#token=${TOKEN}`, { strict });

    await screen.findByLabelText("Contraseña nueva");
    await waitFor(() => expect(ubicacion.hash).toBe(""));
    expect(ubicacion.pathname).toBe("/activar");
    expect(pedidos("/auth/activar")).toHaveLength(0); // abrir la página no consume el enlace

    await elegir();
    await enviar();
    expect(await screen.findByText("Tu cuenta quedó activada.")).toBeVisible();
    expect(cuerpo("/auth/activar")).toEqual({ token: TOKEN, password: "clave-nueva-1" });
    expect(pedidos("/auth/activar")[0][1].headers["X-CSRF-Protection"]).toBe("1");
    expect(pedidos("/auth/login")).toHaveLength(0); // no inicia sesión
    expect(screen.queryByLabelText("Contraseña nueva")).toBeNull();
    expect(document.body.innerHTML).not.toContain(TOKEN);
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Iniciar sesión" })).toHaveAttribute("href", "/login");
  });

  it("sin fragmento (por ejemplo, al recargar) pide volver a abrir el enlace original", async () => {
    montar("/activar");
    expect(await screen.findByRole("alert")).toHaveTextContent("volvé a abrir el enlace original");
    expect(fetch.mock.calls.every(([url]) => url === "/api/auth/me")).toBe(true);
  });

  it("un enlace sin formato de credencial se rechaza sin consultar al servidor", async () => {
    montar("/activar#token=no-sirve");
    expect(await screen.findByRole("alert")).toHaveTextContent("El enlace no es válido o ya no está disponible");
    expect(pedidos("/auth/activar")).toHaveLength(0);
  });
});

it("otro enlace abierto en la misma pestaña reemplaza al anterior", async () => {
  respuestas["/auth/activar"] = () => Response.json({ success: true, message: "Cuenta activada." });
  montar(`/activar#token=${TOKEN}`);
  await elegir();
  await enviar();
  await screen.findByText("Tu cuenta quedó activada.");
  const OTRO = "Y".repeat(43);
  await act(async () => ubicacion.navegar(`/activar#token=${OTRO}`));
  expect(await screen.findByLabelText("Contraseña nueva")).toBeVisible();
  await waitFor(() => expect(ubicacion.hash).toBe(""));
  await elegir();
  await enviar();
  await screen.findByText("Tu cuenta quedó activada.");
  expect(cuerpo("/auth/activar", 1).token).toBe(OTRO);
});

describe("aislamiento entre enlaces", () => {
  const OTRO = "Y".repeat(43);
  const TERCERO = "Z".repeat(43);

  it("abrir otro enlace después de completar a medias limpia el formulario", async () => {
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await userEvent.click(screen.getByRole("button", { name: "Mostrar contraseñas" }));
    expect(screen.getByLabelText("Contraseña nueva")).toHaveValue("clave-nueva-1");
    await act(async () => ubicacion.navegar(`/activar#token=${OTRO}`));
    expect(await screen.findByLabelText("Contraseña nueva")).toHaveValue("");
    expect(screen.getByLabelText("Repetí la contraseña")).toHaveValue("");
    expect(screen.getByLabelText("Contraseña nueva")).toHaveAttribute("type", "password");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("cambiar de enlace mientras hay un pedido pendiente no queda bloqueado por el anterior", async () => {
    let terminar;
    respuestas["/auth/activar"] = () => new Promise((r) => { terminar = () => r(Response.json({ success: true, message: "ok" })); });
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await enviar();
    expect(screen.getByRole("button", { name: "Activando…" })).toBeDisabled();
    await act(async () => ubicacion.navegar(`/activar#token=${OTRO}`));
    expect(await screen.findByRole("button", { name: "Activar cuenta" })).toBeEnabled();
    respuestas["/auth/activar"] = () => Response.json({ success: true, message: "Cuenta activada." });
    await elegir("otra-clave-larga");
    await enviar();
    expect(await screen.findByText("Tu cuenta quedó activada.")).toBeVisible();
    expect(cuerpo("/auth/activar", 1).token).toBe(OTRO);
    terminar();
  });

  it("un éxito tardío del enlace anterior no modifica el enlace actual", async () => {
    let terminar;
    respuestas["/auth/activar"] = () => new Promise((r) => { terminar = () => r(Response.json({ success: true, message: "ok" })); });
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await enviar();
    await act(async () => ubicacion.navegar(`/activar#token=${OTRO}`));
    await screen.findByLabelText("Contraseña nueva");
    await act(async () => terminar());
    expect(screen.queryByText("Tu cuenta quedó activada.")).toBeNull();
    expect(screen.getByLabelText("Contraseña nueva")).toBeVisible();
  });

  it("un error tardío del enlace anterior no modifica el enlace actual", async () => {
    let terminar;
    respuestas["/auth/activar"] = () => new Promise((r) => { terminar = () => r(Response.json({ code: "ENLACE_INVALIDO" }, { status: 400 })); });
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await enviar();
    await act(async () => ubicacion.navegar(`/activar#token=${OTRO}`));
    await screen.findByLabelText("Contraseña nueva");
    await act(async () => terminar());
    expect(screen.queryByText("El enlace no es válido o ya no está disponible")).toBeNull();
    expect(screen.getByLabelText("Contraseña nueva")).toBeVisible();
  });

  it("cambiar de activación a recuperación abre un ciclo nuevo", async () => {
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await act(async () => ubicacion.navegar(`/recuperar#token=${TERCERO}`));
    expect(await screen.findByRole("button", { name: "Guardar contraseña" })).toBeVisible();
    expect(screen.getByLabelText("Contraseña nueva")).toHaveValue("");
    respuestas["/auth/recuperar"] = () => Response.json({ success: true, message: "Contraseña actualizada." });
    await elegir();
    await enviar("Guardar contraseña");
    expect(await screen.findByText("Tu contraseña se actualizó.")).toBeVisible();
    expect(cuerpo("/auth/recuperar").token).toBe(TERCERO);
  });

  it("un 2xx que no se puede interpretar no se muestra como éxito", async () => {
    respuestas["/auth/activar"] = () => new Response("<html>spa</html>", { status: 200, headers: { "Content-Type": "text/html" } });
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await enviar();
    expect(await screen.findByRole("alert")).toHaveTextContent("El enlace pudo haberse usado");
    expect(screen.queryByText("Tu cuenta quedó activada.")).toBeNull();
    expect(screen.getByLabelText("Contraseña nueva")).toBeVisible();
  });
});

describe("el formulario", () => {
  it("contraseñas distintas o cortas no se envían", async () => {
    montar(`/activar#token=${TOKEN}`);
    await elegir("clave-nueva-1", "otra-clave");
    await enviar();
    expect(screen.getByRole("alert")).toHaveTextContent("Las contraseñas no coinciden.");
    await userEvent.clear(screen.getByLabelText("Contraseña nueva"));
    await userEvent.clear(screen.getByLabelText("Repetí la contraseña"));
    await elegir("abc");
    await enviar();
    expect(screen.getByRole("alert")).toHaveTextContent("al menos 12 caracteres");
    expect(pedidos("/auth/activar")).toHaveLength(0);
    expect(screen.getByLabelText("Contraseña nueva")).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByText(/^Entre 12 y 128 caracteres\./)).toBeVisible();
  });

  it("la recuperación confirma que se cerraron las sesiones", async () => {
    respuestas["/auth/recuperar"] = () => Response.json({ success: true, message: "Contraseña actualizada." });
    montar(`/recuperar#token=${TOKEN}`);
    await elegir();
    await enviar("Guardar contraseña");
    expect(await screen.findByText("Tu contraseña se actualizó.")).toBeVisible();
    expect(screen.getByText(/se cerraron todas las sesiones/)).toBeVisible();
    expect(cuerpo("/auth/recuperar")).toEqual({ token: TOKEN, password: "clave-nueva-1" });
  });

  it("un enlace usado, vencido o revocado da un único mensaje y descarta la credencial", async () => {
    respuestas["/auth/activar"] = () => Response.json({ code: "ENLACE_INVALIDO", message: "x" }, { status: 400 });
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await enviar();
    expect(await screen.findByRole("alert")).toHaveTextContent("El enlace no es válido o ya no está disponible. Pedí uno nuevo a la administración.");
    expect(screen.queryByLabelText("Contraseña nueva")).toBeNull();
  });

  it("un doble envío usa el enlace una sola vez", async () => {
    let terminar;
    respuestas["/auth/activar"] = () => new Promise((r) => { terminar = () => r(Response.json({ success: true, message: "Cuenta activada." })); });
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await userEvent.dblClick(screen.getByRole("button", { name: "Activar cuenta" }));
    terminar();
    await screen.findByText("Tu cuenta quedó activada.");
    expect(pedidos("/auth/activar")).toHaveLength(1);
  });

  it.each([
    ["un error de conexión", () => Promise.reject(new TypeError("Failed to fetch")), "No se pudo conectar"],
    ["un error del servidor", () => Response.json({}, { status: 500 }), "no pudo completar"],
    ["una contraseña rechazada por la política", () => Response.json({ code: "VALIDATION_ERROR", errors: [{ field: "password", message: "La contraseña debe tener al menos 12 caracteres" }] }, { status: 400 }), "al menos 12 caracteres"],
  ])("ante %s conserva la credencial para reintentar", async (_caso, falla, mensaje) => {
    respuestas["/auth/activar"] = falla;
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await enviar();
    expect(await screen.findByRole("alert")).toHaveTextContent(mensaje);
    respuestas["/auth/activar"] = () => Response.json({ success: true, message: "Cuenta activada." });
    await enviar();
    expect(await screen.findByText("Tu cuenta quedó activada.")).toBeVisible();
    expect(cuerpo("/auth/activar", 1).token).toBe(TOKEN);
  });

  it("429: respeta Retry-After y aclara que un enlace vencido se pide de nuevo", async () => {
    respuestas["/auth/activar"] = () => Response.json({ code: "TOO_MANY_REQUESTS" }, { status: 429, headers: { "Retry-After": "1" } });
    montar(`/activar#token=${TOKEN}`);
    await elegir();
    await enviar();
    const alerta = await screen.findByRole("alert");
    expect(alerta).toHaveTextContent("Esperá 1 segundo y volvé a intentar con este mismo enlace");
    expect(alerta).toHaveTextContent("Si mientras tanto venció, pedí uno nuevo a la administración.");
    expect(screen.getByRole("button", { name: "Activar cuenta" })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Activar cuenta" })).toBeEnabled(), { timeout: 2500 });
  });
});

describe("con otra sesión abierta en el navegador", () => {
  it("no la cierra sola; al terminar, la cierra a pedido y lleva al login", async () => {
    sesion = OTRA;
    respuestas["/auth/activar"] = () => Response.json({ success: true, message: "Cuenta activada." });
    montar(`/activar#token=${TOKEN}`);
    expect(await screen.findByText(/hay una sesión abierta de/)).toHaveTextContent("Beto");
    await elegir();
    await enviar();
    await screen.findByText("Tu cuenta quedó activada.");
    expect(pedidos("/auth/logout")).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "Cerrar esa sesión e iniciar sesión" }));
    expect(await screen.findByText("Pantalla de login")).toBeVisible();
    expect(pedidos("/auth/logout")).toHaveLength(1);
    expect(cuerpo("/auth/activar").token).toBe(TOKEN);
  });

  it("recuperar la misma cuenta: el logout solo limpia lo que quedó local (el backend ya cerró la sesión)", async () => {
    sesion = { ...OTRA, username: "Ana" };
    respuestas["/auth/recuperar"] = () => {
      sesion = null; // la recuperación revocó las sesiones de la cuenta
      return Response.json({ success: true, message: "Contraseña actualizada." });
    };
    montar(`/recuperar#token=${TOKEN}`);
    await elegir();
    await enviar("Guardar contraseña");
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar esa sesión e iniciar sesión" }));
    expect(await screen.findByText("Pantalla de login")).toBeVisible();
  });
});
