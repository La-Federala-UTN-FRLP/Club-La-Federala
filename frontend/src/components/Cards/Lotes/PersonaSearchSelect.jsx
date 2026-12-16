import { createElement, useId, useState } from "react";
import { Info } from "lucide-react";
import { useAuth } from "../../../app/providers/AuthProvider.jsx";
import usePersonaSearch from "../../../hooks/usePersonaSearch.js";

function nombrePersona(p, id) {
  return p?.razonSocial || [p?.nombre, p?.apellido].filter(Boolean).join(" ") || `Persona ${id}`;
}

function sessionKey(user) {
  return JSON.stringify([user?.id, user?.role, user?.roles, user?.inmobiliariaId]);
}

export function PersonaFormSession({ form: Form, ...props }) {
  const user = useAuth()?.user;
  return createElement(Form, { ...props, key: sessionKey(user) });
}

export default function PersonaSearchSelect({ scope, ...props }) {
  const user = useAuth()?.user;
  return <PersonaSearchField key={JSON.stringify([sessionKey(user), scope])} authenticated={Boolean(user)} {...props} />;
}

function PersonaSearchField({
  authenticated,
  label,
  value,
  selected,
  onSelect,
  excludeIds = [],
  placeholder = "Buscar por nombre, apellido o DNI",
  tooltipText = "Si no aparece en la lista, primero registrá a la persona en el módulo Personas.",
  disabled = false,
  error = null,
  noLabel = false,
}) {
  const [query, setQuery] = useState(null);
  const [picked, setPicked] = useState(null);
  const inputId = useId();
  const search = usePersonaSearch(query, authenticated && !disabled);
  const selectedId = selected?.id ?? selected?.idPersona;
  const current = String(selectedId) === String(value) ? selected
    : String(picked?.id) === String(value) ? picked
      : null;
  const displayText = value ? nombrePersona(current, value) : "";
  const results = search.results.filter((p) => {
    const id = Number(p?.id ?? p?.idPersona);
    return Number.isInteger(id) && id > 0 && (p.estado ?? "OPERATIVO") === "OPERATIVO"
      && !excludeIds.some((excluded) => String(excluded) === String(id));
  });

  const inputBlock = (
    <div
      className="propietario-search-wrapper"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setQuery(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && query !== null) {
          e.stopPropagation();
          setQuery(null);
        }
      }}
    >
      <div className="propietario-search-input-wrapper">
        <input
          id={inputId}
          className={`field-input ${error ? "is-invalid" : ""}`}
          type="text"
          placeholder={placeholder}
          aria-label={noLabel ? (label || placeholder) : undefined}
          aria-invalid={error ? true : undefined}
          value={disabled ? displayText : (query ?? displayText)}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={(e) => e.currentTarget.select()}
          disabled={disabled || !authenticated}
        />
        <svg width="18" height="18" viewBox="0 0 24 24" className="propietario-search-icon" aria-hidden="true">
          <circle cx="11" cy="11" r="7" stroke="#666" strokeWidth="2" fill="none" />
          <line x1="16.5" y1="16.5" x2="21" y2="21" stroke="#666" strokeWidth="2" />
        </svg>
        {tooltipText && (
          <span className="propietario-info-icon-inline" data-tooltip={tooltipText}>
            <Info size={16} />
          </span>
        )}
      </div>
      {query !== null && displayText && !disabled && (
        <small>Seleccionado: {displayText}</small>
      )}
      {search.canSearch && (
        <div className="propietario-dropdown">
          {search.loading && <div className="propietario-dropdown-empty" role="status">Buscando…</div>}
          {search.error && <div className="propietario-dropdown-empty" role="alert">No se pudo buscar personas.</div>}
          {!search.loading && !search.error && results.length === 0 && (
            <div className="propietario-dropdown-empty" role="status">Sin resultados</div>
          )}
          {results.map((p) => {
            const id = Number(p.id ?? p.idPersona);
            return (
              <button
                key={id}
                type="button"
                className="propietario-dropdown-item"
                onClick={() => {
                  const persona = { ...p, id };
                  if (value !== undefined) setPicked(persona);
                  onSelect?.(id, persona);
                  setQuery(null);
                }}
              >
                <div className="propietario-dropdown-item-name">{nombrePersona(p, id)}</div>
                {p.identificadorValor && (
                  <div className="propietario-dropdown-item-id">
                    {[p.identificadorTipo, p.identificadorValor].filter(Boolean).join(" ")}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  const fieldClass = `field-value p0${disabled ? " is-readonly is-locked" : ""}`;
  if (noLabel) return <div className={fieldClass}>{inputBlock}</div>;

  return (
    <div className={`field-row${error ? " hasError" : ""}`}>
      <div className="field-label"><label htmlFor={inputId}>{label}</label></div>
      <div className={fieldClass}>{inputBlock}</div>
    </div>
  );
}
