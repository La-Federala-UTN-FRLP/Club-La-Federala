// Ruta protegida canónica: si no hay sesión, navega a /login y
// si hay sesión, renderiza el <Outlet/> (lo que cuelgue debajo).

import { Navigate, Outlet, useLocation } from "react-router-dom";
import EstadoSesion from "../../components/EstadoSesion";
import { useAuth } from "../providers/AuthProvider";

// Nota: este ProtectedRoute NO recibe children.
// Siempre usa <Outlet /> para renderizar lo que esté anidado.
export default function ProtectedRoute() {
  const { user, loading, checkFailed, endReason } = useAuth();
  const location = useLocation();

  // Todavía no se sabe si hay sesión: ni login ni contenido.
  if (loading || checkFailed) return <EstadoSesion />;

  // Sin sesión, a /login. Se recuerda de dónde venía solo si la sesión venció o no había: después de cerrar
  // sesión el próximo en entrar puede ser otra persona, y después de cambiar la contraseña se empieza de nuevo.
  if (!user) {
    const state = !endReason || endReason === "expired" ? { from: location.pathname } : null;
    return <Navigate to="/login" replace state={state} />;
  }

  // Si hay usuario, dejo pasar al contenido anidado
  return <Outlet />;
}
