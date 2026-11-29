// Inventario de solo lectura de la base: conteos por entidad, administradores (sin hashes ni correo
// completo), fracciones, mapId existentes y registros que no pertenecen al seed (p. ej. pruebas de G3).
// No imprime contraseñas, hashes, secretos ni datos personales de personas.

import prisma from '../../config/prisma';
import { MAPA_EXCLUIDOS, MAPA_LOTES } from './mapa-lotes';
import { DEMO_ARCHIVO_PREFIX, DEMO_LOTE_PREFIX, DEMO_NUMERO_PREFIX, DEMO_PERSONA_PREFIX, isDemoEmail } from './markers';

const maskEmail = (email: string) => {
    const [local, domain] = email.split('@');
    return `${local.slice(0, 1)}***@${domain ?? ''}`;
};

export async function inventory() {
    const [info] = await prisma.$queryRaw<Array<{ db: string; version: string }>>`SELECT current_database() AS db, current_setting('server_version') AS version`;
    const conteos = {
        usuarios: await prisma.user.count(), inmobiliarias: await prisma.inmobiliaria.count(), personas: await prisma.persona.count(),
        fracciones: await prisma.fraccion.count(), lotes: await prisma.lote.count(), ubicaciones: await prisma.ubicacion.count(),
        reservas: await prisma.reserva.count(), ofertas: await prisma.ofertaReserva.count(), ventas: await prisma.venta.count(),
        planesPago: await prisma.planPago.count(), cuotas: await prisma.cuotaPlanPago.count(), pagos: await prisma.pagoRegistrado.count(),
        prioridades: await prisma.prioridad.count(), promociones: await prisma.promocion.count(), alquileres: await prisma.alquiler.count(),
        archivos: await prisma.archivos.count(),
    };
    const users = await prisma.user.findMany({ select: { id: true, username: true, email: true, role: true, createdAt: true }, orderBy: { id: 'asc' } });
    const porRol: Record<string, number> = {};
    for (const u of users) porRol[u.role] = (porRol[u.role] ?? 0) + 1;
    const administradores = users.filter((u) => u.role === 'ADMINISTRADOR')
        .map((u) => ({ id: u.id, username: u.username, email: maskEmail(u.email), createdAt: u.createdAt.toISOString(), demo: isDemoEmail(u.email) }));

    const fracciones = await prisma.fraccion.findMany({ select: { id: true, numero: true, _count: { select: { lotes: true } } }, orderBy: { numero: 'asc' } });
    const lotes = await prisma.lote.findMany({ select: { id: true, mapId: true, numero: true, estado: true, tipo: true, descripcion: true, createdAt: true, fraccion: { select: { numero: true } } }, orderBy: { id: 'asc' } });
    const enMapa = new Set(MAPA_LOTES.map((l) => l.mapId));
    const noDemo = lotes.filter((l) => !(l.descripcion ?? '').startsWith(DEMO_LOTE_PREFIX));
    const mapIds = lotes.filter((l) => l.mapId).map((l) => l.mapId!).sort();

    const archivos = await prisma.archivos.findMany({
        where: { NOT: { nombreArchivo: { startsWith: DEMO_ARCHIVO_PREFIX } } },
        select: { id: true, tipo: true, idLoteAsociado: true, ventaId: true, estadoOperativo: true, createdAt: true, nombreArchivo: true, user: { select: { username: true } } },
        orderBy: { id: 'asc' }, take: 50,
    });

    return {
        base: info.db, servidor: info.version, conteos,
        usuarios: { total: users.length, porRol, administradores },
        fracciones: fracciones.map((f) => ({ numero: f.numero, lotes: f._count.lotes })),
        lotes: {
            total: lotes.length, conMapId: mapIds.length, sinMapId: lotes.length - mapIds.length,
            demo: lotes.length - noDemo.length, mapIds,
            mapIdsFueraDelMapa: mapIds.filter((m) => !enMapa.has(m) && !MAPA_EXCLUIDOS.includes(m)),
            mapIdsDelMapaSinLote: MAPA_LOTES.length - MAPA_LOTES.filter((l) => mapIds.includes(l.mapId)).length,
            preexistentes: noDemo.slice(0, 50).map((l) => ({ id: l.id, mapId: l.mapId, numero: l.numero, fraccion: l.fraccion.numero, estado: l.estado, tipo: l.tipo, createdAt: l.createdAt.toISOString() })),
        },
        // Registros que no son del seed (candidatos a pruebas de G3). Sin nombres de archivo completos.
        archivosNoDemo: archivos.map((a) => ({ id: a.id, tipo: a.tipo, loteId: a.idLoteAsociado, ventaId: a.ventaId, estado: a.estadoOperativo, createdAt: a.createdAt.toISOString(), extension: a.nombreArchivo.split('.').pop(), subidoPor: a.user?.username ?? null })),
        demo: {
            usuarios: users.filter((u) => isDemoEmail(u.email)).length,
            personas: await prisma.persona.count({ where: { identificadorTipo: 'OTRO', identificadorValor: { startsWith: DEMO_PERSONA_PREFIX } } }),
            reservas: await prisma.reserva.count({ where: { numero: { startsWith: DEMO_NUMERO_PREFIX } } }),
            ventas: await prisma.venta.count({ where: { numero: { startsWith: DEMO_NUMERO_PREFIX } } }),
            archivos: await prisma.archivos.count({ where: { nombreArchivo: { startsWith: DEMO_ARCHIVO_PREFIX } } }),
        },
    };
}
