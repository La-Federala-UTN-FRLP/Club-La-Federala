// Estado final esperado de cada lote de escenario, derivado de las operaciones del dataset con las
// mismas reglas que aplican los servicios (venta → VENDIDO, reserva vigente → RESERVADO,
// prioridad activa → CON_PRIORIDAD, promoción activa → EN_PROMOCION, cancelación → DISPONIBLE).

import type { Dataset } from './dataset';
import { precioListaBase, medidas } from './dataset';
import type { LoteMapa } from './mapa-lotes';

export type EstadoLoteSeed = 'DISPONIBLE' | 'RESERVADO' | 'VENDIDO' | 'CON_PRIORIDAD' | 'EN_PROMOCION' | 'NO_DISPONIBLE';
export type LoteFinal = {
    mapId: string; numero: number; fraccion: number; slot: string | null;
    estado: EstadoLoteSeed; subestado: 'NO_CONSTRUIDO' | 'EN_CONSTRUCCION' | 'CONSTRUIDO';
    precio: number; propietario: string; deuda: boolean; frente: number; fondo: number; superficie: number;
    /** #427: titulares además del propietario principal (claves de persona del dataset). */
    copropietarios: string[];
};

const redondeoLista = (monto: number) => Math.ceil(monto / 1000) * 1000 + 1000;

export function lotesFinales(ds: Dataset, asignacion: Map<string, LoteMapa>, libres: readonly LoteMapa[]): LoteFinal[] {
    const porSlot = new Map<string, LoteFinal>();
    const base = (l: LoteMapa, slot: string | null): LoteFinal => ({
        mapId: l.mapId, numero: l.numero, fraccion: l.fraccion, slot, estado: 'DISPONIBLE', subestado: 'NO_CONSTRUIDO',
        precio: precioListaBase(l), propietario: ds.desarrollador, copropietarios: [], deuda: false, ...medidas(l),
    });
    for (const [slot, l] of asignacion) porSlot.set(slot, base(l, slot));
    const lote = (slot: string) => {
        const l = porSlot.get(slot);
        if (!l) throw new Error(`slot sin lote: ${slot}`);
        return l;
    };

    // Precio de lista: no menor que ninguna oferta ni venta registrada sobre el lote.
    for (const v of ds.ventas) lote(v.slot).precio = Math.max(lote(v.slot).precio, redondeoLista(v.monto));
    for (const r of ds.reservas) for (const o of r.ofertas) lote(r.slot).precio = Math.max(lote(r.slot).precio, redondeoLista(o.monto));
    for (const p of ds.promociones) lote(p.slot).precio = Math.max(lote(p.slot).precio, Math.ceil((p.precioPromocional + 3500) / 500) * 500);

    for (const v of ds.ventas) {
        const l = lote(v.slot);
        if (v.estado === 'CANCELADA') continue; // vuelve a DISPONIBLE (o lo toma una reserva posterior)
        l.estado = 'VENDIDO';
        l.subestado = v.subestado;
        l.deuda = v.deuda;
        // Escriturado: el primer comprador queda como propietario principal y los demás como
        // copropietarios (#427), igual que el comprador principal y los co-compradores de la venta.
        if (v.estado === 'ESCRITURADO') {
            l.propietario = v.compradores[0];
            l.copropietarios = v.compradores.slice(1);
        }
    }
    for (const r of ds.reservas) {
        const vigente = !r.consumidaPor && (r.estado === 'ACTIVA' || r.estado === 'ACEPTADA' || r.estado === 'CONTRAOFERTA');
        if (vigente) {
            const l = lote(r.slot);
            if (l.estado !== 'DISPONIBLE') throw new Error(`reserva vigente ${r.key} sobre lote ${l.estado}`);
            l.estado = 'RESERVADO';
        }
    }
    for (const p of ds.prioridades) {
        if (p.estado !== 'ACTIVA') continue;
        const l = lote(p.slot);
        if (l.estado !== 'DISPONIBLE') throw new Error(`prioridad activa ${p.key} sobre lote ${l.estado}`);
        l.estado = 'CON_PRIORIDAD';
    }
    for (const p of ds.promociones) {
        if (!p.activa) continue;
        const l = lote(p.slot);
        if (l.estado !== 'DISPONIBLE') throw new Error(`promoción activa ${p.key} sobre lote ${l.estado}`);
        l.estado = 'EN_PROMOCION';
    }
    for (const s of ds.noDisponibles) lote(s).estado = 'NO_DISPONIBLE';

    const asignados = new Set([...asignacion.values()].map((l) => l.mapId));
    return [...porSlot.values(), ...libres.filter((l) => !asignados.has(l.mapId)).map((l) => base(l, null))];
}
