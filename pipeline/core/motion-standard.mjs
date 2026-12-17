/**
 * 动画成片规范（Stepframe Motion Standard v1）与纯逻辑工具的唯一运行时来源。
 *
 * 前端（内置 Agent / 动效工具）与本地服务（本机 CLI Agent 端点、校验与渲染门禁）
 * 共用这一份 .mjs，避免两套提示词或两套阈值逐渐漂移。
 * 类型声明见同目录 motion-standard.d.mts，前端业务代码仍通过
 * src/features/agent/motionCraft.ts 引用同一组导出。
 */

export const MOTION_STANDARD_ID = 'stepframe-motion/v1'

/**
 * 分镜阶段的要求：动画镜头的脚本必须写清这三项，否则制作时必然从空白淡入。
 * 直接拼进 prepare_storyboard 的字段说明与动画模式提示词。
 */
export const MOTION_SHOT_BRIEF_REQUIREMENTS = `动画每镜的 prompt 必须写清三件事，缺一条就算不合格：
- 首帧状态：第 0 秒观众看到什么（主体、主标题、构图已经在位），不是「从空白淡入」。
- 视觉事件与持续时长：这一镜唯一要表演的变化，作用在哪个承载语义的主体上（路线/数据/结构/字形/产品局部/光区），并说明它如何持续到本镜最后一秒（推进、跟随、连续生长、循环微动等）；本镜时长为 T 秒时，根合成 data-duration 与时间线总长都必须 ≥ T，不能提前结束。
- 落点：变化推进到哪里结束，最后约 0.6 秒仍需保持克制的持续运动与完整可读的画面，不能停在静止帧或淡出到空白。`

/** 生成动效源码时的硬约束。与模板风格说明冲突时，内容与风格按模板，成立性与节奏下限按本契约。 */
export const MOTION_CRAFT_CONTRACT = `【成片契约 · ${MOTION_STANDARD_ID}】
适用于所有动画产出：动效模板、内置风格模板、我的模板、自建工程、单镜重做与元素级改稿，一律照此执行。模板（含模板说明与参考图）决定内容与风格，本契约决定画面成不成立；冲突时以本契约为准。
1. 首帧已成立：第 0 帧就要有主体和可读主标题，不允许从纯背景、全透明或「元素还没入场」的空画面开始。做法是用 gsap.set 先把主体放到可见状态再动，或让首个主体的入场从 0 秒开始且 0.2 秒内到位。整支片的第一镜第一帧就是观众看到的第一眼。
2. 一镜一个视觉事件：动作要发生在承载语义的主体上（路线、数据、结构、字形、产品局部、光区），不是给一张卡片/容器做飞入飞出。
3. 至少一次看得见的尺度或状态变化：局部→整体、推进→拉远、状态 A→B、数量增长。变化必须有明确结果，不能只是元素淡入。
4. 三拍节奏与全程撑满：0–0.3 秒建立 → 主体变化 → 落点收束。根合成 data-duration、片段 data-duration 与 GSAP 时间线总时长都必须覆盖本镜的完整时长；可见的运动或状态变化必须持续推进到片尾（最后 0.6 秒可以收束为稳定可读的落点，但仍保持克制的持续运动，不允许提前结束、回到静止帧、淡出到空白或让画面消失）。整镜不要出现空白画面；禁止用静止尾帧补时长。
5. 同一时刻最多 2 个运动焦点。文字与图形错峰入场，不要所有元素同时、同速、同缓动地出现。
6. 禁止把「统一淡入 + 上移 8px」当作主要动效；同一镜内不要重复三次以上同一种入场方式。
7. 可读性优先：文字安全区内缩 10%，动作安全区 5%；主标题始终不被遮挡；正文不小于画布高度的 2.2%，行数不超过 3 行。
8. 底部字幕带留空：成片会在画面底部约 12% 叠加逐字字幕（含旁白高亮）。工程内不要把主文案、落版或关键信息放进底部 12%，正文最低点保持在画面高度 88% 以上，避免成片字幕压住版式文字。
9. 字体必须可离线解析：只用本机已装字体，并在 <style> 里用 local() 写 @font-face 声明；不要引用 Google Fonts、cdn.jsdelivr、unpkg 等远程字体/脚本，离线机器会整段掉字形或干脆不渲染。中文优先 "Hiragino Sans GB" / "Heiti SC"，漫画风拉丁用 "Comic Sans MS" / "Marker Felt"，不要用 PingFang（打包机不一定装）。
10. 长标题按字数收字号：标题超过 10 个字就降到 78px 以下，超过 16 个字降到 66px 以下，并给标题框留足宽度；不要用固定的 86–92px 把标题顶出遮罩或画幅。
11. 没有音频就保持安静，不要伪造音效或「叮」的字幕提示。`

