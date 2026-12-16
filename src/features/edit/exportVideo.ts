import type { AudioBufferSource, CanvasSink, InputVideoTrack } from 'mediabunny'
import type { EditProject, TimelineClip } from '@/types/edit'
import { resolutionShortSide } from '@/types/edit'
import { projectDuration } from '@/stores/editProjectStore'
import {
  createAnimationRenderProject,
  discardMotionProject,
  getLatestMotionRender,
  getMotionRenderJob,
  startMotionRender,
} from '@/api/motion'
import { clipOpacityAt, clipVolumeAt } from '@/features/edit/keyframes'

/**
 * mediabunny 只在真正导出时下载，避免剪辑台首屏多背几百 KB。
 */
type MediaBunny = typeof import('mediabunny')
let bunnyPromise: Promise<MediaBunny> | null = null

function loadBunny(): Promise<MediaBunny> {
  if (!bunnyPromise) bunnyPromise = import('mediabunny')
  return bunnyPromise
}

export type ExportFormat = 'mp4' | 'mov' | 'webm'

export interface ExportFormatInfo {
  id: ExportFormat
  /** 下拉框里的短标签。 */
  label: string
  /** 完整说明，用于 title 与导出结果。 */
  description: string
  extension: string
  mime: string
  videoCodec: 'avc' | 'vp9'
  audioCodec: 'aac' | 'opus'
}

/** 默认 MP4：兼容性最好；MOV 给剪辑软件，WebM 给网页。 */
export const EXPORT_FORMATS: ExportFormatInfo[] = [
  {
    id: 'mp4',
    label: 'MP4',
    description: 'MP4 · H.264 + AAC（默认，兼容性最好）',
    extension: 'mp4',
    mime: 'video/mp4',
    videoCodec: 'avc',
    audioCodec: 'aac',
  },
  {
    id: 'mov',
    label: 'MOV',
    description: 'MOV · QuickTime · H.264 + AAC（适合 Final Cut / Premiere）',
    extension: 'mov',
    mime: 'video/quicktime',
    videoCodec: 'avc',
    audioCodec: 'aac',
  },
  {
    id: 'webm',
    label: 'WebM',
    description: 'WebM · VP9 + Opus（体积小，适合网页播放）',
    extension: 'webm',
    mime: 'video/webm',
    videoCodec: 'vp9',
    audioCodec: 'opus',
  },
]

export function exportFormatInfo(format: ExportFormat = 'mp4'): ExportFormatInfo {
  return EXPORT_FORMATS.find((item) => item.id === format) || EXPORT_FORMATS[0]
}

export interface ExportOptions {
  onProgress?: (ratio: number, note: string) => void
  signal?: AbortSignal
  /** 默认 mp4。 */
  format?: ExportFormat
}

export interface ExportResult {
  blob: Blob
  width: number
  height: number
  duration: number
  /** 音频混流失败时为 false，视频仍然可用。 */
  hasAudio: boolean
  format: ExportFormat
  mime: string
  extension: string
}

const SAMPLE_RATE = 48000

export function exportOutputSize(project: EditProject): { width: number; height: number } {
  const [rawW, rawH] = (project.aspectRatio || '16:9').split(':').map((value) => Number(value) || 1)
  const scale = resolutionShortSide(project.resolution) / Math.min(rawW, rawH)
  return {
    width: even(Math.round(rawW * scale)),
    height: even(Math.round(rawH * scale)),
  }
}

function even(value: number): number {
  return Math.max(2, value % 2 === 0 ? value : value + 1)
}

function blobFor(url: string): Promise<Blob> {
  return fetch(url).then((response) => response.blob())
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('已取消导出', 'AbortError')
}

function abortableDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(done, milliseconds)
    function done() {
      signal?.removeEventListener('abort', aborted)
      resolve()
    }
    function aborted() {
      window.clearTimeout(timer)
      signal?.removeEventListener('abort', aborted)
      reject(new DOMException('已取消导出', 'AbortError'))
    }
    if (signal?.aborted) aborted()
    else signal?.addEventListener('abort', aborted, { once: true })
  })
}

