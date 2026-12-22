// Perfil del usuario, al pie del Sidebar: reúne Mi Cuenta y Cerrar sesión.
// Mi Cuenta lleva a la página /mi-cuenta; Cerrar sesión es el LogoutButton de D4.2, con su manejo de
// errores. Dropdown de react-bootstrap: teclado, Escape y clic afuera ya resueltos. El menú se abre a la
// derecha del ícono y crece hacia arriba; tiene el mismo aspecto que las tarjetas del Sidebar (HoverCard).
import { Dropdown } from "react-bootstrap";
import { Link } from "react-router-dom";
import LogoutButton from "./LogoutButton";
import { iniciales, rolLabel } from "../utils/usuarios";
import "./sidebar/HoverCard.css";
import "./PerfilMenu.css";

export default function PerfilMenu({ user }) {
  const nombre = user?.username || user?.email?.split("@")[0] || "Usuario";
  const inmobiliaria = user?.role === "INMOBILIARIA" ? user?.inmobiliariaNombre : null;

  return (
    <Dropdown drop="end" align="end" className="perfil">
      <Dropdown.Toggle as="button" type="button" bsPrefix="perfil__toggle sidebar-item" id="perfil-menu" aria-label={`Perfil de ${nombre}`} title={nombre}>
        <span className="perfil__avatar" aria-hidden>{iniciales(user?.username, user?.email)}</span>
      </Dropdown.Toggle>

      <Dropdown.Menu className="perfil__menu" popperConfig={{ strategy: "fixed" }}>
        <div className="perfil__identidad">
          <div className="hover-card__title perfil__nombre">{nombre}</div>
          {user?.email && <div className="perfil__email">{user.email}</div>}
          <div className="perfil__rol">{rolLabel(user?.role)}{inmobiliaria ? ` · ${inmobiliaria}` : ""}</div>
        </div>
        <hr className="hover-card__separator" />
        <div className="hover-card__list">
          <Dropdown.Item as={Link} to="/mi-cuenta" className="hover-card__item">
            <i className="bi bi-person" aria-hidden /> Mi cuenta
          </Dropdown.Item>
          <Dropdown.Item
            as={LogoutButton}
            className="hover-card__item"
            closingLabel={<><i className="bi bi-box-arrow-right" aria-hidden /> Cerrando sesión…</>}
          >
            <i className="bi bi-box-arrow-right" aria-hidden /> Cerrar sesión
          </Dropdown.Item>
        </div>
      </Dropdown.Menu>
    </Dropdown>
  );
}
