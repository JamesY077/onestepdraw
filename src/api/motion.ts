import type { MotionTemplate } from '@/features/template/motionTemplateTypes'

export interface MotionProject {
  id: string
  name: string
  entry: string
  entryUrl?: string
  templateId: string
  sourceUrl: string
  width: number
  height: number
  fps: number
  /** 根合成声明的时长（秒），用于判断分割片段重写后是否还要保留源内起点。 */
  duration?: number
  createdAt: number
  updatedAt: number
  params: Record<string, unknown>
  missingFiles?: { path: string; error: string }[]
  /** 服务端确认落盘源码已是完整、画幅匹配且带镜号的工程（模板副本）。 */
  sourceReady?: boolean
}

export interface MotionRenderProgress {
  pct: number
  code: string
  label: string
  done: number
  total: number
}

export interface MotionRenderProbe {
  width: number
  height: number
  codec: string
  duration: number
  frames: number
}

export interface MotionRenderJob {
  id: string
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  url?: string
  error?: string
  log?: string
  progress?: MotionRenderProgress
  /** 渲染完成后 ffprobe 实测的成片规格；有值才代表逐帧验证通过。 */
  probe?: MotionRenderProbe
  probeError?: string
  duration?: number
  workers?: number
  startedAt: number
  finishedAt?: number
}

/** 模板远程资源走本地缓存，前端不直接依赖外部 CDN。 */
export function motionAssetUrl(remote: string | undefined): string {
  if (!remote) return ''
  return `/local/motion/asset?url=${encodeURIComponent(remote)}`
}

export function motionFileUrl(projectId: string, file = 'index.html'): string {
  const relative = String(file || 'index.html').split('/').map(encodeURIComponent).join('/')
  return `/local/motion/view/${encodeURIComponent(projectId)}/${relative}`
}

async function request<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok || payload?.ok === false) {
    throw new Error(payload?.error || `动效服务请求失败（${response.status}）`)
  }
  return payload as T
}

/** motion.md 可能是 ZIP 说明包，由本地服务解包后返回正文。 */
export async function fetchMotionText(remote: string): Promise<string> {
  const response = await fetch(`/local/motion/document?url=${encodeURIComponent(remote)}`)
  if (!response.ok) throw new Error(`读取模板文档失败（${response.status}）`)
  return response.text()
}

export async function listMotionProjects(): Promise<MotionProject[]> {
  const payload = await request<{ projects: MotionProject[] }>('/local/motion/list')
  return payload.projects || []
}

export async function createMotionProject(input: {
  name: string
  template?: MotionTemplate
  width?: number
  height?: number
  fps?: number
  /** 动画逐镜生产时注入，模板副本会写入镜号标记。 */
  shotId?: string
  /** 时间轴片段时长（秒）；空白工程按它生成根合成与默认时间线。 */
  duration?: number
}): Promise<MotionProject> {
  const payload = await request<{ project: MotionProject }>('/local/motion/create', input)
  return payload.project
}

/** 仅用于新建事务失败后的回滚，正常改稿不会删除用户工程。 */
export async function discardMotionProject(projectId: string): Promise<void> {
  await request<{ ok: true }>('/local/motion/discard', { id: projectId })
}

/**
 * 复制动效工程为独立副本。分割 / 复制时间轴片段后，两段必须各自持有
 * 独立工程目录，后续改稿、改参数或渲染才不会互相影响。
 */
export async function cloneMotionProject(input: { id: string; name?: string }): Promise<MotionProject> {
  const payload = await request<{ project: MotionProject }>('/local/motion/clone', input)
  return payload.project
}

/**
 * 整片导出用：把代码动画源码落成临时合成工程，只服务本次导出。
 * 工程列表不会展示，导出结束后由 discardMotionProject 连同渲染产物清理。
 */
export async function createAnimationRenderProject(input: {
  name: string
  source: string
  sourceType?: string
  width?: number
  height?: number
  fps?: number
  duration: number
}): Promise<MotionProject> {
  const payload = await request<{ project: MotionProject }>('/local/motion/animation-create', input)
  return payload.project
}

export async function readMotionFile(projectId: string, file = 'index.html'): Promise<string> {
  const payload = await request<{ content: string }>('/local/motion/read', { id: projectId, path: file })
  return payload.content
}

export async function writeMotionFile(projectId: string, content: string, file = 'index.html') {
  return request<{ project: MotionProject }>('/local/motion/write', { id: projectId, path: file, content })
}

export async function startMotionRender(projectId: string, end?: number): Promise<string> {
  const payload = await request<{ jobId: string }>('/local/motion/render', { id: projectId, end })
  return payload.jobId
}

