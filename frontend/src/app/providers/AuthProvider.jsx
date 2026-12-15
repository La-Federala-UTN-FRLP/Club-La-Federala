// src/app/providers/AuthProvider.jsx
// Contexto de autenticación. La identidad sale siempre del backend (GET /auth/me al cargar, o el login);
// en el navegador no se guarda nada.
//
// Expone { user, loading, checkFailed, endReason, login, logout, retry }:
//  - loading: se está comprobando la sesión. No mostrar ni el login ni una pantalla privada.
//  - checkFailed: no se pudo comprobar (red o servidor). No es lo mismo que no tener sesión.
//  - endReason: por qué terminó la última sesión ("expired" | "logout" | null).

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { apiLogin, apiLogout, apiMe } from "../../lib/auth/api";
import { watchActivity } from "../../lib/auth/activity";
import { endSession, onSessionExpired, startSession } from "../../lib/auth/session";

const AuthCtx = createContext(null);

const CHECK_TIMEOUT_MS = 30_000;

// Aviso entre pestañas: comparten la cookie, así que el cambio en una las alcanza a todas. Solo viaja el
// tipo de evento. Sin BroadcastChannel, cada pestaña se entera con el 401 de su próxima solicitud.
const CHANNEL = "lf-session";
const LOGGED_OUT = "logout";
const CHANGED = "changed";

// Claves de la autenticación anterior (token y usuario en localStorage).
const LEGACY_KEYS = ["lf_token", "lf_user"];

const CHECKING = { status: "checking", user: null, endReason: null };
const anonymous = (endReason = null) => ({ status: "anonymous", user: null, endReason });

export function AuthProvider({ children }) {
  const [state, setState] = useState(CHECKING);
  const { status, user, endReason } = state;

  // Comprobación en curso, si hay. Cualquier otro cambio de sesión la descarta.
  const currentCheck = useRef(null);
  const channel = useRef(null);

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
      else if (data === CHANGED) check();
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
  }), [user, status, endReason, login, logout, check]);

  // Otra identidad monta la aplicación de nuevo: no queda en memoria ningún dato de la anterior.
  const identity = user ? `${user.id}:${user.role}:${user.inmobiliariaId ?? ""}` : "anonymous";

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
