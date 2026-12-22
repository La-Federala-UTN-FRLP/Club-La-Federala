import { z } from "zod";

// Mismas reglas que el backend (usuario.validation.ts). La contraseña no existe en el alta ni en la
// edición: la elige el titular con un enlace.
// Nombre visible: el mismo en la administración y en Mi cuenta (PATCH /cuenta/perfil usa la misma regla).
export const usernameSchema = z.string().trim().min(1, "El nombre es obligatorio").max(30, "El nombre no puede exceder los 30 caracteres");

export const usuarioSchema = z
  .object({
    username: usernameSchema,
    email: z.string().trim().min(1, "El email es obligatorio").email("El email no es válido").max(100, "El email no puede exceder los 100 caracteres"),
    rol: z.enum(["ADMINISTRADOR", "GESTOR", "TECNICO", "INMOBILIARIA"], { error: "Elegí un rol" }),
    inmobiliariaId: z.string().optional(),
  })
  .refine((d) => d.rol !== "INMOBILIARIA" || !!d.inmobiliariaId, {
    path: ["inmobiliariaId"],
    message: "Elegí la inmobiliaria de la cuenta",
  });

const CAMPOS = ["username", "email", "rol", "inmobiliariaId"];

/** Valores del formulario a partir de la cuenta que devolvió el backend. */
export function formularioDeUsuario(usuario) {
  return {
    username: usuario.username,
    email: usuario.email,
    rol: usuario.role,
    inmobiliariaId: usuario.inmobiliaria ? String(usuario.inmobiliaria.id) : "",
  };
}

function normalizarCampo(campo, valor) {
  if (campo === "email") return String(valor ?? "").trim().toLowerCase();
  if (campo === "username") return String(valor ?? "").trim();
  return String(valor ?? "");
}

/**
 * Reconcilia el formulario con una versión nueva de la cuenta.
 * Un campo que el operador no tocó toma el valor del servidor. Si ambos lo cambiaron y no coinciden,
 * queda en conflicto: no se pisa en silencio lo que se estaba escribiendo.
 */
export function reconciliarEdicionUsuario(base, servidor, formulario) {
  const origen = formularioDeUsuario(base);
  const actual = formularioDeUsuario(servidor);
  const siguiente = { ...formulario };
  const conflictos = [];
  for (const campo of CAMPOS) {
    const editado = normalizarCampo(campo, formulario[campo]) !== normalizarCampo(campo, origen[campo]);
    const externo = normalizarCampo(campo, actual[campo]) !== normalizarCampo(campo, origen[campo]);
    if (!editado) siguiente[campo] = actual[campo];
    else if (externo && normalizarCampo(campo, formulario[campo]) !== normalizarCampo(campo, actual[campo])) {
      conflictos.push(campo);
    }
  }
  return { formulario: siguiente, conflictos };
}

/**
 * Marca en el formulario los errores por campo que devolvió el backend (400 VALIDATION_ERROR): los campos
 * del contrato se llaman igual que los del formulario. Devuelve si marcó alguno.
 */
export function marcarErroresDelBackend(setError, error) {
  const campos = Object.entries(error?.campos ?? {}).filter(([campo]) => CAMPOS.includes(campo));
  campos.forEach(([campo, message]) => setError(campo, { type: "server", message }));
  return campos.length > 0;
}

/** Cuerpo para POST /usuarios a partir del formulario: la inmobiliaria solo acompaña al rol INMOBILIARIA. */
export const usuarioBody = ({ username, email, rol, inmobiliariaId }) => ({
  username: username.trim(),
  email: email.trim().toLowerCase(),
  rol,
  inmobiliariaId: rol === "INMOBILIARIA" ? Number(inmobiliariaId) : null,
});

/**
 * Cuerpo para PUT /usuarios/:id: solo lo que cambió. Así un cambio concurrente de otro campo no se pisa con
 * el valor viejo, y cambiar solo el nombre no manda email, rol ni inmobiliaria (que cierran sesiones).
 * Devuelve null si no hay cambios.
 */
export function usuarioCambios(usuario, datos) {
  const nuevo = usuarioBody(datos);
  const body = {};
  if (nuevo.username !== usuario.username) body.username = nuevo.username;
  if (nuevo.email !== usuario.email) body.email = nuevo.email;
  if (nuevo.rol !== usuario.role) body.rol = nuevo.rol;
  if (nuevo.inmobiliariaId !== (usuario.inmobiliaria?.id ?? null)) body.inmobiliariaId = nuevo.inmobiliariaId;
  return Object.keys(body).length > 0 ? body : null;
}
