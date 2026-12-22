// Mi cuenta: composición, identidad y navegación entre secciones (?seccion=).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { listarSesiones } from "../lib/api/cuenta";
import MiCuenta from "./MiCuenta";

vi.mock("../app/providers/ToastProvider", () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));
vi.mock("../lib/api/cuenta", () => ({
  actualizarPerfil: vi.fn(),
  cambiarPassword: vi.fn(),
  listarSesiones: vi.fn(async () => []),
  revocarSesion: vi.fn(),
  revocarOtrasSesiones: vi.fn(),
}));

const USUARIO = {
  id: 3, username: "Guadalupe Etcheverry Larrañaga", email: "guadalupe@inmobiliaria.test", role: "INMOBILIARIA",
  createdAt: "2025-11-18T12:00:00.000Z", inmobiliariaId: 7, inmobiliariaNombre: "Inmobiliaria del Oeste",
};
vi.mock("../app/providers/AuthProvider", () => ({
  useAuth: () => ({ user: USUARIO, refresh: vi.fn(), profileChanged: vi.fn(), passwordChanged: vi.fn() }),
}));

function Ubicacion() {
  return <output aria-label="ubicación">{useLocation().search}</output>;
}
const montar = (ruta = "/mi-cuenta") => render(
  <MemoryRouter initialEntries={[ruta]}>
    <Routes>
      <Route path="/mi-cuenta" element={<><MiCuenta /><Ubicacion /></>} />
    </Routes>
  </MemoryRouter>,
);

describe("Mi cuenta", () => {
  beforeEach(() => vi.clearAllMocks());

  it("muestra la identidad y abre Mi perfil por defecto", () => {
    montar();
    expect(screen.getByRole("heading", { level: 1, name: "Mi cuenta" })).toBeVisible();
    const identidad = screen.getByRole("region", { name: "Tu cuenta" });
    expect(identidad).toHaveTextContent("GE");
    expect(identidad).toHaveTextContent("Inmobiliaria · Inmobiliaria del Oeste");
    expect(screen.getByRole("tab", { name: "Mi perfil" })).toHaveAttribute("aria-selected", "true");
    // Las sesiones se piden recién al abrir su sección.
    expect(listarSesiones).not.toHaveBeenCalled();
  });

  it("la sección va en la URL: se puede enlazar y se actualiza al elegir otra", async () => {
    montar("/mi-cuenta?seccion=sesiones");
    expect(screen.getByRole("tab", { name: "Sesiones" })).toHaveAttribute("aria-selected", "true");
    expect(listarSesiones).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("tab", { name: "Seguridad" }));
    expect(screen.getByLabelText("ubicación")).toHaveTextContent("?seccion=seguridad");
    expect(screen.getByLabelText("Contraseña actual")).toBeVisible();
    await userEvent.click(screen.getByRole("tab", { name: "Mi perfil" }));
    expect(screen.getByLabelText("ubicación")).toBeEmptyDOMElement();
  });

  it("una sección desconocida abre Mi perfil", () => {
    montar("/mi-cuenta?seccion=otra");
    expect(screen.getByRole("tab", { name: "Mi perfil" })).toHaveAttribute("aria-selected", "true");
  });

  it("las flechas recorren las pestañas y mueven el foco", async () => {
    montar();
    screen.getByRole("tab", { name: "Mi perfil" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(screen.getByRole("tab", { name: "Seguridad" })).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Seguridad" })).toHaveAttribute("aria-selected", "true");
  });
});
