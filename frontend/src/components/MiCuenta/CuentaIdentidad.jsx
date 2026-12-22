// Cabecera de Mi cuenta: quién es la cuenta de la sesión. Solo muestra; editar el nombre es de "Mi perfil".
import { iniciales, rolLabel } from "../../utils/usuarios";

export default function CuentaIdentidad({ usuario }) {
  const inmobiliaria = usuario.role === "INMOBILIARIA" ? usuario.inmobiliariaNombre : null;
  return (
    <section className="mc-identidad" aria-label="Tu cuenta">
      <span className="mc-identidad__avatar" aria-hidden>{iniciales(usuario.username, usuario.email)}</span>
      <div className="mc-identidad__datos">
        <p className="mc-identidad__nombre">{usuario.username}</p>
        <p className="mc-identidad__email">{usuario.email}</p>
        <p className="mc-identidad__rol">
          {rolLabel(usuario.role)}
          {inmobiliaria && <span className="mc-identidad__inmobiliaria"> · {inmobiliaria}</span>}
        </p>
      </div>
    </section>
  );
}
