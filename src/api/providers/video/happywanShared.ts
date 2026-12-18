import type { VideoGenerateRequest, VideoGenerateResponse, VideoStatusResponse } from '@/types/api'
import type { VideoProviderAdapter } from './types'

/**
 * HappyWan（AI Ping 多模态视频生成）：
 * - 创建：POST /multimodal/happywan/videos/video-synthesis
 * - 查询：GET  /multimodal/happywan/videos/tasks/{task_id}
 * - 素材协议：input.media[] 每项为 { type, url }，type 可选
 *   first_frame / last_frame / reference_image / reference_video / reference_audio。
 * - 首/尾帧与 reference_* 互斥，不可混用。
 * - edit 模式必须 ratio=adaptive、duration=-1；extend 模式只支持 reference_video。
 */

// 任务创建接口（相对 /api/v1，与 axios baseURL 拼接）。
export const HAPPYWAN_TASKS_ENDPOINT = '/multimodal/happywan/videos/video-synthesis'
// 单个任务查询接口前缀，完整路径为 `${HAPPYWAN_QUERY_TASKS_ENDPOINT}/{task_id}`。
export const HAPPYWAN_QUERY_TASKS_ENDPOINT = '/multimodal/happywan/videos/tasks'

export const HAPPYWAN_MODEL_IDS = ['HappyWan', 'HappyWan-Prime'] as const
export const HAPPYWAN_RESOLUTIONS = ['1080P', '720P', '480P'] as const
export const HAPPYWAN_RATIOS = ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'] as const
export const HAPPYWAN_TASK_TYPES = ['auto', 'reference', 'edit', 'extend'] as const
export const HAPPYWAN_OUTPUT_FORMATS = ['mp4', 'mov'] as const

export type HappyWanMediaType =
  | 'first_frame'
  | 'last_frame'
  | 'reference_image'
  | 'reference_video'
  | 'reference_audio'
export type HappyWanTaskType = (typeof HAPPYWAN_TASK_TYPES)[number]
export type HappyWanResolution = (typeof HAPPYWAN_RESOLUTIONS)[number]
export type HappyWanRatio = (typeof HAPPYWAN_RATIOS)[number]

export interface HappyWanMediaItem {
  type: HappyWanMediaType
  url: string
}

export function normalizeHappyWanStatusValue(value: unknown): string {
  const raw = String(value || '').trim().toUpperCase()
  switch (raw) {
    case 'PENDING':
    case 'QUEUED':
    case 'CREATED':
      return 'pending'
    case 'RUNNING':
    case 'PROCESSING':
      return 'running'
    case 'SUCCEEDED':
    case 'SUCCESS':
    case 'COMPLETED':
      return 'succeeded'
    case 'FAILED':
    case 'ERROR':
      return 'failed'
    case 'CANCELED':
    case 'CANCELLED':
      return 'cancelled'
    case 'UNKNOWN':
      return 'unknown'
    default:
      return raw ? raw.toLowerCase() : 'pending'
  }
}

export function normalizeHappyWanResolution(value: unknown): HappyWanResolution {
  const raw = String(value || '').trim().toUpperCase()
  if (raw === '480P' || raw === '480') return '480P'
  if (raw === '720P' || raw === '720') return '720P'
  if (raw === '1080P' || raw === '1080') return '1080P'
  return '1080P'
}

export function normalizeHappyWanRatio(value: unknown): HappyWanRatio {
  const raw = String(value || '').trim()
  if ((HAPPYWAN_RATIOS as readonly string[]).includes(raw)) return raw as HappyWanRatio
  return 'adaptive'
}

export function normalizeHappyWanTaskType(value: unknown): HappyWanTaskType {
  const raw = String(value || '').trim().toLowerCase()
  if ((HAPPYWAN_TASK_TYPES as readonly string[]).includes(raw)) return raw as HappyWanTaskType
  if (raw === 'editvideo' || raw === 'video-edit') return 'edit'
  if (raw === 'extendvideo' || raw === 'video-extend') return 'extend'
  return 'auto'
}

function pushUnique(target: string[], value?: string | null) {
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    if (!target.includes(trimmed)) target.push(trimmed)
  }
}

/** 收集首帧：purpose 标记的 start-frame 由 buildParams 写入 first_frame_image；兼容历史字段。 */
export function collectHappyWanFirstFrame(params: VideoGenerateRequest): string | undefined {
  const candidates = [
    params.first_frame_url,
    params.first_frame_image,
    params.image,
    params.image_url,
    params.img_url,
    params.images?.[0],
    params.start_image,
  ]
  return candidates.find((value): value is string => typeof value === 'string' && !!value.trim())
}

