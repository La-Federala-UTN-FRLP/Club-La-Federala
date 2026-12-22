// Mi cuenta de punta a punta en el frontend: AuthProvider, rutas protegidas, Layout con el menú de perfil, la
// página y el adapter reales; solo fetch y BroadcastChannel son simulados. Contraseñas ficticias.
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "../app/providers/AuthProvider";
import ToastProvider from "../app/providers/ToastProvider";
import ProtectedRoute from "../app/routes/ProtectedRoute";
import RequireRole from "../app/routes/RequireRole";
import Layout from "../components/Layout";
import { PERMISSIONS } from "../lib/auth/rbac";
import { endSession } from "../lib/auth/session";
import Login from "./Login";
import MiCuenta from "./MiCuenta";

const ACTUAL = "clave actual de prueba";
const NUEVA = "una frase nueva de prueba";

const base = { id: 4, username: "Ana Pérez", email: "ana@example.test", createdAt: "2026-01-10T12:00:00.000Z", inmobiliariaId: null, inmobiliariaNombre: null };
const CUENTAS = {
  ADMINISTRADOR: { ...base, role: "ADMINISTRADOR" },
  GESTOR: { ...base, role: "GESTOR" },
  TECNICO: { ...base, role: "TECNICO" },
  INMOBILIARIA: { ...base, role: "INMOBILIARIA", inmobiliariaId: 7, inmobiliariaNombre: "Inmobiliaria del Oeste" },
};
const ana = CUENTAS.GESTOR;

const hace = (min) => new Date(Date.now() - min * 60_000).toISOString();
const sesion = (id, dispositivo, actual = false) => ({
  id, dispositivo, actual, createdAt: hace(120), lastActivityAt: hace(1), expiresAt: hace(-600), venceAt: hace(-29),
});

const ok = (data) => Response.json({ success: true, data });
const fallo = (status, body = {}, headers = {}) => Response.json({ success: false, ...body }, { status, headers });

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/** BroadcastChannel entre "pestañas" del mismo test. */
class FakeChannel {
  static abiertos = new Set();
  static mensajes = [];
  constructor() { FakeChannel.abiertos.add(this); }
  postMessage(data) {
    FakeChannel.mensajes.push(data);
    for (const c of FakeChannel.abiertos) if (c !== this) c.onmessage?.({ data });
  }
  close() { FakeChannel.abiertos.delete(this); }
}
const otraPestania = (data) => act(async () => new FakeChannel().postMessage(data));

// Respuesta por "MÉTODO ruta" (o solo la ruta). Sin respuesta definida, 200 vacío (p. ej. la señal de actividad).
let rutas;
const llamadas = (clave) => fetch.mock.calls.filter(([url, o = {}]) => `${o.method ?? "GET"} ${url.replace(/^\/api/, "")}` === clave);

function Inicio() {
  return <p>Inicio de la aplicación</p>;
}

function montar(ruta = "/mi-cuenta") {
  return render(
    <MemoryRouter initialEntries={[ruta]}>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<ProtectedRoute />}>
              <Route element={<Layout />}>
                <Route path="/" element={<Inicio />} />
                <Route path="/mi-cuenta" element={<RequireRole permission={PERMISSIONS.ACCOUNT_ACCESS}><MiCuenta /></RequireRole>} />
              </Route>
              <Route path="/403" element={<p>Sin permisos</p>} />
            </Route>
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
}

const toggleDePerfil = () => screen.getByRole("button", { name: /^Perfil de/ });
const identidad = () => screen.getByRole("region", { name: "Tu cuenta" });
async function completarPassword() {
  await userEvent.type(screen.getByLabelText("Contraseña actual"), ACTUAL);
  await userEvent.type(screen.getByLabelText("Contraseña nueva"), NUEVA);
  await userEvent.type(screen.getByLabelText("Repetí la contraseña nueva"), NUEVA);
  await userEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }));
}

beforeAll(() => {
  // jsdom no trae matchMedia y el <Offcanvas> de react-bootstrap (LoteSidePanel, en Layout) lo usa.
  if (typeof window.matchMedia !== "function") {
    window.matchMedia = (query) => ({
      matches: false, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {}, addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    });
  }
});