/** 写回前的自查清单：要求模型先想清楚真实帧长什么样，而不是只看代码「感觉对」。 */
export const MOTION_CRAFT_SELF_CHECK = `写回前自查（不通过就先改，不要交付）：
- 第 0 帧是否已经有主体和主标题？如果第 0 帧接近空背景，把入场改成「已经到位后再动」，或让首个主体在 0 秒就可见。
- 根合成 data-duration 与片段 data-duration 是否覆盖本镜完整时长？GSAP 时间线总长是否也 ≥ 本镜时长？
- 最后一帧是否仍完整可读且画面没有消失？不要在最后一个 tween 中途结束，也不要把结尾淡出成空白。
- 最后 1–2 秒是否还有可见的运动或状态推进？如果所有 tween 都提前结束只剩静止画面，把最后一个动作/推进/环境微动延长到片尾。
- 文字是否全程在安全区内、没有被主体压住？
- 底部 12% 是否留空给成片字幕？主文案和落版不要贴到底部，否则会和逐字字幕叠在一起。
- 字体是否都写了 local() 的 @font-face、且没有引用远程字体/脚本？长标题是否已经按字数收过字号？
- 审美是否收口：字体族 ≤2、字号档位 ≤6、正文不小于画面高度 2.1%、主色角色 ≤12、缓动 ≤4 条？（规范见 pipeline/core/aesthetic-spec.json，review_motion_project 会逐条体检）`

