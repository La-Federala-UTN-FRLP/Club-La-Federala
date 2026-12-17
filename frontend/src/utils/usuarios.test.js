// Qué acciones ofrece el módulo Usuarios: mismas reglas que el backend (usuario.service y D4.3A).
import { describe, expect, it } from "vitest";
import { accionesDeCuenta, bloqueadaPorInmobiliaria, inmobiliariasParaFiltro, tokenDelFragmento, urlDeEnlace } from "./usuarios";
import { usuarioCambios } from "../lib/validations/usuario.schema";
import { applyUsuarioFilters } from "./applyUsuarioFilters";
import { canAdministrarCuenta, rolesAsignables, userCanAccessRoute } from "../lib/auth/rbac.ui";
import { can, PERMISSIONS } from "../lib/auth/rbac";

const ADMIN = { role: "ADMINISTRADOR" };
const GESTOR = { role: "GESTOR" };
const cuenta = (role, estado = "ACTIVO", inmobiliaria = null) => ({ role, estado, inmobiliaria });

describe("quién administra qué cuenta", () => {
  it.each([
    [ADMIN, ["ADMINISTRADOR", "GESTOR", "TECNICO", "INMOBILIARIA"], []],
    [GESTOR, ["TECNICO", "INMOBILIARIA"], ["ADMINISTRADOR", "GESTOR"]],
    [{ role: "TECNICO" }, [], ["ADMINISTRADOR", "GESTOR", "TECNICO", "INMOBILIARIA"]],
    [{ role: "INMOBILIARIA" }, [], ["ADMINISTRADOR", "GESTOR", "TECNICO", "INMOBILIARIA"]],
    [null, [], ["TECNICO"]],
  ])("%o", (actor, administra, no) => {
    expect(rolesAsignables(actor)).toEqual(administra);
    administra.forEach((r) => expect(canAdministrarCuenta(actor, cuenta(r))).toBe(true));
    no.forEach((r) => expect(canAdministrarCuenta(actor, cuenta(r))).toBe(false));
  });
});

it.each([
  ["ADMINISTRADOR", true], ["GESTOR", true], ["TECNICO", false], ["INMOBILIARIA", false],
])("%s: módulo Usuarios y usuarios asociados de la ficha → %s", (role, puede) => {
  expect(userCanAccessRoute({ role }, "/usuarios")).toBe(puede);
  expect(can({ role }, PERMISSIONS.USERS_VIEW)).toBe(puede);
});

describe("acciones según el estado", () => {
  const de = (estado, extra = {}) => accionesDeCuenta(cuenta("TECNICO", estado), { puedeAdministrar: true, ...extra });

  it("pendiente: activación, nunca recuperación", () => {
    expect(de("PENDIENTE_ACTIVACION")).toEqual(["ver", "editar", "ACTIVACION", "invalidar", "desactivar"]);
  });
  it("activa: recuperación, nunca activación", () => {
    expect(de("ACTIVO")).toEqual(["ver", "editar", "RECUPERACION", "invalidar", "desactivar"]);
  });
  it("inactiva: solo ver, editar y reactivar", () => {
    expect(de("INACTIVO")).toEqual(["ver", "editar", "reactivar"]);
  });
  it("inmobiliaria de baja: no se ofrecen enlaces (el backend responde 409)", () => {
    expect(de("ACTIVO", { inmobiliariaDeBaja: true })).toEqual(["ver", "editar", "invalidar", "desactivar"]);
  });
  it("fuera del alcance de quien opera: solo ver", () => {
    expect(de("ACTIVO", { puedeAdministrar: false })).toEqual(["ver"]);
  });
});

