// Sesión de punta a punta en el frontend: provider, guards, login y logout reales, con fetch simulado.
import { StrictMode, useEffect, useState } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LogoutButton from "../../components/LogoutButton";
import { PERMISSIONS } from "../../lib/auth/rbac";
import { endSession, getSession } from "../../lib/auth/session";
import { http } from "../../lib/http/http";
import Login from "../../pages/Login";
import ProtectedRoute from "../routes/ProtectedRoute";
import RequireRole from "../routes/RequireRole";
import { AuthProvider, useAuth } from "./AuthProvider";
import ToastProvider from "./ToastProvider";

const ana = { id: 1, username: "Ana", email: "ana@example.test", role: "ADMINISTRADOR", inmobiliariaId: null };
const beto = { id: 2, username: "Beto", email: "beto@example.test", role: "INMOBILIARIA", inmobiliariaId: 7 };

const ok = (user) => Response.json({ success: true, data: { user } });
const error = (status, body = {}, headers = {}) => Response.json({ success: false, ...body }, { status, headers });

function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

// Respuesta por ruta. Una función se evalúa en cada solicitud.
let api;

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

function Inicio() {
  const { user } = useAuth();
  const [cargado, setCargado] = useState("");
  // Dato cargado con la identidad de este montaje: no tiene que sobrevivir a un cambio de cuenta.
  useEffect(() => { setCargado((previo) => previo || `datos de ${user.username}`); }, [user]);
  return (
    <div>
      <p>Hola {user.username}</p>
      <p>{cargado}</p>
      <button type="button" onClick={() => http("/lotes").catch(() => {})}>Pedir lotes</button>
      <LogoutButton>Cerrar sesión</LogoutButton>
    </div>
  );
}

/** Pantalla que cambió la cuenta de quien opera (como Usuarios) y vuelve a leer la identidad. */
function Cuenta() {
  const { user, refresh } = useAuth();
  const [montadoCon] = useState(user.username); // si se vuelve a montar, cambia
  return (
    <div>
      <p>Nombre visible: {user.username}</p>
      <p>Montado con {montadoCon}</p>
      <button type="button" onClick={() => refresh().catch(() => {})}>Releer identidad</button>
      <button type="button" onClick={() => refresh({ exigirIdentidad: true }).catch(() => {})}>Releer identidad exigida</button>
    </div>
  );
}

function montar(ruta = "/", { strict = false } = {}) {
  const arbol = (
    <MemoryRouter initialEntries={[ruta]}>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/" element={<Inicio />} />
              <Route path="/cuenta" element={<Cuenta />} />
              <Route path="/ventas" element={<RequireRole permission={PERMISSIONS.SALE_ACCESS}><p>Listado de ventas</p></RequireRole>} />
              <Route path="/403" element={<p>Sin permisos</p>} />
            </Route>
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{arbol}</StrictMode> : arbol);
}

async function ingresar(email = ana.email, password = "clave-de-prueba") {
  const user = userEvent.setup();
  await user.type(await screen.findByPlaceholderText("username@gmail.com"), email);
  await user.type(screen.getByPlaceholderText("••••••••"), password);
  await user.click(screen.getByRole("button", { name: "Ingresar" }));
}

const llamadas = (path) => fetch.mock.calls.filter(([url]) => url === `/api${path}`);

beforeEach(() => {
  api = {
    "/auth/me": () => error(401),
    "/auth/login": () => ok(ana),
    "/auth/logout": () => new Response(null, { status: 204 }),
    "/lotes": () => Response.json([]),
  };
  vi.stubGlobal("fetch", vi.fn(async (url) => api[url.replace("/api", "")]()));
  FakeChannel.abiertos.clear();
  FakeChannel.mensajes = [];
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  localStorage.clear();
});

afterEach(() => {
  endSession();
  vi.unstubAllGlobals();
});

