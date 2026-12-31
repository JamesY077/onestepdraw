import type { ProjectResolution } from '@/types/edit'
import type {
  AgentClipRef,
  AgentGeneration,
  AnimationSourceType,
} from '@/types/agent'
import type { UploadedFile } from '@/types/chat'
import {
  AGENT_IMAGE_MODEL,
  AGENT_IMAGE_MODEL_LABEL,
} from '@/features/agent/tools'
import {
  agentVideoDurationForClip,
  projectResolutionForAgentVideoModel,
  resolveAgentVideoModel,
} from '@/features/agent/videoModel'
import { MOTION_EDIT_RULES } from './motionCraft'

/** 选中片段的执行路由。代码动画与媒体素材不能共用文生视频工具。 */
export type SelectedClipRoute = 'animation' | 'motion' | 'media' | 'audio' | 'mixed' | 'none'

export function isAnimationClip(clip: Pick<AgentClipRef, 'kind'>): boolean {
  return clip.kind === 'animation'
}

export function isMotionClip(clip: Pick<AgentClipRef, 'kind'>): boolean {
  return clip.kind === 'motion'
}

export function isEditableMediaClip(clip: Pick<AgentClipRef, 'kind'>): boolean {
  return clip.kind === 'image' || clip.kind === 'video'
}

export function routeSelectedClips(clips: AgentClipRef[] | undefined): SelectedClipRoute {
  if (!clips?.length) return 'none'
  if (clips.every(isAnimationClip)) return 'animation'
  if (clips.every(isMotionClip)) return 'motion'
  if (clips.every(isEditableMediaClip)) return 'media'
  if (clips.every((clip) => clip.kind === 'audio')) return 'audio'
  return 'mixed'
}

/** 图片、视频、音频属于 AIGC / 素材侧；动效工程与代码动画属于动画侧。 */
export function isAigcSideClip(clip: Pick<AgentClipRef, 'kind'>): boolean {
  return clip.kind === 'image' || clip.kind === 'video' || clip.kind === 'audio'
}

export function isAnimationSideClip(clip: Pick<AgentClipRef, 'kind'>): boolean {
  return clip.kind === 'motion' || clip.kind === 'animation'
}

/**
 * 用户消息是否明确把修改范围指向“整个动画 / 全部动画 / 动画中……”。
 * 选中片段仍可携带逐条修改意见，但这类全局要求必须允许访问当前工程内全部动画片段，
 * 不能因为只选中了其中两段就把其余动画工程的读取/导入/写回全部拦掉。
 */
export function requestsWholeAnimationEdit(content: string | undefined): boolean {
  const text = String(content || '')
  if (!text.trim()) return false
  return /(?:整个|全部|所有|每个|各|全片|整支片)(?:的)?\s*(?:动画|动效)|(?<![这该此本个])动画(?:中|里)|(?<![这该此本个])动效(?:中|里)/i.test(text)
}

/**
 * 右侧对话框正文默认是面向整支片的修改要求；只有用户明确限定“只改选中 / 这几段 /
 * 其他保持不变”时，才把这一轮收窄为选中片段范围。
 * 选中片段自己的「修改意见」字段始终是片段级范围，两者互不冲突。
 */
export function isSelectionScopedInstruction(content: string | undefined): boolean {
  const text = String(content || '').trim()
  if (!text) return true
  // 选中片段但没写整体要求时，前端会补一条最小的「先看看选中片段」指令，它仍属于片段范围。
  if (/^请先看看选中的片段/.test(text)) return true
  return (
    /(?:只|仅|就)\s*(?:改|修改|调整|处理|动|更新|针对|看)?\s*(?:选中|选中的|当前选中|这几|这几段|这几条|这个|这段|这个片段|这个元素|这些元素|此)/i.test(text)
    || /(?:其他|其它|其余)\s*(?:的)?\s*(?:片段|内容|地方|部分)?[^。！？\n]{0,10}(?:不变|保持|别动|不要动|别改|不要改|不用动)/i.test(text)
    || /(?:不要|别|勿|不用)\s*(?:去)?\s*(?:改|动|修改|处理)?[^。！？\n]{0,8}(?:其他|其它|未选中|其余)/i.test(text)
    || /未选中[^。！？\n]{0,10}(?:不要|别|勿|不)/i.test(text)
    || /(?:选中|所选)(?:的)?\s*(?:片段|元素|轨道|这几|这些)/i.test(text)
    || /(?:这|该|此)\s*(?:段|个片段|条轨道|个元素)[^。！？\n]{0,18}(?:修改|改|调整|重做|重新生成|换成|替换|删除|去掉)/i.test(text)
  )
}

