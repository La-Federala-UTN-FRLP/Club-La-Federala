import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { http } from "../lib/http/http";
import Inmobiliarias from "./Inmobiliarias";

vi.mock("../app/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }),
}));

vi.mock("../app/providers/ToastProvider", () => ({
  useToast: () => ({ error: vi.fn(), success: vi.fn() }),
}));

vi.mock("../lib/http/http", async (importOriginal) => ({
  ...await importOriginal(),
  http: vi.fn(),
}));

const respuestaListado = (inmobiliarias) => ({
  ok: true,
  json: async () => ({ success: true, data: { inmobiliarias, total: inmobiliarias.length } }),
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

it("combina estado y búsqueda y pagina el conjunto completo de coincidencias", async () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", { configurable: true, value: vi.fn() });
  const user = userEvent.setup();
  const eliminadas = Array.from({ length: 51 }, (_, i) => ({
    idInmobiliaria: i + 2,
    nombre: i < 26 ? `Agencia Norte ${i + 1}` : `Agencia Sur ${i - 25}`,
    estado: "ELIMINADO",
  }));
  http.mockImplementation(async (path) => {
    if (path === "/inmobiliarias?estadoOperativo=OPERATIVO") {
      return respuestaListado([{ idInmobiliaria: 1, nombre: "Agencia Operativa", estado: "OPERATIVO" }]);
    }
    if (path === "/inmobiliarias?estadoOperativo=ELIMINADO") return respuestaListado(eliminadas);
    throw new Error(`Solicitud inesperada: ${path}`);
  });

  render(<MemoryRouter><Inmobiliarias /></MemoryRouter>);
  expect(await screen.findByText("Agencia Operativa")).toBeInTheDocument();
  await user.type(screen.getByRole("searchbox", { name: "Buscar" }), "norte");
  expect(await screen.findByText("No hay datos para mostrar.")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /Filtros/ }));
  const filtros = within(screen.getByRole("dialog", { name: "Filtros" }));
  await user.click(filtros.getByRole("button", { name: "Eliminadas" }));
  await user.click(filtros.getByRole("button", { name: "Aplicar filtros" }));
  expect(await screen.findByText("Página 1 de 2")).toBeInTheDocument();
  const buscar = screen.getByRole("searchbox", { name: "Buscar" });
  expect(buscar).toHaveValue("norte");
  expect(screen.queryByText("Agencia Operativa")).not.toBeInTheDocument();
  expect(screen.queryByText("Agencia Sur 1")).not.toBeInTheDocument();
  expect(screen.queryByText("Agencia Norte 26")).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /Siguiente/ }));
  expect(screen.getByText("Página 2 de 2")).toBeInTheDocument();
  expect(screen.getByText("Agencia Norte 26")).toBeInTheDocument();

  await user.type(buscar, " 1");
  expect(await screen.findByText("Página 1 de 1")).toBeInTheDocument();
  expect(screen.getByText("Agencia Norte 1")).toBeInTheDocument();

  await user.clear(buscar);
  await user.type(buscar, "sin coincidencias");
  expect(await screen.findByText("No hay datos para mostrar.")).toBeInTheDocument();
  expect(http).toHaveBeenCalledTimes(2);
});
