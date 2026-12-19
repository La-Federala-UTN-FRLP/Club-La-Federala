// Ficha de inmobiliaria: cuentas asociadas, a partir del listado administrativo real (sin endpoint propio).
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { listarUsuarios } from "../../../lib/api/usuarios";
import UsuariosAsociados from "./UsuariosAsociados";

vi.mock("../../../lib/api/usuarios");

const cuenta = (id, username, inmobiliariaId, estado = "ACTIVO") => ({
  id, username, email: `${id}@x.test`, role: "INMOBILIARIA", estado,
  inmobiliaria: { id: inmobiliariaId, nombre: `Inmo ${inmobiliariaId}`, estadoOperativo: "OPERATIVO" },
});

function Destino() {
  const { search } = useLocation();
  return <p>Usuarios {search}</p>;
}

const montar = () => render(
  <MemoryRouter initialEntries={["/inmobiliarias"]}>
    <Routes>
      <Route path="/inmobiliarias" element={<UsuariosAsociados inmobiliariaId={3} />} />
      <Route path="/usuarios" element={<Destino />} />
    </Routes>
  </MemoryRouter>,
);

afterEach(() => vi.clearAllMocks());

it("muestra solo las cuentas de la inmobiliaria, hasta cinco y cuántas más hay", async () => {
  listarUsuarios.mockResolvedValue([
    ...["Fede", "Ana", "Beto", "Caro", "Dani", "Eva"].map((n, i) => cuenta(i + 1, n, 3, i === 0 ? "PENDIENTE_ACTIVACION" : "ACTIVO")),
    cuenta(20, "De otra", 4),
  ]);
  montar();
  expect(await screen.findByRole("heading", { name: "Usuarios asociados (6)" })).toBeVisible();
  expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "AnaActivo", "BetoActivo", "CaroActivo", "DaniActivo", "EvaActivo", "y 1 más",
  ]);
  expect(screen.queryByText("De otra")).toBeNull();
  expect(listarUsuarios).toHaveBeenCalledTimes(1);
});

it("un error de carga queda en la sección, no se muestra como 0 usuarios y se puede reintentar", async () => {
  listarUsuarios.mockRejectedValueOnce(Object.assign(new Error("No se pudo conectar con el servidor."), { status: 0 }));
  listarUsuarios.mockResolvedValueOnce([cuenta(1, "Ana", 3)]);
  montar();
  expect(await screen.findByRole("alert")).toHaveTextContent("No se pudieron cargar los usuarios de esta inmobiliaria.");
  expect(screen.queryByText(/\(0\)/)).toBeNull();
  expect(screen.queryByText("Esta inmobiliaria todavía no tiene cuentas de acceso.")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByRole("heading", { name: "Usuarios asociados (1)" })).toBeVisible();
});

it("sin cuentas lo dice; Gestionar usuarios lleva a Usuarios filtrado por la inmobiliaria", async () => {
  listarUsuarios.mockResolvedValue([]);
  montar();
  expect(await screen.findByText("Esta inmobiliaria todavía no tiene cuentas de acceso.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Gestionar usuarios" }));
  expect(screen.getByText("Usuarios ?inmobiliariaId=3")).toBeVisible();
});
