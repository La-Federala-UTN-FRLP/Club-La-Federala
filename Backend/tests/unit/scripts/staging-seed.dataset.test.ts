import { inflateSync, crc32 } from 'node:zlib';
import { generateKeyPairSync } from 'node:crypto';
import { asignarSlots, buildDataset, type Dataset } from '../../../src/scripts/staging-seed/dataset';
import { lotesFinales } from '../../../src/scripts/staging-seed/estadoFinal';
import { MAPA_LOTES } from '../../../src/scripts/staging-seed/mapa-lotes';
import { abrirCredenciales, generarParDeClaves, generarPassword, sellarCredenciales } from '../../../src/scripts/staging-seed/credentials';
import { assertTarget, GuardError } from '../../../src/scripts/staging-seed/guards';
import { pdfFicticio, pngFicticio } from '../../../src/scripts/staging-seed/fixtures';
import { contenidoDocumento, validarApi } from '../../../src/scripts/staging-seed/documents';
import { createPlanPagoSchema, registrarPagoSchema } from '../../../src/validations/pago.validation';
import { determinarEstadoCuota, estaCuotaVencida, obtenerPrimeraCuotaPendiente } from '../../../src/domain/pagoState/pagoState.rules';
import { canTransitionReserva, getReservaStateForOfertaAction } from '../../../src/domain/reserva/reservaLifecycle.rules';

const NOW = new Date('2026-11-29T18:00:00Z');
const ds: Dataset = buildDataset(NOW);
const ref = ds.referencia;
const byKey = <T extends { key: string }>(xs: T[], k: string) => xs.find((x) => x.key === k)!;

