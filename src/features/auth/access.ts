import { hasActiveApiSession } from '@/api/config'
import { findErrorCode } from '@/features/errors/codes'
import { isDirectMediaEditRequest } from '@/features/agent/conversationRouting'
import { confirmDialog } from '@/features/ui/dialog'
import { useLocalAgentStore } from '@/stores/localAgentStore'

/**
 * 登录门禁。
 *
 * 未登录时仍然开放：对话、剪辑、模板库、设置。
 * 需要登录：Skill、图片、视频、配音、3D；以及在对话里触发图片/视频生成、
 * 或使用项目内置的 Stepframe Agent。
 *
 * 本机 CLI Agent 不依赖账号，未登录也可以继续处理普通对话与动效工程。
 */

export const OPEN_AREA_PREFIXES = ['/chat', '/edit', '/templates', '/settings'] as const
export const LOCKED_AREA_PREFIXES = ['/skill', '/image', '/video', '/voice', '/model3d'] as const

export type AuthGateReason = 'agent' | 'media' | 'locked' | 'expired'

export function isOpenArea(path: string): boolean {
  if (path === '/' || path === '/login' || path === '/setup') return true
  return OPEN_AREA_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

export function isLockedArea(path: string): boolean {
  return LOCKED_AREA_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

/** 登录页只接受固定格式的账号 Key；真正的可用性仍交给服务端验证。 */
export const API_KEY_PATTERN = /^QC-[0-9a-fA-F]{32}-[0-9a-fA-F]{32}$/

export function normalizeApiKeyInput(value: string): string {
  return value.replace(/\s+/g, '').trim()
}

export function isValidApiKeyFormat(value: string): boolean {
  return API_KEY_PATTERN.test(normalizeApiKeyInput(value))
}

export function isAuthenticated(): boolean {
  return hasActiveApiSession()
}

/** 当前是否会把任务交给项目内置 Stepframe Agent。 */
export function usesStepframeAgent(): boolean {
  return !useLocalAgentStore().isLocalEngine
}

export type SendAccess = 'ok' | 'media-locked' | 'agent-login'

const MEDIA_NOUN = /(图片|图像|插画|海报|封面|配图|照片|画面|出图|生图|视频|短片|影片|广告片|成片|镜头|分镜|动画)/i
const MEDIA_ACTION = /(生成|画一|画个|画张|绘制|制作|做一|做支|做条|来一|来张|出一|拍一|拍支|拍条|渲染|输出|重绘|改图|改视频|修图|扩图|抠图|换成|重做|再做|剪辑|合成)/i
const EXPLICIT_GENERATION = /(生成图片|生成视频|出图|生图|图片生成|视频生成|文生图|图生图|文生视频|图生视频|改图|重绘|扩图|抠图)/i

export interface MediaIntentInput {
  content: string
  attachments?: Array<{ kind: string; url?: string }>
  creativeEngine?: 'aigc' | 'animation'
}

/**
 * 判断这条消息是否可能触发图片/视频生成。
 * 动效模式下只拦明确的图片/视频生成，避免把「改镜头代码」误判为付费生成。
 */
export function hasMediaGenerationIntent(input: MediaIntentInput): boolean {
  const text = input.content.trim()
  const hasMediaAttachment = (input.attachments || []).some(
    (item) => (item.kind === 'image' || item.kind === 'video') && !!item.url,
  )

  if (hasMediaAttachment && isDirectMediaEditRequest(text)) return true
  if (!text) return false
  if (EXPLICIT_GENERATION.test(text)) return true
  if (input.creativeEngine === 'animation') return false
  return MEDIA_NOUN.test(text) && MEDIA_ACTION.test(text)
}

/** 发送前统一判定；返回 media-locked 时调用方弹出报错码并阻止发送。 */
export function checkSendAccess(input: MediaIntentInput): SendAccess {
  if (isAuthenticated()) return 'ok'
  if (hasMediaGenerationIntent(input)) return 'media-locked'
  if (usesStepframeAgent()) return 'agent-login'
  return 'ok'
}

export function openLoginPage(reason: AuthGateReason, redirect?: string): void {
  const query: Record<string, string> = { reason }
  if (redirect && redirect.startsWith('/') && !redirect.startsWith('/login')) {
    query.redirect = redirect
  }
  void import('@/router').then(({ default: router }) => {
    void router.push({ path: '/login', query })
  })
}

/** 未登录时尝试图片/视频生成：展示报错码，并允许一键去登录。 */
export async function promptMediaLocked(): Promise<boolean> {
  const entry = findErrorCode('AUTH_MEDIA_LOCKED')
  return confirmDialog({
    title: entry?.title || '需要登录',
    message: '这条需求可能会调用图片或视频生成。未登录时不会发起任何生成任务。',
    code: entry?.code,
    solution: entry?.solution,
    confirmText: '去登录',
    cancelText: '继续聊天',
  })
}