export interface LatestMotionRender {
  url: string
  updatedAt: number
  sourceUpdatedAt: number
  stale: boolean
}

/** 旧项目恢复：找到某工程的最近一次真实渲染产物。end 为时间轴需要的秒数。 */
export async function getLatestMotionRender(projectId: string, end?: number): Promise<LatestMotionRender> {
  const suffix = end && end > 0 ? `&end=${encodeURIComponent(end)}` : ''
  return request<LatestMotionRender>(
    `/local/motion/render/latest?id=${encodeURIComponent(projectId)}${suffix}`,
  )
}

export interface MotionCheckFinding {
  stage: string
  severity: 'error' | 'warning' | 'info' | string
  code: string
  message: string
  selector: string
  sourceFile: string
  time: number
}

export interface MotionAestheticCheck {
  id: string
  name: string
  status: 'pass' | 'warn' | 'fail' | string
  detail: string
}

/** 通用审美体检结论：与画风无关，阈值来自 pipeline/core/aesthetic-spec.json。 */
export interface MotionAestheticReport {
  spec: { id: string; name: string; version: number }
  score?: number | null
  status: 'pass' | 'warn' | 'fail' | string
  checks: MotionAestheticCheck[]
  metrics?: Record<string, unknown>
  warningCount?: number
}

export interface MotionCheckReport {
  ok: boolean
  /** 是否没有 error 级问题；ok 仅代表接口调用成功。 */
  passed: boolean
  motionId: string
  checkedAt: number
  durationMs: number
  browserSkipped: boolean
  summary: {
    errorCount: number
    warningCount: number
    infoCount: number
    findings: number
  }
  aesthetic?: MotionAestheticReport
  findings: MotionCheckFinding[]
  log: string
}

/** 官方 动效检查：字体、安全区、重叠、对比度、运行时等复查。 */
export async function checkMotionProject(projectId: string, samples = 5): Promise<MotionCheckReport> {
  return request<MotionCheckReport>('/local/motion/check', { id: projectId, samples })
}

export interface MotionFrameSample {
  /** 采样时间（秒）。 */
  time: number
  /** 可通过 /local/motion/view 直接查看的画面帧。 */
  url: string
  /** 与背景明显不同的像素占比，用来判断画面里到底有没有东西。 */
  coverage: number
}

export interface MotionFrameReport {
  ok: boolean
  motionId: string
  frames: MotionFrameSample[]
  findings: MotionCheckFinding[]
  aesthetic?: MotionAestheticReport
  summary: {
    errorCount: number
    warningCount: number
    motionRange: number
    /** 采样帧之间发生变化的像素占比；判断「整镜静止」用的是它。 */
    changedRatio?: number
    /** 最后一段采样帧之间的变化像素占比；判断后段是否提前静止。 */
    tailChanged?: number
    /** 根合成 data-duration 实测值。 */
    duration?: number
  }
}

/**
 * 抓取真实画面帧并做成片级判定（首帧空白、开场信息量不足、整镜静止、结尾空白）。
 * check 查的是代码层问题，这里查的是观众真正看到的画面。
 */
export async function captureMotionFrames(
  projectId: string,
  frames = 5,
  duration?: number,
): Promise<MotionFrameReport> {
  return request<MotionFrameReport>('/local/motion/frames', {
    id: projectId,
    frames,
    ...(duration && duration > 0 ? { duration } : {}),
  })
}

export async function getMotionRenderJob(jobId: string): Promise<MotionRenderJob> {
  const payload = await request<{ job: MotionRenderJob }>(
    `/local/motion/render/status?jobId=${encodeURIComponent(jobId)}`,
  )
  return payload.job
}

/**
 * 把模板目录登记到本地服务：本机 CLI Agent（Codex / Claude Code 等）没有宿主工具，
 * 需要 HTTP 接口才能在用户换风格时检索模板，而不是回答“没有模板检索工具”。
 * 只发元数据与文件清单，资源仍在创建工程时按需缓存；浏览器直连开发模式失败时静默。
 */
export async function publishMotionTemplateCatalog(): Promise<void> {
  try {
    const [{ refreshMotionTemplateCatalog }, { BUILTIN_TEMPLATES }] = await Promise.all([
      import('@/features/template/motionTemplateRuntime'),
      import('@/features/template/builtin'),
    ])
    const motionTemplates = await refreshMotionTemplateCatalog()
    await request('/local/motion/templates', {
      motion: motionTemplates,
      builtin: BUILTIN_TEMPLATES.map((template) => ({
        id: template.id,
        code: template.code,
        name: template.name,
        category: template.category,
        poster: template.poster,
        guide: template.guide,
      })),
    })
  } catch {
    // 本地服务未启动或浏览器直连时跳过，不影响主流程。
  }
}
