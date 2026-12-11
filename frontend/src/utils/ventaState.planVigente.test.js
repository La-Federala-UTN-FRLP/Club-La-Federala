// #399 / RN-008: detección del plan vigente con los datos de la venta y mensaje del 409 de monto.
import { describe, expect, it } from "vitest";
import { tienePlanVigente } from "./ventaState";
import { mapVentaBackendError } from "./ventaErrorMapper";

describe("tienePlanVigente", () => {
  it("usa el planPagos (solo vigente) que ya incluye la venta", () => {
    expect(tienePlanVigente({ planPagos: [{ id: 7 }] })).toBe(true);
    expect(tienePlanVigente({ planPagos: [] })).toBe(false);
  });

  it("sin el dato no bloquea en la UI: la regla la sigue aplicando el backend", () => {
    expect(tienePlanVigente({})).toBe(false);
    expect(tienePlanVigente(null)).toBe(false);
  });
});

describe("mapVentaBackendError — monto con plan vigente", () => {
  it("muestra el 409 en el campo monto, aclarando que no se guardó nada", () => {
    const message = "No se puede modificar el monto de una venta que tiene un plan de pagos vigente: el plan se armó sobre ese monto.";
    const error = Object.assign(new Error(message), { statusCode: 409, response: { data: { message } } });

    const r = mapVentaBackendError(error);

    expect(r.generalMessage).toBeNull();
    expect(r.fieldErrors.monto).toBe(
      "No se puede cambiar el monto: la venta tiene un plan de pagos vigente armado sobre ese monto. No se guardaron cambios."
    );
  });
});
