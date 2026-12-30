// src/components/Reportes/VistaVentas.jsx
// Reporte de ventas por período (39.3): filtros con la moneda obligatoria, tarjetas comparadas con
// el período anterior y tabla. Maneja su propia carga; el panel de Reportes solo lo monta.
//
// El reporte vive en una sola moneda, la pactada de cada venta (#446): el backend no convierte, así
// que ARS y USD nunca se suman ni se muestran juntos. Todo lo que se ve está formateado con la
// moneda de la RESPUESTA y no con la del borrador: si alguien mueve el selector después de generar,
// los números siguen siendo los de la consulta que se hizo, hasta el próximo Generar.
//
// A diferencia de inventario, el período es obligatorio y no hay nada razonable que consultar
// por cuenta propia: los campos vienen precargados con los últimos 30 días, pero la pantalla no
// pide nada hasta que la persona pulsa Generar.
//
// La pantalla no recalcula cifras: muestra los números que manda el backend. Lo único derivado
// es la diferencia de cantidades enteras del rótulo "+N vs. anterior" y el ancho de las barras,
// que es escala de dibujo y no un dato informado.

import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Alert, Form } from "react-bootstrap";
import AvisoFraccionesTruncadas from "./AvisoFraccionesTruncadas";
import FiltrosReporte from "./FiltrosReporte";
import SelectorMoneda from "./SelectorMoneda";
import BotonExportar from "./BotonExportar";
import TarjetaTabla from "./TarjetaTabla";
import TablaReportes from "./TablaReportes";
import { ErrorReporte, IndicadorCarga, ResultadoReporte } from "./EstadosReporte";
import { InsigniaVenta } from "./Insignias";
import { etiquetaLote, fmtMontoMoneda, plural, TEXTO_VACIO } from "./etiquetas";
import { DIAS_PERIODO_DEFAULT, validarPeriodo } from "./periodo";
import useCatalogoFracciones from "./useCatalogoFracciones";
import useReporte from "./useReporte";
import useExportarReporte from "./useExportarReporte";
import { getVentas } from "../../lib/api/reportes";
import { fmtFechaCalendario, hoyNegocio, sumarDias } from "../../lib/fechas";

// Las tres tarjetas del reporte, en el orden del contrato. `aumentoEsBueno` decide el color del
// rótulo de diferencia: más ventas o más escrituras es una buena noticia, más cancelaciones no.
const TARJETAS = [
  { clave: "iniciadas", titulo: "Ventas iniciadas", tono: "iniciadas", aumentoEsBueno: true },
  { clave: "escrituradas", titulo: "Escrituras firmadas", tono: "escrituradas", aumentoEsBueno: true },
  { clave: "canceladas", titulo: "Cancelaciones", tono: "canceladas", aumentoEsBueno: false },
];

/**
 * Las columnas dependen de la moneda del reporte: todas las filas vienen en la misma, la de la
 * respuesta. Quien llama las memoriza por moneda, para no rearmarlas en cada render.
 */
function columnasDe(moneda) {
  return [
    { clave: "numero", titulo: "Venta", align: "left" },
    {
      clave: "lote",
      titulo: "Lote",
      align: "left",
      render: (f) => etiquetaLote(f.fraccion, f.loteNumero),
    },
    { clave: "estado", titulo: "Estado", align: "center", render: (f) => <InsigniaVenta estado={f.estado} /> },
    { clave: "fechaAlta", titulo: "Alta", align: "center", render: (f) => fmtFechaCalendario(f.fechaAlta) },
    {
      clave: "fechaEscritura",
      titulo: "Escritura",
      align: "center",
      render: (f) => fmtFechaCalendario(f.fechaEscritura),
    },
    {
      clave: "fechaCancelacion",
      titulo: "Cancelación",
      align: "center",
      render: (f) => fmtFechaCalendario(f.fechaCancelacion),
    },
    {
      clave: "monto",
      titulo: "Monto",
      align: "right",
      render: (f) => fmtMontoMoneda(f.monto, moneda),
    },
    {
      clave: "accion",
      titulo: "Acción",
      align: "center",
      // El enlace lo arma el backend (`/ventas?openId=<id>`); acá no se reconstruye.
      render: (f) => (
        <Link to={f.enlace} className="reportes-enlace">
          Ver venta
        </Link>
      ),
    },
  ];
}

