// Dataset de demostración y QA para staging: definición declarativa, pura y determinista.
// No toca la base. Las fechas se calculan relativas a una fecha de referencia (el día de ejecución),
// así las reservas y prioridades vigentes siguen vigentes y las históricas quedan en el pasado.
// Todos los datos son ficticios: identificadores tipo OTRO "DEMO-…", correos @example.com.

import {
    DEMO_ARCHIVO_PREFIX, DEMO_EMAIL_DOMAIN, DEMO_INMO_SUFFIX, DEMO_LOTE_PREFIX, DEMO_NUMERO_PREFIX,
    DEMO_PAGO_PREFIX, DEMO_PERSONA_PREFIX, DEMO_PROMO_PREFIX,
} from './markers';
import { MAPA_LOTES, type LoteMapa } from './mapa-lotes';

export type InmoKey = 'A' | 'B' | 'C';
export type Owner = 'CCLF' | 'INMOBILIARIA';
export type Medio = 'EFECTIVO' | 'TRANSFERENCIA' | 'DEPOSITO' | 'CHEQUE' | 'OTRO';
export type RoleSeed = 'ADMINISTRADOR' | 'GESTOR' | 'TECNICO' | 'INMOBILIARIA';

export type UserSeed = { key: string; email: string; username: string; role: RoleSeed; inmo?: InmoKey };
export type InmoSeed = { key: InmoKey; nombre: string; razonSocial: string; comxventa: number; contacto: string; userKey: string; maxPrioridadesActivas: number };
export type PersonaSeed = {
    key: string; identificadorValor: string; nombre?: string; apellido?: string; razonSocial?: string;
    email: string | null; inmo: InmoKey | null; categoria: 'OPERATIVA' | 'MIEMBRO_FAMILIAR'; jefe?: string; fechaBaja?: Date;
};
export type OfertaSeed = { monto: number; motivo: string; owner: Owner; fecha: Date };
// AI-067: moneda pactada de reservas y ventas (sin conversiones). El lote sigue publicado en USD.
export type MonedaSeed = 'ARS' | 'USD';
export type ReservaSeed = {
    key: string; numero: string; slot: string; cliente: string; inmo: InmoKey | null; fechaReserva: Date; fechaFinReserva: Date;
    sena: number | null; estado: 'ACTIVA' | 'ACEPTADA' | 'CONTRAOFERTA' | 'EXPIRADA' | 'CANCELADA' | 'RECHAZADA';
    /** USD si no se indica. La venta que la consume la hereda. */
    moneda?: MonedaSeed;
    ofertas: OfertaSeed[]; loteEstadoAlCrear: 'DISPONIBLE' | 'CON_PRIORIDAD' | 'EN_PROMOCION'; consumidaPor?: string;
};
export type PrioridadSeed = {
    key: string; numero: string; slot: string; owner: Owner; inmo: InmoKey | null; fechaInicio: Date; fechaFin: Date;
    estado: 'ACTIVA' | 'FINALIZADA' | 'EXPIRADA' | 'CANCELADA'; consumidaPor?: string;
};
export type CuotaSeed = { numeroCuota: number; tipoCuota: 'ANTICIPO' | 'CUOTA'; fechaVencimiento: Date; montoOriginal: number };
export type PagoSeed = { referencia: string; numeroCuota: number; monto: number; fechaPago: Date; medioPago: Medio };
export type PlanSeed = {
    nombre: string; tipoFinanciacion: 'CONTADO' | 'ANTICIPO_CUOTAS' | 'CUOTAS_FIJAS'; moneda: MonedaSeed;
    montoTotalPlanificado: number; montoAnticipo: number; fechaInicio: Date; cuotas: CuotaSeed[]; pagos: PagoSeed[];
};
export type AlquilerSeed = { inquilino: string; fechaInicio: Date; fechaFin: Date | null };
export type VentaSeed = {
    key: string; numero: string; slot: string; compradores: string[]; inmo: InmoKey | null; monto: number; moneda: MonedaSeed; fechaVenta: Date;
    estado: 'INICIADA' | 'CON_BOLETO' | 'ESCRITURADO' | 'CANCELADA'; tipoPago: 'CONTADO' | 'FINANCIADO';
    plazoEscritura: Date | null; fechaEscrituraReal: Date | null; fechaCancelacion: Date | null; motivoCancelacion: string | null;
    plan: PlanSeed | null; reserva?: string; prioridadPrevia?: string;
    subestado: 'NO_CONSTRUIDO' | 'EN_CONSTRUCCION' | 'CONSTRUIDO'; deuda: boolean; alquileres: AlquilerSeed[];
};
export type PromoSeed = { key: string; slot: string; precioPromocional: number; inicio: Date; fin: Date | null; activa: boolean; explicacion: string };
export type DocumentoSeed = {
    key: string; filename: string; tipo: 'BOLETO' | 'ESCRITURA' | 'PLANO' | 'IMAGEN' | 'OTRO'; slot: string; venta?: string;
    titulo: string; aprobacion?: { comision: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO'; municipio: 'PENDIENTE' | 'APROBADO' | 'RECHAZADO'; observacion?: string };
};
export type LoteSeed = LoteMapa & { slot: string | null; precio: number; frente: number; fondo: number; superficie: number; descripcion: string };

export type Dataset = {
    referencia: Date;
    users: UserSeed[]; inmobiliarias: InmoSeed[]; personas: PersonaSeed[];
    ventas: VentaSeed[]; reservas: ReservaSeed[]; prioridades: PrioridadSeed[]; promociones: PromoSeed[];
    noDisponibles: string[]; vitrina: string[]; documentos: DocumentoSeed[];
    slots: string[];            // orden de asignación de lotes de escenario
    desarrollador: string;      // persona propietaria de los lotes no escriturados
};

// ---------------------------------------------------------------------------------------------
// Fechas: mediodía de Buenos Aires (15:00 UTC) para que ningún huso corra el día.
// ---------------------------------------------------------------------------------------------
export function fechaReferencia(now: Date): Date {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 15, 0, 0));
}
const DIA = 24 * 60 * 60 * 1000;
function addMonths(base: Date, months: number): Date {
    const d = new Date(base);
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + months);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
    return d;
}

