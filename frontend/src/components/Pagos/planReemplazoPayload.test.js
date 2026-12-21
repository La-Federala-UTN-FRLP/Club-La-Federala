// Cuerpo del reemplazo de plan (#399): identifica el plan que el operador estaba viendo.
import { describe, expect, it } from "vitest";
import { construirPayloadCorreccionMonto, construirPayloadReemplazo } from "./planReemplazoPayload";

const aIso = (f) => `${f}T00:00:00.000Z`;
const cuotas = [{ numeroCuota: 1, tipoCuota: "CUOTA", fechaVencimiento: "2030-02-01T00:00:00.000Z", montoOriginal: 8000 }];
const base = { nombre: "  Refinanciado  ", tipoFinanciacion: "CUOTAS_FIJAS", cantidadCuotas: "1", fechaInicio: "2030-01-01" };

describe("construirPayloadReemplazo", () => {
  it("incluye el plan vigente esperado, el origen y el motivo, y no envía montoTotalPlanificado ni moneda", () => {
    const payload = construirPayloadReemplazo(base, cuotas, 7, aIso, { origen: "REFINANCIACION", motivo: "  Acuerdo con el comprador  " });

    expect(payload).toEqual({
      planVigenteEsperadoId: 7,
      origen: "REFINANCIACION",
      motivo: "Acuerdo con el comprador",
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

describe("construirPayloadCorreccionMonto (AI-063)", () => {
  // AI-080, opción C: con la seña en otra moneda va el importe del plan nuevo que indicó el operador.
  it("con importe manual lo envía como montoTotalPlanificado", () => {
    const payload = construirPayloadCorreccionMonto(
      base, cuotas, { montoEsperado: 10000, planVigenteEsperadoId: 7, montoNuevo: 11000, motivo: "Error", montoTotalPlanificado: "9600" }, aIso
    );
    expect(payload).toMatchObject({ montoNuevo: 11000, montoTotalPlanificado: 9600 });
  });


  it("envía el monto y el plan que el operador veía, el monto nuevo y el motivo, sin origen ni capital", () => {
    const payload = construirPayloadCorreccionMonto(
      base,
      cuotas,
      { montoEsperado: 10000, planVigenteEsperadoId: "7", montoNuevo: "11000.5", motivo: " Error de carga " },
      aIso
    );

    expect(payload).toEqual({
      montoEsperado: 10000,
      montoNuevo: 11000.5,
      planVigenteEsperadoId: 7,
      motivo: "Error de carga",
      nombre: "Refinanciado",
      tipoFinanciacion: "CUOTAS_FIJAS",
      cantidadCuotas: 1,
      fechaInicio: "2030-01-01T00:00:00.000Z",
      cuotas,
    });
  });
});