/** 消息正文是否包含面向整支片的整体修改指令（而非只针对选中片段）。 */
export function hasOverallInstruction(
  content: string | undefined,
  clips?: Pick<AgentClipRef, 'note'>[],
): boolean {
  const text = String(content || '').trim()
  if (!text || isSelectionScopedInstruction(text)) return false
  // 兼容旧调用：正文只是选中片段「修改意见」的重复拷贝时，仍然属于片段级范围，
  // 不能因为同一句话既在正文又在片段意见里就误判成整片要求。
  const notes = (clips || []).map((clip) => String(clip.note || '').trim()).filter(Boolean)
  if (notes.some((note) => note === text || notes.join('\n') === text)) return false
  return true
}

export interface SelectedClipModeFailure {
  code: 'mixed' | 'mode-mismatch' | 'cross-mode-instruction'
  message: string
}

/**
 * 选中片段不再按创作模式/片段类型做硬拒绝：所有工具与跨模式操作均已开放。
 * 保留函数签名与返回值类型供既有调用方兼容。
 */
export function validateSelectedClipMode(
  _clips: AgentClipRef[] | undefined,
  _creativeEngine: 'aigc' | 'animation' | 'general',
  _options: { requestedAigcConversion?: boolean } = {},
): SelectedClipModeFailure | null {
  return null
}

/**
 * 旧的多模态素材编辑兜底文本：直接拼接用户原话。
 * 选中视频/图片修改已改由聊天模型先分析需求并改写提示词，新流程不再用它直接调用生成模型。
 */
export function selectedClipPrompt(content: string, clip: AgentClipRef): string {
  const overall = content.trim()
  const note = clip.note?.trim() || ''
  if (overall && note && overall !== note) return `${note}\n${overall}`
  return overall || note || '请根据这个片段的内容进行修改。'
}

export interface MediaRevisionTarget {
  aspectRatio: string
  resolution: ProjectResolution
  expectedRevision?: number
}

