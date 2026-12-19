// Edición de una cuenta: nombre, email, rol e inmobiliaria. El estado y la contraseña tienen sus propias
// operaciones. Avisa cuando el cambio corta el acceso: email, rol o inmobiliaria. Solo envía lo que cambió.
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import EditarBase from "../Base/EditarBase.jsx";
import UsuarioCampos from "./UsuarioCampos.jsx";
import EstadoUsuarioBadge from "../../Table/TablaUsuarios/cells/EstadoUsuarioBadge.jsx";
import { formularioDeUsuario, marcarErroresDelBackend, reconciliarEdicionUsuario, usuarioCambios, usuarioSchema } from "../../../lib/validations/usuario.schema.js";
import "./usuarios.css";

const CAMPOS = ["username", "email", "rol", "inmobiliariaId"];
const CONFLICTO_EDICION = "La cuenta cambió mientras la editabas. Revisá los datos actualizados antes de volver a guardar.";

function mismaCuenta(a, b) {
  const fa = formularioDeUsuario(a);
  const fb = formularioDeUsuario(b);
  return CAMPOS.every((campo) => fa[campo] === fb[campo])
    && a.estado === b.estado
    && a.inmobiliaria?.estadoOperativo === b.inmobiliaria?.estadoOperativo
    && a.inmobiliaria?.nombre === b.inmobiliaria?.nombre;
}

/**
 * `guardar(usuario, cambios)` aplica la edición. `esPropia`: la cuenta es la de quien opera; si el cambio
 * cierra sesiones, cierra también la suya.
 */
export default function UsuarioEditarCard({ usuario, roles, inmobiliarias, guardar, onClose, esPropia = false }) {
  const [error, setError] = useState(null);
  const [referencia, setReferencia] = useState(usuario);
  const [conflicto, setConflicto] = useState(false);
  const enviando = useRef(false);
  const inicial = formularioDeUsuario(referencia);
  const { control, register, handleSubmit, watch, reset, getValues, setValue, setError: marcarCampo, formState: { errors, isSubmitting, isDirty } } = useForm({
    resolver: zodResolver(usuarioSchema),
    defaultValues: inicial,
  });

  // Un 409 recarga el listado: la card sigue montada y recibe la cuenta nueva. Se reconcilia contra la
  // referencia de esta edición, no contra los valores viejos del formulario.
  useEffect(() => {
    if (usuario.id !== referencia.id) return;
    if (mismaCuenta(usuario, referencia)) {
      if (usuario !== referencia) setReferencia(usuario);
      return;
    }
    const { formulario, conflictos } = reconciliarEdicionUsuario(referencia, usuario, getValues());
    const servidor = formularioDeUsuario(usuario);
    reset(servidor);
    CAMPOS.forEach((campo) => {
      if (String(formulario[campo] ?? "") !== String(servidor[campo] ?? "")) {
        setValue(campo, formulario[campo], { shouldDirty: true });
      }
    });
    setReferencia(usuario);
    setConflicto(conflictos.length > 0);
    if (conflictos.length > 0) setError(CONFLICTO_EDICION);
  }, [usuario, referencia, getValues, reset, setValue]);

  const actual = watch();
  const cortaAcceso =
    actual.email?.trim().toLowerCase() !== referencia.email ||
    actual.rol !== referencia.role ||
    (actual.rol === "INMOBILIARIA" && actual.inmobiliariaId !== inicial.inmobiliariaId);

  // Operativas, más la actual aunque esté de baja: conservarla es válido, elegir otra de baja no. La actual
  // sale de la cuenta, que trae su estado: el catálogo solo tiene las operativas.
  const actualDeBaja = referencia.inmobiliaria?.estadoOperativo === "ELIMINADO";
  const opciones = [
    ...inmobiliarias.filter((i) => i.estado !== "ELIMINADO" && i.id !== referencia.inmobiliaria?.id),
    ...(referencia.inmobiliaria ? [{ id: referencia.inmobiliaria.id, nombre: referencia.inmobiliaria.nombre, estado: actualDeBaja ? "ELIMINADO" : "OPERATIVO" }] : []),
  ].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  const restablecer = () => {
    reset(formularioDeUsuario(referencia));
    setConflicto(false);
    setError(null);
  };

  const onSubmit = async (datos) => {
    if (enviando.current) return;
    if (conflicto) {
      setError(CONFLICTO_EDICION);
      return;
    }
    const cambios = usuarioCambios(referencia, datos);
    if (!cambios) return onClose();
    enviando.current = true;
    setError(null);
    try {
      await guardar(referencia, cambios);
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
      title={`Editar usuario: ${referencia.username}`}
      width="min(640px, 92vw)"
      onCancel={onClose}
      onSave={handleSubmit(onSubmit)}
      onReset={isDirty || conflicto ? restablecer : undefined}
      saving={isSubmitting}
      headerRight={<EstadoUsuarioBadge estado={referencia.estado} />}
      closeOnEscape
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <UsuarioCampos control={control} register={register} errors={errors} rol={actual.rol} roles={roles} inmobiliarias={opciones} idPrefix="usr-editar" />
        {cortaAcceso ? (
          <div className="venta-alert venta-alert--warning" role="status" style={{ margin: "20px 0 0" }}>
            {esPropia
              ? "Es tu cuenta: al guardar se cierran todas tus sesiones, también esta, y se invalidan tus enlaces sin usar. Vas a tener que volver a iniciar sesión."
              : `Al guardar se cierran todas las sesiones de ${referencia.username} y se invalidan sus enlaces de acceso sin usar.`}
            {actual.email?.trim().toLowerCase() !== referencia.email && (esPropia ? " Vas a entrar con el email nuevo." : " Va a entrar con el email nuevo.")}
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
