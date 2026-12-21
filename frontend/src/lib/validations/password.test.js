import { describe, expect, it } from "vitest";
import { largoPassword, PASSWORD_MAX, PASSWORD_MIN, problemaDePassword } from "./password";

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