/** 动画成片流水线 SOP。创作顺序固定为「文案 → 配音 → 动画」，逐镜工程只是素材。 */
export const ANIMATION_PIPELINE_SOP = `【动画成片流水线 · stepframe-flow/v2】
所有动画交付（动效模板、内置模板、自建 动效工程、AIGC 镜头）都按同一条链执行。

创作顺序是硬约束：文案 → 配音 → 动画。配音是时间基准，画面跟着旁白走，不允许反过来让配音迁就画面。

0. 需求澄清（grill-me）：开工前只问会改变整支片方向的前提（用途/受众、时长与画幅、风格或模板取向、必须出现的文案），一次一个、默认最多 2 问；用户说「直接做 / 按推荐」就按推荐值执行。
1. 文案：先逐镜写定旁白（一镜一句或一小段），标点就是句读。文案没定稿不要先配音，更不要先做画面。句子太长就拆镜，不要加速配音。
2. 配音：按镜生成语音，拿到每句音频的真实开口时间 voiceStart。整条旁白再合成一版，作为流水线的 audio。
3. 旁白对齐：用逐句 voiceStart 或本地 ASR 逐字时间戳对齐镜头，切点落在「下一句开口前」的自然换气处。相似度低于 55% 时不改时长，只写 warning。
4. 按旁白时长准备画面：动效工程按最终时长重新出片；素材短于镜头用慢放铺满，长于镜头裁到句读边界。禁止静止帧补时长。
5. 粗剪与调色（video-use）：统一画幅/帧率；调色只做 ±8% 校正；每段音频 30ms 淡入淡出；同编码无损拼接。边界不能切在字中间。
6. 字幕与基础动画（Remotion）：用第 3 步的逐字稿与时间轴做字幕、片头、镜头标签与基础推拉。字幕是最后一个视觉层。
7. 动效优化（video-shotcraft）：景深/多层位移、光扫、颗粒、暗角、闪切转场；克制使用，不能盖住主体与字幕。
8. 成片视觉审查：复核字幕超行/顶进画面中部、像素比、黑边/空帧/拉伸；有音轨时核对音画同步；问题自动修正一次并写进报告。

增强 Skill（模板库按需加载，不改变上面的顺序）：
- 复刻参考动效 → reanimate；定动效语言 → motion-design；发布片/预告导演 → cinetic；交付前品控 → motionmaxxing。
- 公式动画 → Manim；3D 资产 → Blender；粒子与后期 → three.quarks / postprocessing；多层合成 → EffectCraft。
- 卡点 → librosa；音效与底乐 → Openverse；词级字幕 → WhisperX；平台适配与客观质检 → ffmpeg-skill；React 工程 → Remotion Skills。
- 同一支片只选一个主导演（内置 动效引擎 / cinetic / motionmaxxing）；工具型 Skill 只产出素材或参数，不接管时间轴。

不同步的处理原则：宁可牺牲一点画面完整度，也不能让画面停、不能让配音停。能在换气/句读间隔里吸收的漂移就在那里吸收；吸收不了就慢放或拆镜，不要用定格帧、循环格或空镜凑时长。
执行方式：调用 run_animation_pipeline 一次提交分镜、逐镜旁白（shotNarration）与音频路径，宿主按上面的顺序执行并返回成片、逐字稿、EDL、自检与视觉审查报告。不要用 generate_image / generate_video 替代这条链，也不要在没有跑流水线时声称「已完成成片」。
AIGC 融入：AIGC 生成的图片/视频就是第 4 步的素材（图片会自动补成缓推镜头），与代码动画镜头共用同一条后期链；AIGC 只负责画面内容，字幕、调色、动效分层仍统一处理。
用户只给一句需求时也直接走完整流程：第 0 步最多问 2 个关键问题（用户说直接做就跳过），缺的细节按推荐值定，先写文案再配音，不要停在确认前。
交付前必须看自检与视觉审查报告：时长与旁白一致、字幕条数>0、画面不是静止图、音画同步、视觉审查没有 fail。没有音轨/旁白时先交付画面并在回复里说明后续可补，但不能把 degraded 当 done。`

/** 元素级改稿 / 代码动画改稿：改动不能破坏成片规范，但不需要重述整份契约。 */
export const MOTION_EDIT_RULES = `改稿必须守住成片规范（${MOTION_STANDARD_ID}）：
- 不得把首帧改成空白，也不得把「第 0 秒已可见」的元素改成从 0 开始淡入。
- 不得删除或削弱本镜的视觉事件；改动后主体仍要发生一次可感知的变化。
- 不得把结尾改成运动中途或空白，也不得把动画提前收束成静止帧；最后约 0.6 秒保持稳定可读的落点，但仍需有克制的持续运动直到片尾。
- 不得缩短根合成 data-duration 或片段 data-duration，必须覆盖本镜完整时长；改稿后时间线与画面活动仍要撑满全片。
- 只改被要求的元素，其余元素的时间、缓动与层级保持原样。`

/** 帧级问题的通用改法；key 与本地帧检测的 code 对应。 */
export const FRAME_FIX_HINT = {
  blank_opening: '首帧空白：让主体和主标题在第 0 帧就已经到位，或把首个主体的入场时间提前到 0 秒。',
  faint_opening: '开场信息量不足：压缩第一阶段时长，让画面在 0.3 秒内达到可辨认状态。',
  static_shot: '整镜几乎静止：给承载语义的主体补一次可感知的变化（展开、生长、推进、替换、数据增长），不要只改颜色。',
  blank_ending: '结尾空白：把最后一个动作提前落定，并让结果一直保留到最后一帧，不要在结尾把主体淡出或清空。',
  static_tail: '后段动画提前结束：最后一段采样帧之间几乎没有画面变化。把关键动作、推进或克制的持续运动延长到片尾，根合成与时间线总长覆盖整个镜头时长，不能用静止帧补时长。',
  short_duration: '工程时长不足：根合成 data-duration 短于时间轴片段需要的时长。先把根合成、片段 data-duration 与 GSAP 时间线全部延长到至少等于镜头时长，并让画面活动持续到片尾。',
}

