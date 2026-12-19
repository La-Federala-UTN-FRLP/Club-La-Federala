// src/pages/UsarEnlace.jsx
// Pantallas públicas /activar y /recuperar: la persona elige su contraseña con el enlace que le entregó un
// operador (D4.3A). No inicia sesión: después entra por el Login.
//
// La credencial llega en el fragmento (#token=…), que el navegador no envía al servidor:
// - Se lee una vez, se guarda solo en el estado de este componente y se quita de la URL (history.replaceState,
//   vía React Router) para que no quede en el historial ni en una captura. No va a query params, storage,
//   logs ni toasts.
// - No se consume al abrir la página ni hay prevalidación: se usa recién al enviar el formulario.
// - Se descarta al terminar bien o ante un rechazo definitivo. Ante un error que permite reintentar
//   (conexión, servidor, límite de intentos, contraseña rechazada) se conserva para no pedir otro enlace.
// - Si se recarga después de limpiar la URL, ya no está: se pide volver a abrir el enlace original.
// - Otro enlace en la misma pestaña abre un ciclo nuevo: se limpia el formulario y se ignoran las
//   respuestas del anterior, aunque el navegador no haya podido cancelar el pedido.
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../app/providers/AuthProvider";
import { apiUsarEnlace, ENLACE_INVALIDO } from "../lib/auth/api";
import { esCredencialDeEnlace, tokenDelFragmento } from "../utils/usuarios";
import PantallaAcceso from "../components/Acceso/PantallaAcceso";
import FormularioContrasena from "../components/Acceso/FormularioContrasena";

const TEXTOS = {
  ACTIVACION: {
    titulo: "Activar tu cuenta",
    intro: "Elegí la contraseña con la que vas a iniciar sesión en La Federala.",
    boton: "Activar cuenta",
    enviando: "Activando…",
    exito: "Tu cuenta quedó activada.",
    detalle: "Ya podés iniciar sesión con tu email y la contraseña que elegiste.",
    cuenta: "la cuenta que activaste",
  },
  RECUPERACION: {
    titulo: "Elegir una contraseña nueva",
    intro: "Elegí una contraseña nueva para tu cuenta. La anterior deja de servir cuando la guardes.",
    boton: "Guardar contraseña",
    enviando: "Guardando…",
    exito: "Tu contraseña se actualizó.",
    detalle: "Por seguridad se cerraron todas las sesiones que estaban abiertas con tu cuenta. Iniciá sesión con la contraseña nueva.",
    cuenta: "tu cuenta",
  },
};

/** Lee el fragmento una sola vez. Un valor sin forma de credencial no se envía: es un enlace que no sirve. */
function leerEnlace(hash) {
  const token = tokenDelFragmento(hash);
  if (!token) return { token: null, fase: "sin-enlace" };
  if (!esCredencialDeEnlace(token)) return { token: null, fase: "invalido" };
  return { token, fase: "formulario" };
}

export default function UsarEnlace({ tipo }) {
  const { loading } = useAuth();
  // AuthProvider vuelve a montar todo cuando termina de comprobar la sesión (la clave es la identidad). Si el
  // fragmento se leyera y limpiara antes, ese segundo montaje ya no lo encontraría: se espera.
  if (loading) {
    return (
      <PantallaAcceso titulo={TEXTOS[tipo].titulo}>
        <p className="lf-texto" role="status">Cargando…</p>
      </PantallaAcceso>
    );
  }
  return <UsoDelEnlace tipo={tipo} />;
}

