// src/app/providers/AuthProvider.jsx
// Contexto de autenticación. La identidad sale siempre del backend (GET /auth/me al cargar, o el login);
// en el navegador no se guarda nada.
//
// Expone { user, loading, checkFailed, endReason, login, logout, retry, refresh, profileChanged, passwordChanged }:
//  - loading: se está comprobando la sesión. No mostrar ni el login ni una pantalla privada.
//  - checkFailed: no se pudo comprobar (red o servidor). No es lo mismo que no tener sesión.
//  - endReason: por qué terminó la última sesión: "expired", "logout", "password" (la persona cambió su
//    contraseña), "password-uncertain" (se cerró después de un cambio de contraseña sin confirmar) o null.
//  - refresh: vuelve a leer la identidad después de cambiar la propia cuenta (ver más abajo).
//    Con `exigirIdentidad`, si no se puede comprobar, no se conservan los permisos anteriores.
//  - profileChanged / passwordChanged: después de cambiar el propio nombre o la propia contraseña (Mi cuenta).

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiLogin, apiLogout, apiMe } from "../../lib/auth/api";
import { watchActivity } from "../../lib/auth/activity";
import { endSession, getSession, onSessionExpired, startSession } from "../../lib/auth/session";

const AuthCtx = createContext(null);

const CHECK_TIMEOUT_MS = 30_000;

// Aviso entre pestañas: comparten la cookie, así que el cambio en una las alcanza a todas. Solo viaja el
// tipo de evento. Sin BroadcastChannel, cada pestaña se entera con el 401 de su próxima solicitud.
const CHANNEL = "lf-session";
const LOGGED_OUT = "logout";
const CHANGED = "changed";
// Cambió el nombre propio: las demás releen la identidad sin desmontar nada (no se pierden formularios).
const PROFILE = "perfil";
// La contraseña cambió: el backend ya cerró todas las sesiones de la cuenta.
const PASSWORD = "password";

// Claves de la autenticación anterior (token y usuario en localStorage).
const LEGACY_KEYS = ["lf_token", "lf_user"];

const CHECKING = { status: "checking", user: null, endReason: null };
const identityOf = (user) => (user ? `${user.id}:${user.role}:${user.inmobiliariaId ?? ""}` : "anonymous");
const anonymous = (endReason = null) => ({ status: "anonymous", user: null, endReason });