describe('staging-seed: dataset', () => {
    it('cantidades dentro de los rangos pedidos', () => {
        expect(ds.users).toHaveLength(7); // + el administrador existente = 8
        expect(ds.inmobiliarias).toHaveLength(3);
        expect(ds.personas.length).toBeGreaterThanOrEqual(80);
        expect(ds.personas.length).toBeLessThanOrEqual(100);
        expect(ds.reservas).toHaveLength(25);
        expect(ds.ventas).toHaveLength(20);
        expect(ds.prioridades).toHaveLength(15);
        expect(ds.promociones).toHaveLength(8);
        const planes = ds.ventas.filter((v) => v.plan);
        expect(planes.length).toBeGreaterThanOrEqual(15);
        const cuotas = planes.reduce((a, v) => a + v.plan!.cuotas.length, 0);
        const pagos = planes.reduce((a, v) => a + v.plan!.pagos.length, 0);
        expect(cuotas).toBeGreaterThanOrEqual(100);
        expect(cuotas).toBeLessThanOrEqual(150);
        expect(pagos).toBeGreaterThanOrEqual(60);
        expect(pagos).toBeLessThanOrEqual(80);
        expect(ds.ventas.reduce((a, v) => a + v.alquileres.length, 0)).toBe(8);
        expect(ds.documentos.length).toBeGreaterThanOrEqual(25);
        expect(ds.documentos.length).toBeLessThanOrEqual(35);
    });

    it('identificadores únicos, marcados como demo y sin datos reales', () => {
        const uniq = (xs: string[]) => expect(new Set(xs).size).toBe(xs.length);
        uniq(ds.users.map((u) => u.email)); uniq(ds.users.map((u) => u.username));
        uniq(ds.personas.map((p) => p.identificadorValor)); uniq(ds.reservas.map((r) => r.numero));
        uniq(ds.ventas.map((v) => v.numero)); uniq(ds.prioridades.map((p) => p.numero));
        uniq(ds.ventas.flatMap((v) => v.plan?.pagos.map((p) => p.referencia) ?? [])); uniq(ds.documentos.map((d) => d.filename));
        for (const u of ds.users) expect(u.email).toMatch(/^demo\.[a-z0-9.]+@example\.com$/);
        for (const p of ds.personas) {
            expect(p.identificadorValor).toMatch(/^DEMO-/);
            if (p.email) expect(p.email).toMatch(/@example\.com$/);
        }
        for (const i of ds.inmobiliarias) expect(i.razonSocial).toMatch(/\(DEMO\)$/);
        for (const n of [...ds.reservas, ...ds.ventas, ...ds.prioridades].map((x) => x.numero)) expect(n).toMatch(/^DEMO-/);
    });

    it('familias: cada miembro tiene un jefe operativo de su misma inmobiliaria', () => {
        const fam = ds.personas.filter((p) => p.categoria === 'MIEMBRO_FAMILIAR');
        expect(fam.length).toBeGreaterThanOrEqual(10);
        for (const m of fam) {
            const jefe = byKey(ds.personas, m.jefe!);
            expect(jefe.categoria).toBe('OPERATIVA');
            expect(m.inmo).toBe(jefe.inmo);
        }
    });

    it('planes válidos para el schema de la API y montos coherentes con venta y seña', () => {
        for (const v of ds.ventas.filter((x) => x.plan)) {
            const p = v.plan!;
            const r = v.reserva ? byKey(ds.reservas, v.reserva) : undefined;
            expect(p.montoTotalPlanificado).toBeCloseTo(v.monto - (r?.sena ?? 0), 2);
            const parsed = createPlanPagoSchema.safeParse({
                nombre: p.nombre, tipoFinanciacion: p.tipoFinanciacion, moneda: p.moneda, cantidadCuotas: p.cuotas.length,
                montoTotalPlanificado: p.montoTotalPlanificado, fechaInicio: p.fechaInicio.toISOString(),
                montoAnticipo: p.tipoFinanciacion === 'CONTADO' ? undefined : p.montoAnticipo,
                cuotas: p.cuotas.map((c) => ({ ...c, fechaVencimiento: c.fechaVencimiento.toISOString() })),
            });
            expect(parsed.success).toBe(true);
        }
    });

    it('pagos secuenciales como exige pago.service, con pagas, parciales, pendientes y vencidas', () => {
        let vencidas = 0, parciales = 0, completas = 0;
        for (const v of ds.ventas.filter((x) => x.plan)) {
            const cuotas = v.plan!.cuotas.map((c) => ({ ...c, pagado: 0 }));
            for (const p of v.plan!.pagos) {
                const pendientes = cuotas.map((c) => ({ numeroCuota: c.numeroCuota, fechaVencimiento: c.fechaVencimiento, saldoPendiente: c.montoOriginal - c.pagado }));
                expect(obtenerPrimeraCuotaPendiente(pendientes)!.numeroCuota).toBe(p.numeroCuota);
                const c = cuotas.find((x) => x.numeroCuota === p.numeroCuota)!;
                expect(p.monto).toBeLessThanOrEqual(c.montoOriginal - c.pagado + 1e-9);
                expect(p.fechaPago.getTime()).toBeGreaterThanOrEqual(v.fechaVenta.getTime());
                expect(p.fechaPago.getTime()).toBeLessThan(ref.getTime());
                expect(registrarPagoSchema.safeParse({ cuotaId: 1, fechaPago: p.fechaPago.toISOString(), monto: p.monto, medioPago: p.medioPago, referencia: p.referencia }).success).toBe(true);
                c.pagado += p.monto;
            }
            for (const c of cuotas) {
                const saldo = c.montoOriginal - c.pagado;
                const e = determinarEstadoCuota(c.pagado, saldo);
                if (e === 'PAGO_PARCIAL') parciales++;
                if (e === 'PAGA') completas++;
                if (estaCuotaVencida(c.fechaVencimiento, saldo, ref) && v.estado !== 'CANCELADA') vencidas++;
            }
            const totalPagado = cuotas.reduce((a, c) => a + c.pagado, 0);
            if (v.key === 'V01' || v.key === 'V02' || v.key === 'V12' || v.key === 'V13') expect(totalPagado).toBeCloseTo(v.plan!.montoTotalPlanificado, 2);
        }
        expect(vencidas).toBeGreaterThanOrEqual(3);
        expect(parciales).toBeGreaterThanOrEqual(3);
        expect(completas).toBeGreaterThanOrEqual(40);
    });

    it('reservas: historial de ofertas válido, fechas y consumo por venta', () => {
        for (const r of ds.reservas) {
            for (let i = 1; i < r.ofertas.length; i++) expect(r.ofertas[i].fecha.getTime()).toBeGreaterThan(r.ofertas[i - 1].fecha.getTime());
            // El estado final se alcanza con las transiciones del dominio.
            let estado: string = 'ACTIVA';
            for (const o of r.ofertas.slice(1)) {
                const accion = /aceptada/i.test(o.motivo) ? 'ACEPTAR' : /rechazada/i.test(o.motivo) ? 'RECHAZAR' : 'CONTRAOFERTAR';
                estado = getReservaStateForOfertaAction(estado as any, accion as any)!;
                expect(estado).toBeTruthy();
            }
            if (r.consumidaPor) {
                const v = byKey(ds.ventas, r.consumidaPor);
                expect(r.estado).toBe('ACEPTADA');
                expect(v.monto).toBe(r.ofertas[r.ofertas.length - 1].monto);
                expect(v.compradores).toContain(r.cliente);
                expect(v.inmo).toBe(r.inmo);
                expect(r.fechaReserva.getTime()).toBeLessThan(v.fechaVenta.getTime());
            } else if (['ACTIVA', 'CONTRAOFERTA', 'ACEPTADA'].includes(r.estado)) {
                expect(r.fechaFinReserva.getTime()).toBeGreaterThan(ref.getTime());
            } else {
                if (r.estado !== 'RECHAZADA') expect(canTransitionReserva(estado as any, r.estado as any)).toBe(true);
            }
            if (r.estado === 'EXPIRADA') expect(r.fechaFinReserva.getTime()).toBeLessThan(ref.getTime());
        }
    });

    it('aislamiento: clientes y compradores pertenecen a la inmobiliaria de la operación', () => {
        const inmoDe = (k: string) => byKey(ds.personas, k).inmo;
        for (const r of ds.reservas) if (r.inmo) expect(inmoDe(r.cliente)).toBe(r.inmo);
        for (const v of ds.ventas) if (v.inmo) for (const c of v.compradores) expect(inmoDe(c)).toBe(v.inmo);
        for (const k of ['A', 'B', 'C'] as const) {
            expect(ds.reservas.filter((r) => r.inmo === k).length).toBeGreaterThanOrEqual(3);
            expect(ds.ventas.filter((v) => v.inmo === k).length).toBeGreaterThanOrEqual(3);
            expect(ds.prioridades.filter((p) => p.inmo === k && p.estado === 'ACTIVA').length).toBeLessThanOrEqual(5);
        }
    });

    it('prioridades: activas vigentes, históricas vencidas y dueño coherente', () => {
        for (const p of ds.prioridades) {
            expect(p.fechaFin.getTime()).toBeGreaterThan(p.fechaInicio.getTime());
            expect(p.owner === 'INMOBILIARIA').toBe(p.inmo != null);
            if (p.estado === 'ACTIVA') expect(p.fechaFin.getTime()).toBeGreaterThan(ref.getTime());
            if (p.estado === 'EXPIRADA') expect(p.fechaFin.getTime()).toBeLessThan(ref.getTime());
        }
        expect(ds.prioridades.filter((p) => p.estado === 'ACTIVA' && p.owner === 'CCLF').length).toBeGreaterThanOrEqual(1);
    });

    it('escenarios A–P presentes', () => {
        const est = (e: string) => ds.ventas.filter((v) => v.estado === e);
        expect(est('ESCRITURADO').length).toBeGreaterThanOrEqual(1);                          // A
        expect(ds.ventas.some((v) => v.plan?.tipoFinanciacion === 'ANTICIPO_CUOTAS' && v.estado === 'CON_BOLETO')).toBe(true); // B
        expect(ds.ventas.some((v) => v.estado === 'CON_BOLETO' && v.plazoEscritura)).toBe(true); // C
        for (const e of ['ACTIVA', 'CONTRAOFERTA', 'EXPIRADA', 'CANCELADA', 'RECHAZADA']) expect(ds.reservas.some((r) => r.estado === e)).toBe(true); // D E G
        expect(ds.reservas.some((r) => r.consumidaPor)).toBe(true);                            // F
        for (const e of ['ACTIVA', 'FINALIZADA', 'EXPIRADA', 'CANCELADA']) expect(ds.prioridades.some((p) => p.estado === e)).toBe(true); // H I J
        expect(ds.promociones.some((p) => p.activa) && ds.promociones.some((p) => !p.activa)).toBe(true); // K
        expect(ds.ventas.some((v) => v.subestado === 'EN_CONSTRUCCION')).toBe(true);          // L
        expect(ds.documentos.some((d) => d.aprobacion?.municipio === 'PENDIENTE')).toBe(true);
        expect(ds.ventas.some((v) => v.subestado === 'CONSTRUIDO')).toBe(true);               // M
        const alq = ds.ventas.flatMap((v) => v.alquileres);
        expect(alq.some((a) => !a.fechaFin) && alq.some((a) => a.fechaFin)).toBe(true);       // N
        for (const v of ds.ventas) expect(v.alquileres.filter((a) => !a.fechaFin).length).toBeLessThanOrEqual(1);
    });
});