// ---------------------------------------------------------------------------------------------
// Usuarios, inmobiliarias y personas
// ---------------------------------------------------------------------------------------------
const mail = (local: string) => `demo.${local}@${DEMO_EMAIL_DOMAIN}`;

export const USERS: UserSeed[] = [
    { key: 'ADMIN', email: mail('admin'), username: 'demo_admin', role: 'ADMINISTRADOR' },
    { key: 'GESTOR', email: mail('gestor'), username: 'demo_gestor', role: 'GESTOR' },
    { key: 'GESTOR2', email: mail('gestor2'), username: 'demo_gestor2', role: 'GESTOR' },
    { key: 'TECNICO', email: mail('tecnico'), username: 'demo_tecnico', role: 'TECNICO' },
    { key: 'INMO_A', email: mail('inmo.pampa'), username: 'demo_inmo_pampa', role: 'INMOBILIARIA', inmo: 'A' },
    { key: 'INMO_B', email: mail('inmo.lobos'), username: 'demo_inmo_lobos', role: 'INMOBILIARIA', inmo: 'B' },
    { key: 'INMO_C', email: mail('inmo.horizonte'), username: 'demo_inmo_horizonte', role: 'INMOBILIARIA', inmo: 'C' },
];

export const INMOBILIARIAS: InmoSeed[] = [
    { key: 'A', nombre: 'Pampa Propiedades', razonSocial: `Pampa Propiedades SRL${DEMO_INMO_SUFFIX}`, comxventa: 3, contacto: mail('contacto.pampa'), userKey: 'INMO_A', maxPrioridadesActivas: 5 },
    { key: 'B', nombre: 'Lobos Campo e Inversiones', razonSocial: `Lobos Campo e Inversiones SA${DEMO_INMO_SUFFIX}`, comxventa: 2.5, contacto: mail('contacto.lobos'), userKey: 'INMO_B', maxPrioridadesActivas: 5 },
    { key: 'C', nombre: 'Horizonte Verde Inmobiliaria', razonSocial: `Horizonte Verde Inmobiliaria SRL${DEMO_INMO_SUFFIX}`, comxventa: 4, contacto: mail('contacto.horizonte'), userKey: 'INMO_C', maxPrioridadesActivas: 5 },
];

const NOMBRES = ['Lucía', 'Martín', 'Sofía', 'Joaquín', 'Valentina', 'Tomás', 'Camila', 'Facundo', 'Julieta', 'Agustín',
    'Martina', 'Nicolás', 'Florencia', 'Santiago', 'Paula', 'Matías', 'Carolina', 'Ignacio', 'Victoria', 'Federico',
    'Rocío', 'Gonzalo', 'Agustina', 'Bruno', 'Milagros', 'Ezequiel', 'Antonella', 'Lautaro', 'Micaela', 'Franco',
    'Celeste', 'Emiliano', 'Belén', 'Rodrigo', 'Daniela', 'Hernán', 'Josefina', 'Leandro', 'Pilar', 'Mariano'];
const APELLIDOS = ['Ferreyra', 'Aguirre', 'Benítez', 'Castro', 'Domínguez', 'Escobar', 'Figueroa', 'Godoy', 'Herrera', 'Ibáñez',
    'Juárez', 'Lucero', 'Medina', 'Navarro', 'Ojeda', 'Paz', 'Quiroga', 'Ríos', 'Sosa', 'Toledo',
    'Urquiza', 'Vera', 'Zalazar', 'Acosta', 'Bustos', 'Cabrera', 'Díaz', 'Funes', 'Giménez', 'Luna',
    'Molina', 'Núñez', 'Ortiz', 'Peralta', 'Rojas', 'Suárez', 'Torres', 'Vega', 'Arias', 'Correa'];
const ascii = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function fisica(key: string, i: number, inmo: InmoKey | null, extra: Partial<PersonaSeed> = {}): PersonaSeed {
    const nombre = NOMBRES[(i * 7) % NOMBRES.length];
    const apellido = APELLIDOS[(i * 11 + 3) % APELLIDOS.length];
    return {
        key, identificadorValor: `${DEMO_PERSONA_PREFIX}${key}`, nombre, apellido,
        email: `${ascii(nombre)}.${ascii(apellido)}.${key.toLowerCase()}@${DEMO_EMAIL_DOMAIN}`,
        inmo, categoria: 'OPERATIVA', ...extra,
    };
}
function juridica(key: string, razonSocial: string, inmo: InmoKey | null): PersonaSeed {
    return { key, identificadorValor: `${DEMO_PERSONA_PREFIX}${key}`, razonSocial, email: `administracion.${key.toLowerCase()}@${DEMO_EMAIL_DOMAIN}`, inmo, categoria: 'OPERATIVA' };
}

// Jefe de familia → cantidad de miembros (los miembros heredan la inmobiliaria del jefe).
const FAMILIAS: Array<[string, number]> = [['C01', 3], ['C02', 2], ['C03', 2], ['C04', 1], ['C06', 2], ['C07', 1],
    ['A01', 2], ['A02', 1], ['B01', 2], ['B03', 1], ['H01', 2], ['H02', 1]];

function buildPersonas(ref: Date): PersonaSeed[] {
    const out: PersonaSeed[] = [juridica('DEV', `Fideicomiso Club de Campo La Federala${DEMO_INMO_SUFFIX}`, null)];
    let i = 0;
    const add = (prefix: string, n: number, inmo: InmoKey | null) => {
        for (let k = 1; k <= n; k++) out.push(fisica(`${prefix}${String(k).padStart(2, '0')}`, i++, inmo));
    };
    add('C', 24, null); add('A', 14, 'A'); add('B', 12, 'B'); add('H', 10, 'C');
    out.push(juridica('J01', `Estancia Los Aromos SA${DEMO_INMO_SUFFIX}`, null));
    out.push(juridica('J02', `AgroLobos SRL${DEMO_INMO_SUFFIX}`, 'B'));
    out.push(juridica('J03', `Inversiones del Salado SA${DEMO_INMO_SUFFIX}`, null));
    let f = 1;
    for (const [jefe, n] of FAMILIAS) {
        const j = out.find((p) => p.key === jefe)!;
        for (let k = 0; k < n; k++) {
            const key = `F${String(f++).padStart(2, '0')}`;
            const p = fisica(key, i++, j.inmo, { categoria: 'MIEMBRO_FAMILIAR', jefe });
            p.apellido = j.apellido; // mismo apellido que el jefe de familia
            p.email = k === 0 ? `${ascii(p.nombre!)}.${ascii(p.apellido!)}.${key.toLowerCase()}@${DEMO_EMAIL_DOMAIN}` : null;
            out.push(p);
        }
    }
    // Bajas lógicas (para filtros de personas eliminadas).
    for (const [key, dias] of [['C23', -40], ['C24', -20]] as const) {
        out.find((p) => p.key === key)!.fechaBaja = new Date(ref.getTime() + dias * DIA);
    }
    return out;
}

