// Tabla de usuarios sobre TablaBase. Las acciones dependen del estado de la cuenta y de si quien opera
// puede administrarla (ADMINISTRADOR: todas; GESTOR: TECNICO e INMOBILIARIA). Nunca hay borrado.
import { useCallback } from "react";
import { createPortal } from "react-dom";
import { Dropdown } from "react-bootstrap";
import { Eye, KeyRound, Link2, Link2Off, RotateCcw, SquarePen, UserX } from "lucide-react";
import TablaBase from "../TablaBase";
import { usuariosTablePreset } from "./presets/usuarios.table";
import { accionesDeCuenta, bloqueadaPorInmobiliaria, ENLACES } from "../../../utils/usuarios";
import "./TablaUsuarios.css";

const iconBtn = (key, variante, rotulo, Icono, onClick) => (
  <button key={key} type="button" className={`tl-icon tl-icon--${variante}`} aria-label={rotulo} data-tooltip={rotulo} onClick={onClick}>
    <Icono size={18} aria-hidden />
  </button>
);

function AccesoMenu({ usuario, acciones, onAccion }) {
  const tipo = acciones.find((a) => a === "ACTIVACION" || a === "RECUPERACION");
  return (
    <Dropdown align="end">
      <Dropdown.Toggle as="button" type="button" bsPrefix="tl-icon tl-icon--money" aria-label={`Gestionar acceso de ${usuario.username}`} data-tooltip="Gestionar acceso">
        <KeyRound size={18} aria-hidden />
      </Dropdown.Toggle>
      {/* En un portal, como "Ver asociadas" de Inmobiliarias: la celda de acciones es sticky con z-index y
          encierra lo que tenga adentro, así que las filas siguientes se pintaban encima del menú. */}
      {createPortal(
      <Dropdown.Menu className="usr-menu" popperConfig={{ strategy: "fixed" }}>
        {tipo && (
          <Dropdown.Item as="button" onClick={() => onAccion(tipo, usuario)}>
            <Link2 size={16} aria-hidden /> {ENLACES[tipo].accion}
          </Dropdown.Item>
        )}
        <Dropdown.Item as="button" onClick={() => onAccion("invalidar", usuario)}>
          <Link2Off size={16} aria-hidden /> Invalidar enlaces de acceso
        </Dropdown.Item>
      </Dropdown.Menu>,
      document.body,
      )}
    </Dropdown>
  );
}

// Las columnas no dependen de los datos: se calculan una vez.
const COLUMNAS = usuariosTablePreset.columns.map((col) => {
  if (col.id !== "inmobiliaria") return col;
  return {
    ...col,
    accessor: (u) => {
      if (!u.inmobiliaria) return null; // TablaBase muestra "—"
      if (!bloqueadaPorInmobiliaria(u)) return u.inmobiliaria.nombre;
      return (
        <span className="usr-inmo" title="La inmobiliaria está dada de baja: la cuenta no puede iniciar sesión">
          <span>{u.inmobiliaria.nombre}</span>
          <span className="usr-inmo__baja">De baja · sin acceso</span>
        </span>
      );
    },
  };
});
const anchoDe = (id) => COLUMNAS.find((c) => c.id === id)?.width ?? "160px";

export default function TablaUsuarios({ data = [], puedeAdministrar, onAccion, onNuevo, emptyMessage }) {
  const renderRowActions = useCallback((u) => {
    const acciones = accionesDeCuenta(u, {
      puedeAdministrar: puedeAdministrar(u),
      inmobiliariaDeBaja: bloqueadaPorInmobiliaria(u),
    });
    const tiene = (a) => acciones.includes(a);
    return [
      iconBtn("ver", "view", "Ver usuario", Eye, () => onAccion("ver", u)),
      tiene("editar") && iconBtn("editar", "edit", "Editar usuario", SquarePen, () => onAccion("editar", u)),
      tiene("invalidar") && <AccesoMenu key="acceso" usuario={u} acciones={acciones} onAccion={onAccion} />,
      tiene("desactivar") && iconBtn("desactivar", "delete", "Desactivar usuario", UserX, () => onAccion("desactivar", u)),
      tiene("reactivar") && iconBtn("reactivar", "reactivate", "Reactivar usuario", RotateCcw, () => onAccion("reactivar", u)),
    ].filter(Boolean);
  }, [puedeAdministrar, onAccion]);

  return (
    <div className="tabla-usuarios">
      <TablaBase
        rows={data}
        columns={COLUMNAS}
        widthFor={anchoDe}
        defaultVisibleIds={usuariosTablePreset.defaultVisibleIds}
        maxVisible={6}
        renderRowActions={renderRowActions}
        selectable={false}
        allowHorizontalScroll
        emptyMessage={emptyMessage}
        toolbarRight={onNuevo && (
          <button type="button" className="tl-btn tl-btn--soft" onClick={onNuevo}>+ Nuevo usuario</button>
        )}
      />
    </div>
  );
}