describe('staging-seed: lotes y asignación', () => {
    it('asignación determinista, sin repetidos y salteando lotes preexistentes', () => {
        const a = asignarSlots(ds.slots, new Set());
        const b = asignarSlots(ds.slots, new Set());
        expect([...a].map(([s, l]) => [s, l.mapId])).toEqual([...b].map(([s, l]) => [s, l.mapId]));
        const ocupados = new Set([a.get('V01')!.mapId, a.get('R08')!.mapId]);
        const c = asignarSlots(ds.slots, ocupados);
        for (const l of c.values()) expect(ocupados.has(l.mapId)).toBe(false);
        expect(new Set([...c.values()].map((l) => l.mapId)).size).toBe(ds.slots.length);
    });

    it('estado final coherente: vendidos, reservados, prioridad, promoción y no disponibles', () => {
        const asign = asignarSlots(ds.slots, new Set());
        const fin = lotesFinales(ds, asign, MAPA_LOTES);
        expect(fin).toHaveLength(MAPA_LOTES.length);
        const cuenta = (e: string) => fin.filter((f) => f.estado === e).length;
        expect(cuenta('VENDIDO')).toBe(18);
        expect(cuenta('RESERVADO')).toBe(9);
        expect(cuenta('CON_PRIORIDAD')).toBe(6);
        expect(cuenta('EN_PROMOCION')).toBe(3);
        expect(cuenta('NO_DISPONIBLE')).toBe(4);
        const porSlot = new Map(fin.filter((f) => f.slot).map((f) => [f.slot!, f]));
        expect(porSlot.get('V20')!.estado).toBe('RESERVADO'); // venta cancelada y luego reservado
        expect(porSlot.get('V01')!.propietario).toBe('C01'); // escriturado: el comprador es propietario
        expect(porSlot.get('V06')!.propietario).toBe('DEV');
        // #427: escriturado con dos compradores → principal + copropietario; los demás sin copropietarios.
        expect(porSlot.get('V04')!).toMatchObject({ propietario: 'B01', copropietarios: ['B02'] });
        expect(porSlot.get('V09')!.copropietarios).toEqual([]); // con boleto: sigue siendo del desarrollador
        expect(fin.filter((f) => f.copropietarios.length > 0).map((f) => f.slot)).toEqual(['V04']);
        for (const f of fin) expect(f.copropietarios).not.toContain(f.propietario);
        for (const r of ds.reservas) for (const o of r.ofertas) expect(porSlot.get(r.slot)!.precio).toBeGreaterThanOrEqual(o.monto);
        for (const p of ds.promociones) expect(porSlot.get(p.slot)!.precio).toBeGreaterThan(p.precioPromocional);
    });
});

