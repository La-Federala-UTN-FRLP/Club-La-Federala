// Campo de contraseña con su etiqueta, ayuda, error y el botón para mostrarla u ocultarla. Lo usan el
// formulario de activar y recuperar (FormularioContrasena) y Mi cuenta. El aspecto lo pone quien lo contiene
// (.lf-login en las pantallas de acceso, .mi-cuenta en Mi cuenta): acá solo van las clases.
import { Button, Form, InputGroup } from "react-bootstrap";
import { Eye, EyeOff } from "lucide-react";

/**
 * - `onAlternar`: si no se pasa, no hay botón (por ejemplo, la confirmación que sigue al botón del primer campo).
 * - `etiquetaAlternar`: nombre accesible del botón; por defecto "Mostrar contraseña" / "Ocultar contraseña".
 * - `describedBy`: ids de otros textos que describen el campo, además de su ayuda y su error.
 */
export default function CampoContrasena({
  id,
  label,
  value,
  onChange,
  autoComplete,
  visible = false,
  onAlternar,
  etiquetaAlternar,
  ayuda,
  error,
  describedBy,
  invalido,
  autoFocus,
  disabled,
  className,
}) {
  const idAyuda = ayuda ? `${id}-ayuda` : null;
  const idError = error ? `${id}-error` : null;
  const describe = [idAyuda, idError, describedBy].filter(Boolean).join(" ") || undefined;

  const input = (
    <Form.Control
      className="lf-input"
      type={visible ? "text" : "password"}
      autoComplete={autoComplete}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-describedby={describe}
      aria-invalid={invalido || error ? true : undefined}
      autoFocus={autoFocus}
      disabled={disabled}
      // Ni el corrector ni el autocompletado del navegador deben quedarse con la contraseña.
      spellCheck={false}
      autoCapitalize="off"
    />
  );

  return (
    <Form.Group className={className} controlId={id}>
      <Form.Label className="lf-label">{label}</Form.Label>
      {onAlternar ? (
        <InputGroup>
          {input}
          <Button
            variant="outline-secondary"
            className="lf-password-toggle"
            onClick={onAlternar}
            aria-label={etiquetaAlternar ?? (visible ? "Ocultar contraseña" : "Mostrar contraseña")}
            aria-pressed={visible}
            disabled={disabled}
          >
            {visible ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </Button>
        </InputGroup>
      ) : input}
      {ayuda && <p id={idAyuda} className="lf-ayuda">{ayuda}</p>}
      {error && <p id={idError} className="lf-error">{error}</p>}
    </Form.Group>
  );
}
