// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { endSession, getSession, startSession } from "../../../lib/auth/session";
import DocumentoVerCard from "./DocumentoVerCard";
import ImagenDocumental from "./ImagenDocumental";

const auth = vi.hoisted(() => ({ user: null }));
vi.mock("../../../app/providers/AuthProvider", () => ({ useAuth: () => auth }));

const now = Date.parse("2026-12-14T12:00:00Z");
const primera = "https://storage.example.invalid/doc?token=primera";
const segunda = "https://storage.example.invalid/doc?token=segunda";
const objectUrl = "blob:documento-sintetico";

function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

function firmado(url = primera) {
  return Response.json({ signedUrl: url, expiresAt: new Date(Date.now() + 300_000).toISOString() });
}

function documento() {
  return Response.json([{
    id: 7, tipo: "BOLETO", filename: "sintetico.pdf", estadoOperativo: "OPERATIVO",
  }]);
}

function mockFetch(...responses) {
  const fetch = vi.fn();
  for (const res of responses) fetch.mockImplementationOnce(() => Promise.resolve(typeof res === "function" ? res() : res));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function visor(props = {}) {
  return <DocumentoVerCard open tipoDocumento="BOLETO" loteId={4} ventaId={5} {...props} />;
}

let createObjectURL;
let revokeObjectURL;

beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(now);
  auth.user = { id: 1, role: "GESTOR" };
  startSession();
  createObjectURL = vi.fn(() => objectUrl);
  revokeObjectURL = vi.fn();
  vi.stubGlobal("URL", class extends URL {
    static createObjectURL = createObjectURL;
    static revokeObjectURL = revokeObjectURL;
  });
});

afterEach(() => {
  cleanup();
  endSession();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test("la vista previa conserva su Blob al vencer la firma y la descarga solicita otra", async () => {
  const fetch = mockFetch(documento(), firmado(), new Response("%PDF-1.4"), () => firmado(segunda));
  let download;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
    download = { href: this.href, rel: this.rel };
  });
  const view = render(visor());

  await waitFor(() => expect(view.container.querySelector("embed")?.src).toBe(objectUrl));
  // La emisión va a nuestra API; la descarga, a Cloud Storage sin cookie ni cabeceras propias.
  expect(fetch.mock.calls[1]).toEqual(["/api/files/7/url", expect.objectContaining({
    method: "POST", credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-CSRF-Protection": "1" },
  })]);
  expect(fetch.mock.calls[2]).toEqual([primera, expect.objectContaining({
    credentials: "omit", referrerPolicy: "no-referrer",
  })]);
  expect(fetch.mock.calls[2][1]).not.toHaveProperty("headers");
  expect(createObjectURL.mock.calls[0][0].type).toBe("application/pdf");

  Date.now.mockReturnValue(now + 301_000);
  expect(view.container.querySelector("embed")?.src).toBe(objectUrl);
  expect(revokeObjectURL).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Descargar" }));
  await waitFor(() => expect(download).toEqual({ href: segunda, rel: "noopener noreferrer" }));
  expect(fetch).toHaveBeenCalledTimes(4);

  view.rerender(visor({ open: false }));
  expect(revokeObjectURL).toHaveBeenCalledWith(objectUrl);
});

test.each([[403, "No tenés permiso"], [404, "El archivo ya no está disponible"]])(
  "si la API deniega la nueva emisión con %s no descarga ni repite",
  async (status, message) => {
    const fetch = mockFetch(documento(), firmado(), new Response("%PDF-1.4"), Response.json({}, { status }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const view = render(visor());
    await waitFor(() => expect(view.container.querySelector("embed")?.src).toBe(objectUrl));
    fireEvent.click(screen.getByRole("button", { name: "Descargar" }));
    await screen.findByText(new RegExp(message));
    expect(click).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(4);
  },
);

test.each(["cierre", "cambio de usuario", "desmontaje"])(
  "un Blob pendiente no vuelve a publicarse tras %s",
  async (evento) => {
    const pending = deferred();
    const blob = vi.fn(() => pending.promise);
    const fetch = mockFetch(documento(), firmado(), { ok: true, blob }, Response.json([]));
    const view = render(visor());
    await waitFor(() => expect(blob).toHaveBeenCalledTimes(1));
    if (evento === "cierre") view.rerender(visor({ open: false }));
    else if (evento === "desmontaje") view.unmount();
    else {
      auth.user = { id: 2, role: "GESTOR" };
      startSession();
      view.rerender(visor());
    }
    await act(async () => pending.resolve(new Blob(["%PDF-1.4"])));
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(fetch.mock.calls[2][1].signal.aborted).toBe(true);
  },
);

test("un 401 tardío de una solicitud anterior conserva la sesión nueva", async () => {
  const pending = deferred();
  const fetch = mockFetch(documento(), pending.promise);
  const view = render(visor());
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  startSession();
  const nueva = getSession();
  view.rerender(visor({ open: false }));
  await act(async () => pending.resolve(Response.json({}, { status: 401 })));
  expect(getSession()).toBe(nueva);
  expect(nueva.active).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test.each([401, 403])("un %s de Cloud Storage no cierra la sesión", async (status) => {
  const sesion = getSession();
  mockFetch(documento(), firmado(), new Response("", { status }));
  render(visor());
  await screen.findByText("No se pudo cargar la vista previa.");
  expect(getSession()).toBe(sesion);
  expect(sesion.active).toBe(true);
});

test("la imagen solicita al mostrarla y renueva como máximo una vez ante error cercano al vencimiento", async () => {
  const fetch = mockFetch(firmado(), () => firmado(segunda));
  render(<ImagenDocumental fileId={7} alt="Imagen documental" fallback="/placeholder.svg" />);
  const img = screen.getByRole("img", { name: "Imagen documental" });
  await waitFor(() => expect(img.src).toBe(primera));
  Date.now.mockReturnValue(now + 301_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  fireEvent.error(img);
  await waitFor(() => expect(img.src).toBe(segunda));
  Date.now.mockReturnValue(now + 601_000);
  fireEvent.error(img);
  expect(img.getAttribute("src")).toBe("/placeholder.svg");
  expect(fetch).toHaveBeenCalledTimes(2);
});
