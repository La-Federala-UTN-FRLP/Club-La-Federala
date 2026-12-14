import { createLoteSchema, updateLoteSchema, queryLoteSchema, PARTIDA_MAX, MENSAJE_PARTIDA_CARACTERES, MENSAJE_PARTIDA_LARGA } from '../../../src/validations/lote.validation';

const baseLote = {
    numero: 1,
    fraccionId: 1,
    subestado: 'No Construido',
    tipo: 'Lote Venta',
    propietarioId: 1,
};

describe('numPartido: el default aplica solo al crear', () => {
    test('create sin numPartido usa 62', () => {
        expect(createLoteSchema.parse(baseLote).numPartido).toBe(62);
    });

    test('create respeta el numPartido enviado', () => {
        expect(createLoteSchema.parse({ ...baseLote, numPartido: '70' }).numPartido).toBe(70);
    });

    test('update parcial no agrega numPartido', () => {
        const parsed = updateLoteSchema.parse({ precio: 10 });
        expect(parsed).toEqual({ precio: 10 });
        expect(parsed).not.toHaveProperty('numPartido');
    });

    test('update conserva el numPartido enviado', () => {
        expect(updateLoteSchema.parse({ numPartido: '70' })).toEqual({ numPartido: 70 });
    });
});

// Política: deuda y alquiler son booleanos JSON. No se acepta coerción desde strings
// ("false" con z.coerce.boolean() se convertía en true) ni desde números.
describe.each([['deuda'], ['alquiler']])('%s: solo booleanos JSON', (campo) => {
    test.each([[true], [false]])('acepta %s y lo conserva (update y create)', (valor) => {
        expect(updateLoteSchema.parse({ [campo]: valor })).toEqual({ [campo]: valor });
        expect(createLoteSchema.parse({ ...baseLote, [campo]: valor })[campo as 'deuda']).toBe(valor);
    });

    test.each([['true'], ['false'], [1], [0], ['']])('rechaza %p', (valor) => {
        expect(updateLoteSchema.safeParse({ [campo]: valor }).success).toBe(false);
        expect(createLoteSchema.safeParse({ ...baseLote, [campo]: valor }).success).toBe(false);
    });

    test('sigue siendo opcional', () => {
        expect(createLoteSchema.parse(baseLote)).not.toHaveProperty(campo);
    });
});

// Query de GET /api/lotes: la representación HTTP (strings) se valida y se convierte una sola vez.
// deudor lo lee el service, así que tiene que estar declarado: Zod descarta lo que el schema no declara.
describe('queryLoteSchema', () => {
    test('acepta query vacía', () => {
        expect(queryLoteSchema.parse({})).toEqual({});
    });

    test.each([
        ['true', true],
        ['false', false],
    ])('deudor=%j se convierte al boolean %s', (entrada, esperado) => {
        const result = queryLoteSchema.safeParse({ deudor: entrada });
        expect(result.success).toBe(true);
        if (result.success) expect(result.data.deudor).toBe(esperado);
    });

    test.each([['yes'], ['1'], ['0'], [''], ['TRUE'], [['true', 'false']], [true]])('rechaza deudor=%p', (entrada) => {
        const result = queryLoteSchema.safeParse({ deudor: entrada });
        expect(result.success).toBe(false);
        if (!result.success) expect(result.error.issues[0].path).toEqual(['deudor']);
    });

    test.each([['propietarioId'], ['ubicacionId']])('%s: ID canónico se convierte a number', (campo) => {
        const result = queryLoteSchema.parse({ [campo]: '2147483647' });
        expect(result[campo as 'propietarioId']).toBe(2147483647);
    });

    test.each([['propietarioId'], ['ubicacionId']])('%s rechaza formatos no canónicos', (campo) => {
        for (const valor of ['0', '-1', '007', '+5', '1e2', '0x10', '1.5', ' 12', '2147483648', 'abc', '']) {
            expect(queryLoteSchema.safeParse({ [campo]: valor }).success).toBe(false);
        }
    });

    test('descarta las claves que no declara', () => {
        expect(queryLoteSchema.parse({ estado: 'Disponible', foo: 'bar', 'estado[]': 'Vendido' })).toEqual({ estado: 'Disponible' });
    });
});

describe('copropietarioIds (#427)', () => {
    const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
        r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

    test.each([[[]], [[2]], [[2, 3, 4]], [['2', 3]]])('create acepta %j y entrega números', (ids) => {
        const r = createLoteSchema.safeParse({ ...baseLote, copropietarioIds: ids });
        expect(r.success).toBe(true);
        expect(r.data?.copropietarioIds?.every((id) => typeof id === 'number')).toBe(true);
    });

    test('es opcional: sin el campo no aparece en create ni en update', () => {
        expect(createLoteSchema.parse(baseLote)).not.toHaveProperty('copropietarioIds');
        expect(updateLoteSchema.parse({ descripcion: 'x' })).not.toHaveProperty('copropietarioIds');
    });

    test('update acepta [] (quitar todos) como único campo', () => {
        expect(updateLoteSchema.parse({ copropietarioIds: [] })).toEqual({ copropietarioIds: [] });
    });

    test.each([
        ['IDs no positivos', [0]],
        ['negativos', [-3]],
        ['decimales', [1.5]],
        ['coerciones', [true]],
        ['vacío como string', ['']],
        ['no es lista', 5],
        ['null', null],
    ])('rechaza %s', (_caso, valor) => {
        expect(createLoteSchema.safeParse({ ...baseLote, copropietarioIds: valor }).success).toBe(false);
        expect(updateLoteSchema.safeParse({ copropietarioIds: valor }).success).toBe(false);
    });

    test('rechaza repetidos (también "2" y 2)', () => {
        for (const ids of [[2, 2], ['2', 2]]) {
            const r = updateLoteSchema.safeParse({ copropietarioIds: ids });
            expect(r.success).toBe(false);
            expect(issues(r)).toContain('copropietarioIds: La lista de copropietarios no puede repetir personas');
        }
    });

    test('el principal del mismo body no puede estar entre los copropietarios', () => {
        const esperado = 'copropietarioIds: El propietario principal no puede figurar también como copropietario';
        expect(issues(createLoteSchema.safeParse({ ...baseLote, propietarioId: 2, copropietarioIds: [3, 2] }))).toContain(esperado);
        expect(issues(updateLoteSchema.safeParse({ propietarioId: 2, copropietarioIds: [2] }))).toContain(esperado);
    });

    test('solo uno de los dos en el update: lo valida el service contra el lote vigente', () => {
        expect(updateLoteSchema.safeParse({ propietarioId: 2 }).success).toBe(true);
        expect(updateLoteSchema.safeParse({ copropietarioIds: [2] }).success).toBe(true);
    });
});

