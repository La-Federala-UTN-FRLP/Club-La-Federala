// #348 (AI-066): el vencimiento de una cuota se muestra con su día calendario (parte de fecha en UTC),
// el mismo que usan el backend y el reporte de cuotas vencidas, sin importar la zona del navegador.
import { afterEach, describe, expect, test, vi } from "vitest";
import { fmtFechaVencimiento } from "./fechas";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("fmtFechaVencimiento", () => {
  test.each(["America/Argentina/Buenos_Aires", "UTC", "Asia/Tokyo"])(
    "con TZ=%s muestra el día guardado en las dos representaciones (00:00Z y 12:00Z)",
    (tz) => {
      vi.stubEnv("TZ", tz);
      expect(fmtFechaVencimiento("2026-12-14T00:00:00.000Z")).toBe("14/12/2026");
      expect(fmtFechaVencimiento("2026-12-14T12:00:00.000Z")).toBe("14/12/2026");
      expect(fmtFechaVencimiento(new Date("2026-12-31T12:00:00.000Z"))).toBe("31/12/2026");
    }
  );

  test("en Buenos Aires, un 00:00Z ya no se corre al día anterior como con toLocaleDateString", () => {
    vi.stubEnv("TZ", "America/Argentina/Buenos_Aires");
    const instante = "2026-12-14T00:00:00.000Z";
    expect(new Date(instante).toLocaleDateString("es-AR")).toBe("13/12/2026"); // comportamiento anterior
    expect(fmtFechaVencimiento(instante)).toBe("14/12/2026");
  });

  test.each([null, undefined, "", "no es fecha", 123])("valor inválido %p → —", (valor) => {
    expect(fmtFechaVencimiento(valor)).toBe("—");
  });
});
