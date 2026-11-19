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
        manualChunks(id) {
          if (
            id.includes('node_modules/@wallet-standard/') ||
            id.includes('node_modules/@solana/wallet-adapter-')
          ) {
            return 'wallet'
          }
          if (id.includes('node_modules/@solana/') || id.includes('node_modules/@coral-xyz/')) {
            return 'solana'
          }
          if (id.includes('node_modules/@supabase/')) return 'supabase'
          if (id.includes('node_modules/@tanstack/')) return 'query'
          if (id.includes('node_modules/motion-v/')) return 'motion'
          if (id.includes('node_modules/')) return 'vendor'
        },
      },
    },
  },
})
