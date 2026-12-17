// Campos de alta y edición de una cuenta, con el layout de las cards (field-row) en una columna.
// Rol e inmobiliaria usan el NiceSelect global. Sin contraseña ni estado.
import { Controller } from "react-hook-form";
import NiceSelect from "../../Base/NiceSelect.jsx";
import { rolLabel } from "../../../utils/usuarios";

function Campo({ label, error, htmlFor, children }) {
  return (
    <div className={`fieldRow ${error ? "hasError" : ""}`}>
      <div className="field-row">
        <label className="field-label" htmlFor={htmlFor}>{label}</label>
        <div className="field-value p0">{children}</div>
      </div>
      {error && <div className="fieldError" id={`${htmlFor}-error`}>{error.message}</div>}
    </div>
  );
}

/**
 * @param control   control de react-hook-form (selects)
 * @param register  register de react-hook-form (inputs)
 * @param errors    formState.errors
 * @param rol       rol elegido (watch): la inmobiliaria solo aparece para INMOBILIARIA
 * @param roles     roles que quien opera puede asignar
 * @param inmobiliarias opciones [{ id, nombre, estado }]: las de baja aparecen deshabilitadas
 */
export default function UsuarioCampos({ control, register, errors, rol, roles, inmobiliarias, idPrefix = "usr" }) {
  const aria = (campo) => ({
    "aria-invalid": errors[campo] ? true : undefined,
    "aria-describedby": errors[campo] ? `${idPrefix}-${campo}-error` : undefined,
  });

  const select = (campo, placeholder, options) => (
    <Controller
      name={campo}
      control={control}
      render={({ field }) => (
        <NiceSelect
          id={`${idPrefix}-${campo}`}
          ariaProps={aria(campo)}
          value={field.value ?? ""}
          options={options}
          placeholder={placeholder}
          onChange={(v) => { field.onChange(String(v)); field.onBlur(); }}
          usePortal
        />
      )}
    />
  );

  return (
    <div className="venta-col usr-form" style={{ ["--sale-label-w"]: "140px" }}>
      <Campo label="Nombre" error={errors.username} htmlFor={`${idPrefix}-username`}>
        <input id={`${idPrefix}-username`} className="field-input" placeholder="Nombre visible" maxLength={30} autoComplete="off" {...aria("username")} {...register("username")} />
      </Campo>
      <Campo label="Email" error={errors.email} htmlFor={`${idPrefix}-email`}>
        <input id={`${idPrefix}-email`} className="field-input" type="email" placeholder="nombre@dominio.com" autoComplete="off" {...aria("email")} {...register("email")} />
      </Campo>
      <Campo label="Rol" error={errors.rol} htmlFor={`${idPrefix}-rol`}>
        {select("rol", "Elegí un rol", roles.map((r) => ({ value: r, label: rolLabel(r) })))}
      </Campo>
      {rol === "INMOBILIARIA" && (
        <Campo label="Inmobiliaria" error={errors.inmobiliariaId} htmlFor={`${idPrefix}-inmobiliariaId`}>
          {select("inmobiliariaId", "Elegí la inmobiliaria", inmobiliarias.map((i) => ({
            value: String(i.id),
            label: i.estado === "ELIMINADO" ? `${i.nombre} (de baja)` : i.nombre,
            disabled: i.estado === "ELIMINADO",
          })))}
        </Campo>
      )}
    </div>
  );
}