it("la inmobiliaria de baja la informa la cuenta (estadoOperativo), sin consultar el catálogo", () => {
  expect(bloqueadaPorInmobiliaria(cuenta("INMOBILIARIA", "ACTIVO", { id: 2, estadoOperativo: "ELIMINADO" }))).toBe(true);
  expect(bloqueadaPorInmobiliaria(cuenta("INMOBILIARIA", "ACTIVO", { id: 1, estadoOperativo: "OPERATIVO" }))).toBe(false);
  expect(bloqueadaPorInmobiliaria(cuenta("TECNICO"))).toBe(false);
});

it("el filtro ofrece las operativas del catálogo y las de baja que tienen cuentas", () => {
  const catalogo = [{ id: 1, nombre: "Norte", estado: "OPERATIVO" }];
  const usuarios = [cuenta("INMOBILIARIA", "ACTIVO", { id: 2, nombre: "Aromos", estadoOperativo: "ELIMINADO" }), cuenta("INMOBILIARIA", "ACTIVO", { id: 1, nombre: "Norte", estadoOperativo: "OPERATIVO" })];
  expect(inmobiliariasParaFiltro(catalogo, usuarios)).toEqual([
    { id: 2, nombre: "Aromos", estado: "ELIMINADO" },
    { id: 1, nombre: "Norte", estado: "OPERATIVO" },
  ]);
});

describe("enlace de acceso", () => {
  const TOKEN = "Ab-_".repeat(10) + "xyz";
  it("usa el origen de la aplicación, la ruta del tipo y el token solo en el fragmento", () => {
    const url = new URL(urlDeEnlace("ACTIVACION", TOKEN));
    expect(url.origin).toBe(window.location.origin);
    expect([url.pathname, url.search, url.hash]).toEqual(["/activar", "", `#token=${TOKEN}`]);
    expect(new URL(urlDeEnlace("RECUPERACION", TOKEN)).pathname).toBe("/recuperar");
    expect(tokenDelFragmento(url.hash)).toBe(TOKEN);
  });
  it.each(["", "abc", `${"A".repeat(43)}/../x`, "javascript:alert(1)", null])("no arma un enlace con %o", (token) => {
    expect(() => urlDeEnlace("ACTIVACION", token)).toThrow();
  });
  it("sin fragmento no hay token", () => {
    expect(tokenDelFragmento("")).toBeNull();
    expect(tokenDelFragmento("#otra=1")).toBeNull();
  });
});

describe("edición: solo lo que cambió", () => {
  const actual = { username: "Ana", email: "ana@x.test", role: "INMOBILIARIA", inmobiliaria: { id: 7 } };
  const form = (extra) => ({ username: "Ana", email: "ana@x.test", rol: "INMOBILIARIA", inmobiliariaId: "7", ...extra });
  it.each([
    ["nada", form(), null],
    ["solo el nombre", form({ username: " Ana B " }), { username: "Ana B" }],
    ["el email, normalizado", form({ email: " ANA2@x.test" }), { email: "ana2@x.test" }],
    ["otra inmobiliaria", form({ inmobiliariaId: "8" }), { inmobiliariaId: 8 }],
    ["deja de ser INMOBILIARIA", form({ rol: "TECNICO" }), { rol: "TECNICO", inmobiliariaId: null }],
  ])("%s", (_caso, datos, esperado) => {
    expect(usuarioCambios(actual, datos)).toEqual(esperado);
  });
});

it("los filtros se combinan y una lista vacía no filtra", () => {
  const lista = [
    { id: 1, ...cuenta("TECNICO", "ACTIVO") },
    { id: 2, ...cuenta("INMOBILIARIA", "ACTIVO", { id: 7 }) },
    { id: 3, ...cuenta("INMOBILIARIA", "INACTIVO", { id: 7 }) },
  ];
  const ids = (p) => applyUsuarioFilters(lista, p).map((u) => u.id);
  expect(ids({})).toEqual([1, 2, 3]);
  expect(ids({ rol: ["INMOBILIARIA"], estado: ["ACTIVO"] })).toEqual([2]);
  expect(ids({ inmobiliariaId: [7], estado: [] })).toEqual([2, 3]);
});