async function renderMotionForExport(
  motionId: string,
  end: number,
  options: ExportOptions,
  onPhase?: (note: string) => void,
): Promise<string> {
  const jobId = await startMotionRender(motionId, end || undefined)
  let last = ''
  for (;;) {
    throwIfAborted(options.signal)
    const job = await getMotionRenderJob(jobId)
    const progress = job.progress
    const phase = job.status === 'queued'
      ? '排队中'
      : progress
        ? `${progress.label} ${progress.pct}%`
        : '渲染中'
    if (phase !== last) {
      onPhase?.(phase)
      last = phase
    }
    if (job.status === 'succeeded' && job.url) return job.url
    if (job.status === 'failed') throw new Error(job.error || '动效工程渲染失败')
    await abortableDelay(500, options.signal)
  }
}

/**
 * 工程源码没变就不必重渲染：上一份 MP4 仍然对应当前 HTML。
 * 只复用服务端确认没有过期（stale=false）的产物，编辑过源码会自动重渲染。
 */
async function reusableRender(motionId: string, end: number): Promise<string> {
  try {
    const latest = await getLatestMotionRender(motionId, end || undefined)
    return latest.url && !latest.stale ? latest.url : ''
  } catch {
    return ''
  }
}

/**
 * 浏览器画布无法直接读取 iframe 里的 动效引擎 画面。导出前先用同一个
 * 本机渲染工具 把动效渲染为 MP4，再只替换本次导出的快照；用户时间轴保持可编辑。
 */
async function materializeMotionClips(project: EditProject, options: ExportOptions): Promise<EditProject> {
  const motionIds = new Map<string, number>()
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== 'motion') continue
      if (!clip.motionId) throw new Error(`动效片段「${clip.name}」缺少工程 id，请重新添加后再导出`)
      // 渲染从合成 0 秒开始，时间轴按 trimStart 偏移读取；只需要覆盖到片段末尾。
      const neededEnd = Math.max(0, (clip.trimStart || 0) + clip.duration)
      motionIds.set(clip.motionId, Math.max(motionIds.get(clip.motionId) || 0, neededEnd))
    }
  }
  if (!motionIds.size) return project

  const rendered = new Map<string, string>()
  const entries = [...motionIds.entries()]
  const total = entries.length
  const reuseResults = await Promise.all(entries.map(async ([motionId, end]) => {
    throwIfAborted(options.signal)
    return [motionId, await reusableRender(motionId, end)] as const
  }))
  const pending: Array<[string, number]> = []
  let completed = 0
  for (const [motionId, url] of reuseResults) {
    if (url) {
      rendered.set(motionId, url)
      completed += 1
    } else {
      pending.push([motionId, motionIds.get(motionId) || 0])
    }
  }
  if (completed) options.onProgress?.(0.02, `复用已渲染动效工程 ${completed}/${total}`)
  // 已过期或缺失的工程一起提交给本机渲染队列（服务端按 CPU 核数受控并行），
  // 不必等前一段渲染完才提交下一段。
  await Promise.all(pending.map(async ([motionId, end], index) => {
    throwIfAborted(options.signal)
    const label = `渲染动效工程 ${completed + index + 1}/${total}`
    options.onProgress?.(0.02, label)
    const url = await renderMotionForExport(motionId, end, options, (phase) => {
      options.onProgress?.(0.02, `${label} · ${phase}（已完成 ${completed}/${total}）`)
    })
    rendered.set(motionId, url)
    completed += 1
    options.onProgress?.(0.02, `渲染动效工程 ${completed}/${total}`)
  }))
  return {
    ...project,
    tracks: project.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => clip.kind === 'motion'
        ? { ...clip, kind: 'video' as const, url: rendered.get(clip.motionId || '') || clip.url }
        : clip),
    })),
  }
}

const EXPORTABLE_CLIP_KINDS = new Set(['video', 'image', 'audio', 'motion', 'animation'])

/**
 * 混合引擎项目允许整片导出：动效工程与代码动画会在导出前各自物化成视频片段。
 * 这里只拦截真正未知的片段类型，避免静默黑场。
 */
export function assertExportableClips(project: EditProject) {
  const unsupported = project.tracks
    .flatMap((track) => track.clips)
    .filter((clip) => !EXPORTABLE_CLIP_KINDS.has(String(clip.kind)))
  if (unsupported.length) {
    throw new Error(`「${unsupported[0].name}」的片段类型暂不支持整片导出，请移除后再导出，避免导出黑场`)
  }
}

