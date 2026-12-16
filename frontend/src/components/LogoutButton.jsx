// Botón de logout. Espera la confirmación del backend: si falla, la sesión sigue abierta y se avisa.
// Al confirmarse, ProtectedRoute lleva a /login.

import { useState } from "react";
import { useAuth } from "../app/providers/AuthProvider";
import { useToast } from "../app/providers/ToastProvider";

export default function LogoutButton({ className = "", style, children = "Salir" }) {
  const { logout } = useAuth();
  const { error } = useToast();
  const [closing, setClosing] = useState(false);

  async function handleClick() {
    setClosing(true);
    try {
      await logout();
    } catch {
      error("No se pudo cerrar la sesión: sigue abierta. Intentá de nuevo.");
    } finally {
      setClosing(false);
    }
  }

  return (
    <button type="button" onClick={handleClick} disabled={closing} className={className} style={style}>
      {children}
    </button>
  );
}
