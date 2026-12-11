import router from '@/router'
import { clearApiSessionReady, getMillisecondsUntilNextChinaWeekStart, hasActiveApiSession, invalidateExpiredApiSession } from '@/api/config'
import { isOpenArea } from '@/features/auth/access'

/** 登录态按周轮换：每周一 00:00（中国时区）清一次会话并要求重新登录。 */
let weekRefreshTimer: number | null = null

function redirectToLoginIfNeeded() {
  const current = router.currentRoute.value
  if (isOpenArea(current.path)) return
  router.replace({ path: '/login', query: { redirect: current.fullPath, reason: 'expired' } })
}

function clearWeekRefreshTimer() {
  if (weekRefreshTimer !== null) {
    window.clearTimeout(weekRefreshTimer)
    weekRefreshTimer = null
  }
}

function scheduleNextWeekRefresh() {
  clearWeekRefreshTimer()

  const delay = getMillisecondsUntilNextChinaWeekStart(new Date())
  weekRefreshTimer = window.setTimeout(() => {
    clearApiSessionReady()
    if (!isOpenArea(router.currentRoute.value.path)) {
      const current = router.currentRoute.value
      void router.replace({ path: '/login', query: { redirect: current.fullPath, reason: 'expired' } })
    }
  }, delay)
}

export function enforceApiSessionGuard() {
  const wasExpired = invalidateExpiredApiSession()

  if (wasExpired || !hasActiveApiSession()) {
    clearApiSessionReady()
    redirectToLoginIfNeeded()
  }

  if (hasActiveApiSession()) {
    scheduleNextWeekRefresh()
  } else {
    clearWeekRefreshTimer()
  }
}

export function restartApiSessionGuard() {
  enforceApiSessionGuard()
}

export function stopApiSessionGuard() {
  clearWeekRefreshTimer()
}
