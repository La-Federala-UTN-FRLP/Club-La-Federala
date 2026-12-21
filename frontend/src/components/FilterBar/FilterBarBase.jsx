// components/FilterBar/FilterBarBase.jsx
// Componente genérico base para filtros, similar a TablaBase.jsx

import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import "./FilterBar.css";
import RangeControl from "./controls/RangeControl";
import DateRangeControl from "./controls/DateRangeControl";
import FilterViewsMenu from "./FilterViewsMenu";
import useDebouncedEffect from "./hooks/useDebouncedEffect";
import useModalSheet from "./hooks/useModalSheet";

const DEBOUNCE_MS = 250;

export default function FilterBarBase({
  // Configuración de campos dinámicos
  // [{ id, type, label, options?, rangeConfig?, defaultValue, resetsOnChange?, effectiveValue? }]
  // resetsOnChange: ids de campos que vuelven a su valor por defecto cuando cambia el valor efectivo de
  // este (effectiveValue(valor), o el valor tal cual). Por ejemplo, un rango cuya escala depende de una
  // moneda: sus límites no se reinterpretan en otra (AI-080).
  fields = [],

  // Configuración de catálogos
  catalogs = {}, // { [fieldId]: [options] }

  // Configuración de rangos: { [fieldId]: { minLimit, maxLimit, step, unit } }, o una función del estado
  // del formulario que la devuelve (la escala puede depender de otro campo).
  ranges = {},

  // Valores por defecto
  defaults = {}, // { [fieldId]: defaultValue }

  // Callbacks
  onParamsChange,
  onSearchChange, // Callback opcional para búsqueda (si no se pasa, usa onParamsChange)

  // Configuración de vistas
  viewsConfig = null, // { isInmo, variant, sanitizeForRole }

  // Formateador personalizado de chips
  chipsFormatter,

  // Formateador de opciones en el modal
  optionFormatter = {},

  // Estilo
  variant = "dashboard",

  // Valor inicial (para sincronizar desde props externas)
  initialValue,
}) {
  // Helpers
  const getDefaultValueForType = (type) => {
    switch (type) {
      case 'search': return '';
      case 'multiSelect': return [];
      case 'range': return { min: null, max: null };
      case 'singleSelect': return null;
      case 'dateRange': return { min: null, max: null };
      case 'number': return null;
      default: return '';
    }
  };

  // Estado de UI
  const [open, setOpen] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  // Estado de filtros dinámicos basado en fields
  const [filterState, setFilterState] = useState(() => {
    const state = {};
    fields.forEach(field => {
      // Si hay initialValue, usarlo; si no, usar defaults
      const initialVal = initialValue?.[field.id];
      state[field.id] = initialVal !== undefined
        ? initialVal
        : (defaults[field.id] ?? field.defaultValue ?? getDefaultValueForType(field.type));
    });
    return state;
  });

  // Estado de filtros aplicados (chips) - inicializar desde initialValue si está disponible
  const [appliedFilters, setAppliedFilters] = useState(() => {
    if (initialValue && typeof initialValue === 'object') {
      const applied = {};
      fields.forEach(field => {
        const val = initialValue[field.id];
        if (val !== undefined) {
          applied[field.id] = val;
        } else {
          applied[field.id] = filterState[field.id] ?? defaults[field.id] ?? field.defaultValue ?? getDefaultValueForType(field.type);
        }
      });
      return applied;
    }
    return { ...filterState };
  });

  // Sincronizar appliedFilters cuando initialValue cambia (para cuando value se actualiza después del montaje)
  useEffect(() => {
    if (initialValue && typeof initialValue === 'object') {
      setAppliedFilters(prev => {
        const updated = { ...prev };
        let hasChanges = false;
        fields.forEach(field => {
          const val = initialValue[field.id];
          if (val !== undefined) {
            // Solo actualizar si el valor es diferente
            if (JSON.stringify(prev[field.id]) !== JSON.stringify(val)) {
              updated[field.id] = val;
              hasChanges = true;
            }
          }
        });
        return hasChanges ? updated : prev;
      });
    }
  }, [initialValue, fields]);

  // Debounce de búsqueda (solo para búsqueda inmediata)
  // Si hay onSearchChange, usarlo en lugar de onParamsChange para búsqueda
  const searchField = fields.find(f => f.type === 'search');
  const searchValue = searchField ? filterState[searchField.id] : '';

  // Debounce de búsqueda: solo actualizar appliedFilters cuando NO hay onSearchChange
  // o al final del debounce si hay onSearchChange (para evitar rebotes)
  useEffect(() => {
    if (!searchField) return;

    const timeoutId = setTimeout(() => {
      if (onSearchChange) {
        // Con onSearchChange: solo llamar al callback, NO actualizar appliedFilters durante escritura
        // Esto evita re-renders innecesarios que causan el "rebote" en el input
        onSearchChange(searchValue);
      } else {
        // Sin onSearchChange: comportamiento por defecto (actualizar appliedFilters y llamar onParamsChange)
        setAppliedFilters((prev) => ({ ...prev, [searchField.id]: searchValue }));
        onParamsChange?.({ [searchField.id]: searchValue });
      }
    }, DEBOUNCE_MS);

    return () => clearTimeout(timeoutId);
  }, [searchValue, searchField, onSearchChange, onParamsChange]);

  // Actualizar appliedFilters para el chip de búsqueda solo cuando hay onSearchChange
  // y el valor se estabiliza (después del debounce), pero sin causar re-render del input
  useEffect(() => {
    if (!searchField || !onSearchChange) return;

    // Usar un timeout adicional para actualizar appliedFilters sin afectar el input
    const timeoutId = setTimeout(() => {
      setAppliedFilters((prev) => {
        // Solo actualizar si el valor realmente cambió
        if (prev[searchField.id] === searchValue) return prev;
        return { ...prev, [searchField.id]: searchValue };
      });
    }, DEBOUNCE_MS + 50); // Ligeramente después del debounce para no interferir

    return () => clearTimeout(timeoutId);
  }, [searchValue, searchField, onSearchChange]);

  const toggle = (fieldId, value) => {
    const currentValue = filterState[fieldId];
    const field = fields.find(f => f.id === fieldId);

    if (field?.type === 'multiSelect') {
      // Asegurar que currentValue sea un array
      const currentArray = Array.isArray(currentValue) ? currentValue : [];
      const newValue = currentArray.includes(value)
        ? currentArray.filter(v => v !== value)
        : [...currentArray, value];
      setFilterState(prev => conDependientes(prev, { ...prev, [fieldId]: newValue }, fieldId));
    } else if (field?.type === 'singleSelect') {
      // Para singleSelect, siempre establecer el valor (no resetear a null al hacer click en el mismo)
      // Esto permite que el usuario pueda cambiar entre opciones sin perder la selección
      setFilterState(prev => conDependientes(prev, { ...prev, [fieldId]: value }, fieldId));
    }
  };

  /**
   * Aplica `resetsOnChange` del campo modificado: si su valor efectivo cambió entre `anterior` y
   * `siguiente`, los campos dependientes vuelven a su valor por defecto en el mismo cambio.
   */
  const conDependientes = (anterior, siguiente, fieldId) => {
    const field = fields.find(f => f.id === fieldId);
    if (!field?.resetsOnChange?.length) return siguiente;
    const efectivo = field.effectiveValue ?? ((v) => v);
    if (JSON.stringify(efectivo(anterior[fieldId])) === JSON.stringify(efectivo(siguiente[fieldId]))) return siguiente;
    const resultado = { ...siguiente };
    field.resetsOnChange.forEach((dep) => {
      const depField = fields.find(f => f.id === dep);
      resultado[dep] = defaults[dep] ?? depField?.defaultValue ?? getDefaultValueForType(depField?.type);
    });
    return resultado;
  };

  const updateRange = useCallback((fieldId, range) => {
    setFilterState(prev => ({ ...prev, [fieldId]: range }));
  }, []);

  const resetField = (fieldId) => {
    const field = fields.find(f => f.id === fieldId);
    const defaultValue = defaults[fieldId] ?? field?.defaultValue ?? getDefaultValueForType(field?.type);

    // Actualizar tanto filterState como appliedFilters
    const newFilterState = conDependientes(filterState, { ...filterState, [fieldId]: defaultValue }, fieldId);
    const newAppliedFilters = conDependientes(appliedFilters, { ...appliedFilters, [fieldId]: defaultValue }, fieldId);

    setFilterState(newFilterState);
    setAppliedFilters(newAppliedFilters);

    // Notificar al componente padre del cambio
    onParamsChange?.(newAppliedFilters);
  };

  // Aplicar / Limpiar
  const applyFilters = () => {
    let sanitizedState = { ...filterState };

    // Aplicar sanitización si está configurada
    if (viewsConfig?.sanitizeForRole) {
      sanitizedState = viewsConfig.sanitizeForRole(sanitizedState);
    }

    setAppliedFilters({ ...sanitizedState });
    onParamsChange?.(sanitizedState);
    setOpen(false);
  };

  const removeChip = (key, valueToRemove) => {
    const field = fields.find(f => f.id === key);
    if (!field) return;

    let newAppliedFilters = { ...appliedFilters };

    if (field.type === 'multiSelect' && Array.isArray(newAppliedFilters[key])) {
      // Para multiSelect, remover el valor específico
      // Comparar considerando que puede venir como número o string
      newAppliedFilters[key] = newAppliedFilters[key].filter(v => {
        // Comparación estricta primero
        if (v === valueToRemove) return false;
        // Si no coincide, intentar comparación numérica
        const vNum = typeof v === 'number' ? v : parseInt(String(v), 10);
        const removeNum = typeof valueToRemove === 'number' ? valueToRemove : parseInt(String(valueToRemove), 10);
        if (!isNaN(vNum) && !isNaN(removeNum)) {
          return vNum !== removeNum;
        }
        return true; // Mantener si no coincide
      });
    } else if (field.type === 'singleSelect') {
      // Para singleSelect, resetear al valor por defecto
      newAppliedFilters[key] = defaults[key] ?? field.defaultValue ?? getDefaultValueForType(field.type);
    } else if (field.type === 'range' || field.type === 'dateRange') {
      // Para range/dateRange, resetear a null
      newAppliedFilters[key] = { min: null, max: null };
    } else if (field.type === 'search' || field.type === 'number') {
      // Para search y number, limpiar
      newAppliedFilters[key] = field.type === 'number' ? null : '';
    } else {
      // Para otros tipos, resetear al valor por defecto
      newAppliedFilters[key] = defaults[key] ?? field.defaultValue ?? getDefaultValueForType(field.type);
    }
    newAppliedFilters = conDependientes(appliedFilters, newAppliedFilters, key);

    setAppliedFilters(newAppliedFilters);
    setFilterState(newAppliedFilters);
    onParamsChange?.(newAppliedFilters);
  };

  const clear = () => {
    const clearedState = {};
    fields.forEach(field => {
      clearedState[field.id] = defaults[field.id] ?? field.defaultValue ?? getDefaultValueForType(field.type);
    });
    setFilterState(clearedState);
    setAppliedFilters(clearedState);
    onParamsChange?.(clearedState);
  };

  // Generar chips
  const chips = useMemo(() => {
    // Si hay un formateador personalizado, usarlo
    if (chipsFormatter) return chipsFormatter(appliedFilters, catalogs);

    // Fallback a la lógica por defecto
    const result = fields
      .map(field => {
        const value = appliedFilters[field.id];
        let isEmpty = false;
        // Para singleSelect y number, considerar vacío solo si es null o undefined
        if (field.type === 'singleSelect' || field.type === 'number') {
          isEmpty = value === null || value === undefined || value === '';
        } else if (!value) {
          isEmpty = true;
        } else if (Array.isArray(value) && value.length === 0) {
          isEmpty = true;
        } else if ((field.type === 'range' || field.type === 'dateRange') && typeof value === 'object' && value !== null && value.min === null && value.max === null) {
          isEmpty = true;
        }
        if (isEmpty) return null;

        let label = '';
        if (field.type === 'multiSelect' && Array.isArray(value)) {
          label = `${field.label}: ${value.join(', ')}`;
        } else if (field.type === 'singleSelect') {
          // Si value es un objeto, extraer el label; si no, usar el formateador o el valor directo
          let displayValue = value;
          if (value && typeof value === 'object' && value.label) {
            displayValue = value.label;
          } else if (optionFormatter[field.id]) {
            displayValue = optionFormatter[field.id](value);
          }
          label = `${field.label}: ${displayValue}`;
        } else if ((field.type === 'range' || field.type === 'dateRange') && typeof value === 'object') {
          if (value.min !== null && value.max !== null) {
            label = `${field.label}: ${value.min} - ${value.max}`;
          } else if (value.min !== null) {
            label = `${field.label}: ≥ ${value.min}`;
          } else if (value.max !== null) {
            label = `${field.label}: ≤ ${value.max}`;
          }
        } else if (field.type === 'search' && value) {
          label = `${field.label}: "${value}"`;
        } else if (field.type === 'number' && value !== null && value !== undefined && value !== '') {
          label = `${field.label}: ${value}`;
        }
        return label ? { id: field.id, label, value } : null;
      })
      .filter(Boolean);
    return result;
  }, [appliedFilters, fields, chipsFormatter, catalogs]);

  // Escala de los rangos para el formulario abierto (puede depender de lo que se está eligiendo).
  const rangesForm = typeof ranges === 'function' ? ranges(filterState) : ranges;

  // Modal
  const bodyRef = useRef(null);
  const topRef = useRef(null);
  useModalSheet(open, bodyRef, topRef);

  const modal = open && createPortal(
    <div
      className={`fb-modal fb-modal-${variant}`}
      role="dialog"
      aria-modal="true"
      aria-label="Filtros"
      onMouseDown={(e) => {
        // Solo cerrar si el clic empezó en el backdrop, no si se arrastró desde dentro
        if (e.target === e.currentTarget) {
          setOpen(false);
        }
      }}
    >
      <div className="fb-sheet" onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
        <div className="fb-sheet-header">
          <h3>Filtros</h3>
          <button className="fb-close" onClick={() => setOpen(false)} aria-label="Cerrar">
            ×
          </button>
        </div>

        <div className="fb-sheet-body" ref={bodyRef}>
          <div className="fb-body-top" ref={topRef}>
            {/* ⬇️ Aquí va SOLO lo que NO es búsqueda ni rangos (numéricos o de fecha) */}
            {fields
              .filter(field => field.type !== 'search' && field.type !== 'range' && field.type !== 'dateRange' && field.type !== 'number')
              .map(field => (
                <section key={field.id} className="fb-section">
                  <div className="fb-sec-head">
                    <h4>{field.label}</h4>
                    {filterState[field.id] &&
                      (Array.isArray(filterState[field.id]) ? filterState[field.id].length > 0 :
                        (typeof filterState[field.id] === 'object' ? (filterState[field.id].min || filterState[field.id].max) :
                          filterState[field.id])) &&
                      <button className="fb-reset" onClick={() => resetField(field.id)}>Restablecer</button>
                    }
                  </div>

                  {/* Los campos de búsqueda no se renderizan en el modal */}

                  {(field.type === 'multiSelect' || field.type === 'singleSelect') && (
                    <div className={field.useGrid ? "fb-options fb-grid" : "fb-options"}>
                      {(catalogs[field.id] || field.options || []).map((option) => {
                        // Extraer value y label del objeto option
                        const optionValue = option.value || option;
                        const optionLabel = option.label || option;

                        // Usar el formateador si está disponible, pasando el valor (no el objeto completo)
                        const formattedOption = optionFormatter[field.id]
                          ? optionFormatter[field.id](optionValue)
                          : optionLabel;

                        return (
                          <button
                            key={optionValue}
                            className={`fb-pill ${field.type === 'multiSelect'
                              ? filterState[field.id]?.includes(optionValue) ? "is-checked" : ""
                              : filterState[field.id] === optionValue ? "is-checked" : ""
                              }`}
                            aria-pressed={field.type === 'multiSelect'
                              ? filterState[field.id]?.includes(optionValue)
                              : filterState[field.id] === optionValue
                            }
                            onClick={() => toggle(field.id, optionValue)}
                          >
                            {formattedOption}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>
              ))}
          </div>

          <div className="fb-body-rest">
            {fields.filter(field => field.type === 'number').map(field => (
              <section key={field.id} className="fb-section">
                <div className="fb-sec-head">
                  <h4>{field.label}</h4>
                  {filterState[field.id] !== null && filterState[field.id] !== undefined && filterState[field.id] !== '' &&
                    <button className="fb-reset" onClick={() => resetField(field.id)}>Restablecer</button>
                  }
                </div>
                <div className="fb-number-block">
                  <input
                    type="number"
                    placeholder={field.placeholder || 'Ingrese un valor'}
                    value={filterState[field.id] ?? ''}
                    onChange={(e) => {
                      const val = e.target.value === '' ? null : Number(e.target.value);
                      setFilterState(prev => ({ ...prev, [field.id]: val }));
                    }}
                    min={field.min ?? 0}
                    max={field.max}
                    step={field.step ?? 1}
                    className="fb-number-input"
                  />
                </div>
              </section>
            ))}

            {fields.filter(field => field.type === 'range' || field.type === 'dateRange').map(field => (
              <section key={field.id} className="fb-section">
                <div className="fb-sec-head">
                  <h4>{field.label}</h4>
                  {filterState[field.id] &&
                    (filterState[field.id].min !== null || filterState[field.id].max !== null) &&
                    <button className="fb-reset" onClick={() => resetField(field.id)}>Restablecer</button>
                  }
                </div>
                <div className="fb-range-block">
                  {field.type === 'dateRange' ? (
                    <DateRangeControl
                      value={filterState[field.id] || { min: null, max: null }}
                      onChange={(range) => updateRange(field.id, range)}
                      minLimit={rangesForm[field.id]?.minLimit}
                      maxLimit={rangesForm[field.id]?.maxLimit}
                      step={rangesForm[field.id]?.step}
                      unit={rangesForm[field.id]?.unit}
                    />
                  ) : (
                    // La key remonta el control si cambia la escala con el formulario abierto (rangos que
                    // dependen de otro campo): el slider se crea con sus límites y no los actualiza solo.
                    <RangeControl
                      key={`${field.id}-${rangesForm[field.id]?.minLimit}-${rangesForm[field.id]?.maxLimit}`}
                      value={filterState[field.id] || { min: null, max: null }}
                      onChange={(range) => updateRange(field.id, range)}
                      minLimit={rangesForm[field.id]?.minLimit}
                      maxLimit={rangesForm[field.id]?.maxLimit}
                      step={rangesForm[field.id]?.step}
                      unit={rangesForm[field.id]?.unit}
                    />
                  )}
                </div>
              </section>
            ))}
          </div>
        </div>
        <div className="fb-sheet-footer is-green">
          <div className="fb-btn-group">
            <button className="fb-btn fb-btn--danger" onClick={clear}>Borrar todo</button>
            <button className="fb-btn fb-btn--primary" onClick={applyFilters}>Aplicar filtros</button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );

  return (
    <div className={`fb fb-${variant}`}>
      <div className="fb-row">
        {/* Búsqueda */}
        {searchField && (
          <div className={`fb-search ${searchFocused || filterState[searchField.id] ? "is-active" : ""}`}>
            <i className="bi bi-search" aria-hidden />
            <input
              type="search"
              placeholder={searchField.placeholder || `Buscar ${searchField.label.toLowerCase()}...`}
              value={filterState[searchField.id] || ''}
              onChange={(e) => setFilterState(prev => ({ ...prev, [searchField.id]: e.target.value }))}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              onKeyDown={(e) => e.key === "Enter" && setOpen(true)}
              aria-label="Buscar"
            />
          </div>
        )}

        {/* Botón Filtros */}
        <button className="fb-filters" onClick={() => setOpen(true)}>
          <i className="bi bi-sliders" />
          <span>Filtros</span>
          {chips.length > 0 && <span className="fb-badge">{chips.length}</span>}
        </button>

        {/* Botón Limpiar */}
        <button className="fb-filters fb-filters--clear" onClick={clear}>
          <i className="bi bi-trash" />
          <span>Limpiar</span>
        </button>

        {/* Botón Vistas */}
        {viewsConfig && (
          <FilterViewsMenu
            isInmo={viewsConfig.isInmo}
            currentDraft={filterState}
            onApply={(vf) => {
              let sanitizedState = { ...vf };
              if (viewsConfig.sanitizeForRole) {
                sanitizedState = viewsConfig.sanitizeForRole(sanitizedState);
              }
              setFilterState(sanitizedState);
              setAppliedFilters({ ...sanitizedState });
              onParamsChange?.(sanitizedState);
            }}
            variant="match-filters"
          />
        )}
      </div>

      {/* Chips */}
      {chips.length > 0 && (
        <div className="fb-chips">
          {chips.map((chip) => (
            <button
              key={`${chip.k || chip.id}-${chip.v || chip.value}`}
              className="fb-chip"
              onClick={() => removeChip(chip.k || chip.id, chip.v || chip.value)}
            >
              {chip.label}
              <i className="bi bi-x" />
            </button>
          ))}
        </div>
      )}

      {modal}
    </div>
  );
}
