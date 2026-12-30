// Validación posterior (solo lectura): reglas de negocio sobre los datos del seed, invariantes
// globales de unicidad y compatibilidad con los reportes. Devuelve la lista de fallas.

import prisma from '../../config/prisma';
import {
    calcularSaldoPendiente, determinarEstadoCobro, determinarEstadoCuota, igualesImportes, montoEsperadoCuotas, sumarImportes,
} from '../../domain/pagoState/pagoState.rules';
import { montoVentaEsperadoDesdeReserva } from '../../domain/reserva/reservaMontoVenta.utils';
import { senaImputable } from '../../services/pago.shared';
import * as reporte from '../../services/reporte.service';
import type { Ctx } from './seed';
import { DEMO_LOTE_PREFIX, DEMO_NUMERO_PREFIX, DEMO_PAGO_PREFIX } from './markers';

const n = (v: unknown) => Number(v);
// Igualdad monetaria al centavo (#401, AI-064): el seed tiene que generar importes exactos.
const igual = igualesImportes;

export type Resultado = { fallas: string[]; metricas: Record<string, unknown> };

export async function verify(ctx: Ctx, now: Date = new Date()): Promise<Resultado> {
    const fallas: string[] = [];
    const falla = (m: string) => fallas.push(m);
    const demoNum = { startsWith: DEMO_NUMERO_PREFIX };

    // ---- Lotes: estado final esperado ----
    const lotes = await prisma.lote.findMany({ where: { descripcion: { startsWith: DEMO_LOTE_PREFIX } }, include: { propietario: { select: { identificadorValor: true } }, copropietarios: { select: { identificadorValor: true } } } });
    const porMapId = new Map(lotes.map((l) => [l.mapId!, l]));
    for (const f of ctx.finales) {
        const l = porMapId.get(f.mapId);
        if (!l) { falla(`lote ${f.mapId} ausente`); continue; }
        if (l.estado !== f.estado) falla(`lote ${f.mapId}: estado ${l.estado}, esperado ${f.estado}`);
        if (l.subestado !== f.subestado) falla(`lote ${f.mapId}: subestado ${l.subestado}, esperado ${f.subestado}`);
        if (!l.propietario.identificadorValor.endsWith(f.propietario)) falla(`lote ${f.mapId}: propietario inesperado`);
        const copro = l.copropietarios.map((c) => c.identificadorValor);
        if (copro.length !== f.copropietarios.length || !f.copropietarios.every((k) => copro.some((v) => v.endsWith(k)))) {
            falla(`lote ${f.mapId}: copropietarios inesperados`);
        }
        if (copro.includes(l.propietario.identificadorValor)) falla(`lote ${f.mapId}: el principal figura como copropietario`);
    }
    if (lotes.some((l) => ctx.ocupados.has(l.mapId!))) falla('un lote demo ocupa un mapId preexistente');

    // ---- Invariantes globales (toda la base) ----
    const vigentes = await prisma.reserva.groupBy({ by: ['loteId'], where: { estado: { in: ['ACTIVA', 'ACEPTADA'] }, ventaId: null, estadoOperativo: 'OPERATIVO' }, _count: true });
    for (const g of vigentes) if (g._count > 1) falla(`lote ${g.loteId}: más de una reserva vigente`);
    const priAct = await prisma.prioridad.groupBy({ by: ['loteId'], where: { estado: 'ACTIVA' }, _count: true });
    for (const g of priAct) if (g._count > 1) falla(`lote ${g.loteId}: más de una prioridad activa`);
    const alqAct = await prisma.alquiler.groupBy({ by: ['loteId'], where: { estado: 'ACTIVO' }, _count: true });
    for (const g of alqAct) if (g._count > 1) falla(`lote ${g.loteId}: más de un alquiler activo`);

    // ---- Coherencia lote ↔ operaciones (lotes demo) ----
    const ids = lotes.map((l) => l.id);
    const [reservas, prioridades, promos, ventas, alquileres] = await Promise.all([
        prisma.reserva.findMany({ where: { loteId: { in: ids } }, include: { cliente: true, ofertas: { orderBy: { createdAt: 'asc' } } } }),
        prisma.prioridad.findMany({ where: { loteId: { in: ids } } }),
        prisma.promocion.findMany({ where: { loteId: { in: ids } } }),
        prisma.venta.findMany({ where: { loteId: { in: ids } }, include: { compradores: true, reservaConsumo: true, planPagos: { include: { cuotas: { include: { pagos: true } } } }, pagosRegistrados: true, correccionesMonto: { orderBy: { versionNueva: 'asc' } } } }),
        prisma.alquiler.findMany({ where: { loteId: { in: ids } } }),
    ]);
    for (const l of lotes) {
        const vig = reservas.filter((r) => r.loteId === l.id && !r.ventaId && ['ACTIVA', 'ACEPTADA', 'CONTRAOFERTA'].includes(r.estado));
        const pri = prioridades.filter((p) => p.loteId === l.id && p.estado === 'ACTIVA');
        const pro = promos.filter((p) => p.loteId === l.id && p.activa);
        const vta = ventas.filter((v) => v.loteId === l.id && v.estado !== 'CANCELADA' && v.estadoOperativo === 'OPERATIVO');
        const esperado = vta.length ? 'VENDIDO' : vig.length ? 'RESERVADO' : pri.length ? 'CON_PRIORIDAD' : pro.length ? 'EN_PROMOCION' : null;
        if (esperado && l.estado !== esperado) falla(`lote ${l.mapId}: ${l.estado} con operación que exige ${esperado}`);
        if (!esperado && !['DISPONIBLE', 'NO_DISPONIBLE'].includes(l.estado)) falla(`lote ${l.mapId}: ${l.estado} sin operación que lo sostenga`);
        if (pro.length && l.estado === 'EN_PROMOCION' && !igual(n(l.precio), n(pro[0].precioPromocional))) falla(`lote ${l.mapId}: precio distinto del promocional`);
        if (vta.length > 1) falla(`lote ${l.mapId}: más de una venta vigente`);
    }
    for (const p of promos) if (n(p.precioPromocional) >= n(p.precioAnterior)) falla(`promoción del lote ${p.loteId}: precio promocional no menor`);
    for (const a of alquileres) if (a.estado === 'FINALIZADO' && (!a.fechaFin || a.fechaFin < a.fechaInicio)) falla(`alquiler ${a.id}: fechas inválidas`);

    // ---- Reservas: ofertas, consumo y aislamiento ----
    for (const r of reservas.filter((x) => x.numero.startsWith(DEMO_NUMERO_PREFIX))) {
        if (r.ofertas.length === 0) falla(`${r.numero}: sin ofertas`);
        else {
            if (!igual(n(r.ofertaInicial), n(r.ofertas[0].monto))) falla(`${r.numero}: ofertaInicial ≠ primera oferta`);
            if (!igual(n(r.ofertaActual), n(r.ofertas[r.ofertas.length - 1].monto))) falla(`${r.numero}: ofertaActual ≠ última oferta`);
        }
        if (r.inmobiliariaId && r.cliente.inmobiliariaId !== r.inmobiliariaId) falla(`${r.numero}: cliente de otra inmobiliaria`);
        for (const o of r.ofertas) if ((o.ownerType === 'INMOBILIARIA') !== (o.efectorId != null)) falla(`${r.numero}: efector de oferta inconsistente`);
        if (r.ventaId && r.estado !== 'ACEPTADA') falla(`${r.numero}: consumida por venta pero no ACEPTADA`);
    }

    // ---- Ventas, planes, cuotas y pagos ----
    let cuotasTotal = 0, pagosTotal = 0;
    for (const v of ventas.filter((x) => x.numero.startsWith(DEMO_NUMERO_PREFIX))) {
        if (v.estado === 'ESCRITURADO' && !v.fechaEscrituraReal) falla(`${v.numero}: ESCRITURADO sin fechaEscrituraReal`);
        if (v.estado === 'CANCELADA' && (!v.fechaCancelacion || !v.motivoCancelacion)) falla(`${v.numero}: CANCELADA sin fecha o motivo`);
        if (!v.compradores.some((c) => c.id === v.compradorId)) falla(`${v.numero}: comprador principal fuera de compradores`);
        if (v.inmobiliariaId && v.compradores.some((c) => c.inmobiliariaId !== v.inmobiliariaId)) falla(`${v.numero}: comprador de otra inmobiliaria`);
        const r = v.reservaConsumo;
        // AI-067: Venta.moneda es la autoritativa; la reserva consumida y todos los planes la comparten.
        if (r && r.moneda !== v.moneda) falla(`${v.numero}: moneda ${v.moneda} distinta de la de su reserva (${r.moneda})`);
        if (v.planPagos.some((p) => p.moneda !== v.moneda)) falla(`${v.numero}: plan en una moneda distinta de la venta`);
        if (r) {
            if (!v.compradores.some((c) => c.id === r.clienteId)) falla(`${v.numero}: el cliente de la reserva no es comprador`);
            if (r.inmobiliariaId !== v.inmobiliariaId) falla(`${v.numero}: inmobiliaria distinta de la reserva`);
            // Una corrección de monto (AI-063) deja la oferta como antecedente: la primera parte de ella.
            const montoOriginal = v.correccionesMonto.length ? n(v.correccionesMonto[0].montoAnterior) : n(v.monto);
            if (!igual(montoOriginal, montoVentaEsperadoDesdeReserva({ ...r, estado: 'ACEPTADA' }))) falla(`${v.numero}: monto ≠ oferta aceptada`);
            const ultima = v.correccionesMonto[v.correccionesMonto.length - 1];
            if (ultima && !igual(n(v.monto), n(ultima.montoNuevo))) falla(`${v.numero}: monto ≠ última corrección de monto`);
        }
        const plan = v.planPagos.find((p) => p.esVigente);
        let pagado = 0, saldo = 0;
        if (plan) {
            // AI-080: null si la seña está en otra moneda; el plan no se controla contra el monto.
            const senaDelPlan = senaImputable(v, r, plan.moneda);
            const sena = senaDelPlan != null ? n(senaDelPlan) : 0;
            if (senaDelPlan != null && !igual(n(plan.montoTotalPlanificado), n(v.monto) - sena)) falla(`${v.numero}: total del plan ≠ venta − seña`);
            const capitalCuotas = sumarImportes(...plan.cuotas.map((c) => n(c.montoOriginal)));
            if (!igual(capitalCuotas, montoEsperadoCuotas(plan.tipoFinanciacion, n(plan.montoTotalPlanificado), n(plan.montoAnticipo)))) {
                falla(`${v.numero}: las cuotas no suman el importe del plan`);
            }
            for (const c of plan.cuotas) {
                cuotasTotal++;
                // Misma aritmética exacta que el pago y el recargo (#401, AI-064).
                const pagosC = sumarImportes(...c.pagos.map((p) => n(p.monto)));
                const exigible = sumarImportes(n(c.montoOriginal), n(c.montoRecargoManual));
                const saldoEsperado = calcularSaldoPendiente(exigible, pagosC);
                if (!igual(n(c.montoTotalExigible), exigible)) falla(`${v.numero} cuota ${c.numeroCuota}: exigible`);
                if (!igual(n(c.montoPagado), pagosC)) falla(`${v.numero} cuota ${c.numeroCuota}: pagado ≠ suma de pagos`);
                if (!igual(n(c.saldoPendiente), saldoEsperado)) falla(`${v.numero} cuota ${c.numeroCuota}: saldo`);
                if (c.estadoCuota !== determinarEstadoCuota(pagosC, saldoEsperado)) falla(`${v.numero} cuota ${c.numeroCuota}: estado`);
                pagado += n(c.montoPagado); saldo += n(c.saldoPendiente);
            }
            for (const p of v.pagosRegistrados) {
                pagosTotal++;
                if (p.fechaPago < v.fechaVenta || p.fechaPago > now) falla(`${v.numero}: pago fuera de fecha`);
                if (!(p.referencia ?? '').startsWith(DEMO_PAGO_PREFIX)) falla(`${v.numero}: pago sin referencia demo`);
            }
        }
        const cobroEsperado = plan ? determinarEstadoCobro(pagado, saldo) : 'PENDIENTE';
        if (v.estadoCobro !== cobroEsperado) falla(`${v.numero}: estadoCobro ${v.estadoCobro}, esperado ${cobroEsperado}`);
    }

    // ---- Prioridades y aislamiento entre inmobiliarias ----
    const demoPri = await prisma.prioridad.findMany({ where: { numero: demoNum } });
    for (const p of demoPri) {
        if ((p.ownerType === 'INMOBILIARIA') !== (p.inmobiliariaId != null)) falla(`${p.numero}: dueño inconsistente`);
        if (p.estado === 'ACTIVA' && p.fechaFin <= now) falla(`${p.numero}: activa con fecha vencida`);
    }
    for (const inmo of await prisma.inmobiliaria.findMany({ where: { razonSocial: { endsWith: ' (DEMO)' } } })) {
        const activas = await prisma.prioridad.count({ where: { inmobiliariaId: inmo.id, estado: 'ACTIVA' } });
        if (activas > inmo.maxPrioridadesActivas) falla(`${inmo.nombre}: supera el máximo de prioridades activas`);
        if (await prisma.user.count({ where: { inmobiliariaId: inmo.id } }) === 0) falla(`${inmo.nombre}: sin usuario INMOBILIARIA`);
    }
    for (const r of await prisma.reserva.findMany({ where: { numero: demoNum, estado: { in: ['ACTIVA', 'CONTRAOFERTA', 'ACEPTADA'] }, ventaId: null } })) {
        if (r.fechaFinReserva <= now && r.estado !== 'ACEPTADA') falla(`${r.numero}: vigente con fecha de fin vencida`);
    }
    const familia = await prisma.persona.findMany({ where: { identificadorValor: { startsWith: 'DEMO-' }, categoria: 'MIEMBRO_FAMILIAR' }, include: { jefeDeFamilia: true } });
    for (const p of familia) if (!p.jefeDeFamilia || p.jefeDeFamilia.categoria !== 'OPERATIVA') falla(`persona ${p.identificadorValor}: miembro sin jefe operativo`);

    // ---- Compatibilidad con reportes (los mismos servicios que usa la API y el panel Resumen) ----
    const hoy = now.toISOString().slice(0, 10);
    const desde = new Date(now.getTime() - 300 * 86400000).toISOString().slice(0, 10);
    const inv = await reporte.getReporteInventario({} as any);
    // #446: una moneda por consulta. El dataset demo tiene ventas en las dos.
    const vts = await reporte.getReporteVentas({ desde, hasta: hoy, moneda: 'USD' });
    const vtsArs = await reporte.getReporteVentas({ desde, hasta: hoy, moneda: 'ARS' });
    const cv = await reporte.getReporteCuotasVencidas({ moneda: 'USD' } as any);
    if (inv.filas.length === 0) falla('reporte de inventario vacío');
    for (const r of [vts, vtsArs]) if (r.filas.length === 0) falla(`reporte de ventas en ${r.moneda} vacío`);
    if (cv.cuotas === 0) falla('reporte de cuotas vencidas sin cuotas (el dataset incluye atrasos)');
    // #436: una venta demo en revisión (M3) quedaría fuera del saldo. Las ajenas al dataset no se juzgan acá.
    const cvArs = await reporte.getReporteCuotasVencidas({ moneda: 'ARS' } as any);
    for (const v of [...cv.ventasEnRevision, ...cvArs.ventasEnRevision]) {
        if (v.ventaNumero.startsWith(DEMO_NUMERO_PREFIX)) falla(`${v.ventaNumero}: financiación en revisión (${v.causa})`);
    }

    return {
        fallas,
        metricas: {
            lotesDemo: lotes.length, cuotasDemo: cuotasTotal, pagosDemo: pagosTotal,
            inventario: inv.totales.porEstado, ofrecibles: inv.totales.ofrecibles,
            ventas: { USD: vts.tarjetas, ARS: vtsArs.tarjetas },
            cuotasVencidas: { cuotas: cv.cuotas, ventas: cv.ventas, saldoVencido: cv.saldoVencido },
        },
    };
}
