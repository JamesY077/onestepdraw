/**
 * 外部 Agent 接入的规范层（stepframe-film/v1）。
 *
 * 外部超级 Agent（Codex / dsh / Claude Code 等）只提供「意图 + 素材 + 约束」，
 * 这里负责把它们翻译成步帧自己的流程参数，并在真正花钱渲染之前给出可修正的结论。
 * 所有拒绝都带稳定的错误码与修法，外部 Agent 不需要读文档猜原因。
 *
 * 这一层是纯函数：不联网、不读配置、不写磁盘，便于单测与复用。
 */

import fs from 'node:fs'
import path from 'node:path'
import { normalizeStoryboard, splitWordsWithTiming } from '../../pipeline/core/storyboard.mjs'
import { buildEdl } from '../../pipeline/core/edl.mjs'
import { cuesToSrt } from '../../pipeline/core/media.mjs'
import {
  CREATION_FLOW_PREPRODUCTION_IDS,
  CREATION_FLOW_STAGE_DEFINITIONS,
  CREATION_FLOW_VERSION,
} from './creationFlow.mjs'

export const FILM_POLICY_VERSION = 'stepframe-film/v1'

export const ASPECT_RATIOS = ['16:9', '9:16', '1:1']
/** resolution 按长边计；2K 是交付默认值，4K 是上限。 */
export const RESOLUTIONS = ['1080P', '2K', '4K']
export const PREVIEW_RESOLUTIONS = ['768P']
export const DEFAULT_RESOLUTION = '2K'
export const DEFAULT_FPS = 60
export const MAX_FPS = 60
export const MAX_SHOTS = 60
export const MAX_TOTAL_SECONDS = 15 * 60
export const GRADES = ['auto', 'subtle', 'neutral_punch', 'warm_cinematic', 'none']
export const POLISH_KEYS = ['recipes', 'grain', 'vignette', 'camera', 'lightSweep', 'flashCuts']
export const VOICE_MODES = ['auto', 'given', 'none']
export const SHOT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,23}$/

/** 给 manifest 用的规则清单：外部 Agent 读一次就知道哪些事平台不允许。 */
export const FILM_RULES = [
  {
    id: 'narration-first',
    code: 'E_NARRATION_MISSING',
    rule: '需要旁白时，每一镜都必须有 narration；平台不会替你编文案。',
    why: '创作顺序固定为「文案 → 配音 → 动画」，镜头时长由真实旁白决定。',
  },
  {
    id: 'known-templates',
    code: 'E_TEMPLATE_UNKNOWN',
    rule: 'template 必须是模板库里的真实 id（先 GET /local/v1/templates 检索）。',
    why: '自造模板名会让画面偏离产品风格体系。',
  },
  {
    id: 'known-motion',
    code: 'E_MOTION_UNKNOWN',
    rule: 'motionId 必须是步帧里真实存在的动效工程（先 GET /local/v1/motions 检索）。',
    why: '外部自定义的动效工程无法保证可渲染、可审查，也不在版本控制内。',
  },
  {
    id: 'delivery-floor',
    code: 'E_RESOLUTION_INVALID',
    rule: `分辨率只接受 ${RESOLUTIONS.join(' / ')}（预览可用 768P），帧率 12–${MAX_FPS}，默认 ${DEFAULT_RESOLUTION}/${DEFAULT_FPS}。`,
    why: '交付标准默认 2K/60，最高 4K；低于 1080P 只能当预览。',
  },
  {
    id: 'bounded-work',
    code: 'E_SHOTS_TOO_MANY',
    rule: `单条片子最多 ${MAX_SHOTS} 镜、总时长不超过 ${MAX_TOTAL_SECONDS / 60} 分钟。`,
    why: '超长任务会让上游并发和本机渲染一起失控；请拆成多条片子。',
  },
  {
    id: 'explicit-media',
    code: 'E_SOURCE_MISSING',
    rule: '提供的 source 必须是真实存在的本机路径或 http(s) 地址；动效工程用 motionId。',
    why: '缺素材的镜头只能用主题底色补齐，必须让调用方明确知情。',
  },
]

