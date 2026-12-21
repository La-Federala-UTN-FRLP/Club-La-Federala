// Restricciones únicas parciales aprobadas en T-10 (AI-060), preparadas fuera de la cadena del CD
// en Backend/migraciones-pendientes/. Se aplica el SQL candidato tal cual sobre la base descartable
// y se elimina el índice al terminar cada caso, para no alterar las demás suites (algunas simulan
// datos heredados que estos índices impedirían).
import fs from 'fs';
import path from 'path';
import { Prisma } from '../../src/generated/prisma';
import { createReserva, updateReserva, MENSAJE_RESERVA_VIGENTE_EXISTENTE } from '../../src/services/reserva.service';
import { createVenta, updateVenta } from '../../src/services/venta.service';
import { updatedLote } from '../../src/services/lote.service';
import { crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

const PENDIENTES = path.resolve(__dirname, '../../migraciones-pendientes');
const RESERVAS = '20261210120000_reserva_vigente_unica_por_lote';
const ALQUILERES = '20261210120100_alquiler_activo_unico_por_lote';
const INDICES = ['Reserva_loteId_vigente_key', 'Alquiler_loteId_activo_key'];
const ADMIN = { role: 'ADMINISTRADOR' };
const DIA = 24 * 60 * 60 * 1000;

let secuencia = 0;
const siguiente = () => ++secuencia;

/** Ejecuta el migration.sql candidato: el bloque de precondición y la creación del índice. */
async function aplicar(nombre: string) {
    const sql = fs.readFileSync(path.join(PENDIENTES, nombre, 'migration.sql'), 'utf8');
    // La sentencia empieza al inicio de una línea (el encabezado también la menciona en comentarios).
    const corte = sql.search(/^CREATE UNIQUE INDEX/m);
    await prisma.$executeRawUnsafe(sql.slice(0, corte));
    await prisma.$executeRawUnsafe(sql.slice(corte));
}

const existeIndice = async (nombre: string) =>
    (await prisma.$queryRaw<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pg_indexes WHERE indexname = ${nombre}`)[0].n === 1;

async function quitarIndices() {
    for (const i of INDICES) await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "public"."${i}"`);
}

async function reservaDirecta(loteId: number, data: Partial<Prisma.ReservaUncheckedCreateInput> = {}, tx: typeof prisma = prisma) {
    const cliente = await crearPersona();
    return tx.reserva.create({
        data: {
            numero: `RD-${siguiente()}`, fechaReserva: new Date(), loteId, clienteId: cliente.id,
            ofertaInicial: 800, ofertaActual: 800, estado: 'ACTIVA', monedaSena: 'USD', ...data,
        },
    });
}

async function reservar(loteId: number) {
    const cliente = await crearPersona();
    const r = await createReserva(
        {
            fechaReserva: new Date().toISOString(), loteId, clienteId: cliente.id, numero: `R-${siguiente()}`,
            fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 800,
        },
        ADMIN,
    );
    return { ...r, clienteId: cliente.id };
}

const detectarReservas = () => prisma.$queryRaw<Array<{ loteId: number }>>`
    SELECT "loteId" FROM "Reserva" WHERE "estado" IN ('ACTIVA','ACEPTADA','CONTRAOFERTA') AND "ventaId" IS NULL
    GROUP BY "loteId" HAVING count(*) > 1`;
const detectarAlquileres = () => prisma.$queryRaw<Array<{ loteId: number }>>`
    SELECT "loteId" FROM "Alquiler" WHERE "estado" = 'ACTIVO' GROUP BY "loteId" HAVING count(*) > 1`;

