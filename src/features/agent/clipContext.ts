/**
 * 选中片段的上下文：把用户选中的时间轴片段变成一段可读、可定位的说明。
 * 有选中片段时，模型只需要理解这几段，不再把整条时间轴当作修改对象。
 */
import type { AgentClipRef, AgentMotionElementRef } from '@/types/agent'

const KIND_LABEL: Record<AgentClipRef['kind'], string> = {
  video: '视频',
  image: '图片',
  audio: '音频',
  animation: '代码动画',
  motion: '动效工程',
}

function seconds(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0
  return `${safe.toFixed(1)}s`
}

function percent(value: number | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  return `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`
}

export function clipTimeRange(clip: Pick<AgentClipRef, 'start' | 'duration'>): string {
  return `${seconds(clip.start)} → ${seconds(clip.start + clip.duration)}`
}

function clipLine(clip: AgentClipRef, index: number): string {
  const details = [
    `id=${clip.id}`,
    `「${clip.name}」`,
    KIND_LABEL[clip.kind] || clip.kind,
    `轨道 ${clip.trackName}`,
    clipTimeRange(clip),
    `时长 ${seconds(clip.duration)}`,
  ]
  if (clip.assetName) details.push(`素材 ${clip.assetName}`)
  if (clip.url?.startsWith('/generated/uploads/') && (clip.kind === 'audio' || clip.kind === 'video' || clip.kind === 'image')) {
    details.push(`素材地址 ${clip.url}`)
  }
  if (clip.kind === 'animation') details.push(`源码 ${clip.codeLanguage || 'html'}`)
  if (clip.kind === 'motion' && clip.motionId) details.push(`动效工程 motionId=${clip.motionId}`)
  if (clip.kind === 'motion' && (clip.trimStart || 0) > 0.001) {
    const offset = clip.trimStart || 0
    details.push(
      `源内取景起点 trimStart=${seconds(offset)}（本片段只显示工程 ${seconds(offset)} → ${seconds(offset + clip.duration)}；这是独立片段，修改不会影响其他片段）`,
    )
  }
  if (clip.scope === 'track') details.push('选择粒度=整条轨道')
  else if (clip.scope === 'element') details.push('选择粒度=元素级')
  else details.push('选择粒度=整段')
  if (clip.motionElements?.length) details.push(`主画面选中 ${clip.motionElements.length} 个元素（已标注所属模块、画面位置与源码行号）`)
  const volume = percent(clip.volume)
  if (volume) details.push(`音量 ${volume}`)
  const opacity = percent(clip.opacity)
  if (opacity) details.push(`不透明度 ${opacity}`)
  return `${index + 1}. ${details.join('｜')}`
}

function clipNoteLine(clip: AgentClipRef): string {
  const note = typeof clip.note === 'string'
    ? clip.note.replace(/\r?\n+/g, '；').replace(/[ \t]+/g, ' ').trim()
    : ''
  return note ? `   修改意见：${note}` : ''
}

function motionElementIdentity(element: AgentMotionElementRef): string {
  return element.hfId ? `hf:${element.hfId}` : element.id ? `id:${element.id}` : `selector:${element.selector}`
}

function motionElementBounds(element: AgentMotionElementRef): string {
  const box = element.boundingBox
  if (!box) return ''
  return `x=${Math.round(box.x)}, y=${Math.round(box.y)}, ${Math.round(box.width)}×${Math.round(box.height)}`
}

