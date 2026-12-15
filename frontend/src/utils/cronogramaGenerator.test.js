// Reparto automático de cuotas (#401, AI-064): el redondeo se ajusta en la última cuota y el total
// cuadra al centavo; si el capital es menor que el redondeo acumulado, el reparto no es válido.
import { describe, expect, it } from "vitest";
import { cronogramaCuadra, generateCuotasAnticipo, generateCuotasFijas } from "./cronogramaGenerator";

const montos = (cuotas) => cuotas.map((c) => c.montoOriginal);

describe("generateCuotasFijas", () => {
  it.each([
    [100000, 3, ["33333.33", "33333.33", "33333.34"]],
    [1000, 6, ["166.67", "166.67", "166.67", "166.67", "166.67", "166.65"]],
    [1000, 7, ["142.86", "142.86", "142.86", "142.86", "142.86", "142.86", "142.84"]],
    [98765.44, 3, ["32921.81", "32921.81", "32921.82"]],
  ])("%p en %p cuotas reparte el redondeo en la última y cuadra", (total, n, esperado) => {
    const cuotas = generateCuotasFijas(n, total, "2030-01-10", "mensual");
    expect(montos(cuotas)).toEqual(esperado);
    expect(cronogramaCuadra(montos(cuotas), total)).toBe(true);
  });

  it.each([[0.1, 6], [0.05, 6], [1, 120], [0.5, 120], [0.02, 3]])(
    "%p en %p cuotas no tiene un reparto válido",
    (total, n) => {
      expect(cronogramaCuadra(montos(generateCuotasFijas(n, total, "2030-01-10", "mensual")), total)).toBe(false);
    }
  );

  it("10 en 120 cuotas sí cuadra (cuotas de 0,08 y la última de 0,48)", () => {
    const cuotas = generateCuotasFijas(120, 10, "2030-01-10", "mensual");
    expect(cronogramaCuadra(montos(cuotas), 10)).toBe(true);
    expect(cuotas.at(-1).montoOriginal).toBe("0.48");
  });
});

describe("generateCuotasAnticipo", () => {
  it("el anticipo es la primera cuota y el resto cuadra con el financiado", () => {
    const cuotas = generateCuotasAnticipo(1000, 4, 9000.01, "2030-01-10", "mensual");
    expect(cuotas[0]).toMatchObject({ tipoCuota: "ANTICIPO", montoOriginal: "1000.00" });
    expect(cronogramaCuadra(montos(cuotas.slice(1)), 9000.01)).toBe(true);
  });
});

describe("cronogramaCuadra", () => {
  it("exige al menos un centavo por cuota y la suma exacta", () => {
    expect(cronogramaCuadra(["0.01", "0.01"], 0.02)).toBe(true);
    expect(cronogramaCuadra(["0.00", "0.02"], 0.02)).toBe(false);
    expect(cronogramaCuadra(["500", "500.01"], 1000)).toBe(false);
    expect(cronogramaCuadra([0.1, 0.2], 0.3)).toBe(true);
  });
});