describe('staging-seed: credenciales', () => {
    const { publicKeyB64, privateKeyPem } = generarParDeClaves();
    it('el sobre se abre solo con la clave privada y no contiene la contraseña en claro', () => {
        const password = generarPassword();
        expect(password).toHaveLength(24);
        const sobre = sellarCredenciales(publicKeyB64, [{ email: 'demo.x@example.com', username: 'demo_x', role: 'GESTOR', password }]);
        expect(Buffer.from(sobre, 'base64').toString()).not.toContain(password);
        expect(abrirCredenciales(privateKeyPem, sobre)[0].password).toBe(password);
        const otra = generarParDeClaves();
        expect(() => abrirCredenciales(otra.privateKeyPem, sobre)).toThrow();
    });
    it('rechaza claves RSA chicas', () => {
        const chica = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        expect(() => sellarCredenciales(chica, [])).toThrow(/3072/);
    });
});

describe('staging-seed: guardas de destino', () => {
    const local = { DATABASE_URL: 'postgresql://u:p@localhost:5432/seed_test' };
    const staging = { DATABASE_URL: 'postgresql://u:p@10.0.0.5:5432/federala', CLOUD_RUN_JOB: 'federala-staging-expirations' };
    const deps = (env: Record<string, string>, db = 'seed_test', project: string | null = null) => ({ env, dbName: async () => db, projectId: async () => project });

    it('acepta local con la base esperada y staging solo en el Job y proyecto de staging', async () => {
        await expect(assertTarget('local', 'seed_test', deps(local))).resolves.toBe('local');
        await expect(assertTarget('staging', 'federala', deps(staging, 'federala', 'la-federala-staging-utn'))).resolves.toBe('staging');
    });
    it('rechaza destinos no autorizados', async () => {
        await expect(assertTarget(undefined, 'x', deps(local))).rejects.toThrow(GuardError);
        await expect(assertTarget('local', undefined, deps(local))).rejects.toThrow(/expect-db/);
        await expect(assertTarget('local', 'otra', deps(local))).rejects.toThrow(/no coincide/);
        await expect(assertTarget('local', 'seed_test', deps({ DATABASE_URL: 'postgresql://u:p@db.example.com/seed_test' }))).rejects.toThrow(/localhost/);
        await expect(assertTarget('staging', 'federala', deps({ ...staging, CLOUD_RUN_JOB: '' }, 'federala', 'la-federala-staging-utn'))).rejects.toThrow(/federala-staging-expirations/);
        await expect(assertTarget('staging', 'federala', deps(staging, 'federala', 'la-federala-prod'))).rejects.toThrow(/producción/);
        await expect(assertTarget('staging', 'federala', deps(staging, 'federala', null))).rejects.toThrow(/producción/);
        await expect(assertTarget('staging', 'x', deps({ ...staging, DATABASE_URL: 'postgresql://u:p@127.0.0.1/x' }, 'x', 'la-federala-staging-utn'))).rejects.toThrow(/localhost/);
    });
});

