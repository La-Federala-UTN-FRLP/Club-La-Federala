// Selector de moneda compartido por ventas por período y cuotas vencidas (#446): teclado y foco.
import { useState } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import SelectorMoneda from "./SelectorMoneda";

function Formulario({ onSubmit, onCambiar }) {
  const [moneda, setMoneda] = useState("USD");
  return (
    <form onSubmit={onSubmit}>
      <span id="etiqueta">Moneda</span>
      <SelectorMoneda
        valor={moneda}
        idEtiqueta="etiqueta"
        onCambiar={(m) => {
          onCambiar(m);
          setMoneda(m);
        }}
      />
      <button type="submit">Generar</button>
    </form>
  );
}

const usd = () => screen.getByRole("radio", { name: "USD" });
const ars = () => screen.getByRole("radio", { name: "ARS" });

describe("SelectorMoneda", () => {
  it("un solo tabstop; las flechas mueven la selección y el foco, y dan la vuelta", async () => {
    const onCambiar = vi.fn();
    const onSubmit = vi.fn((e) => e.preventDefault());
    render(<Formulario onSubmit={onSubmit} onCambiar={onCambiar} />);
    expect(screen.getByRole("radiogroup", { name: "Moneda" })).toBeInTheDocument();

    await userEvent.tab();
    expect(usd()).toHaveFocus();
    expect(usd()).toBeChecked();
    expect(ars()).toHaveAttribute("tabindex", "-1");

    const pasos = [
      ["{ArrowRight}", ars, usd],
      ["{ArrowRight}", usd, ars],
      ["{ArrowLeft}", ars, usd],
      ["{ArrowUp}", usd, ars],
      ["{ArrowDown}", ars, usd],
    ];
    for (const [tecla, activa, otra] of pasos) {
      await userEvent.keyboard(tecla);
      expect(activa()).toHaveFocus();
      expect(activa()).toBeChecked();
      expect(activa()).toHaveAttribute("tabindex", "0");
      expect(otra()).not.toBeChecked();
      expect(otra()).toHaveAttribute("tabindex", "-1");
    }
    expect(onCambiar.mock.calls.flat()).toEqual(["ARS", "USD", "ARS", "USD", "ARS"]);

    // El siguiente Tab sale del grupo en lugar de pasar por la otra opción.
    await userEvent.tab();
    expect(screen.getByRole("button", { name: "Generar" })).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("el clic elige la moneda sin enviar el formulario", async () => {
    const onCambiar = vi.fn();
    const onSubmit = vi.fn((e) => e.preventDefault());
    render(<Formulario onSubmit={onSubmit} onCambiar={onCambiar} />);
    await userEvent.click(ars());
    expect(onCambiar).toHaveBeenCalledExactlyOnceWith("ARS");
    expect(ars()).toBeChecked();
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
