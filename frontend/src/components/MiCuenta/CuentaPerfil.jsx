// Mi perfil: el nombre visible es lo único que la persona cambia de su cuenta. Email, rol e inmobiliaria se
// muestran como datos, no como campos deshabilitados: los cambia la administración (/usuarios).
import { useRef, useState } from "react";
import { Form } from "react-bootstrap";
import { useToast } from "../../app/providers/ToastProvider";
import { usernameSchema } from "../../lib/validations/usuario.schema";
import { fmtFecha, rolLabel } from "../../utils/usuarios";
import PanelCuenta from "./PanelCuenta";

const SIN_CONEXION = "No se pudo confirmar el cambio. Revisá tu conexión y volvé a intentarlo.";

/**
 * - usuario: la identidad de la sesión (useAuth).
 * - actualizarPerfil({ username }): devuelve la cuenta actualizada (la misma forma que /auth/me).
 * - onActualizado(): después de guardar, para que la identidad (encabezado, menú de perfil, otras pestañas)
 *   se vuelva a leer.
 */
export default function CuentaPerfil({ usuario, actualizarPerfil, onActualizado }) {
  const { success } = useToast();
  // `base`: el nombre guardado contra el que se compara lo escrito.
  const [base, setBase] = useState(usuario.username);
  const [nombre, setNombre] = useState(usuario.username);
  const [recibido, setRecibido] = useState(usuario.username);
  const [guardando, setGuardando] = useState(false);
  const [errorCampo, setErrorCampo] = useState(null);
  const [error, setError] = useState(null);
  // El estado se actualiza recién en el próximo render: el ref corta un segundo envío inmediato.
  const enCurso = useRef(false);

  // El nombre de la sesión cambió (otra pestaña, o el refresco después de guardar acá): pasa a ser la base.
  // Lo que se estaba escribiendo se conserva; solo un campo sin editar muestra el nombre nuevo.
  if (usuario.username !== recibido) {
    setRecibido(usuario.username);
    setBase(usuario.username);
    if (nombre === base) setNombre(usuario.username);
  }

  const validacion = usernameSchema.safeParse(nombre);
  const limpio = validacion.success ? validacion.data : nombre.trim();
  const tocado = nombre !== base;
  const cambiado = limpio !== base;
  // La regla se muestra mientras se escribe, no antes: un nombre vacío recién borrado ya es un aviso útil.
  const problema = tocado && !validacion.success ? validacion.error.issues[0].message : errorCampo;

  function cancelar() {
    setNombre(base);
    setErrorCampo(null);
    setError(null);
  }

  async function guardar(e) {
    e.preventDefault();
    if (!cambiado || !validacion.success || enCurso.current) return;
    enCurso.current = true;
    setGuardando(true);
    setError(null);
    setErrorCampo(null);
    try {
      const actualizado = await actualizarPerfil({ username: limpio });
      setBase(actualizado.username);
      setNombre(actualizado.username);
      success("Guardamos tu nombre.");
      // Si releer la identidad falla, el nombre ya quedó guardado: se ve en la próxima carga.
      Promise.resolve(onActualizado?.()).catch(() => {});
    } catch (err) {
      // 401 o una sesión que cambió: AuthProvider ya lleva al login o vuelve a montar la pantalla.
      if (err?.status === 401 || err?.name === "AbortError") return;
      // Lo escrito se conserva para reintentar.
      if (err?.campos?.username) setErrorCampo(err.campos.username);
      else setError(err?.sinRespuesta ? SIN_CONEXION : err?.message || SIN_CONEXION);
    } finally {
      enCurso.current = false;
      setGuardando(false);
    }
  }

  const inmobiliaria = usuario.role === "INMOBILIARIA" ? usuario.inmobiliariaNombre || "—" : null;

  return (
    <Form onSubmit={guardar} noValidate>
      <PanelCuenta
        id="mc-perfil"
        titulo="Información personal"
        descripcion="Tu nombre es lo único que podés cambiar desde acá."
        pie={
          <>
            <button type="button" className="btn btn-ghost" onClick={cancelar} disabled={!tocado || guardando}>
              Cancelar
            </button>
            <button type="submit" className="btn btn-primary" disabled={!cambiado || !validacion.success || guardando}>
              {guardando ? "Guardando…" : "Guardar cambios"}
            </button>
          </>
        }
      >
        <div className="mc-columnas">
          <div>
            <Form.Group className="mc-campo" controlId="mc-nombre">
              <Form.Label className="mc-label">Nombre</Form.Label>
              <Form.Control
                className="mc-input"
                value={nombre}
                onChange={(e) => {
                  setNombre(e.target.value);
                  setErrorCampo(null);
                }}
                autoComplete="name"
                aria-invalid={problema ? true : undefined}
                aria-describedby={problema ? "mc-nombre-error" : "mc-nombre-ayuda"}
                disabled={guardando}
              />
              {problema
                ? <p id="mc-nombre-error" className="mc-error-campo">{problema}</p>
                : <p id="mc-nombre-ayuda" className="mc-ayuda">Hasta 30 caracteres. Así te identifican en el sistema.</p>}
            </Form.Group>
            <p className="mc-nota">Para cambiar el correo, el rol o la inmobiliaria, pedíselo a la administración del Club.</p>
            {error && <p className="mc-error" role="alert">{error}</p>}
          </div>

          <div className="mc-lateral">
            <dl className="mc-datos mc-recuadro">
              <div className="mc-dato">
                <dt>Correo electrónico</dt>
                <dd className="mc-dato__largo">{usuario.email}</dd>
              </div>
              <div className="mc-dato">
                <dt>Rol</dt>
                <dd>{rolLabel(usuario.role)}</dd>
              </div>
              {inmobiliaria && (
                <div className="mc-dato">
                  <dt>Inmobiliaria</dt>
                  <dd className="mc-dato__largo">{inmobiliaria}</dd>
                </div>
              )}
              <div className="mc-dato">
                <dt>Miembro desde</dt>
                <dd>{fmtFecha(usuario.createdAt)}</dd>
              </div>
            </dl>
          </div>
        </div>
      </PanelCuenta>
    </Form>
  );
}
