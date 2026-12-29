import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const root = fileURLToPath(new URL('..', import.meta.url))

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@store': `${root}/store.json`,
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    fs: { allow: [root] },
    proxy: { '/api': 'http://localhost:8000', '/media': 'http://localhost:8000' },
  },
  // نسخة المعاينة: كل شي مدموج حتى تنفتح من ملف واحد.
  build: mode === 'demo' ? { outDir: 'dist-demo', assetsInlineLimit: 10_000_000 } : {},
}))
