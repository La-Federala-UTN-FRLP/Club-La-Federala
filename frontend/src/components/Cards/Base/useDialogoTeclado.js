import { useEffect, useRef } from "react";

// Diálogos abiertos, del más viejo al más nuevo: Escape cierra solo el de arriba.
const abiertos = [];

const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Teclado de un diálogo, a pedido de quien lo abre: al abrirse mueve el foco adentro (si no estaba ya) y
 * Escape lo cierra, solo si es el último abierto. Tab y Shift+Tab giran dentro del diálogo de arriba: el
 * foco no pasa a la página de atrás. Lo que el diálogo abre en un portal (un menú, la lista de NiceSelect)
 * queda fuera del contenedor y maneja su propio foco: desde ahí no se intercepta. Al cerrarse, el foco
 * vuelve a donde estaba. Devuelve la ref del contenedor, que necesita tabIndex={-1}.
 */
export default function useDialogoTeclado(activo, onClose) {
  const ref = useRef(null);
  const cerrar = useRef(onClose);
  cerrar.current = onClose;

  useEffect(() => {
    if (!activo) return undefined;
    const yo = {};
    abiertos.push(yo);
    const previo = document.activeElement;
    if (ref.current && !ref.current.contains(document.activeElement)) ref.current.focus();
    const girarFoco = (e) => {
      const dialogo = ref.current;
      const activo = document.activeElement;
      if (!dialogo || (activo !== dialogo && !dialogo.contains(activo) && activo !== document.body)) return;
      const enfocables = [...dialogo.querySelectorAll(ENFOCABLES)].filter((el) => el.tabIndex >= 0 && !el.closest("[hidden], [inert]"));
      if (enfocables.length === 0) return void e.preventDefault();
      const primero = enfocables[0];
      const ultimo = enfocables[enfocables.length - 1];
      if (e.shiftKey && (activo === primero || activo === dialogo)) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && activo === ultimo) {
        e.preventDefault();
        primero.focus();
      }
    };
    const onKey = (e) => {
      if (e.defaultPrevented || abiertos[abiertos.length - 1] !== yo) return;
      if (e.key === "Tab") return girarFoco(e);
      if (e.key !== "Escape") return;
      // Un menú desplegado adentro se cierra primero con su propio Escape.
      if (ref.current?.querySelector(".dropdown-menu.show")) return;
      cerrar.current?.();
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      abiertos.splice(abiertos.indexOf(yo), 1);
      if (previo instanceof HTMLElement && document.contains(previo)) previo.focus();
    };
  }, [activo]);

  return ref;
}