/** 代码动画源码通常随片段保存在 code；旧项目也可能只有 data URL。 */
export function decodeAnimationSource(clip: Pick<TimelineClip, 'code' | 'url'>): string {
  if (typeof clip.code === 'string' && clip.code.trim()) return clip.code
  const url = String(clip.url || '')
  if (!url.startsWith('data:')) return ''
  const comma = url.indexOf(',')
  if (comma < 0) return ''
  const meta = url.slice(0, comma)
  const payload = url.slice(comma + 1)
  try {
    if (/;base64/i.test(meta)) {
      const binary = atob(payload)
      const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0))
      return new TextDecoder().decode(bytes)
    }
    return decodeURIComponent(payload)
  } catch {
    return ''
  }
}

/**
 * 把时间轴上的代码动画（HTML / JSX / TSX）物化成临时 MP4 片段：
 * 走与动效工程相同的本机渲染链路，导出后清理临时工程与产物。
 */
async function materializeAnimationClips(
  project: EditProject,
  options: ExportOptions,
): Promise<{ project: EditProject; cleanup: () => Promise<void> }> {
  const targets = project.tracks.flatMap((track) => track.clips).filter((clip) => clip.kind === 'animation')
  if (!targets.length) return { project, cleanup: async () => {} }

  const { width, height } = exportOutputSize(project)
  const fps = Math.max(12, Math.min(60, Math.round(project.fps || 30)))
  const rendered = new Map<string, string>()
  const ephemeralIds: string[] = []
  const cleanup = async () => {
    const ids = ephemeralIds.splice(0)
    await Promise.all(ids.map((id) => discardMotionProject(id).catch(() => {})))
  }
  try {
    const results = await Promise.allSettled(targets.map(async (clip, index) => {
      throwIfAborted(options.signal)
      const source = decodeAnimationSource(clip)
      if (!source.trim()) {
        throw new Error(`代码动画「${clip.name}」缺少源码，无法导出。请重新上传或选中片段让 AI 补全源码。`)
      }
      // 片段从合成 0 秒开始读，时间轴按 trimStart 偏移；合成要覆盖到片段末尾。
      const end = Math.max(clip.duration, (clip.trimStart || 0) + clip.duration)
      const label = `渲染代码动画 ${index + 1}/${targets.length}`
      options.onProgress?.(0.02, label)
      const created = await createAnimationRenderProject({
        name: clip.name || '代码动画',
        source,
        sourceType: clip.codeLanguage || 'html',
        width,
        height,
        fps,
        duration: end,
      })
      ephemeralIds.push(created.id)
      const url = await renderMotionForExport(created.id, end, options, (phase) => {
        options.onProgress?.(0.02, `${label} · ${phase}`)
      })
      rendered.set(clip.id, url)
      return clip.id
    }))
    const failed = results.find((item): item is PromiseRejectedResult => item.status === 'rejected')
    if (failed) throw failed.reason
  } catch (error) {
    await cleanup()
    throw error
  }

  return {
    project: {
      ...project,
      tracks: project.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) => clip.kind === 'animation'
          ? { ...clip, kind: 'video' as const, url: rendered.get(clip.id) || clip.url, code: undefined }
          : clip),
      })),
    },
    cleanup,
  }
}

interface VideoFrameCursor {
  next: () => Promise<CanvasImageSource | null>
  close: () => void
}

interface FrameSource {
  clip: TimelineClip
  kind: 'video' | 'image'
  sink?: CanvasSink
  image?: CanvasImageSource
  /** 当前帧解码结果；顺序游标提前解码后由绘制阶段直接使用。 */
  current?: CanvasImageSource | null
  cursor?: VideoFrameCursor
  /** 素材原始时长（秒）；片段比素材长时按比例慢放，绝不冻结最后一帧。 */
  sourceDuration?: number
  /** 位图或 blob URL，导出结束后释放。 */
  dispose?: () => void
}

/** 片段超出素材可用长度时返回慢放倍率（≥1），否则 1。 */
export function clipStretch(clip: TimelineClip, sourceDuration: number): number {
  const offset = Math.max(0, clip.trimStart || 0)
  const available = Number(sourceDuration) - offset
  if (!Number.isFinite(available) || available <= 0.05) return 1
  return Math.max(1, clip.duration / available)
}

