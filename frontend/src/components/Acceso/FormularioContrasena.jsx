// Formulario para elegir una contraseña nueva: lo comparten activar y recuperar. Pide la contraseña dos veces
// (la confirmación es solo de esta pantalla: no se envía) y permite pegarla y usar un gestor de contraseñas.
// Sin medidor de fortaleza: la política es solo de longitud y un medidor sugeriría reglas que no existen.
import { useState } from "react";
import { Button, Form, InputGroup } from "react-bootstrap";
import { Eye, EyeOff } from "lucide-react";
import { problemaDePassword, REQUISITOS_PASSWORD } from "../../lib/validations/password";

/**
 * onEnviar(password) devuelve una promesa. `deshabilitado`: mientras envía o mientras dura un límite de intentos.
 */
export default function FormularioContrasena({ textoBoton, textoEnviando, enviando, deshabilitado, onEnviar }) {
  const [password, setPassword] = useState("");
  const [confirmacion, setConfirmacion] = useState("");
  const [visible, setVisible] = useState(false);
  const [problema, setProblema] = useState(null);

  function enviar(e) {
    e.preventDefault();
    if (enviando || deshabilitado) return;
    const p = problemaDePassword(password, confirmacion);
    setProblema(p);
    if (!p) onEnviar(password);
  }

  const tipo = visible ? "text" : "password";
  const describe = problema ? "nueva-password-requisitos nueva-password-problema" : "nueva-password-requisitos";

  return (
    <Form onSubmit={enviar} className="d-grid gap-2" noValidate>
      <Form.Group className="mb-1" controlId="nueva-password">
        <Form.Label className="lf-label">Contraseña nueva</Form.Label>
        <InputGroup>
          <Form.Control
            className="lf-input"
            type={tipo}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby={describe}
            aria-invalid={problema ? true : undefined}
            autoFocus
          />
          <Button
            variant="outline-secondary"
            className="lf-password-toggle"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? "Ocultar contraseñas" : "Mostrar contraseñas"}
            aria-pressed={visible}
          >
            {visible ? <EyeOff /> : <Eye />}
          </Button>
        </InputGroup>
        <p id="nueva-password-requisitos" className="lf-ayuda">{REQUISITOS_PASSWORD}</p>
      </Form.Group>

      <Form.Group className="mb-2" controlId="nueva-password-confirmacion">
        <Form.Label className="lf-label">Repetí la contraseña</Form.Label>
        <Form.Control
          className="lf-input"
          type={tipo}
          autoComplete="new-password"
          value={confirmacion}
          onChange={(e) => setConfirmacion(e.target.value)}
          aria-invalid={problema ? true : undefined}
        />
      </Form.Group>

      {problema && <div id="nueva-password-problema" role="alert" className="alert alert-danger py-2 mb-1">{problema}</div>}

      <div className="d-grid mt-1">
        <Button type="submit" className="lf-btn" disabled={enviando || deshabilitado}>
          {enviando ? textoEnviando : textoBoton}
        </Button>
      </div>
    </Form>
  );
}