/** 收集尾帧。 */
export function collectHappyWanLastFrame(params: VideoGenerateRequest): string | undefined {
  const candidates = [
    params.last_frame_url,
    params.last_frame_image,
    params.image_tail,
    params.end_image,
    ...(Array.isArray(params.images) && params.images.length >= 2 ? [params.images[1]] : []),
  ]
  return candidates.find((value): value is string => typeof value === 'string' && !!value.trim())
}

export function collectHappyWanReferenceImages(params: VideoGenerateRequest): string[] {
  const urls: string[] = []
  if (Array.isArray(params.reference_images)) params.reference_images.forEach((value) => pushUnique(urls, value))
  return urls
}

export function collectHappyWanReferenceVideos(params: VideoGenerateRequest): string[] {
  const urls: string[] = []
  if (Array.isArray(params.reference_videos)) params.reference_videos.forEach((value) => pushUnique(urls, value))
  return urls
}

export function collectHappyWanReferenceAudios(params: VideoGenerateRequest): string[] {
  const urls: string[] = []
  if (Array.isArray(params.reference_audios)) params.reference_audios.forEach((value) => pushUnique(urls, value))
  return urls
}

export interface HappyWanReferences {
  firstFrame?: string
  lastFrame?: string
  referenceImages?: string[]
  referenceVideos?: string[]
  referenceAudios?: string[]
}

/**
 * 把参考素材组装成 HappyWan input.media。
 * 顺序：首帧 → 尾帧 → 参考图 → 参考视频 → 参考音频。
 * 首/尾帧与 reference_* 互斥，同时存在时直接抛错，避免静默丢弃素材。
 */
export function buildHappyWanMedia(references: HappyWanReferences): HappyWanMediaItem[] {
  const media: HappyWanMediaItem[] = []
  const hasFrames = !!references.firstFrame || !!references.lastFrame
  const referenceImages = references.referenceImages || []
  const referenceVideos = references.referenceVideos || []
  const referenceAudios = references.referenceAudios || []
  const hasReferenceMedia = referenceImages.length > 0 || referenceVideos.length > 0 || referenceAudios.length > 0

  if (hasFrames && hasReferenceMedia) {
    throw new Error('HappyWan 的首帧 / 尾帧不能与参考图、参考视频、参考音频混用，请只保留一种素材方式。')
  }

  if (references.firstFrame) media.push({ type: 'first_frame', url: references.firstFrame })
  if (references.lastFrame) media.push({ type: 'last_frame', url: references.lastFrame })
  referenceImages.forEach((url) => media.push({ type: 'reference_image', url }))
  referenceVideos.forEach((url) => media.push({ type: 'reference_video', url }))
  referenceAudios.forEach((url) => media.push({ type: 'reference_audio', url }))
  return media
}

/**
 * 组装 HappyWan 创建任务请求体。
 * 同时承担参数兜底校验：edit 强制 adaptive / -1；extend 只允许参考视频。
 */
export function buildHappyWanRequestBody(
  params: VideoGenerateRequest,
  canonicalModel = 'HappyWan'
): Record<string, unknown> {
  const firstFrame = collectHappyWanFirstFrame(params)
  const lastFrame = collectHappyWanLastFrame(params)
  const referenceImages = collectHappyWanReferenceImages(params)
  const referenceVideos = collectHappyWanReferenceVideos(params)
  const referenceAudios = collectHappyWanReferenceAudios(params)

  const media = buildHappyWanMedia({
    firstFrame,
    lastFrame,
    referenceImages,
    referenceVideos,
    referenceAudios,
  })

  const taskType = normalizeHappyWanTaskType(params.reference_task_type || params.mode)
  if (taskType === 'extend') {
    if (!referenceVideos.length) {
      throw new Error('HappyWan「延长视频」只支持上传参考视频（reference_video）。')
    }
    if (referenceImages.length || referenceAudios.length || firstFrame || lastFrame) {
      throw new Error('HappyWan「延长视频」仅支持参考视频，不能同时携带图片、音频或首尾帧。')
    }
  }

  const prompt = typeof params.prompt === 'string' ? params.prompt : ''
  if (!prompt.trim() && !media.length) {
    throw new Error('HappyWan 至少需要提示词或一个输入素材。')
  }

  const input: Record<string, unknown> = {}
  if (prompt.trim()) input.prompt = prompt
  if (media.length) input.media = media

  const isLockedTask = taskType === 'edit' || taskType === 'extend'
  const ratio = isLockedTask
    ? 'adaptive'
    : normalizeHappyWanRatio(params.aspect_ratio || params.ratio || 'adaptive')

  const rawDuration = params.duration ?? params.seconds
  const duration = taskType === 'edit'
    ? -1
    : rawDuration === -1
      ? -1
      : Math.min(45, Math.max(2, Math.round(Number(rawDuration || 5))))

  const parameters: Record<string, unknown> = {
    reference_task_type: taskType,
    resolution: normalizeHappyWanResolution(params.resolution),
    ratio,
    duration,
    audio: typeof params.audio === 'boolean' ? params.audio : true,
    watermark: typeof params.watermark === 'boolean' ? params.watermark : false,
  }
  if (typeof params.return_last_frame === 'boolean') {
    parameters.return_last_frame = params.return_last_frame
  }
  const outputFormat = String(params.output_format || '').toLowerCase()
  if ((HAPPYWAN_OUTPUT_FORMATS as readonly string[]).includes(outputFormat)) {
    parameters.output_format = outputFormat
  }

  return {
    model: params.model || canonicalModel,
    input,
    parameters,
  }
}

