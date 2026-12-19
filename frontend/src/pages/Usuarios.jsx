// Administración de cuentas de acceso (D4.3B). Misma estructura que Inmobiliarias y Personas: barra de
// filtros, tabla y cards. El backend devuelve todas las cuentas (sin paginar) y los filtros son locales.
//
// Responsabilidades: esta página carga, filtra y decide qué card o diálogo está abierto; las cards manejan su
// formulario y sus errores; lib/api/usuarios habla con el backend, que autoriza cada operación. Qué acciones
// se ofrecen sale de rbac.ui (rolesAsignables, canAdministrarCuenta): no reemplaza esa autorización.
//
// Después de una operación la fila se reemplaza por la cuenta que devolvió el backend. Si la respuesta dice
// que el listado quedó viejo (404, 409), se recarga en segundo plano conservando filtros y búsqueda.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../app/providers/AuthProvider";
import { useToast } from "../app/providers/ToastProvider";
import FilterBarUsuarios from "../components/FilterBar/FilterBarUsuarios";
import TablaUsuarios from "../components/Table/TablaUsuarios/TablaUsuarios";
import UsuarioVerCard from "../components/Cards/Usuarios/UsuarioVerCard";
import UsuarioCrearCard from "../components/Cards/Usuarios/UsuarioCrearCard";
import UsuarioEditarCard from "../components/Cards/Usuarios/UsuarioEditarCard";
import EnlaceAccesoDialog from "../components/Cards/Usuarios/EnlaceAccesoDialog";
import UsuarioAccesoDialog from "../components/Cards/Usuarios/UsuarioAccesoDialogs";
import { canAdministrarCuenta, rolesAsignables } from "../lib/auth/rbac.ui";
import * as api from "../lib/api/usuarios";
import { getAllInmobiliarias } from "../lib/api/inmobiliarias";
import { parseApiError } from "../lib/http/errors";
import { applyUsuarioFilters } from "../utils/applyUsuarioFilters";
import { applySearch } from "../utils/search/searchCore";
import { getUsuarioSearchFields } from "../utils/search/fields/usuarioSearchFields";
import { bloqueadaPorInmobiliaria, inmobiliariasParaFiltro } from "../utils/usuarios";
import "../components/Cards/Usuarios/usuarios.css";

const porNombre = (a, b) => a.username.localeCompare(b.username, "es");
const ACCIONES_DE_DIALOGO = ["invalidar", "desactivar", "reactivar"];

/** ?inmobiliariaId= de la ficha: solo un entero positivo; cualquier otra cosa se ignora. */
function inmobiliariaDeLaUrl(valor) {
  if (!/^[1-9]\d{0,9}$/.test(valor ?? "")) return null;
  const id = Number(valor);
  return Number.isSafeInteger(id) ? id : null;
}

