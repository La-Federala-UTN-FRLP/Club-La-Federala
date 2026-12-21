// AI-080 (revisión del PR #459): el filtro de seña tiene moneda. Los chips muestran la moneda sobre la que
// se aplica el rango; quitarlos y "Limpiar" restablecen la moneda y el rango.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FilterBarReservas from "./FilterBarReservas";
import { reservasChipsFrom } from "./utils/reservasChips";

const texto = (s) => String(s).replace(/\u00a0/g, " ");
const chips = () => [...document.querySelectorAll(".fb-chip")].map((c) => texto(c.textContent).trim());
const BASE = { estadoOperativo: "OPERATIVO", estado: [], inmobiliarias: [] };

// jsdom no trae ResizeObserver ni Element.scrollTo, que usa el modal de filtros (useModalSheet).
const scrollToOriginal = Element.prototype.scrollTo;
beforeAll(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollTo = () => {};
});
afterAll(() => {
  vi.unstubAllGlobals();
  Element.prototype.scrollTo = scrollToOriginal;
});

// Como en pages/Reservas.jsx: la búsqueda va por onSearchChange y no dispara onChange con el debounce.
const renderBarra = (value) => {
  const onChange = vi.fn();
  render(<FilterBarReservas value={{ ...BASE, ...value }} onChange={onChange} onSearchChange={vi.fn()} onClear={vi.fn()} userRole="ADMINISTRADOR" />);
  return onChange;
};

describe("chips de seña", () => {
  it("la moneda elegida tiene su chip y el rango se muestra en esa moneda", () => {
    const etiquetas = reservasChipsFrom({ monedaSena: "ARS", seña: { min: 100000, max: 2000000 } }).map((c) => texto(c.label));
    expect(etiquetas).toEqual(["Moneda de la seña: ARS", "Seña: $ 100.000,00 - $ 2.000.000,00 (ARS)"]);
  });

  it("sin moneda elegida, el rango dice que es en USD", () => {
    const etiquetas = reservasChipsFrom({ monedaSena: null, seña: { min: 500, max: null } }).map((c) => texto(c.label));
    expect(etiquetas).toEqual(["Seña: ≥ US$ 500,00 (USD)"]);
    expect(texto(reservasChipsFrom({ seña: { min: null, max: 800 } })[0].label)).toBe("Seña: ≤ US$ 800,00 (USD)");
  });

  it("sin filtro de seña no hay chips de seña", () => {
    expect(reservasChipsFrom({ monedaSena: null, seña: { min: null, max: null } })).toEqual([]);
  });
});