describe("inicio de la aplicación", () => {
  it("con sesión vigente entra directo, sin mostrar el login, y la comprobación es pasiva", async () => {
    const me = deferred();
    api["/auth/me"] = () => me.promise;
    montar("/");
    expect(screen.getByText("Cargando sesión…")).toBeInTheDocument();
    expect(screen.queryByText("Iniciar sesión")).not.toBeInTheDocument();

    await act(async () => me.resolve(ok(ana)));
    expect(screen.getByText("Hola Ana")).toBeInTheDocument();
    expect(llamadas("/auth/me")).toHaveLength(1);
    expect(llamadas("/auth/me")[0][1].headers["X-Session-Activity"]).toBe("passive");
  });

  it("sin sesión lleva al login y recuerda la ruta, sin avisar un vencimiento", async () => {
    montar("/ventas");
    await ingresar();
    expect(await screen.findByText("Listado de ventas")).toBeInTheDocument();
  });

  it("ignora y borra el usuario y el token heredados, y conserva las preferencias", async () => {
    localStorage.setItem("lf_token", "jwt-viejo");
    localStorage.setItem("lf_user", JSON.stringify(ana));
    localStorage.setItem("lotes:columnas", "[]");
    montar("/");
    expect(await screen.findByText("Iniciar sesión")).toBeInTheDocument();
    expect(Object.keys(localStorage)).toEqual(["lotes:columnas"]);
  });

  it.each([
    ["la red falla", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["el servidor falla", () => error(500)],
    ["responde el index.html de la SPA", () => new Response("<html></html>", { headers: { "Content-Type": "text/html" } })],
  ])("si %s no lo trata como sesión cerrada y permite reintentar", async (_, respuesta) => {
    api["/auth/me"] = respuesta;
    montar("/ventas");
    await screen.findByText("No pudimos comprobar tu sesión");
    expect(screen.queryByText("Iniciar sesión")).not.toBeInTheDocument();

    api["/auth/me"] = () => ok(ana);
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Listado de ventas")).toBeInTheDocument();
  });

  it("con StrictMode descarta la primera comprobación y termina en la sesión vigente", async () => {
    const primera = deferred();
    api["/auth/me"] = vi.fn(() => ok(ana)).mockImplementationOnce(() => primera.promise);
    montar("/", { strict: true });
    expect(await screen.findByText("Hola Ana")).toBeInTheDocument();
    await act(async () => primera.resolve(error(401)));
    expect(screen.getByText("Hola Ana")).toBeInTheDocument();
    expect(getSession().active).toBe(true);
  });
});

describe("login", () => {
  it("entra sin guardar nada en el navegador y avisa a las otras pestañas sin datos", async () => {
    montar("/login");
    await ingresar();
    expect(await screen.findByText("Hola Ana")).toBeInTheDocument();
    expect(localStorage).toHaveLength(0);
    expect(sessionStorage).toHaveLength(0);
    expect(llamadas("/auth/login")[0][1].headers["X-CSRF-Protection"]).toBe("1");
    expect(FakeChannel.mensajes).toEqual(["changed"]);
  });

  it.each([
    [() => error(400, { errors: [{ field: "email", message: "Invalid email address" }] }), "El email no es válido"],
    [() => error(401, { message: "Credenciales inválidas" }), "Contraseña o email incorrecto"],
    [() => error(403, { code: "CSRF_REJECTED" }), /No es un problema de tu contraseña/],
    [() => error(429, {}, { "Retry-After": "841" }), /Esperá 15 minutos/],
    [() => error(429, {}, { "Retry-After": "5" }), /Esperá 5 segundos/],
    [() => error(500), /El servicio no pudo completar el pedido/],
    [() => Promise.reject(new TypeError("Failed to fetch")), /No se pudo conectar con el servidor/],
  ])("informa cada error y permite volver a intentar (%#)", async (respuesta, mensaje) => {
    api["/auth/login"] = respuesta;
    montar("/login");
    await ingresar();
    expect(await screen.findByText(mensaje)).toBeInTheDocument();
    expect(llamadas("/auth/login")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Ingresar" })).toBeEnabled();
    expect(getSession().active).toBe(false);
  });

  it("un segundo envío inmediato no duplica la solicitud", async () => {
    const pendiente = deferred();
    api["/auth/login"] = () => pendiente.promise;
    montar("/login");
    await ingresar();
    expect(screen.getByRole("button", { name: "Ingresando..." })).toBeDisabled();
    const form = screen.getByRole("button", { name: "Ingresando..." }).closest("form");
    act(() => { form.requestSubmit?.(); form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(llamadas("/auth/login")).toHaveLength(1);
    await act(async () => pendiente.resolve(ok(ana)));
  });

  it("si otra pestaña cambia la sesión durante el login, vuelve a preguntar quién quedó", async () => {
    const pendiente = deferred();
    api["/auth/login"] = () => pendiente.promise;
    montar("/login");
    await ingresar();
    api["/auth/me"] = () => ok(beto);
    await otraPestania("changed");
    await act(async () => pendiente.resolve(ok(ana)));
    expect(await screen.findByText("Hola Beto")).toBeInTheDocument();
    expect(screen.queryByText("Hola Ana")).not.toBeInTheDocument();
  });
});

describe("logout", () => {
  beforeEach(() => { api["/auth/me"] = () => ok(ana); });

  it("cierra recién cuando el backend confirma y no deja datos de la cuenta anterior", async () => {
    const pendiente = deferred();
    api["/auth/logout"] = () => pendiente.promise;
    montar("/");
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
    expect(screen.getByText("Hola Ana")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cerrar sesión" })).toBeDisabled();

    await act(async () => pendiente.resolve(new Response(null, { status: 204 })));
    expect(await screen.findByText("Iniciar sesión")).toBeInTheDocument();
    expect(screen.queryByText(/Tu sesión venció/)).not.toBeInTheDocument();
    expect(FakeChannel.mensajes).toEqual(["logout"]);

    api["/auth/login"] = () => ok(beto);
    await ingresar(beto.email);
    expect(await screen.findByText("datos de Beto")).toBeInTheDocument();
    expect(screen.queryByText("datos de Ana")).not.toBeInTheDocument();
  });

  it.each([
    ["500", () => error(500)],
    ["sin red", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("si falla (%s) lo informa, conserva la sesión y permite reintentar", async (_, respuesta) => {
    api["/auth/logout"] = respuesta;
    montar("/");
    await userEvent.click(await screen.findByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByText(/No se pudo cerrar la sesión/)).toBeInTheDocument();
    expect(screen.getByText("Hola Ana")).toBeInTheDocument();
    expect(getSession().active).toBe(true);
    expect(FakeChannel.mensajes).toEqual([]);

    api["/auth/logout"] = () => new Response(null, { status: 204 });
    await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    expect(await screen.findByText("Iniciar sesión")).toBeInTheDocument();
  });
});

describe("sesión abierta", () => {
  beforeEach(() => { api["/auth/me"] = () => ok(ana); });

  it("un 401 la cierra, avisa y vuelve a la misma ruta después de entrar", async () => {
    montar("/");
    api["/lotes"] = () => error(401);
    await userEvent.click(await screen.findByRole("button", { name: "Pedir lotes" }));
    expect(await screen.findByText(/Tu sesión venció o se cerró/)).toBeInTheDocument();
    await ingresar();
    expect(await screen.findByText("Hola Ana")).toBeInTheDocument();
  });

  it("un 403 la conserva", async () => {
    montar("/");
    api["/lotes"] = () => error(403);
    await userEvent.click(await screen.findByRole("button", { name: "Pedir lotes" }));
    await waitFor(() => expect(llamadas("/lotes")).toHaveLength(1));
    expect(screen.getByText("Hola Ana")).toBeInTheDocument();
    expect(getSession().active).toBe(true);
  });

  it("sin permiso para la ruta muestra la página sin permisos, no el login", async () => {
    api["/auth/me"] = () => ok(beto);
    montar("/ventas");
    expect(await screen.findByText("Sin permisos")).toBeInTheDocument();
    expect(screen.queryByText("Listado de ventas")).not.toBeInTheDocument();
  });

  it("un 401 tardío de la cuenta anterior no cierra la sesión de la nueva", async () => {
    const lento = deferred();
    api["/lotes"] = () => lento.promise;
    montar("/");
    await userEvent.click(await screen.findByRole("button", { name: "Pedir lotes" }));
    await userEvent.click(screen.getByRole("button", { name: "Cerrar sesión" }));
    api["/auth/login"] = () => ok(beto);
    await ingresar(beto.email);
    await screen.findByText("Hola Beto");
    await act(async () => lento.resolve(error(401)));
    expect(screen.getByText("Hola Beto")).toBeInTheDocument();
    expect(getSession().active).toBe(true);
  });

  it("el cierre en otra pestaña la cierra acá sin consultar al backend", async () => {
    montar("/");
    await screen.findByText("Hola Ana");
    fetch.mockClear();
    await otraPestania("logout");
    expect(screen.getByText("Iniciar sesión")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("si en otra pestaña entra otra cuenta, acá pasa a ser esa y no quedan datos de la anterior", async () => {
    montar("/");
    await screen.findByText("datos de Ana");
    api["/auth/me"] = () => ok(beto);
    await otraPestania("changed");
    expect(await screen.findByText("datos de Beto")).toBeInTheDocument();
    expect(screen.queryByText("datos de Ana")).not.toBeInTheDocument();
  });

  it("una comprobación vieja no reemplaza a la más reciente", async () => {
    montar("/");
    await screen.findByText("Hola Ana");
    const vieja = deferred();
    api["/auth/me"] = () => vieja.promise;
    await otraPestania("changed");
    api["/auth/me"] = () => ok(beto);
    await otraPestania("changed");
    await screen.findByText("Hola Beto");
    await act(async () => vieja.resolve(ok(ana)));
    expect(screen.getByText("Hola Beto")).toBeInTheDocument();
  });
});

describe("refresh: después de cambiar la propia cuenta", () => {
  it("si solo cambió el nombre, lo actualiza sin desmontar la pantalla", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    expect(await screen.findByText("Nombre visible: Ana")).toBeInTheDocument();
    api["/auth/me"] = () => ok({ ...ana, username: "Ana María" });
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    expect(await screen.findByText("Nombre visible: Ana María")).toBeInTheDocument();
    expect(screen.getByText("Montado con Ana")).toBeInTheDocument();
  });

  it("si el backend revocó la sesión, la cierra y lleva al login: no quedan los permisos anteriores", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    api["/auth/me"] = () => error(401);
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    expect(await screen.findByText("Tu sesión venció o se cerró. Volvé a ingresar.")).toBeInTheDocument();
    expect(getSession().active).toBe(false);
  });

  it("de dos refrescos seguidos vale el último, aunque el primero responda después", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    const primero = deferred();
    const segundo = deferred();
    const respuestas = [primero, segundo];
    api["/auth/me"] = () => respuestas.shift().promise;
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    await act(async () => segundo.resolve(ok({ ...ana, username: "Ana Nueva" })));
    expect(await screen.findByText("Nombre visible: Ana Nueva")).toBeInTheDocument();
    await act(async () => primero.resolve(ok({ ...ana, username: "Ana Vieja" })));
    expect(screen.getByText("Nombre visible: Ana Nueva")).toBeInTheDocument();
  });

  it("una respuesta que llega después del logout no reabre la sesión", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    const tardia = deferred();
    api["/auth/me"] = () => tardia.promise;
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    await otraPestania("logout");
    expect(await screen.findByText("Iniciar sesión")).toBeInTheDocument();
    await act(async () => tardia.resolve(ok(ana)));
    expect(screen.getByText("Iniciar sesión")).toBeInTheDocument();
    expect(getSession().active).toBe(false);
  });

  it("un error de red o del servidor no cierra la sesión (como en D4.2)", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    api["/auth/me"] = () => error(500);
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    api["/auth/me"] = () => Promise.reject(new TypeError("Failed to fetch"));
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    expect(screen.getByText("Nombre visible: Ana")).toBeInTheDocument();
    expect(getSession().active).toBe(true);
  });

  it("si solo cambió el nombre y /auth/me falla, se conserva la sesión", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    api["/auth/me"] = () => error(500);
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad" }));
    expect(screen.getByText("Nombre visible: Ana")).toBeInTheDocument();
    expect(screen.getByText("Montado con Ana")).toBeInTheDocument();
    expect(getSession().active).toBe(true);
  });

  it.each([
    ["un 500", () => error(500)],
    ["un error de red", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("si el acceso pudo cambiar y /auth/me da %s, no se conservan los permisos anteriores", async (_caso, falla) => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    api["/auth/me"] = falla;
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad exigida" }));
    expect(await screen.findByText("No pudimos comprobar tu sesión")).toBeInTheDocument();
    expect(screen.queryByText("Nombre visible: Ana")).toBeNull();
    expect(screen.queryByText("Tu sesión venció o se cerró. Volvé a ingresar.")).toBeNull();
  });

  it("después de no poder verificar un cambio de acceso, el reintento recupera la identidad", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    api["/auth/me"] = () => error(500);
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad exigida" }));
    await screen.findByText("No pudimos comprobar tu sesión");
    api["/auth/me"] = () => ok({ ...ana, role: "GESTOR" });
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByText("Nombre visible: Ana")).toBeInTheDocument();
  });

  it("una verificación exigida que llega después del logout no reabre la sesión", async () => {
    api["/auth/me"] = () => ok(ana);
    montar("/cuenta");
    await screen.findByText("Nombre visible: Ana");
    const tardia = deferred();
    api["/auth/me"] = () => tardia.promise;
    await userEvent.click(screen.getByRole("button", { name: "Releer identidad exigida" }));
    await otraPestania("logout");
    expect(await screen.findByText("Iniciar sesión")).toBeInTheDocument();
    await act(async () => tardia.resolve(ok(ana)));
    expect(screen.getByText("Iniciar sesión")).toBeInTheDocument();
    expect(getSession().active).toBe(false);
  });
});