beforeEach(async () => {
    await quitarIndices();
    await resetDb();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(async () => {
    jest.restoreAllMocks();
    await quitarIndices();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe(`reservas: ${RESERVAS}`, () => {
    test('con datos incompatibles la detección los encuentra y la migración falla sin modificarlos', async () => {
        const lote = await crearLote();
        await reservaDirecta(lote.id);
        await reservaDirecta(lote.id, { estado: 'CONTRAOFERTA' });
        const antes = await prisma.reserva.findMany({ orderBy: { id: 'asc' } });

        expect(await detectarReservas()).toEqual([{ loteId: lote.id }]);
        await expect(aplicar(RESERVAS)).rejects.toThrow(/mas de una reserva vigente/);

        expect(await existeIndice('Reserva_loteId_vigente_key')).toBe(false);
        expect(await prisma.reserva.findMany({ orderBy: { id: 'asc' } })).toEqual(antes);
    });

    test('permite el historial (finalizadas y consumidas) e impide dos reservas vigentes no consumidas', async () => {
        const lote = await crearLote();
        const venta = await prisma.venta.create({
            data: { numero: 'V-H', loteId: lote.id, fechaVenta: new Date(), monto: 800, tipoPago: 'CONTADO', compradorId: (await crearPersona()).id, estado: 'CANCELADA' },
        });
        await reservaDirecta(lote.id, { estado: 'CANCELADA' });
        await reservaDirecta(lote.id, { estado: 'EXPIRADA' });
        await reservaDirecta(lote.id, { estado: 'ACEPTADA', ventaId: venta.id }); // consumida (R-02)
        await reservaDirecta(lote.id, { estado: 'ACTIVA' });

        await aplicar(RESERVAS);
        expect(await existeIndice('Reserva_loteId_vigente_key')).toBe(true);

        for (const estado of ['ACTIVA', 'ACEPTADA', 'CONTRAOFERTA'] as const) {
            await expect(reservaDirecta(lote.id, { estado })).rejects.toMatchObject({ code: 'P2002' });
        }
        await expect(reservaDirecta(lote.id, { estado: 'RECHAZADA' })).resolves.toBeDefined();
    });

    test('con el índice activo, consumir la reserva con una venta y cancelarla permite una reserva nueva', async () => {
        const lote = await crearLote();
        await prisma.lote.update({ where: { id: lote.id }, data: { precio: 1000 } });
        await aplicar(RESERVAS);

        const r = await reservar(lote.id);
        const venta = await createVenta({
            loteId: lote.id, compradorId: r.clienteId, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
            monto: 800, tipoPago: 'CONTADO',
        } as any);
        await updateVenta(venta.id, {
            estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió',
        } as any);

        const nueva = await reservar(lote.id);
        expect(nueva.estado).toBe('ACTIVA');
        await updateReserva(nueva.id, { estado: 'CANCELADA' } as any, ADMIN);
        expect((await prisma.lote.findUniqueOrThrow({ where: { id: lote.id } })).estado).toBe('DISPONIBLE');
    });

    test('si la base rechaza una segunda reserva vigente, el servicio responde 409 y no deja el lote a medias', async () => {
        const lote = await crearLote();
        await aplicar(RESERVAS);

        // Una escritura que no pasa por el protocolo del lote deja una reserva vigente sin confirmar.
        const intrusa = retenerLock((tx) => reservaDirecta(lote.id, {}, tx));
        await intrusa.tomado;
        const alta = resultado(reservar(lote.id));
        await esperarBloqueados(1); // el alta espera la entrada del índice único
        intrusa.liberar();
        await intrusa.terminado;

        const r = await alta;
        expect(r.ok).toBe(false);
        expect((r as any).error).toMatchObject({ status: 409, message: MENSAJE_RESERVA_VIGENTE_EXISTENTE });
        expect(await prisma.reserva.count({ where: { loteId: lote.id } })).toBe(1);
        expect((await prisma.lote.findUniqueOrThrow({ where: { id: lote.id } })).estado).toBe('DISPONIBLE');
    });
});

describe(`alquileres: ${ALQUILERES}`, () => {
    const alquilerDirecto = async (loteId: number, estado: 'ACTIVO' | 'FINALIZADO', tx: typeof prisma = prisma) =>
        tx.alquiler.create({ data: { loteId, inquilinoId: (await crearPersona()).id, estado, fechaFin: estado === 'FINALIZADO' ? new Date() : null } });

    test('con datos incompatibles la detección los encuentra y la migración falla sin modificarlos', async () => {
        const lote = await crearLote();
        await alquilerDirecto(lote.id, 'ACTIVO');
        await alquilerDirecto(lote.id, 'ACTIVO');
        const antes = await prisma.alquiler.findMany({ orderBy: { id: 'asc' } });

        expect(await detectarAlquileres()).toEqual([{ loteId: lote.id }]);
        await expect(aplicar(ALQUILERES)).rejects.toThrow(/mas de un alquiler ACTIVO/);

        expect(await existeIndice('Alquiler_loteId_activo_key')).toBe(false);
        expect(await prisma.alquiler.findMany({ orderBy: { id: 'asc' } })).toEqual(antes);
    });

    test('permite varios finalizados e impide dos activos; finalizar permite alquilar de nuevo', async () => {
        const lote = await crearLote();
        await alquilerDirecto(lote.id, 'FINALIZADO');
        await alquilerDirecto(lote.id, 'FINALIZADO');

        await aplicar(ALQUILERES);
        expect(await existeIndice('Alquiler_loteId_activo_key')).toBe(true);

        const i1 = (await crearPersona()).id;
        await updatedLote(lote.id, { ocupacion: 'ALQUILADO', inquilinoId: i1, alquilerActivoEsperadoId: null }, 'ADMINISTRADOR');
        await expect(alquilerDirecto(lote.id, 'ACTIVO')).rejects.toMatchObject({ code: 'P2002' });

        const [activo] = await prisma.alquiler.findMany({ where: { loteId: lote.id, estado: 'ACTIVO' } });
        await updatedLote(lote.id, { ocupacion: 'NO_ALQUILADO', alquilerActivoEsperadoId: activo.id }, 'ADMINISTRADOR');
        const i2 = (await crearPersona()).id;
        await updatedLote(lote.id, { ocupacion: 'ALQUILADO', inquilinoId: i2, alquilerActivoEsperadoId: null }, 'ADMINISTRADOR');

        expect(await prisma.alquiler.count({ where: { loteId: lote.id, estado: 'ACTIVO' } })).toBe(1);
        expect(await prisma.alquiler.count({ where: { loteId: lote.id, estado: 'FINALIZADO' } })).toBe(3);
    });

    test('si la base rechaza un segundo alquiler activo, el servicio responde 409 sin escribir el lote', async () => {
        const lote = await crearLote();
        await aplicar(ALQUILERES);
        const inquilinoId = (await crearPersona()).id;

        const intrusa = retenerLock((tx) => alquilerDirecto(lote.id, 'ACTIVO', tx));
        await intrusa.tomado;
        const alta = resultado(updatedLote(lote.id, { ocupacion: 'ALQUILADO', inquilinoId, alquilerActivoEsperadoId: null, descripcion: 'x' }, 'ADMINISTRADOR'));
        await esperarBloqueados(1);
        intrusa.liberar();
        await intrusa.terminado;

        const r = await alta;
        expect(r.ok).toBe(false);
        expect((r as any).error).toMatchObject({ statusCode: 409, message: expect.stringMatching(/ya tiene un alquiler activo/) });
        expect(await prisma.alquiler.count({ where: { loteId: lote.id } })).toBe(1);
        expect((await prisma.lote.findUniqueOrThrow({ where: { id: lote.id } })).descripcion).not.toBe('x');
    });
});
