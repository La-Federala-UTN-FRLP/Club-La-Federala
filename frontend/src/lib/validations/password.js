// Política para fijar una contraseña nueva: la misma del backend (Backend/src/validations/password.validation.ts).
// El backend vuelve a validarla, y además rechaza las contraseñas de su lista de débiles, que no viaja al
// navegador. Acá solo sirve para avisar antes de gastar un intento. Si cambia allá, cambia acá.
// La contraseña se usa exacta: sin recortar ni normalizar.
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export const REQUISITOS_PASSWORD = `Entre ${PASSWORD_MIN} y ${PASSWORD_MAX} caracteres. Podés usar espacios: una frase larga es una buena opción.`;

// Caracteres Unicode (puntos de código), igual que el backend: un emoji cuenta uno, no dos.
export const largoPassword = (password) => [...password].length;

function problemaDeLargo(password) {
  const largo = largoPassword(password);
  if (largo < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (largo > PASSWORD_MAX) return `La contraseña no puede tener más de ${PASSWORD_MAX} caracteres.`;
  return null;
}

const NO_COINCIDEN = "Las contraseñas no coinciden.";

/** Primer problema de la contraseña nueva y su confirmación, o null si se puede enviar. */
export function problemaDePassword(password, confirmacion) {
  return problemaDeLargo(password) ?? (password !== confirmacion ? NO_COINCIDEN : null);
}

/**
 * Problemas del cambio de la propia contraseña, por campo: { passwordActual?, passwordNueva?, confirmacion? }.
 * Vacío si se puede enviar. La actual no pasa por la política (pudo fijarse con otra), solo tiene que estar.
 * Que la nueva sea distinta de la actual también lo controla el backend, con el mismo texto: acá se compara
 * lo que la persona escribió, sin consultar nada.
 */
export function problemasDeCambio({ passwordActual, passwordNueva, confirmacion }) {
  const problemas = {};
  if (!passwordActual) problemas.passwordActual = "Ingresá tu contraseña actual.";
  const nueva = problemaDeLargo(passwordNueva)
    ?? (passwordActual && passwordNueva === passwordActual ? "La contraseña nueva tiene que ser distinta de la actual." : null);
  if (nueva) problemas.passwordNueva = nueva;
  if (confirmacion !== passwordNueva) problemas.confirmacion = NO_COINCIDEN;
  return problemas;
}
