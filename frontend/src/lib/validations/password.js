// Política para fijar una contraseña nueva: la misma del backend (Backend/src/validations/password.validation.ts),
// que es TRANSITORIA hasta acordarla con el Club (docs/architecture/identidad-y-acceso.md). El backend vuelve
// a validarla; acá solo sirve para avisar antes de gastar un intento. Si cambia allá, cambia acá.
// La contraseña se usa exacta: sin recortar ni normalizar.
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 128;

export const REQUISITOS_PASSWORD = `Entre ${PASSWORD_MIN} y ${PASSWORD_MAX} caracteres.`;

/** Primer problema de la contraseña nueva y su confirmación, o null si se puede enviar. */
export function problemaDePassword(password, confirmacion) {
  if (password.length < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (password.length > PASSWORD_MAX) return `La contraseña no puede tener más de ${PASSWORD_MAX} caracteres.`;
  if (password !== confirmacion) return "Las contraseñas no coinciden.";
  return null;
}
