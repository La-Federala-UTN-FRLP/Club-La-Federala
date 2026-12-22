// Seguridad: cambiar la propia contraseña sabiendo la actual (POST /cuenta/password). Un cambio correcto
// cierra todas las sesiones, también esta: se vuelve al login para entrar con la contraseña nueva.
//
// Las contraseñas viven solo en el estado de este formulario: no se guardan en ningún almacenamiento, no van
// en la URL ni en el aviso entre pestañas, y se borran apenas el pedido termina bien o queda incierto.
import { useEffect, useRef, useState } from "react";
import { Form } from "react-bootstrap";
import { Info, TriangleAlert } from "lucide-react";
import CampoContrasena from "../Acceso/CampoContrasena";
import { problemasDeCambio, REQUISITOS_PASSWORD } from "../../lib/validations/password";
import { esperaLegible } from "../../utils/cuenta";
import PanelCuenta from "./PanelCuenta";

const VACIO = { passwordActual: "", passwordNueva: "", confirmacion: "" };
const CAMPOS = ["passwordActual", "passwordNueva", "confirmacion"];
const LIMITE_POR_DEFECTO_S = 60;

/**
 * Espera después de un 429. Se guarda el instante en que vence y lo que falta se calcula con el reloj: si la
 * pestaña queda en segundo plano, el navegador espacia los timers, pero la cuenta no se atrasa.
 */
function useEspera() {
  const [hasta, setHasta] = useState(0);
  const [ahora, setAhora] = useState(0);
  useEffect(() => {
    if (!hasta) return undefined;
    const tic = () => {
      const t = Date.now();
      setAhora(t);
      if (t >= hasta) setHasta(0);
    };
    const id = setInterval(tic, 500);
    document.addEventListener("visibilitychange", tic);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tic);
    };
  }, [hasta]);
  const segundos = hasta ? Math.max(0, Math.ceil((hasta - ahora) / 1000)) : 0;
  const esperar = (s) => {
    const t = Date.now();
    setAhora(t);
    setHasta(t + s * 1000);
  };
  return [segundos, esperar];
}

/**
 * - cambiarPassword({ passwordActual, passwordNueva }): resuelve si se cambió. Sus errores traen `status`,
 *   `code`, `campos`, `retryAfterSeconds` y `resultadoIncierto` (no se sabe si el servidor lo aplicó).
 * - verificarSesion(): relee la identidad (/auth/me). Si la sesión ya no vale, AuthProvider la cierra y lleva
 *   al login; si resuelve, sigue abierta.
 * - onCambiada(): después de un cambio confirmado. Cierra la sesión local y lleva al login.
 */
