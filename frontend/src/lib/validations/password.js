// Política para fijar una contraseña nueva: la misma del backend (Backend/src/validations/password.validation.ts).
// El backend vuelve a validarla, y además rechaza las contraseñas de su lista de débiles, que no viaja al
// navegador. Acá solo sirve para avisar antes de gastar un intento. Si cambia allá, cambia acá.
// La contraseña se usa exacta: sin recortar ni normalizar.
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export const REQUISITOS_PASSWORD = `Entre ${PASSWORD_MIN} y ${PASSWORD_MAX} caracteres. Podés usar espacios: una frase larga es una buena opción.`;

// Caracteres Unicode (puntos de código), igual que el backend: un emoji cuenta uno, no dos.
export const largoPassword = (password) => [...password].length;

/** Primer problema de la contraseña nueva y su confirmación, o null si se puede enviar. */
export function problemaDePassword(password, confirmacion) {
  const largo = largoPassword(password);
  if (largo < PASSWORD_MIN) return `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres.`;
  if (largo > PASSWORD_MAX) return `La contraseña no puede tener más de ${PASSWORD_MAX} caracteres.`;
  if (password !== confirmacion) return "Las contraseñas no coinciden.";
  return null;
}
