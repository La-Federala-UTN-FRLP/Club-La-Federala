// #446: getVentas arma los parámetros uno por uno, así que un filtro nuevo que no se agregue ahí se
// descarta sin avisar. Los tests de la vista mockean esta función y no lo verían.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "../http/http";
import { getVentas } from "./reportes";

vi.mock("../http/http", () => ({ http: vi.fn() }));

const parametros = () => {
  const [ruta, query] = http.mock.calls[0][0].split("?");
  return { ruta, query: Object.fromEntries(new URLSearchParams(query)) };
};

beforeEach(() => {
  http.mockReset();
  http.mockResolvedValue({ ok: true, status: 200, json: async () => ({ success: true, data: { moneda: "ARS" } }) });
});

describe("getVentas", () => {
  it.each(["USD", "ARS"])("la moneda %s viaja en la URL junto con el resto de los filtros", async (moneda) => {
    const data = await getVentas({ desde: "2026-11-01", hasta: "2026-11-30", moneda, fraccion: "10" });
    expect(parametros()).toEqual({
      ruta: "/reportes/ventas",
      query: { desde: "2026-11-01", hasta: "2026-11-30", moneda, fraccion: "10" },
    });
    expect(data).toEqual({ moneda: "ARS" });
  });

  it("sin fracción elegida, el parámetro no se manda y la moneda sí", async () => {
    await getVentas({ desde: "2026-11-01", hasta: "2026-11-30", moneda: "ARS", fraccion: "" });
    expect(parametros().query).toEqual({ desde: "2026-11-01", hasta: "2026-11-30", moneda: "ARS" });
  });
});