// ---------------------------------------------------------------------------------------------
// Planes de pago: cuotas y pagos explícitos (los aplica pago.service, que recalcula estados).
// ---------------------------------------------------------------------------------------------
type PagoSpec = { cuota: number; monto?: number; desfase?: number; medio?: Medio; partes?: number };

function plan(venta: string, ref: Date, tipo: PlanSeed['tipoFinanciacion'], total: number, anticipo: number,
    nCuotas: number, inicio: Date, pagos: PagoSpec[], fechaVenta: Date): PlanSeed {
    const cuotas: CuotaSeed[] = [];
    if (tipo === 'CONTADO') {
        cuotas.push({ numeroCuota: 1, tipoCuota: 'CUOTA', fechaVencimiento: inicio, montoOriginal: total });
    } else {
        let n = 1;
        if (tipo === 'ANTICIPO_CUOTAS') cuotas.push({ numeroCuota: n++, tipoCuota: 'ANTICIPO', fechaVencimiento: inicio, montoOriginal: anticipo });
        const financiado = total - anticipo;
        const monto = financiado / nCuotas;
        if (!Number.isInteger(monto)) throw new Error(`plan ${venta}: cuota no entera`);
        for (let k = 1; k <= nCuotas; k++) {
            cuotas.push({ numeroCuota: n++, tipoCuota: 'CUOTA', fechaVencimiento: addMonths(inicio, k), montoOriginal: monto });
        }
    }
    const ayer = new Date(ref.getTime() - DIA);
    const out: PagoSeed[] = [];
    let seq = 1;
    for (const p of pagos) {
        const cuota = cuotas.find((c) => c.numeroCuota === p.cuota)!;
        const monto = p.monto ?? cuota.montoOriginal;
        const partes = p.partes ?? 1;
        let fecha = new Date(cuota.fechaVencimiento.getTime() + (p.desfase ?? -3) * DIA);
        for (let k = 0; k < partes; k++) {
            const parte = partes === 1 ? monto : (k < partes - 1 ? Math.round(monto * 0.6) : monto - Math.round(monto * 0.6));
            let f = new Date(fecha.getTime() + k * 7 * DIA);
            if (f > ayer) f = ayer;
            if (f < fechaVenta) f = new Date(fechaVenta);
            out.push({ referencia: `${DEMO_PAGO_PREFIX}${venta}-${String(seq++).padStart(2, '0')}`, numeroCuota: p.cuota, monto: parte, fechaPago: f, medioPago: p.medio ?? 'TRANSFERENCIA' });
        }
    }
    const nombre = tipo === 'CONTADO' ? 'Pago contado' : tipo === 'ANTICIPO_CUOTAS' ? `Anticipo + ${nCuotas} cuotas` : `${nCuotas} cuotas fijas`;
    return { nombre, tipoFinanciacion: tipo, moneda: 'USD', montoTotalPlanificado: total, montoAnticipo: tipo === 'CONTADO' ? 0 : anticipo, fechaInicio: inicio, cuotas, pagos: out };
}

