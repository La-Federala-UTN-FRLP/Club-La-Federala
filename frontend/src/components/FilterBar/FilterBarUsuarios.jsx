// Barra de filtros de usuarios sobre FilterBarBase: búsqueda por nombre o email, rol, estado e inmobiliaria.
import { useMemo } from "react";
import FilterBarBase from "./FilterBarBase";
import { usuariosChipsFrom } from "./utils/usuariosChips";
import { ROLES, ESTADOS, rolLabel, estadoLabel } from "../../utils/usuarios";

const USUARIOS_FILTROS_VACIOS = { q: "", rol: [], estado: [], inmobiliariaId: [] };

export default function FilterBarUsuarios({ inmobiliarias = [], value, onParamsChange, onSearchChange }) {
  const fields = useMemo(() => [
    { id: "q", type: "search", label: "Búsqueda", placeholder: "Nombre o email..." },
    { id: "rol", type: "multiSelect", label: "Rol" },
    { id: "estado", type: "multiSelect", label: "Estado" },
    { id: "inmobiliariaId", type: "multiSelect", label: "Inmobiliaria", useGrid: true },
  ], []);

  const catalogs = useMemo(() => ({
    rol: ROLES.map((r) => ({ value: r, label: rolLabel(r) })),
    estado: ESTADOS.map((e) => ({ value: e, label: estadoLabel(e) })),
    inmobiliariaId: inmobiliarias.map((i) => ({
      value: i.id,
      label: i.estado === "ELIMINADO" ? `${i.nombre} (de baja)` : i.nombre,
    })),
  }), [inmobiliarias]);

  // FilterBarBase muestra el valor crudo salvo que haya un formateador: así se ven los rótulos.
  const optionFormatter = useMemo(() => ({
    rol: rolLabel,
    estado: estadoLabel,
    inmobiliariaId: (id) => catalogs.inmobiliariaId.find((o) => o.value === id)?.label ?? id,
  }), [catalogs]);

  return (
    <FilterBarBase
      fields={fields}
      catalogs={catalogs}
      defaults={USUARIOS_FILTROS_VACIOS}
      variant="dashboard"
      onParamsChange={(params) => {
        const { q: _q, ...resto } = params || {};
        onParamsChange?.(resto);
      }}
      onSearchChange={onSearchChange}
      chipsFormatter={usuariosChipsFrom}
      optionFormatter={optionFormatter}
      initialValue={value}
    />
  );
}