export function getHappyWanEndpoint(): string {
  return HAPPYWAN_TASKS_ENDPOINT
}

/** 归一化 HappyWan 任务创建响应：{ output: { task_id, task_status }, request_id }。 */
export function normalizeHappyWanResponse(data: any, canonicalModel = 'HappyWan'): VideoGenerateResponse {
  const output = data?.output || data?.data?.output || data?.data || data || {}
  const taskId = String(output.task_id || output.id || data?.task_id || data?.id || '')
  const taskStatus = output.task_status || output.status || data?.task_status || data?.status
  const createdAt = Number(output.created_at || output.submit_time || 0)
  const created = Number.isFinite(createdAt) && createdAt > 0
    ? Math.floor(createdAt > 1e12 ? createdAt / 1000 : createdAt)
    : Math.floor(Date.now() / 1000)

  return {
    ...output,
    id: taskId,
    task_id: taskId,
    object: 'video.generation',
    created,
    status: normalizeHappyWanStatusValue(taskStatus),
    state: taskStatus ? String(taskStatus) : undefined,
    provider: 'happywan',
    model: data?.model || output.model || canonicalModel,
    aiping_id: data?.request_id || data?.requestId || data?.aiping_id,
  } as VideoGenerateResponse
}

/** 归一化 HappyWan 任务查询响应：大写状态转小写，提取 video_url / last_frame_url / 错误信息。 */
export function normalizeHappyWanStatusResponse(data: any, taskId: string): VideoStatusResponse {
  const output = data?.output || data?.data?.output || data?.data || data
  const task = output || {}
  const videoUrl = task.video_url || data?.video_url
  const lastFrameUrl = task.last_frame_url || data?.last_frame_url
  const code = task.code || task.error_code
  const message = task.message || task.msg || task.error?.message || task.error
  const errorText = [code, message]
    .filter((part) => part !== undefined && part !== null && String(part).trim() && String(part).trim() !== '0')
    .map((part) => String(part).trim())
    .join(': ')

  return {
    ...task,
    id: String(task.task_id || data?.task_id || taskId),
    task_id: String(task.task_id || data?.task_id || taskId),
    status: normalizeHappyWanStatusValue(task.task_status || task.status || data?.task_status || data?.status),
    state: task.task_status || task.status,
    video_url: videoUrl,
    last_frame_url: lastFrameUrl,
    data: videoUrl
      ? (() => {
          // 智能时长请求参数为 -1，上游返回的实际输出时长才有效；避免把 -1 当结果时长展示或入轨。
          const duration = Number(data?.usage?.output_video_duration || data?.usage?.duration || task.duration || 0)
          return [{
            url: videoUrl,
            thumbnail: lastFrameUrl,
            duration: Number.isFinite(duration) && duration > 0 ? duration : 0,
          }]
        })()
      : undefined,
    error: errorText || undefined,
    provider: 'happywan',
    model: data?.model || task.model || 'HappyWan',
    usage: data?.usage,
    aiping_id: data?.request_id || data?.requestId || data?.aiping_id,
  } as VideoStatusResponse
}

export function createHappyWanProvider(canonicalModel = 'HappyWan'): VideoProviderAdapter {
  return {
    provider: 'happywan',
    models: [canonicalModel],
    buildRequestBody: (params) => buildHappyWanRequestBody(params, canonicalModel),
    getEndpoint: () => HAPPYWAN_TASKS_ENDPOINT,
    normalizeResponse: (data) => normalizeHappyWanResponse(data, canonicalModel),
  }
}
