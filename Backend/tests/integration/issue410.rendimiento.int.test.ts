import { getAllPersonas } from '../../src/services/persona.service';
import { getAllLotes, getLoteById } from '../../src/services/lote.service';
import { cancelPrioridad, createPrioridad } from '../../src/services/prioridad.service';
import { crearInmobiliaria, crearLote, crearPersona, prisma, resetDb } from './support/db';

const ADMIN = { role: 'ADMINISTRADOR' };
const GESTOR = { role: 'GESTOR' };
const TECNICO = { role: 'TECNICO' };

beforeEach(resetDb);
afterAll(() => prisma.$disconnect());

test('busca subcadenas literales por nombre, apellido, razón social, documento y contacto', async () => {
    const fisica = await crearPersona({
        nombre: 'José María', apellido: 'Pérez', identificadorTipo: 'CUIL',
        identificadorValor: '20123456783', contacto: 'persona@ejemplo.test,2211002000',
    });
    const juridica = await crearPersona({ razonSocial: 'Jardín Sintético', email: 'empresa@ejemplo.test' });

    const ids = async (q: string) => (await getAllPersonas(ADMIN, { q, limit: 10 })).personas.map((p) => p.idPersona);
    for (const q of ['José', 'PEREZ', '  peRez    MaRiA ', 'cuil 20-12345678-3', 'persona@ejemplo', '2211002000']) {
        expect(await ids(q)).toEqual([fisica.id]);
    }
    expect(await ids('JARDIN sintetico')).toEqual([juridica.id]);
    expect(await ids('empresa@ejemplo')).toEqual([juridica.id]);
    expect(await ids('jose inexistente')).toEqual([]);
    expect(await ids('%')).toEqual([]);
});

test('acota a diez después de autorizar y conserva el total de coincidencias', async () => {
    const a = await crearInmobiliaria();
    const b = await crearInmobiliaria();
    const actor = (inmobiliariaId: number) => ({ role: 'INMOBILIARIA', inmobiliariaId });
    const fecha = new Date('2026-01-01T00:00:00Z');
    const clientes = [];
    for (let i = 0; i < 12; i++) {
        clientes.push(await crearPersona({ nombre: 'Prueba A', inmobiliariaId: a.id, createdAt: fecha }));
    }
    const ajena = await crearPersona({ nombre: 'Prueba Externa', inmobiliariaId: b.id });
    const inactiva = await crearPersona({ nombre: 'Prueba Inactiva', inmobiliariaId: a.id, estadoOperativo: 'ELIMINADO' });
    await crearPersona({ nombre: 'Prueba Familiar', inmobiliariaId: a.id, categoria: 'MIEMBRO_FAMILIAR' });
    const lote = await crearLote();
    const copro = await crearPersona({ nombre: 'Prueba Copropietaria', inmobiliariaId: a.id });
    const inquilina = await crearPersona({ nombre: 'Prueba Inquilina', inmobiliariaId: a.id });
    await prisma.lote.update({ where: { id: lote.id }, data: { copropietarios: { connect: { id: copro.id } } } });
    await prisma.alquiler.create({ data: { loteId: lote.id, inquilinoId: inquilina.id } });

    const aResult = await getAllPersonas(actor(a.id), { q: 'prueba', limit: 10, view: 'ALL', includeInactive: true, estadoOperativo: 'ELIMINADO' });
    expect(aResult.total).toBe(12);
    expect(aResult.personas.map((p) => p.idPersona)).toEqual(clientes.reverse().slice(0, 10).map((p) => p.id));
    expect(await getAllPersonas(actor(a.id), { q: 'prueba externa', limit: 10 })).toEqual({ personas: [], total: 0 });
    expect((await getAllPersonas(actor(b.id), { q: 'prueba', limit: 10 })).personas.map((p) => p.idPersona)).toEqual([ajena.id]);
    expect((await getAllPersonas(GESTOR, { q: 'prueba', estadoOperativo: 'ELIMINADO' })).personas.map((p) => p.idPersona)).toEqual([inactiva.id]);
    expect(await getAllPersonas(TECNICO, { q: 'inactiva', includeInactive: true })).toEqual({ personas: [], total: 0 });
    expect((await getAllPersonas(ADMIN, { q: 'prueba', view: 'PROPIETARIOS' })).personas.map((p) => p.idPersona)).toEqual([copro.id]);
    expect((await getAllPersonas(ADMIN, { q: 'prueba', view: 'INQUILINOS' })).personas.map((p) => p.idPersona)).toEqual([inquilina.id]);
    expect((await getAllPersonas(ADMIN, { q: 'prueba', view: 'CLIENTES' })).total).toBe(13);
});

test('prioridad activa en listado y detalle conserva visibilidad propia y sanitización ajena', async () => {
    const a = await crearInmobiliaria();
    const b = await crearInmobiliaria();
    const lote = await crearLote();
    const leer = (inmobiliariaId: number) => getLoteById(lote.id, 'INMOBILIARIA', inmobiliariaId);
    expect((await leer(a.id)).prioridad).toEqual([]);

    const prioridad = await createPrioridad({
        numero: 'P-410', loteId: lote.id,
        fechaInicio: new Date().toISOString(),
        fechaFin: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    }, { role: 'INMOBILIARIA', inmobiliariaId: a.id });
    expect(await leer(a.id)).toMatchObject({
        estado: 'CON_PRIORIDAD', prioridad: [{ id: prioridad.id, inmobiliariaId: a.id, ownerType: 'INMOBILIARIA' }],
    });
    expect((await leer(b.id)).prioridad).toEqual([{ id: prioridad.id }]);
    expect((await getAllLotes({}, 'INMOBILIARIA', b.id)).lotes[0].prioridad).toEqual([{ id: prioridad.id }]);

    await cancelPrioridad(prioridad.id, ADMIN);
    expect(await leer(a.id)).toMatchObject({ estado: 'DISPONIBLE', prioridad: [] });
});
