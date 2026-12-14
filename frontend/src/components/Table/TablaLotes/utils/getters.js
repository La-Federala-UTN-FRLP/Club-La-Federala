// src/components/TablaLotes/utils/getters.js
export function getPropietarioNombre(l) {
  const p = l?.propietario;
  if (!p) return l?.propietarioNombre ?? l?.ownerName ?? '—';
  if (p.nombreCompleto) return p.nombreCompleto;
  const partes = [p.nombre, p.apellido].filter(Boolean);
  if (partes.length) return partes.join(' ');
  return p.razonSocial ?? String(p.id ?? '—');
}

/** #427: copropietarios del lote (nunca incluye al principal). */
export function getCopropietarios(l) {
  return Array.isArray(l?.copropietarios) ? l.copropietarios : [];
}

/** Columna Propietario de la tabla (#427): "Nombre del principal + N" si tiene copropietarios. */
export function getPropietarioResumen(l) {
  const principal = getPropietarioNombre(l);
  const n = getCopropietarios(l).length;
  return n > 0 ? `${principal} + ${n}` : principal;
}

export function getUbicacion(l) {
  const u = l?.ubicacion;
  if (!u || !u.calle) return '—';
  const calle = u.calle ?? u.nombreCalle ?? '';
  const numero = u.numero ?? '';
  if (!calle && !numero) return '—';
  return `${calle} ${numero}`.trim();
}

export function getTipo(l) {
  const tipo = l?.tipo;
  if (!tipo) return '—';
  if (tipo === 'LOTE_VENTA' || tipo === 'Lote Venta') return 'Lote Venta';
  if (tipo === 'ESPACIO_COMUN' || tipo === 'Espacio Comun') return 'Espacio Común';
  return '—';
}

export function getFraccion(l) {
  const fraccion = l?.fraccion;
  const tipo = l?.tipo;
  // Si es espacio común, mostrar "Sin fracción"
  if (tipo === 'ESPACIO_COMUN' || tipo === 'Espacio Comun') {
    return 'Sin fracción';
  }
  if (!fraccion || fraccion.numero == null) return '—';
  return String(fraccion.numero);
}

export function getInquilino(l) {
  // Preferir inquilino activo desde alquilerActivo (solo mostrar inquilino activo)
  const inquilino = l?.alquilerActivo?.inquilino || null;
  
  if (!inquilino) {
    return '—';
  }
  
  if (inquilino.nombreCompleto) return inquilino.nombreCompleto;
  const partes = [inquilino.nombre, inquilino.apellido].filter(Boolean);
  if (partes.length) return partes.join(' ');
  return inquilino.razonSocial ?? '—';
}

export function getOcupacion(l) {
  const ocupacionFinal = l?.ocupacion || (l?.alquilerActivo ? 'ALQUILADO' : 'NO_ALQUILADO');
  return ocupacionFinal;
}

/** Partida inmobiliaria (ARBA, #429), vacía si no se cargó. No es numPartido, que es el partido. */
export function getNumPartida(l) {
  return l?.partida ?? '';
}

export function getLoteIdFormatted(l) {
  // Prioridad 1: usar fraccion.numero y numero (parcela) si existen para lo mismo que dice abajo
  const fraccion = l?.fraccion?.numero;
  const numeroParcela = l?.numero;
  
  if (fraccion != null && numeroParcela != null) {
    return `Lote ${fraccion}-${numeroParcela}`;
  }
  
  // Fallback: parsear mapId y reordenar, esto es en base a lo que nos pidieron ellos que es mas comodo para ellos. Si fallan los atributos lo hace con el mapId
  const mapId = l?.mapId;
  if (mapId) {
    const str = String(mapId).trim();
    // Si tiene formato "Lote20-3" o "Lote 20-3", extraer y reordenar
    const match = str.match(/^Lote\s*(\d+)-(\d+)$/i);
    if (match) {
      const [, parte1, parte2] = match;
      // Invertir: parte2 primero, parte1 segundo
      return `Lote ${parte2}-${parte1}`;
    }
    // Si no coincide el patrón, devolver tal cual
    return str;
  }
  
  return '—';
}
