// CompradoresMultiSelect.jsx
// Selector múltiple de compradores con patrón visual "Grupo Familiar".
// Props:
//   value          {Persona[]}   — compradores actualmente seleccionados
//   onAdd          (Persona) =>  — callback al agregar uno
//   onRemove       (id) =>       — callback al quitar uno
//   disabled       boolean       — true = solo lectura (sin buscador ni botón ×)
//   error          string|null   — mensaje de error inline (modo editable)
//   tooltipReadOnly string|null  — texto del tooltip cuando disabled=true
// Textos (opcionales; por defecto los de compradores de una venta). Lotes lo reutiliza para los
// copropietarios (#427):
//   label, removeTitle, placeholderVacio, placeholderOtro, emptyText

import { Info } from "lucide-react";
import PersonaSearchSelect from "../Lotes/PersonaSearchSelect.jsx";
import "../Base/cards.css";

function personaNombre(p) {
  if (!p) return "";
  const nombre = [p.nombre, p.apellido].filter(Boolean).join(" ");
  return nombre || p.razonSocial || `Persona ${p.id}`;
}

function personaIdentificador(p) {
  if (!p?.identificadorValor) return null;
  return `${p.identificadorTipo ?? "DNI"}: ${p.identificadorValor}`;
}

export default function CompradoresMultiSelect({
  value = [],
  onAdd,
  onRemove,
  disabled = false,
  error = null,
  scope,
  excludeIds = [],
  tooltipReadOnly = null,
  label = "Compradores",
  removeTitle = "Quitar comprador",
  placeholderVacio = "Buscar por nombre, apellido o DNI",
  placeholderOtro = "Agregar otro comprador…",
  emptyText = "Sin información",
}) {
  const ocupados = [...excludeIds, ...value.map((p) => p.id)];

  return (
    <div className="buyersBlock">
      <div className="buyersBlock__header">
        <span className="buyersBlock__label">
          {label}
          {disabled && tooltipReadOnly && (
            <span
              className="buyersBlock__tooltipIcon"
              data-tooltip={tooltipReadOnly}
            >
              <Info size={13} />
            </span>
          )}
        </span>
        {!disabled && error && (
          <span className="buyersBlock__error">{error}</span>
        )}
      </div>

      {value.length > 0 && (
        <div className="buyersList">
          {value.map((c, idx) => (
            <div key={c.id ?? idx} className="buyerItem">
              <div className="buyerItem__info">
                <span className="buyerItem__name">{personaNombre(c)}</span>
                {personaIdentificador(c) && (
                  <span className="buyerItem__meta">{personaIdentificador(c)}</span>
                )}
              </div>
              {!disabled && (
                <button
                  type="button"
                  className="buyerRemoveBtn"
                  onClick={() => onRemove?.(c.id)}
                  title={removeTitle}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {value.length === 0 && disabled && (
        <div className="buyersEmpty">{emptyText}</div>
      )}

      {!disabled && (
        <div className="buyersAddRow">
          <PersonaSearchSelect
            label={label}
            noLabel
            scope={scope}
            excludeIds={ocupados}
            onSelect={(id, persona) => {
              if (!ocupados.some((ocupado) => String(ocupado) === String(id))) onAdd?.(persona);
            }}
            placeholder={
              value.length === 0 ? placeholderVacio : placeholderOtro
            }
          />
        </div>
      )}
    </div>
  );
}
