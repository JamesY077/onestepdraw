/**
 * 登录页「暂不登录」的返回目标。
 *
 * 未登录时只允许回到开放区域（对话、剪辑、模板库、设置、生成历史）；
 * 被门禁拦截的页面（图片、视频、配音、3D 等）不能再送回登录页，否则会循环。
 */

const OPEN_RETURN_PREFIXES = ['/chat', '/edit', '/templates', '/settings', '/history'] as const
const LAST_OPEN_KEY = 'stepframe.auth.last-open-location'

function stripToLocalPath(value: unknown): string {
  if (typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw) return ''
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
  try {
    if (raw.startsWith('/') && !raw.startsWith('//')) {
      const url = new URL(raw, origin)
      return `${url.pathname}${url.search}${url.hash}`
    }
    if (/^https?:\/\//i.test(raw)) {
      const url = new URL(raw)
      if (url.origin !== origin) return ''
      return `${url.pathname}${url.search}${url.hash}`
    }
  } catch {
    return ''
  }
  return ''
}

export function toOpenReturnLocation(value: unknown): string {
  const local = stripToLocalPath(value)
  if (!local) return ''
  const pathname = local.split(/[?#]/, 1)[0]
  if (pathname === '/' || pathname === '/login' || pathname === '/setup') return ''
  const open = OPEN_RETURN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
  return open ? local : ''
}

/** 每次进入开放页面时记住路径，用于兜底返回。 */
export function rememberOpenLocation(fullPath: string): void {
  const target = toOpenReturnLocation(fullPath)
  if (!target) return
  try {
    window.sessionStorage.setItem(LAST_OPEN_KEY, target)
  } catch {
    // 隐私模式等场景写不进 sessionStorage 时忽略，仍可用 redirect / 兜底 /chat。
  }
}

export function resolveLoginCancelTarget(options: {
  redirect?: unknown
  historyBack?: unknown
}): string {
  const redirect = toOpenReturnLocation(options.redirect)
  if (redirect) return redirect
  const historyBack = toOpenReturnLocation(options.historyBack)
  if (historyBack) return historyBack
  try {
    const remembered = toOpenReturnLocation(window.sessionStorage.getItem(LAST_OPEN_KEY))
    if (remembered) return remembered
  } catch {
    // ignore
  }
  return '/chat'
}
