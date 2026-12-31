import { currentMotionTemplates } from '@/features/template/motionTemplateRuntime'
import { BUILTIN_TEMPLATES } from '@/features/template/builtin'
import { AESTHETIC_SPEC, aestheticBrief } from '@/features/template/aestheticSpec'
import type { BuiltinTemplate } from '@/features/template/types'
import { motionTemplateTags, type MotionTemplate } from '@/features/template/motionTemplateTypes'
import { fetchMotionText, motionAssetUrl, checkMotionProject, captureMotionFrames } from '@/api/motion'
import { useMotionStore } from '@/stores/motionStore'
import { useEditProjectStore } from '@/stores/editProjectStore'
import { MOTION_FRAME_BLOCK_CODES, isMotionRuntimeUnavailableFinding, isMotionRuntimeUnavailableMessage, motionRenderBlockMessage } from './motionCraft'
import type { AgentToolCall } from './tools'
import type { AgentConversation, AgentProduction } from '@/types/agent'
import { aspectSize } from '@/types/edit'

const MAX_DOC_CHARS = 16_000
const MAX_SOURCE_CHARS = 80_000
/** 单次工具参数过大很容易撞上模型输出上限；超过这个长度必须分块写入。 */
const MAX_SINGLE_WRITE_CHARS = 24_000
/** 单次读取的源码分页大小：要小于 Harness 的工具结果上限，避免变成残片。 */
const DEFAULT_READ_CHARS = 8_000
const MAX_READ_CHARS = 12_000

/** patch 模式的最小单元：把工程里唯一的原文替换成新文本。 */
export interface MotionSourceEdit {
  find: string
  replace?: string
  all?: boolean
}

/** 在原文件上做精确替换；找不到或命中过多都直接报错，避免悄悄改错位置。 */
export function applyMotionEdits(source: string, edits: MotionSourceEdit[]) {
  let next = source
  const applied: string[] = []
  for (const [index, edit] of edits.entries()) {
    const find = String(edit?.find || '')
    const replace = String(edit?.replace ?? '')
    if (!find) throw new Error(`第 ${index + 1} 处修改缺少 find。`)
    const occurrences = next.split(find).length - 1
    if (!occurrences) {
      throw new Error(`第 ${index + 1} 处修改没有找到目标原文。请先用 read_motion_project 的 query/offset 确认原文后再改。`)
    }
    if (occurrences > 1 && edit?.all !== true) {
      throw new Error(`第 ${index + 1} 处修改命中 ${occurrences} 次，请带上更多上下文使其唯一，或传 all=true。`)
    }
    next = edit?.all ? next.split(find).join(replace) : next.replace(find, replace)
    applied.push(find.replace(/\s+/g, ' ').slice(0, 40))
  }
  return { source: next, applied }
}

export function motionDimensions(production: Pick<AgentProduction, 'aspectRatio' | 'resolution'>) {
  const base = aspectSize(production.aspectRatio)
  const scale = production.resolution === '4K'
    ? 3
    : production.resolution === '2K'
      ? 2
      : production.resolution === '1080P'
        ? 1.5
        : 1
  return { width: Math.round(base.width * scale), height: Math.round(base.height * scale) }
}

