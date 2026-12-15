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

## Criterio

Una página orquesta; un componente resuelve UI reutilizable; un hook o utilidad encapsula lógica no visual. Evitar archivos que mezclen layout, navegación, lógica de negocio, estado y páginas completas.

## Transferencias de documentos

El visor pide una URL firmada al seleccionar un archivo. La usa para descargar el binario como Blob y presenta una URL local de objeto. Tras la descarga el visor consume el Blob, incluso si la firma original vence. Cambiar de documento o cerrar el visor cancela la solicitud pendiente y libera la URL local. La acción Descargar pide otra firma con la autorización de la sesión vigente y abre el enlace directo.

Mapa, ficha de lote y editor guardan los identificadores de las imágenes. Cada imagen documental solicita la firma al mostrarse y usa un elemento `img` con transferencia directa. Si falla cerca del vencimiento, intenta una sola emisión adicional para esa vista. Se descartan resultados de una sesión anterior o de una imagen desmontada. Ni el visor ni las imágenes envían el JWT a almacenamiento.
