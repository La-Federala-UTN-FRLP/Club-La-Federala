/**
 * Importes de dos decimales (#401, AI-064). Misma regla que el backend
 * (Backend/src/domain/pagoState/pagoState.rules.ts): las comparaciones son exactas al centavo, sin
 * tolerancia, y solo absorben el error de representación de `number` (0,1 + 0,2 frente a 0,3).
 * El backend sigue siendo la fuente autoritativa: esto anticipa sus validaciones en el formulario.
 */

const aCentavos = (monto) => Math.round(Number(monto) * 100);

/** Σ exacta de importes de dos decimales. */
export function sumarImportes(...montos) {
  return montos.reduce((acc, m) => acc + aCentavos(m), 0) / 100;
}

/** Dos importes coinciden si tienen los mismos centavos. */
export function igualesImportes(a, b) {
  return aCentavos(a) === aCentavos(b);
}

/** El importe tiene como mucho dos decimales (como lo guarda la base). */
export function tieneHastaDosDecimales(monto) {
  const n = Number(monto);
  return Number.isFinite(n) && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
}