async function loadImage(url: string): Promise<{ image: CanvasImageSource; dispose: () => void } | null> {
  const blob = await blobFor(url)
  try {
    const bitmap = await createImageBitmap(blob)
    return { image: bitmap, dispose: () => bitmap.close() }
  } catch {
    // SVG 等格式 createImageBitmap 不支持，退回 <img>。
  }
  const objectUrl = URL.createObjectURL(blob)
  const element = new Image()
  element.decoding = 'sync'
  element.src = objectUrl
  try {
    await element.decode()
    return { image: element, dispose: () => URL.revokeObjectURL(objectUrl) }
  } catch {
    URL.revokeObjectURL(objectUrl)
    return null
  }
}

async function buildFrameSources(
  project: EditProject,
  width: number,
  height: number,
): Promise<FrameSource[]> {
  const { ALL_FORMATS, BlobSource, CanvasSink, Input } = await loadBunny()
  const videoCache = new Map<string, Promise<{ track: InputVideoTrack; duration: number } | null>>()
  const bitmapCache = new Map<string, Promise<{ image: CanvasImageSource; dispose: () => void } | null>>()

  const tasks: Array<Promise<FrameSource | null>> = []
  for (const track of project.tracks) {
    if (track.kind === 'audio') continue
    for (const clip of track.clips) {
      if (clip.kind === 'image') {
        let task = bitmapCache.get(clip.url)
        if (!task) {
          task = loadImage(clip.url).catch(() => null)
          bitmapCache.set(clip.url, task)
        }
        tasks.push(task.then((loaded) => loaded
          ? { clip, kind: 'image' as const, image: loaded.image, dispose: loaded.dispose }
          : null))
        continue
      }
      if (clip.kind !== 'video') continue
      let task = videoCache.get(clip.url)
      if (!task) {
        task = (async () => {
          try {
            const blob = await blobFor(clip.url)
            const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
            const videoTrack = await input.getPrimaryVideoTrack()
            if (!videoTrack) return null
            return {
              track: videoTrack,
              duration: await input.computeDuration().catch(() => 0),
            }
          } catch {
            return null
          }
        })()
        videoCache.set(clip.url, task)
      }
      tasks.push(task.then((loaded) => loaded
        ? {
            clip,
            kind: 'video' as const,
            // 每个片段独立 CanvasSink / 画布池：同一素材被多段引用时解码互不覆盖。
            sink: new CanvasSink(loaded.track, { width, height, fit: 'contain', poolSize: 2 }),
            sourceDuration: loaded.duration,
          }
        : null))
    }
  }
  const loaded = await Promise.all(tasks)
  const sources = loaded.filter((source): source is FrameSource => !!source)
  const loadedIds = new Set(sources.map((source) => source.clip.id))
  const failed = project.tracks.flatMap((track) => track.clips).filter(
    (clip) => (clip.kind === 'image' || clip.kind === 'video') && !loadedIds.has(clip.id),
  )
  if (failed.length) {
    for (const source of sources) source.dispose?.()
    throw new Error(`无法读取素材「${failed[0].name}」，已停止导出以避免黑场`)
  }
  return sources
}

function isActive(clip: TimelineClip, time: number): boolean {
  return time >= clip.start - 0.0001 && time < clip.start + clip.duration
}

/**
 * 视频片段在整片导出里按时间单调播放：一次性把本片段每帧对应的时间戳交给 mediabunny，
 * 复用同一条顺序解码流水线。逐帧调用 getCanvas 会每帧重建解码器并从关键帧重解，极慢。
 */
export function videoFrameTimestamps(
  clip: TimelineClip,
  sourceDuration: number,
  fps: number,
  totalFrames: number,
): number[] {
  const stretch = clipStretch(clip, sourceDuration)
  const timestamps: number[] = []
  for (let frame = 0; frame < totalFrames; frame += 1) {
    const time = frame / fps
    if (!isActive(clip, time)) continue
    // 片段比素材长时按比例慢放；素材尾帧绝不复制成静止画面。
    timestamps.push((clip.trimStart || 0) + Math.max(0, time - clip.start) / stretch)
  }
  return timestamps
}

