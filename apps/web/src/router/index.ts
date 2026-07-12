import { createRouter, createWebHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'dashboard',
      component: () => import('@/views/DashboardView.vue'),
      meta: { title: 'Übersicht' },
    },
    {
      path: '/ligen',
      name: 'leagues',
      component: () => import('@/views/LeaguesView.vue'),
      meta: { title: 'Meine Ligen' },
    },
    {
      path: '/entdecken',
      name: 'discover',
      component: () => import('@/views/DiscoverView.vue'),
      meta: { title: 'Entdecken' },
    },
    {
      path: '/profil',
      name: 'profile',
      component: () => import('@/views/ProfileView.vue'),
      meta: { title: 'Profil' },
    },
  ],
})

router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : null
  document.title = title ? `${title} · Prediq` : 'Prediq'
})
