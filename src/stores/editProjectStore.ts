import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { cloneMotionProject, discardMotionProject } from '@/api/motion'
import { archiveProjectConversation, restoreArchivedConversation } from '@/stores/agentConversationBridge'
import type { AgentConversation } from '@/types/agent'
import {
  AUDIO_CLIP_SECONDS,
  IMAGE_CLIP_SECONDS,
  MOTION_CLIP_SECONDS,
  type AnimationSourceType,
  type CaptionCue,
  type ClipKeyframe,
  type ProjectVersion,
  type ProjectVersionSnapshot,
  MAX_PROJECT_SECONDS,
  MIN_CLIP_SECONDS,
  VIDEO_CLIP_SECONDS,
  trackKindForAsset,
  type EditProject,
  type EditTrack,
  type EditTrackKind,
  type ProjectAsset,
  type ProjectAssetKind,
  type TimelineClip,
} from '@/types/edit'

const STORAGE_KEY = 'onestep_edit_projects_v1'
const TRASH_STORAGE_KEY = 'onestep_edit_trash_v1'
const MAX_PROJECTS = 30
const DEFAULT_DURATION = 5
/** 回收站保留 14 天，到期自动永久清理。 */
export const TRASH_RETENTION_MS = 14 * 24 * 60 * 60 * 1000

export interface TrashProjectEntry {
  id: string
  project: EditProject
  /** 删除项目时一并归档的关联对话，用于还原时重建双向关联。 */
  conversation: AgentConversation | null
  deletedAt: number
  expiresAt: number
}