function buildVideoCursor(source: FrameSource, fps: number, totalFrames: number): VideoFrameCursor {
  const sink = source.sink
  if (!sink) return { next: async () => null, close: () => {} }
  const timestamps = videoFrameTimestamps(
    source.clip,
    source.sourceDuration || 0,
    fps,
    totalFrames,
  )
  let iterator: AsyncIterator<{ canvas: HTMLCanvasElement | OffscreenCanvas } | null> | null = null
  let closed = false
  return {
    async next() {
      if (closed || !timestamps.length) return null
      if (!iterator) {
        iterator = sink.canvasesAtTimestamps(timestamps) as unknown as AsyncIterator<{ canvas: HTMLCanvasElement | OffscreenCanvas } | null>
      }
      const result = await iterator.next()
      return result.done || !result.value ? null : (result.value.canvas as CanvasImageSource)
    },
    close() {
      closed = true
      void iterator?.return?.().catch(() => {})
    },
  }
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  sources: FrameSource[],
): void {
  ctx.globalAlpha = 1
  ctx.fillStyle = '#0b0b0a'
  ctx.fillRect(0, 0, width, height)
  for (const source of sources) {
    if (!isActive(source.clip, time)) continue
    const alpha = clipOpacityAt(source.clip, time - source.clip.start)
    if (source.kind === 'image' && source.image) {
      ctx.globalAlpha = alpha
      const image = source.image as { width: number; height: number }
      const drawWidth = image.width
      const drawHeight = image.height
      if (!drawWidth || !drawHeight) continue
      const scale = Math.min(width / drawWidth, height / drawHeight)
      ctx.drawImage(
        source.image,
        (width - drawWidth * scale) / 2,
        (height - drawHeight * scale) / 2,
        drawWidth * scale,
        drawHeight * scale,
      )
      ctx.globalAlpha = 1
      continue
    }
    if (source.kind === 'video' && source.current) {
      ctx.globalAlpha = alpha
      ctx.drawImage(source.current, 0, 0, width, height)
      ctx.globalAlpha = 1
    }
  }
}

let audioContext: OfflineAudioContext | null = null

function decodeContext(): OfflineAudioContext {
  if (!audioContext) audioContext = new OfflineAudioContext(2, 1, SAMPLE_RATE)
  return audioContext
}

/** 先把素材解码成 AudioBuffer；视频里的音轨走 mediabunny 兜底。 */
async function loadAudioBuffer(url: string): Promise<AudioBuffer | null> {
  let blob: Blob
  try {
    blob = await blobFor(url)
  } catch {
    return null
  }
  const context = decodeContext()
  try {
    const bytes = await blob.arrayBuffer()
    return await context.decodeAudioData(bytes)
  } catch {
    // 视频容器里的音轨通常解不开，用 mediabunny 逐包取。
  }
  try {
    const { ALL_FORMATS, AudioBufferSink, BlobSource, Input } = await loadBunny()
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
    const track = await input.getPrimaryAudioTrack()
    if (!track) return null
    const sink = new AudioBufferSink(track)
    const chunks: Array<{ buffer: AudioBuffer; timestamp: number }> = []
    for await (const wrapped of sink.buffers()) {
      chunks.push({ buffer: wrapped.buffer, timestamp: wrapped.timestamp })
    }
    if (!chunks.length) return null
    const duration = Math.max(...chunks.map((chunk) => chunk.timestamp + chunk.buffer.duration))
    const length = Math.max(1, Math.ceil(duration * SAMPLE_RATE))
    const mixed = context.createBuffer(2, length, SAMPLE_RATE)
    for (const chunk of chunks) {
      const offset = Math.round(chunk.timestamp * SAMPLE_RATE)
      const sourceChannels = chunk.buffer.numberOfChannels
      for (let channel = 0; channel < 2; channel += 1) {
        const from = chunk.buffer.getChannelData(Math.min(channel, sourceChannels - 1))
        const to = mixed.getChannelData(channel)
        const count = Math.min(from.length, to.length - offset)
        if (count > 0) to.set(from.subarray(0, count), offset)
      }
    }
    return mixed
  } catch {
    return null
  }
}