// Proporcional, como en inventario: con columnas fijas el sobrante se iría todo a la primera.
const GRID_TEMPLATE =
  "minmax(130px, 0.9fr) minmax(110px, 0.8fr) minmax(130px, 0.9fr) minmax(100px, 0.7fr) " +
  "minmax(100px, 0.7fr) minmax(110px, 0.7fr) minmax(150px, 1fr) minmax(100px, 0.6fr)";

/** "26/10–24/11": el rango de un período, corto, para la etiqueta de una barra. */
const etiquetaRango = (p) =>
  `${fmtFechaCalendario(p?.desde).slice(0, 5)}–${fmtFechaCalendario(p?.hasta).slice(0, 5)}`;

/**
 * Ancho de una barra. No es un dato que la pantalla informe: es la escala del dibujo, relativa a
 * la cantidad más alta de las seis (tres tarjetas × dos períodos). Sin ninguna venta, no hay
 * escala y todas quedan en cero.
 */
const anchoBarra = (cantidad, maximo) =>
  maximo > 0 ? `${((cantidad / maximo) * 100).toFixed(1)}%` : "0%";

/**
 * Rótulo de la diferencia de cantidades contra el período anterior.
 *
 * Es el único número que calcula la pantalla, y es una resta de enteros que el backend ya
 * informa por separado. No hay porcentajes ni diferencias de monto: eso sería recalcular cifras.
 */
function rotuloDiferencia(cantidad, cantidadAnterior, aumentoEsBueno) {
  const diferencia = cantidad - cantidadAnterior;
  if (diferencia > 0) {
    return { texto: `+${diferencia} vs. anterior`, variante: aumentoEsBueno ? "success" : "danger" };
  }
  if (diferencia === 0) return { texto: "Igual que anterior", variante: "muted" };
  // Una baja no se pinta: que caigan las ventas y que caigan las cancelaciones no significan
  // lo mismo, y la tarjeta no es el lugar para opinar.
  return { texto: `−${Math.abs(diferencia)} vs. anterior`, variante: "muted" };
}

// Variante del rótulo → clase de la pastilla. La lógica de `rotuloDiferencia` no cambia: solo
// cambia cómo se pinta, de las insignias genéricas de estado a una pastilla propia del reporte.
const CLASE_DELTA = { success: "sube", danger: "alerta", muted: "igual" };

/** Una de las tres tarjetas: cantidad, monto en la moneda del reporte y las dos barras comparadas. */
function TarjetaVentasPeriodo({
  titulo,
  tarjeta,
  moneda,
  periodo,
  periodoAnterior,
  maximo,
  tono,
  aumentoEsBueno,
}) {
  const diferencia = rotuloDiferencia(tarjeta.cantidad, tarjeta.cantidadAnterior, aumentoEsBueno);

  return (
    <div className="reporte-venta-kpi">
      <div className="reporte-venta-kpi__cabecera">
        <h3 className="reporte-venta-kpi__titulo">{titulo}</h3>
        <span className={`reporte-delta reporte-delta--${CLASE_DELTA[diferencia.variante]}`}>
          {diferencia.texto}
        </span>
      </div>

      {/* Cantidad y monto en la misma línea: son dos lecturas del mismo hecho. */}
      <div className="reporte-venta-kpi__cifras">
        <span className="reporte-venta-kpi__valor">{tarjeta.cantidad}</span>
        <span className="reporte-venta-kpi__monto">{fmtMontoMoneda(tarjeta.monto, moneda)}</span>
      </div>

      <div className="reporte-barras">
        <div className="reporte-barra">
          <span className="reporte-barra__etiqueta">{etiquetaRango(periodo)}</span>
          <div className="reporte-barra__riel">
            <div
              className={`reporte-barra__relleno reporte-barra__relleno--${tono}`}
              style={{ width: anchoBarra(tarjeta.cantidad, maximo) }}
            />
          </div>
        </div>

        <div className="reporte-barra">
          <span className="reporte-barra__etiqueta">{etiquetaRango(periodoAnterior)}</span>
          <div className="reporte-barra__riel">
            <div
              className="reporte-barra__relleno reporte-barra__relleno--anterior"
              style={{ width: anchoBarra(tarjeta.cantidadAnterior, maximo) }}
            />
          </div>
        </div>
      </div>

      <p className="reporte-venta-kpi__anterior">
        Período anterior: {tarjeta.cantidadAnterior} · {fmtMontoMoneda(tarjeta.montoAnterior, moneda)}
      </p>
    </div>
  );
}

