import { describe, expect, it } from "vitest";
import { largoPassword, PASSWORD_MAX, PASSWORD_MIN, problemaDePassword, problemasDeCambio } from "./password";

const sola = (p) => problemaDePassword(p, p);

describe("política de contraseñas nuevas", () => {
  it("de 12 a 128 caracteres, sin reglas de composición", () => {
    expect([PASSWORD_MIN, PASSWORD_MAX]).toEqual([12, 128]);
    expect(sola("a".repeat(11))).toBe("La contraseña debe tener al menos 12 caracteres.");
    expect(sola("solo minusculas")).toBeNull();
    expect(sola("x".repeat(128))).toBeNull();
    expect(sola("x".repeat(129))).toBe("La contraseña no puede tener más de 128 caracteres.");
  });

  it("cuenta caracteres Unicode como el backend: un emoji es uno", () => {
    expect(largoPassword("😀")).toBe(1);
    expect(sola("😀".repeat(11))).toBe("La contraseña debe tener al menos 12 caracteres.");
    expect(sola("😀".repeat(128))).toBeNull();
    expect(sola("😀".repeat(129))).toBe("La contraseña no puede tener más de 128 caracteres.");
  });

  it("compara la confirmación exacta, con espacios", () => {
    expect(problemaDePassword("una frase con espacios", "una frase con espacios ")).toBe("Las contraseñas no coinciden.");
  });
});

describe("cambio de la propia contraseña (Mi cuenta)", () => {
  const ACTUAL = "clave actual de prueba";
  const NUEVA = "una frase nueva de prueba";

  it("sin problemas, devuelve un objeto vacío", () => {
    expect(problemasDeCambio({ passwordActual: ACTUAL, passwordNueva: NUEVA, confirmacion: NUEVA })).toEqual({});
  });

  it("ubica cada problema en su campo", () => {
    expect(problemasDeCambio({ passwordActual: "", passwordNueva: "corta", confirmacion: "otra" })).toEqual({
      passwordActual: "Ingresá tu contraseña actual.",
      passwordNueva: "La contraseña debe tener al menos 12 caracteres.",
      confirmacion: "Las contraseñas no coinciden.",
    });
  });

  it("la actual no pasa por la política: una anterior corta sigue sirviendo", () => {
    expect(problemasDeCambio({ passwordActual: "corta", passwordNueva: NUEVA, confirmacion: NUEVA })).toEqual({});
  });

  it("rechaza una nueva idéntica a la actual, con el texto del backend; con espacios distintos no es idéntica", () => {
    expect(problemasDeCambio({ passwordActual: NUEVA, passwordNueva: NUEVA, confirmacion: NUEVA }))
      .toEqual({ passwordNueva: "La contraseña nueva tiene que ser distinta de la actual." });
    expect(problemasDeCambio({ passwordActual: `${NUEVA} `, passwordNueva: NUEVA, confirmacion: NUEVA })).toEqual({});
  });

  it("el largo se cuenta en caracteres Unicode, como la política", () => {
    const emojis = "😀".repeat(12);
    expect(problemasDeCambio({ passwordActual: ACTUAL, passwordNueva: emojis, confirmacion: emojis })).toEqual({});
  });
});
