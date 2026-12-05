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
  build: {
    rollupOptions: {
      output: {
        // All third-party code (and Rollup's virtual helpers) in ONE chunk. Split
        // across several, CJS packages such as buffer/base64-js/bn.js imported
        // each other in a chunk cycle: whichever chunk ran second saw
        // uninitialised exports and the production build crashed on load
        // ("Cannot set properties of undefined (setting 'byteLength')").
        // The dev server never shows this — always smoke-test `vite build`.
        manualChunks(id) {
          if (id.includes('node_modules') || id.startsWith('\0')) return 'vendor'
        },
      },
    },
  },
})
