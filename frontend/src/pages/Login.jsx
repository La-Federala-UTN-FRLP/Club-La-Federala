// src/pages/Login.jsx
// Ingreso. Con sesión abierta lleva a la ruta de origen, o al inicio si esa ruta no está permitida.
// La recuperación de la contraseña es asistida: la pide la persona a la administración, que le genera un
// enlace desde Usuarios. No hay autoservicio por email.

import { useRef, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import EstadoSesion from "../components/EstadoSesion";
import { userCanAccessRoute } from "../lib/auth/rbac.ui";
import { useAuth } from "../app/providers/AuthProvider";
import { Form, Button, InputGroup } from "react-bootstrap";
import { Eye, EyeOff } from 'lucide-react';
import PantallaAcceso from "../components/Acceso/PantallaAcceso";

export default function Login() {
  const { user, loading, checkFailed, endReason, login } = useAuth();
  const location = useLocation();

  // estado local del form
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  // El estado se actualiza recién en el próximo render: el ref corta un segundo envío inmediato.
  const inFlight = useRef(false);

  if (loading || checkFailed) return <EstadoSesion />;

  if (user) {
    const from = location.state?.from || "/";
    const allowed = from !== "/403" && userCanAccessRoute(user, from);
    return <Navigate to={allowed ? from : "/"} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setErr("");
    setSubmitting(true);
    try {
      await login({ email, password });
    } catch (error) {
      setErr(error?.message || "Login fallido");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <PantallaAcceso titulo="Iniciar sesión">
      {err && <div role="alert" className="alert alert-danger py-2">{err}</div>}
      {!err && endReason === "expired" && (
        <div role="status" className="alert alert-info py-2">Tu sesión venció o se cerró. Volvé a ingresar.</div>
      )}
      {!err && endReason === "password" && (
        <div role="status" className="alert alert-success py-2">Contraseña actualizada correctamente. Iniciá sesión con la nueva contraseña.</div>
      )}
      {/* Sin confirmación del cambio no se afirma que la contraseña cambió: solo que la sesión se cerró. */}
      {!err && endReason === "password-uncertain" && (
        <div role="status" className="alert alert-warning py-2">
          Tu sesión se cerró, pero no pudimos confirmar si la contraseña cambió. Probá primero con la nueva; si no funciona, con la anterior.
        </div>
      )}

      <Form onSubmit={handleSubmit} className="d-grid gap-2">
        <Form.Group className="mb-2" controlId="login-email">
          <Form.Label className="lf-label">Email</Form.Label>
          <Form.Control
            className="lf-input"
            type="email"
            placeholder="username@gmail.com"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
        </Form.Group>

        <Form.Group className="mb-2" controlId="login-password">
          <Form.Label className="lf-label">Contraseña</Form.Label>
          <InputGroup>
            <Form.Control
              className="lf-input"
              type={showPassword ? "text" : "password"}
              placeholder="••••••••"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <Button
              variant="outline-secondary"
              onClick={() => setShowPassword(!showPassword)}
              className="lf-password-toggle"
              aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
            >
              {showPassword ? <EyeOff /> : <Eye />}
            </Button>
          </InputGroup>
        </Form.Group>

        <div className="d-grid mt-1">
          <Button type="submit" className="lf-btn" disabled={submitting}>
            {submitting ? "Ingresando..." : "Ingresar"}
          </Button>
        </div>
      </Form>

      <div className="text-center lf-footer mt-2">
        <span className="lf-footer">¿Olvidaste tu contraseña? Contactá a la administración.</span>
      </div>
    </PantallaAcceso>
  );
}
