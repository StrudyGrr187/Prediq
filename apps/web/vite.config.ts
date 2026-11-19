import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const browserBuffer = require.resolve('buffer/index.js')

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      buffer: browserBuffer,
    },
  },
  optimizeDeps: {
    include: ['buffer'],
  },
  define: {
    // @solana/web3.js expects a node-ish global
    global: 'globalThis',
  },
})