/** 固定生成时的目标快照；执行结束后用它校验，绝不读取“当前新选择”。 */
export function createMediaRevisionGeneration(
  clip: AgentClipRef,
  prompt: string,
  target: MediaRevisionTarget,
  requestedKind?: 'image' | 'video',
  options: { model?: string } = {},
): AgentGeneration {
  const image = (requestedKind || (clip.kind === 'image' ? 'image' : 'video')) === 'image'
  const capability = resolveAgentVideoModel(options.model)
  return {
    id: `gen_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    kind: image ? 'image' : 'video',
    intent: 'edit',
    status: 'running',
    // prompt 必须是经过模型需求分析后的提示词；宿主负责绑定目标、保留时长与原位替换。
    prompt,
    model: image ? AGENT_IMAGE_MODEL : capability.model,
    modelLabel: image ? AGENT_IMAGE_MODEL_LABEL : capability.label,
    aspectRatio: target.aspectRatio,
    // 生成模型最高档位不同：4K 只用于成片导出，按所选模型降到可用档位再请求。
    resolution: image ? undefined : projectResolutionForAgentVideoModel(target.resolution, capability),
    duration: image ? undefined : agentVideoDurationForClip(clip.duration || 5, capability),
    targetClipId: clip.id,
    targetClipName: clip.name,
    targetSourceUrl: clip.url,
    targetSourceKind: clip.kind === 'image' || clip.kind === 'video' || clip.kind === 'motion' || clip.kind === 'animation'
      ? clip.kind
      : undefined,
    targetRevision: target.expectedRevision,
    createdAt: Date.now(),
  }
}

export interface AgentAnimationEdit {
  clipId: string
  code: string
  sourceType: AnimationSourceType
}

const ANIMATION_FENCE = /```onestep-animation[ \t]*\r?\n([\s\S]*?)```/g

function sourceTypeOf(value: unknown, code: string): AnimationSourceType {
  const raw = String(value || '').toLowerCase()
  if (raw === 'html' || raw === 'htm') return 'html'
  if (raw === 'tsx' || raw === 'react-tsx') return 'tsx'
  if (raw === 'jsx' || raw === 'react' || raw === 'react-jsx') return 'jsx'
  if (/\b(?:interface|type)\s+[A-Z_$][\w$]*|:\s*(?:string|number|boolean)\b/.test(code) && /<[A-Z]/.test(code)) {
    return 'tsx'
  }
  if (!/<!doctype|<html|<style|<script/.test(code) && /<[A-Z]/.test(code)) return 'jsx'
  return 'html'
}

/** 只接受带明确目标的完整源码，避免把普通 HTML 示例误写进时间轴。 */
export function extractAgentAnimationEdits(content: string): AgentAnimationEdit[] {
  const edits: AgentAnimationEdit[] = []
  let match: RegExpExecArray | null
  ANIMATION_FENCE.lastIndex = 0
  while ((match = ANIMATION_FENCE.exec(content))) {
    try {
      const parsed = JSON.parse(match[1].trim())
      const list = Array.isArray(parsed) ? parsed : parsed?.edits || [parsed]
      if (!Array.isArray(list)) continue
      for (const raw of list) {
        const clipId = String(raw?.clipId || raw?.id || '').trim()
        const code = typeof raw?.code === 'string'
          ? raw.code
          : typeof raw?.content === 'string'
            ? raw.content
            : ''
        if (!clipId || !code.trim()) continue
        edits.push({ clipId, code, sourceType: sourceTypeOf(raw?.sourceType || raw?.language, code) })
      }
    } catch {
      // 不完整或非法 JSON 不产生任何写入。
    }
  }
  return edits
}

export function stripAgentAnimationBlocks(content: string): string {
  return content
    .replace(/```onestep-animation[ \t]*\r?\n[\s\S]*?```/g, '')
    .replace(/```onestep-animation[\s\S]*$/, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** 选中素材以固定参考输入进入模型；视频绝不进入空参考的文生视频分支。 */
export function mediaReferenceForClip(clip: AgentClipRef): UploadedFile {
  if (!isEditableMediaClip(clip) || !clip.url) {
    throw new Error('选中片段缺少可读取的原始素材，请重新导入后再修改。')
  }
  return {
    name: clip.assetName || clip.name,
    type: clip.kind as 'image' | 'video',
    url: clip.url,
    size: 0,
    purpose: clip.kind === 'video' ? 'multimodal-video' : 'reference-image',
    refLabel: clip.kind === 'video' ? '视频1' : '图片1',
  }
}

/** 严格限定源码补丁的目标、数量和语言；任一目标不合法就不写入任何片段。 */
export function animationEditsForSelection(
  content: string,
  clips: AgentClipRef[],
): { edits: AgentAnimationEdit[]; error?: string } {
  const selected = new Map(clips.filter(isAnimationClip).map((clip) => [clip.id, clip]))
  const extracted = extractAgentAnimationEdits(content)
  if (!extracted.length) return { edits: [], error: '模型没有返回完整的代码动画源码补丁，请重试。' }
  if (extracted.some((edit) => !selected.has(edit.clipId))) {
    return { edits: [], error: '源码补丁包含未选中的片段，已拒绝写入。' }
  }
  const byId = new Map<string, AgentAnimationEdit>()
  for (const edit of extracted) {
    if (byId.has(edit.clipId)) return { edits: [], error: '同一片段返回了多份源码，已拒绝写入。' }
    const clip = selected.get(edit.clipId)
    if (clip?.codeLanguage && edit.sourceType !== clip.codeLanguage) {
      return { edits: [], error: `片段「${clip.name}」的源码语言发生变化，已拒绝写入。` }
    }
    byId.set(edit.clipId, edit)
  }
  if (byId.size !== selected.size || [...selected.keys()].some((id) => !byId.has(id))) {
    return { edits: [], error: '源码补丁没有覆盖全部选中片段，为避免部分修改，本次未写入。' }
  }
  return { edits: [...byId.values()] }
}

/** 动效工程走源码工具：改的是 HTML 工程本身，不是重新生成一支视频。 */
export function buildMotionEditSystemPrompt(
  clips: AgentClipRef[],
  runtime: 'builtin' | 'local' = 'builtin',
  options: { wholeAnimationScope?: boolean; generalMode?: boolean; overallInstruction?: boolean } = {},
): string {
  const ids = clips.map((clip) => `${clip.name}（工程 ${clip.motionId || '未知'}）`).join('、')
  const wholeAnimationScope = options.wholeAnimationScope === true
  const overallInstruction = options.overallInstruction === true
  const generalMode = options.generalMode === true
  const scopeLine = wholeAnimationScope
    ? `本轮用户提出了覆盖整个动画的修改要求，允许读取、导入素材并修改当前剪辑项目里的全部动效工程（不只是下列选中工程：${ids}）；用户消息里的全局动画要求要应用到全部动效工程，下列片段修改意见只绑定对应工程。`
    : overallInstruction
      ? `用户消息正文是面向整支片的整体修改要求，允许读取、导入素材并修改当前剪辑项目里的全部动效工程（按项目摘要里的片段名 / 片段 ID / motionId 定位，包含未选中的片段）；下列选中片段只代表其自身「修改意见」的绑定目标：${ids}。不要把正文的整体要求限制在这些选中工程内，也不要因为片段未选中就声称读不到工程源码。`
      : `本轮只允许修改这些选中工程：${ids}。`
  const readWriteRules = runtime === 'local'
    ? [
        '- 你没有 write_motion_project 这类工具：用本地 /local/motion/read 读取、/local/motion/write 写回（端点见本机运行环境），只改目标元素，其余内容原样保留。',
        '- 上下文已经给出选中元素的源码行号与原文片段时，直接定点替换这一段，不要整份重读；缺少上下文时才补读目标附近 1-2 段。',
        '- 写回时在 body 里传 requiredDuration=片段需要覆盖的秒数；写回后用 /local/motion/check 与 /local/motion/frames（frames=5、duration=片段需要覆盖的秒数）复查，有 error 时只修对应元素再复查，修到无 error 才允许交付。',
      ]
    : [
        '- 上下文已经给出选中元素的源码行号与原文片段时，直接用 write_motion_project 的 mode=patch 替换这一段，不要再整份读取工程；确实缺少上下文时，才用 read_motion_project 的 query / offset+limit 定点补读目标附近 1-2 段。',
        '- 小改动写回时优先用 write_motion_project 的 mode=patch（find/replace）；只有新建或大改才写完整源码，且不要输出 diff 说明代替真正的写回。',
        '- 写回后用 review_motion_project 复查字体、安全区、重叠/过近、对比度与运行时错误；有 error 时只修对应元素再复查。',
      ]
  return `你是 Stepframe 剪辑台的动效工程编辑器。${scopeLine}

动效工程是 动效工程原生 HTML（data-composition-id / data-start / data-duration / data-track-index / window.__timelines 的 GSAP 时间轴），在浏览器里由动效播放器预览、由 本机渲染工具 渲染 MP4。

硬性规则：
${readWriteRules.join('\n')}
- 同一工程允许连续、多次、多元素修改：本轮可以同时收到多个目标元素和多条修改意见，逐条叠加到最新源码上，保留此前已经完成的所有修改；禁止只保留最后一条、禁止恢复到初始版本、禁止整份重写。
- window.__timelines 只能注册根合成的 data-composition-id（通常是 main）这一个 key；不得再注册镜号（如 S02）别名，否则播放器会找不到主时间轴。
- 动效必须撑满对应时间轴片段：根合成 data-duration、片段 data-duration 与 GSAP 时间线总长都要 ≥ 片段需要的时长；可见运动或状态推进要持续到片尾，不得提前结束、淡出到空白或停在静止帧。
- 文案类修改优先改 data-composition-variables 里的默认值，保持参数契约不变。
- 文案与主体必须留在安全区内：动作安全区为画面内缩 5%，文字安全区为内缩 10%；不要让元素贴边或互相重叠、过近。
- 需要交付 MP4 时才渲染；渲染耗时长，先确认用户要出片。
- 用户消息若含「选中元素」的 data-hf-id / id / selector / 当前文本，只修改这些目标元素及其直接动画，其他元素、素材与 GSAP tween 必须原样保留。
- 每条「选中元素」都带有「所属镜头 / 所属模块 / 画面位置 / 父级结构」：同名文案必须按所属镜头、模块和 selector 定位，禁止用全局文本替换，也不得把意见套到另一个同名元素上。
- 同一工程收到多条元素意见时逐条绑定：意见 A 只改元素 A，意见 B 只改元素 B；写回前逐个核对每个目标元素都命中自己的修改，未列出的元素零改动。
- 选中元素是 Logo / 品牌素材时，必须继续引用原文件（路径或 data URL），不得重绘、改色、加滤镜或换成近似图形。
- 不得用另一个相似选择器替代选中目标；找不到目标时明确报错，不要重写整份工程。
- ${generalMode
    ? `当前处于通用模式，本轮以动效工程源码修改为主；用户明确要求改用 AIGC / 视频模型重新生成时，可直接调用 generate_video / generate_image 原位替换，不需要用户切换模式；${wholeAnimationScope ? '除本轮全局动画要求覆盖的全部动效工程外，不改动未选中的片段' : overallInstruction ? '正文的整体要求可作用于全部相关工程，下列选中片段的逐条修改意见只作用于对应工程' : '也不改动未选中的片段'}。`
    : `当前处于动画模式，本轮以动效工程源码修改为主；用户明确要求改用 AIGC / 视频模型重新生成时，可直接调用 generate_video / generate_image 原位替换，不需要用户切换模式；${wholeAnimationScope ? '除本轮全局动画要求覆盖的全部动效工程外，不改动未选中的片段' : overallInstruction ? '正文的整体要求可作用于全部相关工程，下列选中片段的逐条修改意见只作用于对应工程' : '也不改动未选中的片段'}。`}
- 完成后用一两句中文说明改了什么、还差什么。

${MOTION_EDIT_RULES}`
}

/** 代码动画使用独立协议，不能继承通用创作流程里的文生视频工具。 */
export function buildAnimationEditSystemPrompt(clips: AgentClipRef[]): string {
  const ids = clips.map((clip) => `${clip.id}（${clip.codeLanguage || 'html'}）`).join('、')
  return `你是 Stepframe 剪辑台的代码动画源码编辑器。本轮只允许修改这些选中片段：${ids}。

用户消息附有每段完整的原始 HTML / React 源码与修改意见。直接在原源码上做最小修改，保持原有结构、动画逻辑、依赖与时间轴语义，不要重做成图片或视频。

必须输出一个且仅一个 onestep-animation 代码块，内容为合法 JSON：
{"edits":[{"clipId":"选中片段id","sourceType":"html | jsx | tsx","code":"修改后的完整源码字符串"}]}

硬性规则：
- edits 必须恰好覆盖全部选中片段，每段一次；clipId 不得新增或替换。
- code 必须是可运行的完整源码，不是 diff、片段、说明或 Markdown。
- sourceType 必须与原片段一致。
- 常规源码改稿不输出 onestep-tool、generate_video、generate_image、onestep-timeline 或 onestep-ask；只有用户本轮明确要求改用 AIGC / 视频模型重新生成时，才可调用对应的图片/视频生成工具原位替换该片段。
- 不改动未选中的任何片段。代码块前最多写一句简短说明，代码块后不要写内容。

${MOTION_EDIT_RULES}`
}

/**
 * 本机 CLI Agent 没有宿主工具，只能通过本地服务操作动效工程。
 * 这里给的是可执行的最小接口清单，以及把工程放上时间轴的回报块。
 */
export function buildLocalMotionRuntimePrompt(): string {
  const base =
    typeof location !== 'undefined' && location.origin
      ? location.origin
      : 'http://127.0.0.1:41739'
  return `你没有 create_motion_project / write_motion_project 这类宿主工具，动效工程一律走本地服务：
- 新建：POST ${base}/local/motion/create  {"name":"S01 标题","width":1280,"height":720,"shotId":"S01","duration":本镜时长}
- 读取：POST ${base}/local/motion/read    {"id":"motion_xxx"} → {"content":"完整 HTML"}
- 写回：POST ${base}/local/motion/write   {"id":"motion_xxx","content":"完整 HTML","shotId":"S01","requiredDuration":本镜时长}
- 复查：POST ${base}/local/motion/check   {"id":"motion_xxx","samples":5,"requiredDuration":本镜时长}
- 抓帧：POST ${base}/local/motion/frames  {"id":"motion_xxx","frames":5,"duration":本镜时长}
- 渲染：POST ${base}/local/motion/render  {"id":"motion_xxx","end":本镜时长,"duration":本镜时长}（真实帧门禁不通过会阻止渲染；只有用户明确要求跳过规范时才可传 force:true）
- 模板：GET ${base}/local/motion/templates?query=… 检索，再 ?id=builtin:xxx 或 ?id=motion-xxx 读取完整条目（含 aesthetic.brief 通用审美规范与 motionStandard 成片标准）。

新建或改完后，如果这一镜还不在时间轴上，在回复最后单独输出一个块，宿主会真的插片：
\`\`\`onestep-motion-clip
{"motionId":"motion_xxx","name":"S01 标题","start":0,"duration":6}
\`\`\`
- 已在时间轴上的工程只改源码，不要再输出 onestep-motion-clip 重复入轨；需要移动、裁剪、删除片段或把已有片段的 duration 同步到新工程时长时，在回复最后输出 onestep-timeline 块（片段 ID 来自项目摘要）：
\`\`\`onestep-timeline
{"ops":[{"op":"trim","clipId":"片段ID","start":0,"duration":6}]}
\`\`\`
支持 move（start）、trim（start/duration）、delete、volume / opacity（value 0-1）。改短/改长已有工程源码后必须同步对应片段时间轴时长，否则界面仍按旧时长播放。
- 一个工程只放一镜；禁止把多个镜号写进同一份工程。
- 每个小节都要撑满：根合成 data-duration、片段 data-duration 与 GSAP 时间线总长不低于时间轴片段时长；写回带 requiredDuration 时短于目标时长会直接拒绝保存，抓帧 duration 短于片段会报 short_duration。
- 成片规范（${MOTION_EDIT_RULES}）同样适用于本机 CLI：首帧已成立、一镜一个视觉事件、结尾不空白、后段不静止；每镜写完必须跑 check + frames，把 error 级问题修到 0 才算完成，宿主还会再次自动复查。
- 时间轴只认 live 工程，渲染出的 MP4 只用于导出，不要试图把 MP4 换上轨道。
- 改完必须自己抓帧确认画面真的成立，不要只声称已完成。

整片交付走本地六阶段流水线，不要再把逐镜渲染当成成片：
- 启动：POST ${base}/local/pipeline/start
  {"title":"片名","subtitle":"副标题","shots":[{"id":"S01","duration":6,"source":"/绝对路径或 http 地址","caption":"字幕文案","label":"开场","transition":"flash"}],"grade":"auto","aspect_ratio":"16:9","resolution":"2K"}
- 查询：GET ${base}/local/pipeline/status?id=pipe_xxx（排队/执行/完成/失败与逐阶段 detail）
- 取片：GET ${base}/local/pipeline/file?id=pipe_xxx&path=final.mp4；另有 transcript.json、edl.json、subtitles.srt、report.json
- 复审：POST ${base}/local/pipeline/review {"id":"pipe_xxx"}，只重跑视觉审查、不重渲
- 素材没有现成 MP4 时，先用 /local/motion/render 把对应工程渲染出来，再把结果路径作为该镜 source。
- 顺序固定：分镜 → 语音转写 → video-use 粗剪调色 → Remotion 字幕与基础动画 → video-shotcraft 动效 → 成片视觉审查（文字错位/图像扭曲/黑边/空帧）；任何一步 degraded 都要在回复里说明，不能当完成。`
}
