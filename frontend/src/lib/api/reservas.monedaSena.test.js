// AI-080 (#447): la capa api arma la reserva campo por campo. Si un campo no se mapea, se pierde en toda
// la app (pasó con Venta.moneda en #430). Se prueba por las funciones públicas, que pasan por fromApi/toApi.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http, httpJson } from "../http/http";
import { createReserva, getReservaActivaByLoteId, getReservaById, updateReserva } from "./reservas";
import { fromApi as ventaFromApi } from "./ventas";

vi.mock("../http/http", async (original) => ({ ...(await original()), http: vi.fn(), httpJson: vi.fn() }));

const fila = { id: 3, numero: "R-1", loteId: 9, clienteId: 15, sena: "1500000", moneda: "USD", monedaSena: "ARS", estado: "ACTIVA" };
const respuesta = (data) => ({ ok: true, status: 200, json: async () => ({ success: true, data }) });
const enviado = () => http.mock.calls[0][1].body;

beforeEach(() => vi.clearAllMocks());

describe("reservas: monedaSena", () => {
  it("fromApi la conserva, distinta de la moneda de la oferta (detalle y reserva del lote)", async () => {
    httpJson.mockResolvedValue({ success: true, data: fila });
    expect((await getReservaById(3)).data).toMatchObject({ moneda: "USD", monedaSena: "ARS", seña: "1500000" });

    http.mockResolvedValue(respuesta([fila]));
    expect(await getReservaActivaByLoteId(9)).toMatchObject({ moneda: "USD", monedaSena: "ARS" });
  });

  it("si la respuesta no la trae, queda null: no se supone la de la oferta", async () => {
    httpJson.mockResolvedValue({ success: true, data: { ...fila, monedaSena: undefined } });
    expect((await getReservaById(3)).data.monedaSena).toBeNull();
  });

  it("el alta y la edición la envían", async () => {
    http.mockResolvedValue(respuesta(fila));
    await createReserva({ loteId: 9, clienteId: 15, ofertaInicial: 10, seña: 5, moneda: "USD", monedaSena: "ARS" });
    expect(enviado()).toMatchObject({ sena: 5, moneda: "USD", monedaSena: "ARS" });

    http.mockClear();
    await updateReserva(3, { monedaSena: "USD" });
    expect(enviado()).toEqual({ monedaSena: "USD" });
  });

  it("la edición envía la seña que se vio, también null (sin seña)", async () => {
    http.mockResolvedValue(respuesta(fila));
    await updateReserva(3, { seña: 1600000, senaEsperada: 1500000, monedaSenaEsperada: "ARS" });
    expect(enviado()).toEqual({ sena: 1600000, senaEsperada: 1500000, monedaSenaEsperada: "ARS" });

    http.mockClear();
    await updateReserva(3, { seña: 300, senaEsperada: null, monedaSenaEsperada: "USD" });
    expect(enviado()).toEqual({ sena: 300, senaEsperada: null, monedaSenaEsperada: "USD" });
  });
});

describe("ventas: seña de la reserva consumida", () => {
  it("fromApi conserva la seña con su moneda, sin mezclarla con la de la venta", () => {
    const v = ventaFromApi({ id: 1, moneda: "USD", monto: "10000", reservaConsumo: { id: 3, sena: "1500000", monedaSena: "ARS" } });
    expect([v.moneda, v.reservaConsumo]).toEqual(["USD", { id: 3, sena: "1500000", monedaSena: "ARS" }]);
  });
});
