import { useEffect, useMemo, useRef, useState } from "react";
import { getVentaById } from "../../../lib/api/ventas";
import { canEditByEstadoOperativo } from "../../../utils/estadoOperativo";
import { isVentaFinalizada, ESTADO_COBRO_LABELS, monedaDeVenta, monedaDelPlanVigente, senaEnOtraMoneda, tienePlanVigente } from "../../../utils/ventaState";
import { fmtMonto, fmtMontoSinMoneda } from "../../../utils/pagoUtils";

/**
 * VentaVerCard
 * – Dos columnas; cada fila: label + valor en una misma línea.
 * – Labels con el mismo ancho (se calcula por el más largo).
 * – Fallbacks: dinero/fechas/strings y "Sin información".
 * – Usa `venta` (detalle) cuando está; si no, busca por `ventaId` en `ventas`.
 */
export default function VentaVerCard({
  open,
  onClose,
  onEdit,
  venta,
  ventaId,
  ventas,
  fromSidePanel = false, // Si viene del side panel, ocultar botón Editar
}) {
  // Estado para el detalle completo de la venta
  const [detalleCompleto, setDetalleCompleto] = useState(null);

  // Cargar datos completos cuando se abre el card (igual que ReservaEditarCard)
  useEffect(() => {
    let abort = false;
    async function run() {
      if (!open) {
        setDetalleCompleto(null);
        return;
      }

      // Determinar el ID a usar
      const idToUse = venta?.id ?? ventaId;

      // Siempre llamar a getVentaById para obtener datos completos con relaciones
      // Incluso si viene venta por props, puede no tener todas las relaciones
      if (idToUse != null) {
        try {
          const response = await getVentaById(idToUse);
          const full = response?.data ?? response;
          if (!abort && full) {
            // Preservar mapId del lote si está disponible
            const originalVenta = venta || (Array.isArray(ventas) ? ventas.find(v => `${v.id}` === `${idToUse}`) : null);
            const preservedMapId = originalVenta?.lote?.mapId ?? originalVenta?.lotMapId ?? full?.lote?.mapId ?? full?.lotMapId ?? null;
            
            // Enriquecer el detalle con mapId si está disponible
            const enriched = preservedMapId && full?.lote
              ? {
                  ...full,
                  lotMapId: preservedMapId,
                  lote: {
                    ...full.lote,
                    mapId: preservedMapId,
                  },
                }
              : preservedMapId
              ? {
                  ...full,
                  lotMapId: preservedMapId,
                }
              : full;
            
            setDetalleCompleto(enriched);
          }
        } catch (e) {
          console.error("Error obteniendo venta por id:", e);
          // Si falla el GET pero tenemos venta por props, usarla como fallback
          if (venta && !abort) {
            setDetalleCompleto(venta);
          } else if (ventaId != null && Array.isArray(ventas) && !abort) {
            const found = ventas.find(v => `${v.id}` === `${ventaId}`);
            if (found) {
              setDetalleCompleto(found);
            }
          }
        }
      } else if (venta) {
        // Si no hay ID pero viene venta por props, usarla
        if (!abort) setDetalleCompleto(venta);
      }
    }
    run();
    return () => { abort = true; };
  }, [open, venta?.id, ventaId, venta, ventas]);

  // Elegimos primero el objeto de detalle completo; si no llegó, buscamos en la lista
  const sale = useMemo(() => {
    if (detalleCompleto) return detalleCompleto;
    if (venta) return venta;
    if (ventaId != null && Array.isArray(ventas)) {
      return ventas.find((v) => `${v.id}` === `${ventaId}`) || null;
    }
    return null;
  }, [detalleCompleto, venta, ventaId, ventas]);

  const NA = "Sin información";
  const isBlank = (v) =>
    v === null ||
    v === undefined ||
    (typeof v === "string" && v.trim().length === 0);

  const fmtMoney = (val) => {
    if (isBlank(val)) return NA;
    const n =
      typeof val === "number"
        ? val
        : Number(String(val).replace(/[^\d.-]/g, ""));
    if (!isFinite(n)) return NA;
    // Dos decimales: los importes se guardan al centavo y antes se redondeaban al entero.
    return n.toLocaleString("es-AR", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  };

  // #355 / AI-067 / #430: el monto está en la moneda pactada de la venta (venta.moneda); no se convierte
  // ni se toma la del plan, que puede ser otra (AI-071). Sin moneda en la respuesta: sin símbolo.
  const fmtMontoVenta = (v) => {
    if (isBlank(v?.monto)) return NA;
    const moneda = monedaDeVenta(v);
    return moneda ? fmtMonto(v.monto, moneda) : fmtMontoSinMoneda(v.monto);
  };

  // AI-080: la seña de la reserva consumida va en su propia moneda; no se suma al monto ni se convierte.
  const fmtSenaVenta = (v) => {
    const { sena, monedaSena } = v?.reservaConsumo ?? {};
    if (!(Number(sena) > 0)) return "Sin seña";
    const importe = monedaSena ? fmtMonto(sena, monedaSena) : fmtMontoSinMoneda(sena);
    return senaEnOtraMoneda(sena, monedaSena, monedaDeVenta(v))
      ? `${importe} (en ${monedaSena}; la venta está en ${monedaDeVenta(v)})`
      : importe;
  };

  // AI-071: el plan tiene su propia moneda; cuotas, pagos y saldo están en ella (pantalla de pagos).
  // Se informa aparte del monto, sin sumarlos ni convertir.
  const fmtPlanPagos = (v) => {
    if (!tienePlanVigente(v)) return "Sin plan vigente";
    const monedaPlan = monedaDelPlanVigente(v);
    if (!monedaPlan) return "En revisión (más de un plan vigente)";
    const monedaVenta = monedaDeVenta(v);
    return monedaVenta && monedaVenta !== monedaPlan
      ? `Vigente, en ${monedaPlan} (la venta está en ${monedaVenta})`
      : `Vigente, en ${monedaPlan}`;
  };

  const fmtDate = (d) => {
    if (isBlank(d)) return NA;
    const date =
      typeof d === "string" || typeof d === "number" ? new Date(d) : d;
    return isNaN(date?.getTime?.()) ? NA : date.toLocaleDateString("es-AR");
  };

  const capitalizeFirst = (s) =>
    isBlank(s)
      ? NA
      : String(s).charAt(0).toUpperCase() + String(s).slice(1).toLowerCase();

  // Importar helper común para tipo de pago (reutilizable)
  const fmtTipoPago = (tp) => {
    if (isBlank(tp)) return NA;
    return capitalizeFirst(tp);
  };

  const titleCaseEstado = (s) => {
    if (isBlank(s)) return NA;
    const t = String(s).toLowerCase().replace(/_/g, " ");
    return t
      .split(" ")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ");
  };

  const safe = (v) => (isBlank(v) ? NA : v);

  // Etapa 4: Compradores múltiples — UI tipo "grupo familiar": nombre + DNI/CUIL debajo
  const compradoresLista = (() => {
    if (sale?.compradores?.length) return sale.compradores;
    if (sale?.comprador) return [sale.comprador];
    return [];
  })();

  const compradoresUI = compradoresLista.length === 0 ? NA : (
    <div className="buyerChipList">
      {compradoresLista.map((c, idx) => {
        const nombre = [c.nombre, c.apellido].filter(Boolean).join(' ') || c.razonSocial || `Persona ${c.id ?? idx + 1}`;
        const identificador = c.identificadorValor
          ? `${c.identificadorTipo ?? 'DNI'}: ${c.identificadorValor}`
          : null;
        return (
          <div key={c.id ?? idx} className="buyerChip">
            <div className="buyerChip__name">{nombre}</div>
            {identificador && <div className="buyerChip__meta">{identificador}</div>}
          </div>
        );
      })}
    </div>
  );

  // Propietario: primero `venta.propietario`, si no `venta.lote.propietario`
  const propietarioNombre = (() => {
    const p =
      sale?.propietario ||
      sale?.owner ||
      sale?.lote?.propietario ||
      sale?.lote?.owner ||
      null;
    const n = p?.nombre || p?.firstName || p?.name;
    const a = p?.apellido || p?.lastName || p?.surname;
    const joined = [n, a].filter(Boolean).join(" ");
    if (!isBlank(joined)) return joined;
    if (!isBlank(n)) return n;
    return NA;
  })();

  // Fechas
  const fechaVentaFormatted = fmtDate(sale?.fechaVenta);
  const fechaActualizacion = fmtDate(sale?.updatedAt ?? sale?.updateAt ?? sale?.fechaActualizacion);
  const fechaCreacion = fmtDate(sale?.createdAt ?? sale?.fechaCreacion);

  // Estado de cobro formateado
  const estadoCobroLabel = sale?.estadoCobro 
    ? (ESTADO_COBRO_LABELS[sale.estadoCobro] || titleCaseEstado(sale.estadoCobro))
    : NA;

  // Verificar si es FINALIZADA (derivada)
  const esFinalizada = isVentaFinalizada(sale);

  // Orden solicitado: comprador/propietario a la izquierda; número/fechas/plazo a la derecha.
  // COMPRADORES va siempre al final fuera de las columnas (full-width) para mantener simetría.
  const leftPairs = [
    ["LOTE N°", safe(sale?.lote?.mapId ?? sale?.lotMapId ?? sale?.loteId)],
    ["MONTO", fmtMontoVenta(sale)],
    // Solo una venta con reserva puede tener seña.
    ...(sale?.reservaConsumo ? [["SEÑA", fmtSenaVenta(sale)]] : []),
    ["ESTADO DE VENTA", titleCaseEstado(sale?.estado)],
    ["ESTADO DE COBRO", estadoCobroLabel],
    ["PLAN DE PAGOS", fmtPlanPagos(sale)],
    ["INMOBILIARIA", safe(sale?.inmobiliaria?.nombre)],
    ["PROPIETARIO", propietarioNombre],
  ];

  const rightPairs = [
    ["NÚMERO DE VENTA", safe(sale?.numero)],
    ["FECHA VENTA", fechaVentaFormatted],
    ["TIPO DE PAGO", fmtTipoPago(sale?.tipoPago)],
    ["PLAZO ESCRITURA", fmtDate(sale?.plazoEscritura)],
    ["FECHA DE ACTUALIZACIÓN", fechaActualizacion],
    ["FECHA DE CREACIÓN", fechaCreacion],
  ];

  // Campos condicionales según estado
  const camposCondicionales = [];
  if (sale?.estado === 'ESCRITURADO' && sale?.fechaEscrituraReal) {
    camposCondicionales.push(["FECHA ESCRITURA REAL", fmtDate(sale.fechaEscrituraReal)]);
  }
  if (sale?.estado === 'CANCELADA') {
    if (sale?.fechaCancelacion) {
      camposCondicionales.push(["FECHA CANCELACIÓN", fmtDate(sale.fechaCancelacion)]);
    }
    if (sale?.motivoCancelacion) {
      camposCondicionales.push(["MOTIVO CANCELACIÓN", safe(sale.motivoCancelacion)]);
    }
  }

  // Un solo ancho de label, calculado por el más largo
  const containerRef = useRef(null);
  const [labelW, setLabelW] = useState(180);
  useEffect(() => {
    const labels = [...leftPairs, ...rightPairs].map(([k]) => k);
    const longest = Math.max(...labels.map((s) => s.length));
    const computed = Math.min(240, Math.max(160, Math.round(longest * 8.6) + 20));
    setLabelW(computed);
  }, [open, sale]);

  // Helper: aplicar estilo de contraste solo a strings (los JSX no necesitan color override)
  const fieldValueStyle = (val) =>
    typeof val === 'string' ? valueStyle(val) : undefined;

  if (!open) return null;

  // Contraste: gris para NA, casi negro para valor real
  const valueStyle = (val) => ({ color: val === NA ? "#6B7280" : "#111827" });

  return (
    <div className="cclf-overlay" onClick={onClose}>
      <div
        className="cclf-card"
        onClick={(e) => e.stopPropagation()}
        ref={containerRef}
        style={{ ["--sale-label-w"]: `${labelW}px` }}
      >
        {/* Header */}
        <div className="cclf-card__header">
          <h2 className="cclf-card__title">{`Venta N° ${sale?.numero ?? sale?.id ?? "—"}`}</h2>

          <div className="cclf-card__actions">
            {!fromSidePanel && canEditByEstadoOperativo(sale) && (
              <button
                type="button"
                className="cclf-tab thin"
                onClick={() => sale && onEdit?.(sale)}
              >
                Editar Venta
              </button>
            )}

            <button type="button" className="cclf-btn-close" onClick={onClose}>
              <span className="cclf-btn-close__x">×</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="cclf-card__body">
          <h3 className="venta-section-title">Información de la venta</h3>

          {/* Badge FINALIZADA (si aplica) */}
          {esFinalizada && (
            <div style={{ 
              marginBottom: 16,
              padding: '8px 14px',
              backgroundColor: '#d1fae5',
              border: '1px solid #10b981',
              borderRadius: '0.375rem',
              color: '#065f46',
              fontSize: '13px',
              fontWeight: 600,
              display: 'inline-block'
            }}>
              ✓ FINALIZADA (Escriturado + Pago Completo)
            </div>
          )}

          <div className="venta-grid" style={{ ["--sale-label-w"]: `${labelW}px` }}>
            <div className="venta-col">
              {leftPairs.map(([label, value]) => (
                <div className="field-row" key={label}>
                  <div className="field-label">{label}</div>
                  <div className="field-value" style={fieldValueStyle(value)}>
                    {value}
                  </div>
                </div>
              ))}
            </div>

            <div className="venta-col">
              {rightPairs.map(([label, value]) => (
                <div className="field-row" key={label}>
                  <div className="field-label">{label}</div>
                  <div className="field-value" style={fieldValueStyle(value)}>
                    {value}
                  </div>
                </div>
              ))}
            </div>

            {/* COMPRADORES — siempre al final, se extiende por ambas columnas */}
            <div className="venta-col venta-col--span-all">
              <div className="field-row field-row--multiline">
                <div className="field-label">COMPRADORES</div>
                <div className="field-value field-value--expandable">
                  {compradoresUI}
                </div>
              </div>
            </div>
          </div>

          {/* Campos condicionales (debajo de la grilla principal) */}
          {camposCondicionales.length > 0 && (
            <div className="venta-grid" style={{ ["--sale-label-w"]: `${labelW}px`, marginTop: 16 }}>
              <div className="venta-col">
                {camposCondicionales.map(([label, value]) => (
                  <div className="field-row" key={label}>
                    <div className="field-label">{label}</div>
                    <div className="field-value" style={fieldValueStyle(value)}>
                      {value}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!!sale?.reserva && (
            <div className="reserva-box" style={{ marginTop: 18 }}>
              <div className="reserva-title">Reserva</div>
              <div className="venta-grid" style={{ ["--sale-label-w"]: `${labelW}px` }}>
                <div className="venta-col">
                  <div className="field-row">
                    <div className="field-label">RESERVA ID</div>
                    <div className="field-value" style={valueStyle(safe(sale.reserva.id))}>
                      {safe(sale.reserva.id)}
                    </div>
                  </div>
                  <div className="field-row">
                    <div className="field-label">ESTADO RESERVA</div>
                    <div className="field-value" style={valueStyle(safe(sale.reserva.estado))}>
                      {titleCaseEstado(sale.reserva.estado)}
                    </div>
                  </div>
                </div>
                <div className="venta-col">
                  <div className="field-row">
                    <div className="field-label">MONTO RESERVA/SEÑA</div>
                    <div className="field-value" style={valueStyle(fmtMoney(sale.reserva.monto))}>
                      {fmtMoney(sale.reserva.monto)}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
