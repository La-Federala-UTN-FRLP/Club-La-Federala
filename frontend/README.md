# Frontend

Aplicación React para la gestión de **Lotes**, **Ventas**, **Inmobiliarias** y **Reservas** de los mismos.  
El foco del front es: **tablero reutilizable**, **barra de filtros reutilizable**, **autenticación/ autorización por rol (RBAC)** y **validaciones de formularios**.

---

## Testing

- **Cómo ejecutar los tests**
  1. Instalá las dependencias (`npm ci`).
  2. Corré `npm run test:preparation` para configuración de Hosting y transporte HTTP con fetch simulado, sin red.
  3. Corré `npm run lint:baseline` y `npm run build`. `lint:baseline` falla solo con errores de ESLint nuevos respecto de la deuda heredada en `eslint-baseline.json`; `npm run lint` muestra todos los hallazgos.
  4. Corré `npm test` para los tests de componentes, sesión y transporte (Vitest + Testing Library).
  5. Los PRs que tocan el frontend corren estas validaciones en GitHub Actions: ver [CI del frontend](../docs/development/ci-frontend.md).

- **Alcance de la suite de preparación**
  - Guard de build Hosting, sitio verificado, directorio estático y rewrites (`/api` y fallback SPA); no navegación real en Hosting.
  - Mismo origen, JSON, cabecera CSRF, multipart sin Content-Type manual, 401 y 403.
  - URL firmada, consultas de reportes reales, catálogo con total y exportación binaria con respuestas simuladas; no valida CORS ni servicios reales.

---

## Stack

- **React** + **React Router**
- **CSS** (estilos propios del proyecto)
- **lucide-react** (iconos)
- **dnd-kit** (drag & drop en selector de columnas)
- **ES Modules / Vite** (dev server y build)
- **Fetch API** con capa HTTP propia (mismo origen, cabecera CSRF y manejo de 401)

---

## Configuración (variables de entorno)

No hace falta ninguna. Para cambiarlas, copiar `.env.example` a `.env.local` (no versionado). No hay secretos en el frontend.

| Variable | Uso |
|---|---|
| `API_PROXY_TARGET` | Backend al que el servidor de desarrollo reenvía `/api`. Por defecto, `http://localhost:3000`. No llega al bundle. |
| `VITE_RBAC_DISABLE_UI` | `true` desactiva el gating visual por rol, solo para maquetar. No usar fuera de desarrollo. |

La URL de la API no se configura: el frontend siempre llama a `/api` en su propio origen. Si en tu `.env` quedan `VITE_API_*`, `VITE_AUTH_*` o `VITE_PROXI_TARGET`, borralas: el código ya no las lee.

### Firebase Hosting

`npm run build:hosting` genera `dist`. Este modo ignora todos los archivos `.env` y rechaza los flags legacy `VITE_REPORTES_MOCK`, `VITE_AUTH_USE_MOCK` y `VITE_RBAC_DISABLE_UI` si no están ausentes o en `false`. Reportes siempre consulta la API: su mock fue eliminado en main y no se restaura aquí. No pasar secretos con prefijo `VITE_`: se publican en el bundle.

