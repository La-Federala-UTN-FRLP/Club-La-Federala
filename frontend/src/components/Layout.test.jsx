// Punto C2 del issue #411: al no poder eliminar un lote, el usuario tiene que ver la causa que
// manda el backend, no un genérico.
//
// La cadena ya estaba bien de la mitad para atrás: lote.service.ts devuelve un 409 con el detalle
// ("...tiene operaciones o asociaciones registradas (ventas, reservas, prioridades...)") y el
// cliente lo preserva (src/lib/api/lotes.js L163, `throw new Error(json?.message || ...)`). Lo que
// faltaba era el final: este consumidor descartaba el error con un `catch` sin binding y mostraba
// un texto fijo. Ahora usa `err?.message` y deja el genérico solo de fallback.
//
// Se eligió Layout y no Dashboard porque acá el borrado se dispara con menos andamiaje: el hijo
// del Outlet recibe `abrirModalEliminar` por contexto y el ModalGestionLote en modo "borrar" llama
// directo a onDelete, sin el flujo de página del Dashboard. El criterio del catch es el mismo en
// los dos archivos.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useOutletContext } from "react-router-dom";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteLote } from "../lib/api/lotes";
import Layout from "./Layout";

const MENSAJE_BACKEND =
  "No se puede eliminar el lote porque tiene operaciones o asociaciones registradas " +
  "(ventas, reservas, prioridades, promociones, alquileres o archivos).";

// Un solo objeto de toast para todos los renders, para no reinstanciar funciones en cada uno.
const { toastEstable } = vi.hoisted(() => ({
  toastEstable: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("../app/providers/ToastProvider", () => ({
  useToast: () => toastEstable,
}));

vi.mock("../app/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { id: 1, email: "a@b.c", rol: "ADMIN" }, loading: false }),
}));

vi.mock("../lib/api/lotes", async (importOriginal) => ({
  ...(await importOriginal()),
  getAllLotes: vi.fn(async () => ({ data: [] })),
  deleteLote: vi.fn(),
}));

/** Hijo del Outlet que solo abre el modal de borrado del lote 7. */
function HijoDePrueba() {
  const { abrirModalEliminar } = useOutletContext();
  return (
    <button type="button" onClick={() => abrirModalEliminar({ id: 7 })}>
      Abrir borrado
    </button>
  );
}

const renderLayout = () =>
  render(
    <MemoryRouter initialEntries={["/lotes"]}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/lotes" element={<HijoDePrueba />} />
        </Route>
      </Routes>
    </MemoryRouter>
  );

/** Abre el modal de borrado y confirma: eso llama a eliminarLote(7). */
const confirmarBorrado = async () => {
  const user = userEvent.setup();
  renderLayout();
  await user.click(screen.getByRole("button", { name: "Abrir borrado" }));
  await user.click(await screen.findByRole("button", { name: "Eliminar" }));
};

describe("Layout — error al eliminar un lote", () => {
  // jsdom no trae matchMedia y el <Offcanvas> de react-bootstrap (LoteSidePanel) lo usa.
  beforeAll(() => {
    if (typeof window.matchMedia !== "function") {
      window.matchMedia = (query) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      });
    }
  });

  beforeEach(() => {
    toastEstable.error.mockReset();
    toastEstable.success.mockReset();
    vi.mocked(deleteLote).mockReset();
  });

  it("muestra la causa que devuelve el backend", async () => {
    vi.mocked(deleteLote).mockRejectedValue(new Error(MENSAJE_BACKEND));

    await confirmarBorrado();

    await waitFor(() => expect(toastEstable.error).toHaveBeenCalledTimes(1));
    expect(toastEstable.error).toHaveBeenCalledWith(MENSAJE_BACKEND);
    expect(toastEstable.error.mock.calls[0][0]).toContain("ventas, reservas, prioridades");
    expect(toastEstable.success).not.toHaveBeenCalled();
  });

  it("si el error no trae mensaje, cae al genérico", async () => {
    vi.mocked(deleteLote).mockRejectedValue(new Error());

    await confirmarBorrado();

    await waitFor(() => expect(toastEstable.error).toHaveBeenCalledTimes(1));
    expect(toastEstable.error).toHaveBeenCalledWith("No pude eliminar el lote");
    expect(toastEstable.success).not.toHaveBeenCalled();
  });
});

// D4.3C.5: Mi cuenta es una página (/mi-cuenta). El modal anterior (User.jsx) ya no existe.
describe("Layout — Mi cuenta", () => {
  it("el menú de perfil lleva a la página, sin abrir un modal", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/lotes"]}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/lotes" element={<HijoDePrueba />} />
            <Route path="/mi-cuenta" element={<p>Página de Mi cuenta</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );
    await user.click(screen.getByRole("button", { name: /Perfil de/ }));
    await user.click(screen.getByRole("link", { name: /Mi cuenta/ }));
    expect(await screen.findByText("Página de Mi cuenta")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