export function AuthProvider({ children }) {
  const [state, setState] = useState(CHECKING);
  const { status, user, endReason } = state;

  // Comprobación en curso, si hay. Cualquier otro cambio de sesión la descarta.
  const currentCheck = useRef(null);
  const ultimoRefresh = useRef(0);
  const channel = useRef(null);
  // El canal usa siempre el refresh vigente, sin volver a abrirse cada vez que cambia el usuario.
  const refreshRef = useRef(null);

  const cancelCheck = useCallback(() => {
    currentCheck.current?.abort();
    currentCheck.current = null;
  }, []);

  const check = useCallback(async () => {
    cancelCheck();
    endSession(); // lo que haya quedado en curso pertenece a la identidad anterior
    const controller = new AbortController();
    currentCheck.current = controller;
    setState(CHECKING);

    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    let next;
    try {
      const me = await apiMe({ signal: controller.signal });
      next = me ? { status: "authenticated", user: me, endReason: null } : anonymous();
    } catch {
      next = { status: "error", user: null, endReason: null };
    } finally {
      clearTimeout(timer);
    }

    if (currentCheck.current !== controller) return;
    currentCheck.current = null;
    if (next.user) startSession();
    setState(next);
  }, [cancelCheck]);

  const close = useCallback((reason) => {
    cancelCheck();
    endSession();
    setState(anonymous(reason));
  }, [cancelCheck]);

  useEffect(() => {
    try {
      LEGACY_KEYS.forEach((key) => localStorage.removeItem(key));
    } catch {
      // Almacenamiento bloqueado: no hay nada que limpiar.
    }
    check();
    return cancelCheck;
  }, [check, cancelCheck]);

  useEffect(() => onSessionExpired(() => close("expired")), [close]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel(CHANNEL);
    channel.current = bc;
    bc.onmessage = ({ data }) => {
      if (data === LOGGED_OUT) close("logout");
      else if (data === PASSWORD) close("password");
      else if (data === CHANGED) check();
      else if (data === PROFILE) refreshRef.current?.().catch(() => {}); // si falla, se ve en la próxima carga
    };
    return () => {
      channel.current = null;
      bc.close();
    };
  }, [check, close]);

  useEffect(() => (status === "authenticated" ? watchActivity() : undefined), [status]);

  // Otra pestaña cambió la sesión mientras esta operación estaba en curso: no se sabe cuál de las dos
  // llegó última al servidor, así que todas vuelven a preguntar.
  const resync = useCallback(async (error) => {
    if (error?.name !== "AbortError") throw error;
    channel.current?.postMessage(CHANGED);
    await check();
  }, [check]);

  // Después de que la administración cambia la cuenta de quien opera. Sin pasar por "checking", para no
  // desmontar la pantalla si la identidad sigue siendo la misma (por ejemplo, solo cambió el nombre). Si el
  // backend revocó la sesión (cambio de rol, email o inmobiliaria, desactivación), /auth/me responde 401 y
  // la sesión local se cierra: no se conservan permisos que el servidor ya no reconoce.
  // `motivoSiCerrada`: el endReason si el backend ya no reconoce la sesión.
  const refresh = useCallback(async ({ exigirIdentidad = false, motivoSiCerrada = "expired" } = {}) => {
    const session = getSession();
    if (!session.active) return;
    // Dos refrescos seguidos en la misma sesión pueden responder en otro orden: vale solo el último.
    const pedido = ++ultimoRefresh.current;
    let me;
    try {
      me = await apiMe();
    } catch (error) {
      if (error?.name === "AbortError") return; // otra operación ya cambió la sesión
      // Tras un cambio que puede haber revocado el acceso, no se siguen mostrando los permisos anteriores
      // como si estuvieran confirmados. No es un logout: el servidor no lo confirmó. retry() vuelve a preguntar.
      if (exigirIdentidad && getSession() === session && pedido === ultimoRefresh.current) {
        cancelCheck();
        setState({ status: "error", user: null, endReason: null });
      }
      throw error;
    }
    // Cualquier cambio de sesión crea otro objeto: si sigue siendo el mismo, `user` es el vigente.
    if (getSession() !== session || pedido !== ultimoRefresh.current) return;
    if (!me) return close(motivoSiCerrada);
    // Otra identidad: lo que siga en curso pertenece a la anterior.
    if (identityOf(user) !== identityOf(me)) startSession();
    setState({ status: "authenticated", user: me, endReason: null });
  }, [cancelCheck, close, user]);
  refreshRef.current = refresh;

  // Después de cambiar el nombre propio: esta pestaña y las demás lo leen de /auth/me con refresh(), que
  // descarta respuestas de una sesión que cambió y se queda con la última.
  const profileChanged = useCallback(async () => {
    channel.current?.postMessage(PROFILE);
    await refresh();
  }, [refresh]);

  // Después de un cambio de contraseña confirmado. El backend ya revocó todas las sesiones de la cuenta y
  // borró la cookie: no se pide un logout (respondería 401). Se cierra la sesión local y se avisa a las demás.
  const passwordChanged = useCallback(() => {
    close("password");
    channel.current?.postMessage(PASSWORD);
  }, [close]);

  // El destino después de entrar lo decide Login, que conoce la ruta de origen.
  const login = useCallback(async ({ email, password }) => {
    if (!email || !password) throw new Error("Completá email y contraseña");
    try {
      const me = await apiLogin({ email, password });
      cancelCheck();
      startSession();
      setState({ status: "authenticated", user: me, endReason: null });
      channel.current?.postMessage(CHANGED);
    } catch (error) {
      await resync(error);
    }
  }, [cancelCheck, resync]);

  // La sesión local se cierra recién cuando el backend confirma. Si falla, lanza y todo queda como estaba.
  const logout = useCallback(async () => {
    try {
      await apiLogout();
      close("logout");
      channel.current?.postMessage(LOGGED_OUT);
    } catch (error) {
      await resync(error);
    }
  }, [close, resync]);

  const value = useMemo(() => ({
    user,
    loading: status === "checking",
    checkFailed: status === "error",
    endReason,
    login,
    logout,
    retry: check,
    refresh,
    profileChanged,
    passwordChanged,
  }), [user, status, endReason, login, logout, check, refresh, profileChanged, passwordChanged]);

  // Otra identidad monta la aplicación de nuevo: no queda en memoria ningún dato de la anterior.
  const identity = identityOf(user);

  return (
    <AuthCtx.Provider value={value}>
      <Fragment key={identity}>{children}</Fragment>
    </AuthCtx.Provider>
  );
}

export function useAuth() {
  return useContext(AuthCtx);
}

export default AuthProvider;
