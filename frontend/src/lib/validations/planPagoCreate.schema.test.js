// #401 (AI-064): las cuotas suman exactamente el capital, al centavo y sin tolerancia, igual que el
// backend (Backend/tests/unit/validations/pago.precision.validation.test.ts usa los mismos casos).
import { describe, expect, it } from "vitest";
import { planPagoCreateSchema } from "./planPagoCreate.schema";

const plan = (total, montos, extra = {}) => ({
  nombre: "Plan",
  tipoFinanciacion: "CUOTAS_FIJAS",
  moneda: "ARS",
  cantidadCuotas: montos.length,
  montoTotalPlanificado: total,
  fechaInicio: "2030-01-01",
  cuotas: montos.map((m, i) => ({
    numeroCuota: i + 1, tipoCuota: "CUOTA", fechaVencimiento: "2030-02-01", montoOriginal: String(m),
  })),
  ...extra,
});

const errorDeCuotas = (data) => {
  const r = planPagoCreateSchema.safeParse(data);
  return r.success ? null : r.error.issues.find((i) => i.path.join(".") === "cuotas")?.message ?? null;
};

describe("suma de cuotas frente al capital", () => {
  it.each([
    [1000, [999.99], false],
    [1000, [1000], true],
    [1000, [1000.01], false],
    [5, [4.99], false],
    [5, [5.01], false],
    [33.33, [33.34], false],
    [10000, [5000, 4999.99], false],
    [100000, [50000, 50000.01], false],
    [100000, [33333.33, 33333.33, 33333.34], true],
    [1000, [142.86, 142.86, 142.86, 142.86, 142.86, 142.86, 142.84], true],
  ])("capital %p con cuotas %p: %s", (total, montos, valido) => {
    expect(errorDeCuotas(plan(total, montos)) === null).toBe(valido);
  });

  it("informa cuánto sobra o falta, con la moneda del plan", () => {
    expect(errorDeCuotas(plan(1000, [1000.01]))).toMatch(/^Las cuotas suman \$\s?1\.000,01 y deben sumar \$\s?1\.000,00: sobran \$\s?0,01\. Ajustá/);
    expect(errorDeCuotas(plan(1000, [999.99], { moneda: "USD" }))).toMatch(/deben sumar US\$\s?1\.000,00: faltan US\$\s?0,01/);
  });

  it("con anticipo, Cuotas fijas suma el capital menos el anticipo y Anticipo + cuotas el total", () => {
    expect(errorDeCuotas(plan(1000, [899.99, 0.01], { montoAnticipo: 100 }))).toBeNull();
    expect(errorDeCuotas(plan(1000, [900.01], { montoAnticipo: 100 }))).not.toBeNull();
    const anticipo = plan(1000, [100, 450, 450], { tipoFinanciacion: "ANTICIPO_CUOTAS", montoAnticipo: 100 });
    anticipo.cuotas[0].tipoCuota = "ANTICIPO";
    expect(errorDeCuotas(anticipo)).toBeNull();
  });

  it("rechaza cuotas, total y anticipo con más de dos decimales, como el backend", () => {
    const r = planPagoCreateSchema.safeParse(plan(100.005, [33.333, 66.672], { montoAnticipo: 0.001 }));
    const mensajes = r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    expect(mensajes).toEqual(expect.arrayContaining([
      "cuotas.0.montoOriginal: El monto admite hasta dos decimales",
      "montoTotalPlanificado: El monto admite hasta dos decimales",
      "montoAnticipo: El monto admite hasta dos decimales",
    ]));
  });
});
