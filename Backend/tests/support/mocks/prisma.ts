/**
 * Factory de mocks Prisma parciales para tests de services.
 *
 * No replica el cliente completo: cada suite declara solo los modelos y
 * métodos que realmente usa. Los valores de retorno se configuran en el
 * test (nada de happy-path automático).
 *
 * Tipos: delegates parciales con `jest.Mock`. No se tipa contra PrismaClient
 * completo porque el surface del client generado es demasiado amplio y
 * forzaría `as any` global o un mock de todo Prisma.
 */

export const PRISMA_DELEGATE_METHODS = [
    'findMany',
    'findUnique',
    'findFirst',
    'create',
    'update',
    'delete',
    'count',
    'groupBy',
    'deleteMany',
    'updateMany',
] as const;

export type PrismaDelegateMethod = (typeof PRISMA_DELEGATE_METHODS)[number];

export type PrismaDelegateMock<M extends PrismaDelegateMethod = PrismaDelegateMethod> = {
    [K in M]: jest.Mock;
};

export type PrismaMockFromSpec<S extends Record<string, readonly PrismaDelegateMethod[]>> = {
    [K in keyof S]: PrismaDelegateMock<S[K][number]>;
};

export function createPrismaMock<S extends Record<string, readonly PrismaDelegateMethod[]>>(
    spec: S,
): PrismaMockFromSpec<S> {
    const mock: Record<string, Record<string, jest.Mock>> = {};
    for (const [model, methods] of Object.entries(spec)) {
        const delegate: Record<string, jest.Mock> = {};
        for (const method of methods) {
            delegate[method] = jest.fn();
        }
        mock[model] = delegate;
    }
    return mock as PrismaMockFromSpec<S>;
}

export function resetPrismaMock(mock: object): void {
    for (const [key, value] of Object.entries(mock)) {
        if (typeof value === 'function' && 'mockReset' in value) {
            const fn = value as jest.Mock;
            if (key === '$transaction') {
                fn.mockClear();
            } else {
                fn.mockReset();
            }
            continue;
        }
        if (value && typeof value === 'object' && !Array.isArray(value)) {
            resetPrismaMock(value);
        }
    }
}

/** Spec del piloto Inmobiliaria. */
export const inmobiliariaPrismaSpec = {
    inmobiliaria: [
        'findMany',
        'count',
        'findUnique',
        'findFirst',
        'create',
        'update',
        'delete',
    ],
    venta: ['groupBy', 'count'],
    reserva: ['groupBy', 'count'],
    prioridad: ['groupBy', 'count'],
    // Cuentas cuyas sesiones y enlaces cierra la baja.
    user: ['findMany'],
    sesion: ['updateMany'],
    enlaceAcceso: ['updateMany'],
    auditoriaUsuario: ['create'],
} as const;

const inmobiliariaPrismaDelegates = createPrismaMock(inmobiliariaPrismaSpec);
export const inmobiliariaPrismaMock = Object.assign(inmobiliariaPrismaDelegates, {
    // eliminarInmobiliaria: baja y cierre de sesiones y enlaces en una transacción, con el lock de administración.
    $transaction: jest.fn((fn: (tx: unknown) => unknown): unknown => fn(inmobiliariaPrismaDelegates)),
    $executeRaw: jest.fn(),
});

/** Spec de Lote: solo delegates que el service usa de verdad. */
export const lotePrismaSpec = {
    lote: ['findMany', 'count', 'findUnique', 'findFirst', 'create', 'update', 'delete'],
    // updatedLote → sincronizarAlquiler (#398): activos del lote, finalización y alta
    alquiler: ['findFirst', 'findMany', 'update', 'updateMany', 'create'],
    persona: ['findUnique'],
    ubicacion: ['update'],
    fraccion: ['findUnique'],
    // updatedLote: venta en curso que bloquea el pase a No Disponible (bug QA 24) y operaciones
    // vigentes que condicionan un cambio manual de estado (#396, R-01)
    venta: ['findFirst', 'count'],
    reserva: ['count'],
    prioridad: ['count'],
    promocion: ['count'],
} as const;

const lotePrismaDelegates = createPrismaMock(lotePrismaSpec);
export const lotePrismaMock = Object.assign(lotePrismaDelegates, {
    // tx = el mismo mock (deleteLote y el pase a No Disponible corren en una transacción).
    // resetPrismaMock solo limpia sus llamadas.
    $transaction: jest.fn((fn: (tx: unknown) => unknown): unknown => fn(lotePrismaDelegates)),
    // updatedLote → No Disponible: SELECT … FOR NO KEY UPDATE del lote (loteLock.bloquearLote).
    $queryRaw: jest.fn(),
});

/** Spec de Reserva: delegates del client + tx mínimo para $transaction. */
export const reservaPrismaSpec = {
    reserva: ['findMany', 'findUnique', 'findFirst', 'update', 'delete'],
    lote: ['findUnique'],
    prioridad: ['findFirst'],
    persona: ['findUnique'],
    inmobiliaria: ['findUnique'],
    ofertaReserva: ['findMany'],
} as const;

export const reservaTxMock = {
    reserva: {
        create: jest.fn(),
        update: jest.fn(),
        // Transiciones condicionadas (#394): updateMany + relectura; count de reservas vigentes.
        updateMany: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        count: jest.fn(),
    },
    ofertaReserva: {
        create: jest.fn(),
    },
    lote: {
        update: jest.fn(),
        updateMany: jest.fn(),
    },
    prioridad: {
        count: jest.fn(),
    },
    // SELECT … FOR NO KEY UPDATE del lote (loteLock.bloquearLote)
    $queryRaw: jest.fn(),
};

export const reservaPrismaMock = {
    ...createPrismaMock(reservaPrismaSpec),
    $transaction: jest.fn(async (cb: (tx: typeof reservaTxMock) => unknown) => cb(reservaTxMock)),
};

/** Spec mínimo para job expireReservas. */
export const expireReservasPrismaSpec = {
    reserva: ['findMany'],
} as const;

export const expireReservasPrismaMock = createPrismaMock(expireReservasPrismaSpec);
