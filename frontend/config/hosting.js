// Guard del build de Firebase Hosting. La API no se configura: es /api, en el mismo origen
// (rewrite de firebase.json hacia Cloud Run).
export function validateHostingEnv(env) {
  for (const flag of ["VITE_REPORTES_MOCK", "VITE_AUTH_USE_MOCK", "VITE_RBAC_DISABLE_UI"]) {
    if (env[flag] && env[flag] !== "false") {
      throw new Error(`Hosting requiere ${flag} ausente o false.`);
    }
  }
}
