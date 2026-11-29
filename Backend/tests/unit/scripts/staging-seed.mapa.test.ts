import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MAPA_EXCLUIDOS, MAPA_LOTES } from '../../../src/scripts/staging-seed/mapa-lotes';

// La fuente canónica del mapa es el SVG del frontend: el seed no inventa mapId.
const SVG = path.resolve(__dirname, '../../../../frontend/src/assets/Mapa La Federala - Interactivo.svg');

describe('staging-seed: lotes del mapa', () => {
    const ids = [...readFileSync(SVG, 'utf8').matchAll(/id="(Lote[0-9]+-[0-9]+)"/g)].map((m) => m[1]);

    it('coincide exactamente con los ids Lote{n}-{f} del SVG, salvo los excluidos', () => {
        const esperado = ids.filter((id) => !MAPA_EXCLUIDOS.includes(id)).sort();
        expect(MAPA_LOTES.map((l) => l.mapId).sort()).toEqual(esperado);
    });

    it('cada excluido existe en el SVG y está documentado', () => {
        for (const id of MAPA_EXCLUIDOS) expect(ids).toContain(id);
    });

    it('no repite mapId y conserva número y fracción del id', () => {
        expect(new Set(MAPA_LOTES.map((l) => l.mapId)).size).toBe(MAPA_LOTES.length);
        for (const l of MAPA_LOTES) expect(l.mapId).toBe(`Lote${l.numero}-${l.fraccion}`);
    });
});
