// Campo de monto con su moneda pactada (AI-067): ARS o USD, sin conversiones.
// - Con `onMonedaChange` la moneda se elige en el mismo campo (selector chico a la derecha, donde antes
//   estaba el rótulo fijo "USD"). Quien lo usa decide qué hacer con el número al cambiarla: las cards
//   lo vacían para pedir el importe acordado en la nueva moneda, nunca lo reinterpretan.
// - Sin `onMonedaChange` la moneda es heredada (reserva → venta, venta → plan) y se muestra como rótulo.
export const MONEDAS = ["USD", "ARS"];

export default function MontoMonedaInput({
  value,
  onChange,
  moneda,
  onMonedaChange,
  invalid = false,
  disabled = false,
  ariaLabel = "Monto",
  placeholder,
}) {
  const editable = typeof onMonedaChange === "function" && !disabled;
  return (
    <div className="field-value p0 venta-monto-wrapper">
      <input
        className={`field-input ${invalid ? "is-invalid" : ""}`}
        type="number"
        min="0"
        step="0.01"
        inputMode="decimal"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        style={{ paddingRight: editable ? 76 : 50 }}
      />
      {editable ? (
        <select
          className="venta-monto-currency-select"
          aria-label="Moneda"
          value={moneda}
          onChange={(e) => onMonedaChange(e.target.value)}
        >
          {MONEDAS.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      ) : (
        <span className="venta-monto-currency" title="Moneda pactada">{moneda}</span>
      )}
    </div>
  );
}
