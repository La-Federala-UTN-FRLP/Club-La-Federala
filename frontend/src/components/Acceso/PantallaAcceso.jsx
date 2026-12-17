// Marco de las pantallas públicas de acceso: Login, activar y recuperar. Foto del Club, logo y tarjeta
// translúcida; cada pantalla pone su título y su contenido.
import { Card } from "react-bootstrap";
import BG_IMAGE from "../../assets/La-Federala-Club-de-Campo-Lobos-Home-11.jpg";
import LOGO_IMAGE from "../../assets/logoCompleto.png";
import "./PantallaAcceso.css";

export default function PantallaAcceso({ titulo, children }) {
  return (
    <div className="lf-login" style={{ backgroundImage: `url(${BG_IMAGE})` }}>
      <div className="lf-scrim" />

      <main className="d-flex justify-content-center align-items-center" style={{ minHeight: "100vh" }}>
        <Card className="lf-card shadow-lg">
          <Card.Body className="p-4 p-md-4">
            <header className="text-center mb-2">
              <img src={LOGO_IMAGE} alt="La Federala" className="lf-logo" />
            </header>
            <h1 className="lf-title mb-3">{titulo}</h1>
            {children}
          </Card.Body>
        </Card>
      </main>
    </div>
  );
}
