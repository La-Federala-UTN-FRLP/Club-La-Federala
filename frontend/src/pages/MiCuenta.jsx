// Mi cuenta (D4.3C): la cuenta de la sesión — perfil, contraseña y sesiones abiertas. Esta página solo compone
// y navega entre secciones; cada sección maneja su formulario y sus estados.
//
// Las operaciones son las de lib/api/cuenta; la identidad y sus cambios, los de AuthProvider. La sección activa
// va en ?seccion= para poder enlazarla.
import { useCallback, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Tab, Tabs } from "react-bootstrap";
import { KeyRound, MonitorSmartphone, UserRound } from "lucide-react";
import { useAuth } from "../app/providers/AuthProvider";
import {
  actualizarPerfil,
  cambiarPassword,
  listarSesiones,
  revocarOtrasSesiones,
  revocarSesion,
} from "../lib/api/cuenta";
import CuentaIdentidad from "../components/MiCuenta/CuentaIdentidad";
import CuentaPerfil from "../components/MiCuenta/CuentaPerfil";
import CuentaSeguridad from "../components/MiCuenta/CuentaSeguridad";
import CuentaSesiones from "../components/MiCuenta/CuentaSesiones";
import "../components/Cards/Base/cards.css";
import "../components/MiCuenta/mi-cuenta.css";

const SECCIONES = ["perfil", "seguridad", "sesiones"];

const titulo = (Icono, texto) => (
  <span className="mi-cuenta__pestana"><Icono aria-hidden />{texto}</span>
);

export default function MiCuenta() {
  const { user, refresh, profileChanged, passwordChanged } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  // La sección activa es estado de la página y la URL solo la refleja. React Router aplica la navegación en una
  // transición: si la pestaña activa saliera de la URL, cambiaría un render más tarde y las flechas del teclado
  // perderían el foco (las pestañas lo mueven a la activa en el render siguiente a la tecla).
  const [seccion, setSeccion] = useState(() => {
    const pedida = searchParams.get("seccion");
    return SECCIONES.includes(pedida) ? pedida : "perfil";
  });

  // Después de un cambio de contraseña sin respuesta: si /auth/me ya no reconoce la sesión, el login lo explica
  // sin afirmar que la contraseña cambió.
  const verificarSesion = useCallback(() => refresh({ motivoSiCerrada: "password-uncertain" }), [refresh]);

  const elegir = (key) => {
    setSeccion(key);
    const next = new URLSearchParams(searchParams);
    if (key === "perfil") next.delete("seccion");
    else next.set("seccion", key);
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="mi-cuenta">
      <div className="mi-cuenta__contenido">
        <header className="mi-cuenta__encabezado">
          <p className="mi-cuenta__ruta"><Link to="/">Inicio</Link> / Mi cuenta</p>
          <h1 className="mi-cuenta__titulo">Mi cuenta</h1>
        </header>

        <CuentaIdentidad usuario={user} />

        {/* mountOnEnter: las sesiones se piden recién al abrir su pestaña. Una vez montada, cada sección
            conserva lo que se estaba escribiendo al cambiar de pestaña. */}
        <Tabs id="mi-cuenta-secciones" activeKey={seccion} onSelect={elegir} className="mi-cuenta__pestanas" mountOnEnter>
          <Tab eventKey="perfil" title={titulo(UserRound, "Mi perfil")}>
            <CuentaPerfil usuario={user} actualizarPerfil={actualizarPerfil} onActualizado={profileChanged} />
          </Tab>
          <Tab eventKey="seguridad" title={titulo(KeyRound, "Seguridad")}>
            <CuentaSeguridad cambiarPassword={cambiarPassword} verificarSesion={verificarSesion} onCambiada={passwordChanged} />
          </Tab>
          <Tab eventKey="sesiones" title={titulo(MonitorSmartphone, "Sesiones")}>
            <CuentaSesiones
              listarSesiones={listarSesiones}
              revocarSesion={revocarSesion}
              revocarOtrasSesiones={revocarOtrasSesiones}
            />
          </Tab>
        </Tabs>
      </div>
    </div>
  );
}
