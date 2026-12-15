// Lo que se ve mientras no se sabe si hay sesión: la comprobación en curso, o que no se pudo hacer.

import { Button } from "react-bootstrap";
import { useAuth } from "../app/providers/AuthProvider";

export default function EstadoSesion() {
  const { checkFailed, retry } = useAuth();

  if (!checkFailed) {
    return <div role="status" style={{ padding: 24 }}>Cargando sesión…</div>;
  }

  return (
    <div className="container d-flex flex-column align-items-center justify-content-center" style={{ minHeight: "60vh" }}>
      <div role="alert" className="text-center">
        <h3 className="mb-2">No pudimos comprobar tu sesión</h3>
        <p className="text-muted mb-4">
          El servidor no respondió. Puede ser un problema de conexión: tu sesión no se cerró.
        </p>
        <Button variant="primary" onClick={retry}>Reintentar</Button>
      </div>
    </div>
  );
}
