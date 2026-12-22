// Seguridad: cambio de la propia contraseña. Valores ficticios: ninguna es una contraseña real.
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CuentaSeguridad from "./CuentaSeguridad";

const ACTUAL = "clave actual de prueba";
const NUEVA = "una frase nueva de prueba";
const error = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const incierto = () => error(0, "Sin conexión", { sinRespuesta: true, resultadoIncierto: true });

function montar({ cambiarPassword = vi.fn(async () => {}), verificarSesion = vi.fn(async () => {}) } = {}) {
  const onCambiada = vi.fn();
  render(<CuentaSeguridad cambiarPassword={cambiarPassword} verificarSesion={verificarSesion} onCambiada={onCambiada} />);
  return { cambiarPassword, verificarSesion, onCambiada };
}
const campo = (label) => screen.getByLabelText(label);
async function completar(actual = ACTUAL, nueva = NUEVA, confirmacion = nueva) {
  if (actual) await userEvent.type(campo("Contraseña actual"), actual);
  if (nueva) await userEvent.type(campo("Contraseña nueva"), nueva);
  if (confirmacion) await userEvent.type(campo("Repetí la contraseña nueva"), confirmacion);
}
const enviar = () => userEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

describe("Seguridad", () => {
  let guardados;
  beforeEach(() => {
    guardados = vi.spyOn(Storage.prototype, "setItem");
  });
  afterEach(() => {
    // Ninguna contraseña pasa por el almacenamiento del navegador.
    expect(guardados).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("autocompletado de contraseña actual y nueva, y un botón para mostrar cada una", async () => {
    montar();
    expect(campo("Contraseña actual")).toHaveAttribute("autocomplete", "current-password");
    expect(campo("Contraseña nueva")).toHaveAttribute("autocomplete", "new-password");
    expect(campo("Repetí la contraseña nueva")).toHaveAttribute("autocomplete", "new-password");
    const mostrar = screen.getAllByRole("button", { name: "Mostrar contraseña" });
    expect(mostrar).toHaveLength(3);
    await userEvent.click(mostrar[1]);
    expect(campo("Contraseña nueva")).toHaveAttribute("type", "text");
    expect(campo("Contraseña actual")).toHaveAttribute("type", "password");
    expect(screen.getByRole("button", { name: "Ocultar contraseña" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/se cierran todas tus sesiones, incluida esta/)).toBeVisible();
  });

  it("valida cada campo junto a él, enfoca el primero con error y no envía", async () => {
    const { cambiarPassword } = montar();
    await completar("", "corta", "otra");
    await enviar();
    expect(screen.getByText("Ingresá tu contraseña actual.")).toBeVisible();
    expect(screen.getByText("La contraseña debe tener al menos 12 caracteres.")).toBeVisible();
    expect(screen.getByText("Las contraseñas no coinciden.")).toBeVisible();
    expect(campo("Contraseña actual")).toHaveFocus();
    expect(campo("Contraseña actual")).toHaveAccessibleDescription("Ingresá tu contraseña actual.");
    expect(cambiarPassword).not.toHaveBeenCalled();
  });

  it("rechaza una nueva igual a la actual sin consultar al servidor", async () => {
    const { cambiarPassword } = montar();
    await completar(NUEVA, NUEVA);
    await enviar();
    expect(screen.getByText("La contraseña nueva tiene que ser distinta de la actual.")).toBeVisible();
    expect(cambiarPassword).not.toHaveBeenCalled();
  });

  it("éxito: envía solo la actual y la nueva, borra los campos y cierra la sesión local", async () => {
    const { cambiarPassword, onCambiada } = montar();
    await completar();
    await enviar();
    expect(cambiarPassword).toHaveBeenCalledWith({ passwordActual: ACTUAL, passwordNueva: NUEVA });
    expect(onCambiada).toHaveBeenCalledTimes(1);
    for (const l of ["Contraseña actual", "Contraseña nueva", "Repetí la contraseña nueva"]) expect(campo(l)).toHaveValue("");
  });

  it("un segundo envío inmediato no duplica el pedido", async () => {
    let terminar;
    const { cambiarPassword } = montar({ cambiarPassword: vi.fn(() => new Promise((r) => { terminar = r; })) });
    await completar();
    const boton = screen.getByRole("button", { name: "Cambiar contraseña" });
    fireEvent.click(boton);
    fireEvent.click(boton);
    expect(cambiarPassword).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Cambiando…" })).toBeDisabled();
    await act(async () => terminar());
  });

  it("contraseña actual incorrecta: el error va en ese campo, la sesión sigue y lo escrito se conserva", async () => {
    const { onCambiada } = montar({ cambiarPassword: vi.fn().mockRejectedValue(error(400, "La contraseña actual no es correcta.", { code: "PASSWORD_ACTUAL_INCORRECTA" })) });
    await completar();
    await enviar();
    expect(await screen.findByText("La contraseña actual no es correcta.")).toBeVisible();
    expect(campo("Contraseña actual")).toHaveFocus();
    expect(campo("Contraseña actual")).toHaveAttribute("aria-invalid", "true");
    expect(campo("Contraseña nueva")).toHaveValue(NUEVA);
    expect(onCambiada).not.toHaveBeenCalled();
  });

  it("contraseña débil rechazada por el backend: el error va en la nueva", async () => {
    montar({ cambiarPassword: vi.fn().mockRejectedValue(error(400, "Esa contraseña es demasiado común.", { code: "VALIDATION_ERROR", campos: { passwordNueva: "Esa contraseña es demasiado común. Elegí otra." } })) });
    await completar();
    await enviar();
    expect(await screen.findByText("Esa contraseña es demasiado común. Elegí otra.")).toBeVisible();
    expect(campo("Contraseña nueva")).toHaveFocus();
  });

  it("conflicto: muestra el mensaje del backend y conserva lo escrito", async () => {
    montar({ cambiarPassword: vi.fn().mockRejectedValue(error(409, "La contraseña de la cuenta cambió mientras se procesaba el pedido.", { code: "CONFLICT" })) });
    await completar();
    await enviar();
    expect(await screen.findByRole("alert")).toHaveTextContent("La contraseña de la cuenta cambió mientras se procesaba el pedido.");
    expect(campo("Contraseña actual")).toHaveValue(ACTUAL);
  });

  it("sesión inválida (401): no muestra un error propio; AuthProvider lleva al login", async () => {
    const { onCambiada } = montar({ cambiarPassword: vi.fn().mockRejectedValue(error(401, "Sesión expirada")) });
    await completar();
    await enviar();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onCambiada).not.toHaveBeenCalled();
    expect(campo("Contraseña actual")).toHaveValue("");
  });

  it("límite de intentos: cuenta los segundos de Retry-After y recién después habilita el envío", async () => {
    montar({ cambiarPassword: vi.fn().mockRejectedValue(error(429, "Demasiados intentos.", { retryAfterSeconds: 3 })) });
    await completar();
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }));
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("Podés volver a intentar en 0:03");
    expect(screen.getByRole("button", { name: "Cambiar contraseña" })).toBeDisabled();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.getByRole("status")).toHaveTextContent("0:02");
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByText(/Podés volver a intentar/)).toBeNull();
    expect(screen.getByRole("button", { name: "Cambiar contraseña" })).toBeEnabled();
  });

  it("límite de intentos: la cuenta sale del reloj y no se atrasa si la pestaña estuvo en segundo plano", async () => {
    montar({ cambiarPassword: vi.fn().mockRejectedValue(error(429, "Demasiados intentos.", { retryAfterSeconds: 90 })) });
    await completar();
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }));
    await act(async () => {});
    expect(screen.getByRole("status")).toHaveTextContent("1:30");
    // En segundo plano el navegador no corre los timers: pasa un minuto sin ningún tic.
    vi.setSystemTime(Date.now() + 60_000);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(screen.getByRole("status")).toHaveTextContent("0:30");
  });

  it("límite sin Retry-After: espera un minuto", async () => {
    montar({ cambiarPassword: vi.fn().mockRejectedValue(error(429, "Demasiados intentos.", { retryAfterSeconds: null })) });
    await completar();
    await enviar();
    expect(await screen.findByRole("status")).toHaveTextContent("1:00");
  });

  it("resultado incierto: borra los campos, verifica la sesión sin reintentar el cambio y no lo da por fallido", async () => {
    let responder;
    const verificarSesion = vi.fn(() => new Promise((r) => { responder = r; }));
    const { cambiarPassword, onCambiada } = montar({ cambiarPassword: vi.fn().mockRejectedValue(incierto()), verificarSesion });
    await completar();
    await enviar();
    expect(await screen.findByText("No pudimos confirmar el cambio")).toBeVisible();
    expect(screen.getByText(/puede haber cambiado o no. Estamos verificando tu sesión/)).toBeVisible();
    expect(verificarSesion).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Verificando…" })).toBeDisabled();

    await act(async () => responder());
    expect(screen.getByText(/por ahora la contraseña no cambió/)).toBeVisible();
    expect(screen.getByText(/la sesión puede cerrarse en unos segundos/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Verificar de nuevo" }));
    expect(verificarSesion).toHaveBeenCalledTimes(2);
    await act(async () => responder());
    await userEvent.click(screen.getByRole("button", { name: "Volver al formulario" }));
    expect(campo("Contraseña actual")).toHaveValue("");
    expect(cambiarPassword).toHaveBeenCalledTimes(1);
    expect(onCambiada).not.toHaveBeenCalled();
  });

  it("resultado incierto sin poder verificar: lo dice y permite verificar de nuevo", async () => {
    const verificarSesion = vi.fn().mockRejectedValueOnce(new Error("Sin conexión")).mockResolvedValueOnce();
    montar({ cambiarPassword: vi.fn().mockRejectedValue(incierto()), verificarSesion });
    await completar();
    await enviar();
    expect(await screen.findByText(/no pudimos verificar tu sesión/)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Verificar de nuevo" }));
    expect(await screen.findByText(/por ahora la contraseña no cambió/)).toBeVisible();
  });

  it("Cancelar vacía el formulario", async () => {
    montar();
    await completar();
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    for (const l of ["Contraseña actual", "Contraseña nueva", "Repetí la contraseña nueva"]) expect(campo(l)).toHaveValue("");
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeDisabled();
  });
});
