import { describe, expect, it } from "vitest";
import { esperaLegible, etiquetaDispositivo, momento, ordenarSesiones, tipoDeDispositivo } from "./cuenta";

describe("dispositivo de una sesión", () => {
  it("sin etiqueta, es un dispositivo desconocido", () => {
    expect(etiquetaDispositivo(null)).toBe("Dispositivo desconocido");
    expect(etiquetaDispositivo("Chrome · Windows")).toBe("Chrome · Windows");
  });

  it("solo distingue lo que el sistema dice con certeza", () => {
    expect(tipoDeDispositivo("Chrome · Windows")).toBe("computadora");
    expect(tipoDeDispositivo("Safari · macOS")).toBe("computadora");
    expect(tipoDeDispositivo("Chrome · ChromeOS")).toBe("computadora");
    expect(tipoDeDispositivo("Linux")).toBe("computadora");
    // Teléfono o tableta: no se elige uno de los dos.
    expect(tipoDeDispositivo("Safari · iOS")).toBe("movil");
    expect(tipoDeDispositivo("Samsung Internet · Android")).toBe("movil");
    // Solo el navegador, o nada: genérico.
    expect(tipoDeDispositivo("Firefox")).toBe("desconocido");
    expect(tipoDeDispositivo(null)).toBe("desconocido");
  });
});

describe("orden de las sesiones", () => {
  it("la actual primero; las demás conservan el orden del backend", () => {
    const sesiones = [{ id: 3, actual: false }, { id: 1, actual: true }, { id: 2, actual: false }];
    expect(ordenarSesiones(sesiones).map((s) => s.id)).toEqual([1, 3, 2]);
  });
});

describe("momentos", () => {
  const ahora = new Date(2026, 11, 21, 15, 0);

  it("del mismo día, solo la hora; de otro día, fecha y hora", () => {
    expect(momento(new Date(2026, 11, 21, 9, 5), ahora)).toMatch(/^hoy a las 09:05/);
    expect(momento(new Date(2026, 11, 20, 23, 50), ahora)).toMatch(/^20\/12\/2026/);
    expect(momento("no es una fecha", ahora)).toBe("—");
  });

  it("la hora no se corta entre la cifra y \"a. m.\" o \"p. m.\"", () => {
    const texto = momento(new Date(2026, 11, 21, 21, 5), ahora);
    expect(texto).not.toMatch(/ [ap]\./);
    expect(texto).not.toMatch(/[ap]\. m/);
  });

  it("la espera de un límite, en minutos y segundos", () => {
    expect(esperaLegible(45)).toBe("0:45");
    expect(esperaLegible(61.2)).toBe("1:02");
    expect(esperaLegible(-3)).toBe("0:00");
  });
});