async function mixAudio(
  project: EditProject,
  duration: number,
  options: ExportOptions,
): Promise<AudioBuffer | null> {
  const clips: Array<{ clip: TimelineClip; muted: boolean }> = []
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.kind === 'image' || clip.kind === 'animation') continue
      clips.push({ clip, muted: !!track.muted })
    }
  }
  if (!clips.length) return null

  const active = clips.filter((item) => !item.muted)
  if (!active.length) return null
  const urls = [...new Set(active.map((item) => item.clip.url))]
  const decoded = await Promise.all(urls.map(async (url) => [url, await loadAudioBuffer(url)] as const))
  throwIfAborted(options.signal)
  const bufferCache = new Map(decoded)
  const usable: Array<{ clip: TimelineClip; buffer: AudioBuffer }> = []
  for (const item of active) {
    const buffer = bufferCache.get(item.clip.url)
    if (buffer) usable.push({ clip: item.clip, buffer })
  }
  options.onProgress?.(0.05, '准备音频')
  if (!usable.length) return null

  const frames = Math.max(1, Math.ceil(duration * SAMPLE_RATE))
  const offline = new OfflineAudioContext(2, frames, SAMPLE_RATE)
  let scheduled = 0
  for (const { clip, buffer } of usable) {
    const offset = Math.max(0, clip.trimStart || 0)
    const playLength = Math.min(clip.duration, Math.max(0, buffer.duration - offset))
    if (playLength <= 0.01) continue
    const source = offline.createBufferSource()
    source.buffer = buffer
    const gain = offline.createGain()
    if (clip.volumeKeyframes?.length) {
      const count = Math.max(2, Math.ceil(playLength * 30) + 1)
      const curve = new Float32Array(count)
      for (let index = 0; index < count; index += 1) {
        curve[index] = clipVolumeAt(clip, (index / (count - 1)) * playLength)
      }
      gain.gain.setValueCurveAtTime(curve, Math.max(0, clip.start), playLength)
    } else {
      gain.gain.value = clipVolumeAt(clip, 0)
    }
    source.connect(gain)
    gain.connect(offline.destination)
    source.start(Math.max(0, clip.start), offset, playLength)
    scheduled += 1
  }
  if (!scheduled) return null
  return offline.startRendering()
}