export default function Usuarios() {
  const { user, refresh } = useAuth();
  const { success, info, error: toastError } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const roles = rolesAsignables(user);
  const puedeAdministrar = useCallback((u) => canAdministrarCuenta(user, u), [user]);
  const esPropia = (u) => u?.id === user?.id;

  // ---- Datos: cuentas y catálogo de inmobiliarias operativas (para elegir en el alta y la edición).
  const [datos, setDatos] = useState({ usuarios: null, catalogo: [], error: null });
  const [pedido, setPedido] = useState({ n: 0, silencioso: false });
  const recargar = useCallback((silencioso = true) => setPedido((p) => ({ n: p.n + 1, silencioso })), []);

  useEffect(() => {
    // Una carga nueva, un cambio de sesión (que vuelve a montar la página) o salir de ella descartan la
    // respuesta anterior.
    const controller = new AbortController();
    if (!pedido.silencioso) setDatos((d) => ({ ...d, usuarios: null, error: null }));
    Promise.all([api.listarUsuarios({ signal: controller.signal }), getAllInmobiliarias()])
      .then(([usuarios, catalogo]) => {
        if (controller.signal.aborted) return;
        setDatos({ usuarios, catalogo: catalogo.data ?? [], error: null });
      })
      .catch((e) => {
        if (controller.signal.aborted || e?.name === "AbortError" || e?.status === 401) return;
        const mensaje = e?.status !== undefined ? e.message : parseApiError(e, "No se pudieron cargar las inmobiliarias.");
        // Una recarga en segundo plano que falla conserva lo que ya se veía.
        if (pedido.silencioso) toastError(`No se pudo actualizar el listado. ${mensaje}`);
        else setDatos((d) => ({ ...d, usuarios: null, error: mensaje }));
      });
    return () => controller.abort();
  }, [pedido, toastError]);

  const { usuarios, catalogo, error: errorDeCarga } = datos;
  const reemplazar = (u) => setDatos((d) => ({ ...d, usuarios: d.usuarios?.map((x) => (x.id === u.id ? u : x)) ?? d.usuarios }));

  // ---- Filtros: búsqueda aparte (como Inmobiliarias). ?inmobiliariaId= llega desde la ficha.
  const [filtroInicial] = useState(() => {
    const id = inmobiliariaDeLaUrl(searchParams.get("inmobiliariaId"));
    return { q: "", rol: [], estado: [], inmobiliariaId: id != null ? [id] : [] };
  });
  const [params, setParams] = useState(filtroInicial);
  const [busqueda, setBusqueda] = useState("");

  const opcionesInmobiliaria = useMemo(() => inmobiliariasParaFiltro(catalogo, usuarios ?? []), [catalogo, usuarios]);
  const filtrados = useMemo(() => {
    if (!usuarios) return [];
    return applyUsuarioFilters(applySearch(usuarios, busqueda, getUsuarioSearchFields), params).sort(porNombre);
  }, [usuarios, busqueda, params]);

  const hayFiltros = busqueda.trim() !== "" || ["rol", "estado", "inmobiliariaId"].some((k) => params[k]?.length);
  // Con una sola inmobiliaria filtrada, el alta la propone si está operativa (el catálogo solo trae esas).
  const inmobiliariaFiltrada = params.inmobiliariaId?.length === 1 ? Number(params.inmobiliariaId[0]) : null;
  const inmobiliariaInicial = catalogo.some((i) => i.id === inmobiliariaFiltrada) ? inmobiliariaFiltrada : null;

  // ---- Cards y diálogos: uno a la vez, salvo los de acceso abiertos desde el detalle.
  const [verId, setVerId] = useState(null);
  const [editarId, setEditarId] = useState(null);
  const [creando, setCreando] = useState(false);
  const [dialogo, setDialogo] = useState(null); // { accion, usuario }
  const buscar = (id) => usuarios?.find((u) => u.id === id) ?? null;

  // ?inmobiliariaId= ya quedó como filtro y ?crear=true (desde el sidebar) abre el alta: la URL vuelve a la
  // del módulo, como en los demás.
  useEffect(() => {
    const crearParam = searchParams.get("crear") === "true";
    if (!searchParams.has("inmobiliariaId") && !crearParam) return;
    if (crearParam) setCreando(true);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const onAccion = useCallback((accion, u) => {
    if (accion === "ver") return setVerId(u.id);
    if (accion === "editar") {
      setVerId(null);
      return setEditarId(u.id);
    }
    setDialogo({ accion, usuario: u });
  }, []);

  // ---- Operaciones. Los errores los muestra la card o el diálogo que la pidió.
  const siQuedoViejo = (e) => {
    if (e?.status === 404 || e?.status === 409) recargar();
    throw e;
  };

  const afectaAcceso = (cambios) => cambios == null
    || cambios.email !== undefined
    || cambios.rol !== undefined
    || cambios.inmobiliariaId !== undefined;
  const resultadoAmbiguo = (e) => e?.sinRespuesta || e?.resultadoIncierto || (e?.status >= 200 && e?.status < 300);

  // Una operación sobre la propia cuenta puede cambiar la identidad o cerrar la sesión: AuthProvider la
  // vuelve a leer. Si solo cambió el nombre, un error transitorio no cierra la sesión. Si el cambio puede
  // haber revocado el acceso y no se puede verificar, no se siguen mostrando los permisos anteriores.
  const despuesDeCambiarLaPropia = async (u, cambios) => {
    if (!esPropia(u)) return;
    try {
      await refresh(afectaAcceso(cambios) ? { exigirIdentidad: true } : {});
    } catch {
      // refresh ya cerró la sesión revocada o dejó la comprobación pendiente si hacía falta exigirla.
    }
  };

  const crear = async (body) => {
    const nuevo = await api.crearUsuario(body).catch(siQuedoViejo);
    setDatos((d) => ({ ...d, usuarios: [...(d.usuarios ?? []), nuevo] }));
    return nuevo;
  };
  const emitir = (u, tipo) => api.emitirEnlace(u.id, tipo).catch(siQuedoViejo);
  const guardar = async (u, cambios) => {
    try {
      reemplazar(await api.actualizarUsuario(u.id, cambios).catch(siQuedoViejo));
    } catch (e) {
      if (resultadoAmbiguo(e)) await despuesDeCambiarLaPropia(u, cambios);
      throw e;
    }
    success("Usuario actualizado");
    await despuesDeCambiarLaPropia(u, cambios);
  };
  const ejecutar = {
    invalidar: async (u) => {
      const revocados = await api.revocarEnlaces(u.id).catch(siQuedoViejo);
      // Que no hubiera ninguno vigente es un resultado, no un error.
      if (revocados > 0) success(revocados === 1 ? "Se invalidó 1 enlace" : `Se invalidaron ${revocados} enlaces`);
      else info(`${u.username} no tenía enlaces vigentes`);
    },
    desactivar: async (u) => {
      try {
        reemplazar(await api.desactivarUsuario(u.id).catch(siQuedoViejo));
      } catch (e) {
        if (resultadoAmbiguo(e)) await despuesDeCambiarLaPropia(u, null);
        throw e;
      }
      success(`${u.username} quedó inactivo`);
      await despuesDeCambiarLaPropia(u, null);
    },
    reactivar: async (u) => {
      const r = await api.reactivarUsuario(u.id).catch(siQuedoViejo);
      reemplazar(r);
      // El estado lo decide el backend: pendiente si nunca completó la activación.
      success(r.estado === "ACTIVO" ? `${u.username} quedó activo` : `${u.username} quedó pendiente de activación`);
    },
  };

  const verUsuario = buscar(verId);
  const editarUsuario = buscar(editarId);

  return (
    <>
      <FilterBarUsuarios
        inmobiliarias={opcionesInmobiliaria}
        value={filtroInicial}
        onParamsChange={(p) => setParams((prev) => ({ ...prev, ...p }))}
        onSearchChange={(q) => setBusqueda(q ?? "")}
      />

      {errorDeCarga ? (
        <div className="usr-carga-error" role="alert">
          <p className="usr-error">No se pudieron cargar los usuarios. {errorDeCarga}</p>
          <button type="button" className="tl-btn tl-btn--soft" onClick={() => recargar(false)}>Reintentar</button>
        </div>
      ) : usuarios === null ? (
        <div className="d-flex justify-content-center align-items-center" style={{ minHeight: "40vh" }} role="status">
          <div className="spinner-border" aria-hidden />
          <span className="ms-2">Cargando usuarios…</span>
        </div>
      ) : (
        <TablaUsuarios
          data={filtrados}
          puedeAdministrar={puedeAdministrar}
          onAccion={onAccion}
          onNuevo={roles.length > 0 ? () => setCreando(true) : undefined}
          emptyMessage={hayFiltros ? "Ningún usuario coincide con los filtros." : "Todavía no hay usuarios cargados."}
        />
      )}

      {verUsuario && (
        <UsuarioVerCard
          usuario={verUsuario}
          puedeAdministrar={puedeAdministrar(verUsuario)}
          inmobiliariaDeBaja={bloqueadaPorInmobiliaria(verUsuario)}
          onAccion={onAccion}
          onClose={() => setVerId(null)}
        />
      )}

      {editarUsuario && (
        <UsuarioEditarCard
          key={editarUsuario.id}
          usuario={editarUsuario}
          roles={roles}
          inmobiliarias={catalogo}
          guardar={guardar}
          esPropia={esPropia(editarUsuario)}
          onClose={() => setEditarId(null)}
        />
      )}

      {creando && (
        <UsuarioCrearCard
          roles={roles}
          inmobiliarias={catalogo}
          inmobiliariaInicial={inmobiliariaInicial}
          crear={crear}
          emitir={emitir}
          onClose={() => setCreando(false)}
          onRevisar={() => {
            setCreando(false);
            recargar(false);
          }}
        />
      )}

      {/* La key separa cada destinatario y tipo: otro enlace nunca reutiliza el estado (ni la credencial) del anterior. */}
      {(dialogo?.accion === "ACTIVACION" || dialogo?.accion === "RECUPERACION") && (
        <EnlaceAccesoDialog
          key={`${dialogo.accion}:${dialogo.usuario.id}`}
          usuario={dialogo.usuario}
          tipo={dialogo.accion}
          emitir={emitir}
          onClose={() => setDialogo(null)}
        />
      )}
      {ACCIONES_DE_DIALOGO.includes(dialogo?.accion) && (
        <UsuarioAccesoDialog
          key={`${dialogo.accion}:${dialogo.usuario.id}`}
          accion={dialogo.accion}
          usuario={dialogo.usuario}
          esPropia={esPropia(dialogo.usuario)}
          ejecutar={ejecutar[dialogo.accion]}
          onClose={() => setDialogo(null)}
        />
      )}
    </>
  );
}