describe("FilterBarReservas", () => {
  // Revisión del PR #459: los límites del rango no se reinterpretan en otra moneda.
  it("quitar la moneda ARS reinicia el rango (la moneda efectiva pasa a USD) y conserva el resto de los filtros", async () => {
    const user = userEvent.setup();
    const onChange = renderBarra({ estado: ["ACTIVA"], monedaSena: "ARS", seña: { min: 100000, max: null } });
    expect(chips()).toEqual(["Estado: Activa", "Moneda de la seña: ARS", "Seña: ≥ $ 100.000,00 (ARS)"]);

    await user.click(screen.getByRole("button", { name: /Moneda de la seña: ARS/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ estado: ["ACTIVA"], monedaSena: null, seña: { min: null, max: null } }));
    expect(chips()).toEqual(["Estado: Activa"]);
  });

  it("quitar la moneda USD no cambia la moneda efectiva: el rango se conserva", async () => {
    const user = userEvent.setup();
    const onChange = renderBarra({ monedaSena: "USD", seña: { min: 100, max: 900 } });
    await user.click(screen.getByRole("button", { name: /Moneda de la seña: USD/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ monedaSena: null, seña: { min: 100, max: 900 } }));
    expect(chips()).toEqual(["Seña: US$ 100,00 - US$ 900,00 (USD)"]);
  });

  it("quitar el chip del rango deja la moneda", async () => {
    const user = userEvent.setup();
    const onChange = renderBarra({ monedaSena: "USD", seña: { min: 100, max: 900 } });
    await user.click(screen.getByRole("button", { name: /Seña: US\$\s100,00 - US\$\s900,00/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ monedaSena: "USD", seña: { min: null, max: null } }));
    expect(chips()).toEqual(["Moneda de la seña: USD"]);
  });

  it("Limpiar restablece la moneda y el rango", async () => {
    const user = userEvent.setup();
    const onChange = renderBarra({ monedaSena: "ARS", seña: { min: 100000, max: null } });
    await user.click(screen.getByRole("button", { name: "Limpiar" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ monedaSena: null, seña: { min: null, max: null } }));
    expect(chips()).toEqual([]);
  });

  it.each([
    ["de ARS a USD", "ARS", { min: 100000, max: 2000000 }, "USD", "USD"],
    ["de USD a ARS", "USD", { min: 100, max: 900 }, "ARS", "ARS"],
  ])("cambiar la moneda %s en el modal reinicia el rango, cambia la escala y conserva el resto", async (_caso, desde, rango, hacia, unidad) => {
    const user = userEvent.setup();
    const onChange = renderBarra({ estado: ["ACTIVA"], monedaSena: desde, seña: rango });
    await user.click(screen.getByRole("button", { name: /Filtros/ }));
    const dialogo = screen.getByRole("dialog", { name: "Filtros" });
    const seccion = (titulo) => within(dialogo).getByRole("heading", { name: titulo }).closest("section");
    await user.click(within(seccion("Moneda de la seña")).getByRole("button", { name: hacia }));

    // Escala de la moneda nueva y sin "Restablecer": el rango ya está vacío.
    expect(seccion("Seña").textContent).toContain(unidad);
    expect(within(seccion("Seña")).queryByRole("button", { name: "Restablecer" })).toBeNull();
    await user.click(within(dialogo).getByRole("button", { name: "Aplicar filtros" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ estado: ["ACTIVA"], monedaSena: hacia, seña: { min: null, max: null } }));
    expect(chips()).toEqual(["Estado: Activa", `Moneda de la seña: ${hacia}`]);
  });

  // Regresión: con el modal abierto la escala cambia y el control se remonta con los límites nuevos. Antes
  // conservaba el máximo de USD (20.000) y un mínimo de 1.000.000 ARS dejaba el rango en 1.000.000–1.000.000.
  it("elegir ARS en el modal y cargar el mínimo usa la escala ARS completa", async () => {
    const user = userEvent.setup();
    const onChange = renderBarra({});
    await user.click(screen.getByRole("button", { name: /Filtros/ }));
    const dialogo = screen.getByRole("dialog", { name: "Filtros" });
    const seccion = (titulo) => within(dialogo).getByRole("heading", { name: titulo }).closest("section");
    await user.click(within(seccion("Moneda de la seña")).getByRole("button", { name: "ARS" }));
    const [min, max] = seccion("Seña").querySelectorAll("input");
    expect(max.value).toBe("50000000");
    await user.clear(min);
    await user.type(min, "1000000{Enter}");
    await user.click(within(dialogo).getByRole("button", { name: "Aplicar filtros" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ monedaSena: "ARS", seña: { min: 1000000, max: 50000000 } }));
  });

  it("el modal ofrece la moneda con las opciones del sistema (sin select nativo) y la aplica", async () => {
    const user = userEvent.setup();
    const onChange = renderBarra({});
    await user.click(screen.getByRole("button", { name: /Filtros/ }));
    const dialogo = screen.getByRole("dialog", { name: "Filtros" });
    const seccion = within(dialogo).getByRole("heading", { name: "Moneda de la seña" }).closest("section");
    expect(seccion.querySelector("select")).toBeNull();
    await user.click(within(seccion).getByRole("button", { name: "ARS" }));
    expect(within(seccion).getByRole("button", { name: "ARS" })).toHaveAttribute("aria-pressed", "true");
    await user.click(within(dialogo).getByRole("button", { name: "Aplicar filtros" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ monedaSena: "ARS" }));
  });
});
