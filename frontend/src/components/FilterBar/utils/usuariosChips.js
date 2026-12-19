// Chips de los filtros de usuarios, con los rótulos legibles de cada valor.
import { rolLabel, estadoLabel } from "../../../utils/usuarios";

export function usuariosChipsFrom(applied, catalogs = {}) {
  const chips = [];
  if (applied.q) chips.push({ k: "q", v: applied.q, label: `Buscar: ${applied.q}` });
  (applied.rol || []).forEach((v) => chips.push({ k: "rol", v, label: `Rol: ${rolLabel(v)}` }));
  (applied.estado || []).forEach((v) => chips.push({ k: "estado", v, label: `Estado: ${estadoLabel(v)}` }));
  (applied.inmobiliariaId || []).forEach((v) => {
    const nombre = catalogs.inmobiliariaId?.find((o) => String(o.value) === String(v))?.label ?? v;
    chips.push({ k: "inmobiliariaId", v, label: `Inmobiliaria: ${nombre}` });
  });
  return chips;
}
