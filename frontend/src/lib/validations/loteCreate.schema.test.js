// Alta de lotes (R-01, decisión aprobada): solo Disponible o No Disponible como estado inicial.
import { describe, expect, it } from "vitest";
import { loteCreateSchema } from "./loteCreate.schema.js";

const erroresDeEstado = (estado) => {
  const result = loteCreateSchema.safeParse({ estado });
  if (result.success) return [];
  return result.error.issues.filter((i) => i.path[0] === "estado").map((i) => i.message);
};

describe("loteCreateSchema — estado inicial", () => {
  it.each(["Disponible", "No Disponible"])("%s es válido", (estado) => {
    expect(erroresDeEstado(estado)).toEqual([]);
  });

  it.each(["Vendido", "Reservado", "En Promoción", "Con Prioridad"])("%s se rechaza con un mensaje claro", (estado) => {
    expect(erroresDeEstado(estado)).toContain("Un lote nuevo solo puede crearse Disponible o No Disponible");
  });
});
