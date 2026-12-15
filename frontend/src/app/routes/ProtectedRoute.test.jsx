// Regresión del punto B del issue #411: el "Atrás" del navegador tras cerrar sesión no deja ver
// una vista protegida.
//
// Por qué no lo es: el logout de AuthProvider (src/app/providers/AuthProvider.jsx L64-69) hace las
// tres cosas juntas — borra los tokens (clearTokens), borra el user persistido y pone
// setUser(null), y navega a /login con replace. Y el guard de acá (ProtectedRoute.jsx L19-21) no
// decide una sola vez: es un componente, así que se vuelve a evaluar en cada navegación y en cada
// cambio del contexto de auth. Si no hay user, devuelve <Navigate to="/login" replace /> y el
// <Outlet /> nunca se monta. Todas las rutas privadas cuelgan de este guard (src/App.jsx L31-95),
// así que volver atrás a cualquiera de ellas vuelve a pasar por esta evaluación sin user.
//
// Este test fija las dos mitades: sin sesión el contenido protegido no se renderiza, y pasar de
// "con sesión" a "sin sesión" lo saca de pantalla y redirige, sin dejarlo visible en el medio.
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAuth } from "../providers/AuthProvider";
import ProtectedRoute from "./ProtectedRoute";

vi.mock("../providers/AuthProvider", () => ({
  useAuth: vi.fn(),
}));

const CONTENIDO = "Contenido privado";
const LOGIN = "Pantalla de login";

/** Monta /privado detrás del guard, con /login como destino de la redirección. */
const renderEnRutaPrivada = () =>
  render(
    <MemoryRouter initialEntries={["/privado"]}>
      <Routes>
        <Route path="/login" element={<div>{LOGIN}</div>} />
        <Route element={<ProtectedRoute />}>
          <Route path="/privado" element={<div>{CONTENIDO}</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );

describe("ProtectedRoute", () => {
  beforeEach(() => {
    vi.mocked(useAuth).mockReset();
  });

  it("sin sesión no renderiza el contenido protegido y manda a /login", () => {
    vi.mocked(useAuth).mockReturnValue({ user: null, loading: false });

    renderEnRutaPrivada();

    expect(screen.getByText(LOGIN)).toBeInTheDocument();
    expect(screen.queryByText(CONTENIDO)).not.toBeInTheDocument();
  });

  it("al perder la sesión saca el contenido protegido de pantalla", () => {
    // Con sesión: el <Outlet /> se monta y el contenido se ve.
    vi.mocked(useAuth).mockReturnValue({ user: { id: 1, email: "a@b.c" }, loading: false });

    const { rerender } = renderEnRutaPrivada();
    expect(screen.getByText(CONTENIDO)).toBeInTheDocument();
    expect(screen.queryByText(LOGIN)).not.toBeInTheDocument();

    // Esto es lo que deja el logout: mismo árbol, misma URL, pero sin user en el contexto.
    vi.mocked(useAuth).mockReturnValue({ user: null, loading: false });
    rerender(
      <MemoryRouter initialEntries={["/privado"]}>
        <Routes>
          <Route path="/login" element={<div>{LOGIN}</div>} />
          <Route element={<ProtectedRoute />}>
            <Route path="/privado" element={<div>{CONTENIDO}</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText(LOGIN)).toBeInTheDocument();
    expect(screen.queryByText(CONTENIDO)).not.toBeInTheDocument();
  });

  it("mientras carga la sesión tampoco muestra el contenido protegido", () => {
    // El estado intermedio importa: si pintara el <Outlet /> mientras resuelve, se vería la vista
    // privada por un instante antes de redirigir.
    vi.mocked(useAuth).mockReturnValue({ user: null, loading: true });

    renderEnRutaPrivada();

    expect(screen.queryByText(CONTENIDO)).not.toBeInTheDocument();
    expect(screen.queryByText(LOGIN)).not.toBeInTheDocument();
  });
});
