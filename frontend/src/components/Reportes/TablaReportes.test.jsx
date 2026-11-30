import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import TablaReportes from "./TablaReportes";

const columnas = [
  { clave: "id", titulo: "ID" },
  { clave: "nombre", titulo: "Nombre" },
];

const armarFilas = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: i + 1, nombre: `Fila ${i + 1}` }));

/** Filas del cuerpo de la tabla (sin la de encabezado). */
const filasVisibles = (container) => container.querySelectorAll(".tl-tbody .tl-tr");

const renderTabla = (props) =>
  render(
    <TablaReportes
      columnas={columnas}
      gridTemplate="1fr 1fr"
      filaKey={(f) => f.id}
      {...props}
    />
  );

describe("TablaReportes con paginación", () => {
  it("muestra 25 filas por defecto y el rango 'Mostrando X–Y de N'", () => {
    const { container } = renderTabla({ filas: armarFilas(300) });

    expect(filasVisibles(container)).toHaveLength(25);
    expect(screen.getByText("Mostrando 1–25 de 300")).toBeInTheDocument();
    expect(screen.getByText("Página 1 de 12")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Anterior/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Siguiente/ })).toBeEnabled();
  });

  it("ofrece 10, 25 y 50 filas por página, con 25 elegido", () => {
    renderTabla({ filas: armarFilas(300) });

    const selector = screen.getByLabelText("Filas por página");
    expect(selector).toHaveValue("25");
    const opciones = within(selector)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(opciones).toEqual(["10", "25", "50"]);
  });

  it("avanza y retrocede de página", async () => {
    const user = userEvent.setup();
    const { container } = renderTabla({ filas: armarFilas(300) });

    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    expect(screen.getByText("Mostrando 26–50 de 300")).toBeInTheDocument();
    expect(filasVisibles(container)[0]).toHaveTextContent("Fila 26");

    await user.click(screen.getByRole("button", { name: /Anterior/ }));
    expect(screen.getByText("Mostrando 1–25 de 300")).toBeInTheDocument();
  });

  it("cambiar el tamaño de página vuelve a la página 1", async () => {
    const user = userEvent.setup();
    const { container } = renderTabla({ filas: armarFilas(300) });

    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    await user.selectOptions(screen.getByLabelText("Filas por página"), "50");

    expect(filasVisibles(container)).toHaveLength(50);
    expect(screen.getByText("Mostrando 1–50 de 300")).toBeInTheDocument();
    expect(screen.getByText("Página 1 de 6")).toBeInTheDocument();
  });

  it("en la última página muestra el tramo final y deshabilita Siguiente", async () => {
    const user = userEvent.setup();
    const { container } = renderTabla({ filas: armarFilas(57) });

    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    await user.click(screen.getByRole("button", { name: /Siguiente/ }));

    expect(filasVisibles(container)).toHaveLength(7);
    expect(screen.getByText("Mostrando 51–57 de 57")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Siguiente/ })).toBeDisabled();
  });

  it("vuelve a la página 1 cuando cambia la clave de reinicio (nuevo Generar)", async () => {
    const user = userEvent.setup();
    const filas = armarFilas(300);
    const { rerender } = renderTabla({ filas, claveReinicio: { consulta: 1 } });

    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    expect(screen.getByText("Mostrando 51–75 de 300")).toBeInTheDocument();

    // Mismas filas, consulta regenerada: `datos` es un objeto nuevo.
    rerender(
      <TablaReportes
        columnas={columnas}
        gridTemplate="1fr 1fr"
        filaKey={(f) => f.id}
        filas={filas}
        claveReinicio={{ consulta: 2 }}
      />
    );
    expect(screen.getByText("Mostrando 1–25 de 300")).toBeInTheDocument();
  });

  it("mantiene la página mientras la clave de reinicio no cambia", async () => {
    const user = userEvent.setup();
    const filas = armarFilas(300);
    const clave = { consulta: 1 };
    const { rerender } = renderTabla({ filas, claveReinicio: clave });

    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    rerender(
      <TablaReportes
        columnas={columnas}
        gridTemplate="1fr 1fr"
        filaKey={(f) => f.id}
        filas={filas}
        claveReinicio={clave}
      />
    );
    expect(screen.getByText("Mostrando 26–50 de 300")).toBeInTheDocument();
  });

  it("sin filas muestra el texto de vacío y no la paginación", () => {
    renderTabla({ filas: [], vacio: "Sin datos" });

    expect(screen.getByText("Sin datos")).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: /Paginación/ })).not.toBeInTheDocument();
  });

  it("con paginada={false} dibuja todas las filas", () => {
    const { container } = renderTabla({ filas: armarFilas(40), paginada: false });

    expect(filasVisibles(container)).toHaveLength(40);
    expect(screen.queryByText(/Mostrando/)).not.toBeInTheDocument();
  });
});
