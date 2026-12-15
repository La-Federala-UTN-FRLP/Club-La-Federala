export const PDF = Buffer.from('%PDF-1.4 documento sintético');
export const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
export const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

export function webp(chunk = 'VP8L') {
    const chunkSize = chunk === 'VP8L' ? 5 : 10;
    const buffer = Buffer.alloc(20 + chunkSize + chunkSize % 2);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(buffer.length - 8, 4);
    buffer.write('WEBP', 8);
    buffer.write(chunk, 12);
    buffer.writeUInt32LE(chunkSize, 16);
    return buffer;
}

export const DOCUMENTOS_INCOMPATIBLES = [
    ['texto declarado como PDF', 'a.pdf', 'application/pdf', Buffer.from('texto de prueba')],
    ['PNG declarado como JPEG', 'a.jpg', 'image/jpeg', PNG],
    ['JPEG con extensión PDF', 'a.pdf', 'image/jpeg', JPEG],
    ['vacío', 'a.pdf', 'application/pdf', Buffer.alloc(0)],
    ['PDF truncado', 'a.pdf', 'application/pdf', Buffer.from('%PDF')],
    ['RIFF con otro formato', 'a.webp', 'image/webp', Buffer.from('RIFF0000WAVEfmt 0000')],
    ['MIME de otro formato', 'a.pdf', 'image/png', PDF],
] as const;