function drawCaption(
  ctx: CanvasRenderingContext2D,
  project: EditProject,
  width: number,
  height: number,
  time: number,
) {
  const cue = (project.captions || []).find(
    (item) => time >= item.start && time < item.start + item.duration,
  )
  if (!cue?.text.trim()) return
  const fontSize = Math.max(20, Math.round(height * 0.045))
  const lineHeight = Math.round(fontSize * 1.4)
  const maxWidth = width * 0.84
  ctx.save()
  ctx.font = `600 ${fontSize}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'bottom'
  ctx.lineJoin = 'round'
  const lines: string[] = []
  for (const paragraph of cue.text.split('\n')) {
    let line = ''
    for (const character of paragraph) {
      const candidate = line + character
      if (line && ctx.measureText(candidate).width > maxWidth) {
        lines.push(line)
        line = character
      } else line = candidate
    }
    lines.push(line)
  }
  const bottom = height * 0.92
  lines.forEach((line, index) => {
    const y = bottom - (lines.length - index - 1) * lineHeight
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.86)'
    ctx.lineWidth = Math.max(3, fontSize * 0.12)
    ctx.strokeText(line, width / 2, y, maxWidth)
    ctx.fillStyle = '#fff'
    ctx.fillText(line, width / 2, y, maxWidth)
  })
  ctx.restore()
}

export async function exportProjectVideo(
  project: EditProject,
  options: ExportOptions = {},
): Promise<ExportResult> {
  assertExportableClips(project)
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('当前浏览器不支持 WebCodecs，无法在本地导出视频')
  }
  const info = exportFormatInfo(options.format)
  const bunny = await loadBunny()
  if (!(await bunny.canEncode(info.videoCodec))) {
    const codecName = info.videoCodec === 'avc' ? 'H.264' : 'VP9'
    throw new Error(`当前浏览器没有可用的 ${codecName} 编码器，无法导出 ${info.label}`)
  }
  if (info.audioCodec === 'opus' && !(await bunny.canEncode('opus'))) {
    throw new Error('当前浏览器没有可用的 Opus 编码器，无法导出 WebM')
  }

  const motionProject = await materializeMotionClips(project, options)
  const animated = await materializeAnimationClips(motionProject, options)
  const exportProject = animated.project
  try {
    return await encodeProject(exportProject, options, info)
  } finally {
    await animated.cleanup()
  }
}

async function encodeProject(
  exportProject: EditProject,
  options: ExportOptions,
  info: ExportFormatInfo,
): Promise<ExportResult> {
  const duration = Math.max(1, projectDuration(exportProject))
  const fps = Math.max(12, Math.min(60, Math.round(exportProject.fps || 30)))
  const { width, height } = exportOutputSize(exportProject)
  const totalFrames = Math.max(1, Math.ceil(duration * fps))

  options.onProgress?.(0.04, '读取素材与音频')
  // 素材解码与音频混音互不依赖，同时准备，减少导出前的串行等待。
  const [sourceResult, audioResult] = await Promise.allSettled([
    buildFrameSources(exportProject, width, height),
    mixAudio(exportProject, duration, options).catch((error) => {
      if ((error as DOMException)?.name === 'AbortError') throw error
      return null
    }),
  ])
  if (sourceResult.status === 'rejected') throw sourceResult.reason
  const sources = sourceResult.value

  try {
    if (audioResult.status === 'rejected') throw audioResult.reason
    const mixed: AudioBuffer | null = audioResult.value
    throwIfAborted(options.signal)

    for (const source of sources) {
      if (source.kind === 'video' && source.sink) {
        source.cursor = buildVideoCursor(source, fps, totalFrames)
      }
    }
    const videoSources = sources.filter((source) => source.cursor)

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('无法创建导出画布')

    const { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, MovOutputFormat, Output, WebMOutputFormat } = await loadBunny()
    const target = new BufferTarget()
    const container = info.id === 'webm'
      ? new WebMOutputFormat()
      : info.id === 'mov'
        ? new MovOutputFormat({ fastStart: 'in-memory' })
        : new Mp4OutputFormat({ fastStart: 'in-memory' })
    const output = new Output({ format: container, target })
    const bitrate = Math.round(width * height * fps * 0.14)
    const videoSource = new CanvasSource(canvas, {
      codec: info.videoCodec,
      bitrate: Math.max(2_000_000, Math.min(64_000_000, bitrate)),
      keyFrameInterval: 1,
    })
    output.addVideoTrack(videoSource)

    let audioSource: AudioBufferSource | null = null
    if (mixed) {
      audioSource = new AudioBufferSource({ codec: info.audioCodec, bitrate: 192_000 })
      output.addAudioTrack(audioSource)
    }

    await output.start()
    try {
      let pendingAdd: Promise<void> | null = null
      for (let frame = 0; frame < totalFrames; frame += 1) {
        throwIfAborted(options.signal)
        const time = frame / fps
        // 只推进本帧真正可见的视频片段；解码流水线已提前解出后续帧。
        if (videoSources.length) {
          const active = videoSources.filter((source) => isActive(source.clip, time))
          if (active.length) {
            await Promise.all(active.map(async (source) => {
              source.current = source.cursor ? await source.cursor.next() : null
            }))
          }
        }
        drawFrame(ctx, width, height, time, sources)
        drawCaption(ctx, exportProject, width, height, time)
        // CanvasSource.add 会同步抓取当前画布，再在内部等待编码背压；
        // 绘制下一帧可与上一帧编码重叠，但调用 add 的顺序保持不变。
        if (pendingAdd) await pendingAdd
        pendingAdd = videoSource.add(time, 1 / fps)
        pendingAdd.catch(() => {})
        if (frame % 6 === 0 || frame === totalFrames - 1) {
          options.onProgress?.(0.1 + (frame / totalFrames) * 0.85, `渲染 ${frame + 1}/${totalFrames} 帧`)
        }
      }
      if (pendingAdd) await pendingAdd
      if (audioSource && mixed) await audioSource.add(mixed)
      options.onProgress?.(0.97, `封装 ${info.label}`)
      await output.finalize()
    } catch (error) {
      await output.cancel().catch(() => {})
      throw error
    }

    const buffer = target.buffer
    if (!buffer) throw new Error('导出失败：没有拿到视频数据')
    options.onProgress?.(1, '完成')
    return {
      blob: new Blob([buffer], { type: info.mime }),
      width,
      height,
      duration,
      hasAudio: !!mixed,
      format: info.id,
      mime: info.mime,
      extension: info.extension,
    }
  } finally {
    // 取消或失败时也要放掉位图、解码器与 blob URL，否则连续导出会越积越多。
    for (const source of sources) {
      source.cursor?.close()
      source.dispose?.()
    }
  }
}

/** 独立重读最终 MP4，而不是把编码器自己的返回值当成校验结果。 */
export async function inspectExportedVideo(blob: Blob): Promise<{
  width?: number
  height?: number
  duration?: number
  hasAudio?: boolean
}> {
  const { ALL_FORMATS, BlobSource, Input } = await loadBunny()
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS })
  try {
    const [videoTrack, audioTrack, duration] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
      input.computeDuration(),
    ])
    return {
      width: videoTrack?.displayWidth,
      height: videoTrack?.displayHeight,
      duration,
      hasAudio: !!audioTrack,
    }
  } finally {
    input.dispose()
  }
}