function UsoDelEnlace({ tipo }) {
  const textos = TEXTOS[tipo];
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  // useState conserva lo leído aunque React StrictMode repita el efecto que limpia la URL.
  const [{ token, fase }, setEnlace] = useState(() => leerEnlace(location.hash));
  const [error, setError] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [esperaHasta, setEsperaHasta] = useState(0);
  const [ciclo, setCiclo] = useState(0);
  const tokenActual = useRef(token);
  const pedidoActual = useRef(0);
  const abortar = useRef(null);
  const enCurso = useRef(false);

  const abrirCicloNuevo = () => {
    pedidoActual.current += 1;
    abortar.current?.abort();
    abortar.current = null;
    enCurso.current = false;
    setEnviando(false);
    setError(null);
    setEsperaHasta(0);
    setCiclo((n) => n + 1);
  };

  useEffect(() => {
    if (!location.hash) return;
    // Otro enlace abierto en esta misma pestaña: la ruta no cambia y el componente sigue montado, así que el
    // fragmento nuevo reemplaza al anterior. En el primer montaje vuelve a leer lo mismo (también en StrictMode).
    const siguiente = leerEnlace(location.hash);
    if (siguiente.token !== tokenActual.current) {
      tokenActual.current = siguiente.token;
      abrirCicloNuevo();
    }
    setEnlace(siguiente);
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: location.state });
  }, [location.hash, location.pathname, location.search, location.state, navigate]);

  useEffect(() => () => {
    pedidoActual.current += 1;
    abortar.current?.abort();
  }, []);

  // Retry-After del límite de intentos: el botón vuelve a habilitarse cuando termina la espera.
  useEffect(() => {
    if (!esperaHasta) return undefined;
    const t = setTimeout(() => setEsperaHasta(0), Math.max(0, esperaHasta - Date.now()));
    return () => clearTimeout(t);
  }, [esperaHasta]);

  async function enviar(password) {
    // Envío único: el estado llega en el próximo render, el ref corta un doble envío inmediato.
    if (enCurso.current || !token) return;
    const pedido = ++pedidoActual.current;
    const controller = new AbortController();
    abortar.current = controller;
    enCurso.current = true;
    setEnviando(true);
    setError(null);
    try {
      await apiUsarEnlace(tipo, { token, password, signal: controller.signal });
      if (pedido !== pedidoActual.current) return;
      setEnlace({ token: null, fase: "exito" }); // la contraseña quedaba en el formulario, que se desmonta
    } catch (e) {
      if (pedido !== pedidoActual.current) return;
      if (e?.terminal) {
        setEnlace({ token: null, fase: "invalido" });
      } else {
        setError(e?.name === "AbortError" ? "Se interrumpió el pedido. Intentá de nuevo." : e?.message || "No se pudo completar. Intentá de nuevo.");
        if (e?.retryAfterSeconds) setEsperaHasta(Date.now() + e.retryAfterSeconds * 1000);
      }
    } finally {
      if (pedido === pedidoActual.current) {
        abortar.current = null;
        enCurso.current = false;
        setEnviando(false);
      }
    }
  }

  // Con otra sesión abierta en este navegador, el Login llevaría directo a esa identidad. Para entrar con la
  // cuenta del enlace primero hay que cerrarla, y solo a pedido de la persona. Si era la misma cuenta y se
  // recuperó, el backend ya la cerró: el logout solo limpia lo que quedó en este navegador.
  const [errorSalida, setErrorSalida] = useState(null);
  async function cerrarSesionEIrAlLogin() {
    setErrorSalida(null);
    try {
      await logout();
      navigate("/login", { replace: true });
    } catch (e) {
      setErrorSalida(e?.message || "No se pudo cerrar la sesión. Intentá de nuevo.");
    }
  }

  const irAlLogin = user ? (
    <>
      <p className="lf-aviso">
        En este navegador hay una sesión abierta de <strong>{user.username}</strong>. Para entrar con {textos.cuenta},
        primero se cierra esa sesión.
      </p>
      {errorSalida && <div role="alert" className="alert alert-danger py-2">{errorSalida}</div>}
      <div className="d-grid">
        <button type="button" className="btn lf-btn" onClick={cerrarSesionEIrAlLogin}>Cerrar esa sesión e iniciar sesión</button>
      </div>
    </>
  ) : (
    <div className="d-grid">
      <Link to="/login" replace className="btn lf-btn lf-btn--link">Iniciar sesión</Link>
    </div>
  );

  if (fase === "exito") {
    return (
      <PantallaAcceso titulo={textos.titulo}>
        <div role="status">
          <p className="lf-texto"><strong>{textos.exito}</strong></p>
          <p className="lf-texto">{textos.detalle}</p>
        </div>
        {irAlLogin}
      </PantallaAcceso>
    );
  }

  if (fase === "sin-enlace" || fase === "invalido") {
    return (
      <PantallaAcceso titulo={textos.titulo}>
        <div role="alert" className="alert alert-danger py-2">
          {fase === "invalido"
            ? ENLACE_INVALIDO
            : "No encontramos el enlace en la dirección. Si recargaste la página o la abriste incompleta, volvé a abrir el enlace original que te enviaron."}
        </div>
        <div className="d-grid">
          <Link to="/login" replace className="btn lf-btn lf-btn--link">Ir a iniciar sesión</Link>
        </div>
      </PantallaAcceso>
    );
  }

  return (
    <PantallaAcceso titulo={textos.titulo}>
      <p className="lf-texto">{textos.intro}</p>
      {user && (
        <p className="lf-aviso">
          En este navegador hay una sesión abierta de <strong>{user.username}</strong>. Completar este formulario no la
          cierra ni inicia sesión con otra cuenta.
        </p>
      )}
      {error && <div role="alert" className="alert alert-danger py-2">{error}</div>}
      <FormularioContrasena
        key={`${tipo}:${ciclo}`}
        textoBoton={textos.boton}
        textoEnviando={textos.enviando}
        enviando={enviando}
        deshabilitado={esperaHasta > 0}
        onEnviar={enviar}
      />
    </PantallaAcceso>
  );
}
