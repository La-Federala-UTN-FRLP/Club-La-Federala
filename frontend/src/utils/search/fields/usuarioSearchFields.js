// Campos buscables de una cuenta: nombre visible y email.
export const getUsuarioSearchFields = (usuario) => (usuario ? [usuario.username, usuario.email] : []);
