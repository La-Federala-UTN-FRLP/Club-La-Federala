// Columnas de la tabla de usuarios. Solo datos del contrato (GET /usuarios): sin id interno, sesiones
// ni última conexión. Fecha de alta queda disponible en el selector de columnas.
// `width` es la pista de la grilla: las de texto se reparten el espacio con un mínimo legible y pesan
// más que el espaciador de TablaBase (1fr), que así queda chico.
import EstadoUsuarioBadge from "../cells/EstadoUsuarioBadge";
import EmailCelda from "../cells/EmailCelda";
import { rolLabel, fmtFecha } from "../../../../utils/usuarios";

export const usuariosTablePreset = {
  columns: [
    { id: "username", header: "Nombre", width: "minmax(150px, 2fr)", align: "center", accessor: (u) => u.username },
    { id: "email", header: "Email", width: "minmax(190px, 3fr)", align: "center", accessor: (u) => <EmailCelda email={u.email} /> },
    { id: "rol", header: "Rol", width: "110px", align: "center", accessor: (u) => rolLabel(u.role) },
    { id: "estado", header: "Estado", width: "215px", align: "center", accessor: (u) => <EstadoUsuarioBadge estado={u.estado} /> },
    { id: "inmobiliaria", header: "Inmobiliaria", width: "minmax(150px, 2fr)", align: "center", accessor: (u) => u.inmobiliaria?.nombre },
    { id: "createdAt", header: "Fecha de alta", width: "120px", align: "center", accessor: (u) => fmtFecha(u.createdAt) },
  ],
  defaultVisibleIds: ["username", "email", "rol", "estado", "inmobiliaria"],
};
