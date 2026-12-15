import { MAX_FILE_SIZE, validateUploadFile } from '../../../src/utils/file.upload.validation';
import { DOCUMENTOS_INCOMPATIBLES, JPEG, PDF, PNG, webp } from '../../support/documentFiles';

function file(originalname: string, mimetype: string, buffer: Buffer) {
    return { originalname, mimetype, buffer, size: buffer.length };
}

test.each([
    ['doc.PDF', 'APPLICATION/PDF', PDF],
    ['foto.JPG', 'image/jpeg', JPEG],
    ['foto.jpeg', 'image/jpeg', JPEG],
    ['foto.PnG', 'image/png', PNG],
    ['foto.WebP', 'image/webp', webp()],
    ['foto.webp', 'image/webp', webp('VP8 ')],
    ['foto.webp', 'image/webp', webp('VP8X')],
] as const)('acepta firma compatible con %s y %s', (name, mime, buffer) => {
    expect(() => validateUploadFile(file(name, mime, buffer))).not.toThrow();
});

test.each([
    ...DOCUMENTOS_INCOMPATIBLES,
    ['sin extensión', 'foto', 'image/png', PNG],
    ['extensión desconocida', 'foto.gif', 'image/png', PNG],
    ['MIME desconocido', 'foto.png', 'application/octet-stream', PNG],
    ['MIME heredado de Object', 'foto.png', 'constructor', PNG],
    ['PDF fuera de offset cero', 'a.pdf', 'application/pdf', Buffer.concat([Buffer.from(' '), PDF])],
    ['JPEG truncado', 'a.jpeg', 'image/jpeg', JPEG.subarray(0, 2)],
    ['PNG truncado', 'a.png', 'image/png', PNG.subarray(0, 7)],
    ['WebP sin chunk', 'a.webp', 'image/webp', webp().subarray(0, 12)],
    ['WebP truncado', 'a.webp', 'image/webp', webp().subarray(0, -1)],
    ['WebP con chunk no reconocido', 'a.webp', 'image/webp', webp('BAD!')],
] as const)('rechaza %s con el contrato 400', (_caso, ...args) => {
    expect(() => validateUploadFile(file(...args))).toThrow(expect.objectContaining({ statusCode: 400 }));
});

test('rechaza archivo ausente', () => {
    expect(() => validateUploadFile(undefined)).toThrow(expect.objectContaining({ statusCode: 400 }));
});

test('aplica el límite al buffer sin depender del tamaño declarado', () => {
    const buffer = Buffer.alloc(MAX_FILE_SIZE + 1);
    PDF.copy(buffer);
    expect(() => validateUploadFile(file('a.pdf', 'application/pdf', buffer.subarray(0, -1)))).not.toThrow();
    expect(() => validateUploadFile({ ...file('a.pdf', 'application/pdf', buffer), size: 3 }))
        .toThrow(expect.objectContaining({ statusCode: 400 }));
});
