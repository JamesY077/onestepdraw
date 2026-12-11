import { alertDialog } from '@/features/ui/dialog'
import { findErrorCode, resolveErrorCode, type ErrorCodeEntry } from '@/features/errors/codes'

export class AppError extends Error {
  title: string
  code?: string

  constructor(message: string, options?: { title?: string; code?: string }) {
    super(message)
    this.name = 'AppError'
    this.title = options?.title || '提示'
    this.code = options?.code
  }
}

export interface ErrorPresentation {
  title: string
  message: string
  code: string
  solution: string
  entry: ErrorCodeEntry
}

/** 统一把错误整理成可展示的「标题 + 文案 + 报错码 + 初步解决方法」。 */
export function buildErrorPresentation(
  error: unknown,
  fallback = '操作失败，请稍后重试。',
  overrideCode?: string,
): ErrorPresentation {
  const entry = (overrideCode && findErrorCode(overrideCode)) || resolveErrorCode(error)
  const message = normalizeErrorMessage(error, fallback)
  const explicitCode = error instanceof AppError && !!error.code
  const meaningful = entry.slug !== 'UNKNOWN' || explicitCode

  return {
    title: error instanceof AppError ? error.title : '提示',
    message: message || fallback,
    code: meaningful ? entry.code : '',
    solution: meaningful ? entry.solution : '',
    entry,
  }
}

export function showErrorMessage(
  error: unknown,
  fallback = '操作失败，请稍后重试。',
  code?: string,
) {
  const presentation = buildErrorPresentation(error, fallback, code)
  void alertDialog({
    title: presentation.title,
    message: presentation.message,
    code: presentation.code,
    solution: presentation.solution,
  })
}

export function normalizeErrorMessage(error: unknown, fallback = '操作失败，请稍后重试。') {
  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  if (typeof error === 'string' && error.trim()) {
    return error
  }
  return fallback
}