/**
 * Borrador inicial: los últimos 30 días en USD, listos para generar, pero sin consultar nada. El USD
 * por defecto es solo de esta pantalla: la API exige la moneda y no supone ninguna.
 */
function borradorInicial() {
  const hasta = hoyNegocio();
  return {
    desde: sumarDias(hasta, -(DIAS_PERIODO_DEFAULT - 1)),
    hasta,
    moneda: "USD",
    fraccion: "",
  };
}

// Los rótulos de los dos estados de carga y el fallback del mensaje de error. Van como
// constantes de módulo, igual que el resto de los textos; `MENSAJE_ERROR` además entra en las
// dependencias del efecto de `useReporte`, y así queda claro que ahí nunca cambia.
const TEXTO_CARGANDO = "Cargando ventas…";
const TEXTO_ACTUALIZANDO = "Actualizando ventas…";
const MENSAJE_ERROR = "No se pudo cargar el reporte de ventas";

export default function VistaVentas() {
  // `borrador` es lo que se ve en los campos; `aplicados` es lo que se consultó. Arranca en null
  // porque el período es obligatorio: sin un Generar no hay consulta que tenga sentido hacer.
  //
  // `borradorInicial` se pasa como función y no como objeto: `useState` trata una función como
  // inicializador diferido, así que la fecha de hoy se calcula una vez y no en cada render.
  const {
    borrador,
    cambiarCampo,
    aplicados,
    datos,
    cargando,
    error,
    desactualizado,
    generar,
    reintentar,
  } = useReporte({
    fetcher: getVentas,
    mensajeError: MENSAJE_ERROR,
    filtrosIniciales: borradorInicial,
  });

  const { fracciones, errorFracciones, truncado, totalFracciones } = useCatalogoFracciones();

  const { exportar, descargando, puedeExportar, motivoDeshabilitado } = useExportarReporte({
    ruta: "ventas",
    aplicados,
    datos,
    cargando,
  });

  const tarjetas = datos?.tarjetas;

  // La moneda con la que se formatea es la de la respuesta, no la del borrador.
  const moneda = datos?.moneda;
  const columnas = useMemo(() => columnasDe(moneda), [moneda]);

  // Escala de las barras: la cantidad más alta entre las seis (tres métricas × dos períodos).
  const maximoCantidad = useMemo(() => {
    if (!tarjetas) return 0;
    const cantidades = TARJETAS.flatMap(({ clave }) => [
      tarjetas[clave]?.cantidad ?? 0,
      tarjetas[clave]?.cantidadAnterior ?? 0,
    ]);
    return Math.max(0, ...cantidades);
  }, [tarjetas]);

  const cambiarFiltro = (campo) => (e) => cambiarCampo(campo, e.target.value);

  // El selector de moneda no es un <input>: entrega el valor directo, no un evento.
  const cambiarMoneda = (valor) => cambiarCampo("moneda", valor);

  // Mientras el período no sirva, el botón queda deshabilitado y la tarjeta dice por qué, en
  // lugar de dejar que el backend conteste un 400 con un mensaje más seco.
  const motivo = validarPeriodo(borrador);

  const detalleTabla = `${plural(datos?.filas?.length ?? 0, "venta", "ventas")} del período`;

  return (
    <div className="reporte-ventas">
      <FiltrosReporte
        onGenerar={generar}
        cargando={cargando}
        deshabilitado={motivo !== null}
        motivo={motivo ?? ""}
        desactualizado={desactualizado}
        acciones={
          <BotonExportar
            onClick={exportar}
            deshabilitado={!puedeExportar}
            descargando={descargando}
            motivo={motivoDeshabilitado}
          />
        }
      >
        <Form.Group className="reporte-filtro">
          <Form.Label htmlFor="ven-desde">Desde</Form.Label>
          <Form.Control
            id="ven-desde"
            type="date"
            value={borrador.desde}
            onChange={cambiarFiltro("desde")}
          />
        </Form.Group>

        <Form.Group className="reporte-filtro">
          <Form.Label htmlFor="ven-hasta">Hasta</Form.Label>
          <Form.Control
            id="ven-hasta"
            type="date"
            value={borrador.hasta}
            onChange={cambiarFiltro("hasta")}
          />
        </Form.Group>

        <Form.Group className="reporte-filtro reporte-filtro--moneda">
          {/* `as="span"`: un radiogroup no es un control etiquetable, así que el rótulo se
              asocia con aria-labelledby y no con un <label for>, que no apuntaría a nada. */}
          <Form.Label as="span" id="ven-moneda-etiqueta">
            Moneda
          </Form.Label>
          <SelectorMoneda
            valor={borrador.moneda}
            onCambiar={cambiarMoneda}
            idEtiqueta="ven-moneda-etiqueta"
          />
        </Form.Group>

        <Form.Group className="reporte-filtro">
          <Form.Label htmlFor="ven-fraccion">Fracción</Form.Label>
          {/* El value es el id de la fracción, que es lo que espera el parámetro `fraccion` de
              la API; el número es solo lo que se muestra. No son lo mismo. */}
          <Form.Select
            id="ven-fraccion"
            value={borrador.fraccion}
            onChange={cambiarFiltro("fraccion")}
            disabled={fracciones.length === 0}
          >
            <option value="">Todas las fracciones</option>
            {fracciones.map((f) => (
              <option key={f.id} value={f.id}>
                Fracción {f.numero}
              </option>
            ))}
          </Form.Select>
        </Form.Group>
      </FiltrosReporte>

      {errorFracciones && (
        <Alert variant="warning" className="reportes-aviso">
          {errorFracciones} Podés consultar las ventas sin filtrar por fracción.
        </Alert>
      )}

      {truncado && (
        <AvisoFraccionesTruncadas cantidad={fracciones.length} total={totalFracciones} />
      )}

      {aplicados === null && !cargando && (
        <p className="reporte-sin-consulta">Elegí un período y pulsá Generar</p>
      )}

      {/* La primera consulta no tiene nada que atenuar, así que el indicador va solo. */}
      {cargando && !datos && <IndicadorCarga texto={TEXTO_CARGANDO} />}

      {!cargando && error && <ErrorReporte mensaje={error} onReintentar={reintentar} />}

      {datos && !error && (
        <ResultadoReporte actualizando={cargando} textoActualizando={TEXTO_ACTUALIZANDO}>
          <p className="reportes-corte">Datos al corte del {fmtFechaCalendario(datos.corte)}</p>

          <div className="reporte-kpis">
            {TARJETAS.map(({ clave, titulo, tono, aumentoEsBueno }) => (
              <TarjetaVentasPeriodo
                key={clave}
                titulo={titulo}
                tarjeta={tarjetas[clave]}
                moneda={moneda}
                periodo={datos.periodo}
                periodoAnterior={datos.periodoAnterior}
                maximo={maximoCantidad}
                tono={tono}
                aumentoEsBueno={aumentoEsBueno}
              />
            ))}
          </div>

          <TarjetaTabla titulo={`Ventas en ${moneda}`} detalle={detalleTabla}>
            <TablaReportes
              columnas={columnas}
              filas={datos.filas ?? []}
              gridTemplate={GRID_TEMPLATE}
              filaKey={(fila) => fila.ventaId}
              claveReinicio={datos}
              vacio={TEXTO_VACIO}
            />
          </TarjetaTabla>
        </ResultadoReporte>
      )}
    </div>
  );
}
