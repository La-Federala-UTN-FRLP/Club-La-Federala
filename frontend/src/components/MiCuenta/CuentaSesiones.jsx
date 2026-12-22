// Sesiones abiertas de la cuenta (GET /cuenta/sesiones). La actual va primero y no se cierra desde acá (se
// cierra con el logout); las demás se cierran de a una o todas juntas, siempre con confirmación.
import { useCallback, useEffect, useRef, useState } from "react";
import { LogOut } from "lucide-react";
import { useToast } from "../../app/providers/ToastProvider";
import EliminarBase from "../Cards/Base/EliminarBase";
import { etiquetaDispositivo, momento, ordenarSesiones } from "../../utils/cuenta";
import PanelCuenta from "./PanelCuenta";
import SesionItem from "./SesionItem";

const plural = (n) => (n === 1 ? "1 sesión" : `${n} sesiones`);
const ERROR_DE_CARGA = "Intentá de nuevo en unos minutos.";

/**
 * - listarSesiones({ signal }): las sesiones vigentes, con la actual marcada.
 * - revocarSesion(id): { revocada } (false si ya estaba cerrada o vencida). Un 404: ya no existe.
 * - revocarOtrasSesiones(): { revocadas }.
 */
export default function CuentaSesiones({ listarSesiones, revocarSesion, revocarOtrasSesiones }) {
  const { success, info } = useToast();
  const [carga, setCarga] = useState(() => ({ sesiones: null, error: null, ahora: new Date() }));
  // Cada pedido de la lista; `silencioso`: después de cerrar sesiones, sin volver a mostrar "Cargando…".
  const [pedido, setPedido] = useState({ n: 0, silencioso: false });
  const [confirmar, setConfirmar] = useState(null); // { tipo: "una", sesion } | { tipo: "otras" }
  const [procesando, setProcesando] = useState(false);
  const [errorDialogo, setErrorDialogo] = useState(null);
  // El estado se actualiza recién en el próximo render: el ref corta una segunda confirmación inmediata.
  const enCurso = useRef(false);

  useEffect(() => {
    // Al desmontar o pedir de nuevo, la consulta anterior se cancela: una respuesta vieja no pisa la lista.
    const controller = new AbortController();
    if (!pedido.silencioso) setCarga((c) => ({ ...c, sesiones: null, error: null }));
    listarSesiones({ signal: controller.signal })
      .then((sesiones) => {
        if (!controller.signal.aborted) setCarga({ sesiones: ordenarSesiones(sesiones), error: null, ahora: new Date() });
      })
      .catch((e) => {
        // Cancelada, de una sesión anterior o con la sesión cerrada (401, que ya lleva al login): nada que mostrar.
        if (controller.signal.aborted || e?.name === "AbortError" || e?.status === 401) return;
        // Si falla la recarga posterior a un cierre, queda la lista que ya se actualizó acá.
        if (pedido.silencioso) return;
        setCarga((c) => ({ ...c, error: e?.message || ERROR_DE_CARGA }));
      });
    return () => controller.abort();
  }, [listarSesiones, pedido]);

  const recargar = (silencioso) => setPedido((p) => ({ n: p.n + 1, silencioso }));

  const { sesiones, error, ahora } = carga;
  const otras = sesiones?.filter((s) => !s.actual) ?? [];
  const quitar = (filtro) => setCarga((c) => ({ ...c, sesiones: c.sesiones?.filter(filtro) ?? null }));

  const cerrarDialogo = useCallback(() => {
    if (procesando) return;
    setConfirmar(null);
    setErrorDialogo(null);
  }, [procesando]);

  async function confirmarCierre() {
    if (enCurso.current || !confirmar) return;
    enCurso.current = true;
    setProcesando(true);
    setErrorDialogo(null);
    try {
      if (confirmar.tipo === "una") {
        const { sesion } = confirmar;
        const etiqueta = etiquetaDispositivo(sesion.dispositivo);
        try {
          const { revocada } = await revocarSesion(sesion.id);
          if (revocada) success(`Cerramos la sesión de ${etiqueta}.`);
          else info(`La sesión de ${etiqueta} ya estaba cerrada o venció.`);
        } catch (e) {
          if (e?.status !== 404) throw e;
          info(`La sesión de ${etiqueta} ya no existe.`);
        }
        quitar((s) => s.id !== sesion.id);
      } else {
        const { revocadas } = await revocarOtrasSesiones();
        quitar((s) => s.actual);
        if (revocadas > 0) success(`Cerramos ${plural(revocadas)}. Esta sigue abierta.`);
        else info("No había otras sesiones abiertas: las que se veían ya se habían cerrado o vencido.");
      }
      setConfirmar(null);
      // Lo que diga el backend ahora: pudo haber sesiones nuevas o vencidas mientras tanto.
      recargar(true);
    } catch (e) {
      // 401 o una sesión que cambió: AuthProvider ya lleva al login o vuelve a montar la pantalla.
      if (e?.status === 401 || e?.name === "AbortError") return;
      setErrorDialogo(e?.message || "No se pudo cerrar. Intentá de nuevo.");
    } finally {
      enCurso.current = false;
      setProcesando(false);
    }
  }

  let contenido;
  if (error) {
    contenido = (
      <div className="mc-carga-error" role="alert">
        <p className="mc-error">No se pudieron cargar las sesiones. {error}</p>
        <button type="button" className="btn btn-ghost" onClick={() => recargar(false)}>Reintentar</button>
      </div>
    );
  } else if (sesiones === null) {
    contenido = (
      <div className="mc-cargando" role="status">
        <span className="spinner-border spinner-border-sm" aria-hidden />
        <span>Cargando sesiones…</span>
      </div>
    );
  } else {
    contenido = (
      <>
        <ul className="mc-sesiones" aria-label="Sesiones abiertas">
          {sesiones.map((s) => (
            <SesionItem key={s.id} sesion={s} ahora={ahora} cerrando={procesando} onCerrar={(sesion) => setConfirmar({ tipo: "una", sesion })} />
          ))}
        </ul>
        {otras.length === 0 && <p className="mc-nota">No hay otras sesiones abiertas con tu cuenta.</p>}
        <p className="mc-nota">Para cerrar esta sesión, usá <strong>Cerrar sesión</strong> en el menú de tu perfil.</p>
      </>
    );
  }

  const una = confirmar?.tipo === "una" ? confirmar.sesion : null;

  return (
    <>
      <PanelCuenta
        id="mc-sesiones"
        titulo="Sesiones activas"
        descripcion="Dónde está abierta tu cuenta ahora. Si no reconocés alguna, cerrala y cambiá tu contraseña."
        accion={
          otras.length > 0 && (
            <button type="button" className="btn btn-ghost mc-boton-icono" onClick={() => setConfirmar({ tipo: "otras" })} disabled={procesando}>
              <LogOut aria-hidden /><span>Cerrar las demás sesiones</span>
            </button>
          )
        }
      >
        {contenido}
      </PanelCuenta>

      <EliminarBase
        open={!!confirmar}
        closeOnEscape
        title={una ? "Cerrar sesión" : "Cerrar las demás sesiones"}
        message={
          una
            ? `¿Cerrar la sesión de ${etiquetaDispositivo(una.dispositivo)}?`
            : `Se van a cerrar ${plural(otras.length)} en otros dispositivos o navegadores.`
        }
        details={una ? [`Iniciada ${momento(una.createdAt, ahora)}`, `Última actividad ${momento(una.lastActivityAt, ahora)}`] : []}
        noteBold={una ? "Quien la esté usando va a tener que volver a iniciar sesión." : "Esta sesión sigue abierta."}
        error={errorDialogo}
        confirmLabel={una ? "Cerrar sesión" : "Cerrar las demás"}
        loading={procesando}
        loadingLabel="Cerrando…"
        onConfirm={confirmarCierre}
        onCancel={cerrarDialogo}
      />
    </>
  );
}