export interface AutoAlignApplyInput {
  captions?: Array<{ text: string; start: number; duration: number }>
  cuts?: Array<{ clipId: string; start: number; duration: number }>
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function loadTrash(): TrashProjectEntry[] {
  try {
    const raw = localStorage.getItem(TRASH_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const now = Date.now()
    const loaded = parsed
      .filter((entry) => entry && typeof entry.id === 'string' && entry.project && isProject(entry.project))
      .map((entry) => ({
        id: entry.id,
        project: normalizeProject(entry.project),
        conversation: entry.conversation && typeof entry.conversation.id === 'string'
          ? entry.conversation as AgentConversation
          : null,
        deletedAt: Number(entry.deletedAt) || now,
        expiresAt: Number(entry.expiresAt) || (Number(entry.deletedAt) || now) + TRASH_RETENTION_MS,
      }))
    const active = loaded.filter((entry) => entry.expiresAt > now)
    // 加载时把已超过 14 天的条目真正从存储里清掉，而不只是内存里过滤。
    if (active.length !== loaded.length) {
      try {
        localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(active))
      } catch {
        // 清理写失败不阻塞加载；后续操作会再次持久化。
      }
    }
    return active.sort((a, b) => b.deletedAt - a.deletedAt)
  } catch {
    return []
  }
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function defaultTracks(): EditTrack[] {
  return [{ id: makeId('trk'), kind: 'video', name: '轨道 1', clips: [] }]
}

function isProject(value: any): value is EditProject {
  return (
    value &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    Array.isArray(value.tracks) &&
    Array.isArray(value.assets)
  )
}

/** 旧版本渲染后会把片段变成普通视频并丢掉 motionId；从稳定文件名恢复来源工程。 */
export function motionIdFromRenderUrl(url: string): string {
  // 工程 id 本身带 `motion_` 前缀，恢复时必须整段取回，否则预览地址会指向不存在的目录。
  const match = String(url || '').match(/(?:^|\/)(motion_[A-Za-z0-9._-]+?)-\d{10,}\.mp4(?:[?#]|$)/)
  return match?.[1] || ''
}

/** 动效工程在剪辑台必须始终走 live 动效引擎 预览，而不是某次导出的 MP4 快照。 */
export function motionEntryUrl(projectId: string): string {
  // 目录式地址让 index.html 里的 assets/... 相对路径在预览时也能正确解析。
  return `/local/motion/view/${encodeURIComponent(projectId)}/index.html`
}

/** 动效片段的地址一律重建成目录式 live 预览：媒体相对路径可解析，也不会指向旧 MP4。 */
function normalizeLiveMotionUrl(motionId: string): string {
  return motionEntryUrl(motionId)
}

/**
 * 旧版渲染把动效片段替换成了视频文件：一旦那次渲染是空白或过期产物，剪辑台就只剩背景板，
 * 而且后续重新渲染也找不到可替换的片段。加载时把这类片段恢复成 live 动效工程。
 */
export function restoreLiveMotionClip(clip: TimelineClip): TimelineClip {
  if (clip.kind !== 'video') return clip
  // 只有“已渲染的动效 MP4”才恢复成 live 工程；用户主动替换成的普通视频必须保留。
  const motionId = motionIdFromRenderUrl(clip.url)
  if (!motionId) return clip
  return {
    ...clip,
    kind: 'motion',
    motionId,
    url: motionEntryUrl(motionId),
    thumbnail: undefined,
    trimStart: 0,
  }
}

/** 动效片段的工程时长（秒）；旧数据没有记录素材时长时返回 0。 */
export function motionSourceDuration(project: EditProject, clip: TimelineClip): number {
  if (clip.kind !== 'motion') return 0
  const asset = clip.assetId
    ? project.assets.find((item) => item.id === clip.assetId)
    : project.assets.find((item) => item.motionId === clip.motionId || item.url === clip.url)
  return Number(asset?.duration) || 0
}

/** 动效片段不能超过工程时长：超出部分没有画面，导出会失败或停在尾帧。 */
function clampMotionClipWindow(project: EditProject, clip: TimelineClip) {
  if (clip.kind !== 'motion') return
  const source = motionSourceDuration(project, clip)
  if (!(source > 0)) return
  const offset = Math.max(0, clip.trimStart || 0)
  const available = source - offset
  if (available <= 0) {
    clip.trimStart = 0
    clip.duration = Math.max(MIN_CLIP_SECONDS, source)
    return
  }
  if (clip.duration > available + 0.001) {
    clip.duration = Math.max(MIN_CLIP_SECONDS, Math.min(clip.duration, available))
  }
}

/** 允许首尾相接，只有真正的时间交叠才算冲突。 */
function rangesOverlap(aStart: number, aDuration: number, bStart: number, bDuration: number): boolean {
  return aStart < bStart + bDuration - 0.001 && bStart < aStart + aDuration - 0.001
}

/**
 * 同一轨道不允许两个片段叠在一起。
 * 旧数据若已经重叠，加载时按起点顺序把后面的片段顺延，避免刷新后仍然叠放。
 */
function normalizeTrackOverlaps(tracks: EditTrack[]) {
  for (const track of tracks) {
    track.clips.sort((a, b) => a.start - b.start)
    let cursor = 0
    for (const clip of track.clips) {
      if (clip.start < cursor - 0.001) clip.start = cursor
      cursor = Math.max(cursor, clip.start + clip.duration)
    }
  }
}

/**
 * 在轨道上找离目标位置最近的空档。
 * 拖到已占用的位置时不会叠上去，而是吸附到左/右最近的空隙。
 */
function freeStartNear(
  track: EditTrack,
  duration: number,
  desired: number,
  ignoreClipId?: string,
): number {
  const others = track.clips
    .filter((clip) => clip.id !== ignoreClipId)
    .sort((a, b) => a.start - b.start)
  const limit = Math.max(0, MAX_PROJECT_SECONDS - duration)
  const target = Math.max(0, Math.min(limit, desired))
  const fits = (start: number) =>
    start >= -0.001 &&
    start <= limit + 0.001 &&
    others.every((clip) => !rangesOverlap(start, duration, clip.start, clip.duration))
  if (fits(target)) return target
  const candidates = [0]
  for (const clip of others) {
    candidates.push(clip.start + clip.duration)
    candidates.push(Math.max(0, clip.start - duration))
  }
  if (others.length) {
    const tail = others[others.length - 1]
    candidates.push(tail.start + tail.duration)
  }
  const valid = candidates.filter((start) => fits(start))
  if (valid.length) {
    return valid.sort(
      (a, b) => Math.abs(a - target) - Math.abs(b - target) || a - b,
    )[0]
  }
  return Math.max(0, ...others.map((clip) => clip.start + clip.duration))
}

/**
 * 在指定位置为片段腾出空间：只推动真正与目标区间相撞的片段，
 * 后面的片段按顺序接力后移。这样拖到哪就从哪开始，不会跳到远处的空档。
 */
function makeRoom(
  track: EditTrack,
  start: number,
  duration: number,
  excludeIds?: Set<string>,
) {
  const end = start + duration
  let cursor = end
  const sorted = track.clips
    .filter((clip) => !excludeIds?.has(clip.id))
    .sort((a, b) => a.start - b.start)
  for (const clip of sorted) {
    if (clip.start + clip.duration <= start + 0.001) continue
    if (clip.start >= cursor - 0.001) break
    clip.start = cursor
    cursor = clip.start + clip.duration
  }
}

function clampClipChange(
  track: EditTrack,
  clip: TimelineClip,
  desiredStart: number,
  desiredDuration: number,
): { start: number; duration: number } {
  const oldStart = clip.start
  const oldEnd = clip.start + clip.duration
  const nextStart = Math.max(0, Math.min(MAX_PROJECT_SECONDS, desiredStart))
  const nextDuration = Math.max(MIN_CLIP_SECONDS, Math.min(MAX_PROJECT_SECONDS, desiredDuration))
  const nextEnd = nextStart + nextDuration
  const endFixed = Math.abs(nextEnd - oldEnd) < 0.01
  const startFixed = Math.abs(nextStart - oldStart) < 0.01
  const others = track.clips.filter((item) => item.id !== clip.id)

  // 左侧裁剪：结束点不动，起点只能停在上一段结尾之后。
  if (endFixed && !startFixed) {
    const floor = Math.max(
      0,
      ...others
        .filter((item) => item.start + item.duration <= oldStart + 0.01)
        .map((item) => item.start + item.duration),
    )
    const start = Math.max(floor, Math.min(nextStart, oldEnd - MIN_CLIP_SECONDS))
    return { start, duration: Math.max(MIN_CLIP_SECONDS, oldEnd - start) }
  }

  // 右侧裁剪：起点不动，结束点只能停在下一段开始之前。
  if (startFixed) {
    const ceiling = Math.min(
      MAX_PROJECT_SECONDS,
      ...others
        .filter((item) => item.start >= oldEnd - 0.01)
        .map((item) => item.start),
    )
    const duration = Math.max(
      MIN_CLIP_SECONDS,
      Math.min(nextDuration, ceiling - oldStart),
    )
    return { start: oldStart, duration }
  }

  // 整段移动：放到最近空档，绝不允许和同轨片段叠放。
  return {
    start: freeStartNear(track, nextDuration, nextStart, clip.id),
    duration: nextDuration,
  }
}

function normalizeProject(value: EditProject): EditProject {
  const tracks = value.tracks
    .filter((track) => track && Array.isArray(track.clips))
    .map((track) => ({
      ...track,
      kind: (['video', 'overlay', 'audio'].includes(track.kind) ? track.kind : 'video') as EditTrackKind,
      clips: track.clips
        .filter((clip) => clip && typeof clip.url === 'string')
        .map((clip) => {
          const recoveredMotionId = clip.kind === 'video'
            ? motionIdFromRenderUrl(clip.url)
            : ''
          const restored = restoreLiveMotionClip({
            ...clip,
            motionId: clip.motionId || recoveredMotionId || undefined,
            start: Math.max(0, Number(clip.start) || 0),
            duration: Math.max(MIN_CLIP_SECONDS, Number(clip.duration) || DEFAULT_DURATION),
            thumbnail: clip.kind === 'motion' ? undefined : clip.thumbnail,
          })
          if (restored.kind === 'motion' && restored.motionId) {
            restored.url = normalizeLiveMotionUrl(restored.motionId)
          }
          return restored
        }),
    }))
  // 轨道按需存在：自动生成的空轨道在加载时收起，但用户手动新增的轨道要保留。
  const kept = tracks.filter((track) => track.clips.length > 0 || track.manual)
  const list = kept.length ? kept : defaultTracks()
  normalizeTrackOverlaps(list)
  list.forEach((track, index) => {
    track.name = `轨道 ${index + 1}`
  })
  const normalized: EditProject = {
    ...value,
    fps: Number(value.fps) || 30,
    aspectRatio: value.aspectRatio || '16:9',
    resolution:
      value.resolution === '4K' || value.resolution === '2K' || value.resolution === '1080P'
        ? value.resolution
        : '768P',
    tracks: list,
    assets: value.assets
      .filter((asset) => asset && typeof asset.url === 'string')
      .map((asset) => {
        const next = { ...asset, thumbnail: asset.kind === 'motion' ? undefined : asset.thumbnail }
        if (next.kind === 'motion' && next.motionId) {
          next.url = normalizeLiveMotionUrl(next.motionId)
        }
        return next
      }),
    captions: Array.isArray(value.captions)
      ? value.captions.filter((cue) => cue && typeof cue.text === 'string').map((cue) => ({
        ...cue,
        start: Math.max(0, Number(cue.start) || 0),
        duration: Math.max(MIN_CLIP_SECONDS, Number(cue.duration) || 3),
      }))
      : [],
    versions: Array.isArray(value.versions) ? value.versions.filter((item) => item?.snapshot).slice(0, 8) : [],
  }
  // 历史项目里动效片段可能长于工程源时长：加载时与编辑时用同一套窗口约束，
  // 避免预览停在尾帧、导出到渲染阶段才被拒绝。
  for (const track of normalized.tracks) {
    for (const clip of track.clips) clampMotionClipWindow(normalized, clip)
  }
  return normalized
}

function loadProjects(): EditProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isProject).map(normalizeProject).sort((a, b) => b.updatedAt - a.updatedAt)
  } catch {
    return []
  }
}

function defaultClipSeconds(kind: ProjectAssetKind): number {
  if (kind === 'audio') return AUDIO_CLIP_SECONDS
  if (kind === 'image') return IMAGE_CLIP_SECONDS
  if (kind === 'motion') return MOTION_CLIP_SECONDS
  return VIDEO_CLIP_SECONDS
}

function clipEnd(clip: TimelineClip): number {
  return clip.start + clip.duration
}

function trackEnd(track: EditTrack): number {
  return track.clips.reduce((end, clip) => Math.max(end, clipEnd(clip)), 0)
}

/**
 * 撤销快照：结构用 JSON 序列化，但长 URL（data:/blob:/http）抽成占位符，
 * 避免每一步操作都把几 MB 的 base64 复制一遍。
 */
const LONG_URL = /^(data:|blob:|https?:)/

function freezeProject(project: EditProject): string {
  const urls: string[] = []
  const data = JSON.stringify(project, (_key, value) => {
    if (typeof value === 'string' && value.length > 256 && LONG_URL.test(value)) {
      const existing = urls.indexOf(value)
      if (existing >= 0) return `__url_${existing}__`
      urls.push(value)
      return `__url_${urls.length - 1}__`
    }
    return value
  })
  return `{"urls":${JSON.stringify(urls)},"data":${JSON.stringify(data)}}`
}

function thawProject(snapshot: string): EditProject {
  const parsed = JSON.parse(snapshot) as { urls: string[]; data: string }
  return JSON.parse(parsed.data, (_key, value) => {
    if (typeof value === 'string' && value.startsWith('__url_') && value.endsWith('__')) {
      return parsed.urls[Number(value.slice(6, -2))] ?? ''
    }
    return value
  }) as EditProject
}

const HISTORY_LIMIT = 40

export function projectDuration(project: EditProject | null): number {
  if (!project) return DEFAULT_DURATION
  const trackEndTime = project.tracks.reduce((value, track) => Math.max(value, trackEnd(track)), 0)
  const captionEndTime = (project.captions || []).reduce(
    (end, cue) => Math.max(end, cue.start + cue.duration),
    0,
  )
  return Math.min(MAX_PROJECT_SECONDS, Math.max(DEFAULT_DURATION, trackEndTime, captionEndTime))
}

export function projectAssetClipCount(project: EditProject | null): number {
  if (!project) return 0
  return project.tracks.reduce((count, track) => count + track.clips.length, 0)
}

export const useEditProjectStore = defineStore('editProject', () => {
  const projects = ref<EditProject[]>(loadProjects())
  const activeProjectId = ref<string>(projects.value[0]?.id || '')
  /** 本地存储写满时置为 true，页面据此提示可能未保存。 */
  const storageError = ref(false)
  /** 回收站：删除的项目连同关联对话保留 14 天，可还原或提前永久删除。 */
  const trash = ref<TrashProjectEntry[]>(loadTrash())
  const sortedTrash = computed(() => [...trash.value].sort((a, b) => b.deletedAt - a.deletedAt))
  /** 撤销栈变化时递增，页面用它来刷新按钮可用状态。 */
  const historyTick = ref(0)
  const history = new Map<string, { undo: string[]; redo: string[] }>()

  function historyBucket(projectId: string) {
    let bucket = history.get(projectId)
    if (!bucket) {
      bucket = { undo: [], redo: [] }
      history.set(projectId, bucket)
    }
    return bucket
  }

  /** 在改动之前调用，记录一次可撤销的步骤。 */
  function recordHistory(project: EditProject) {
    const bucket = historyBucket(project.id)
    bucket.undo.push(freezeProject(project))
    if (bucket.undo.length > HISTORY_LIMIT) bucket.undo.shift()
    bucket.redo.length = 0
    historyTick.value += 1
  }

  function canUndo(projectId: string): boolean {
    return (history.get(projectId)?.undo.length || 0) > 0
  }

  function canRedo(projectId: string): boolean {
    return (history.get(projectId)?.redo.length || 0) > 0
  }

  function undo(projectId: string): boolean {
    const project = getProject(projectId)
    const bucket = historyBucket(projectId)
    const snapshot = bucket.undo.pop()
    if (!project || !snapshot) return false
    bucket.redo.push(freezeProject(project))
    Object.assign(project, thawProject(snapshot))
    project.updatedAt = Date.now()
    historyTick.value += 1
    persist()
    return true
  }

  function redo(projectId: string): boolean {
    const project = getProject(projectId)
    const bucket = historyBucket(projectId)
    const snapshot = bucket.redo.pop()
    if (!project || !snapshot) return false
    bucket.undo.push(freezeProject(project))
    Object.assign(project, thawProject(snapshot))
    project.updatedAt = Date.now()
    historyTick.value += 1
    persist()
    return true
  }

  const sortedProjects = computed(() =>
    [...projects.value].sort((a, b) => b.updatedAt - a.updatedAt),
  )
  const activeProject = computed(
    () => projects.value.find((project) => project.id === activeProjectId.value) || null,
  )

  function persist() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify([...projects.value].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_PROJECTS)),
      )
      storageError.value = false
    } catch {
      // 本地存储写满时不影响当前编辑，但要让用户知道刷新后可能丢失。
      storageError.value = true
    }
  }

  function persistTrash() {
    try {
      localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(trash.value))
    } catch {
      // 回收站写入失败不影响项目本身；再次删除/还原时会重试。
    }
  }

  /** 清理超过 14 天的回收站项目；返回清理条数。 */
  function purgeExpiredTrash(now = Date.now()): number {
    const before = trash.value.length
    const kept = trash.value.filter((entry) => entry.expiresAt > now)
    if (kept.length === before) return 0
    trash.value = kept
    persistTrash()
    return before - kept.length
  }

  function getProject(id: string | null | undefined): EditProject | null {
    if (!id) return null
    return projects.value.find((project) => project.id === id) || null
  }

  function findProjectByConversation(conversationId: string): EditProject | null {
    return projects.value.find((project) => project.conversationId === conversationId) || null
  }

  function createProject(name = '未命名项目', conversationId?: string): EditProject {
    const now = Date.now()
    const project: EditProject = {
      id: makeId('prj'),
      name: name.trim().slice(0, 60) || '未命名项目',
      conversationId,
      // 新项目与当前工作区关联，项目列表按工作区分组。
      workspaceId: useWorkspaceStore().activeId || undefined,
      aspectRatio: '16:9',
      // 默认导出 2K / 60fps：短视频平台与本地回看都够用，需要更高画质可在顶栏切到 4K。
      resolution: '2K',
      fps: 60,
      createdAt: now,
      updatedAt: now,
      tracks: defaultTracks(),
      assets: [],
      captions: [],
      versions: [],
    }
    projects.value.unshift(project)
    activeProjectId.value = project.id
    persist()
    return project
  }

  function deleteProject(id: string) {
    const target = getProject(id)
    if (!target) return
    purgeExpiredTrash()
    // 先把关联对话从会话列表/存储移除并归档，保证项目和对话同步进入回收站，不会出现只删一边。
    const conversation = archiveProjectConversation(id, target.conversationId)
    const snapshot = cloneJson(target)
    snapshot.conversationId = conversation?.id || undefined
    const now = Date.now()
    trash.value = [
      {
        id: snapshot.id,
        project: snapshot,
        conversation: conversation ? cloneJson(conversation) : null,
        deletedAt: now,
        expiresAt: now + TRASH_RETENTION_MS,
      },
      ...trash.value.filter((entry) => entry.id !== snapshot.id),
    ]
    projects.value = projects.value.filter((project) => project.id !== id)
    if (activeProjectId.value === id) activeProjectId.value = projects.value[0]?.id || ''
    persist()
    persistTrash()
  }

  /** 从回收站还原项目；关联对话一并恢复并重建双向关系。 */
  function restoreTrashProject(id: string): EditProject | null {
    purgeExpiredTrash()
    const index = trash.value.findIndex((entry) => entry.id === id)
    if (index < 0) return null
    const entry = trash.value[index]
    trash.value = trash.value.filter((_, itemIndex) => itemIndex !== index)
    const project = normalizeProject(cloneJson(entry.project))
    if (entry.conversation) {
      const restored = restoreArchivedConversation(cloneJson(entry.conversation), project.id)
      restored.projectId = project.id
      project.conversationId = restored.id
    } else {
      // 归档时没有找到关联对话，还原时不能留下指向已删除对话的悬空 id。
      project.conversationId = undefined
    }
    const alreadyExists = projects.value.some((item) => item.id === project.id)
    if (!alreadyExists) projects.value.unshift(project)
    if (!alreadyExists) activeProjectId.value = project.id
    project.updatedAt = Date.now()
    persist()
    persistTrash()
    return alreadyExists ? projects.value.find((item) => item.id === project.id) || null : project
  }

  /** 回收站里再删一次：彻底移除快照，不再保留。 */
  function permanentlyDeleteTrash(id: string): boolean {
    purgeExpiredTrash()
    const before = trash.value.length
    trash.value = trash.value.filter((entry) => entry.id !== id)
    if (trash.value.length === before) return false
    persistTrash()
    return true
  }

  function renameProject(id: string, name: string) {
    const project = getProject(id)
    if (!project) return
    const next = name.trim()
    if (!next) return
    project.name = next.slice(0, 60)
    project.updatedAt = Date.now()
    persist()
  }

  function updateProject(id: string, patch: Partial<Pick<EditProject, 'aspectRatio' | 'resolution' | 'fps' | 'conversationId'>>) {
    const project = getProject(id)
    if (!project) return
    Object.assign(project, patch)
    project.updatedAt = Date.now()
    persist()
  }

  function touch(project: EditProject) {
    project.updatedAt = Date.now()
    // 每次改动推进 revision：导出和并发写入用它判断自己是否落后于最新状态。
    project.revision = (project.revision || 0) + 1
    persist()
  }

  /** 读取项目的当前版本号（旧数据没有时按 0 处理）。 */
  function revisionOf(id: string): number {
    return getProject(id)?.revision || 0
  }

  /**
   * 带上版本的写入：只有版本仍等于调用方看到的版本才执行，
   * 否则返回 false，由调用方提示「内容已更新，请重新操作」。
   */
  function writeIfCurrent(id: string, expectedRevision: number, patch: Partial<EditProject>): boolean {
    const project = getProject(id)
    if (!project) return false
    if ((project.revision || 0) !== expectedRevision) return false
    Object.assign(project, patch)
    touch(project)
    return true
  }

  function nextTrackName(project: EditProject): string {
    let max = 0
    for (const track of project.tracks) {
      const match = /^轨道 (\d+)$/.exec(track.name)
      if (match) max = Math.max(max, Number(match[1]))
    }
    return `轨道 ${max + 1}`
  }

  function kindFitsTrack(assetKind: ProjectAssetKind, track: EditTrack): boolean {
    return assetKind === 'audio' ? track.kind === 'audio' : track.kind !== 'audio'
  }

  /** 轨道顺序变了以后按从上到下重新编号，避免出现「轨道 3」在「轨道 2」上面。 */
  function renumberTracks(project: EditProject) {
    project.tracks.forEach((track, index) => {
      track.name = `轨道 ${index + 1}`
    })
  }

  function insertTrack(project: EditProject, track: EditTrack) {
    if (track.kind === 'audio') {
      project.tracks.push(track)
    } else {
      // 画面轨道保持在音频轨道上方。
      const audioIndex = project.tracks.findIndex((item) => item.kind === 'audio')
      if (audioIndex < 0) project.tracks.push(track)
      else project.tracks.splice(audioIndex, 0, track)
    }
    renumberTracks(project)
  }

  /** 同类轨道里找一条这段时间空着的；都占了就新开一条。 */
  function ensureTrackFor(
    project: EditProject,
    kind: EditTrackKind,
    at: number,
    duration: number,
  ): EditTrack {
    const end = at + duration
    const free = project.tracks.find(
      (track) =>
        track.kind === kind &&
        track.clips.every(
          (clip) => end <= clip.start + 0.001 || at >= clip.start + clip.duration - 0.001,
        ),
    )
    if (free) return free
    const track: EditTrack = {
      id: makeId('trk'),
      kind,
      name: nextTrackName(project),
      clips: [],
      ...(kind === 'audio' ? { muted: false } : {}),
    }
    insertTrack(project, track)
    return track
  }

  /** 这段时间在轨道上是否空着（允许首尾相接）。 */
  function trackFreeAt(track: EditTrack, at: number, end: number): boolean {
    return track.clips.every(
      (clip) => end <= clip.start + 0.001 || at >= clip.start + clip.duration - 0.001,
    )
  }

  function kindTail(project: EditProject, assetKind: ProjectAssetKind): number {
    return project.tracks.reduce(
      (end, track) => (kindFitsTrack(assetKind, track) ? Math.max(end, trackEnd(track)) : end),
      0,
    )
  }

  /** 为逐镜动画建立独立画面轨道，交叉淡化时相邻镜头可以安全重叠。 */
  function createTrack(projectId: string, kind: EditTrackKind = 'video'): EditTrack | null {
    const project = getProject(projectId)
    if (!project) return null
    recordHistory(project)
    const track: EditTrack = {
      id: makeId('trk'),
      kind,
      name: nextTrackName(project),
      clips: [],
      manual: true,
      ...(kind === 'audio' ? { muted: false } : {}),
    }
    insertTrack(project, track)
    touch(project)
    return track
  }

  /** 把素材加入项目素材库，并追加到对应轨道末尾。 */
  function appendAsset(
    projectId: string,
    input: Omit<ProjectAsset, 'id' | 'createdAt'> & { id?: string; createdAt?: number },
    options: {
      at?: number
      trackId?: string
      duration?: number
      batchId?: string
      storyOrder?: number
      generationId?: string
      /** 逐镜制作创建模板工程时允许片段先按镜头时长入轨，写完源码后再同步工程时长。 */
      allowBeyondSource?: boolean
    } = {},
  ): TimelineClip | null {
    const project = getProject(projectId)
    if (!project) return null
    recordHistory(project)

    const existing = project.assets.find(
      (asset) => asset.url === input.url && asset.kind === input.kind,
    )
    const asset: ProjectAsset = existing || {
      ...input,
      // 动效模板库 封面只用于模板浏览，不能盖在 HTML 首帧或渲染后的 MP4 上。
      thumbnail: input.kind === 'motion' ? undefined : input.thumbnail,
      id: input.id || makeId('ast'),
      createdAt: input.createdAt || Date.now(),
    }
    if (!existing) project.assets.unshift(asset)

    let duration = Math.min(
      MAX_PROJECT_SECONDS,
      Math.max(MIN_CLIP_SECONDS, options.duration || asset.duration || defaultClipSeconds(asset.kind)),
    )
    if (asset.kind === 'motion' && !options.allowBeyondSource) {
      const sourceDuration = Number(asset.duration) || 0
      if (sourceDuration > 0) {
        duration = Math.min(duration, Math.max(MIN_CLIP_SECONDS, sourceDuration))
      }
    }
    const picked = options.trackId
      ? project.tracks.find((track) => track.id === options.trackId)
      : undefined
    const fits = picked && kindFitsTrack(asset.kind, picked) ? picked : undefined
    const hasExplicitAt = typeof options.at === 'number' && Number.isFinite(options.at)
    const start = Math.max(
      0,
      Math.min(
        MAX_PROJECT_SECONDS - duration,
        options.at ?? (fits ? trackEnd(fits) : kindTail(project, asset.kind)),
      ),
    )
    if (fits && hasExplicitAt) {
      // 拖到哪就加到哪：和现有片段相撞时先把它们顺延，而不是换一条轨道。
      makeRoom(fits, start, duration)
    }
    const target =
      fits && trackFreeAt(fits, start, start + duration) ? fits : undefined
    const track = target || ensureTrackFor(project, trackKindForAsset(asset.kind), start, duration)
    const clip: TimelineClip = {
      id: makeId('clip'),
      assetId: asset.id,
      kind: asset.kind,
      name: asset.name,
      url: asset.url,
      thumbnail: asset.thumbnail,
      start,
      duration,
      trimStart: 0,
      volume: asset.kind === 'audio' ? 1 : undefined,
      opacity: asset.kind === 'image' || asset.kind === 'animation' ? 1 : undefined,
      code: asset.code,
      codeLanguage: asset.codeLanguage,
      motionId: asset.motionId,
      batchId: options.batchId,
      storyOrder: options.storyOrder,
      generationId: options.generationId,
    }
    track.clips.push(clip)
    touch(project)
    return clip
  }

  function hasAssetUrl(projectId: string, url: string): boolean {
    const project = getProject(projectId)
    return !!project?.assets.some((asset) => asset.url === url)
  }

  function addAssetOnly(projectId: string,
    input: Omit<ProjectAsset, 'id' | 'createdAt'>,
  ): ProjectAsset | null {
    const project = getProject(projectId)
    if (!project) return null
    const existing = project.assets.find(
      (asset) => asset.url === input.url && asset.kind === input.kind,
    )
    if (existing) return existing
    const asset: ProjectAsset = {
      ...input,
      thumbnail: input.kind === 'motion' ? undefined : input.thumbnail,
      id: makeId('ast'),
      createdAt: Date.now(),
    }
    project.assets.unshift(asset)
    touch(project)
    return asset
  }

  function addAssetToTrack(projectId: string, assetId: string, trackId?: string): TimelineClip | null {
    const project = getProject(projectId)
    const asset = project?.assets.find((item) => item.id === assetId)
    if (!project || !asset) return null
    return appendAsset(projectId, asset, { trackId })
  }

  /**
   * 删除素材：素材库里的条目和引用它的片段一起移除，避免留下打不开的空片段。
   * 原始文件仍在磁盘/远端，删除只影响这个剪辑项目。
   */
  function removeAsset(projectId: string, assetId: string): boolean {
    const project = getProject(projectId)
    const asset = project?.assets.find((item) => item.id === assetId)
    if (!project || !asset) return false
    recordHistory(project)
    project.assets = project.assets.filter((item) => item.id !== assetId)
    for (const track of project.tracks) {
      track.clips = track.clips.filter(
        (clip) => clip.assetId !== assetId && !(clip.assetId == null && clip.url === asset.url),
      )
    }
    touch(project)
    return true
  }

  /** 这个素材当前在时间轴上有几段，用于删除前提示。 */
  function assetUsageCount(project: EditProject, assetId: string): number {
    const asset = project.assets.find((item) => item.id === assetId)
    let count = 0
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.assetId === assetId) count += 1
        else if (clip.assetId == null && asset && clip.url === asset.url) count += 1
      }
    }
    return count
  }

  function findClip(project: EditProject, clipId: string): { track: EditTrack; clip: TimelineClip } | null {
    for (const track of project.tracks) {
      const clip = track.clips.find((item) => item.id === clipId)
      if (clip) return { track, clip }
    }
    return null
  }

  function updateClip(
    projectId: string,
    clipId: string,
    patch: Partial<Pick<TimelineClip, 'start' | 'duration' | 'trimStart' | 'volume' | 'opacity' | 'name'>>,
  ) {
    const project = getProject(projectId)
    if (!project) return
    const found = findClip(project, clipId)
    if (!found) return
    recordHistory(project)
    const { track, clip } = found
    const nextStart = typeof patch.start === 'number' ? patch.start : clip.start
    const nextDuration = typeof patch.duration === 'number' ? patch.duration : clip.duration
    if (typeof patch.start === 'number' || typeof patch.duration === 'number') {
      const bounded = clampClipChange(track, clip, nextStart, nextDuration)
      clip.start = bounded.start
      clip.duration = bounded.duration
    }
    if (typeof patch.trimStart === 'number') clip.trimStart = Math.max(0, patch.trimStart)
    clampMotionClipWindow(project, clip)
    if (typeof patch.volume === 'number') clip.volume = Math.max(0, Math.min(1, patch.volume))
    if (typeof patch.opacity === 'number') clip.opacity = Math.max(0, Math.min(1, patch.opacity))
    if (typeof patch.name === 'string' && patch.name.trim()) clip.name = patch.name.trim().slice(0, 80)
    touch(project)
  }

  function updateClipKeyframes(
    projectId: string,
    clipId: string,
    property: 'volume' | 'opacity',
    keyframes: ClipKeyframe[],
  ) {
    const project = getProject(projectId)
    const found = project ? findClip(project, clipId) : null
    if (!project || !found) return
    recordHistory(project)
    const points = keyframes.map((point) => ({
      id: point.id || makeId('kf'),
      time: Math.max(0, Math.min(found.clip.duration, Number(point.time) || 0)),
      value: Math.max(0, Math.min(1, Number(point.value) || 0)),
      easing: point.easing || 'linear',
    })).sort((a, b) => a.time - b.time)
    if (property === 'volume') found.clip.volumeKeyframes = points
    else found.clip.opacityKeyframes = points
    touch(project)
  }

  function addCaption(
    projectId: string,
    input: { text: string; start: number; duration?: number },
  ): CaptionCue | null {
    const project = getProject(projectId)
    const text = input.text.trim()
    if (!project || !text) return null
    recordHistory(project)
    const cue: CaptionCue = {
      id: makeId('cap'),
      text: text.slice(0, 500),
      start: Math.max(0, Math.min(MAX_PROJECT_SECONDS, input.start)),
      duration: Math.max(MIN_CLIP_SECONDS, Math.min(MAX_PROJECT_SECONDS, input.duration || 3)),
    }
    project.captions ||= []
    project.captions.push(cue)
    project.captions.sort((a, b) => a.start - b.start)
    touch(project)
    return cue
  }

  function updateCaption(projectId: string, captionId: string, patch: Partial<Omit<CaptionCue, 'id'>>) {
    const project = getProject(projectId)
    const cue = project?.captions?.find((item) => item.id === captionId)
    if (!project || !cue) return
    recordHistory(project)
    if (typeof patch.text === 'string' && patch.text.trim()) cue.text = patch.text.trim().slice(0, 500)
    if (typeof patch.start === 'number' && Number.isFinite(patch.start)) {
      cue.start = Math.max(0, Math.min(MAX_PROJECT_SECONDS, patch.start))
    }
    if (typeof patch.duration === 'number' && Number.isFinite(patch.duration)) {
      cue.duration = Math.max(MIN_CLIP_SECONDS, Math.min(MAX_PROJECT_SECONDS, patch.duration))
    }
    project.captions?.sort((a, b) => a.start - b.start)
    touch(project)
  }

  function removeCaption(projectId: string, captionId: string) {
    const project = getProject(projectId)
    if (!project?.captions?.some((item) => item.id === captionId)) return
    recordHistory(project)
    project.captions = project.captions?.filter((item) => item.id !== captionId)
    touch(project)
  }

  function snapshotOf(project: EditProject): ProjectVersionSnapshot {
    return JSON.parse(JSON.stringify({
      name: project.name,
      aspectRatio: project.aspectRatio,
      resolution: project.resolution,
      fps: project.fps,
      tracks: project.tracks,
      captions: project.captions || [],
    })) as ProjectVersionSnapshot
  }

  function saveVersion(projectId: string, label: string): ProjectVersion | null {
    const project = getProject(projectId)
    if (!project) return null
    const version: ProjectVersion = {
      id: makeId('ver'),
      label: label.trim().slice(0, 60) || `版本 ${(project.versions?.length || 0) + 1}`,
      createdAt: Date.now(),
      snapshot: snapshotOf(project),
    }
    project.versions = [version, ...(project.versions || [])].slice(0, 8)
    touch(project)
    return version
  }

  function restoreVersion(projectId: string, versionId: string): boolean {
    const project = getProject(projectId)
    const version = project?.versions?.find((item) => item.id === versionId)
    if (!project || !version) return false
    recordHistory(project)
    const snapshot = JSON.parse(JSON.stringify(version.snapshot)) as ProjectVersionSnapshot
    project.name = snapshot.name
    project.aspectRatio = snapshot.aspectRatio
    project.resolution = snapshot.resolution
    project.fps = snapshot.fps
    project.tracks = snapshot.tracks
    project.captions = snapshot.captions
    touch(project)
    return true
  }

  function removeVersion(projectId: string, versionId: string) {
    const project = getProject(projectId)
    if (!project?.versions?.some((item) => item.id === versionId)) return
    project.versions = project.versions.filter((item) => item.id !== versionId)
    touch(project)
  }

  interface ClipAssetReplacement {
    clipId: string
    input: {
      kind: 'image' | 'video'
      url: string
      thumbnail?: string
      duration?: number
      name?: string
    }
    expectedUrl: string
    /** 允许动效工程/代码动画片段原位改成视频/图片，校验时按原片段类型比对。 */
    expectedKind?: TimelineClip['kind']
  }

  /**
   * 一次性替换本轮全部已生成目标。先校验所有 clipId + 原 URL + revision，
   * 再记一步历史并统一递增版本，避免多选时前一次写入让后一次写入失效。
   */
  function replaceClipAssets(
    projectId: string,
    replacements: ClipAssetReplacement[],
    expectedRevision?: number,
  ): { status: 'applied' | 'stale' | 'missing'; appliedClipIds: string[] } {
    const project = getProject(projectId)
    if (!project) return { status: 'missing', appliedClipIds: [] }
    if (!replacements.length) return { status: 'applied', appliedClipIds: [] }
    if (expectedRevision !== undefined && (project.revision || 0) !== expectedRevision) {
      return { status: 'stale', appliedClipIds: [] }
    }
    const targets = replacements.map((replacement) => ({
      replacement,
      found: findClip(project, replacement.clipId),
    }))
    if (targets.some((target) => !target.found)) return { status: 'missing', appliedClipIds: [] }
    if (targets.some((target) =>
      target.found?.clip.url !== target.replacement.expectedUrl ||
      target.found?.clip.kind !== (target.replacement.expectedKind || target.replacement.input.kind)
    )) return { status: 'stale', appliedClipIds: [] }

    recordHistory(project)
    for (const { replacement, found } of targets) {
      if (!found) continue
      const { input } = replacement
      const asset: ProjectAsset = {
        id: makeId('ast'),
        name: `${input.name || found.clip.name} · AI 修改`.slice(0, 80),
        kind: input.kind,
        url: input.url,
        thumbnail: input.thumbnail,
        duration: input.duration,
        source: 'chat',
        createdAt: Date.now(),
      }
      project.assets.unshift(asset)
      // 动效工程/代码动画被 AIGC 成片原位替换后，必须脱离原工程来源，避免导出和预览继续走旧动画。
      if (found.clip.kind !== input.kind) {
        found.clip.kind = input.kind
        found.clip.code = undefined
        found.clip.codeLanguage = undefined
        found.clip.motionId = undefined
        found.clip.trimStart = 0
      }
      found.clip.assetId = asset.id
      found.clip.url = input.url
      found.clip.thumbnail = input.thumbnail
      if (input.duration && input.duration > 0) {
        found.clip.duration = Math.max(MIN_CLIP_SECONDS, Math.min(MAX_PROJECT_SECONDS, input.duration))
      }
    }
    touch(project)
    return { status: 'applied', appliedClipIds: replacements.map((item) => item.clipId) }
  }

  /**
   * 动效工程渲染成 MP4 后，把同一个时间轴位置换成普通视频片段。
   * 这样整片导出仍然走既有视频合成链路，工程源文件保留在磁盘上可继续改。
   */
  function replaceMotionClipWithVideo(
    projectId: string,
    clipId: string,
    input: { url: string; duration?: number; name?: string; preserveMotionId?: boolean },
  ): boolean {
    const project = getProject(projectId)
    const found = project ? findClip(project, clipId) : null
    if (!project || !found || found.clip.kind !== 'motion') return false
    recordHistory(project)
    const asset: ProjectAsset = {
      id: makeId('ast'),
      name: `${input.name || found.clip.name} · 渲染`.slice(0, 80),
      kind: 'video',
      url: input.url,
      duration: input.duration,
      source: 'library',
      createdAt: Date.now(),
    }
    project.assets.unshift(asset)
    found.clip.kind = 'video'
    found.clip.assetId = asset.id
    found.clip.url = input.url
    // 默认保留来源 motionId，方便再次渲染同一片段；改成 AIGC 成片时由调用方明确断开。
    if (input.preserveMotionId === false) found.clip.motionId = undefined
    else found.clip.motionId = found.clip.motionId || motionIdFromRenderUrl(input.url) || undefined
    found.clip.thumbnail = undefined
    found.clip.trimStart = 0
    if (input.duration && input.duration > 0) {
      found.clip.duration = Math.max(MIN_CLIP_SECONDS, Math.min(MAX_PROJECT_SECONDS, input.duration))
    }
    touch(project)
    return true
  }

  /**
   * 旧项目可能在渲染后丢失了 motionId。加载时只修复“来源工程 + 最新渲染文件”的绑定，
   * 不清空历史、不触发撤销记录，避免用户只是打开项目就多出一条撤销。
   */
  function refreshRenderedMotionClip(projectId: string, clipId: string, url: string): boolean {
    const project = getProject(projectId)
    const found = project ? findClip(project, clipId) : null
    if (!project || !found || found.clip.kind !== 'video' || !found.clip.motionId) return false
    if (!url || found.clip.url === url) return false
    found.clip.url = url
    found.clip.thumbnail = undefined
    found.clip.trimStart = 0
    touch(project)
    return true
  }

  /** 单个媒体替换仍保留给重试等调用方。 */
  function replaceClipAsset(
    projectId: string,
    clipId: string,
    input: ClipAssetReplacement['input'],
    expected: { url: string; revision?: number; kind?: TimelineClip['kind'] },
  ): { status: 'applied' | 'stale' | 'missing' } {
    const result = replaceClipAssets(
      projectId,
      [{ clipId, input, expectedUrl: expected.url, expectedKind: expected.kind }],
      expected.revision,
    )
    return { status: result.status }
  }

  interface AnimationSourceReplacement {
    clipId: string
    code: string
    codeLanguage: AnimationSourceType
    expectedUrl: string
    expectedCode?: string
  }

  /** HTML / React 动画只提交完整源码，保留片段的所有时间轴属性。 */
  function replaceAnimationSources(
    projectId: string,
    replacements: AnimationSourceReplacement[],
    expectedRevision?: number,
  ): { status: 'applied' | 'stale' | 'missing'; appliedClipIds: string[] } {
    const project = getProject(projectId)
    if (!project) return { status: 'missing', appliedClipIds: [] }
    if (!replacements.length) return { status: 'applied', appliedClipIds: [] }
    if (expectedRevision !== undefined && (project.revision || 0) !== expectedRevision) {
      return { status: 'stale', appliedClipIds: [] }
    }
    const targets = replacements.map((replacement) => ({
      replacement,
      found: findClip(project, replacement.clipId),
    }))
    if (targets.some((target) => !target.found)) return { status: 'missing', appliedClipIds: [] }
    if (targets.some((target) =>
      target.found?.clip.kind !== 'animation' ||
      target.found?.clip.url !== target.replacement.expectedUrl ||
      (target.found?.clip.code || '') !== (target.replacement.expectedCode || '')
    )) return { status: 'stale', appliedClipIds: [] }

    recordHistory(project)
    for (const { replacement, found } of targets) {
      if (!found) continue
      const mime = replacement.codeLanguage === 'html' ? 'text/html' : 'text/plain'
      const url = `data:${mime};charset=utf-8,${encodeURIComponent(replacement.code)}`
      const asset: ProjectAsset = {
        id: makeId('ast'),
        name: found.clip.name,
        kind: 'animation',
        url,
        thumbnail: found.clip.thumbnail,
        duration: found.clip.duration,
        source: 'chat',
        code: replacement.code,
        codeLanguage: replacement.codeLanguage,
        createdAt: Date.now(),
      }
      project.assets.unshift(asset)
      found.clip.assetId = asset.id
      found.clip.url = url
      found.clip.code = replacement.code
      found.clip.codeLanguage = replacement.codeLanguage
    }
    touch(project)
    return { status: 'applied', appliedClipIds: replacements.map((item) => item.clipId) }
  }

  function replaceAnimationSource(
    projectId: string,
    clipId: string,
    code: string,
    codeLanguage: AnimationSourceType,
    expected: { url: string; code?: string; revision?: number },
  ): { status: 'applied' | 'stale' | 'missing' } {
    const result = replaceAnimationSources(
      projectId,
      [{ clipId, code, codeLanguage, expectedUrl: expected.url, expectedCode: expected.code }],
      expected.revision,
    )
    return { status: result.status }
  }

  /** 删空的自动轨道顺手收掉；一条都不剩时留一条空轨道好继续加素材。 */
  function pruneEmptyTracks(project: EditProject) {
    const kept = project.tracks.filter((track) => track.clips.length > 0 || track.manual)
    project.tracks = kept.length ? kept : defaultTracks()
    renumberTracks(project)
  }

  function removeClip(projectId: string, clipId: string) {
    const project = getProject(projectId)
    if (!project) return
    for (const track of project.tracks) {
      const index = track.clips.findIndex((clip) => clip.id === clipId)
      if (index >= 0) {
        recordHistory(project)
        track.clips.splice(index, 1)
        pruneEmptyTracks(project)
        touch(project)
        return
      }
    }
  }

  /** 批量删除选中片段；只记一步撤销。 */
  function removeClips(projectId: string, clipIds: string[]): number {
    const project = getProject(projectId)
    if (!project || !clipIds.length) return 0
    const ids = new Set(clipIds)
    const count = project.tracks.reduce(
      (total, track) => total + track.clips.filter((clip) => ids.has(clip.id)).length,
      0,
    )
    if (!count) return 0
    recordHistory(project)
    for (const track of project.tracks) {
      track.clips = track.clips.filter((clip) => !ids.has(clip.id))
    }
    pruneEmptyTracks(project)
    touch(project)
    return count
  }

  const motionForkTasks = new Map<string, Promise<string>>()

  /** 片段是否已经切到源合成内部（后半段）；源被改写后要判断取景窗口是否还成立。 */
  function motionWindowNeedsReset(clip: TimelineClip, sourceDuration: number): boolean {
    const offset = clip.trimStart || 0
    if (!(offset > 0) || !(sourceDuration > 0)) return false
    // 骨架或追加中的源码比片段短很多，先别把取景偏移清掉。
    if (sourceDuration + 0.01 < clip.duration - 0.2) return false
    return sourceDuration <= offset + 0.01 ||
      Math.abs(sourceDuration - clip.duration) <= 0.2
  }

  /**
   * 确保选中动效片段持有独占的工程副本。
   * 分割 / 复制产生的片段初始共用同一 motionId；首次改稿前或操作完成后
   * 自动复制为独立工程，只重绑当前片段，其他片段继续使用原工程。
   * 已独占的片段直接返回原 motionId，不产生额外磁盘复制。
   */
  async function ensureMotionClipIndependent(projectId: string, clipId: string): Promise<string> {
    const project = getProject(projectId)
    const found = project ? findClip(project, clipId) : null
    const clip = found?.clip
    if (!project || !clip || clip.kind !== 'motion' || !clip.motionId) return clip?.motionId || ''
    const originalId = clip.motionId
    const shared = project.tracks.some((track) =>
      track.clips.some((item) =>
        item.id !== clipId &&
        item.kind === 'motion' &&
        (item.motionId === originalId || (!!clip.url && item.url === clip.url)),
      ),
    )
    if (!shared) return originalId
    const key = `${projectId}:${clipId}:${originalId}`
    const pending = motionForkTasks.get(key)
    if (pending) return pending
    const task = (async () => {
      const cloned = await cloneMotionProject({ id: originalId, name: clip.name })
      const latestProject = getProject(projectId)
      const latestFound = latestProject ? findClip(latestProject, clipId) : null
      const latestClip = latestFound?.clip
      if (
        !latestProject ||
        !latestFound ||
        !latestClip ||
        latestClip.kind !== 'motion' ||
        latestClip.motionId !== originalId
      ) {
        await discardMotionProject(cloned.id).catch(() => {})
        return latestClip?.motionId || ''
      }
      recordHistory(latestProject)
      const oldAsset = latestProject.assets.find((asset) => asset.id === latestClip.assetId)
      const nextAsset: ProjectAsset = {
        id: makeId('ast'),
        name: oldAsset?.name || latestClip.name,
        kind: 'motion',
        url: motionEntryUrl(cloned.id),
        motionId: cloned.id,
        duration: cloned.duration || oldAsset?.duration,
        source: oldAsset?.source || 'chat',
        createdAt: Date.now(),
      }
      latestProject.assets.unshift(nextAsset)
      latestClip.assetId = nextAsset.id
      latestClip.motionId = cloned.id
      latestClip.url = nextAsset.url
      latestClip.thumbnail = undefined
      // 历史遗留的共享工程可能已被改成与右半段取景偏移不匹配的时长；
      // 分叉后若源已不再覆盖原取景窗口，从 0 秒开始显示这份独立副本，并把片段夹到源时长内。
      const clonedDuration = Number(cloned.duration) || 0
      if (motionWindowNeedsReset(latestClip, clonedDuration)) latestClip.trimStart = 0
      if (clonedDuration > 0 && latestClip.duration > clonedDuration + 0.001) {
        latestClip.duration = Math.max(MIN_CLIP_SECONDS, Math.min(latestClip.duration, clonedDuration))
      }
      touch(latestProject)
      return cloned.id
    })().finally(() => {
      motionForkTasks.delete(key)
    })
    motionForkTasks.set(key, task)
    return task
  }

  /**
   * 片段原本从工程内部 offset 开始取景（分割出的后半段）。
   * 若模型把工程整段重写为与片段等长的新设计，源内起点归零，否则预览/导出会落在片尾之后。
   */
  function normalizeMotionClipWindow(projectId: string, motionId: string, duration: number): boolean {
    const project = getProject(projectId)
    const sourceDuration = Number(duration) || 0
    if (!project || !motionId || !(sourceDuration > 0)) return false
    const targets: TimelineClip[] = []
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.kind !== 'motion' || clip.motionId !== motionId) continue
        const needsReset = motionWindowNeedsReset(clip, sourceDuration)
        const overruns = (clip.trimStart || 0) + clip.duration > sourceDuration + 0.05
        if (needsReset || overruns) targets.push(clip)
      }
    }
    if (!targets.length) return false
    recordHistory(project)
    for (const clip of targets) {
      if (motionWindowNeedsReset(clip, sourceDuration) ||
        (clip.trimStart || 0) + clip.duration > sourceDuration + 0.05) {
        clip.trimStart = 0
      }
      if (clip.duration > sourceDuration + 0.05) {
        clip.duration = Math.max(MIN_CLIP_SECONDS, sourceDuration)
      }
    }
    touch(project)
    return true
  }

  /** 写回/延长动效工程后同步素材库里的源时长，后续裁剪/导出都按真实工程时长判断。 */
  function syncMotionAssetDuration(projectId: string, motionId: string, duration: number): boolean {
    const project = getProject(projectId)
    const sourceDuration = Math.round((Number(duration) || 0) * 1000) / 1000
    if (!project || !motionId || !(sourceDuration > 0)) return false
    let changed = false
    const entryUrl = motionEntryUrl(motionId)
    for (const asset of project.assets) {
      if (asset.kind !== 'motion') continue
      if (asset.motionId !== motionId && asset.url !== entryUrl) continue
      if (Math.abs((Number(asset.duration) || 0) - sourceDuration) <= 0.001) continue
      asset.duration = sourceDuration
      changed = true
    }
    if (!changed) return false
    touch(project)
    return true
  }

  /** 在指定时间点把片段切成两段，返回右半段的 id。 */
  function splitClip(projectId: string, clipId: string, atTime: number): string | null {
    const project = getProject(projectId)
    if (!project) return null
    const found = findClip(project, clipId)
    if (!found) return null
    const { track, clip } = found
    const end = clip.start + clip.duration
    if (atTime <= clip.start + MIN_CLIP_SECONDS || atTime >= end - MIN_CLIP_SECONDS) return null
    recordHistory(project)
    const right: TimelineClip = {
      ...clip,
      id: makeId('clip'),
      start: atTime,
      duration: end - atTime,
      trimStart: (clip.trimStart || 0) + (atTime - clip.start),
      // 分割出来的半段不自动进组，否则组内段数会被分割悄悄改掉。
      groupId: undefined,
    }
    clip.duration = atTime - clip.start
    track.clips.push(right)
    touch(project)
    return right.id
  }

  /** 复制片段，紧接在原片段后面。 */
  function duplicateClip(projectId: string, clipId: string): string | null {
    const project = getProject(projectId)
    if (!project) return null
    const found = findClip(project, clipId)
    if (!found) return null
    recordHistory(project)
    const copy: TimelineClip = {
      ...found.clip,
      id: makeId('clip'),
      start: freeStartNear(
        found.track,
        found.clip.duration,
        found.clip.start + found.clip.duration,
        found.clip.id,
      ),
      groupId: undefined,
    }
    found.track.clips.push(copy)
    touch(project)
    return copy.id
  }

  /** 把剪贴板里的片段插到指定轨道的时间点，返回新片段 id。 */
  function insertClip(
    projectId: string,
    trackId: string,
    clip: TimelineClip,
    at: number,
  ): string | null {
    const project = getProject(projectId)
    const track = project?.tracks.find((item) => item.id === trackId)
    if (!project || !track || !kindFitsTrack(clip.kind, track)) return null
    recordHistory(project)
    const start = Math.max(0, Math.min(MAX_PROJECT_SECONDS - clip.duration, at))
    makeRoom(track, start, clip.duration)
    const copy: TimelineClip = { ...clip, id: makeId('clip'), start, groupId: undefined }
    track.clips.push(copy)
    touch(project)
    return copy.id
  }

  /** 单个片段平移或跨轨移动；只记一步撤销，并收掉腾空的原轨道。 */
  function moveClip(projectId: string, clipId: string, start: number, targetTrackId?: string): boolean {
    const project = getProject(projectId)
    const found = project ? findClip(project, clipId) : null
    if (!project || !found || !Number.isFinite(start)) return false
    const target = targetTrackId
      ? project.tracks.find((track) => track.id === targetTrackId)
      : found.track
    if (!target || !kindFitsTrack(found.clip.kind, target)) return false
    recordHistory(project)
    const nextStart = Math.max(
      0,
      Math.min(MAX_PROJECT_SECONDS - found.clip.duration, start),
    )
    if (target.id !== found.track.id) {
      found.track.clips = found.track.clips.filter((clip) => clip.id !== clipId)
      target.clips.push(found.clip)
      // 先让目标轨道腾出位置，再把片段放到用户选定的时刻。
      makeRoom(target, nextStart, found.clip.duration, new Set([clipId]))
      found.clip.start = nextStart
      const kept = project.tracks.filter((track) => track.clips.length > 0 || track.manual)
      project.tracks = kept.length ? kept : defaultTracks()
      renumberTracks(project)
    } else {
      makeRoom(target, nextStart, found.clip.duration, new Set([clipId]))
      found.clip.start = nextStart
    }
    touch(project)
    return true
  }

  /** 整段平移，用于方向键微调；同轨有邻居时最多贴到邻居边缘。 */
  function nudgeClip(projectId: string, clipId: string, delta: number) {
    const project = getProject(projectId)
    if (!project) return
    const found = findClip(project, clipId)
    if (!found || !Number.isFinite(delta) || !delta) return
    recordHistory(project)
    const { track, clip } = found
    const others = track.clips.filter((item) => item.id !== clip.id)
    const floor = Math.max(
      -clip.start,
      ...others
        .filter((item) => item.start + item.duration <= clip.start + 0.01)
        .map((item) => item.start + item.duration - clip.start),
    )
    const ceiling = Math.min(
      MAX_PROJECT_SECONDS - (clip.start + clip.duration),
      ...others
        .filter((item) => item.start >= clip.start + clip.duration - 0.01)
        .map((item) => item.start - (clip.start + clip.duration)),
    )
    clip.start += Math.max(floor, Math.min(delta, ceiling))
    touch(project)
  }

  /** 多选拖动：所有片段一起平移，只记一步撤销。 */
  function moveClips(projectId: string, clipIds: string[], delta: number) {
    const project = getProject(projectId)
    if (!project || !Number.isFinite(delta) || !delta) return
    const ids = new Set(clipIds)
    const entries = project.tracks.flatMap((track) =>
      track.clips.filter((clip) => ids.has(clip.id)).map((clip) => ({ track, clip })),
    )
    if (!entries.length) return
    const minStart = Math.min(...entries.map((entry) => entry.clip.start))
    const maxEnd = Math.max(...entries.map((entry) => entry.clip.start + entry.clip.duration))
    const applied = Math.max(
      -minStart,
      Math.min(MAX_PROJECT_SECONDS - maxEnd, delta),
    )
    if (!applied) return
    recordHistory(project)
    const byTrack = new Map<string, typeof entries>()
    for (const entry of entries) {
      const list = byTrack.get(entry.track.id) || []
      list.push(entry)
      byTrack.set(entry.track.id, list)
    }
    for (const [trackId, list] of byTrack) {
      const track = project.tracks.find((item) => item.id === trackId)
      if (!track) continue
      const blockStart = Math.min(...list.map((entry) => entry.clip.start + applied))
      const blockEnd = Math.max(...list.map((entry) => entry.clip.start + entry.clip.duration + applied))
      makeRoom(track, blockStart, blockEnd - blockStart, ids)
    }
    for (const { clip } of entries) clip.start += applied
    touch(project)
  }

  /** 把选中的片段绑成一个组：同组片段合并显示、整组移动。 */
  function groupClips(projectId: string, clipIds: string[]): string | null {
    const project = getProject(projectId)
    if (!project || clipIds.length < 2) return null
    const ids = new Set(clipIds)
    const clips = project.tracks.flatMap((track) => track.clips.filter((clip) => ids.has(clip.id)))
    if (clips.length < 2) return null
    recordHistory(project)
    const groupId = makeId('grp')
    for (const clip of clips) clip.groupId = groupId
    touch(project)
    return groupId
  }

  /** 解除一个片段所在的组；返回一起解绑的片段数。 */
  function ungroupClips(projectId: string, clipId: string): number {
    const project = getProject(projectId)
    const found = project ? findClip(project, clipId) : null
    if (!project || !found?.clip.groupId) return 0
    const groupId = found.clip.groupId
    const members = project.tracks.flatMap((track) => track.clips.filter((clip) => clip.groupId === groupId))
    recordHistory(project)
    for (const clip of members) delete clip.groupId
    touch(project)
    return members.length
  }

  /** 找出与某片段同组的全部片段 id（含自己）。 */
  function clipsInGroup(projectId: string, clipId: string): string[] {
    const project = getProject(projectId)
    const found = project ? findClip(project, clipId) : null
    if (!project || !found?.clip.groupId) return found ? [clipId] : []
    const groupId = found.clip.groupId
    return project.tracks.flatMap((track) =>
      track.clips.filter((clip) => clip.groupId === groupId).map((clip) => clip.id),
    )
  }

  /** 批量微调选中片段；只记一步撤销，并保证同轨不叠放。 */
  function nudgeClips(projectId: string, clipIds: string[], delta: number) {
    const project = getProject(projectId)
    if (!project || !Number.isFinite(delta) || !delta) return
    const ids = new Set(clipIds)
    const entries = project.tracks.flatMap((track) =>
      track.clips.filter((clip) => ids.has(clip.id)).map((clip) => ({ track, clip })),
    )
    if (!entries.length) return
    let minDelta = -Infinity
    let maxDelta = Infinity
    for (const { track, clip } of entries) {
      const others = track.clips.filter((item) => !ids.has(item.id))
      minDelta = Math.max(
        minDelta,
        -clip.start,
        ...others
          .filter((item) => item.start + item.duration <= clip.start + 0.01)
          .map((item) => item.start + item.duration - clip.start),
      )
      maxDelta = Math.min(
        maxDelta,
        MAX_PROJECT_SECONDS - (clip.start + clip.duration),
        ...others
          .filter((item) => item.start >= clip.start + clip.duration - 0.01)
          .map((item) => item.start - (clip.start + clip.duration)),
      )
    }
    const applied = Math.max(minDelta, Math.min(delta, maxDelta))
    if (!applied) return
    recordHistory(project)
    for (const { clip } of entries) clip.start += applied
    touch(project)
  }

  /** 批量改属性；只记一步撤销。 */
  function updateClips(
    projectId: string,
    clipIds: string[],
    patch: Partial<Pick<TimelineClip, 'start' | 'duration' | 'trimStart' | 'volume' | 'opacity'>>,
  ) {
    const project = getProject(projectId)
    if (!project || !clipIds.length) return
    const ids = new Set(clipIds)
    const clips = project.tracks.flatMap((track) => track.clips.filter((clip) => ids.has(clip.id)))
    if (!clips.length) return
    recordHistory(project)
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (!ids.has(clip.id)) continue
        if (typeof patch.start === 'number' || typeof patch.duration === 'number') {
          const bounded = clampClipChange(
            track,
            clip,
            typeof patch.start === 'number' ? patch.start : clip.start,
            typeof patch.duration === 'number' ? patch.duration : clip.duration,
          )
          clip.start = bounded.start
          clip.duration = bounded.duration
        }
        if (typeof patch.trimStart === 'number') clip.trimStart = Math.max(0, patch.trimStart)
        clampMotionClipWindow(project, clip)
        if (typeof patch.volume === 'number') clip.volume = Math.max(0, Math.min(1, patch.volume))
        if (typeof patch.opacity === 'number') clip.opacity = Math.max(0, Math.min(1, patch.opacity))
      }
    }
    touch(project)
  }

  /**
   * AIGC 批量生成完成后按故事顺序排好入轨。
   * 同一批素材会收拢到同一条画面轨道，按 S01→S02→… 连续摆放，不允许叠放。
   */
  function arrangeBatchClips(
    projectId: string,
    batchId: string,
  ): Array<{ id: string; name: string; storyOrder: number; start: number; duration: number }> {
    const project = getProject(projectId)
    if (!project || !batchId) return []
    const entries = project.tracks.flatMap((track) =>
      track.clips
        .filter((clip) => clip.batchId === batchId)
        .map((clip) => ({ track, clip })),
    )
    if (entries.length < 2) return []
    const items = entries.map((entry) => entry.clip)
    const ids = new Set(items.map((clip) => clip.id))
    const sorted = [...items].sort(
      (a, b) => (a.storyOrder ?? Number.MAX_SAFE_INTEGER) - (b.storyOrder ?? Number.MAX_SAFE_INTEGER) ||
        a.start - b.start,
    )
    const startAt = Math.min(...items.map((clip) => clip.start))
    const total = items.reduce((sum, clip) => sum + clip.duration, 0)
    let target = (entries.find((entry) => entry.track.kind === 'video') || entries[0]).track
    const hasForeign = target.clips.some(
      (clip) => !ids.has(clip.id) && rangesOverlap(startAt, total, clip.start, clip.duration),
    )
    if (hasForeign) {
      target = {
        id: makeId('trk'),
        kind: 'video',
        name: nextTrackName(project),
        clips: [],
      }
      insertTrack(project, target)
    }
    for (const track of project.tracks) {
      track.clips = track.clips.filter((clip) => !ids.has(clip.id))
    }
    let cursor = startAt
    for (const clip of sorted) {
      clip.start = cursor
      cursor += clip.duration
      target.clips.push(clip)
    }
    target.clips.sort((a, b) => a.start - b.start)
    pruneEmptyTracks(project)
    touch(project)
    return sorted.map((clip) => ({
      id: clip.id,
      name: clip.name,
      storyOrder: clip.storyOrder ?? 0,
      start: clip.start,
      duration: clip.duration,
    }))
  }

  function setTrackMuted(projectId: string, trackId: string, muted: boolean) {
    const project = getProject(projectId)
    const track = project?.tracks.find((item) => item.id === trackId)
    if (!project || !track) return
    recordHistory(project)
    track.muted = muted
    touch(project)
  }

  /** 对话式时间轴操作。 */
  /**
   * Agent 要求改时间轴时带上它看到的版本号（expectedRevision）。
   * 版本落后说明期间有人手动改过，此时不再覆盖，返回 stale 让调用方提示刷新。
   */
  function applyTimelineOps(
    projectId: string,
    ops: unknown[],
    expectedRevision?: number,
  ): { applied: number; skipped: number; stale?: boolean } {
    const project = getProject(projectId)
    if (!project) return { applied: 0, skipped: ops.length }
    if (!ops.length) return { applied: 0, skipped: 0 }
    if (expectedRevision !== undefined && (project.revision || 0) !== expectedRevision) {
      return { applied: 0, skipped: ops.length, stale: true }
    }
    recordHistory(project)
    let applied = 0
    let skipped = 0
    for (const raw of ops) {
      const op = raw as Record<string, unknown>
      const clipId = typeof op?.clipId === 'string' ? op.clipId : ''
      const found = clipId ? findClip(project, clipId) : null
      if (!found) {
        skipped += 1
        continue
      }
      const { track, clip } = found
      const kind = String(op.op || '')
      if (kind === 'delete') {
        const index = track.clips.findIndex((item) => item.id === clipId)
        if (index >= 0) track.clips.splice(index, 1)
        applied += 1
        continue
      }
      if (kind === 'move') {
        const start = Number(op.start)
        if (!Number.isFinite(start)) {
          skipped += 1
          continue
        }
        clip.start = Math.max(0, Math.min(MAX_PROJECT_SECONDS, start))
        applied += 1
        continue
      }
      if (kind === 'trim') {
        const duration = Number(op.duration)
        const start = Number(op.start)
        const previousStart = clip.start
        if (Number.isFinite(start)) clip.start = Math.max(0, start)
        if (Number.isFinite(duration)) clip.duration = Math.max(MIN_CLIP_SECONDS, duration)
        // 裁左边时同步 trimStart，音频波形和视频取帧才不会错位。
        if (Number.isFinite(start) && clip.kind !== 'image') {
          clip.trimStart = Math.max(0, (clip.trimStart || 0) + (clip.start - previousStart))
        }
        clampMotionClipWindow(project, clip)
        if (Number.isFinite(start) || Number.isFinite(duration)) applied += 1
        else skipped += 1
        continue
      }
      if (kind === 'volume' || kind === 'opacity') {
        const value = Number(op.value)
        if (!Number.isFinite(value)) {
          skipped += 1
          continue
        }
        if (kind === 'volume') clip.volume = Math.max(0, Math.min(1, value))
        else clip.opacity = Math.max(0, Math.min(1, value))
        applied += 1
        continue
      }
      skipped += 1
    }
    if (applied) {
      pruneEmptyTracks(project)
      touch(project)
    }
    return { applied, skipped }
  }

  /**
   * 自动逐字对齐事务：一次写入对齐后的字幕与画面切点，并校验项目版本。
   * 字幕替换为真实语音时间驱动的结果；画面只调整连续镜头序列的起止，
   * 非图片片段同步 trimStart，避免裁左后取帧/波形错位。
   */
  function applyAutoAlign(
    projectId: string,
    input: AutoAlignApplyInput,
    expectedRevision?: number,
  ): { applied: boolean; stale?: boolean; captions: number; cuts: number; skippedCuts: number } {
    const project = getProject(projectId)
    if (!project) return { applied: false, captions: 0, cuts: 0, skippedCuts: 0 }
    if (expectedRevision !== undefined && (project.revision || 0) !== expectedRevision) {
      return { applied: false, stale: true, captions: 0, cuts: 0, skippedCuts: 0 }
    }
    const nextCaptions = (Array.isArray(input.captions) ? input.captions : [])
      .filter((cue) => cue && String(cue.text || '').trim() && Number.isFinite(cue.start) && Number.isFinite(cue.duration))
      .map((cue) => ({
        text: String(cue.text).trim().slice(0, 500),
        start: Math.max(0, Math.min(MAX_PROJECT_SECONDS, Number(cue.start) || 0)),
        duration: Math.max(MIN_CLIP_SECONDS, Math.min(MAX_PROJECT_SECONDS, Number(cue.duration) || 0)),
      }))
      .sort((a, b) => a.start - b.start)
    const nextCuts = Array.isArray(input.cuts) ? input.cuts : []
    if (!nextCaptions.length && !nextCuts.length) {
      return { applied: false, captions: 0, cuts: 0, skippedCuts: 0 }
    }
    recordHistory(project)
    let cutsApplied = 0
    let skippedCuts = 0
    for (const cut of nextCuts) {
      const clipId = String(cut?.clipId || '')
      const found = clipId ? findClip(project, clipId) : null
      if (!found || found.clip.kind === 'audio') {
        skippedCuts += 1
        continue
      }
      const start = Number(cut.start)
      const duration = Number(cut.duration)
      if (!Number.isFinite(start) || !Number.isFinite(duration) || duration <= 0) {
        skippedCuts += 1
        continue
      }
      const { clip } = found
      const previousStart = clip.start
      const nextStart = Math.max(0, Math.min(MAX_PROJECT_SECONDS - MIN_CLIP_SECONDS, start))
      const nextDuration = Math.max(MIN_CLIP_SECONDS, Math.min(MAX_PROJECT_SECONDS, duration))
      if (Math.abs(nextStart - clip.start) < 0.001 && Math.abs(nextDuration - clip.duration) < 0.001) {
        continue
      }
      if (clip.kind !== 'image') {
        clip.trimStart = Math.max(0, (clip.trimStart || 0) + (nextStart - previousStart))
      }
      clip.start = nextStart
      clip.duration = nextDuration
      clampMotionClipWindow(project, clip)
      cutsApplied += 1
    }

    let captionsApplied = 0
    if (nextCaptions.length) {
      const normalized: CaptionCue[] = nextCaptions.map((cue) => ({
        id: makeId('cap'),
        text: cue.text,
        start: cue.start,
        duration: cue.duration,
      }))
      // 字幕不重叠：下一条开口不得早于上一条开始后的 0.2 秒。
      for (let index = 1; index < normalized.length; index += 1) {
        const previous = normalized[index - 1]
        const minStart = previous.start + 0.2
        if (normalized[index].start < minStart) normalized[index].start = minStart
      }
      for (let index = 0; index < normalized.length; index += 1) {
        const cue = normalized[index]
        const next = normalized[index + 1]
        const maxDuration = next ? Math.max(MIN_CLIP_SECONDS, next.start - cue.start) : MAX_PROJECT_SECONDS
        cue.duration = Math.max(MIN_CLIP_SECONDS, Math.min(cue.duration, maxDuration))
      }
      project.captions = normalized
      captionsApplied = normalized.length
    }

    const applied = captionsApplied > 0 || cutsApplied > 0
    if (applied) touch(project)
    return { applied, captions: captionsApplied, cuts: cutsApplied, skippedCuts }
  }

  /** 给系统提示词用的项目摘要。 */
  function projectSummary(project: EditProject | null): string {
    if (!project) return ''
    const lines: string[] = [
      `项目：${project.name}`,
      `比例：${project.aspectRatio} · 分辨率：${project.resolution} · ${project.fps}fps · 时长约 ${projectDuration(project).toFixed(1)} 秒`,
    ]
    for (const track of project.tracks) {
      if (!track.clips.length) continue
      const clips = [...track.clips]
        .sort((a, b) => a.start - b.start)
        .map((clip) => {
          const meta: string[] = []
          if (clip.kind === 'motion') {
            const motionId = clip.motionId || project.assets.find((asset) => asset.id === clip.assetId)?.motionId
            meta.push(motionId ? `motionId=${motionId}` : 'motionId缺失')
            if ((clip.trimStart || 0) > 0.001) meta.push(`trimStart=${clip.trimStart!.toFixed(2)}s`)
          } else if (clip.kind === 'animation') {
            meta.push(`源码=${clip.codeLanguage || 'html'}`)
          }
          const suffix = meta.length ? `｜${meta.join('｜')}` : ''
          return `  - [${clip.id}] ${clip.name}（${clip.kind}）${clip.start.toFixed(1)}s → ${clipEnd(clip).toFixed(1)}s${suffix}`
        })
      lines.push(`轨道 ${track.name}：`, ...clips)
    }
    if (lines.length === 2) lines.push('时间轴目前还是空的。')
    return lines.join('\n')
  }

  return {
    projects,
    sortedProjects,
    trash,
    sortedTrash,
    activeProjectId,
    activeProject,
    storageError,
    historyTick,
    getProject,
    findProjectByConversation,
    createProject,
    deleteProject,
    restoreTrashProject,
    permanentlyDeleteTrash,
    purgeExpiredTrash,
    renameProject,
    updateProject,
    createTrack,
    appendAsset,
    hasAssetUrl,
    addAssetOnly,
    addAssetToTrack,
    removeAsset,
    assetUsageCount,
    updateClip,
    updateClipKeyframes,
    addCaption,
    updateCaption,
    removeCaption,
    saveVersion,
    restoreVersion,
    removeVersion,
    replaceClipAsset,
    replaceClipAssets,
    replaceMotionClipWithVideo,
    refreshRenderedMotionClip,
    replaceAnimationSource,
    replaceAnimationSources,
    removeClip,
    removeClips,
    splitClip,
    ensureMotionClipIndependent,
    normalizeMotionClipWindow,
    syncMotionAssetDuration,
    duplicateClip,
    insertClip,
    nudgeClip,
    nudgeClips,
    moveClip,
    moveClips,
    groupClips,
    ungroupClips,
    clipsInGroup,
    updateClips,
    arrangeBatchClips,
    setTrackMuted,
    applyTimelineOps,
    applyAutoAlign,
    projectSummary,
    revisionOf,
    writeIfCurrent,
    persist,
    recordHistory,
    canUndo,
    canRedo,
    undo,
    redo,
  }
})
