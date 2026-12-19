import { useEffect, useRef, useState } from "react";

const INICIO = { fase: "inicio", enlace: null, error: null };

/**
 * Emisión de un enlace de acceso: fase "inicio" | "generando" | "generado" | "error", el enlace emitido y el
 * error. `emitir()` devuelve { token, tipo, expiresAt }.
 *
 * Ciclo de vida de la credencial: vive solo en este estado, en memoria, mientras el componente que la
 * muestra está montado. No se copia a la tabla, al usuario, a toasts ni a ningún almacenamiento.
 * - Generar de nuevo descarta la anterior antes de pedir otra (el backend la invalida al emitir).
 * - Una respuesta que llega después de desmontar, o de una emisión ya reemplazada, se descarta: no se guarda.
 * - Una sesión que cambió (AbortError) o se cerró (401) tampoco deja credencial ni error: la aplicación se
 *   vuelve a montar con la identidad nueva.
 * - Mientras hay una emisión en curso, otra llamada no hace nada (doble clic, Enter repetido).
 */
export function useEmisionEnlace(emitir) {
  const [estado, setEstado] = useState(INICIO);
  const enCurso = useRef(false);
  const ultima = useRef(0);
  const montado = useRef(false);

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
    };
  }, []);

  async function generar() {
    if (enCurso.current) return;
    enCurso.current = true;
    const esta = ++ultima.current;
    const vigente = () => montado.current && ultima.current === esta;
    setEstado({ fase: "generando", enlace: null, error: null });
    try {
      const enlace = await emitir();
      if (vigente()) setEstado({ fase: "generado", enlace, error: null });
    } catch (e) {
      if (!vigente() || e?.name === "AbortError" || e?.status === 401) return;
      setEstado({ fase: "error", enlace: null, error: e?.message || "Intentá de nuevo." });
    } finally {
      if (ultima.current === esta) enCurso.current = false;
    }
  }

  return { ...estado, generar };
}