/** 元素清单必须能回答三件事：属于哪个部分、在画面哪里、只改哪一个 selector。 */
function motionElementLines(clip: AgentClipRef): string {
  const elements = clip.motionElements || []
  if (!elements.length) return ''
  const edits = clip.motionElementEdits?.length
    ? clip.motionElementEdits
    : clip.note?.trim()
      ? [{ note: clip.note.trim(), elements }]
      : []
  const lineFor = (element: AgentMotionElementRef, index: number): string => {
    const key = motionElementIdentity(element)
    const requested = edits
      .filter((edit) => edit.elements.some((target) => motionElementIdentity(target) === key))
      .map((edit) => edit.note.trim())
      .filter(Boolean)
    const bounds = motionElementBounds(element)
    return [
      `   选中元素 ${index + 1}：${element.label}（tag=${element.tagName}${element.sourceLine ? `｜源码第 ${element.sourceLine} 行` : ''}｜所在片段「${clip.name}」｜轨道 ${clip.trackName}｜sourceFile=${element.sourceFile}）`,
      `      所属镜头：${element.sectionLabel || '当前画面'}${element.sectionId ? `｜id=${element.sectionId}` : ''}${element.sectionSelector ? `｜${element.sectionSelector}` : ''}`,
      element.moduleLabel || element.modulePath
        ? `      所属模块：${element.moduleLabel || '未命名容器'}${element.moduleSelector ? `（${element.moduleSelector}）` : ''}${element.modulePath ? `｜层级 ${element.modulePath}` : ''}`
        : '',
      element.region ? `      画面位置：${element.region}${bounds ? `｜${bounds}` : ''}` : '',
      element.parentPath ? `      父级结构：${element.parentPath}` : '',
      element.hfId ? `      data-hf-id=${element.hfId}` : '',
      element.id ? `      id=${element.id}` : '',
      `      selector=${element.selector}`,
      `      选择时 motionTime=${element.selectedAtMotionTime.toFixed(2)}s`,
      element.textContent ? `      当前文本=${element.textContent}` : '',
      element.src ? `      当前素材=${element.src}` : '',
      requested.length ? `      本轮要求：${[...new Set(requested)].join('；')}` : '',
      element.sourceLine
        ? `      源码位置：${element.sourceFile} 第 ${element.sourceLine} 行（已给出原文，直接用 write_motion_project 的 patch 改这一段，不要整份重读）`
        : '',
      element.sourceExcerpt
        ? `      源码片段（可直接作为 patch 的 find）：\n\`\`\`\`html\n${element.sourceExcerpt}\n\`\`\`\``
        : '',
      '      只允许修改这个元素及其直接动画，不得改动其他元素；同名文案必须按上面的所属模块与 selector 区分，禁止全局替换。',
    ].filter(Boolean).join('\n')
  }
  const bound = elements.map(lineFor).join('\n')
  const unmatched = edits
    .filter((edit) => edit.note.trim())
    .filter((edit) => !edit.elements.some((target) =>
      elements.some((element) => motionElementIdentity(element) === motionElementIdentity(target))))
    .map((edit) => edit.note.trim())
  const unbound = unmatched.length
    ? `   未匹配到当前元素的意见（先按所属镜头与模块核对目标，禁止按文本全局替换）：\n${[...new Set(unmatched)].map((note) => `      - ${note}`).join('\n')}`
    : ''
  return [bound, unbound].filter(Boolean).join('\n')
}

export interface ClipContextOptions {
  /** 用户本轮消息是否明确要求修改整个动画（此时允许触达当前工程内全部动画/动效工程）。 */
  wholeAnimationScope?: boolean
  /** 用户明确要求把选中的动效/代码动画片段改用 AIGC 生成（AIGC 模式下的显式转换）。 */
  aigcConversion?: boolean
  /**
   * 右侧对话框正文是否包含面向整支片的整体修改要求。
   * 为 true 时，选中片段里的「修改意见」仍只绑定对应片段，但正文可以作用于整支片，
   * 包括正文里点名的未选中片段。
   */
  overallInstruction?: boolean
}

