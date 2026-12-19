// Generación de enlaces y alta de cuentas: la acción va en el footer; la credencial vive solo mientras el
// diálogo está abierto; Copiar solo confirma lo que confirmó el portapapeles.
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import EnlaceAccesoDialog from "./EnlaceAccesoDialog";
import UsuarioCrearCard from "./UsuarioCrearCard";

const TOKEN_1 = "A".repeat(43);
const TOKEN_2 = "B".repeat(43);
const USUARIO = {
  id: 7, username: "Lucía Benítez", email: "lbenitez@lafederala.test", role: "TECNICO",
  estado: "PENDIENTE_ACTIVACION", inmobiliaria: null,
};
const enlace = (token = TOKEN_1) => ({ tipo: "ACTIVACION", token, expiresAt: "2026-12-19T15:05:00" });

function diferido() {
  let resolve, reject;
  const promise = new Promise((ok, mal) => { resolve = ok; reject = mal; });
  return { promise, resolve, reject };
}

const footer = () => document.querySelector(".c-footer, .cclf-footer");
const botonesFooter = () => within(footer()).getAllByRole("button").map((b) => b.textContent.trim());
const campoDelEnlace = () => document.querySelector("#usr-enlace-url");
const valorDelEnlace = () => campoDelEnlace()?.value;

afterEach(() => vi.unstubAllGlobals());

