import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    layout?: 'bare'
    /** Only admins see the page; everyone else gets the 404 (no hint it exists). */
    requiresAdmin?: boolean
  }
}

export const router = createRouter({
  history: createWebHistory(),
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
  routes: [
    {
      path: '/',
      name: 'dashboard',
      // Guests get the start page, signed-in users their dashboard.
      component: () => import('@/views/HomeView.vue'),
      meta: { title: 'Übersicht' },
    },
    {
      path: '/ligen',
      name: 'leagues',
      component: () => import('@/views/LeaguesView.vue'),
      meta: { title: 'Meine Ligen' },
    },
    {
      path: '/ligen/neu',
      name: 'league-create',
      component: () => import('@/views/CreateLeagueView.vue'),
      meta: { title: 'Liga erstellen', layout: 'bare' },
    },
    {
      path: '/ligen/:id',
      name: 'league-detail',
      component: () => import('@/views/LeagueDetailView.vue'),
      meta: { title: 'Liga' },
    },
    {
      path: '/join/:code',
      name: 'join',
      component: () => import('@/views/JoinView.vue'),
      meta: { title: 'Liga beitreten', layout: 'bare' },
    },
    {
      path: '/entdecken',
      name: 'discover',
      component: () => import('@/views/DiscoverView.vue'),
      meta: { title: 'Entdecken' },
    },
    {
      path: '/kasse',
      name: 'wallet',
      component: () => import('@/views/WalletView.vue'),
      meta: { title: 'Kasse' },
    },
    {
      path: '/profil',
      name: 'profile',
      component: () => import('@/views/ProfileView.vue'),
      meta: { title: 'Profil' },
    },
    {
      path: '/admin',
      name: 'admin',
      component: () => import('@/views/AdminView.vue'),
      meta: { title: 'Admin', requiresAdmin: true },
    },
    {
      path: '/auth/callback',
      name: 'auth-callback',
      component: () => import('@/views/AuthCallbackView.vue'),
      meta: { title: 'Anmeldung', layout: 'bare' },
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@/views/NotFoundView.vue'),
      meta: { title: 'Nicht gefunden' },
    },
  ],
})

router.beforeEach(async (to) => {
  if (!to.meta.requiresAdmin) return true
  const auth = useAuthStore()
  await auth.init()
  if (auth.isAdmin) return true
  // Server-side every admin RPC re-checks the role; this only hides the page.
  return {
    name: 'not-found',
    params: { pathMatch: to.path.slice(1).split('/') },
    replace: true,
  }
})

router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : null
  document.title = title ? `${title} · Prediq` : 'Prediq'
})
