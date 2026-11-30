import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import AiButton from "./AiButton";
import FiltrosReporte from "./FiltrosReporte";

describe("AiButton", () => {
  it("muestra el texto, el ícono de destellos decorativo y el tono pedido", () => {
    render(<AiButton tono="oscuro">Generar resumen</AiButton>);

    const boton = screen.getByRole("button", { name: "Generar resumen" });
    expect(boton).toBeEnabled();
    expect(boton).toHaveAttribute("type", "button");
    expect(boton).toHaveClass("ai-boton", "ai-boton--oscuro");
    // El ícono lucide (Sparkles) está, pero oculto para lectores de pantalla.
    const icono = boton.querySelector("svg.ai-boton__icono");
    expect(icono).not.toBeNull();
    expect(icono).toHaveAttribute("aria-hidden", "true");
  });

  it("dispara onClick y pasa atributos como aria-pressed", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <AiButton aria-pressed={true} onClick={onClick}>
        Ocultar resumen
      </AiButton>
    );

    const boton = screen.getByRole("button", { name: "Ocultar resumen" });
    expect(boton).toHaveAttribute("aria-pressed", "true");
    await user.click(boton);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("cargando: muestra 'Generando…' con spinner, queda deshabilitado y aria-busy", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <AiButton cargando onClick={onClick}>
        Generar resumen
      </AiButton>
    );

    const boton = screen.getByRole("button", { name: "Generando…" });
    expect(boton).toBeDisabled();
    expect(boton).toHaveAttribute("aria-busy", "true");
    expect(boton.querySelector(".ai-boton__spinner")).not.toBeNull();
    expect(boton.querySelector("svg.ai-boton__icono")).toBeNull();
    await user.click(boton);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("disabled sin carga: deshabilitado, con su texto y sin aria-busy", () => {
    render(<AiButton disabled>Generar resumen</AiButton>);

    const boton = screen.getByRole("button", { name: "Generar resumen" });
    expect(boton).toBeDisabled();
    expect(boton).not.toHaveAttribute("aria-busy");
  });
});

describe("FiltrosReporte variante='ai' (botón Generar resumen)", () => {
  const renderFiltros = (props) =>
    render(
      <FiltrosReporte onGenerar={() => {}} textoBoton="Generar resumen" {...props}>
        <input aria-label="campo" />
      </FiltrosReporte>
    );

  it("dibuja el botón de submit como AiButton", async () => {
    const user = userEvent.setup();
    const onGenerar = vi.fn();
    renderFiltros({ variante: "ai", onGenerar });

    const boton = screen.getByRole("button", { name: "Generar resumen" });
    expect(boton).toHaveClass("ai-boton", "ai-boton--oscuro");
    expect(boton).toHaveAttribute("type", "submit");
    await user.click(boton);
    expect(onGenerar).toHaveBeenCalledTimes(1);
  });

  it("mientras carga muestra 'Generando…' y no se puede volver a enviar", () => {
    renderFiltros({ variante: "ai", cargando: true });

    const boton = screen.getByRole("button", { name: "Generando…" });
    expect(boton).toBeDisabled();
  });

  it("sin variante sigue siendo el botón primario de siempre", () => {
    renderFiltros({ cargando: true });

    const boton = screen.getByRole("button", { name: "Generar resumen" });
    expect(boton).toHaveClass("btn", "btn-primary");
    expect(boton).not.toHaveClass("ai-boton");
    expect(boton).toBeDisabled();
  });
});
