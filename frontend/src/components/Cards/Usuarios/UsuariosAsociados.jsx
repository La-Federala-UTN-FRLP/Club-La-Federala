// Ficha de inmobiliaria: cuentas que operan en su nombre. Solo lectura; se administran en Usuarios.
//
// Carga al abrir la ficha y una sola vez por inmobiliaria: reutiliza el listado administrativo (GET
// /usuarios, sin paginar) y filtra por la asociación, sin un endpoint propio ni consultas por fila. Si falla,
// el error queda en esta sección y la ficha sigue usable: nunca se muestra como "0 usuarios".
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import EstadoUsuarioBadge from "../../Table/TablaUsuarios/cells/EstadoUsuarioBadge.jsx";
import { listarUsuarios } from "../../../lib/api/usuarios";
import "./usuarios.css";

const MAXIMO = 5;

export default function UsuariosAsociados({ inmobiliariaId }) {
  const navigate = useNavigate();
  const [estado, setEstado] = useState({ usuarios: null, error: null });
  const [intento, setIntento] = useState(0);
  const reintentar = useCallback(() => setIntento((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setEstado({ usuarios: null, error: null });
    listarUsuarios({ signal: controller.signal })
      .then((todos) => {
        if (controller.signal.aborted) return;
        setEstado({ usuarios: todos.filter((u) => u.inmobiliaria?.id === inmobiliariaId), error: null });
      })
      .catch((e) => {
        // Cancelada, de otra sesión o con la sesión vencida (http() ya lleva al login): no hay nada que mostrar.
        if (controller.signal.aborted || e?.name === "AbortError" || e?.status === 401) return;
        setEstado({ usuarios: null, error: e?.message || "No se pudieron cargar los usuarios." });
      });
    return () => controller.abort();
  }, [inmobiliariaId, intento]);

  const { usuarios, error } = estado;
  const lista = usuarios ?? [];
  const visibles = [...lista].sort((a, b) => a.username.localeCompare(b.username, "es")).slice(0, MAXIMO);

  return (
    <section style={{ marginTop: 32 }} aria-labelledby="usr-asociados-title" aria-busy={!usuarios && !error}>
      <div className="usr-asociados__head">
        <h3 id="usr-asociados-title" className="venta-section-title">
          Usuarios asociados {usuarios && <span style={{ color: "#6b7280", fontWeight: 600 }}>({lista.length})</span>}
        </h3>
        <button type="button" className="tl-btn tl-btn--soft" onClick={() => navigate(`/usuarios?inmobiliariaId=${inmobiliariaId}`)}>
          Gestionar usuarios
        </button>
      </div>
      {error ? (
        <div className="usr-error usr-asociados__error" role="alert">
          <span>No se pudieron cargar los usuarios de esta inmobiliaria. {error}</span>
          <button type="button" className="usr-link" onClick={reintentar}>Reintentar</button>
        </div>
      ) : usuarios === null ? (
        <p className="usr-texto usr-texto--muted">Cargando usuarios…</p>
      ) : lista.length === 0 ? (
        <p className="usr-asociados__vacio">Esta inmobiliaria todavía no tiene cuentas de acceso.</p>
      ) : (
        <ul className="usr-asociados__lista">
          {visibles.map((u) => (
            <li key={u.id}>
              <span className="usr-asociados__nombre" title={`${u.username} · ${u.email}`}>{u.username}</span>
              <EstadoUsuarioBadge estado={u.estado} />
            </li>
          ))}
          {lista.length > MAXIMO && <li className="usr-asociados__mas">y {lista.length - MAXIMO} más</li>}
        </ul>
      )}
    </section>
  );
}
