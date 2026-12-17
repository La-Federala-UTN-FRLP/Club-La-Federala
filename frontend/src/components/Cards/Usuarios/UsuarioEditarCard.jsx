// Edición de una cuenta: nombre, email, rol e inmobiliaria. El estado y la contraseña tienen sus propias
// operaciones. Avisa cuando el cambio corta el acceso: email, rol o inmobiliaria. Solo envía lo que cambió.
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import EditarBase from "../Base/EditarBase.jsx";
import UsuarioCampos from "./UsuarioCampos.jsx";
import EstadoUsuarioBadge from "../../Table/TablaUsuarios/cells/EstadoUsuarioBadge.jsx";
import { marcarErroresDelBackend, usuarioCambios, usuarioSchema } from "../../../lib/validations/usuario.schema.js";
import "./usuarios.css";

/**
 * `guardar(usuario, cambios)` aplica la edición. `esPropia`: la cuenta es la de quien opera; si el cambio
 * cierra sesiones, cierra también la suya.
 */
export default function UsuarioEditarCard({ usuario, roles, inmobiliarias, guardar, onClose, esPropia = false }) {
  const [error, setError] = useState(null);
  const enviando = useRef(false);
  const inicial = {
    username: usuario.username,
    email: usuario.email,
    rol: usuario.role,
    inmobiliariaId: usuario.inmobiliaria ? String(usuario.inmobiliaria.id) : "",
  };
  const { control, register, handleSubmit, watch, reset, setError: marcarCampo, formState: { errors, isSubmitting, isDirty } } = useForm({
    resolver: zodResolver(usuarioSchema),
    defaultValues: inicial,
  });

  const actual = watch();
  const cortaAcceso =
    actual.email?.trim().toLowerCase() !== usuario.email ||
    actual.rol !== usuario.role ||
    (actual.rol === "INMOBILIARIA" && actual.inmobiliariaId !== inicial.inmobiliariaId);

  // Operativas, más la actual aunque esté de baja: conservarla es válido, elegir otra de baja no. La actual
  // sale de la cuenta, que trae su estado: el catálogo solo tiene las operativas.
  const actualDeBaja = usuario.inmobiliaria?.estadoOperativo === "ELIMINADO";
  const opciones = [
    ...inmobiliarias.filter((i) => i.estado !== "ELIMINADO" && i.id !== usuario.inmobiliaria?.id),
    ...(usuario.inmobiliaria ? [{ id: usuario.inmobiliaria.id, nombre: usuario.inmobiliaria.nombre, estado: actualDeBaja ? "ELIMINADO" : "OPERATIVO" }] : []),
  ].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  const onSubmit = async (datos) => {
    if (enviando.current) return;
    const cambios = usuarioCambios(usuario, datos);
    if (!cambios) return onClose();
    enviando.current = true;
    setError(null);
    try {
      await guardar(usuario, cambios);
      onClose();
    } catch (e) {
      if (e?.name === "AbortError" || e?.status === 401) return; // la sesión cambió: la pantalla se vuelve a montar
      // El formulario queda abierto con lo que se escribió: un 409 (email registrado, último administrador,
      // inmobiliaria de baja) se corrige acá, sin informar un éxito que no hubo.
      marcarErroresDelBackend(marcarCampo, e);
      setError(e?.message || "No se pudieron guardar los cambios.");
    } finally {
      enviando.current = false;
    }
  };

  return (
    <EditarBase
      open
      title={`Editar usuario: ${usuario.username}`}
      width="min(640px, 92vw)"
      onCancel={onClose}
      onSave={handleSubmit(onSubmit)}
      onReset={isDirty ? () => reset(inicial) : undefined}
      saving={isSubmitting}
      headerRight={<EstadoUsuarioBadge estado={usuario.estado} />}
      closeOnEscape
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <UsuarioCampos control={control} register={register} errors={errors} rol={actual.rol} roles={roles} inmobiliarias={opciones} idPrefix="usr-editar" />
        {cortaAcceso ? (
          <div className="venta-alert venta-alert--warning" role="status" style={{ margin: "20px 0 0" }}>
            {esPropia
              ? "Es tu cuenta: al guardar se cierran todas tus sesiones, también esta, y se invalidan tus enlaces sin usar. Vas a tener que volver a iniciar sesión."
              : `Al guardar se cierran todas las sesiones de ${usuario.username} y se invalidan sus enlaces de acceso sin usar.`}
            {actual.email?.trim().toLowerCase() !== usuario.email && (esPropia ? " Vas a entrar con el email nuevo." : " Va a entrar con el email nuevo.")}
          </div>
        ) : (
          <p className="usr-texto usr-texto--muted" style={{ margin: "18px 0 0" }}>
            Cambiar el email, el rol o la inmobiliaria cierra las sesiones de la cuenta e invalida sus enlaces.
            Cambiar solo el nombre no afecta el acceso.
          </p>
        )}
        {error && <div className="usr-error" role="alert">{error}</div>}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </EditarBase>
  );
}