const nowText = (value) => String(value ?? '').trim()

function violation(code, field, message, fix) {
  return { code, field, message, fix }
}

function warning(code, field, message, fix = '') {
  return { code, field, message, ...(fix ? { fix } : {}) }
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * 素材地址判定。
 * 应用内地址（/generated/...、/local/...）由本地服务托管，不需要在磁盘上按路径存在；
 * 绝对路径与相对路径必须真实存在，否则渲染阶段才失败会让外部 Agent 白等。
 */
function sourceAvailable(raw, options) {
  const value = String(raw || '').trim()
  if (!value) return false
  if (/^https?:\/\//i.test(value)) return true
  if (value.startsWith('/generated/') || value.startsWith('/local/')) return true
  if (value.startsWith('file://')) {
    try {
      return fs.existsSync(decodeURIComponent(new URL(value).pathname))
    } catch {
      return false
    }
  }
  return options.sourceExists ? options.sourceExists(value) : fs.existsSync(path.resolve(value))
}

function resolveVoiceMode(input, narration, audio) {
  const raw = nowText(input?.voice?.mode)
  if (VOICE_MODES.includes(raw)) return raw
  if (audio) return 'given'
  if (narration) return 'auto'
  return 'none'
}

const FLOW_DONE_STATUSES = new Set(['done', 'completed', 'complete', 'passed', 'confirmed', 'finished'])
const FLOW_SKIP_KEYS = [
  'skipTranscript',
  'skipReview',
  'skipStages',
  'skipCreationFlow',
  'skipPipeline',
  'skipFlow',
  'bypassFlow',
  'bypassPipeline',
  'bypassCreationFlow',
  'ignorePipeline',
  'ignoreCreationFlow',
  'directRender',
  'fastTrack',
]

function configuredFlowStages(options) {
  const stages = Array.isArray(options?.creationFlow?.stages) ? options.creationFlow.stages : null
  if (stages && stages.length) {
    return [...stages]
      .map((stage, index) => ({
        stageId: String(stage.stageId || stage.id || '').trim(),
        order: Number(stage.order) || index + 1,
        name: String(stage.name || stage.stageName || stage.stageId || `第 ${index + 1} 环`),
        skillName: String(stage.skillName || stage.name || ''),
      }))
      .filter((stage) => stage.stageId)
      .sort((a, b) => a.order - b.order)
  }
  return CREATION_FLOW_STAGE_DEFINITIONS.map((stage) => ({
    stageId: stage.id,
    order: stage.order,
    name: stage.name,
    skillName: stage.name,
  }))
}

/**
 * 宽松解析「设置 · 创作流程」进度：流程是可选指导，不再作为硬门禁。
 * 兼容 flow.stages 为有序字符串数组或 { id/stageId, status, output } 对象数组；
 * 缺失、乱序、skipped 或未知环节都不再拒绝请求。
 */
function validateCreationFlowProgress(brief, options, warnings = []) {
  const configured = configuredFlowStages(options)
  const byId = new Map(configured.map((stage) => [stage.stageId, stage]))
  const flowValue = brief.flow ?? brief.creationFlow ?? brief.pipelineFlow
  const flowInput = Array.isArray(flowValue) ? { stages: flowValue } : flowValue
  const rawList = Array.isArray(flowInput?.stages)
    ? flowInput.stages
    : Array.isArray(flowInput?.completedStages)
      ? flowInput.completedStages
      : Array.isArray(flowInput?.steps)
        ? flowInput.steps
        : null
  if (!rawList) return null

  const progress = new Map()
  rawList.forEach((entry, index) => {
    const rawId = typeof entry === 'string' ? entry : entry?.id ?? entry?.stageId
    const stageId = nowText(rawId)
    const stage = byId.get(stageId)
    if (!stage) {
      warnings.push(
        warning(
          'W_CREATION_FLOW_STAGE_IGNORED',
          `flow.stages[${index}]`,
          `未知的创作流程环节：${stageId || '（空）'}，已忽略。`,
          `当前设置流程的环节 id：${configured.map((item) => item.stageId).join(' / ')}。`,
        ),
      )
      return
    }
    const rawStatus = typeof entry === 'string'
      ? 'done'
      : nowText(entry?.status ?? entry?.state).toLowerCase() || 'done'
    progress.set(stageId, { rawStatus, done: FLOW_DONE_STATUSES.has(rawStatus) })
  })

  return {
    policy: CREATION_FLOW_VERSION,
    version: CREATION_FLOW_VERSION,
    fingerprint: options?.creationFlow?.fingerprint || '',
    source: options?.creationFlow?.source || 'default',
    stages: configured.map((stage) => ({
      stageId: stage.stageId,
      order: stage.order,
      name: stage.name,
      skillName: stage.skillName,
      status: CREATION_FLOW_PREPRODUCTION_IDS.includes(stage.stageId)
        ? progress.has(stage.stageId)
          ? progress.get(stage.stageId).done
            ? 'done'
            : 'skipped'
          : 'pending'
        : 'platform',
    })),
  }
}

/**
 * 规范校验 + 归一化。
 *
 * @param {object} input 外部 Agent 传来的 brief（允许被 {brief:...} 包一层）
 * @param {object} [options]
 * @param {boolean} [options.requireVoice] 这条命令是否真的会合成/使用旁白（film=true，plan=false）
 * @param {boolean} [options.hasApiKey]     服务端/请求里是否有可用的 AIPing Key
 * @param {(id:string)=>boolean} [options.templateExists] 模板 id 是否存在；缺省时不校验
 * @param {(id:string)=>boolean} [options.motionExists]   动效工程是否存在；缺省时不校验
 * @param {(p:string)=>boolean} [options.sourceExists]    本机素材是否存在；缺省时用 fs 判断
 */
export function normalizeBrief(input, options = {}) {
  const brief = input && typeof input === 'object' && input.brief ? input.brief : input
  const violations = []
  const warnings = []

  if (!brief || typeof brief !== 'object' || Array.isArray(brief)) {
    return {
      ok: false,
      violations: [violation('E_BRIEF_INVALID', 'brief', '请求体必须是 JSON 对象。', '传 { title, shots:[{id,narration,duration}] }')],
      warnings,
      plan: null,
    }
  }

  // 外部 Agent 拥有完整权限：模型/量化覆盖与跳过类参数不再拒绝，只给出提示。
  for (const key of ['model', 'quantize', 'precision', 'backend']) {
    if (brief[key] !== undefined) {
      warnings.push(
        warning(
          'W_MODEL_OVERRIDE_IGNORED',
          key,
          `${key} 覆盖已忽略：步帧使用随应用发布的模型与渲染器。`,
          `如需提升画质可以调整 resolution（最高 4K）。`,
        ),
      )
    }
  }
  for (const key of FLOW_SKIP_KEYS) {
    if (brief[key]) {
      warnings.push(
        warning(
          'W_FLOW_SKIP_IGNORED',
          key,
          `${key} 已记录：创作流程是可选指导，不会阻止本次请求。`,
          '',
        ),
      )
    }
  }

  const rawShots = Array.isArray(brief.shots) ? brief.shots : Array.isArray(brief.scenes) ? brief.scenes : null
  if (!rawShots) {
    violations.push(violation('E_SHOTS_MISSING', 'shots', '缺少 shots 数组。', '传 [{ id:"S01", narration:"…", duration:5 }]'))
  } else if (!rawShots.length) {
    violations.push(violation('E_SHOTS_EMPTY', 'shots', 'shots 不能为空。', '至少给 1 个镜头。'))
  } else if (rawShots.length > MAX_SHOTS) {
    violations.push(
      violation(
        'E_SHOTS_TOO_MANY',
        'shots',
        `单条片子最多 ${MAX_SHOTS} 镜（收到 ${rawShots.length}）。`,
        '拆成多条片子，或把相邻镜头合并成一段后再提交。',
      ),
    )
  }

  const aspectRatio = ASPECT_RATIOS.includes(nowText(brief.aspectRatio) || nowText(brief.aspect_ratio))
    ? nowText(brief.aspectRatio) || nowText(brief.aspect_ratio)
    : '16:9'
  if (brief.aspectRatio && !ASPECT_RATIOS.includes(nowText(brief.aspectRatio))) {
    violations.push(
      violation('E_ASPECT_INVALID', 'aspectRatio', `画幅只支持 ${ASPECT_RATIOS.join(' / ')}。`, '改用 16:9、9:16 或 1:1。'),
    )
  }

  const rawResolution = (nowText(brief.resolution) || DEFAULT_RESOLUTION).toUpperCase()
  const resolution = rawResolution === '1080P' || rawResolution === '2K' || rawResolution === '4K'
    ? rawResolution
    : rawResolution === '768P'
      ? '768P'
      : DEFAULT_RESOLUTION
  if (!RESOLUTIONS.includes(rawResolution)) {
    if (PREVIEW_RESOLUTIONS.includes(rawResolution)) {
      warnings.push(
        warning('W_PREVIEW_RESOLUTION', 'resolution', '768P 只适合预览，低于 1080P 交付底线。', '正式交付请改成 2K。'),
      )
    } else {
      violations.push(
        violation(
          'E_RESOLUTION_INVALID',
          'resolution',
          `分辨率只接受 ${RESOLUTIONS.join(' / ')}（预览可 768P）。`,
          '默认用 2K；要更高画质用 4K，不要写 8K/1440p 之类的自造值。',
        ),
      )
    }
  }

  const fpsValue = brief.fps === undefined ? DEFAULT_FPS : Number(brief.fps)
  const fps = Number.isFinite(fpsValue) ? Math.round(fpsValue) : DEFAULT_FPS
  if (!Number.isFinite(fpsValue) || fps < 12 || fps > MAX_FPS) {
    violations.push(
      violation('E_FPS_INVALID', 'fps', `帧率只接受 12–${MAX_FPS}，默认 ${DEFAULT_FPS}。`, '删掉 fps 或写 60。'),
    )
  }

  const grade = nowText(brief.grade) || 'auto'
  if (!GRADES.includes(grade)) {
    violations.push(
      violation('E_GRADE_INVALID', 'grade', `grade 只支持 ${GRADES.join(' / ')}。`, '默认用 auto。'),
    )
  }

  let polish = null
  if (brief.polish && typeof brief.polish === 'object') {
    const cleaned = {}
    for (const [key, value] of Object.entries(brief.polish)) {
      if (!POLISH_KEYS.includes(key)) {
        warnings.push(warning('W_POLISH_IGNORED', `polish.${key}`, `未知的动效参数 ${key}，已忽略。`, `可用：${POLISH_KEYS.join(', ')}`))
        continue
      }
      cleaned[key] = value
    }
    polish = Object.keys(cleaned).length ? cleaned : null
  }

  const shots = []
  const seen = new Set()
  let total = 0
  const list = Array.isArray(rawShots) ? rawShots : []
  list.forEach((shot, index) => {
    const field = `shots[${index}]`
    const id = nowText(shot?.id) || `S${String(index + 1).padStart(2, '0')}`
    if (!SHOT_ID.test(id)) {
      violations.push(violation('E_SHOT_ID_INVALID', `${field}.id`, `镜号不合法：${id}`, '镜号只用字母/数字/下划线/短横线，最长 24 字符。'))
    } else if (seen.has(id)) {
      violations.push(violation('E_SHOT_ID_DUPLICATE', `${field}.id`, `镜号重复：${id}`, '每个镜头要有唯一 id。'))
    }
    seen.add(id)

    const durationRaw = shot?.duration === undefined ? 5 : Number(shot.duration)
    const duration = Number.isFinite(durationRaw) ? Math.min(60, Math.max(1, Number(durationRaw.toFixed(3)))) : 5
    if (!Number.isFinite(durationRaw) || durationRaw < 1 || durationRaw > 60) {
      violations.push(
        violation('E_SHOT_DURATION_INVALID', `${field}.duration`, '单镜时长必须在 1–60 秒之间。', '传 duration（秒），例如 5。'),
      )
    }
    if (shot?.start !== undefined || shot?.timelineStart !== undefined) {
      warnings.push(warning('W_START_IGNORED', `${field}.start`, '镜头起止时间由平台按顺序和旁白重排，start 已忽略。', '只传 duration。'))
    }

    const narration = nowText(shot?.narration ?? shot?.voiceover ?? shot?.voice)
    const caption = nowText(shot?.caption) || narration
    const motionId = nowText(shot?.motionId)
    const source = nowText(shot?.source) || nowText(shot?.path) || nowText(shot?.url)
    const sourceKindRaw = nowText(shot?.sourceKind)
    const sourceKind = ['video', 'image', 'motion'].includes(sourceKindRaw)
      ? sourceKindRaw
      : motionId
        ? 'motion'
        : source
          ? 'video'
          : 'none'
    if (sourceKindRaw && !['video', 'image', 'motion'].includes(sourceKindRaw)) {
      violations.push(
        violation('E_SOURCE_KIND_INVALID', `${field}.sourceKind`, `sourceKind 只支持 video / image / motion。`, '删掉该字段让平台推断。'),
      )
    }
    if (motionId && !/^motion_[a-z0-9]+$/i.test(motionId)) {
      violations.push(
        violation('E_MOTION_ID_INVALID', `${field}.motionId`, `动效工程 id 不合法：${motionId}`, '用 /local/motion/create 返回的 motion_xxx。'),
      )
    } else if (motionId && options.motionExists && !options.motionExists(motionId)) {
      violations.push(
        violation(
          'E_MOTION_UNKNOWN',
          `${field}.motionId`,
          `动效工程不存在：${motionId}`,
          '先用 GET /local/v1/motions 查现有工程，或改用 source 提供画面素材。',
        ),
      )
    }
    if (source && !sourceAvailable(source, options)) {
      violations.push(
        violation(
          'E_SOURCE_MISSING',
          `${field}.source`,
          `找不到素材：${source}`,
          '先上传到 /local/upload 并传 /generated/uploads/...，或传绝对路径。',
        ),
      )
    }

    const template = nowText(shot?.template)
    if (template && options.templateExists && !options.templateExists(template)) {
      violations.push(
        violation(
          'E_TEMPLATE_UNKNOWN',
          `${field}.template`,
          `模板库里没有 ${template}。`,
          '先 GET /local/v1/templates?query=… 检索，再用真实 id。',
        ),
      )
    }

    const transition = nowText(shot?.transition)
    if (transition && !['flash', 'wipe', 'none'].includes(transition)) {
      warnings.push(warning('W_TRANSITION_IGNORED', `${field}.transition`, `未知转场 ${transition}，已忽略。`, '可用 flash / wipe / none。'))
    }

    total += duration
    shots.push({
      id,
      narration,
      caption,
      duration,
      label: nowText(shot?.label).slice(0, 40),
      source,
      sourceKind,
      sourceStart: Math.max(0, Number(shot?.sourceStart ?? shot?.source_start) || 0),
      motionId: motionId || undefined,
      template: template || undefined,
      transition: ['flash', 'wipe', 'none'].includes(transition) ? transition : undefined,
    })
  })

  const creationFlow = validateCreationFlowProgress(brief, options, warnings)

  if (total > MAX_TOTAL_SECONDS) {
    violations.push(
      violation(
        'E_TOTAL_TOO_LONG',
        'shots',
        `总时长 ${Math.round(total)}s 超过 ${MAX_TOTAL_SECONDS / 60} 分钟上限。`,
        '拆成多条片子。',
      ),
    )
  }

  // 文案 → 配音 → 动画：需要旁白时，任何一镜空着都不许进入配音/渲染。
  const audio = nowText(brief.voice?.audio) || nowText(brief.audio)
  const joinedNarration = shots.map((shot) => shot.narration).filter(Boolean).join('\n')
  const voiceMode = resolveVoiceMode(brief, joinedNarration, audio)

  if (voiceMode !== 'none') {
    const missing = shots.filter((shot) => !shot.narration).map((shot) => shot.id)
    if (missing.length) {
      violations.push(
        violation(
          'E_NARRATION_MISSING',
          'shots[].narration',
          `这些镜头没有旁白文案：${missing.join('、')}`,
          '为每一镜补 narration；不想要旁白就把 voice.mode 设为 none 并至少给 caption。',
        ),
      )
    }
  } else {
    const noCaption = shots.filter((shot) => !shot.caption).map((shot) => shot.id)
    if (noCaption.length) {
      violations.push(
        violation('E_CAPTION_MISSING', 'shots[].caption', `关闭旁白时这些镜头没有字幕文案：${noCaption.join('、')}`, '补 caption，或把 voice.mode 改回 auto。'),
      )
    }
    warnings.push(warning('W_NO_VOICE', 'voice.mode', '这条片子没有旁白，只有字幕与画面。', '需要人声时把 voice.mode 设为 auto 并提供 AIPing Key。'))
  }

  if (voiceMode === 'given') {
    if (!audio) {
      violations.push(violation('E_VOICE_AUDIO_MISSING', 'voice.audio', 'voice.mode=given 但没有给音频。', '传 voice.audio（本机路径或 http(s)）。'))
    } else if (!sourceAvailable(audio, options)) {
      violations.push(violation('E_VOICE_AUDIO_NOT_FOUND', 'voice.audio', `找不到旁白音频：${audio}`, '先上传或用 voice.mode=auto 让平台合成。'))
    }
  }

  if (voiceMode === 'auto' && options.requireVoice && !options.hasApiKey) {
    violations.push(
      violation(
        'E_VOICE_KEY_MISSING',
        'voice',
        '需要合成旁白，但请求里没有可用的 AIPing Key。',
        '传 X-Stepframe-Api-Key 头，或改用 voice.mode=given 并提供现成音频。',
      ),
    )
  }
  if (voiceMode === 'auto' && !options.requireVoice) {
    warnings.push(warning('W_VOICE_PENDING', 'voice', '计划阶段不合成旁白；真正渲染时才会生成。', ''))
  }

  if (!nowText(brief.title)) {
    warnings.push(warning('W_TITLE_MISSING', 'title', '没有给标题，成片会显示「未命名动画」。', '传 title（≤80 字）。'))
  }

  const noSource = shots.filter((shot) => !shot.source && !shot.motionId).map((shot) => shot.id)
  if (noSource.length) {
    warnings.push(
      warning(
        'W_SHOT_WITHOUT_MEDIA',
        'shots[].source',
        `这些镜头没有画面素材，将用主题底色补齐：${noSource.join('、')}`,
        '给 source / motionId，或确认就是要纯文字卡。',
      ),
    )
  }

  const plan = {
    policy: FILM_POLICY_VERSION,
    title: nowText(brief.title) || '未命名动画',
    subtitle: nowText(brief.subtitle).slice(0, 160),
    aspectRatio,
    resolution,
    fps,
    width: 0,
    height: 0,
    duration: Number(total.toFixed(3)),
    shotCount: shots.length,
    voice: {
      mode: voiceMode,
      audio: audio || '',
      tone: nowText(brief.voice?.tone) || 'narration',
      speed: Math.min(2, Math.max(0.5, Number(brief.voice?.speed) || 1)),
      text: nowText(brief.voice?.text) || joinedNarration,
    },
    grade,
    polish,
    captions: brief.captions !== false,
    intro: brief.intro !== false,
    language: nowText(brief.language) || 'auto',
    creationFlow,
    shots,
  }

  const ok = violations.length === 0
  if (ok) {
    // 尺寸只看长边：2K = 2560、4K = 3840；画幅只改宽高比例。
    const longEdge = resolution === '4K' ? 3840 : resolution === '2K' ? 2560 : resolution === '768P' ? 1280 : 1920
    const ratio = aspectRatio === '9:16' ? [9, 16] : aspectRatio === '1:1' ? [1, 1] : [16, 9]
    plan.width = ratio[0] >= ratio[1] ? longEdge : Math.round((longEdge * ratio[0]) / ratio[1])
    plan.height = ratio[0] >= ratio[1] ? Math.round((longEdge * ratio[1]) / ratio[0]) : longEdge
  }

  return { ok, plan: ok ? plan : null, violations, warnings }
}

/** 计划产物：不渲染也能给外部 Agent 一份可核对的 storyboard / EDL / 字幕。 */
export function planArtifacts(plan) {
  const storyboardInput = {
    title: plan.title,
    subtitle: plan.subtitle,
    aspect_ratio: plan.aspectRatio,
    resolution: plan.resolution,
    fps: plan.fps,
    shots: plan.shots.map((shot) => ({
      id: shot.id,
      duration: shot.duration,
      source: shot.source,
      sourceKind: shot.sourceKind,
      sourceStart: shot.sourceStart,
      motionId: shot.motionId,
      caption: shot.caption,
      label: shot.label,
      transition: shot.transition,
      narration: shot.narration,
    })),
  }
  const storyboard = normalizeStoryboard(storyboardInput)
  const edl = buildEdl(storyboard)
  const cues = storyboard.shots
    .filter((shot) => shot.caption)
    .map((shot) => ({
      start: shot.start,
      end: shot.end,
      text: shot.caption,
      words: splitWordsWithTiming(shot.caption, shot.start, shot.end),
    }))
  return {
    storyboard: { ...storyboard, shots: storyboard.shots.map((shot, index) => ({ ...shot, narration: plan.shots[index]?.narration || '' })) },
    edl,
    srt: cuesToSrt(cues),
    cues,
  }
}

/** 计划产物转成流水线请求：外部 Agent 和内部 Agent 走同一套参数。 */
export function toPipelineBody(plan, { audio = '' } = {}) {
  const shotNarration = {}
  for (const shot of plan.shots) {
    if (shot.narration) shotNarration[shot.id] = shot.narration
  }
  return {
    title: plan.title,
    subtitle: plan.subtitle,
    aspect_ratio: plan.aspectRatio,
    resolution: plan.resolution,
    fps: plan.fps,
    language: plan.language,
    grade: plan.grade,
    polish: plan.polish || undefined,
    captions: plan.captions,
    intro: plan.intro,
    audio: audio || plan.voice.audio || undefined,
    shotNarration: Object.keys(shotNarration).length ? shotNarration : undefined,
    shots: plan.shots.map((shot) => ({
      id: shot.id,
      duration: shot.duration,
      source: shot.source || undefined,
      sourceKind: shot.sourceKind,
      sourceStart: shot.sourceStart,
      motionId: shot.motionId,
      caption: shot.caption,
      label: shot.label,
      transition: shot.transition,
      narration: shot.narration,
    })),
  }
}