describe('partida inmobiliaria (#429)', () => {
    const errores = (partida: unknown) =>
        [createLoteSchema.safeParse({ ...baseLote, partida }), updateLoteSchema.safeParse({ partida })]
            .map((r) => r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`));

    test.each(['062-012345-6', '0001234', '62/12345', '1'.repeat(PARTIDA_MAX)])('válida: %s se conserva como texto', (partida) => {
        expect(createLoteSchema.parse({ ...baseLote, partida }).partida).toBe(partida);
        expect(updateLoteSchema.parse({ partida })).toEqual({ partida });
    });

    test('es opcional y no tiene default: lo no enviado no se toca', () => {
        expect(createLoteSchema.parse(baseLote)).not.toHaveProperty('partida');
        expect(updateLoteSchema.parse({ precio: 10 })).toEqual({ precio: 10 });
    });

    test.each([[''], ['   '], [null]])('vacía (%j) es null: crea sin partida y al editar la borra', (partida) => {
        expect(createLoteSchema.parse({ ...baseLote, partida }).partida).toBeNull();
        expect(updateLoteSchema.parse({ partida })).toEqual({ partida: null });
    });

    test('recorta los espacios externos', () => {
        expect(updateLoteSchema.parse({ partida: ' 062-1 ' })).toEqual({ partida: '062-1' });
    });

    test.each(['12A', '1 2', '12.3', '12_3', 'Partida ARBA 123', '1\n2', '１２'])('caracteres inválidos: %j', (partida) => {
        const esperado = [`partida: ${MENSAJE_PARTIDA_CARACTERES}`];
        expect(errores(partida)).toEqual([esperado, esperado]);
    });

    test('largo excedido', () => {
        const esperado = [`partida: ${MENSAJE_PARTIDA_LARGA}`];
        expect(errores('1'.repeat(PARTIDA_MAX + 1))).toEqual([esperado, esperado]);
    });

    test.each([[12345], [true], [['1']]])('no se convierte a texto: %j se rechaza (un número ya perdió los ceros)', (partida) => {
        const esperado = ['partida: El número de partida debe ser un texto'];
        expect(errores(partida)).toEqual([esperado, esperado]);
    });
});

describe('titularidad esperada (PR #433)', () => {
    const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }) =>
        r.error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`) ?? [];

    test('llega al service con números; [] es un valor (sin copropietarios)', () => {
        expect(updateLoteSchema.parse({ copropietarioIds: [3], propietarioEsperadoId: '2', copropietarioIdsEsperados: [] }))
            .toEqual({ copropietarioIds: [3], propietarioEsperadoId: 2, copropietarioIdsEsperados: [] });
        expect(updateLoteSchema.parse({ propietarioId: 4, propietarioEsperadoId: 2, copropietarioIdsEsperados: ['5', 3] }))
            .toEqual({ propietarioId: 4, propietarioEsperadoId: 2, copropietarioIdsEsperados: [5, 3] });
    });

    test('es opcional en el schema: la obligatoriedad con un cambio de titularidad la decide el service (400)', () => {
        expect(updateLoteSchema.parse({ copropietarioIds: [3] })).toEqual({ copropietarioIds: [3] });
    });

    test.each([
        ['IDs no positivos', [0]],
        ['decimales', [1.5]],
        ['coerciones', [true]],
        ['no es lista', 5],
        ['null', null],
    ])('copropietarioIdsEsperados rechaza %s', (_caso, valor) => {
        expect(updateLoteSchema.safeParse({ copropietarioIds: [], propietarioEsperadoId: 1, copropietarioIdsEsperados: valor }).success).toBe(false);
    });

    test('copropietarioIdsEsperados rechaza repetidos', () => {
        const r = updateLoteSchema.safeParse({ copropietarioIds: [], propietarioEsperadoId: 1, copropietarioIdsEsperados: [2, '2'] });
        expect(issues(r)).toContain('copropietarioIdsEsperados: La lista de copropietarios esperados no puede repetir personas');
    });

    test('propietarioEsperadoId no admite null: el lote siempre tiene propietario principal', () => {
        expect(updateLoteSchema.safeParse({ propietarioId: 2, propietarioEsperadoId: null, copropietarioIdsEsperados: [] }).success).toBe(false);
    });
});
