// Conflictos financieros concurrentes (#399): el operador recibe un mensaje comprensible, sin
// confirmación falsa, y la indicación de actualizar antes de reintentar.
import { describe, expect, it } from "vitest";
import {
  MENSAJE_FINANCIACION_REVISION_UI,
  mapAplicarRecargoError,
  mapCorregirMontoError,
  mapRegistrarPagoError,
  mapReemplazarPlanPagoError,
} from "./pagoErrorMapper";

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

describe("#400 / R-14 — corrección y reemplazo de planes", () => {
  it("el texto de un backend anterior no promete la edición directa que no existe", () => {
    const r = mapReemplazarPlanPagoError(conflicto(
      "El reemplazo de plan solo aplica cuando ya existen pagos registrados sobre el plan vigente; hasta entonces puede editarse el plan directamente"
    ));

    expect(r.generalMessage).toBe(
      "Esta versión del servidor todavía no permite corregir un plan sin pagos registrados. No se hicieron cambios."
    );
    expect(r.generalMessage).not.toMatch(/editar/i);
  });

  it("financiación que requiere revisión (AI-063): explica que no hubo cambios y qué falta", () => {
    const r = mapReemplazarPlanPagoError(conflicto(
      "La financiación de esta venta requiere revisión: el plan inicial no coincide con el monto de la venta menos la seña de la reserva, así que no se puede determinar con seguridad el saldo a refinanciar. No se hicieron cambios."
    ));

    expect(r.generalMessage).toMatch(/^La financiación de esta venta requiere revisión/);
    expect(r.generalMessage).toMatch(/No se hicieron cambios\.$/);
  });
});

// AI-063 (M3): el mismo rechazo del servidor se explica igual en las cuatro operaciones bloqueadas.
describe("AI-063 — financiación en revisión, origen y corrección de monto", () => {
  const REVISION = "La financiación de esta venta requiere revisión: su historial de planes de pago no permite determinar con seguridad la deuda (los planes no coinciden con el monto de la venta menos la seña, con las correcciones de monto registradas o con el saldo refinanciado de la versión anterior, las cuotas de un plan no suman su importe, falta una versión o hay más de un plan vigente). No se hicieron cambios.";
  const REVISION_ANTERIOR =
    "La financiación de esta venta requiere revisión: sus planes de pago no coinciden con el monto de la venta menos la seña de la reserva, con sus correcciones de monto registradas o con el saldo refinanciado de la versión anterior, así que no se puede determinar con seguridad la deuda. No se hicieron cambios.";

  it("reconoce también el mensaje del backend anterior (ventana de despliegue)", () => {
    expect(mapRegistrarPagoError(conflicto(REVISION_ANTERIOR)).generalMessage).toBe(MENSAJE_FINANCIACION_REVISION_UI);
    // #401: mensaje previo a la causa CUOTAS_NO_COINCIDEN_CON_PLAN.
    expect(mapRegistrarPagoError(conflicto(REVISION.replace("las cuotas de un plan no suman su importe, ", ""))).generalMessage).toBe(MENSAJE_FINANCIACION_REVISION_UI);
  });

  it.each([
    ["pago", mapRegistrarPagoError],
    ["recargo", mapAplicarRecargoError],
    ["reemplazo", mapReemplazarPlanPagoError],
    ["corrección de monto", mapCorregirMontoError],
  ])("%s rechazado por revisión: mensaje claro, sin sugerir reintento", (_op, mapper) => {
    const r = mapper(conflicto(REVISION));

    expect(r.generalMessage).toBe(MENSAJE_FINANCIACION_REVISION_UI);
    expect(r.generalMessage).not.toMatch(/volvé a intentar/);
  });

  it("corrección elegida con pagos registrados: indica elegir refinanciación", () => {
    const r = mapReemplazarPlanPagoError(conflicto(
      'La venta tiene pagos registrados: la nueva versión del plan es una refinanciación del saldo, no una corrección. Elegí "Refinanciación" e indicá el motivo. No se hicieron cambios.'
    ));

    expect(r.generalMessage).toMatch(/Elegí "Refinanciación"/);
    expect(r.generalMessage).toMatch(/No se hicieron cambios\.$/);
  });

  it("corrección de monto desactualizada: pide revisar antes de reintentar, sin reintento automático", () => {
    const r = mapCorregirMontoError(conflicto(
      "El monto de la venta o su plan vigente cambiaron mientras se preparaba la corrección. Actualizá la página y revisá los datos antes de volver a intentarlo. No se hicieron cambios."
    ));

    expect(r.generalMessage).toMatch(/^Otra operación cambió el monto de la venta o su plan vigente/);
    expect(r.generalMessage).toMatch(/No se hicieron cambios\./);
  });

  it("corrección de monto rechazada por pagos: se muestra el motivo del servidor", () => {
    const msg = "La venta tiene pagos registrados: su monto ya no se puede corregir. No se hicieron cambios.";
    expect(mapCorregirMontoError(conflicto(msg)).generalMessage).toBe(msg);
  });

  it("corrección de monto con motivo inválido: el error queda en el campo", () => {
    const error = Object.assign(new Error("Datos inválidos"), {
      statusCode: 400,
      response: { success: false, message: "Datos inválidos", errors: [{ field: "motivo", message: "El motivo es obligatorio" }] },
    });

    expect(mapCorregirMontoError(error).fieldErrors).toEqual({ motivo: "El motivo es obligatorio" });
  });
});
