// Filtros locales del listado de usuarios: el backend devuelve todas las cuentas y el volumen es chico.
// Cada filtro es una lista de valores; vacía significa "todos". Se combinan con AND.
const incluye = (lista, valor) => !Array.isArray(lista) || lista.length === 0 || lista.some((v) => String(v) === String(valor));

export function applyUsuarioFilters(usuarios, { rol, estado, inmobiliariaId } = {}) {
  if (!Array.isArray(usuarios)) return [];
  return usuarios.filter((u) =>
    incluye(rol, u.role) &&
    incluye(estado, u.estado) &&
    incluye(inmobiliariaId, u.inmobiliaria?.id ?? ""),
  );
}
