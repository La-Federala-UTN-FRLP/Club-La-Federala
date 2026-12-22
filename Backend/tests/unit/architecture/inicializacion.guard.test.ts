// Guard de regresión: la inicialización del primer administrador es un comando interno, no una API.
// crearEnlaceDeInicializacion emite un enlace sin operador autenticado; si una ruta, un controller o un
// servicio de la app lo importara, una solicitud HTTP podría llegar a ese camino sin la autorización de
// /usuarios. Solo lo usa src/scripts/inicializar-administrador, y nada de la app importa ese directorio.
import * as fs from 'fs';
import * as path from 'path';
import { stripComments } from '../../support/sourceGuards';

const SRC = path.resolve(__dirname, '../../../src');
const COMANDO = path.join(SRC, 'scripts', 'inicializar-administrador');
const DEFINICION = path.join(SRC, 'services', 'enlaceAcceso.service.ts');

function archivosTs(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        const ruta = path.join(dir, e.name);
        if (e.isDirectory()) return e.name === 'generated' ? [] : archivosTs(ruta);
        return e.name.endsWith('.ts') ? [ruta] : [];
    });
}

const fuentes = archivosTs(SRC);
const fuera = fuentes.filter((f) => !f.startsWith(COMANDO + path.sep) && f !== DEFINICION);
const relativo = (f: string) => path.relative(SRC, f).split(path.sep).join('/');

describe('inicialización del primer administrador: sin acceso desde la app', () => {
    test('se encontraron el comando y el resto del código', () => {
        expect(fuentes.map(relativo)).toEqual(expect.arrayContaining([
            'scripts/inicializar-administrador/cli.ts',
            'scripts/inicializar-administrador/inicializacion.ts',
            'routes/usuario.routes.ts',
            'services/usuario.service.ts',
        ]));
    });

    test.each(fuera.map(relativo))('%s no usa crearEnlaceDeInicializacion ni importa el comando', (archivo) => {
        const codigo = stripComments(fs.readFileSync(path.join(SRC, archivo), 'utf8'));
        expect(codigo).not.toMatch(/\bcrearEnlaceDeInicializacion\b/);
        expect(codigo).not.toMatch(/inicializar-administrador/);
    });

    test('la API no monta ninguna ruta de inicialización', () => {
        const rutas = fuentes.filter((f) => /[\\/](routes|controllers)[\\/]/.test(f) || f.endsWith(`${path.sep}app.ts`));
        for (const f of rutas) expect(stripComments(fs.readFileSync(f, 'utf8'))).not.toMatch(/bootstrap|inicializ/i);
    });
});