export default function CuentaSeguridad({ cambiarPassword, verificarSesion, onCambiada }) {
  const [valores, setValores] = useState(VACIO);
  const [visibles, setVisibles] = useState({});
  const [errores, setErrores] = useState({});
  const [intentado, setIntentado] = useState(false);
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [incierto, setIncierto] = useState(false);
  const [verificacion, setVerificacion] = useState(null); // verificando | abierta | error
  // El estado se actualiza recién en el próximo render: el ref corta un segundo envío inmediato.
  const enCurso = useRef(false);

  const [espera, esperar] = useEspera();
  const bloqueado = espera > 0;

  // Un error del servidor enfoca su campo, pero recién cuando el formulario se vuelve a habilitar: mientras
  // envía, los campos están deshabilitados y no reciben el foco.
  const enfocarAlTerminar = useRef(null);
  useEffect(() => {
    if (enviando || !enfocarAlTerminar.current) return;
    document.getElementById(`mc-${enfocarAlTerminar.current}`)?.focus();
    enfocarAlTerminar.current = null;
  }, [enviando]);

  function cambiar(campo, valor) {
    const siguientes = { ...valores, [campo]: valor };
    setValores(siguientes);
    // Después del primer intento, los avisos se actualizan mientras se corrige; los del servidor se van al tocar su campo.
    setErrores((prev) => (intentado ? problemasDeCambio(siguientes) : { ...prev, [campo]: undefined }));
  }

  function limpiar() {
    setValores(VACIO);
    setErrores({});
    setIntentado(false);
    setError(null);
    setVisibles({});
  }

  // Solo lee la sesión: el cambio nunca se reintenta solo.
  async function verificar() {
    setVerificacion("verificando");
    try {
      await verificarSesion();
      setVerificacion("abierta");
    } catch (err) {
      if (err?.name !== "AbortError") setVerificacion("error");
    }
  }

  async function enviar(e) {
    e.preventDefault();
    if (enCurso.current || bloqueado) return;
    const problemas = problemasDeCambio(valores);
    setIntentado(true);
    setErrores(problemas);
    setError(null);
    const primero = CAMPOS.find((c) => problemas[c]);
    if (primero) return void document.getElementById(`mc-${primero}`)?.focus();

    enCurso.current = true;
    setEnviando(true);
    try {
      await cambiarPassword({ passwordActual: valores.passwordActual, passwordNueva: valores.passwordNueva });
      setValores(VACIO);
      onCambiada();
    } catch (err) {
      if (err?.status === 401 || err?.name === "AbortError") {
        // La sesión ya no vale o cambió: AuthProvider lleva al login o vuelve a montar la pantalla.
        setValores(VACIO);
      } else if (err?.resultadoIncierto) {
        setValores(VACIO);
        setIncierto(true);
        verificar();
      } else if (err?.status === 429) {
        esperar(Math.ceil(err.retryAfterSeconds ?? LIMITE_POR_DEFECTO_S));
      } else if (err?.code === "PASSWORD_ACTUAL_INCORRECTA" || err?.campos?.passwordActual || err?.campos?.passwordNueva) {
        const delServidor = err.code === "PASSWORD_ACTUAL_INCORRECTA"
          ? { passwordActual: err.message }
          : { passwordActual: err.campos.passwordActual, passwordNueva: err.campos.passwordNueva };
        setErrores(delServidor);
        setIntentado(false);
        enfocarAlTerminar.current = CAMPOS.find((c) => delServidor[c]);
      } else {
        // 409 (la contraseña cambió durante el pedido), 403 o un error sin detalle: lo escrito se conserva.
        setError(err?.message || "No se pudo cambiar la contraseña. Intentá de nuevo.");
      }
    } finally {
      enCurso.current = false;
      setEnviando(false);
    }
  }

  if (incierto) {
    let texto;
    let acciones;
    if (verificacion === "abierta") {
      texto = "Tu sesión sigue abierta, así que por ahora la contraseña no cambió. Si el pedido anterior todavía se está "
        + "procesando, la sesión puede cerrarse en unos segundos: esperá un momento y verificá de nuevo antes de volver a intentarlo.";
      acciones = (
        <>
          <button type="button" className="btn btn-ghost" onClick={verificar}>Verificar de nuevo</button>
          <button type="button" className="btn btn-primary" onClick={() => { setIncierto(false); setVerificacion(null); limpiar(); }}>
            Volver al formulario
          </button>
        </>
      );
    } else {
      texto = verificacion === "error"
        ? "Se perdió la conexión antes de recibir la respuesta y no pudimos verificar tu sesión: la contraseña puede haber "
          + "cambiado o no. Revisá tu conexión y verificá de nuevo antes de volver a intentarlo."
        : "Se perdió la conexión antes de recibir la respuesta: la contraseña puede haber cambiado o no. Estamos verificando tu sesión…";
      acciones = (
        <button type="button" className="btn btn-primary" onClick={verificar} disabled={verificacion === "verificando"}>
          {verificacion === "verificando" ? "Verificando…" : "Verificar de nuevo"}
        </button>
      );
    }
    return (
      <PanelCuenta id="mc-seguridad" titulo="Contraseña" pie={acciones}>
        <div className="mc-resultado mc-resultado--aviso" role="status">
          <TriangleAlert className="mc-resultado__icono" aria-hidden />
          <div>
            <p className="mc-resultado__titulo">No pudimos confirmar el cambio</p>
            <p className="mc-resultado__texto">{texto}</p>
          </div>
        </div>
      </PanelCuenta>
    );
  }

  const campo = (nombre, props) => (
    <CampoContrasena
      id={`mc-${nombre}`}
      value={valores[nombre]}
      onChange={(v) => cambiar(nombre, v)}
      visible={!!visibles[nombre]}
      onAlternar={() => setVisibles((v) => ({ ...v, [nombre]: !v[nombre] }))}
      error={errores[nombre]}
      disabled={enviando}
      className="mc-campo"
      {...props}
    />
  );

  const vacio = CAMPOS.every((c) => !valores[c]);

  return (
    <Form onSubmit={enviar} noValidate>
      <PanelCuenta
        id="mc-seguridad"
        titulo="Contraseña"
        descripcion="Para cambiarla necesitás la contraseña actual."
        pie={
          <>
            <button type="button" className="btn btn-ghost" onClick={limpiar} disabled={vacio || enviando}>Cancelar</button>
            <button type="submit" className="btn btn-primary" disabled={enviando || bloqueado}>
              {enviando ? "Cambiando…" : "Cambiar contraseña"}
            </button>
          </>
        }
      >
        <div className="mc-columnas">
          <div>
            {campo("passwordActual", { label: "Contraseña actual", autoComplete: "current-password" })}
            {campo("passwordNueva", { label: "Contraseña nueva", autoComplete: "new-password", ayuda: REQUISITOS_PASSWORD })}
            {campo("confirmacion", { label: "Repetí la contraseña nueva", autoComplete: "new-password" })}
            {bloqueado && (
              <p className="mc-error" role="status">
                Hiciste demasiados intentos. Podés volver a intentar en {esperaLegible(espera)}.
              </p>
            )}
            {error && <p className="mc-error" role="alert">{error}</p>}
          </div>

          <div className="mc-lateral">
            <p className="mc-aviso">
              <Info className="mc-aviso__icono" aria-hidden />
              <span>Al cambiarla se cierran todas tus sesiones, incluida esta. Después vas a tener que iniciar sesión con la contraseña nueva.</span>
            </p>
            <aside className="mc-recuadro" aria-label="Cómo elegirla">
              <p className="mc-recuadro__titulo">Cómo elegirla</p>
              <ul>
                <li>No hace falta combinar mayúsculas, números ni símbolos.</li>
                <li>No vence: no tenés que cambiarla cada cierto tiempo.</li>
                <li>Las contraseñas demasiado comunes se rechazan.</li>
                <li>Podés pegarla desde un gestor de contraseñas.</li>
              </ul>
            </aside>
          </div>
        </div>
      </PanelCuenta>
    </Form>
  );
}