/** 帧级问题码：这些代码代表「观众一眼能看出不对」，必须修到达标才算过规范。 */
export const MOTION_FRAME_BLOCK_CODES = new Set(Object.keys(FRAME_FIX_HINT))

/**
 * 检测链路本身坏了（安装包缺 esbuild、缺少渲染浏览器、CLI 缺失等），不是镜头源码质量问题。
 * 这类错误不能当 lint 报错让模型反复改稿，更不能因此没收已经写好的镜头、跳过后续镜号。
 */
const MOTION_RUNTIME_FAILURE_PATTERNS = [
  /Cannot find (?:package|module) ['"]?(?:esbuild|@esbuild|hyperframes)/i,
  /ERR_MODULE_NOT_FOUND[^\n]*(?:esbuild|hyperframes)/i,
  /(?:esbuild|@esbuild|hyperframes)[^\n]*(?:Cannot find|MODULE_NOT_FOUND|ENOENT|EACCES|not found)/i,
  /动效运行组件缺失/,
  /渲染组件缺失/,
  /缺少\s*node_modules\/(?:hyperframes|esbuild|@esbuild)/,
  /导出 MP4 需要(?: esbuild|内置 Chromium)/,
  /Failed to launch the browser process/i,
  /chrome-headless-shell[^\n]*(?:not found|ENOENT)/i,
  /Could not find (?:Chrome|Chromium)/i,
]

export function isMotionRuntimeUnavailableMessage(value) {
  const text = String(value || '')
  if (!text) return false
  return MOTION_RUNTIME_FAILURE_PATTERNS.some((pattern) => pattern.test(text))
}

export function isMotionRuntimeUnavailableFinding(finding) {
  return isMotionRuntimeUnavailableMessage(finding?.message) || isMotionRuntimeUnavailableMessage(finding?.code)
}

/** 自动复查拿到真实帧后，按实测问题给出改法，避免泛泛而谈。 */
export function motionFrameFixPrompt(shotId, findings) {
  const lines = findings.map((finding) => {
    const hint = FRAME_FIX_HINT[finding.code] || '按问题描述修正画面。'
    return `- ${finding.message}${hint ? `\n  改法：${hint}` : ''}`
  })
  return [
    `复查 ${shotId} 的真实画面帧后发现下面这些成片级问题，请只改对应部分，保留本轮之前的所有修改：`,
    ...lines,
    '',
    MOTION_CRAFT_CONTRACT,
    '',
    MOTION_CRAFT_SELF_CHECK,
  ].join('\n')
}

/** 渲染前的硬门禁：有这些问题时不允许直接交付成片，必须先按提示修一次。 */
export function motionRenderBlockMessage(findings) {
  return [
    `成片规范未通过（${MOTION_STANDARD_ID}），已阻止渲染：`,
    ...findings.map((finding) => `- [${finding.code}] ${finding.message}`),
    '',
    '先按下面方式修正源码再渲染；如果用户明确要求跳过规范直接出片，再传 force=true：',
    ...Object.values(FRAME_FIX_HINT).map((hint) => `- ${hint}`),
  ].join('\n')
}

/**
 * 找源码里的根合成。官方模板的 data-composition-id 不一定是 `main`
 * （如 `google-salsa-089`），只看 main 会把完整模板误判成缺画幅。
 * 优先 main，其次第一个带画幅的合成，最后退回第一个合成。
 */
export function motionRootComposition(source) {
  const html = String(source || '')
  const candidates = []
  for (const match of html.matchAll(/<([a-z][\w:-]*)\b[^>]*\bdata-composition-id\s*=\s*["']([^"']+)["'][^>]*>/gi)) {
    const tag = match[0]
    const attr = (name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, 'i'))?.[1] || ''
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
export function motionTimingProblems(source, requiredSeconds) {
  const required = Number(requiredSeconds) || 0
  if (!(required > 0)) return []
  const html = String(source || '').replace(/<!--[\s\S]*?-->/g, '')
  const root = motionRootComposition(html)
  const problems = []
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