// ---------------------------------------------------------------------------------------------
// Escenarios comerciales
// ---------------------------------------------------------------------------------------------
export function buildDataset(now: Date): Dataset {
    const ref = fechaReferencia(now);
    const d = (dias: number) => new Date(ref.getTime() + dias * DIA);
    const num = (tipo: string, n: number) => `${DEMO_NUMERO_PREFIX}${tipo}-${String(n).padStart(3, '0')}`;
    const of = (dias: number, monto: number, owner: Owner, motivo: string): OfertaSeed => ({ fecha: d(dias), monto, owner, motivo });

    const reservas: ReservaSeed[] = [];
    const prioridades: PrioridadSeed[] = [];
    const ventas: VentaSeed[] = [];
    const R = (n: number, r: Omit<ReservaSeed, 'key' | 'numero'>) => reservas.push({ key: `R${String(n).padStart(2, '0')}`, numero: num('RES', n), ...r });
    const P = (n: number, p: Omit<PrioridadSeed, 'key' | 'numero'>) => prioridades.push({ key: `P${String(n).padStart(2, '0')}`, numero: num('PRI', n), ...p });

    type VentaArgs = Omit<VentaSeed, 'key' | 'numero' | 'slot' | 'plan' | 'plazoEscritura' | 'fechaEscrituraReal' | 'fechaCancelacion' | 'motivoCancelacion' | 'subestado' | 'deuda' | 'alquileres' | 'tipoPago' | 'moneda'>
        & Partial<Pick<VentaSeed, 'plazoEscritura' | 'fechaEscrituraReal' | 'fechaCancelacion' | 'motivoCancelacion' | 'subestado' | 'deuda' | 'alquileres' | 'moneda'>>
        & { plan?: (key: string, fechaVenta: Date) => PlanSeed };
    const V = (n: number, v: VentaArgs) => {
        const key = `V${String(n).padStart(2, '0')}`;
        // AI-067: la venta desde una reserva hereda su moneda; el plan hereda la de la venta.
        const reserva = v.reserva ? reservas.find((r) => r.key === v.reserva) : undefined;
        const moneda: MonedaSeed = reserva ? (reserva.moneda ?? 'USD') : (v.moneda ?? 'USD');
        const p = v.plan ? { ...v.plan(key, v.fechaVenta), moneda } : null;
        ventas.push({
            key, numero: num('VTA', n), slot: key, compradores: v.compradores, inmo: v.inmo, monto: v.monto, moneda, fechaVenta: v.fechaVenta, estado: v.estado,
            tipoPago: p && p.tipoFinanciacion !== 'CONTADO' ? 'FINANCIADO' : 'CONTADO',
            plazoEscritura: v.plazoEscritura ?? null, fechaEscrituraReal: v.fechaEscrituraReal ?? null,
            fechaCancelacion: v.fechaCancelacion ?? null, motivoCancelacion: v.motivoCancelacion ?? null,
            plan: p, reserva: v.reserva, prioridadPrevia: v.prioridadPrevia,
            subestado: v.subestado ?? 'NO_CONSTRUIDO', deuda: v.deuda ?? false, alquileres: v.alquileres ?? [],
        });
    };
    const mk = (tipo: PlanSeed['tipoFinanciacion'], total: number, anticipo: number, n: number, inicioDias: number, pagos: PagoSpec[]) =>
        (key: string, fv: Date) => plan(key, ref, tipo, total, anticipo, n, d(inicioDias), pagos, fv);
    const todas = (desde: number, hasta: number, extra: Partial<PagoSpec> = {}): PagoSpec[] =>
        Array.from({ length: hasta - desde + 1 }, (_, i) => ({ cuota: desde + i, ...extra }));

    // ---- A. Ventas escrituradas y totalmente pagadas (CONSTRUIDO, propietario = comprador) ----
    R(1, { slot: 'V01', cliente: 'C01', inmo: null, fechaReserva: d(-250), fechaFinReserva: d(-235), sena: 3000, estado: 'ACEPTADA', loteEstadoAlCrear: 'DISPONIBLE', consumidaPor: 'V01',
        ofertas: [of(-250, 43000, 'CCLF', 'Oferta Inicial'), of(-246, 46000, 'CCLF', 'Contraoferta del Club'), of(-242, 45000, 'CCLF', 'Oferta aceptada')] });
    V(1, { compradores: ['C01'], inmo: null, monto: 45000, fechaVenta: d(-230), estado: 'ESCRITURADO', reserva: 'R01',
        plazoEscritura: d(-150), fechaEscrituraReal: d(-160), subestado: 'CONSTRUIDO',
        plan: mk('CONTADO', 42000, 0, 1, -230, [{ cuota: 1, desfase: 2 }]),
        alquileres: [{ inquilino: 'C15', fechaInicio: d(-140), fechaFin: d(-70) }, { inquilino: 'C16', fechaInicio: d(-60), fechaFin: null }] });

    P(1, { slot: 'V02', owner: 'INMOBILIARIA', inmo: 'A', fechaInicio: d(-230), fechaFin: d(-200), estado: 'FINALIZADA', consumidaPor: 'R02' });
    R(2, { slot: 'V02', cliente: 'A01', inmo: 'A', fechaReserva: d(-215), fechaFinReserva: d(-200), sena: null, estado: 'ACEPTADA', loteEstadoAlCrear: 'CON_PRIORIDAD', consumidaPor: 'V02',
        ofertas: [of(-215, 52000, 'INMOBILIARIA', 'Oferta Inicial')] });
    V(2, { compradores: ['A01'], inmo: 'A', monto: 52000, fechaVenta: d(-210), estado: 'ESCRITURADO', reserva: 'R02', prioridadPrevia: 'P01',
        plazoEscritura: d(-50), fechaEscrituraReal: d(-60), subestado: 'EN_CONSTRUCCION',
        plan: mk('ANTICIPO_CUOTAS', 52000, 20000, 4, -205, [{ cuota: 1, desfase: 0, partes: 2 }, { cuota: 2 }, { cuota: 3, partes: 2 }, { cuota: 4 }, { cuota: 5 }]) });

    V(3, { compradores: ['J01'], inmo: null, monto: 60000, fechaVenta: d(-190), estado: 'ESCRITURADO', plazoEscritura: d(-90), fechaEscrituraReal: d(-100), subestado: 'CONSTRUIDO',
        plan: mk('CONTADO', 60000, 0, 1, -190, [{ cuota: 1, desfase: 2, partes: 2, medio: 'DEPOSITO' }]),
        alquileres: [{ inquilino: 'C17', fechaInicio: d(-95), fechaFin: d(-70) }, { inquilino: 'C18', fechaInicio: d(-65), fechaFin: d(-40) }, { inquilino: 'C19', fechaInicio: d(-35), fechaFin: d(-12) }] });

    R(3, { slot: 'V04', cliente: 'B01', inmo: 'B', fechaReserva: d(-185), fechaFinReserva: d(-170), sena: 3000, estado: 'ACEPTADA', loteEstadoAlCrear: 'DISPONIBLE', consumidaPor: 'V04',
        ofertas: [of(-185, 48000, 'INMOBILIARIA', 'Oferta Inicial')] });
    V(4, { compradores: ['B01', 'B02'], inmo: 'B', monto: 48000, fechaVenta: d(-180), estado: 'ESCRITURADO', reserva: 'R03', plazoEscritura: d(-30), fechaEscrituraReal: d(-40), subestado: 'CONSTRUIDO',
        plan: mk('CUOTAS_FIJAS', 45000, 0, 6, -175, [{ cuota: 1, partes: 2 }, { cuota: 2 }, { cuota: 3, desfase: 5, partes: 2 }, { cuota: 4 }, { cuota: 5, partes: 2 }, { cuota: 6, medio: 'CHEQUE' }]),
        alquileres: [{ inquilino: 'C20', fechaInicio: d(-30), fechaFin: null }] });

    V(5, { compradores: ['C02'], inmo: null, monto: 39000, fechaVenta: d(-240), estado: 'ESCRITURADO', plazoEscritura: d(-160), fechaEscrituraReal: d(-170), subestado: 'CONSTRUIDO',
        plan: mk('CONTADO', 39000, 0, 1, -240, [{ cuota: 1, desfase: 2, partes: 2 }]),
        alquileres: [{ inquilino: 'C21', fechaInicio: d(-160), fechaFin: d(-100) }, { inquilino: 'C22', fechaInicio: d(-90), fechaFin: null }] });

    // ---- B. Ventas financiadas en curso: cuotas pagas, parciales, pendientes y vencidas ----
    V(6, { compradores: ['C03'], inmo: null, monto: 50000, fechaVenta: d(-200), estado: 'CON_BOLETO', plazoEscritura: d(120),
        plan: mk('ANTICIPO_CUOTAS', 50000, 14000, 12, -195, [{ cuota: 1, desfase: 0 }, ...todas(2, 3), { cuota: 4, partes: 2 }, { cuota: 5 }, { cuota: 6, partes: 2 }, { cuota: 7 }, { cuota: 8, monto: 1200, desfase: -20 }]) });

    R(4, { slot: 'V07', cliente: 'A02', inmo: 'A', fechaReserva: d(-170), fechaFinReserva: d(-150), sena: null, estado: 'ACEPTADA', loteEstadoAlCrear: 'DISPONIBLE', consumidaPor: 'V07',
        ofertas: [of(-170, 45000, 'INMOBILIARIA', 'Oferta Inicial'), of(-166, 47500, 'CCLF', 'Contraoferta del Club'), of(-162, 46800, 'INMOBILIARIA', 'Contraoferta del cliente'), of(-158, 46800, 'CCLF', 'Oferta aceptada')] });
    V(7, { compradores: ['A02'], inmo: 'A', monto: 46800, fechaVenta: d(-150), estado: 'CON_BOLETO', reserva: 'R04', plazoEscritura: d(200), deuda: true,
        plan: mk('CUOTAS_FIJAS', 46800, 0, 12, -145, [{ cuota: 1, partes: 2 }, { cuota: 2, desfase: 5 }, { cuota: 3, monto: 2000, desfase: 4 }]) });

    V(8, { compradores: ['B03'], inmo: 'B', monto: 41000, fechaVenta: d(-120), estado: 'CON_BOLETO', plazoEscritura: d(150), deuda: true,
        plan: mk('ANTICIPO_CUOTAS', 41000, 11000, 10, -115, [{ cuota: 1, desfase: 0, partes: 2 }, { cuota: 2, partes: 2 }, { cuota: 3 }]) });

    R(16, { slot: 'V09', cliente: 'C14', inmo: null, fechaReserva: d(-140), fechaFinReserva: d(-125), sena: null, estado: 'EXPIRADA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-140, 52000, 'CCLF', 'Oferta Inicial')] });
    V(9, { compradores: ['C04', 'C05'], inmo: null, monto: 55000, fechaVenta: d(-100), estado: 'CON_BOLETO', plazoEscritura: d(90),
        plan: mk('CUOTAS_FIJAS', 55000, 0, 10, -95, [{ cuota: 1, partes: 2 }, { cuota: 2, partes: 2 }, { cuota: 3, desfase: -1 }]) });

    V(10, { compradores: ['H01'], inmo: 'C', monto: 43000, fechaVenta: d(-80), estado: 'CON_BOLETO', plazoEscritura: d(160), deuda: true,
        plan: mk('ANTICIPO_CUOTAS', 43000, 13000, 6, -75, [{ cuota: 1, desfase: 0, partes: 2 }, { cuota: 2 }, { cuota: 3, monto: 2000, desfase: 2 }]) });

    P(9, { slot: 'V11', owner: 'CCLF', inmo: null, fechaInicio: d(-75), fechaFin: d(-45), estado: 'FINALIZADA', consumidaPor: 'V11' });
    V(11, { compradores: ['J03'], inmo: null, monto: 58000, fechaVenta: d(-60), estado: 'CON_BOLETO', prioridadPrevia: 'P09', plazoEscritura: d(180),
        plan: mk('CUOTAS_FIJAS', 58000, 0, 8, -55, [{ cuota: 1 }]) });

    // ---- C. Escritura pendiente (con boleto y pago completo o en curso) ----
    V(12, { compradores: ['C06'], inmo: null, monto: 47000, fechaVenta: d(-170), estado: 'CON_BOLETO', plazoEscritura: d(20), subestado: 'EN_CONSTRUCCION',
        plan: mk('CONTADO', 47000, 0, 1, -170, [{ cuota: 1, desfase: 2 }]) });
    R(5, { slot: 'V13', cliente: 'A03', inmo: 'A', fechaReserva: d(-150), fechaFinReserva: d(-138), sena: 4000, estado: 'ACEPTADA', loteEstadoAlCrear: 'DISPONIBLE', consumidaPor: 'V13',
        ofertas: [of(-150, 44000, 'INMOBILIARIA', 'Oferta Inicial')] });
    V(13, { compradores: ['A03'], inmo: 'A', monto: 44000, fechaVenta: d(-140), estado: 'CON_BOLETO', reserva: 'R05', plazoEscritura: d(-10),
        plan: mk('ANTICIPO_CUOTAS', 40000, 10000, 3, -135, [{ cuota: 1, desfase: 0, partes: 2 }, { cuota: 2, partes: 2 }, { cuota: 3 }, { cuota: 4 }]) });
    V(14, { compradores: ['B04'], inmo: 'B', monto: 40000, fechaVenta: d(-90), estado: 'CON_BOLETO', plazoEscritura: d(60),
        plan: mk('CUOTAS_FIJAS', 40000, 0, 4, -85, [{ cuota: 1 }, { cuota: 2 }]) });

    // ---- Ventas iniciadas (recientes) ----
    R(6, { slot: 'V15', cliente: 'C07', inmo: null, fechaReserva: d(-25), fechaFinReserva: d(-5), sena: null, estado: 'ACEPTADA', loteEstadoAlCrear: 'DISPONIBLE', consumidaPor: 'V15',
        ofertas: [of(-25, 49000, 'CCLF', 'Oferta Inicial')] });
    V(15, { compradores: ['C07'], inmo: null, monto: 49000, fechaVenta: d(-12), estado: 'INICIADA', reserva: 'R06', plazoEscritura: d(200),
        plan: mk('ANTICIPO_CUOTAS', 49000, 19000, 6, -10, [{ cuota: 1, desfase: 1 }]) });
    // AI-067: venta directa pactada en ARS con su plan en ARS (el lote sigue publicado en USD).
    V(16, { compradores: ['H02'], inmo: 'C', monto: 50400000, moneda: 'ARS', fechaVenta: d(-8), estado: 'INICIADA', plazoEscritura: d(240),
        plan: mk('CUOTAS_FIJAS', 50400000, 0, 12, -5, []) });
    V(17, { compradores: ['A04'], inmo: 'A', monto: 51000, fechaVenta: d(-5), estado: 'INICIADA', plazoEscritura: d(210) });
    // AI-067: venta directa en ARS sin financiación (su moneda todavía se puede rectificar).
    V(18, { compradores: ['H07'], inmo: 'C', monto: 45600000, moneda: 'ARS', fechaVenta: d(-3), estado: 'INICIADA', plazoEscritura: d(180) });

    // ---- Ventas canceladas (el lote vuelve a DISPONIBLE; los pagos registrados se conservan) ----
    V(19, { compradores: ['B05'], inmo: 'B', monto: 45000, fechaVenta: d(-160), estado: 'CANCELADA', fechaCancelacion: d(-120), motivoCancelacion: 'Desistimiento del comprador (dato ficticio de demostración)',
        plan: mk('CUOTAS_FIJAS', 45000, 0, 6, -155, [{ cuota: 1, desfase: -2 }]) });
    V(20, { compradores: ['C09'], inmo: null, monto: 41000, fechaVenta: d(-45), estado: 'CANCELADA', fechaCancelacion: d(-30), motivoCancelacion: 'Financiación no aprobada (dato ficticio de demostración)' });

    // ---- D. Reservas activas (lote RESERVADO) ----
    R(7, { slot: 'V20', cliente: 'C10', inmo: null, fechaReserva: d(-10), fechaFinReserva: d(20), sena: 2000, estado: 'ACTIVA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-10, 40000, 'CCLF', 'Oferta Inicial')] });
    R(8, { slot: 'R08', cliente: 'C11', inmo: null, fechaReserva: d(-6), fechaFinReserva: d(24), sena: 1500, estado: 'ACTIVA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-6, 44500, 'CCLF', 'Oferta Inicial')] });
    // AI-067: reserva en ARS sin seña ni negociación (su moneda todavía se puede rectificar).
    R(9, { slot: 'R09', cliente: 'A05', inmo: 'A', fechaReserva: d(-15), fechaFinReserva: d(15), sena: null, estado: 'ACTIVA', loteEstadoAlCrear: 'DISPONIBLE', moneda: 'ARS', ofertas: [of(-15, 55200000, 'INMOBILIARIA', 'Oferta Inicial')] });
    P(2, { slot: 'R10', owner: 'INMOBILIARIA', inmo: 'B', fechaInicio: d(-30), fechaFin: d(10), estado: 'FINALIZADA', consumidaPor: 'R10' });
    R(10, { slot: 'R10', cliente: 'B06', inmo: 'B', fechaReserva: d(-18), fechaFinReserva: d(12), sena: 2500, estado: 'ACTIVA', loteEstadoAlCrear: 'CON_PRIORIDAD', ofertas: [of(-18, 43000, 'INMOBILIARIA', 'Oferta Inicial')] });
    R(11, { slot: 'V19', cliente: 'H03', inmo: 'C', fechaReserva: d(-4), fechaFinReserva: d(26), sena: null, estado: 'ACTIVA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-4, 44000, 'INMOBILIARIA', 'Oferta Inicial')] });

    // ---- E. Contraofertas con historial / reservas aceptadas sin venta todavía ----
    R(12, { slot: 'R12', cliente: 'H04', inmo: 'C', fechaReserva: d(-14), fechaFinReserva: d(16), sena: null, estado: 'CONTRAOFERTA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-14, 40000, 'INMOBILIARIA', 'Oferta Inicial'), of(-11, 43500, 'CCLF', 'Contraoferta del Club')] });
    R(13, { slot: 'R13', cliente: 'C12', inmo: null, fechaReserva: d(-9), fechaFinReserva: d(21), sena: null, estado: 'CONTRAOFERTA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-9, 37000, 'CCLF', 'Oferta Inicial'), of(-7, 40000, 'CCLF', 'Contraoferta del Club'), of(-5, 38500, 'CCLF', 'Nueva oferta del cliente')] });
    R(14, { slot: 'R14', cliente: 'A06', inmo: 'A', fechaReserva: d(-20), fechaFinReserva: d(10), sena: 2000, estado: 'ACEPTADA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-20, 41000, 'INMOBILIARIA', 'Oferta Inicial'), of(-17, 42500, 'CCLF', 'Contraoferta del Club'), of(-15, 42000, 'INMOBILIARIA', 'Contraoferta del cliente'), of(-13, 42000, 'CCLF', 'Oferta aceptada')] });
    R(15, { slot: 'R15', cliente: 'C13', inmo: null, fechaReserva: d(-16), fechaFinReserva: d(14), sena: null, estado: 'ACEPTADA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-16, 39000, 'CCLF', 'Oferta Inicial'), of(-12, 39000, 'CCLF', 'Oferta aceptada')] });

    // ---- G. Reservas históricas: expiradas, canceladas y rechazadas (lote restaurado) ----
    R(17, { slot: 'R17', cliente: 'B07', inmo: 'B', fechaReserva: d(-70), fechaFinReserva: d(-55), sena: null, estado: 'EXPIRADA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-70, 39500, 'INMOBILIARIA', 'Oferta Inicial')] });
    R(18, { slot: 'R18', cliente: 'H05', inmo: 'C', fechaReserva: d(-50), fechaFinReserva: d(-35), sena: null, estado: 'EXPIRADA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-50, 41500, 'INMOBILIARIA', 'Oferta Inicial')] });
    R(19, { slot: 'R19', cliente: 'C10', inmo: null, fechaReserva: d(-110), fechaFinReserva: d(-95), sena: null, estado: 'EXPIRADA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-110, 41000, 'CCLF', 'Oferta Inicial'), of(-106, 44000, 'CCLF', 'Contraoferta del Club')] });
    R(20, { slot: 'R20', cliente: 'C11', inmo: null, fechaReserva: d(-80), fechaFinReserva: d(-60), sena: null, estado: 'CANCELADA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-80, 42000, 'CCLF', 'Oferta Inicial')] });
    R(21, { slot: 'R21', cliente: 'A07', inmo: 'A', fechaReserva: d(-65), fechaFinReserva: d(-45), sena: null, estado: 'CANCELADA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-65, 40500, 'INMOBILIARIA', 'Oferta Inicial')] });
    R(22, { slot: 'R22', cliente: 'H06', inmo: 'C', fechaReserva: d(-40), fechaFinReserva: d(-20), sena: null, estado: 'CANCELADA', loteEstadoAlCrear: 'DISPONIBLE', ofertas: [of(-40, 38000, 'INMOBILIARIA', 'Oferta Inicial')] });
    R(23, { slot: 'R23', cliente: 'B08', inmo: 'B', fechaReserva: d(-95), fechaFinReserva: d(-80), sena: null, estado: 'RECHAZADA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-95, 36000, 'INMOBILIARIA', 'Oferta Inicial'), of(-93, 36000, 'CCLF', 'Oferta rechazada: por debajo del precio de lista')] });
    R(24, { slot: 'R24', cliente: 'C13', inmo: null, fechaReserva: d(-75), fechaFinReserva: d(-60), sena: null, estado: 'RECHAZADA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-75, 33000, 'CCLF', 'Oferta Inicial'), of(-73, 33000, 'CCLF', 'Oferta rechazada')] });
    R(25, { slot: 'R25', cliente: 'A08', inmo: 'A', fechaReserva: d(-30), fechaFinReserva: d(-15), sena: null, estado: 'RECHAZADA', loteEstadoAlCrear: 'DISPONIBLE',
        ofertas: [of(-30, 35000, 'INMOBILIARIA', 'Oferta Inicial'), of(-28, 35000, 'CCLF', 'Oferta rechazada: condiciones de pago')] });

    // ---- H/I/J. Prioridades activas, del Club e históricas ----
    P(3, { slot: 'P03', owner: 'INMOBILIARIA', inmo: 'A', fechaInicio: d(-10), fechaFin: d(20), estado: 'ACTIVA' });
    P(4, { slot: 'P04', owner: 'INMOBILIARIA', inmo: 'A', fechaInicio: d(-5), fechaFin: d(25), estado: 'ACTIVA' });
    P(5, { slot: 'P05', owner: 'INMOBILIARIA', inmo: 'B', fechaInicio: d(-12), fechaFin: d(18), estado: 'ACTIVA' });
    P(6, { slot: 'P06', owner: 'INMOBILIARIA', inmo: 'C', fechaInicio: d(-3), fechaFin: d(27), estado: 'ACTIVA' });
    P(7, { slot: 'P07', owner: 'CCLF', inmo: null, fechaInicio: d(-20), fechaFin: d(40), estado: 'ACTIVA' });
    P(8, { slot: 'P08', owner: 'CCLF', inmo: null, fechaInicio: d(-8), fechaFin: d(52), estado: 'ACTIVA' });
    P(10, { slot: 'P10', owner: 'INMOBILIARIA', inmo: 'A', fechaInicio: d(-90), fechaFin: d(-60), estado: 'EXPIRADA' });
    P(11, { slot: 'P11', owner: 'INMOBILIARIA', inmo: 'B', fechaInicio: d(-100), fechaFin: d(-70), estado: 'EXPIRADA' });
    P(12, { slot: 'P12', owner: 'INMOBILIARIA', inmo: 'C', fechaInicio: d(-60), fechaFin: d(-30), estado: 'EXPIRADA' });
    P(13, { slot: 'P13', owner: 'CCLF', inmo: null, fechaInicio: d(-130), fechaFin: d(-85), estado: 'EXPIRADA' });
    P(14, { slot: 'P14', owner: 'INMOBILIARIA', inmo: 'B', fechaInicio: d(-50), fechaFin: d(-20), estado: 'CANCELADA' });
    P(15, { slot: 'P15', owner: 'INMOBILIARIA', inmo: 'A', fechaInicio: d(-35), fechaFin: d(-5), estado: 'CANCELADA' });

    // ---- K. Promociones vigentes y finalizadas ----
    const promociones: PromoSeed[] = [
        { key: 'PR1', slot: 'PR1', precioPromocional: 38500, inicio: d(-15), fin: d(30), activa: true, explicacion: 'Promoción de primavera' },
        { key: 'PR2', slot: 'PR2', precioPromocional: 36000, inicio: d(-5), fin: null, activa: true, explicacion: 'Precio especial por pago contado' },
        { key: 'PR3', slot: 'PR3', precioPromocional: 40500, inicio: d(-20), fin: d(10), activa: true, explicacion: 'Lote frente a espacio verde' },
        { key: 'PR4', slot: 'PR4', precioPromocional: 35000, inicio: d(-120), fin: d(-90), activa: false, explicacion: 'Promoción de lanzamiento (finalizada)' },
        { key: 'PR5', slot: 'PR5', precioPromocional: 37000, inicio: d(-100), fin: d(-70), activa: false, explicacion: 'Promoción de otoño (finalizada)' },
        { key: 'PR6', slot: 'PR6', precioPromocional: 39000, inicio: d(-80), fin: d(-50), activa: false, explicacion: 'Descuento por financiación propia (finalizada)' },
        { key: 'PR7', slot: 'PR7', precioPromocional: 36500, inicio: d(-60), fin: d(-35), activa: false, explicacion: 'Promoción retirada antes de término' },
        { key: 'PR8', slot: 'PR8', precioPromocional: 38000, inicio: d(-45), fin: d(-25), activa: false, explicacion: 'Semana del club (finalizada)' },
    ].map((p) => ({ ...p, explicacion: `${DEMO_PROMO_PREFIX} ${p.explicacion}` }));

    const noDisponibles = ['ND1', 'ND2', 'ND3', 'ND4'];
    const vitrina = ['VI1', 'VI2', 'VI3'];

    // ---- Documentos (se cargan por la API: el adaptador real de GCS) ----
    const documentos: DocumentoSeed[] = [];
    const doc = (key: string, tipo: DocumentoSeed['tipo'], slot: string, titulo: string, extra: Partial<DocumentoSeed> = {}) =>
        documentos.push({ key, tipo, slot, titulo, filename: `${DEMO_ARCHIVO_PREFIX}${key}.${tipo === 'IMAGEN' ? 'png' : 'pdf'}`, ...extra });
    for (const v of ['V01', 'V02', 'V03', 'V04', 'V05', 'V06', 'V07', 'V12', 'V13', 'V14']) doc(`BOLETO_${v}`, 'BOLETO', v, 'Boleto de compraventa', { venta: v });
    for (const v of ['V01', 'V02', 'V03', 'V04', 'V05']) doc(`ESCRITURA_${v}`, 'ESCRITURA', v, 'Escritura traslativa de dominio', { venta: v });
    doc('PLANO_V01', 'PLANO', 'V01', 'Plano de vivienda unifamiliar', { aprobacion: { comision: 'APROBADO', municipio: 'APROBADO' } });
    doc('PLANO_V03', 'PLANO', 'V03', 'Plano de vivienda y quincho', { aprobacion: { comision: 'APROBADO', municipio: 'APROBADO' } });
    doc('PLANO_V04', 'PLANO', 'V04', 'Plano de vivienda unifamiliar', { aprobacion: { comision: 'APROBADO', municipio: 'APROBADO' } });
    doc('PLANO_V02', 'PLANO', 'V02', 'Plano de obra en construcción', { aprobacion: { comision: 'APROBADO', municipio: 'PENDIENTE' } });
    doc('PLANO_V12', 'PLANO', 'V12', 'Plano de obra presentado', { aprobacion: { comision: 'PENDIENTE', municipio: 'PENDIENTE' } });
    doc('PLANO_V14', 'PLANO', 'V14', 'Anteproyecto de vivienda', { aprobacion: { comision: 'RECHAZADO', municipio: 'PENDIENTE', observacion: 'Observación ficticia: el retiro frontal no cumple el reglamento.' } });
    for (const s of ['PR1', 'PR2', 'PR3', 'VI1', 'VI2', 'VI3']) doc(`IMAGEN_${s}`, 'IMAGEN', s, 'Fotografía del lote');
    doc('OTRO_V06', 'OTRO', 'V06', 'Constancia de pagos', { venta: 'V06' });
    doc('OTRO_V09', 'OTRO', 'V09', 'Acta de entrega de posesión', { venta: 'V09' });
    doc('OTRO_V15', 'OTRO', 'V15', 'Recibo de anticipo', { venta: 'V15' });

    // Orden de asignación de lotes de escenario (cada slot recibe un lote distinto del mapa).
    const slots = [
        ...ventas.map((v) => v.slot),
        'R08', 'R09', 'R10', 'R12', 'R13', 'R14', 'R15', 'R17', 'R18', 'R19', 'R20', 'R21', 'R22', 'R23', 'R24', 'R25',
        'P03', 'P04', 'P05', 'P06', 'P07', 'P08', 'P10', 'P11', 'P12', 'P13', 'P14', 'P15',
        ...promociones.map((p) => p.slot), ...noDisponibles, ...vitrina,
    ];

    return {
        referencia: ref, users: USERS, inmobiliarias: INMOBILIARIAS, personas: buildPersonas(ref),
        ventas, reservas, prioridades, promociones, noDisponibles, vitrina, documentos, slots, desarrollador: 'DEV',
    };
}

// ---------------------------------------------------------------------------------------------
// Lotes del mapa: precio y medidas de demostración, y asignación determinista de slots.
// ---------------------------------------------------------------------------------------------
const PRECIO_BASE: Record<number, number> = { 3: 42000, 4: 40000, 6: 55000, 7: 36000, 8: 38000, 11: 39000, 14: 44000, 15: 41000 };

export function precioListaBase(l: LoteMapa): number {
    return (PRECIO_BASE[l.fraccion] ?? 40000) + ((l.numero * 37) % 9) * 750;
}

/**
 * Asigna un lote del mapa a cada slot. Recorre las fracciones en ronda (para repartir los
 * escenarios en el mapa), saltea los mapId ocupados por lotes que NO son del seed y es
 * determinista para un mismo conjunto de ocupados.
 */
export function asignarSlots(slots: string[], ocupados: ReadonlySet<string>): Map<string, LoteMapa> {
    const porFraccion = new Map<number, LoteMapa[]>();
    for (const l of MAPA_LOTES) {
        if (ocupados.has(l.mapId)) continue;
        if (!porFraccion.has(l.fraccion)) porFraccion.set(l.fraccion, []);
        porFraccion.get(l.fraccion)!.push(l);
    }
    // Dentro de cada fracción: permutación con paso 3 (0,3,6,…,1,4,7,…,2,5,8,…) para no amontonar.
    for (const [f, lista] of porFraccion) {
        porFraccion.set(f, lista.map((l, i) => ({ l, i })).sort((a, b) => (a.i % 3) - (b.i % 3) || a.i - b.i).map((x) => x.l));
    }
    const orden = [3, 7, 11, 15, 4, 8, 14, 6].filter((f) => porFraccion.has(f));
    const cursores = new Map(orden.map((f) => [f, 0]));
    const asignados = new Map<string, LoteMapa>();
    let i = 0;
    for (const slot of slots) {
        let lote: LoteMapa | undefined;
        for (let intentos = 0; intentos < orden.length && !lote; intentos++) {
            const f = orden[i++ % orden.length];
            const lista = porFraccion.get(f)!;
            const c = cursores.get(f)!;
            if (c < lista.length) { lote = lista[c]; cursores.set(f, c + 1); }
        }
        if (!lote) throw new Error(`No hay lotes libres del mapa para el slot ${slot}`);
        asignados.set(slot, lote);
    }
    if (new Set([...asignados.values()].map((l) => l.mapId)).size !== asignados.size) throw new Error('Asignación de slots con lotes repetidos');
    return asignados;
}

/** Medidas de demostración (no son geometría del mapa: el SVG no se modifica). */
export function medidas(l: LoteMapa): { frente: number; fondo: number; superficie: number } {
    const frente = 25 + (l.numero % 4) * 2.5;
    const fondo = 40 + (l.numero % 5) * 5;
    return { frente, fondo, superficie: frente * fondo };
}

export const descripcionDemo = (l: LoteMapa) => `${DEMO_LOTE_PREFIX} Lote ${l.numero} de la Fracción ${l.fraccion} (datos ficticios de demostración)`;
