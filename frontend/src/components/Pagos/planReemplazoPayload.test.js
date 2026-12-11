// Cuerpo del reemplazo de plan (#399): identifica el plan que el operador estaba viendo.
import { describe, expect, it } from "vitest";
import { construirPayloadReemplazo } from "./planReemplazoPayload";

const aIso = (f) => `${f}T00:00:00.000Z`;
const cuotas = [{ numeroCuota: 1, tipoCuota: "CUOTA", fechaVencimiento: "2030-02-01T00:00:00.000Z", montoOriginal: 8000 }];
const base = { nombre: "  Refinanciado  ", tipoFinanciacion: "CUOTAS_FIJAS", cantidadCuotas: "1", fechaInicio: "2030-01-01" };

describe("construirPayloadReemplazo", () => {
  it("incluye el plan vigente esperado y no envía montoTotalPlanificado ni moneda", () => {
    const payload = construirPayloadReemplazo(base, cuotas, 7, aIso);

    expect(payload).toEqual({
      planVigenteEsperadoId: 7,
      nombre: "Refinanciado",
      tipoFinanciacion: "CUOTAS_FIJAS",
      cantidadCuotas: 1,
      fechaInicio: "2030-01-01T00:00:00.000Z",
      cuotas,
    });
  });

  it("agrega anticipo, observaciones y descripción solo si vienen informados", () => {
    const payload = construirPayloadReemplazo(
      { ...base, montoAnticipo: "500", observaciones: " obs ", descripcion: "  " },
      cuotas,
      "12",
      aIso
    );

    expect(payload).toMatchObject({ planVigenteEsperadoId: 12, montoAnticipo: 500, observaciones: "obs" });
    expect(payload).not.toHaveProperty("descripcion");
  });
});
