// Alta de una cuenta. Nace pendiente de activación y sin contraseña: después del alta, la misma card
// muestra el resumen compacto de la cuenta y ofrece generar el enlace de activación desde el footer.
// Son dos operaciones: si el enlace falla, la cuenta ya existe y solo se reintenta el enlace.
import { useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import EditarBase from "../Base/EditarBase.jsx";
import UsuarioCampos from "./UsuarioCampos.jsx";
import EnlaceAccesoPanel, { Destinatario, textoGenerar } from "./EnlaceAccesoPanel.jsx";
import { useEmisionEnlace } from "./useEmisionEnlace.js";
import { marcarErroresDelBackend, usuarioBody, usuarioSchema } from "../../../lib/validations/usuario.schema.js";
import "./usuarios.css";

function Creado({ usuario, emitir, onClose }) {
  const emision = useEmisionEnlace(() => emitir(usuario, "ACTIVACION"));
  const generando = emision.fase === "generando";
  return (
    <EditarBase
      open
      title="Usuario creado"
      width="min(640px, 92vw)"
      onCancel={onClose}
      saving={generando}
      // Mismo orden que los demás diálogos: cerrar y, a su derecha, la acción. Generado el enlace, solo "Listo".
      onSave={emision.generar}
      saveButtonText={emision.enlace ? null : textoGenerar(emision.fase, "ACTIVACION")}
      savingText="Generando…"
      cancelText={emision.enlace ? "Listo" : "Cerrar"}
      closeOnBackdrop={!emision.enlace}
      closeOnEscape
    >
      <p className="usr-ok">
        <span className="usr-ok__check" aria-hidden><Check size={18} /></span>
        La cuenta se creó correctamente.
      </p>
      <Destinatario usuario={usuario} />
      <h3 className="venta-section-title">Enlace de activación</h3>
      {!emision.enlace && (
        <p className="usr-texto usr-texto--muted">Podés generarlo ahora o más tarde desde la lista de usuarios.</p>
      )}
      <EnlaceAccesoPanel usuario={usuario} tipo="ACTIVACION" emision={emision} etiquetaVisible={false} />
    </EditarBase>
  );
}

/**
 * `crear(body)` devuelve la cuenta creada; `onRevisar()` cierra la card y recarga el listado, para el caso en
 * que no se sabe si el alta llegó a hacerse.
 */
export default function UsuarioCrearCard({ roles, inmobiliarias, inmobiliariaInicial, crear, emitir, onClose, onRevisar }) {
  const [creado, setCreado] = useState(null);
  const [error, setError] = useState(null);
  // Sin respuesta o 2xx ilegible: la cuenta pudo haberse creado. No se reintenta el POST, ni solo ni con un
  // clic: primero hay que mirar el listado. Tampoco se genera un enlace sin la identidad confirmada.
  const [sinConfirmacion, setSinConfirmacion] = useState(null);
  const enviando = useRef(false);
  const unaSolaOpcion = roles.length === 1 ? roles[0] : "";
  const { control, register, handleSubmit, watch, setError: marcarCampo, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(usuarioSchema),
    defaultValues: {
      username: "",
      email: "",
      // Desde la ficha de una inmobiliaria operativa: la cuenta nueva ya viene asociada a ella.
      rol: inmobiliariaInicial != null && roles.includes("INMOBILIARIA") ? "INMOBILIARIA" : unaSolaOpcion,
      inmobiliariaId: inmobiliariaInicial != null ? String(inmobiliariaInicial) : "",
    },
  });

  if (creado) return <Creado usuario={creado} emitir={emitir} onClose={onClose} />;

  const onSubmit = async (datos) => {
    // El estado de envío llega en el próximo render: el ref corta un segundo envío inmediato (Enter + clic).
    if (enviando.current || sinConfirmacion) return;
    enviando.current = true;
    setError(null);
    try {
      setCreado(await crear(usuarioBody(datos)));
    } catch (e) {
      if (e?.name === "AbortError" || e?.status === 401) return; // la sesión cambió: la pantalla se vuelve a montar
      if (e?.sinRespuesta) return setSinConfirmacion("sin-respuesta");
      if (e?.resultadoIncierto) return setSinConfirmacion("incierto");
      marcarErroresDelBackend(marcarCampo, e);
      // Los valores quedan como estaban: email repetido, rol no permitido o inmobiliaria de baja se corrigen acá.
      setError(e?.message || "No se pudo crear el usuario.");
    } finally {
      enviando.current = false;
    }
  };

  return (
    <EditarBase
      open
      title="Nuevo usuario"
      width="min(640px, 92vw)"
      onCancel={onClose}
      onSave={handleSubmit(onSubmit)}
      saving={isSubmitting}
      savingText="Creando…"
      saveButtonText={sinConfirmacion ? null : "Crear usuario"}
      cancelText={sinConfirmacion ? "Cerrar" : "Cancelar"}
      closeOnEscape
    >
      <form onSubmit={handleSubmit(onSubmit)} noValidate>
        <UsuarioCampos
          control={control}
          register={register}
          errors={errors}
          rol={watch("rol")}
          roles={roles}
          inmobiliarias={inmobiliarias.filter((i) => i.estado !== "ELIMINADO")}
          idPrefix="usr-nuevo"
        />
        <div className="venta-alert venta-alert--info" style={{ margin: "20px 0 0" }}>
          El usuario establecerá su contraseña mediante un enlace de activación.
        </div>
        {error && <div className="usr-error" role="alert">{error}</div>}
        {sinConfirmacion && (
          <div className="venta-alert venta-alert--warning usr-scope" role="alert" style={{ margin: "14px 0 0" }}>
            <p style={{ margin: "0 0 10px" }}>
              {sinConfirmacion === "incierto"
                ? "No se pudo confirmar si la cuenta se creó. Revisá el listado antes de volver a intentarlo, para no crearla dos veces."
                : "No llegó la respuesta del servidor: la cuenta pudo haberse creado o no. Revisá el listado antes de volver a intentarlo, para no crearla dos veces."}
            </p>
            <button type="button" className="tl-btn tl-btn--soft" onClick={onRevisar}>Revisar el listado</button>
          </div>
        )}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </EditarBase>
  );
}