/** 追加到用户消息后面的选中片段清单；没有选中片段时返回空字符串。 */
export function describeClipContext(clips?: AgentClipRef[], options: ClipContextOptions = {}): string {
  if (!clips?.length) return ''
  const wholeAnimationScope = options.wholeAnimationScope === true
  const overallInstruction = options.overallInstruction === true
  const aigcConversion = options.aigcConversion === true
  const animationOnly = clips.every((clip) => clip.kind === 'animation')
  const motionOnly = clips.every((clip) => clip.kind === 'motion')
  const mediaOnly = clips.every((clip) => clip.kind === 'image' || clip.kind === 'video')
  const trackScoped = clips.every((clip) => clip.scope === 'track')
  const elementScoped = clips.some((clip) => clip.scope === 'element')
  const scopeRule = overallInstruction
    ? elementScoped
      ? '本轮选中元素上的「修改意见」只允许改动点选的元素本身及其直接动画，禁止改动同片段里未选中的元素，也禁止整段重做；'
        + '但用户消息正文是面向整支片的整体要求，可按正文处理项目内其他片段或元素，不要把正文限制在选中片段内。'
      : trackScoped
        ? '本轮选中轨道的「修改意见」只作用于这条轨道上的片段；用户消息正文是面向整支片的整体要求，可按正文处理其他轨道或片段。'
        : '本轮选中片段的「修改意见」只作用于对应片段，不要套到其他片段；用户消息正文是面向整支片的整体要求，可按正文处理整支片及其他片段，不要把正文限制在选中片段内。'
    : wholeAnimationScope
      ? '本轮用户消息还包含覆盖整个动画的要求：该全局要求适用于当前剪辑项目内全部动画/动效工程，可读取全部动效工程源码并导入素材、写回修改；不得改动视频/图片等非动画片段。'
      : trackScoped
        ? '本轮是轨道级修改：用户点选的是整条轨道，可以统一调整这条轨道上的全部片段；不要改动其他轨道。'
        : elementScoped
          ? '本轮是元素级修改：只允许改动点选的元素本身及其直接动画，禁止改动同片段里未选中的元素，也禁止整段重做；'
            + '如果用户没有写具体意见，先针对这些元素给出小范围建议。'
          : '本轮是片段级修改：可以调整所选片段的整体内容与参数，但不要改动未选中的片段。'
  const opening = wholeAnimationScope
    ? [
        `[选中片段 · 含整个动画范围要求] 用户在本轮选中了 ${clips.length} 个片段（逐条意见只绑定对应片段），同时用户消息包含覆盖整个动画的修改要求；`,
        '请把用户消息里的全局动画要求应用到当前工程内全部动效工程，不要只改选中的这几段；',
        '下面每段的「修改意见」只作用于它所属的片段，不要串到其他片段。',
      ]
    : overallInstruction
      ? [
          `[选中片段 · 定向修改] 用户在本轮给了 ${clips.length} 个选中片段和它们的「修改意见」；下面的修改意见只绑定各自对应的片段，不要串到其他片段；`,
          '同时用户消息正文是面向整支片的整体修改要求：正文里点名任何片段（即使不在下面清单里）也要按项目摘要 / read_project 自动定位并修改，不要说读不到该片段或动效工程源码，也不要把正文限制在选中片段内。',
        ]
      : [
          `[选中片段 · 只改这些] 用户在本轮选中了 ${clips.length} 个片段，请只针对下面的片段回答和修改；`,
          '不要改动未选中的片段，也不需要重做整支片。带「修改意见」的片段优先按那条意见处理，',
          '每条修改意见只作用于它所属的片段。',
        ]
  const lines = [
    ...opening,
    scopeRule,
    animationOnly
      ? aigcConversion
        ? '本轮用户明确要求把选中的代码动画改用 AIGC 重新生成：先分析需求并改写提示词，再调用 generate_image / generate_video 并传 target_clip_id=下面的片段 id；需要先生成图片时先用 generate_image（中间参考图不替换原片段），再以 reference_generation_id 调用 generate_video 原位替换。'
        : '代码动画默认返回 onestep-animation 完整源码补丁，clipId 必须使用下面的 id；若用户本轮明确要求改用 AIGC 生成，可直接调用 generate_image / generate_video 并传 target_clip_id 原位替换，不需要切换模式。'
      : motionOnly
        ? aigcConversion
          ? '本轮用户明确要求把选中的动效工程改用 AIGC 重新生成：先分析需求并改写提示词，再调用 generate_image / generate_video 并传 target_clip_id=下面的片段 id；需要先生成图片时先用 generate_image（中间参考图不替换原片段），成功后再以 reference_generation_id 调用 generate_video 原位替换该片段，不要修改旧动效工程源码。'
          : '动效工程优先按上下文给出的源码行号 / 原文片段，用 write_motion_project 的 mode=patch 直接改那一段；'
            + '缺少上下文时才用 read_motion_project 的 query 或 offset/limit 定点补读，禁止整份反复重读。'
            + '每个选中片段在修改前已自动分叉为独立动效工程副本，写回只会作用于本片段，不会影响其他片段。'
            + '带 trimStart 的分割后半段只取用工程的 [trimStart, trimStart+时长] 窗口：优先生成局部 patch 并保留取景窗口；'
            + '仅当用户明确要求整段重做时才可把工程重写为与片段等长的新设计（写回后取景起点会自动归零）。'
            + '所有模式与引擎都可直接编辑动效工程源码；若用户本轮明确要求改用 AIGC 生成，可直接调用 generate_image / generate_video 并传 target_clip_id 原位替换，不需要切换模式。'
            + '同一工程可以同时包含多条元素级修改：逐条在最新源码上叠加，保留此前已经改过的所有元素，'
            + '禁止只保留最后一条意见，也禁止把工程恢复到初始版本。'
            + '带「选中元素」时，必须按「所属镜头 + 所属模块 + selector + data-hf-id」逐个定位；'
            + '不同部分里的同名元素只改意见对应的那一个，禁止按文案全局替换，也不得给未选元素加动画。'
        : mediaOnly
          ? (overallInstruction
              ? '下面选中图片/视频的「修改意见」必须先分析用户需求并改写成完整提示词，绝不能用用户原话直接调用生成；'
                + '对选中片段修改时调用 generate_image / generate_video 要传 target_clip_id=对应片段 id；'
                + '用户消息正文的整体要求可作用于整支片，正文点名的其他片段也可用项目摘要里的片段 id 传 target_clip_id 原位处理，不要只改选中片段。'
              : '本轮是选中图片/视频修改：必须先分析用户需求并改写成完整提示词，绝不能用用户原话直接调用生成；'
                + '调用 generate_image / generate_video 时必须传 target_clip_id=下面的片段 id。')
            + '需生成图片再生成视频时，先调用 generate_image（中间参考图不替换原片段），'
            + '成功后下一步调用 generate_video 并传 target_clip_id 与 reference_generation_id=上一步返回的 generationId；'
            + '直接重做视频时调用 generate_video（不传 reference_generation_id，宿主以原视频为参考）。'
            + '需要移动 / 裁剪 / 删除 / 调音量时，可使用 edit_timeline' + (overallInstruction ? '。' : '，clipId 必须使用下面的 id。')
          : '需要移动 / 裁剪 / 删除 / 调音量时，使用 onestep-timeline 操作块，clipId 必须使用下面的 id：',
    ...clips.flatMap((clip, index) => {
      const hasElementEdits = !!clip.motionElements?.length
      const note = hasElementEdits ? '' : clipNoteLine(clip)
      const source = clip.kind === 'animation' && clip.code
        ? `   原始${clip.codeLanguage || 'html'}源码（在此基础上修改，不要重写为视频提示词）：\n${clip.code}`
        : ''
      const elements = motionElementLines(clip)
      return [clipLine(clip, index), note, elements, source].filter(Boolean)
    }),
  ]
  return lines.join('\n')
}

