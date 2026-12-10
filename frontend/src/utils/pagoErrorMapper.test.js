// Conflictos financieros concurrentes (#399): el operador recibe un mensaje comprensible, sin
// confirmación falsa, y la indicación de actualizar antes de reintentar.
import { describe, expect, it } from "vitest";
import { mapAplicarRecargoError, mapRegistrarPagoError, mapReemplazarPlanPagoError } from "./pagoErrorMapper";

const conflicto = (message) => Object.assign(new Error(message), { statusCode: 409, response: { success: false, message } });

describe("conflictos de concurrencia financiera", () => {
  it("pago sobre un plan reemplazado mientras se registraba", () => {
    const r = mapRegistrarPagoError(
      conflicto("El plan de pagos fue reemplazado mientras se registraba el pago. El pago no se registró: actualizá la página y revisá el plan vigente.")
    );

    expect(r.fieldErrors).toEqual({});
    expect(r.generalMessage).toBe(
      "Otra operación reemplazó el plan de pagos mientras registrabas el pago. El pago no se registró. Cerrá este formulario o actualizá la página y volvé a intentar."
    );
  });

  it("recargo sobre un plan reemplazado mientras se aplicaba", () => {
    const r = mapAplicarRecargoError(
      conflicto("El plan de pagos fue reemplazado mientras se aplicaba el recargo. El recargo no se aplicó: actualizá la página y revisá el plan vigente.")
    );

    expect(r.generalMessage).toMatch(/^Otra operación reemplazó el plan de pagos mientras aplicabas el recargo\. El recargo no se aplicó\./);
  });

  it("reemplazo preparado sobre un plan que otra operación ya reemplazó", () => {
    const r = mapReemplazarPlanPagoError(
      conflicto("El plan de pagos ya no es el que se estaba reemplazando: otra operación lo modificó. Actualizá la página y revisá el plan vigente antes de volver a intentarlo.")
    );

    expect(r.generalMessage).toBe(
      "Otra operación reemplazó el plan que estabas viendo. No se hicieron cambios. Cerrá el formulario o actualizá la página y volvé a intentar."
    );
  });

  it("reemplazo cuyo saldo cambió por un pago o recargo concurrente", () => {
    const r = mapReemplazarPlanPagoError(
      conflicto("El saldo pendiente del plan cambió mientras se preparaba el reemplazo (se registró un pago o un recargo). Actualizá la página y revisá el saldo antes de volver a intentarlo.")
    );

    expect(r.generalMessage).toMatch(/^Se registró un pago o un recargo mientras preparabas el reemplazo y el saldo pendiente cambió\. No se hicieron cambios\./);
  });

  it("formulario desactualizado: la suma ya no coincide con el saldo real recalculado por el backend", () => {
    const r = mapReemplazarPlanPagoError(conflicto("La suma de las cuotas (8000.00) no coincide con el monto esperado (7500.00)"));

    expect(r.generalMessage).toMatch(/no coincide con el saldo pendiente actual del plan\. No se hicieron cambios\./);
    expect(r.generalMessage).toMatch(/cerrá el formulario para ver el saldo actualizado\.$/);
  });

  it("reemplazo sobre una venta cancelada: sin sugerencia de reintentar", () => {
    const r = mapReemplazarPlanPagoError(conflicto("No se pueden crear ni reemplazar planes de pago sobre una venta cancelada"));

    expect(r.generalMessage).toBe("La venta está cancelada: no se puede reemplazar su plan de pagos. No se hicieron cambios.");
  });
});
