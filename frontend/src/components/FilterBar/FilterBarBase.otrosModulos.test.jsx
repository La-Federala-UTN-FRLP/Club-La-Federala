// Revisión del PR #459: `resetsOnChange` y la escala de rangos que depende del formulario son opcionales en
// FilterBarBase. Los módulos que no los declaran conservan su comportamiento: elegir una opción, quitar un
// chip o cambiar de opción no reinicia otros filtros, y un rango de escala fija no se remonta.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FilterBarVentas from "./FilterBarVentas";
import FilterBarLotes from "./FilterBarLotes";

const texto = (s) => String(s).replace(/\u00a0/g, " ");
const chips = () => [...document.querySelectorAll(".fb-chip")].map((c) => texto(c.textContent).trim());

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

const abrirModal = async (user) => {
  await user.click(screen.getByRole("button", { name: /Filtros/ }));
  const dialogo = screen.getByRole("dialog", { name: "Filtros" });
  return { dialogo, seccion: (titulo) => within(dialogo).getByRole("heading", { name: titulo }).closest("section") };
};

describe("FilterBarVentas (sin resetsOnChange)", () => {
  const renderVentas = (value) => {
    const onChange = vi.fn();
    render(
      <FilterBarVentas
        value={{ visibilidad: "OPERATIVO", estado: [], tipoPago: [], inmobiliarias: [], monedas: [], ...value }}
        onChange={onChange} onSearchChange={vi.fn()} onClear={vi.fn()} userRole="ADMINISTRADOR"
      />
    );
    return onChange;
  };

  // El reinicio del rango de monto al cambiar la moneda en Ventas quedó registrado aparte: hoy se conserva.
  it("quitar el chip de moneda deja el rango de monto y los demás filtros como estaban", async () => {
    const user = userEvent.setup();
    const onChange = renderVentas({ estado: ["INICIADA"], monedas: ["ARS"], monto: { min: 100000, max: null } });
    await user.click(screen.getByRole("button", { name: /Moneda: ARS/ }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      estado: ["INICIADA"], monedas: [], monto: { min: 100000, max: null },
    }));
  });

  it("elegir una moneda en el modal no reinicia el monto cargado", async () => {
    const user = userEvent.setup();
    const onChange = renderVentas({ monto: { min: 500, max: null } });
    const { dialogo, seccion } = await abrirModal(user);
    await user.click(within(seccion("Moneda")).getByRole("button", { name: "USD" }));
    await user.click(within(dialogo).getByRole("button", { name: "Aplicar filtros" }));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ monedas: ["USD"], monto: { min: 500, max: null } }));
  });
});

describe("FilterBarLotes (rangos de escala fija)", () => {
  it("cambiar opciones únicas no reinicia ni remonta el rango de precio", async () => {
    const user = userEvent.setup();
    const onParamsChange = vi.fn();
    render(<FilterBarLotes userRole="ADMINISTRADOR" onParamsChange={onParamsChange} onSearchChange={vi.fn()} />);
    const { dialogo, seccion } = await abrirModal(user);

    const [min] = seccion("Precio").querySelectorAll("input");
    await user.clear(min);
    await user.type(min, "1000{Enter}");
    const control = seccion("Precio").querySelector(".noUi-target");
    await user.click(within(seccion("Ocupación")).getByRole("button", { name: "Alquilado" }));
    await user.click(within(seccion("Ocupación")).getByRole("button", { name: "No alquilado" }));
    await user.click(within(seccion("Tipo")).getByRole("button", { name: "Lote Venta" }));

    // Mismo slider (sin remontar) y el mínimo sigue cargado.
    expect(seccion("Precio").querySelector(".noUi-target")).toBe(control);
    expect(seccion("Precio").querySelectorAll("input")[0].value).toBe("1000");
    await user.click(within(dialogo).getByRole("button", { name: "Aplicar filtros" }));
    await waitFor(() => expect(onParamsChange).toHaveBeenLastCalledWith(expect.objectContaining({
      ocupacion: "NO_ALQUILADO", tipo: "LOTE_VENTA", precio: expect.objectContaining({ min: 1000 }),
    })));
    expect(chips()).toEqual(expect.arrayContaining([expect.stringContaining("Precio")]));
  });
});