/** 选中片段里可以给模型看的图：图片片段用原图，视频片段用封面，最多 6 张。 */
export function collectClipImages(clips?: AgentClipRef[]): string[] {
  if (!clips?.length) return []
  const urls: string[] = []
  for (const clip of clips) {
    if (clip.thumbnail) urls.push(clip.thumbnail)
    else if (clip.kind === 'image' && clip.url) urls.push(clip.url)
  }
  return [...new Set(urls)].slice(0, 6)
}

/** 写进本地存储前收敛体积：长 data URL 只保留封面。 */
export function persistableClip(clip: AgentClipRef): AgentClipRef {
  const next: AgentClipRef = { ...clip }
  if (next.url?.startsWith('data:') && next.url.length > 380_000) next.url = ''
  if (next.url?.startsWith('blob:')) next.url = ''
  if (next.thumbnail?.startsWith('data:') && next.thumbnail.length > 380_000) {
    next.thumbnail = ''
  }
  // 源码片段只用于本轮定位，不把整段 HTML 长期写进本地会话存储。
  if (next.motionElements?.length) {
    next.motionElements = next.motionElements.map((element) => ({
      ...element,
      sourceExcerpt: element.sourceExcerpt && element.sourceExcerpt.length > 1_100
        ? element.sourceExcerpt.slice(0, 1_100)
        : element.sourceExcerpt,
    }))
  }
  return next
}
