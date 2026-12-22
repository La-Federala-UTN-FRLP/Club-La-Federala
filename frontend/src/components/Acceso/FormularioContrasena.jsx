// Formulario para elegir una contraseña nueva: lo comparten activar y recuperar. Pide la contraseña dos veces
// (la confirmación es solo de esta pantalla: no se envía) y permite pegarla y usar un gestor de contraseñas.
// Sin medidor de fortaleza: la política es solo de longitud y un medidor sugeriría reglas que no existen.
import { useState } from "react";
import { Button, Form } from "react-bootstrap";
import { problemaDePassword, REQUISITOS_PASSWORD } from "../../lib/validations/password";
import CampoContrasena from "./CampoContrasena";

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

  const idProblema = problema ? "nueva-password-problema" : undefined;

  return (
    <Form onSubmit={enviar} className="d-grid gap-2" noValidate>
      {/* Un solo botón muestra u oculta las dos: la confirmación se compara con lo que se ve arriba. */}
      <CampoContrasena
        className="mb-1"
        id="nueva-password"
        label="Contraseña nueva"
        autoComplete="new-password"
        value={password}
        onChange={setPassword}
        visible={visible}
        onAlternar={() => setVisible((v) => !v)}
        etiquetaAlternar={visible ? "Ocultar contraseñas" : "Mostrar contraseñas"}
        ayuda={REQUISITOS_PASSWORD}
        describedBy={idProblema}
        invalido={!!problema}
        autoFocus
      />

      <CampoContrasena
        className="mb-2"
        id="nueva-password-confirmacion"
        label="Repetí la contraseña"
        autoComplete="new-password"
        value={confirmacion}
        onChange={setConfirmacion}
        visible={visible}
        invalido={!!problema}
      />

      {problema && <div id="nueva-password-problema" role="alert" className="alert alert-danger py-2 mb-1">{problema}</div>}

      <div className="d-grid mt-1">
        <Button type="submit" className="lf-btn" disabled={enviando || deshabilitado}>
          {enviando ? textoEnviando : textoBoton}
        </Button>
      </div>
    </Form>
  );
}
