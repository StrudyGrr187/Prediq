import { Buffer } from 'buffer'
// @solana/web3.js + wallet adapters expect Buffer in the browser
Object.assign(globalThis, { Buffer })

import '@fontsource/geist-mono/400.css'
import '@fontsource/geist-mono/500.css'
import './style/app.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { VueQueryPlugin } from '@tanstack/vue-query'
import App from './App.vue'
import { router } from './router'
import { useAuthStore } from './stores/auth'

const app = createApp(App)
app.use(createPinia())
app.use(router)
app.use(VueQueryPlugin, {
  queryClientConfig: {
    defaultOptions: {
      queries: { staleTime: 30_000, retry: 1 },
    },
  },
})

useAuthStore().init()

app.mount('#app')
