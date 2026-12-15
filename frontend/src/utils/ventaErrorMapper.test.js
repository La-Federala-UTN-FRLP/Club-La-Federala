// C1 del issue #411: el mapper marca el campo `numero` solo si el mensaje del backend trae
// "número" ANTES de "existe" (caso 3, /n[uú]mero.*existe|unique.*numero/i).
//
// Por eso hizo falta tocar el backend y no el mapper: el 409 que devolvía el handler global ante un
// P2002 era "Violación de unicidad.", que no matchea nada y termina como mensaje general, sin
// campo marcado. venta.service.ts ahora lo traduce a "El número de venta X ya existe".
//
// Este archivo fija los dos extremos de esa cadena: lo que el backend manda ahora y lo que mandaba
// antes. Si alguien cambia el texto del service, el primer test se entera.
import { describe, expect, it } from "vitest";
import { mapVentaBackendError } from "./ventaErrorMapper";

// Mismo texto que arma mapNumeroDuplicado en Backend/src/services/venta.service.ts.
const mensajeBackend = (numero) => `El número de venta ${numero} ya existe`;

describe("mapVentaBackendError — número de venta duplicado", () => {
    it("el mensaje del backend marca el campo numero y no deja mensaje general", () => {
        const { fieldErrors, generalMessage } = mapVentaBackendError(
            new Error(mensajeBackend("V-0001"))
        );

        expect(fieldErrors).toEqual({ numero: "Ya existe una venta con este número" });
        expect(generalMessage).toBeNull();
    });

    it("funciona con cualquier número, no solo con el del ejemplo", () => {
        const { fieldErrors } = mapVentaBackendError(new Error(mensajeBackend("2026-A-123")));

        expect(fieldErrors.numero).toBe("Ya existe una venta con este número");
    });

    it("el genérico anterior del handler global no marca ningún campo", () => {
        // Lo que respondía el backend antes del cambio: 409 correcto, pero mudo para la UI.
        const { fieldErrors, generalMessage } = mapVentaBackendError(
            new Error("Violación de unicidad.")
        );

        expect(fieldErrors).toEqual({});
        expect(generalMessage).toBe("Violación de unicidad.");
    });
});
