# Arquitectura frontend

El frontend utiliza React, Vite, React Router, Bootstrap y CSS propio. `src/main.jsx` monta `BrowserRouter`, `AuthProvider` y `ToastProvider`; `src/App.jsx` declara rutas públicas, protegidas y por permiso.

## Organización

- `src/assets`: recursos estáticos.
- `src/app`: providers y guards de rutas.
- `src/components`: UI reutilizable (tablas, filtros, tarjetas, mapa y layout).
- `src/pages`: pantallas asociadas a rutas.
- `src/lib`: API clients, HTTP, autenticación, validaciones y constantes.
- `src/hooks` y `src/utils`: lógica transversal sin responsabilidad visual.
- `src/App.jsx`: composición de rutas; `src/main.jsx`: bootstrap global.

## Layout y navegación

`components/Layout.jsx` es el shell de rutas privadas. React Router aplica `ProtectedRoute` y `RequireRole`. Los adaptadores de `lib/api/` normalizan respuestas para que los componentes no dependan directamente del contrato HTTP.

Mi cuenta (`pages/MiCuenta.jsx`, con sus secciones en `components/MiCuenta/` y el adapter `lib/api/cuenta.js`) es la página de la cuenta propia para los cuatro roles. Se llega desde el menú de perfil del Sidebar. Detalle en [identidad-y-acceso.md](identidad-y-acceso.md#implementado-en-d43c-frontend-mi-cuenta).

## Sesión y transporte

`lib/http/http.js` es el único camino hacia la API: rutas relativas (`/api`), mismo origen y cabecera CSRF en cada escritura. La credencial es una cookie `HttpOnly`, así que el código no la lee ni la guarda.

- `lib/auth/session.js`: identifica la sesión local vigente, para descartar respuestas de una anterior. No contiene credenciales.
- `lib/auth/api.js`: login, logout, `/auth/me` y sus mensajes de error.
- `lib/auth/activity.js`: señal de actividad durante el trabajo sin solicitudes.
- `app/providers/AuthProvider.jsx`: estado de la sesión, coordinación entre pestañas y remontaje al cambiar de cuenta. `profileChanged()` y `passwordChanged()` son para Mi cuenta: el nombre nuevo se relee sin remontar, y un cambio de contraseña cierra la sesión local sin pedir logout.
- `ProtectedRoute` espera la comprobación antes de decidir. Sin sesión lleva a `/login`; si no se pudo comprobar, ofrece reintentar. `RequireRole` lleva a `/403`.

Un `401` cierra la sesión local; un `403`, nunca. Las solicitudes a Cloud Storage con URL firmada no pasan por `http.js`, así que su `401` o `403` no afecta la sesión. Comportamiento y límites: [identidad-y-acceso.md](identidad-y-acceso.md#implementado-en-d42b-frontend-y-mismo-origen).

## Criterio

Una página orquesta; un componente resuelve UI reutilizable; un hook o utilidad encapsula lógica no visual. Evitar archivos que mezclen layout, navegación, lógica de negocio, estado y páginas completas.

## Transferencias de documentos

El visor pide una URL firmada al seleccionar un archivo. La usa para descargar el binario como Blob y presenta una URL local de objeto. Tras la descarga el visor consume el Blob, incluso si la firma original vence. Cambiar de documento o cerrar el visor cancela la solicitud pendiente y libera la URL local. La acción Descargar pide otra firma con la autorización de la sesión vigente y abre el enlace directo.

Mapa, ficha de lote y editor guardan los identificadores de las imágenes. Cada imagen documental solicita la firma al mostrarse y usa un elemento `img` con transferencia directa. Si falla cerca del vencimiento, intenta una sola emisión adicional para esa vista. Se descartan resultados de una sesión anterior o de una imagen desmontada. Ni el visor ni las imágenes envían la cookie de sesión o cabeceras propias a almacenamiento.
