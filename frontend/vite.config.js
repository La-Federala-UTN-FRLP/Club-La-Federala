import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import process from 'node:process'
import { validateHostingEnv } from './config/hosting.js'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const hosting = mode === 'hosting'
  if (hosting) validateHostingEnv(process.env)
  // Sin prefijo VITE_: solo la usa el servidor de desarrollo, no llega al bundle.
  const { API_PROXY_TARGET } = hosting ? {} : loadEnv(mode, process.cwd(), 'API_PROXY_TARGET')
  return {
    // Hosting recibe solo variables del proceso de build, sin cargar .env locales.
    ...(hosting ? { envDir: false } : {}),
    plugins: [react()],
    server: {
      // El backend autoriza el origen exacto http://localhost:5173: en otro puerto fallarían las escrituras.
      port: 5173,
      strictPort: true,
      // Mismo origen que en Firebase Hosting: el navegador solo ve /api y la cookie es propia.
      proxy: {
        '/api': {
          target: API_PROXY_TARGET || 'http://localhost:3000',
          changeOrigin: true, // cambia Host, no Origin
        },
      },
    },
  }
})