describe("EnlaceAccesoDialog", () => {
  it("genera desde el footer, reintenta tras un error y termina con Listo", async () => {
    const pendiente = diferido();
    const emitir = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error("La inmobiliaria de la cuenta está dada de baja"), { status: 409 }))
      .mockReturnValueOnce(pendiente.promise);
    render(<EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={emitir} onClose={() => {}} />);

    const dialogo = screen.getByRole("dialog");
    expect(within(dialogo).getByText("Técnico")).toBeVisible();
    expect(within(dialogo).getByText("Pendiente de activación")).toBeVisible();
    expect(botonesFooter()).toEqual(["Cancelar", "Generar enlace de activación"]);

    await userEvent.click(within(footer()).getByRole("button", { name: "Generar enlace de activación" }));
    expect(screen.getByRole("alert")).toHaveTextContent("La inmobiliaria de la cuenta está dada de baja");
    await userEvent.click(within(footer()).getByRole("button", { name: "Reintentar" }));
    expect(within(footer()).getByRole("button", { name: "Generando…" })).toBeDisabled();
    expect(within(footer()).getByRole("button", { name: "Cancelar" })).toBeDisabled();

    await act(async () => pendiente.resolve(enlace()));
    const copiar = await screen.findByRole("button", { name: /Copiar enlace/ });
    expect(copiar).toHaveClass("tl-btn", "tl-btn--soft");
    expect(copiar).not.toHaveClass("btn-primary");
    expect(botonesFooter()).toEqual(["Listo"]);
    expect(valorDelEnlace()).toBe(`${window.location.origin}/activar#token=${TOKEN_1}`);
    // El vencimiento es el del backend, sin una vigencia calculada acá.
    expect(screen.getByText("19/12/2026, 03:05 p. m.").closest("p")).not.toHaveTextContent("desde ahora");
  });

  it("un doble clic emite una sola vez", async () => {
    const pendiente = diferido();
    const emitir = vi.fn(() => pendiente.promise);
    render(<EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={emitir} onClose={() => {}} />);
    const generar = within(footer()).getByRole("button", { name: "Generar enlace de activación" });
    await userEvent.dblClick(generar);
    expect(emitir).toHaveBeenCalledTimes(1);
  });

  it("regenerar descarta el enlace anterior antes de mostrar el nuevo", async () => {
    const segunda = diferido();
    const emitir = vi.fn().mockResolvedValueOnce(enlace(TOKEN_1)).mockReturnValueOnce(segunda.promise);
    render(<EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={emitir} onClose={() => {}} />);
    await userEvent.click(within(footer()).getByRole("button", { name: /Generar enlace/ }));
    expect(valorDelEnlace()).toContain(TOKEN_1);

    await userEvent.click(screen.getByRole("button", { name: "Generar uno nuevo" }));
    expect(valorDelEnlace()).toBeUndefined();
    expect(document.body.innerHTML).not.toContain(TOKEN_1);
    await act(async () => segunda.resolve(enlace(TOKEN_2)));
    expect(valorDelEnlace()).toContain(TOKEN_2);
  });

  it("al cerrar no queda la credencial, y una respuesta tardía no la muestra", async () => {
    const tardia = diferido();
    const { unmount } = render(<EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={() => tardia.promise} onClose={() => {}} />);
    await userEvent.click(within(footer()).getByRole("button", { name: /Generar enlace/ }));
    unmount();
    await act(async () => tardia.resolve(enlace()));
    expect(document.body.innerHTML).not.toContain(TOKEN_1);
  });

  it("una sesión que cambió (AbortError) no deja credencial ni error", async () => {
    const emitir = vi.fn().mockRejectedValue(new DOMException("La sesión cambió", "AbortError"));
    render(<EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={emitir} onClose={() => {}} />);
    await userEvent.click(within(footer()).getByRole("button", { name: /Generar enlace/ }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /Copiar/ })).toBeNull();
  });

  it("Copiado solo si el portapapeles lo confirma", async () => {
    const writeText = vi.fn().mockResolvedValue();
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={async () => enlace()} onClose={() => {}} />);
    await userEvent.click(within(footer()).getByRole("button", { name: /Generar enlace/ }));
    await userEvent.click(screen.getByRole("button", { name: /Copiar enlace/ }));
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/activar#token=${TOKEN_1}`);
    expect(screen.getByRole("button", { name: /Copiado/ })).toBeVisible();
  });

  it.each([
    ["el portapapeles rechaza", { clipboard: { writeText: () => Promise.reject(new Error("NotAllowedError")) } }],
    ["no hay Clipboard API", { clipboard: undefined }],
  ])("si %s, no dice Copiado y deja el enlace seleccionado", async (_caso, extra) => {
    vi.stubGlobal("navigator", { ...navigator, ...extra });
    render(<EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={async () => enlace()} onClose={() => {}} />);
    await userEvent.click(within(footer()).getByRole("button", { name: /Generar enlace/ }));
    await userEvent.click(screen.getByRole("button", { name: /Copiar enlace/ }));
    expect(screen.queryByRole("button", { name: /Copiado/ })).toBeNull();
    expect(screen.getByText(/No se pudo copiar automáticamente/)).toBeVisible();
    const campo = campoDelEnlace();
    expect(campo).toHaveAccessibleName(/Enlace de activación para Lucía Benítez/);
    expect(campo).toHaveFocus();
    expect([campo.selectionStart, campo.selectionEnd]).toEqual([0, campo.value.length]);
  });

  it("Tab no saca el foco del diálogo, y Escape lo cierra", async () => {
    const onClose = vi.fn();
    render(
      <>
        <button type="button">Atrás del diálogo</button>
        <EnlaceAccesoDialog usuario={USUARIO} tipo="ACTIVACION" emitir={vi.fn()} onClose={onClose} />
      </>,
    );
    const dialogo = screen.getByRole("dialog");
    for (let i = 0; i < 5; i++) {
      await userEvent.tab();
      expect(dialogo.contains(document.activeElement)).toBe(true);
    }
    await userEvent.tab({ shift: true });
    expect(dialogo.contains(document.activeElement)).toBe(true);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});

