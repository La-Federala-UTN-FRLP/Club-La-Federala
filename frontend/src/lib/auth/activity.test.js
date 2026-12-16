import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { http } from "../http/http";
import { ACTIVITY_SIGNAL_MS, watchActivity } from "./activity";
import { endSession, startSession } from "./session";

let stop;

const teclear = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));

beforeEach(async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-15T12:00:00Z") });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
  startSession();
  await http("/lotes"); // actividad normal: recién se usó la aplicación
  fetch.mockClear();
  stop = watchActivity();
});

afterEach(() => {
  stop();
  endSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("sin interacción no envía nada, por más tiempo que pase", () => {
  vi.advanceTimersByTime(12 * 60 * 60 * 1000);
  expect(fetch).not.toHaveBeenCalled();
});

test("con actividad reciente no envía nada; después, una sola señal por intervalo y sin datos del evento", async () => {
  for (let i = 0; i < 50; i++) teclear();
  expect(fetch).not.toHaveBeenCalled();

  vi.advanceTimersByTime(ACTIVITY_SIGNAL_MS);
  for (let i = 0; i < 50; i++) teclear();
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 50; i++) teclear();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]).toEqual(["/api/personas?limit=1", expect.objectContaining({ method: "HEAD", body: undefined })]);
  expect(fetch.mock.calls[0][1].headers).not.toHaveProperty("X-Session-Activity");
});

test("si la señal falla no se repite con cada tecla", async () => {
  fetch.mockRejectedValue(new TypeError("Failed to fetch"));
  vi.advanceTimersByTime(ACTIVITY_SIGNAL_MS);
  for (let i = 0; i < 10; i++) {
    teclear();
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("una solicitud pasiva no cuenta como actividad", async () => {
  vi.advanceTimersByTime(ACTIVITY_SIGNAL_MS);
  await http("/lotes", { passive: true });
  fetch.mockClear();
  teclear();
  expect(fetch).toHaveBeenCalledTimes(1);
});
