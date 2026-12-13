import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import { specApiPlugin } from './server/specApiPlugin'

// La API local (/api/spec) corre dentro del dev server de Vite: ver server/specApiPlugin.ts.
export default defineConfig({
  plugins: [react(), tailwindcss(), specApiPlugin()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
})