El `firebase.json` de la raíz selecciona el sitio existente `la-federala-staging-utn`, sirve `frontend/dist`, envía `/api` y `/api/**` al servicio `federala-staging-api` de Cloud Run y después aplica el fallback a `/index.html` para BrowserRouter. El orden importa: gana el primer rewrite que coincide. C2 aprobó reutilizar ese DEFAULT_SITE y proyecto homónimo con billing Blaze existente; no se requieren apps Firebase, Analytics ni SDK para servir el frontend estático. El origen `https://la-federala-staging-utn.web.app` fue comprobado por API; `la-federala-staging-utn.firebaseapp.com` es el dominio estándar documentado, sin prueba HTTP/DNS en esta tarea. No hay `.firebaserc`. Publica solo el [CD de staging](../docs/cloud/g5/despliegue-continuo.md): no ejecutar `firebase init` ni `firebase deploy` a mano. `vite preview` no emula Firebase Hosting. El rewrite a Cloud Run [todavía no se comprobó en staging](../docs/architecture/identidad-y-acceso.md#firebase-hosting-qué-falta-comprobar).

Evidencia de la preparación original, anterior al rewrite de API: [informe T2](../docs/cloud/g4/t2-frontend.md).

---

## Estructura principal

```
src/
  app/
    providers/
      AuthProvider.jsx        # contexto de usuario/rol y sesión
  components/
    Table/
      TablaBase.jsx           # tabla genérica (paginación, selección, column picker)
    TablaLotes/              
      cells/                  # manejo de estados (ui)
        StatusBadge.jsx
        SubstatusBadge.jsx
      parts/                  # comportamiento de botones del header de una tabla
        ColumnPicker.jsx
        PageSizeDropdown.jsx
      presets/
        lotes.table.jsx       # preset de columnas de Lotes
      utils/
        formatters.jsx
        getters.js
      TablaLotes.jsx          # wrapper de Lotes sobre TablaBase
      TablaLotes.css
    FilterBar/
      controls/
        RangeControl.jsx      # manejo de filtro para definir rangos (precios, montos, etc.)
      hooks/
        useDebouncedEffect.js
        useModalSheet.js
      presets/
        lotes.preset.js       # preset de filtros de Lotes
      utils/
        chips.js              # chip para facil eliminacion de un fitro
        param.js
        role.js
      FilterBar.jsx           # FilterBar generico 
      FilterBar.css
    ...
  lib/
    api/
      lotes.js                # adapter de API de Lotes (normaliza respuestas)
      ventas.js               # idem
      inmobiliarias.js        # idem
      reservas.js             # idem
      ...
    http/
      http.js                 # capa HTTP (/api, CSRF, 401 → cierra la sesión)
    filters/
      applyLoteFilters.js     # filtros en front 
  pages/
    Dashboard.jsx             # tablero de lotes, pestaña principal
    MiCuenta.jsx              # la cuenta de la sesión: perfil, contraseña y sesiones
    ...                       # (Ventas, Inmobiliarias, Reservas, Personas, Reportes)
  components/
    Layout.jsx                # shell + rutas anidadas
    ModulePills.jsx           # accesos a módulos
    MiCuenta/                 # secciones de Mi cuenta
    Header.jsx / SidePanel.jsx ...
```

---

## Conceptos clave de la implementación

### 1) Adaptadores de API (capa de datos)
- Cada módulo expone un archivo `lib/api/<modulo>.js` que **normaliza** la forma del backend.
- Contrato estable del front: **todas** las funciones “getAll” devuelven **`{ data: [] }`**.
- Ejemplo (Lotes): el back responde `{ success:true, data:{ lotes:[], total } }` → el adapter de `lotes.js` lo transforma a `{ data: LoteUI[] }`.
- Esto evita `ifs` en componentes y facilita reusar UI entre módulos.

### 2) Tabla reutilizable
- `components/Table/TablaBase.jsx`:
  - Paginación, selección, **selección controlada** (`selected` + `onSelectedChange`), orden visual por columnas seleccionadas.
  - **ColumnPicker** con drag & drop (dnd-kit) y límite de columnas visibles por rol.
  - No sabe de “lotes/ventas”: solo recibe `rows`, `columns` y un `renderRowActions`.
- **Wrappers por módulo**: `TablaLotes.jsx` usa la tabla base y:
  - Carga su **preset de columnas** (`presets/lotes.table.jsx`).
  - Define **acciones por fila** (ver/editar/venta/eliminar/promoción), que se habilitan según permisos.
  - Muestra la **toolbar del módulo** (Ver en mapa, Limpiar selección, Agregar Lote).

### 3) Filter Bar reutilizable
- `components/FilterBar/FilterBar.jsx` es única.
- Cada módulo define su **preset** (chips/controles → claves de filtro). Ej.: `lotes.preset.js`.
- La página (Dashboard) recibe `onParamsChange` y aplica filtros **en front** con `lib/filters/applyLoteFilters.js`.  
  > Más adelante, los mismos params se enviarán al backend sin cambiar la UI.

### 4) Autenticación y Autorización (RBAC)
- **Sesión en una cookie `HttpOnly`:** JavaScript no la lee ni la guarda, y no hay nada de autenticación en `localStorage`. Al cargar, **AuthProvider** pregunta quién es con `/auth/me` y expone el usuario (con su rol) a la UI.
- **Todo pedido a la API pasa por `lib/http/http.js`**, que agrega la cabecera CSRF a las escrituras. Un `401` cierra la sesión local y lleva a `/login`; un `403` no. Solo decide el status, no el texto del body.
- Las consultas que no nacen de una acción del usuario llevan `{ passive: true }`, para no mantener viva la sesión de alguien que se fue.
- Detalle: [identidad-y-acceso.md](../docs/architecture/identidad-y-acceso.md#implementado-en-d42b-frontend-y-mismo-origen).
- La autorización real la hace el backend: la UI solo oculta lo que el rol no puede usar.
- **RBAC en UI**: helpers en `lib/auth/rbac.ui` gobiernan:
  - qué **acciones** por fila se muestran,
  - qué **columnas** aparecen por rol (plantillas en el preset),
  - qué **estados** se listan (ocultamos “NO_DISPONIBLE” a ciertos perfiles, etc).
- Lógica visible hoy:  
  - Solo **admin** ve “+ Agregar Lote”.  
  - Acciones (👁️ ver, ✏️ editar, 💲 venta, 🗑️ eliminar, % promos) aparecen/ se ocultan por rol.
- **Rutas protegidas**: la UI ya restringe acciones.

### 5) Validaciones de formularios
- Los formularios de gestión (crear/editar lote, etc.) muestran **errores por campo** y bloquean envío inválido.
- Las validaciones son **controladas en React** (reglas por campo y feedback en tiempo real) + verificación del lado del backend.

---

## Flujo actual (Lotes)

1. **Carga**: `getAllLotes()` (adapter) → `{ data: LoteUI[] }`.  
2. **Dashboard**: mantiene `params` de filtros y el array de lotes.  
3. **FilterBar (preset de lotes)** emite cambios de filtros → se **filtra en front**.  
4. **TablaLotes** recibe `rows` filtradas y maneja **selección controlada**:
   - “Ver en mapa (futuro) (N)” muestra el contador real de seleccionados para poder verlos en el mapa.
   - “Limpiar selección” desmarca los checkboxes de la grilla.
5. **Acciones** por fila se rigen por **permisos** del rol.

La misma estructura se replica para **Ventas / Inmobiliarias / Reservas / Personas** cambiando **solo** el adapter de API, el **preset de columnas** y el **preset de filtros**.

---
