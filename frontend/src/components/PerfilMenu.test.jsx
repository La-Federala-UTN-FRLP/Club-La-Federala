// Menú de perfil del encabezado: reemplaza a los botones sueltos de Mi Cuenta y Cerrar sesión sin cambiar
// lo que hacen. Cerrar sesión sigue siendo el LogoutButton de D4.2: si el backend falla, avisa.
import { render as renderBase, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import PerfilMenu from "./PerfilMenu";

const { logout, toast } = vi.hoisted(() => ({
  logout: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock("../app/providers/AuthProvider", () => ({ useAuth: () => ({ logout }) }));
vi.mock("../app/providers/ToastProvider", () => ({ useToast: () => toast }));

const USER = { id: 1, username: "Mariana Quiroga", email: "mquiroga@lafederala.test", role: "GESTOR" };

// Mi cuenta es un enlace a /mi-cuenta: el menú necesita un router.
const render = (ui) => renderBase(
  <MemoryRouter initialEntries={["/"]}>
    <Routes>
      <Route path="/" element={ui} />
      <Route path="/mi-cuenta" element={<p>Página de Mi cuenta</p>} />
    </Routes>
  </MemoryRouter>
);

describe("PerfilMenu", () => {
  beforeEach(() => vi.clearAllMocks());

  it("muestra las iniciales; nombre, email y rol solo al abrir el menú", async () => {
    render(<PerfilMenu user={USER} />);
    const toggle = screen.getByRole("button", { name: "Perfil de Mariana Quiroga" });
    expect(toggle).toHaveTextContent("MQ");
    expect(toggle).not.toHaveClass("btn");
    expect(screen.queryByText("Gestor")).toBeNull();
    await userEvent.click(toggle);
    expect(screen.getByText("Gestor")).toBeVisible();
    expect(screen.getByText(USER.email)).toBeVisible();
  });

  it("Mi cuenta lleva a la página /mi-cuenta", async () => {
    render(<PerfilMenu user={USER} />);
    await userEvent.click(screen.getByRole("button", { name: /Perfil de/ }));
    const enlace = screen.getByRole("link", { name: /Mi cuenta/ });
    expect(enlace).toHaveAttribute("href", "/mi-cuenta");
    expect(enlace).toHaveClass("hover-card__item");
    await userEvent.click(enlace);
    expect(await screen.findByText("Página de Mi cuenta")).toBeInTheDocument();
  });

  it("Cerrar sesión usa el logout de la sesión y avisa si el backend falla", async () => {
    logout.mockRejectedValueOnce(new Error("red"));
    render(<PerfilMenu user={USER} />);
    await userEvent.click(screen.getByRole("button", { name: /Perfil de/ }));
    await userEvent.click(screen.getByRole("button", { name: /Cerrar sesión/ }));
    expect(logout).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith("No se pudo cerrar la sesión: sigue abierta. Intentá de nuevo.");
  });

  it("se abre, se recorre con flechas y se cierra con el teclado", async () => {
    render(<PerfilMenu user={USER} />);
    const toggle = screen.getByRole("button", { name: /Perfil de/ });
    toggle.focus();
    await userEvent.keyboard("{Enter}");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("link", { name: /Mi cuenta/ })).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("button", { name: /Cerrar sesión/ })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });
});