describe("UsuarioCrearCard", () => {
  const llenar = async () => {
    await userEvent.type(screen.getByLabelText("Nombre"), USUARIO.username);
    await userEvent.type(screen.getByLabelText("Email"), USUARIO.email);
  };
  const montar = (props) => render(
    <UsuarioCrearCard roles={["TECNICO"]} inmobiliarias={[]} crear={vi.fn()} emitir={vi.fn()} onClose={() => {}} onRevisar={() => {}} {...props} />,
  );

  it("muestra el resumen compacto y, si falla el enlace, reintenta solo el enlace sin crear otra cuenta", async () => {
    const crear = vi.fn(async (body) => ({ ...USUARIO, username: body.username, email: body.email }));
    const emitir = vi.fn().mockRejectedValueOnce(new Error("Sin conexión.")).mockResolvedValueOnce(enlace());
    montar({ crear, emitir });
    await llenar();
    await userEvent.click(screen.getByRole("button", { name: "Crear usuario" }));

    await screen.findByText("La cuenta se creó correctamente.");
    expect(crear).toHaveBeenCalledWith({ username: USUARIO.username, email: USUARIO.email, rol: "TECNICO", inmobiliariaId: null });
    expect(document.querySelector(".usr-destino")).toHaveTextContent(USUARIO.email);
    expect(document.querySelectorAll(".field-row")).toHaveLength(0);
    expect(botonesFooter()).toEqual(["Cerrar", "Generar enlace de activación"]);

    await userEvent.click(within(footer()).getByRole("button", { name: "Generar enlace de activación" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Sin conexión.");
    await userEvent.click(within(footer()).getByRole("button", { name: "Reintentar" }));
    expect(await screen.findByRole("button", { name: /Copiar enlace/ })).toHaveClass("tl-btn--soft");
    expect(botonesFooter()).toEqual(["Listo"]);
    expect(crear).toHaveBeenCalledTimes(1);
  });

  it("un error del backend deja el formulario con lo que se escribió", async () => {
    const crear = vi.fn().mockRejectedValue(Object.assign(new Error("Email ya registrado"), { status: 409 }));
    montar({ crear });
    await llenar();
    await userEvent.click(screen.getByRole("button", { name: "Crear usuario" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email ya registrado");
    expect(screen.getByLabelText("Email")).toHaveValue(USUARIO.email);
    expect(screen.getByRole("button", { name: "Crear usuario" })).toBeEnabled();
  });

  it("marca en el campo el error de validación del backend", async () => {
    const crear = vi.fn().mockRejectedValue(Object.assign(new Error("El correo electrónico no es válido"), { status: 400, campos: { email: "El correo electrónico no es válido" } }));
    montar({ crear });
    await llenar();
    await userEvent.click(screen.getByRole("button", { name: "Crear usuario" }));
    expect(await screen.findByLabelText("Email")).toHaveAttribute("aria-invalid", "true");
  });

  it("un 2xx ilegible no informa el alta ni genera un enlace: primero se revisa el listado", async () => {
    const crear = vi.fn().mockRejectedValue(Object.assign(new Error("No se pudo confirmar si la cuenta se creó. Revisá el listado antes de volver a intentarlo."), { status: 201, resultadoIncierto: true }));
    const emitir = vi.fn();
    const onRevisar = vi.fn();
    montar({ crear, emitir, onRevisar });
    await llenar();
    await userEvent.click(screen.getByRole("button", { name: "Crear usuario" }));
    expect(await screen.findByText(/No se pudo confirmar si la cuenta se creó/)).toBeVisible();
    expect(screen.queryByText("La cuenta se creó correctamente.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Crear usuario" })).toBeNull();
    expect(emitir).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Revisar el listado" }));
    expect(onRevisar).toHaveBeenCalled();
  });

  it("sin respuesta no se puede reintentar el alta: primero se revisa el listado", async () => {
    const crear = vi.fn().mockRejectedValue(Object.assign(new Error("No se pudo conectar"), { status: 0, sinRespuesta: true }));
    const onRevisar = vi.fn();
    montar({ crear, onRevisar });
    await llenar();
    await userEvent.click(screen.getByRole("button", { name: "Crear usuario" }));
    expect(await screen.findByText(/la cuenta pudo haberse creado o no/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Crear usuario" })).toBeNull();
    await userEvent.keyboard("{Enter}");
    expect(crear).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole("button", { name: "Revisar el listado" }));
    expect(onRevisar).toHaveBeenCalled();
  });

  it("un doble envío crea una sola vez", async () => {
    const pendiente = diferido();
    const crear = vi.fn(() => pendiente.promise);
    montar({ crear });
    await llenar();
    const boton = screen.getByRole("button", { name: "Crear usuario" });
    await userEvent.dblClick(boton);
    await act(async () => pendiente.resolve({ ...USUARIO }));
    expect(crear).toHaveBeenCalledTimes(1);
  });

  it("la inmobiliaria es obligatoria para el rol INMOBILIARIA", async () => {
    const crear = vi.fn();
    montar({ crear, roles: ["INMOBILIARIA"], inmobiliarias: [{ id: 3, nombre: "Norte", estado: "OPERATIVO" }] });
    await llenar();
    await userEvent.click(screen.getByRole("button", { name: "Crear usuario" }));
    expect(await screen.findByText("Elegí la inmobiliaria de la cuenta")).toBeVisible();
    expect(crear).not.toHaveBeenCalled();
  });
});
