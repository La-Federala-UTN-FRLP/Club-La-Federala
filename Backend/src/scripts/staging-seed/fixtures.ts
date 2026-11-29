// Fixtures sintéticos para los documentos de demostración, sin dependencias nuevas:
//  - PDF 1.4 mínimo (Helvetica, texto) con la leyenda "DOCUMENTO FICTICIO" en cada página.
//  - PNG RGB con un fondo de campo y la leyenda "IMAGEN FICTICIA" dibujada con una fuente 5x7.
// Ningún archivo contiene datos reales: el contenido sale del dataset (números DEMO-…, lote, fracción).

import { crc32, deflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------------------------
function pdfText(s: string): string {
    // Latin-1 (WinAnsi) escapado: los caracteres fuera de rango se reemplazan.
    return s.replace(/[^\x20-\x7e\xa0-\xff]/g, '?').replace(/([\\()])/g, '\\$1');
}

export function pdfFicticio(titulo: string, lineas: string[]): Buffer {
    const cuerpo = [
        'BT /F1 22 Tf 72 760 Td', `(${pdfText('DOCUMENTO FICTICIO - SIN VALIDEZ LEGAL')}) Tj ET`,
        'BT /F1 16 Tf 72 720 Td', `(${pdfText(titulo)}) Tj ET`,
        ...lineas.flatMap((l, i) => [`BT /F1 11 Tf 72 ${680 - i * 18} Td`, `(${pdfText(l)}) Tj ET`]),
        'BT /F1 9 Tf 72 60 Td', `(${pdfText('Generado para la demostración del sistema Club de Campo La Federala. Datos inventados.')}) Tj ET`,
        '0.8 0 0 RG 4 w 50 40 512 712 re S',
    ].join('\n');
    const content = Buffer.from(cuerpo, 'latin1');
    const objs = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        `<< /Length ${content.length} >>\nstream\n${content.toString('latin1')}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        `<< /Title (${pdfText(`${titulo} (FICTICIO)`)}) /Producer (staging-seed) >>`,
    ];
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets: number[] = [];
    objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
}

// ---------------------------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------------------------
const FONT: Record<string, string> = {
    A: '01110100011000111111100011000110001', B: '11110100011000111110100011000111110', C: '01110100011000010000100001000101110',
    D: '11100100101000110001100011001011100', E: '11111100001000011110100001000011111', F: '11111100001000011110100001000010000',
    G: '01110100011000010111100011000101111', H: '10001100011000111111100011000110001', I: '01110001000010000100001000010001110',
    J: '00111000100001000010000101001001100', K: '10001100101010011000101001001010001', L: '10000100001000010000100001000011111',
    M: '10001110111010110101100011000110001', N: '10001100011100110101100111000110001', O: '01110100011000110001100011000101110',
    P: '11110100011000111110100001000010000', Q: '01110100011000110001101011001001101', R: '11110100011000111110101001001010001',
    S: '01111100001000001110000010000111110', T: '11111001000010000100001000010000100', U: '10001100011000110001100011000101110',
    V: '10001100011000110001100010101000100', W: '10001100011000110101101011010101010', X: '10001100010101000100010101000110001',
    Y: '10001100010101000100001000010000100', Z: '11111000010001000100010001000011111',
    0: '01110100011001110101110011000101110', 1: '00100011000010000100001000010001110', 2: '01110100010000100010001000100011111',
    3: '11111000100010000010000011000101110', 4: '00010001100101010010111110001000010', 5: '11111100001111000001000011000101110',
    6: '00110010001000011110100011000101110', 7: '11111000010001000100010000100001000', 8: '01110100011000101110100011000101110',
    9: '01110100011000101111000010001001100', '-': '00000000000000011111000000000000000', ' ': '00000000000000000000000000000000000',
    '.': '00000000000000000000000000110001100',
};

export function pngFicticio(lineas: string[], width = 800, height = 480): Buffer {
    const px = Buffer.alloc(width * height * 3);
    const set = (x: number, y: number, r: number, g: number, b: number) => {
        if (x < 0 || y < 0 || x >= width || y >= height) return;
        const i = (y * width + x) * 3; px[i] = r; px[i + 1] = g; px[i + 2] = b;
    };
    // Fondo: cielo y campo con franjas (sin datos reales).
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (y < height * 0.4) set(x, y, 150 + Math.round((y / height) * 120), 200, 235);
        else set(x, y, 60 + ((x + y) % 40 < 20 ? 10 : 0), 130 + Math.round(((y - height * 0.4) / height) * 60), 60);
    }
    const draw = (text: string, top: number, scale: number) => {
        const chars = text.toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').split('');
        const w = chars.length * 6 * scale;
        let x0 = Math.max(10, Math.round((width - w) / 2));
        for (const ch of chars) {
            const g = FONT[ch] ?? FONT[' '];
            for (let gy = 0; gy < 7; gy++) for (let gx = 0; gx < 5; gx++) {
                if (g[gy * 5 + gx] !== '1') continue;
                for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) set(x0 + gx * scale + sx, top + gy * scale + sy, 255, 255, 255);
            }
            x0 += 6 * scale;
        }
    };
    // Banda roja con la leyenda ficticia.
    for (let y = 20; y < 90; y++) for (let x = 0; x < width; x++) set(x, y, 180, 30, 30);
    draw('IMAGEN FICTICIA', 34, 6);
    lineas.forEach((l, i) => draw(l, 200 + i * 70, 5));

    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) { raw[y * (width * 3 + 1)] = 0; px.copy(raw, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3); }
    const chunk = (type: string, data: Buffer) => {
        const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
        const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
        return Buffer.concat([len, td, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