describe('staging-seed: documentos y fixtures', () => {
    it('PDF válido con tabla xref correcta y leyenda ficticia', () => {
        const pdf = pdfFicticio('Boleto de compraventa', ['Venta DEMO-VTA-001', 'Lote 5 de la Fracción 3']);
        const s = pdf.toString('latin1');
        expect(s.startsWith('%PDF-1.4')).toBe(true);
        expect(s).toContain('DOCUMENTO FICTICIO');
        const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
        expect(s.slice(startxref, startxref + 4)).toBe('xref');
        const offsets = [...s.matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
        offsets.forEach((o, i) => expect(s.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    });
    it('PNG válido (firma, IHDR, CRC e IDAT descomprimible)', () => {
        const png = pngFicticio(['LOTE 5 - FRACCION 3'], 200, 120);
        expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
        let off = 8; const tipos: string[] = [];
        while (off < png.length) {
            const len = png.readUInt32BE(off); const type = png.toString('ascii', off + 4, off + 8);
            const data = png.subarray(off + 8, off + 8 + len);
            expect(png.readUInt32BE(off + 8 + len)).toBe(crc32(Buffer.concat([Buffer.from(type), data])) >>> 0);
            if (type === 'IHDR') { expect(data.readUInt32BE(0)).toBe(200); expect(data.readUInt32BE(4)).toBe(120); }
            if (type === 'IDAT') expect(inflateSync(data).length).toBe((200 * 3 + 1) * 120);
            tipos.push(type); off += 12 + len;
        }
        expect(tipos).toEqual(['IHDR', 'IDAT', 'IEND']);
    });
    it('cada documento corresponde a su lote y venta del dataset', () => {
        for (const d of ds.documentos) {
            if (['BOLETO', 'ESCRITURA', 'OTRO'].includes(d.tipo)) expect(d.venta).toBe(d.slot);
            else expect(d.venta).toBeUndefined();
            const c = contenidoDocumento(d, { mapId: 'Lote5-3', ventaNumero: d.venta ? 'DEMO-VTA-001' : undefined });
            expect(c.mime).toBe(d.tipo === 'IMAGEN' ? 'image/png' : 'application/pdf');
        }
    });
    it('solo acepta la API de Cloud Run o localhost', () => {
        expect(validarApi('https://federala-staging-api-28822223940.southamerica-east1.run.app/api')).toMatch(/\/api$/);
        expect(validarApi('http://localhost:3000/api')).toBe('http://localhost:3000/api');
        expect(() => validarApi('https://evil.example.com/api')).toThrow();
        expect(() => validarApi('http://federala.run.app/api')).toThrow();
        expect(() => validarApi('https://x.run.app/otra')).toThrow();
    });
});