function normalizeAssetReference(value: string) {
  const withoutQuery = value.trim().split(/[?#]/, 1)[0]
  try {
    return decodeURIComponent(withoutQuery).replace(/^\.\//, '')
  } catch {
    return withoutQuery.replace(/^\.\//, '')
  }
}

/** 只接受真实媒体元素属性；注释或 JS 字符串里出现路径不算引用。 */
export function motionSourceAssetReferences(source: string): Set<string> {
  const references = new Set<string>()
  const html = source.replace(/<!--[\s\S]*?-->/g, '')
  const tags = html.match(/<(?:img|video|audio|source|image|use)\b[^>]*>/gi) || []
  for (const tag of tags) {
    const attributes = tag.matchAll(/(?:src|srcset|href|xlink:href|data-var-src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)
    for (const match of attributes) {
      const value = match[1] || match[2] || match[3] || ''
      for (const candidate of value.split(',')) {
        const url = candidate.trim().split(/\s+/, 1)[0]
        if (url) references.add(normalizeAssetReference(url))
      }
    }
  }
  return references
}

export function motionSourceHasAsset(source: string, path: string): boolean {
  return motionSourceAssetReferences(source).has(normalizeAssetReference(path))
}

/**
 * 找源码里的根合成。官方模板的 data-composition-id 不一定是 `main`
 * （如 `google-salsa-089`），只看 main 会把完整模板误判成缺画幅。
 * 优先 main，其次第一个带画幅的合成，最后退回第一个合成。
 */
export function motionRootComposition(source: string) {
  const html = String(source || '')
  const candidates: Array<{ tag: string; width: number; height: number; id: string; duration: number }> = []
  for (const match of html.matchAll(/<([a-z][\w:-]*)\b[^>]*\bdata-composition-id\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const tag = match[0]
    const attr = (name: string) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] || ''
    candidates.push({
      tag,
      id: match[2],
      width: Number(attr('data-width')) || 0,
      height: Number(attr('data-height')) || 0,
      duration: Number(attr('data-duration')) || 0,
    })
  }
  return candidates.find((item) => item.id.toLowerCase() === 'main') ||
    candidates.find((item) => item.width && item.height) ||
    candidates[0]
}

/**
 * 校验根合成与片段声明的时长是否覆盖镜头需要的时间。
 * 动画必须撑满整个小节：根合成 data-duration、clip data-duration 与时间线
 * 都要至少覆盖 requiredSeconds，不能在片段还没结束时提前收束。
 */
export function motionTimingProblems(source: string, requiredSeconds: number): string[] {
  const required = Number(requiredSeconds) || 0
  if (!(required > 0)) return []
  const html = String(source || '').replace(/<!--[\s\S]*?-->/g, '')
  const root = motionRootComposition(html)
  const problems: string[] = []
  if (!root) return ['缺少根合成 data-composition-id。']
  if ((root.duration || 0) + 0.05 < required) {
    problems.push(`根合成 data-duration=${root.duration || 0} 秒，短于需要的 ${required} 秒`)
  }
  const clipTags = html.match(/<[a-z][^>]*\bclass\s*=\s*['"][^'"]*\bclip\b[^'"]*['"][^>]*>/gi) || []
  if (clipTags.length) {
    let clipEnd = 0
    for (const tag of clipTags) {
      const start = Number(tag.match(/\bdata-start\s*=\s*["']([^"']+)["']/i)?.[1]) || 0
      const duration = Number(tag.match(/\bdata-duration\s*=\s*["']([^"']+)["']/i)?.[1]) || 0
      clipEnd = Math.max(clipEnd, start + duration)
    }
    if (clipEnd + 0.05 < required) {
      problems.push(`片段轨道只覆盖到 ${clipEnd} 秒，短于需要的 ${required} 秒`)
    }
  }
  return problems
}

function activeAnimationShot(conversation: AgentConversation) {
  const production = conversation.production
  if (production?.engine !== 'animation' || production.status !== 'running') return undefined
  return production.shots.find((shot) => shot.status === 'running')
}

function validateShotSource(
  source: string,
  shot: ReturnType<typeof activeAnimationShot>,
  conversation: AgentConversation,
) {
  if (!shot) return
  const htmlWithoutComments = source.replace(/<!--[\s\S]*?-->/g, '')
  if (shot.motionId && !htmlWithoutComments.includes(shot.id)) throw new Error(`${shot.id} 源码必须保留镜号标记 ${shot.id}。`)
  const production = conversation.production
  if (production) {
    const expected = motionDimensions(production)
    const composition = motionRootComposition(htmlWithoutComments)
    const width = composition?.width || 0
    const height = composition?.height || 0
    // 可编辑模板可能本来就是竖屏/其他画幅；预览与导出都用 contain 等比缩放，
    // 保留模板原画幅比强行拉伸更安全。只允许「制作单画幅」或「本镜模板画幅」。
    const nativeWidth = Number(shot.motionWidth) || 0
    const nativeHeight = Number(shot.motionHeight) || 0
    const matchesProduction = width === expected.width && height === expected.height
    const matchesTemplate = nativeWidth > 0 && nativeHeight > 0 && width === nativeWidth && height === nativeHeight
    if (!matchesProduction && !matchesTemplate) {
      throw new Error(`${shot.id} 主 composition 必须为 data-width="${expected.width}" data-height="${expected.height}"（${production.aspectRatio} · ${production.resolution}），或沿用本镜模板画幅 ${nativeWidth || '?'}×${nativeHeight || '?'}。`)
    }
  }
  const timingProblems = motionTimingProblems(source, Number(shot.duration) || 0)
  if (timingProblems.length) {
    throw new Error(`${shot.id} 动效时长不足（${shot.duration}s）：${timingProblems.join('；')}。请把根合成、片段 data-duration 与 GSAP 时间线延长到本镜时长，并让画面活动持续到片尾；当前内容未保存。`)
  }
  const missing = (shot.requiredAssetPaths || []).filter((path) => !motionSourceHasAsset(source, path))
  if (missing.length) throw new Error(`${shot.id} 未在真实媒体元素中引用用户原始素材：${missing.join('、')}。禁止近似重绘 Logo。`)
  if (shot.requiredAssetPaths?.length && /filter\s*:[^;}]*(?:invert|brightness\s*\(\s*0)/i.test(source)) {
    throw new Error(`${shot.id} 含有 invert / brightness(0) 滤镜，可能改变用户 Logo 原色，已拒绝写回。`)
  }
}

async function importMotionAsset(motionId: string, source: string, fileName = '') {
  const response = await fetch('/local/motion/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: motionId, source, fileName }),
  })
  const payload = await response.json()
  if (!response.ok || payload?.ok === false) throw new Error(payload?.error || '导入动效素材失败。')
  return payload
}

function findTemplate(id: unknown): MotionTemplate {
  const key = String(id || '').trim()
  const template = currentMotionTemplates().find((item) => item.id === key)
  if (!template) throw new Error(`目录里没有模板 ${key || '(空)'}，请先用 list_motion_templates 检索。`)
  return template
}

/** 内置风格模板（356 条）不在 动效模板库里，但用户换风格时同样必须能检索到。 */
function findBuiltinTemplate(id: unknown): BuiltinTemplate | null {
  const key = String(id || '').trim().replace(/^builtin:/, '')
  if (!key) return null
  return (
    BUILTIN_TEMPLATES.find((item) => item.id === key) ||
    BUILTIN_TEMPLATES.find((item) => item.code.toLowerCase() === key.toLowerCase()) ||
    null
  )
}

function summarizeBuiltinTemplate(template: BuiltinTemplate) {
  return {
    id: `builtin:${template.id}`,
    source: 'builtin' as const,
    code: template.code,
    name: template.name,
    category: template.category,
    poster: template.poster,
    guide: template.guide.replace(/\s+/g, ' ').slice(0, 320),
    /** 模板自己的画风由 guide 决定；这里只标出通用审美底座，不预设风格方向。 */
    aesthetic: AESTHETIC_SPEC.id,
  }
}

function summarizeTemplate(template: MotionTemplate) {
  return {
    id: template.id,
    name: template.name,
    summary: template.summary,
    tags: motionTemplateTags(template),
    duration: template.duration,
    editable: template.editable,
    brand: template.brand,
  }
}

/**
 * 动效工程相关工具。与普通生成工具分开：它们读写的是本地 HTML 工程，
 * 不调用任何付费生成接口；只有 render 会启动本机 CLI。
 */
export async function executeMotionTool(
  call: AgentToolCall,
  conversation: AgentConversation,
  timeline: { allowedClipIds?: Set<string>; allowedMotionIds?: Set<string>; revision?: number },
): Promise<unknown> {
  const motion = useMotionStore()
  const projects = useEditProjectStore()

  /** 写回后若取景窗口被归一（整段重写），同步本轮时间轴修订号，避免后续编辑误判过期。 */
  function normalizeWindowAfterWrite(motionId: string, duration: number, revisionBefore?: number) {
    if (!conversation.projectId) return
    if (
      revisionBefore !== undefined &&
      projects.revisionOf(conversation.projectId) !== revisionBefore
    ) return
    const changed = projects.normalizeMotionClipWindow(conversation.projectId, motionId, duration)
    const synced = projects.syncMotionAssetDuration(conversation.projectId, motionId, duration)
    if ((changed || synced) && timeline.revision === revisionBefore) {
      timeline.revision = projects.revisionOf(conversation.projectId)
    }
  }
  /** 当前工程在时间轴上需要覆盖的最长秒数（来自镜头或绑定片段窗口）。 */
  function requiredSecondsFor(motionId: string, shot?: ReturnType<typeof activeAnimationShot>): number {
    let need = shot && shot.motionId === motionId ? Number(shot.duration) || 0 : 0
    const project = conversation.projectId ? projects.getProject(conversation.projectId) : null
    if (project) {
      for (const track of project.tracks) {
        for (const clip of track.clips) {
          if (clip.kind !== 'motion' || clip.motionId !== motionId) continue
          need = Math.max(need, (clip.trimStart || 0) + clip.duration)
        }
      }
    }
    return Math.round(need * 1000) / 1000
  }

  function validateRequiredDuration(motionId: string, source: string, shot?: ReturnType<typeof activeAnimationShot>) {
    const required = requiredSecondsFor(motionId, shot)
    if (!(required > 0)) return
    const problems = motionTimingProblems(source, required)
    if (!problems.length) return
    throw new Error(
      `源码时长不足：${problems.join('；')}。时间轴片段需要 ${required} 秒，请把根合成、片段 data-duration 与时间线延长到至少 ${required} 秒并让动画持续到片尾；当前内容未保存。`,
    )
  }

  /** 兼容模型传片段 id / 片段名：未选中片段时也能按项目摘要定位到真实 motionId。 */
  function resolveMotionId(raw: unknown): string {
    const key = String(raw || '').trim()
    if (!key) return ''
    const project = conversation.projectId ? projects.getProject(conversation.projectId) : null
    const clips = project?.tracks.flatMap((track) => track.clips) || []
    if (clips.some((clip) => clip.motionId === key)) return key
    const byClipId = clips.find((clip) => clip.id === key && clip.motionId)
    if (byClipId?.motionId) return byClipId.motionId
    const byName = clips.filter((clip) => clip.motionId && clip.name === key)
    return byName.length === 1 ? byName[0].motionId! : key
  }

  if (
    timeline.allowedMotionIds &&
    ['read_motion_project', 'write_motion_project', 'import_motion_asset', 'review_motion_project', 'render_motion_project'].includes(call.name) &&
    !timeline.allowedMotionIds.has(resolveMotionId(call.args.motionId))
  ) {
    throw new Error('已阻止访问未选中的动效工程。')
  }

  if (call.name === 'list_motion_templates') {
    const query = String(call.args.query || '').trim().toLowerCase()
    const tag = String(call.args.tag || '').trim()
    const limit = Math.min(12, Math.max(1, Number(call.args.limit) || 6))
    const matches = currentMotionTemplates().filter((template) => {
      if (call.args.editableOnly && !template.editable) return false
      if (tag && !motionTemplateTags(template).includes(tag)) return false
      if (!query) return true
      return [template.name, template.summary, template.style, template.brand, template.reviewFocus, template.useCase, template.presentation]
        .join(' ')
        .toLowerCase()
        .includes(query)
    })
    // 内置风格模板同样参与检索：换风格 / 说「做成美漫」时不能只翻 动效模板库。
    const builtinMatches = tag
      ? []
      : BUILTIN_TEMPLATES.filter((template) => {
          if (!query) return false
          return [template.name, template.nameEn, template.code, template.category, template.guide]
            .join(' ')
            .toLowerCase()
            .includes(query)
        })
    return {
      ok: true,
      total: matches.length + builtinMatches.length,
      templates: matches.slice(0, limit).map(summarizeTemplate),
      builtinTemplates: builtinMatches.slice(0, limit).map(summarizeBuiltinTemplate),
      message:
        '动效模板用 read_motion_template 读 motion.md 后 create_motion_project 建副本；builtinTemplates 是风格提示词，用 read_motion_template 读 guide 后从空白工程实现，不要声称没有模板检索工具。',
    }
  }

  if (call.name === 'read_motion_template') {
    // 任何模板都只追加同一份通用审美规范：不预设、不随机套任何风格方向。
    const aestheticBlock = `\n\n${aestheticBrief()}`
    const builtinTemplate = findBuiltinTemplate(call.args.templateId)
    if (builtinTemplate) {
      return {
        ok: true,
        source: 'builtin',
        template: summarizeBuiltinTemplate(builtinTemplate),
        motionDocument: `${builtinTemplate.guide}${aestheticBlock}`,
        message:
          '内置风格模板是提示词而非工程副本：按 guide 自带的画风实现，并遵守附带的通用审美规范（层级/安全区/字体/对比度/动效克制）；不要自己替换配色或字体。收尾用 review_motion_project 过审美体检。',
      }
    }
    const template = findTemplate(call.args.templateId)
    let document = ''
    let documentError = ''
    if (call.args.includeDocument !== false && template.motionDoc) {
      try {
        document = (await fetchMotionText(template.motionDoc)).slice(0, MAX_DOC_CHARS)
      } catch (error) {
        documentError = String((error as Error)?.message || error)
      }
    }
    return {
      ok: true,
      template: {
        ...summarizeTemplate(template),
        style: template.style,
        reviewFocus: template.reviewFocus,
        width: template.width,
        height: template.height,
        sourceUrl: template.sourceUrl,
        referenceVideo: motionAssetUrl(template.video),
        cover: motionAssetUrl(template.cover),
        files: template.files.map((file) => file.path),
      },
      motionDocument: `${document}${aestheticBlock}`,
      documentError,
      message: template.editable
        ? '这条模板有可编辑工程，create_motion_project 会按文件清单复制成独立副本；风格以模板工程为准，通用审美规范只用于收口，收尾用 review_motion_project 过审美体检。'
        : '这条模板只有参考视频与动效说明：按镜头顺序、停留点与动效语言重建，并遵守通用审美规范，不要承诺精确复刻。收尾用 review_motion_project 过审美体检。',
    }
  }

  if (call.name === 'create_motion_project') {
    if (timeline.allowedMotionIds) throw new Error('已阻止在元素级修改中创建未选中的动效工程。')
    if (!conversation.projectId) throw new Error('当前对话没有关联剪辑项目，无法把动效工程放入时间轴。')
    const shot = activeAnimationShot(conversation)
    if (shot?.motionId || shot?.clipId) throw new Error(`${shot.id} 已创建工程 ${shot.motionId || shot.clipId}，请继续写回源码，不要重复创建。`)
    if (shot) {
      if (Number(call.args.at) !== shot.timelineStart || Number(call.args.duration) !== shot.duration) {
        throw new Error(`${shot.id} 必须固定使用 at=${shot.timelineStart ?? 0}、duration=${shot.duration}，不得改变镜头槽位。`)
      }
    }
    if (shot && typeof call.args.source === 'string' && call.args.source.trim()) {
      throw new Error(`${shot.id} 请分两步执行：先 create_motion_project 获得 motionId 与素材路径，再 write_motion_project 写回完整源码。`)
    }
    const template = call.args.templateId ? findTemplate(call.args.templateId) : undefined
    const rawName = String(call.args.name || template?.name || '未命名动效').slice(0, 72)
    const name = shot ? `${shot.id} · ${rawName}` : rawName
    const dimensions = shot && conversation.production ? motionDimensions(conversation.production) : undefined
    const slotDuration = shot?.duration || (typeof call.args.duration === 'number' ? call.args.duration : 0) || template?.duration || 6
    const revisionBeforeCreate = conversation.projectId ? projects.revisionOf(conversation.projectId) : undefined
    const project = await motion.create({
      name,
      template,
      width: dimensions?.width || template?.width,
      height: dimensions?.height || template?.height,
      shotId: shot?.id,
      duration: slotDuration,
    })
    const requiredAssetPaths: string[] = []
    let clipId = ''
    try {
      if (shot) {
        shot.motionId = project.id
        shot.motionWidth = Number(project.width) || undefined
        shot.motionHeight = Number(project.height) || undefined
        for (const source of shot.requiredAssetSources || []) {
          const imported = await importMotionAsset(project.id, source)
          requiredAssetPaths.push(String(imported.path))
        }
        shot.requiredAssetPaths = requiredAssetPaths
        // 可编辑模板副本已经是完整工程（画幅、镜号都注入过）；但模板时长短于本镜时
        // 仍需写回延长到镜头时长，不能只 create 就记为可用。
        const readyDuration = Number(project.duration) || Number(template?.duration) || 0
        if (project.sourceReady && readyDuration + 0.05 >= (Number(shot.duration) || 0)) {
          shot.motionSourceReady = true
        }
      }
      const source = typeof call.args.source === 'string' ? call.args.source.trim() : ''
      if (source) {
        validateShotSource(source, shot, conversation)
        if (!shot) {
          const problems = motionTimingProblems(source, Number(slotDuration) || 0)
          if (problems.length) {
            throw new Error(`动效时长不足：${problems.join('；')}。请把根合成、片段 data-duration 与时间线延长到片段时长，并让画面活动持续到片尾；当前内容未保存。`)
          }
        }
        const saved = await motion.saveSource(project.id, source)
        project.duration = Number(saved.meta?.duration) || Number(project.duration) || slotDuration
        if (shot) shot.motionSourceReady = true
      }
      const shotTrack = shot ? projects.createTrack(conversation.projectId, 'video') : null
      const clip = projects.appendAsset(
        conversation.projectId,
        {
          kind: 'motion',
          name,
          url: project.entryUrl || '',
          motionId: project.id,
          duration: Number(project.duration) || slotDuration,
          source: 'chat',
        },
        {
          at: shot?.timelineStart ?? (typeof call.args.at === 'number' ? call.args.at : undefined),
          duration: shot?.duration || slotDuration,
          trackId: shotTrack?.id,
          allowBeyondSource: !!shot,
        },
      )
      if (!clip) throw new Error('时间轴片段创建失败。')
      clipId = clip.id
      if (shot) shot.clipId = clip.id
      if (
        revisionBeforeCreate !== undefined &&
        timeline.revision === revisionBeforeCreate &&
        projects.revisionOf(conversation.projectId) !== revisionBeforeCreate
      ) {
        timeline.revision = projects.revisionOf(conversation.projectId)
      }
      return {
        ok: true,
        motionId: project.id,
        clipId: clip.id,
        shotId: shot?.id,
        requiredAssetPaths,
        entryUrl: project.entryUrl,
        missingFiles: project.missingFiles || [],
        message: requiredAssetPaths.length
          ? `工程已入轨。用户原始素材已复制到 ${requiredAssetPaths.join('、')}；write_motion_project 的源码必须真实引用这些路径，禁止重绘或改色。`
          : shot && Number(project.duration) + 0.05 < Number(shot.duration)
            ? `工程已入轨，但当前时长只有 ${Number(project.duration) || 0} 秒，短于本镜 ${shot.duration} 秒；write_motion_project 必须把根合成、片段 data-duration 与时间线延长到 ${shot.duration} 秒并让动画撑满全镜。`
            : '动效工程已入轨。改文案与动效用 read_motion_project / write_motion_project；要出片再 render_motion_project。',
      }
    } catch (error) {
      // 创建、素材导入、源码写回和入轨是一个事务；任何一步失败都不留下孤儿工程或半入轨片段。
      if (clipId) projects.removeClip(conversation.projectId, clipId)
      if (
        revisionBeforeCreate !== undefined &&
        timeline.revision === revisionBeforeCreate &&
        projects.revisionOf(conversation.projectId) !== revisionBeforeCreate
      ) {
        timeline.revision = projects.revisionOf(conversation.projectId)
      }
      if (shot) {
        shot.motionId = undefined
        shot.clipId = undefined
        shot.motionWidth = undefined
        shot.motionHeight = undefined
        shot.requiredAssetPaths = undefined
        shot.motionSourceReady = false
      }
      try {
        await motion.discard(project.id)
      } catch (rollbackError) {
        throw new Error(`${(error as Error)?.message || error}；工程回滚失败：${(rollbackError as Error)?.message || rollbackError}`)
      }
      throw error
    }
  }

  if (call.name === 'import_motion_asset') {
    const motionId = resolveMotionId(call.args.motionId)
    const source = String(call.args.source || '').trim()
    if (!motionId || !source) throw new Error('需要 motionId 与上传素材地址 source。')
    const shot = activeAnimationShot(conversation)
    if (shot && shot.motionId !== motionId) throw new Error(`${shot.id} 只能导入到自己的工程 ${shot.motionId || '(尚未创建)'}。`)
    const payload = await importMotionAsset(motionId, source, String(call.args.fileName || ''))
    const libraryNote = source.startsWith('sfx:')
      ? `音效已复制到 ${payload.path}，请按 meta 里的 durationSec / peakAtSec 对齐动作点，并用 <audio> 标签写入工程。`
      : `素材已复制到 ${payload.path}。请在 index.html 中使用这个相对路径，不要再调用图片/视频生成。`
    return { ...payload, message: libraryNote }
  }

  if (call.name === 'read_motion_project') {
    const motionId = resolveMotionId(call.args.motionId)
    if (!motionId) throw new Error('缺少 motionId。')
    const shot = activeAnimationShot(conversation)
    if (shot && shot.motionId && shot.motionId !== motionId) throw new Error(`${shot.id} 只能读取自己的工程 ${shot.motionId}。`)
    const state = await motion.load(motionId, true)
    if (!state.source) throw new Error(state.error || '读取工程失败。')

    // 按关键字定位：只改某个文案/元素时，不必把整份源码塞进上下文。
    const query = String(call.args.query || '').trim()
    if (query) {
      const lines = state.source.split('\n')
      const matches: Array<{ line: number; text: string }> = []
      lines.forEach((line, index) => {
        if (matches.length >= 20) return
        if (line.includes(query)) matches.push({ line: index + 1, text: line.slice(0, 600) })
      })
      return {
        ok: true,
        motionId,
        meta: state.meta,
        variables: state.variables,
        totalChars: state.source.length,
        totalLines: lines.length,
        query,
        matches,
        hint: matches.length
          ? '把命中的原文（可带相邻行）作为 write_motion_project 的 patch find，只改这一段。'
          : '没有命中的行，换一个关键字，或先用 offset/limit 读取目标区域。',
      }
    }

    const total = state.source.length
    const offset = Math.max(0, Math.min(total, Number(call.args.offset) || 0))
    const limit = Math.max(1_000, Math.min(MAX_READ_CHARS, Number(call.args.limit) || DEFAULT_READ_CHARS))
    const end = Math.min(total, offset + limit)
    const hasMore = end < total
    return {
      ok: true,
      motionId,
      meta: state.meta,
      variables: state.variables,
      offset,
      totalChars: total,
      hasMore,
      ...(hasMore ? { nextOffset: end } : {}),
      source: state.source.slice(offset, end),
      hint: hasMore
        ? `源码共 ${total} 字符，本次返回 ${offset}-${end}。继续读取传 offset=${end}；只改局部可以改用 query 定位。`
        : `源码共 ${total} 字符，已全部返回。`,
    }
  }

  if (call.name === 'write_motion_project') {
    const motionId = resolveMotionId(call.args.motionId)
    if (!motionId) throw new Error('缺少 motionId。')
    const shot = activeAnimationShot(conversation)
    if (shot && shot.motionId !== motionId) throw new Error(`${shot.id} 只能写回自己的工程 ${shot.motionId || '(尚未创建)'}。`)
    const mode = ['patch', 'append'].includes(String(call.args.mode))
      ? String(call.args.mode) as 'patch' | 'append'
      : 'replace'

    // patch：小改动只替换原文，不重写整份源码；这是长工程最稳的改法。
    if (mode === 'patch') {
      const edits = Array.isArray(call.args.edits) ? call.args.edits.slice(0, 20) : []
      if (!edits.length) throw new Error('patch 模式需要 edits 数组，每项包含 find 与 replace。')
      const state = await motion.load(motionId, true)
      if (!state.source?.trim()) throw new Error('工程还没有源码，先用 mode=replace 写入最小可运行骨架。')
      const { source: next, applied } = applyMotionEdits(
        state.source,
        edits as MotionSourceEdit[],
      )
      if (next.length > MAX_SOURCE_CHARS) {
        throw new Error(`修改后源码 ${next.length} 字符，超过 ${MAX_SOURCE_CHARS} 上限。请精简内容，不要内嵌大文件。`)
      }
      validateShotSource(next, shot, conversation)
      validateRequiredDuration(motionId, next, shot)
      const revisionBefore = conversation.projectId ? projects.revisionOf(conversation.projectId) : undefined
      const saved = await motion.saveSource(motionId, next)
      normalizeWindowAfterWrite(motionId, Number(saved.meta?.duration) || 0, revisionBefore)
      if (shot) shot.motionSourceReady = true
      return {
        ok: true,
        motionId,
        mode,
        applied: applied.length,
        targets: applied,
        chars: next.length,
        variables: saved.variables,
        message: '已在原文件上局部替换并写回，预览会重新加载。',
      }
    }

    const source = String(call.args.source || '')
    if (!source.trim()) throw new Error('replace / append 模式需要 source。')
    const final = call.args.final === true

    if (mode === 'replace') {
      if (source.length > MAX_SINGLE_WRITE_CHARS) {
        throw new Error(
          `单次写回 ${source.length} 字符，超过安全上限 ${MAX_SINGLE_WRITE_CHARS}。`
          + ' 只改局部时请用 mode=patch 按原文替换；确实要重写时，先用 mode=replace 写最小骨架，'
          + '之后每次 mode=append 追加一块，最后一块传 final=true。',
        )
      }
      validateShotSource(source, shot, conversation)
      validateRequiredDuration(motionId, source, shot)
      const revisionBefore = conversation.projectId ? projects.revisionOf(conversation.projectId) : undefined
      const state = await motion.saveSource(motionId, source)
      normalizeWindowAfterWrite(motionId, Number(state.meta?.duration) || 0, revisionBefore)
      if (shot) shot.motionSourceReady = true
      return {
        ok: true,
        motionId,
        mode,
        chars: source.length,
        variables: state.variables,
        message: '工程已写回磁盘，预览会重新加载。未渲染 MP4；需要出片时再调用 render_motion_project。',
      }
    }

    // append：每次只追加一段，最后一块再校验完整源码，避免半成品被当成成品。
    const state = await motion.load(motionId, true)
    if (!state.source?.trim()) throw new Error('append 之前必须先用 mode=replace 写入最小可运行骨架。')
    const combined = `${state.source}${source}`
    if (combined.length > MAX_SOURCE_CHARS) {
      throw new Error(`工程源码已达到 ${combined.length} 字符，超过 ${MAX_SOURCE_CHARS} 上限。请精简内容，不要继续追加内嵌大文件。`)
    }
    if (final) {
      validateShotSource(combined, shot, conversation)
      validateRequiredDuration(motionId, combined, shot)
    }
    const revisionBefore = conversation.projectId ? projects.revisionOf(conversation.projectId) : undefined
    const saved = await motion.saveSource(motionId, combined)
    normalizeWindowAfterWrite(motionId, Number(saved.meta?.duration) || 0, revisionBefore)
    if (shot && final) shot.motionSourceReady = true
    return {
      ok: true,
      motionId,
      mode,
      final,
      chars: combined.length,
      appended: source.length,
      variables: saved.variables,
      message: final
        ? '最后一块已追加并完成完整校验，工程可预览；继续用 review_motion_project 复查。'
        : `本次追加 ${source.length} 字符，当前共 ${combined.length} 字符。继续追加下一块；最后一块必须传 final=true。`,
    }
  }

  if (call.name === 'review_motion_project') {
    const motionId = resolveMotionId(call.args.motionId)
    if (!motionId) throw new Error('缺少 motionId。')
    // 代码层复查（lint / 字体 / 安全区 / 重叠 / 对比度）与画面层复查（真实帧）分开：
    // 只有后者能发现「开场一片空白」「整镜没动」这类观众第一眼就看见的问题。
    const reviewShot = activeAnimationShot(conversation)
    const requiredSeconds = requiredSecondsFor(motionId, reviewShot)
    const checkResult = await checkMotionProject(motionId, Number(call.args.samples) || 5)
      .then((report) => ({ report, error: '' }))
      .catch((error) => ({ report: null, error: String((error as Error)?.message || error) }))
    const frameResult = await captureMotionFrames(motionId, Number(call.args.frames) || 5, requiredSeconds)
      .then((report) => ({ report, error: '' }))
      .catch((error) => ({ report: null, error: String((error as Error)?.message || error) }))
    const report = checkResult.report
    const frameReport = frameResult.report
    const rawFindings = [
      ...(report?.findings || []),
      ...(frameReport?.findings || []),
    ]
    const runtimeMessages = [
      ...rawFindings
        .filter(isMotionRuntimeUnavailableFinding)
        .map((finding) => String(finding.message || finding.code || '')),
      ...(checkResult.error ? [checkResult.error] : []),
      ...(isMotionRuntimeUnavailableMessage(frameResult.error) ? [frameResult.error] : []),
    ].filter(Boolean)
    const reviewUnavailable = !report || runtimeMessages.length > 0
    const findings = [
      ...(report?.findings || []).filter((finding) => finding.severity !== 'info' && !isMotionRuntimeUnavailableFinding(finding)),
      ...(frameReport?.findings || []).filter((finding) => !isMotionRuntimeUnavailableFinding(finding)),
    ].slice(0, 32)
    const errors = findings.filter((finding) => finding.severity === 'error')
    const passed = !reviewUnavailable && !!report?.passed && !errors.length
    // 审美体检分两层：源码层在 check，画面层在 frames；合并成一份给模型和界面看。
    const aestheticChecks = [...(report?.aesthetic?.checks || []), ...(frameReport?.aesthetic?.checks || [])]
    const aestheticWarnings = findings.filter((finding) => finding.stage === 'aesthetic' && finding.severity === 'warning')
    const aesthetic = {
      spec: report?.aesthetic?.spec || frameReport?.aesthetic?.spec,
      score: report?.aesthetic?.score ?? null,
      status: report?.aesthetic?.status || frameReport?.aesthetic?.status || 'pass',
      checks: aestheticChecks,
      warningCount: aestheticWarnings.length,
    }
    const frameError = frameResult.error || ''
    const baseMessage = errors.some((finding) => finding.code === 'remote_asset')
      ? '复查发现远程资源：离线环境里字体/动效库会静默失败，先把它们本地化（import_motion_asset 或改成系统字体/本机脚本），再复查。'
      : errors.length
        ? errors.some((finding) => MOTION_FRAME_BLOCK_CODES.has(finding.code))
          ? '复查发现成片级问题（首帧空白 / 开场太晚 / 整镜静止 / 结尾空白 / 后段提前静止 / 工程时长不足）：按提示延长动作与时间线并修正画面节奏，然后重新写回源码再复查；不要只改 lint 报错。'
          : '复查发现 error 级问题：请只在最新源码上修正对应元素（字体、安全区、重叠、对比度、离线资源），修完再调用 review_motion_project；禁止重做整份工程或回退此前的修改。'
        : passed
          ? aestheticWarnings.length
            ? `复查通过（无 error）。审美体检有 ${aestheticWarnings.length} 条 warning（${
                aestheticWarnings[0]?.message || ''
              }），可作为优化项，不必重写整份工程。`
            : '复查通过：代码层、审美体检与真实画面帧都没有 error。warning 可作为优化项，不必重写整份工程。'
          : ''
    const message = reviewUnavailable && !errors.length
      ? `复查环境暂不可用（${runtimeMessages.join('；') || '检测工具未就绪'}）：这不是源码内容问题，不要因此修改源码、重做工程或反复调用复查；已写回的源码与镜头可直接继续。`
      : baseMessage
    return {
      // 环境故障不能伪装成源码不合格，否则模型会反复改稿；明确告知不要返工。
      ok: true,
      passed,
      reviewUnavailable,
      motionId,
      summary: {
        errorCount: errors.length,
        warningCount:
          findings.filter((item) => item.severity === 'warning').length,
        findings: findings.length,
      },
      browserSkipped: report?.browserSkipped ?? false,
      aesthetic,
      findings: findings.map((finding) => ({
        severity: finding.severity,
        stage: finding.stage,
        code: finding.code,
        message: finding.message,
        selector: finding.selector,
        time: finding.time,
      })),
      frames: frameReport?.frames || [],
      frameError,
      reviewError: reviewUnavailable ? runtimeMessages.join('；') : '',
      message,
    }
  }

  if (call.name === 'render_motion_project') {
    const motionId = resolveMotionId(call.args.motionId)
    if (!motionId) throw new Error('缺少 motionId。')
    // 成片规范门禁：渲染是不可逆的交付动作，先看真实帧再决定能不能出片。
    const renderShot = activeAnimationShot(conversation)
    const gateSeconds = requiredSecondsFor(motionId, renderShot)
    if (call.args.force !== true) {
      const frames = await captureMotionFrames(motionId, 5, gateSeconds).catch((error) => {
        const message = String((error as Error)?.message || error)
        if (isMotionRuntimeUnavailableMessage(message)) {
          throw new Error(`动效运行环境暂不可用（${message}）：这是检测/渲染组件问题，不是源码问题；不要修改源码或重复调用，先如实告知用户。`)
        }
        return null
      })
      const blocking = (frames?.findings || []).filter(
        (finding) => finding.severity === 'error' && MOTION_FRAME_BLOCK_CODES.has(finding.code),
      )
      if (blocking.length) throw new Error(motionRenderBlockMessage(blocking))
    }
    // 模板工程可能长达几十秒；本镜只占时间轴的 duration 秒，
    // 只渲染这一段，避免为 5 秒镜头整段渲染 48 秒模板。
    const shot = renderShot
    const end = shot && shot.motionId === motionId ? Number(shot.duration) || 0 : 0
    const url = await motion.render(motionId, end || undefined)
    // 时间轴固定使用 动效实时预览：渲染只是导出产物，
    // 不再把片段换成 MP4 快照，避免某次空白/过期渲染长期占住轨道。
    return {
      ok: true,
      url,
      motionId,
      message: 'MP4 已渲染完成；时间轴仍使用实时工程预览，导出时按 motionId 现场出片。',
    }
  }

  throw new Error(`未知的动效工具：${call.name}`)
}
