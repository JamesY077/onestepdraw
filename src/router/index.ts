import { createRouter, createWebHistory, type RouteLocation } from 'vue-router'
import { hasActiveApiSession, invalidateExpiredApiSession } from '@/api/config'
import { rememberOpenLocation } from '@/features/auth/returnTarget'

const routes = [
  {
    // 首页已下线：首启也直接进入对话；需要账号的操作在发送时再引导登录。
    path: '/',
    redirect: '/chat',
  },
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/ApiKeySetup.vue'),
    meta: { requiresNoAuth: true },
  },
  {
    // 旧登录入口兼容。
    path: '/setup',
    redirect: (to: RouteLocation) => ({ path: '/login', query: to.query }),
  },
  {
    path: '/home',
    redirect: '/',
  },
  {
    // 登录后的主界面：Codex 式对话页。
    path: '/chat/:id?',
    name: 'ChatAgent',
    component: () => import('@/views/ChatAgent.vue'),
    meta: { openArea: true },
  },
  {
    path: '/image',
    name: 'ImageCreate',
    component: () => import('@/views/ImageCreate.vue'),
    meta: { requiresAuth: true },
  },
  {
    // 模板库独立页面：精选模板、动效模板与我的模板。Skill 专区在 /skill。
    path: '/templates',
    name: 'TemplateGallery',
    component: () => import('@/views/TemplateGallery.vue'),
    meta: { openArea: true },
  },
  {
    // 剪辑项目列表：先选项目，再进入具体项目的剪辑台。
    path: '/edit',
    name: 'ProjectList',
    component: () => import('@/views/ProjectList.vue'),
    meta: { openArea: true },
  },
  {
    // 对话式剪辑台：一个项目 = 时间轴 + 素材库 + 一段创作对话。
    path: '/edit/:id',
    name: 'EditStudio',
    component: () => import('@/views/EditStudio.vue'),
    meta: { openArea: true },
  },
  {
    path: '/projects',
    redirect: '/edit',
  },
  {
    path: '/video',
    name: 'VideoCreate',
    component: () => import('@/views/ChatCreate.vue'),
    meta: { requiresAuth: true, mediaType: 'video' },
  },
  {
    // 旧入口兼容：按 query.type 转发到图片页或视频页。
    path: '/studio',
    redirect: (to: RouteLocation) => ({
      path: to.query.type === 'video' ? '/video' : '/image',
      query: to.query,
    }),
  },
  {
    path: '/voice',
    name: 'Voice',
    component: () => import('@/views/VoiceCreate.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/model3d',
    name: 'Model3D',
    component: () => import('@/views/Model3D.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/skill',
    name: 'SkillCreate',
    component: () => import('@/views/SkillCreate.vue'),
    meta: { requiresAuth: true },
  },
  {
    path: '/canvas',
    redirect: '/image',
  },
  {
    path: '/history',
    name: 'WorkHistory',
    component: () => import('@/views/WorkHistory.vue'),
    meta: { openArea: true },
  },
  {
    path: '/settings',
    name: 'Settings',
    component: () => import('@/views/Settings.vue'),
    meta: { openArea: true },
  },
  {
    // 未匹配路径回首页。
    path: '/:pathMatch(.*)*',
    redirect: '/',
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

router.beforeEach((to, _from, next) => {
  invalidateExpiredApiSession()

  if (to.meta.requiresAuth && !hasActiveApiSession()) {
    next({ path: '/login', query: { redirect: to.fullPath, reason: 'locked' } })
    return
  }

  if (to.path === '/login' && hasActiveApiSession() && !to.query.redirect) {
    next('/chat')
    return
  }

  next()
})

router.afterEach((to) => {
  if (!to.meta.requiresAuth) rememberOpenLocation(to.fullPath)
})

export default router
