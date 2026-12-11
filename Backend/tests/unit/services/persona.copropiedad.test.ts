// Personas copropietarias de un lote (#427), con Prisma mockeado: la ficha lista los lotes como
// propietaria y como copropietaria, un copropietario cuenta como propietario (vistas y grupo
// familiar) y el borrado definitivo lo bloquea (persona.delete.test.ts y la integración).
jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {
        persona: { findMany: jest.fn(), count: jest.fn(), findUnique: jest.fn() },
    },
}));

import prismaReal from '../../../src/config/prisma';
import { getAllPersonas, getPersonaById, getGrupoFamiliar } from '../../../src/services/persona.service';

type Mock = jest.Mock;
const prisma = prismaReal as unknown as { persona: { findMany: Mock; count: Mock; findUnique: Mock } };

const ADMIN = { role: 'ADMINISTRADOR' };

const persona = (extra: Record<string, unknown> = {}) => ({
    id: 30, nombre: 'Copro', apellido: 'Pietaria', razonSocial: null, identificadorTipo: 'DNI', identificadorValor: '40000000',
    email: null, contacto: null, estadoOperativo: 'OPERATIVO', createdAt: new Date('2026-12-01T00:00:00Z'),
    inmobiliariaId: null, inmobiliaria: null, jefeDeFamiliaId: null, jefeDeFamilia: null, miembrosFamilia: [],
    alquileres: [], lotesPropios: [], lotesCopropiedad: [], lotesAlquilados: [], Reserva: [], Venta: [],
    _count: { lotesPropios: 0, lotesCopropiedad: 0, lotesAlquilados: 0, alquileres: 0, Reserva: 0, Venta: 0 },
    ...extra,
});

afterEach(() => jest.resetAllMocks());

describe('getPersonaById — lotes como propietaria y como copropietaria', () => {
    test('incluye los lotes en copropiedad con el mismo formato que los propios', async () => {
        prisma.persona.findUnique.mockResolvedValue(persona({
            lotesPropios: [{ id: 1, numero: 5, mapId: 'Lote5-1', fraccion: { numero: 1 } }],
            lotesCopropiedad: [{ id: 2, numero: 6, mapId: 'Lote6-1', fraccion: { numero: 1 } }],
            _count: { lotesPropios: 1, lotesCopropiedad: 1, lotesAlquilados: 0, alquileres: 0, Reserva: 0, Venta: 0 },
        }));

        const dto: any = await getPersonaById(30, ADMIN);

        const args = prisma.persona.findUnique.mock.calls[0][0];
        expect(args.include.lotesCopropiedad).toEqual({
            select: { id: true, numero: true, mapId: true, fraccion: { select: { numero: true } } },
            take: 10,
        });
        expect(args.include._count.select.lotesCopropiedad).toBe(true);
        expect(dto.lotesPropios).toEqual([{ id: 1, numero: 5, mapId: 'Lote5-1', fraccionNumero: 1 }]);
        expect(dto.lotesCopropiedad).toEqual([{ id: 2, numero: 6, mapId: 'Lote6-1', fraccionNumero: 1 }]);
        expect(dto._count).toMatchObject({ lotesPropios: 1, lotesCopropiedad: 1 });
    });

    test('solo copropietaria: esPropietario es true', async () => {
        prisma.persona.findUnique.mockResolvedValue(persona({
            lotesCopropiedad: [{ id: 2, numero: 6, mapId: null, fraccion: { numero: 1 } }],
            _count: { lotesPropios: 0, lotesCopropiedad: 1, lotesAlquilados: 0, alquileres: 0, Reserva: 0, Venta: 0 },
        }));
        const dto: any = await getPersonaById(30, ADMIN);
        expect(dto.esPropietario).toBe(true);
    });
});

describe('getAllPersonas — vistas consideran la copropiedad', () => {
    beforeEach(() => {
        prisma.persona.findMany.mockResolvedValue([]);
        prisma.persona.count.mockResolvedValue(0);
    });

    test('PROPIETARIOS: principal o copropietario, sin pisar el buscador', async () => {
        await getAllPersonas(ADMIN, { view: 'PROPIETARIOS', q: 'ana' });
        const where = prisma.persona.findMany.mock.calls[0][0].where;
        expect(where.AND).toEqual([{ OR: [{ lotesPropios: { some: {} } }, { lotesCopropiedad: { some: {} } }] }]);
        expect(where.OR).toHaveLength(5); // buscador q
    });

    test.each(['CLIENTES', 'MIS_CLIENTES'] as const)('%s excluye también a los copropietarios', async (view) => {
        await getAllPersonas({ role: 'GESTOR', inmobiliariaId: 4 } as any, { view });
        const where = prisma.persona.findMany.mock.calls[0][0].where;
        expect(where.lotesPropios).toEqual({ none: {} });
        expect(where.lotesCopropiedad).toEqual({ none: {} });
    });
});

describe('grupo familiar — un copropietario puede ser titular', () => {
    test('getGrupoFamiliar acepta a una persona solo copropietaria', async () => {
        prisma.persona.findUnique.mockResolvedValue(persona({
            _count: { lotesPropios: 0, lotesCopropiedad: 1, alquileres: 0 },
        }));
        await expect(getGrupoFamiliar(30)).resolves.toMatchObject({ titular: { id: 30 } });
    });

    test('sin lotes propios, en copropiedad ni alquileres sigue siendo 400', async () => {
        prisma.persona.findUnique.mockResolvedValue(persona({ _count: { lotesPropios: 0, lotesCopropiedad: 0, alquileres: 0 } }));
        await expect(getGrupoFamiliar(30)).rejects.toMatchObject({ statusCode: 400 });
    });
});
