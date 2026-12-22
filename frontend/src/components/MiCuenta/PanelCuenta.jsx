// Panel de una sección de Mi cuenta: título, descripción breve, una acción opcional a la derecha del título,
// el contenido y un pie con las acciones del formulario (Cancelar a la izquierda del principal).
export default function PanelCuenta({ id, titulo, descripcion, accion, pie, children }) {
  const idTitulo = `${id}-titulo`;
  return (
    <section className="mc-panel" aria-labelledby={idTitulo}>
      <header className="mc-panel__cabecera">
        <div className="mc-panel__encabezado">
          <h2 id={idTitulo} className="mc-panel__titulo">{titulo}</h2>
          {descripcion && <p className="mc-panel__descripcion">{descripcion}</p>}
        </div>
        {accion && <div className="mc-panel__accion">{accion}</div>}
      </header>
      <div className="mc-panel__cuerpo">{children}</div>
      {pie && <footer className="mc-panel__pie">{pie}</footer>}
    </section>
  );
}
