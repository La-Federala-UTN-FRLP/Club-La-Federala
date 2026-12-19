// Confirmaciones que no muestran un enlace: invalidar enlaces, desactivar y reactivar. Reutilizan
// EliminarBase con su variante por defecto, como los diálogos de reactivar de Inmobiliarias y Personas.
import { useState } from "react";
import EliminarBase from "../Base/EliminarBase.jsx";

const TEXTOS = {
  invalidar: (u) => ({
    title: "Invalidar enlaces de acceso",
    message: `¿Invalidar los enlaces de acceso de ${u.username}?`,
    details: [
      "Los enlaces de activación y de recuperación vigentes dejan de servir.",
      "No cambia la contraseña ni cierra sesiones.",
      "Sirve si un enlace se entregó a la persona equivocada.",
    ],
    confirmLabel: "Invalidar enlaces",
    loadingLabel: "Invalidando…",
  }),
  desactivar: (u, esPropia) => ({
    title: `Desactivar usuario: ${u.username}`,
    message: esPropia ? `¿Desactivar tu propia cuenta (${u.email})?` : `¿Desactivar la cuenta de ${u.username} (${u.email})?`,
    details: [
      esPropia ? "No vas a poder volver a iniciar sesión hasta que otro administrador la reactive." : "No va a poder iniciar sesión.",
      esPropia ? "Se cierran todas tus sesiones, también esta." : "Se cierran todas sus sesiones abiertas.",
      "Sus enlaces de activación y de recuperación dejan de servir.",
    ],
    noteBold: "La cuenta conserva su identidad y su historial, y se puede reactivar.",
    confirmLabel: "Desactivar usuario",
    loadingLabel: "Desactivando…",
  }),
  reactivar: (u) => ({
    title: `Reactivar usuario: ${u.username}`,
    message: `¿Reactivar la cuenta de ${u.username} (${u.email})?`,
    details: [
      "Vuelve a Activo si ya había activado su cuenta; si no, queda Pendiente de activación.",
      "No recupera sesiones ni enlaces anteriores: si hace falta, generá uno nuevo.",
    ],
    confirmLabel: "Reactivar usuario",
    loadingLabel: "Reactivando…",
  }),
};

/**
 * accion: "invalidar" | "desactivar" | "reactivar". ejecutar(usuario) devuelve una promesa. Un error (409
 * por el último administrador, por ejemplo) se muestra en el diálogo, que queda abierto.
 */
export default function UsuarioAccesoDialog({ accion, usuario, ejecutar, onClose, esPropia = false }) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const textos = TEXTOS[accion](usuario, esPropia);

  async function confirmar() {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      await ejecutar(usuario);
      onClose();
    } catch (e) {
      if (e?.name === "AbortError" || e?.status === 401) return; // la sesión cambió: la pantalla se vuelve a montar
      setError(e?.message || "No se pudo completar la operación. Intentá de nuevo.");
      setLoading(false);
    }
  }

  return (
    <EliminarBase
      open
      {...textos}
      error={error}
      loading={loading}
      onCancel={onClose}
      onConfirm={confirmar}
      closeOnEscape
    />
  );
}
