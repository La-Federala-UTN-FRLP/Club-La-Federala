import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { endSession, getSession, onSessionExpired, startSession } from "../../../lib/auth/session";
import PersonaSearchSelect from "./PersonaSearchSelect";
import CompradoresMultiSelect from "../Ventas/CompradoresMultiSelect";

const auth = vi.hoisted(() => ({ user: { id: 4, role: "INMOBILIARIA", inmobiliariaId: 1 } }));
vi.mock("../../../app/providers/AuthProvider.jsx", () => ({ useAuth: () => auth }));

const ana = { id: 1, nombre: "Ana", apellido: "Histórica", estadoOperativo: "ELIMINADO" };
const bea = { id: 2, nombre: "Bea", apellido: "Sintética" };
const clara = { id: 3, nombre: "Clara", apellido: "Sintética" };
const response = (personas, status = 200) => new Response(JSON.stringify({ personas: personas.map(({ id, ...p }) => ({ ...p, idPersona: id })) }), { status });
const wait = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const change = (text) => fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
const request = (index = 0) => vi.mocked(fetch).mock.calls[index];
const pending = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
const settle = (p, personas) => act(async () => { p.resolve(response(personas)); });

beforeEach(() => {
  auth.user = { id: 4, role: "INMOBILIARIA", inmobiliariaId: 1 };
  startSession();
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  endSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("buscador remoto de personas", () => {
  it("espera 300 ms y omite vacío, puntuación y un solo carácter significativo", async () => {
    fetch.mockResolvedValue(response([]));
    render(<PersonaSearchSelect label="Titular" />);
    for (const text of ["", " - ", " A - "]) {
      change(text);
      await wait(300);
      expect(fetch).not.toHaveBeenCalled();
    }
    change("  Ana    Pérez & Co ");
    expect(screen.getByRole("status")).toHaveTextContent("Buscando");
    await wait(299);
    expect(fetch).not.toHaveBeenCalled();
    await wait(1);
    const url = new URL(request()[0], "http://fixture.test");
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: "Ana Pérez & Co", limit: "10" });
    expect(screen.getByRole("status")).toHaveTextContent("Sin resultados");
  });

  it("descarta la respuesta anterior aunque el transporte la entregue después", async () => {
    const old = pending();
    const current = pending();
    fetch.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    render(<PersonaSearchSelect label="Titular" />);
    change("bea");
    await wait(300);
    change("clara");
    expect(request()[1].signal.aborted).toBe(true);
    await wait(300);
    await settle(current, [clara]);
    await settle(old, [bea]);
    expect(screen.getByRole("button", { name: /Clara/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Bea/ })).not.toBeInTheDocument();
  });

  it.each(["cierre", "entidad", "sesión"])("descarta la búsqueda anterior al cambiar %s", async (cause) => {
    const previous = pending();
    fetch.mockReturnValueOnce(previous.promise);
    const selector = (scope) => <PersonaSearchSelect label="Titular" scope={scope} />;
    const { rerender } = render(selector(1));
    change("bea");
    await wait(300);
    if (cause === "cierre") rerender(null);
    if (cause === "sesión") auth.user = { ...auth.user, id: 8, inmobiliariaId: 2 };
    rerender(selector(cause === "entidad" ? 2 : 1));
    expect(request()[1].signal.aborted).toBe(true);
    await settle(previous, [bea]);
    expect(screen.getByRole("textbox")).toHaveValue("");
    expect(screen.queryByRole("button", { name: /Bea/ })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([200, 403])("descarta un %s cuyo cuerpo llega después de reingresar con la misma cuenta", async (status) => {
    const body = pending();
    const old = new Response(null, { status });
    const readBody = vi.spyOn(old, "json").mockReturnValue(body.promise);
    fetch.mockResolvedValueOnce(old).mockResolvedValueOnce(response([clara]));

    render(<PersonaSearchSelect label="Titular" />);
    change("bea");
    await wait(300);
    expect(readBody).toHaveBeenCalledOnce();

    endSession();
    startSession();
    await act(async () => {
      body.resolve(status === 200 ? { personas: [{ ...bea, idPersona: bea.id }] } : { message: "Acceso denegado" });
    });
    expect(screen.queryByRole("button", { name: /Bea/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    change("clara");
    await wait(300);
    expect(screen.getByRole("button", { name: /Clara/ })).toBeInTheDocument();
  });

  it("un 401 tardío de la misma cuenta no cierra la sesión nueva", async () => {
    const old = pending();
    const expire = vi.fn();
    const unsubscribe = onSessionExpired(expire);
    try {
      fetch.mockReturnValueOnce(old.promise);
      render(<PersonaSearchSelect label="Titular" />);
      change("bea");
      await wait(300);
      endSession();
      startSession();

      await act(async () => { old.resolve(response([], 401)); });
      expect(expire).not.toHaveBeenCalled();
      expect(getSession().active).toBe(true);
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    } finally {
      unsubscribe();
    }
  });

  it.each(["red", "403"])("muestra el error de %s sin reintentar ni perder la selección", async (error) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    if (error === "red") fetch.mockRejectedValue(new TypeError("offline"));
    else fetch.mockResolvedValue(response([], 403));
    const onSelect = vi.fn();
    render(<PersonaSearchSelect label="Titular" value={ana.id} selected={ana} onSelect={onSelect} />);
    change("bea");
    await wait(300);
    expect(screen.getByRole("alert")).toHaveTextContent("No se pudo buscar");
    expect(getSession().active).toBe(true);
    expect(screen.getByText(/Seleccionado: Ana Histórica/)).toBeInTheDocument();
    await wait(3000);
    expect(fetch).toHaveBeenCalledTimes(1);
    change("");
    fireEvent.blur(screen.getByRole("textbox"));
    expect(screen.getByRole("textbox")).toHaveValue("Ana Histórica");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("conserva una selección histórica y agrega otra sin duplicar IDs", async () => {
    function Form() {
      const [value, setValue] = useState([ana]);
      return <CompradoresMultiSelect value={value} onAdd={(p) => setValue([...value, p])} />;
    }
    fetch.mockImplementation(async () => response([ana, bea, clara]));
    render(<Form />);
    change("personas");
    await wait(300);
    expect(screen.queryByRole("button", { name: /Ana Histórica/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Bea/ }));
    change("otra búsqueda");
    await wait(300);
    expect(screen.queryByRole("button", { name: /Bea/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Clara/ })).toBeInTheDocument();
    expect(screen.getByText("Ana Histórica")).toBeInTheDocument();
    expect(screen.getByText("Bea Sintética")).toBeInTheDocument();
  });
});