let guardados;
beforeEach(() => {
  rutas = {
    "GET /auth/me": () => ok({ user: ana }),
    "POST /auth/logout": () => new Response(null, { status: 204 }),
  };
  vi.stubGlobal("fetch", vi.fn(async (url, o = {}) => {
    const path = url.replace(/^\/api/, "");
    const r = rutas[`${o.method ?? "GET"} ${path}`];
    return r ? r(o) : Response.json({});
  }));
  FakeChannel.abiertos.clear();
  FakeChannel.mensajes = [];
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  guardados = vi.spyOn(Storage.prototype, "setItem");
});

afterEach(() => {
  // Nada de la cuenta (ni contraseñas) pasa por el almacenamiento del navegador ni por el aviso entre pestañas.
  expect(guardados).not.toHaveBeenCalled();
  for (const m of FakeChannel.mensajes) expect(typeof m).toBe("string");
  expect(FakeChannel.mensajes.join(" ")).not.toContain(ACTUAL);
  endSession();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("acceso", () => {
  it.each(Object.keys(CUENTAS))("%s entra a Mi cuenta", async (rol) => {
    rutas["GET /auth/me"] = () => ok({ user: CUENTAS[rol] });
    montar();
    expect(await screen.findByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    expect(screen.queryByText("Sin permisos")).toBeNull();
  });

  it("sin sesión lleva al login (ruta protegida)", async () => {
    rutas["GET /auth/me"] = () => fallo(401);
    montar();
    expect(await screen.findByText("Iniciar sesión")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Mi cuenta" })).toBeNull();
  });

  it("se llega desde el menú de perfil, que conserva su aspecto", async () => {
    montar("/");
    await screen.findByText("Inicio de la aplicación");
    await userEvent.click(toggleDePerfil());
    const enlace = screen.getByRole("link", { name: /Mi cuenta/ });
    expect(enlace).toHaveClass("dropdown-item", "hover-card__item");
    await userEvent.click(enlace);
    expect(await screen.findByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
  });
});

describe("perfil", () => {
  it("guardar el nombre lo actualiza en la página y en el menú de perfil sin volver a montar, y avisa a las demás pestañas", async () => {
    let nombre = ana.username;
    rutas["GET /auth/me"] = () => ok({ user: { ...ana, username: nombre } });
    rutas["PATCH /cuenta/perfil"] = (o) => {
      nombre = JSON.parse(o.body).username;
      return ok({ user: { ...ana, username: nombre } });
    };
    montar();
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    expect(toggleDePerfil()).toHaveTextContent("AP");

    const campo = screen.getByLabelText("Nombre");
    await userEvent.clear(campo);
    await userEvent.type(campo, "Lucía Gómez");
    await userEvent.click(screen.getByRole("button", { name: "Guardar cambios" }));

    expect(await screen.findByText("Guardamos tu nombre.")).toBeInTheDocument();
    await waitFor(() => expect(toggleDePerfil()).toHaveAccessibleName("Perfil de Lucía Gómez"));
    expect(toggleDePerfil()).toHaveTextContent("LG");
    expect(identidad()).toHaveTextContent("Lucía Gómez");
    expect(llamadas("PATCH /cuenta/perfil")).toHaveLength(1);
    expect(FakeChannel.mensajes).toContain("perfil");
    // No se cerró ni se volvió a montar nada: el campo sigue siendo el mismo elemento.
    expect(screen.getByLabelText("Nombre")).toBe(campo);
    expect(llamadas("POST /auth/logout")).toHaveLength(0);
  });

  it("si otra pestaña cambia el nombre, esta lo muestra sin perder lo que se estaba escribiendo", async () => {
    montar("/mi-cuenta?seccion=seguridad");
    const actual = await screen.findByLabelText("Contraseña actual");
    await userEvent.type(actual, "a medio escribir");
    rutas["GET /auth/me"] = () => ok({ user: { ...ana, username: "Ana P. Ríos" } });
    await otraPestania("perfil");
    await waitFor(() => expect(identidad()).toHaveTextContent("Ana P. Ríos"));
    expect(toggleDePerfil()).toHaveAccessibleName("Perfil de Ana P. Ríos");
    expect(screen.getByLabelText("Contraseña actual")).toBe(actual);
    expect(actual).toHaveValue("a medio escribir");
  });
});

describe("contraseña", () => {
  it("un cambio confirmado cierra la sesión local, avisa a las demás pestañas y lleva al login con el mensaje", async () => {
    rutas["POST /cuenta/password"] = () => Response.json({ success: true, message: "Contraseña actualizada." });
    montar("/mi-cuenta?seccion=seguridad");
    await screen.findByLabelText("Contraseña actual");
    await completarPassword();
    expect(await screen.findByText("Contraseña actualizada correctamente. Iniciá sesión con la nueva contraseña.")).toBeVisible();
    expect(screen.getByText("Iniciar sesión")).toBeInTheDocument();
    expect(FakeChannel.mensajes).toContain("password");
    expect(JSON.parse(llamadas("POST /cuenta/password")[0][1].body)).toEqual({ passwordActual: ACTUAL, passwordNueva: NUEVA });
    // El backend ya cerró la sesión: no se pide un segundo logout.
    expect(llamadas("POST /auth/logout")).toHaveLength(0);
  });

  it("si la contraseña cambió en otra pestaña, esta también vuelve al login con el mensaje", async () => {
    montar();
    await screen.findByRole("heading", { level: 1, name: "Mi cuenta" });
    await otraPestania("password");
    expect(await screen.findByText(/Contraseña actualizada correctamente/)).toBeVisible();
  });

  it("contraseña actual incorrecta: el error queda en el campo y la sesión sigue abierta", async () => {
    rutas["POST /cuenta/password"] = () => fallo(400, { code: "PASSWORD_ACTUAL_INCORRECTA", message: "La contraseña actual no es correcta." });
    montar("/mi-cuenta?seccion=seguridad");
    await screen.findByLabelText("Contraseña actual");
    await completarPassword();
    expect(await screen.findByText("La contraseña actual no es correcta.")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    expect(screen.queryByText("Iniciar sesión")).toBeNull();
  });

  it("límite de intentos: muestra la espera de Retry-After", async () => {
    rutas["POST /cuenta/password"] = () => fallo(429, { code: "TOO_MANY_REQUESTS", message: "Demasiados intentos." }, { "Retry-After": "30" });
    montar("/mi-cuenta?seccion=seguridad");
    await screen.findByLabelText("Contraseña actual");
    await completarPassword();
    expect(await screen.findByText(/Podés volver a intentar en 0:(30|29)/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Cambiar contraseña" })).toBeDisabled();
  });

  it("sesión inválida (401): lleva al login como cualquier sesión vencida", async () => {
    rutas["POST /cuenta/password"] = () => fallo(401, { code: "SESION_INVALIDA" });
    montar("/mi-cuenta?seccion=seguridad");
    await screen.findByLabelText("Contraseña actual");
    await completarPassword();
    expect(await screen.findByText("Tu sesión venció o se cerró. Volvé a ingresar.")).toBeVisible();
  });

  it("resultado incierto con la sesión abierta: no lo da por fallido ni reintenta el cambio", async () => {
    rutas["POST /cuenta/password"] = () => Promise.reject(new TypeError("Failed to fetch"));
    montar("/mi-cuenta?seccion=seguridad");
    await screen.findByLabelText("Contraseña actual");
    await completarPassword();
    expect(await screen.findByText(/por ahora la contraseña no cambió/)).toBeVisible();
    expect(screen.getByText(/la sesión puede cerrarse en unos segundos/)).toBeVisible();
    expect(llamadas("POST /cuenta/password")).toHaveLength(1);
    expect(llamadas("GET /auth/me").length).toBeGreaterThanOrEqual(2);
  });

  it("resultado incierto con la sesión cerrada: va al login sin afirmar que la contraseña cambió", async () => {
    rutas["POST /cuenta/password"] = () => {
      rutas["GET /auth/me"] = () => fallo(401);
      return Promise.reject(new TypeError("Failed to fetch"));
    };
    montar("/mi-cuenta?seccion=seguridad");
    await screen.findByLabelText("Contraseña actual");
    await completarPassword();
    expect(await screen.findByText(/no pudimos confirmar si la contraseña cambió/)).toBeVisible();
    expect(screen.queryByText(/Contraseña actualizada correctamente/)).toBeNull();
    expect(llamadas("POST /cuenta/password")).toHaveLength(1);
  });
});

describe("sesiones", () => {
  function backendDeSesiones() {
    let vigentes = [sesion(38, "Safari · iOS"), sesion(41, "Chrome · Windows", true), sesion(29, null)];
    rutas["GET /cuenta/sesiones"] = () => ok({ sesiones: vigentes });
    rutas["PATCH /cuenta/sesiones/38/revocar"] = () => {
      const estaba = vigentes.some((s) => s.id === 38);
      vigentes = vigentes.filter((s) => s.id !== 38);
      return ok({ revocada: estaba });
    };
    rutas["PATCH /cuenta/sesiones/revocar-otras"] = () => {
      const revocadas = vigentes.filter((s) => !s.actual).length;
      vigentes = vigentes.filter((s) => s.actual);
      return ok({ revocadas });
    };
  }
  const items = () => within(screen.getByRole("list", { name: "Sesiones abiertas" })).getAllByRole("listitem");

  it("lista las sesiones del backend con la actual primero, cierra una y después todas las demás", async () => {
    backendDeSesiones();
    montar("/mi-cuenta?seccion=sesiones");
    await screen.findByRole("list", { name: "Sesiones abiertas" });
    expect(items().map((i) => i.querySelector(".mc-sesion__titulo").textContent)).toEqual([
      expect.stringContaining("Chrome · Windows"), expect.stringContaining("Safari · iOS"), expect.stringContaining("Dispositivo desconocido"),
    ]);
    expect(within(items()[0]).queryByRole("button")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Cerrar la sesión de Safari · iOS" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByText("Cerramos la sesión de Safari · iOS.")).toBeInTheDocument();
    await waitFor(() => expect(items()).toHaveLength(2));

    await userEvent.click(screen.getByRole("button", { name: "Cerrar las demás sesiones" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cerrar las demás" }));
    expect(await screen.findByText("Cerramos 1 sesión. Esta sigue abierta.")).toBeInTheDocument();
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(items()[0]).toHaveTextContent("Esta sesión");
    expect(screen.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    expect(llamadas("GET /cuenta/sesiones")).toHaveLength(3);
  });

  it("una respuesta que llega después de cerrar la sesión en otra pestaña no modifica nada", async () => {
    const lista = deferred();
    rutas["GET /cuenta/sesiones"] = () => lista.promise;
    montar("/mi-cuenta?seccion=sesiones");
    await screen.findByText("Cargando sesiones…");
    await otraPestania("logout");
    expect(await screen.findByText("Iniciar sesión")).toBeInTheDocument();
    await act(async () => lista.resolve(ok({ sesiones: [sesion(41, "Chrome · Windows", true)] })));
    expect(screen.queryByRole("list", { name: "Sesiones abiertas" })).toBeNull();
    expect(screen.getByText("Iniciar sesión")).toBeInTheDocument();
  });
});

describe("el prototipo de D4.3C.4 ya no existe", () => {
  it("no quedan la carpeta preview, el flag, el panel de demostración, la simulación ni el modal anterior", () => {
    const preview = import.meta.glob("/src/preview/**/*");
    expect(Object.keys(preview)).toEqual([]);
    expect(Object.keys(import.meta.glob("/src/components/User.jsx"))).toEqual([]);
    const fuentes = import.meta.glob(["/src/**/*.{js,jsx}", "!/src/**/*.test.{js,jsx}"], { query: "?raw", import: "default", eager: true });
    // La búsqueda recorre de verdad el código: incluye la página y el adapter definitivos.
    expect(Object.keys(fuentes)).toEqual(expect.arrayContaining(["/src/pages/MiCuenta.jsx", "/src/lib/api/cuenta.js"]));
    const marcas = ["VITE_MI_CUENTA_PREVIEW", "MI_CUENTA_PREVIEW", "MiCuentaDemo", "PanelDemo", "crearSimulacion", "CUENTAS_DE_EJEMPLO", "preview/mi-cuenta"];
    const conMarcas = Object.entries(fuentes).filter(([, texto]) => marcas.some((m) => texto.includes(m))).map(([ruta]) => ruta);
    expect(conMarcas).toEqual([]);
  });
});
