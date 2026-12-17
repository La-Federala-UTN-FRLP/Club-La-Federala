import { useEffect, useMemo, useRef, useState } from "react";
import { canEditByEstadoOperativo } from "../../../utils/estadoOperativo";

/**
 * InmobiliariaVerCard
 * - Se agregaron: Estado y Fecha de Baja (con estilos condicionales).
 */
export default function InmobiliariaVerCard({
  open,
  onClose,
  onEdit,
  inmobiliaria,
  inmobiliariaId,
  inmobiliarias,
  children, // secciones adicionales al final de la ficha (p. ej. usuarios asociados)
}) {
  const inmob = useMemo(() => {
    if (inmobiliaria) return inmobiliaria;
    if (inmobiliariaId != null && Array.isArray(inmobiliarias)) {
      return inmobiliarias.find((i) => `${i.id}` === `${inmobiliariaId}`) || null;
    }
    return null;
  }, [inmobiliaria, inmobiliariaId, inmobiliarias]);

  const NA = "Sin información";
  const isBlank = (v) =>
    v === null ||
    v === undefined ||
    (typeof v === "string" && v.trim().length === 0);

  const fmtDate = (d) => {
    if (isBlank(d)) return NA;
    const date =
      typeof d === "string" || typeof d === "number" ? new Date(d) : d;
    return isNaN(date?.getTime?.()) ? NA : date.toLocaleDateString("es-AR");
  };

  const safe = (v) => (isBlank(v) ? NA : v);

  // --- FECHAS ---
  const fechaActualizacion = fmtDate(
    inmob?.updateAt ?? inmob?.updatedAt ?? inmob?.fechaActualizacion
  );
  const fechaCreacion = fmtDate(
    inmob?.createdAt ?? inmob?.fechaCreacion
  );
  // Nuevo: Fecha de baja
  const fechaBaja = fmtDate(inmob?.fechaBaja);

  // --- COLUMNA IZQUIERDA ---
  const leftPairs = [
    ["NOMBRE", safe(inmob?.nombre)],
    ["RAZÓN SOCIAL", safe(inmob?.razonSocial)],
    ["CONTACTO", safe(inmob?.contacto)],
    ["COMISIÓN X VENTA", inmob?.comxventa != null ? `${inmob.comxventa}%` : NA],
  ];

  // --- COLUMNA DERECHA (Con lógica de colores) ---
  // Estructura: [Label, Valor, ColorOpcional]
  const rightPairs = [
    // 1. Estado (Prioridad alta)
    [
      "ESTADO", 
      inmob?.estado ?? "OPERATIVO", 
      inmob?.estado === "ELIMINADO" ? "#ef4444" : "#10b981" // Rojo si eliminada, Verde si operativa
    ],
    // 2. Fecha de Baja (Solo si existe y está eliminada)
    ...(inmob?.fechaBaja 
        ? [["FECHA DE BAJA", fechaBaja, "#ef4444"]] // Texto en rojo
        : []
    ),
    // 3. Fechas estándar
    ["FECHA DE ACTUALIZACIÓN", fechaActualizacion],
    ["FECHA DE CREACIÓN", fechaCreacion],
  ];

  // Cálculo de ancho de labels
  const containerRef = useRef(null);
  const [labelW, setLabelW] = useState(180);
  useEffect(() => {
    const labels = [...leftPairs, ...rightPairs].map(([k]) => k);
    const longest = Math.max(...labels.map((s) => s.length));
    const computed = Math.min(240, Math.max(160, Math.round(longest * 8.6) + 20));
    setLabelW(computed);
  }, [open, inmob]);

  if (!open) return null;

  // Estilo base: gris para NA, casi negro para valor real.
  // Si llega un "customColor", ese tiene prioridad.
  const getValueStyle = (val, customColor) => {
    if (customColor) return { color: customColor, fontWeight: 600 };
    return { color: val === NA ? "#6B7280" : "#111827" };
  };

  return (
    <div className="cclf-overlay" onClick={onClose}>
      <div
        className="cclf-card"
        onClick={(e) => e.stopPropagation()}
        ref={containerRef}
        style={{ ["--sale-label-w"]: `${labelW}px` }}
      >
        <div className="cclf-card__header">
          <h2 className="cclf-card__title">{` ${inmob?.nombre ?? "—"}`}</h2>
          <div className="cclf-card__actions">
            {canEditByEstadoOperativo(inmob) && (
              <button
                type="button"
                className="cclf-tab thin"
                onClick={() => inmob && onEdit?.(inmob)}
              >
                Editar Inmobiliaria
              </button>
            )}
            <button type="button" className="cclf-btn-close" onClick={onClose}>
              <span className="cclf-btn-close__x">×</span>
            </button>
          </div>
        </div>

        <div className="cclf-card__body">
          <h3 className="venta-section-title">Información de la inmobiliaria</h3>

          <div className="venta-grid" style={{ ["--sale-label-w"]: `${labelW}px` }}>
            {/* IZQUIERDA */}
            <div className="venta-col">
              {leftPairs.map(([label, value]) => (
                <div className="field-row" key={label}>
                  <div className="field-label">{label}</div>
                  <div className="field-value" style={getValueStyle(value)}>
                    {value}
                  </div>
                </div>
              ))}
            </div>

            {/* DERECHA */}
            <div className="venta-col">
              {rightPairs.map(([label, value, customColor]) => (
                <div className="field-row" key={label}>
                  <div className="field-label" style={customColor ? { color: customColor } : {}}>
                    {label}
                  </div>
                  {/* Pasamos el customColor al estilo */}
                  <div className="field-value" style={getValueStyle(value, customColor)}>
                    {value}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Bloques de Métricas: Prioridades/Reservas/Ventas */}
          <div style={{ marginTop: "32px" }}>
            <h3 className="venta-section-title">Métricas</h3>
            
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "16px" }}>
              {/* Bloque Prioridades */}
              <div style={{ padding: "16px", background: "#f9fafb", borderRadius: "8px", border: "1px solid #e5e7eb" }}>
                <h4 style={{ margin: "0 0 12px 0", fontSize: "14px", fontWeight: 600, color: "#6b7280", textTransform: "uppercase" }}>
                  Prioridades
                </h4>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                    <span style={{ color: "#6b7280" }}>Activas:</span>
                    <span style={{ fontWeight: 600, color: "#111827" }}>{inmob?.prioridadesActivas ?? 0}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                    <span style={{ color: "#6b7280" }}>Totales:</span>
                    <span style={{ fontWeight: 600, color: "#111827" }}>{inmob?.prioridadesTotales ?? 0}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                    <span style={{ color: "#6b7280" }}>Límite:</span>
                    <span style={{ fontWeight: 600, color: "#111827" }}>{inmob?.maxPrioridadesActivas ?? '—'}</span>
                  </div>
                </div>
              </div>

              {/* Bloque Reservas */}
              <div style={{ padding: "16px", background: "#f9fafb", borderRadius: "8px", border: "1px solid #e5e7eb" }}>
                <h4 style={{ margin: "0 0 12px 0", fontSize: "14px", fontWeight: 600, color: "#6b7280", textTransform: "uppercase" }}>
                  Reservas
                </h4>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                    <span style={{ color: "#6b7280" }}>Activas:</span>
                    <span style={{ fontWeight: 600, color: "#111827" }}>{inmob?.reservasActivas ?? 0}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                    <span style={{ color: "#6b7280" }}>Totales:</span>
                    <span style={{ fontWeight: 600, color: "#111827" }}>{inmob?.reservasTotales ?? inmob?.cantidadReservas ?? 0}</span>
                  </div>
                </div>
              </div>

              {/* Bloque Ventas */}
              <div style={{ padding: "16px", background: "#f9fafb", borderRadius: "8px", border: "1px solid #e5e7eb" }}>
                <h4 style={{ margin: "0 0 12px 0", fontSize: "14px", fontWeight: 600, color: "#6b7280", textTransform: "uppercase" }}>
                  Ventas
                </h4>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                    <span style={{ color: "#6b7280" }}>Activas:</span>
                    <span style={{ fontWeight: 600, color: "#111827" }}>{inmob?.ventasActivas ?? 0}</span>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", fontSize: "14px" }}>
                    <span style={{ color: "#6b7280" }}>Totales:</span>
                    <span style={{ fontWeight: 600, color: "#111827" }}>{inmob?.ventasTotales ?? inmob?.cantidadVentas ?? 0}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {children}
        </div>
      </div>
    </div>
  );
}