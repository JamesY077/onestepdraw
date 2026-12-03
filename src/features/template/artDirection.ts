/**
 * 通用审美约束 + 可选风格方向。
 *
 * 这里刻意分成两层，避免「给 300 多条模板随机套一个风格」把模板本身做变形：
 *
 * 1. UNIVERSAL_AESTHETIC（默认、必带）
 *    与具体风格无关的通用审美规则：层级、安全区、对齐、信息密度、字体、对比度、
 *    色彩面积、缓动、错峰、克制的质感。它只提高完成度，不替换模板的配色与字体。
 *
 * 2. STYLE_DIRECTIONS（可选、只在用户明确点名时使用）
 *    12 套完整视觉方向（美漫、杂志、青橙……）。默认不参与模板读取；
 *    只有用户明确说「做成美漫 / 孔版印刷」时才由调用方显式传入。
 *
 * 所有配方只用系统字体栈与自定中性色，不复制品牌资产，也不下载字体。
 *
 * 通用规则的参考来源（均为可商用许可）：
 * - Adobe Spectrum（Apache-2.0）：语义色角色、对比度与字号阶梯
 * - GitHub Primer（MIT）：中性色阶、前景/背景配对
 * - Material Design 3（Apache-2.0）：tonal palette、层级与运动时长
 * - WCAG 2.2：正文 4.5:1、大字 3:1 对比度
 */

export interface AestheticRule {
  id: string
  name: string
  rule: string
}

export interface UniversalAesthetic {
  id: string
  name: string
  rules: AestheticRule[]
}

/**
 * 默认审美底座：只约束「怎么排、怎么动、怎么克制」，不规定用哪种画风。
 * 任何模板、任何风格都适用。
 */
export const UNIVERSAL_AESTHETIC: UniversalAesthetic = {
  id: 'stepframe-aesthetic-v1',
  name: '通用审美约束',
  rules: [
    {
      id: 'hierarchy',
      name: '视觉层级',
      rule: '一屏只允许一个视觉焦点；标题/正文/标注字号比至少 1.8 : 1 : 0.72，主标题不超过 3 行。',
    },
    {
      id: 'safe-area',
      name: '安全区',
      rule: '四周留 6% 安全边距；底部 12% 留给成片字幕，主体与落版文字不要进入。',
    },
    {
      id: 'grid',
      name: '对齐',
      rule: '用 12 列或 8pt 网格；同一屏最多两种对齐方式，不要居中与左对齐混排。',
    },
    {
      id: 'density',
      name: '信息密度',
      rule: '单屏同时存在的文字块不超过 3 个；每镜主动画元素不超过 2 个，其余保持静止。',
    },
    {
      id: 'fonts',
      name: '字体',
      rule: '最多 2 个字体族（标题 + 正文），只用系统字体栈；正文行高 1.35–1.6，字距 0–0.02em。',
    },
    {
      id: 'contrast',
      name: '对比度',
      rule: '正文与背景对比度 ≥ 4.5:1，大标题 ≥ 3:1；不要用纯黑 #000 或纯白 #fff 大面积铺底。',
    },
    {
      id: 'palette',
      name: '色彩',
      rule: '以模板/主题既有色板为准，强调色面积 ≤ 15%；不要新增无关色相或全屏渐变。',
    },
    {
      id: 'easing',
      name: '缓动',
      rule: '全片最多 2 条缓动曲线；入场 0.35–0.6s、退场 0.25–0.4s，elastic/bounce 最多用 1 次。',
    },
    {
      id: 'stagger',
      name: '错峰',
      rule: '多元素入场按 60–90ms 错峰，同一时刻最多 2 个元素在运动；切镜用硬切或 2–4 帧闪切。',
    },
    {
      id: 'quiet',
      name: '克制',
      rule: '暗角 ≤ 25%、颗粒 ≤ 8%，发光/模糊只用于焦点；不要全屏发光或把字幕做成发光体。',
    },
    {
      id: 'readability',
      name: '可读性',
      rule: '字幕最多 2 行，单行不超过约 24 个中文字；文字永远在最后一个视觉层，不被任何元素遮挡。',
    },
    {
      id: 'coherence',
      name: '一致性',
      rule: '同一支片只保留一套色板、一套字体、一套缓动；换风格要整片换，不要逐镜换。',
    },
  ],
}

/** 压成一段可拼进提示词的通用审美约束。 */
export function universalAestheticBrief(): string {
  return [
    `【通用审美约束 · ${UNIVERSAL_AESTHETIC.id}】`,
    '以下规则只提高完成度，不改变模板自身的画风、配色与字体。模板已经明确指定的，以模板为准。',
    ...UNIVERSAL_AESTHETIC.rules.map((item) => `- ${item.name}：${item.rule}`),
  ].join('\n')
}

// ---------------------------------------------------------------------------
// 以下是「可选」风格方向：只在用户明确点名时使用，默认不注入任何模板。
// ---------------------------------------------------------------------------

export interface StyleDirection {
  id: string
  name: string
  keywords: string[]
  palette: {
    background: string
    foreground: string
    accent: string
    support: string
  }
  fonts: {
    display: string
    body: string
    mono?: string
  }
  texture: string[]
  motion: {
    easing: string
    entrance: string
    transition: string
  }
  rules: string[]
}

/** 兼容旧命名：这些是可选风格，不是默认艺术方向。 */
export type ArtDirection = StyleDirection

/** 通用离线字体栈：不依赖任何下载字体。 */
const SANS = '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", system-ui, sans-serif'
const SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, "Times New Roman", serif'
const MONO = '"SF Mono", Menlo, Consolas, "JetBrains Mono", monospace'
const HAND = '"Comic Sans MS", "Marker Felt", "Chalkboard SE", "PingFang SC", sans-serif'

export const STYLE_DIRECTIONS: StyleDirection[] = [
  {
    id: 'comic-ink',
    name: '美漫手绘',
    keywords: ['美漫', '漫画', '手绘', 'comic', 'ink', 'halftone', '网点', '分镜'],
    palette: { background: '#fff5dd', foreground: '#1b1010', accent: '#ff476c', support: '#2f6df6' },
    fonts: { display: HAND, body: SANS },
    texture: ['粗黑描边 3–5px', '45° 网点/半调', '纸张纤维噪点 4%', '套色错位 1–2px'],
    motion: { easing: 'cubic-bezier(0.22, 1, 0.36, 1)', entrance: '硬切 + 8px 上跳', transition: '闪白 2 帧' },
    rules: [
      '每镜只用一个主观视角，主体占画面 45–65%，不要平均铺满',
      '先定 3 个色：纸色、墨色、主张色；其余颜色一律降饱和',
      '描边比填充更重，阴影用纯色块而不是高斯模糊',
      '字幕避开人物脸部与对话框，底部 12% 留空',
    ],
  },
  {
    id: 'editorial-serif',
    name: '杂志编辑',
    keywords: ['杂志', '编辑', 'editorial', 'serif', '排版', '专栏', '品牌', '高端'],
    palette: { background: '#f6f1e7', foreground: '#16130f', accent: '#b23a2b', support: '#1f4e46' },
    fonts: { display: SERIF, body: SANS },
    texture: ['细网格 24px', '大面积留白', '一条 1px 分隔线', '图片去底描边'],
    motion: { easing: 'cubic-bezier(0.4, 0, 0.2, 1)', entrance: '标题自下而上 12px', transition: '横向揭幕' },
    rules: [
      '标题用衬线大字，正文用无衬线小字，字号比至少 2.4:1',
      '只保留一个强调色，用于数字或一句结论',
      '网格对齐：左对齐为主，不要居中堆叠',
    ],
  },
  {
    id: 'cinematic-teal',
    name: '电影青橙',
    keywords: ['电影', 'cinematic', '预告', '大片', '叙事', '纪录片', 'teal', 'orange'],
    palette: { background: '#0b1215', foreground: '#f2efe6', accent: '#e8863a', support: '#2e7f8f' },
    fonts: { display: SANS, body: SANS },
    texture: ['2.39:1 遮幅感（上下压暗）', '轻颗粒 6%', '暗角 22%', '高光溢出'],
    motion: { easing: 'cubic-bezier(0.16, 1, 0.3, 1)', entrance: '缓慢推近 4%', transition: '黑场 6 帧' },
    rules: [
      '画面主色压向青绿，人物/产品高光保留暖橙',
      '不要满屏字幕；一句话只留 6–14 字',
      '每 2 镜至少有一次景别变化（远→近或近→远）',
    ],
  },
  {
    id: 'risograph',
    name: '孔版印刷',
    keywords: ['孔版', 'riso', 'risograph', '印刷', '复古', '海报', '独立'],
    palette: { background: '#f4efe4', foreground: '#161616', accent: '#ff4f8b', support: '#2b6cff' },
    fonts: { display: SANS, body: SANS },
    texture: ['两色套印错位 2px', '粗颗粒 8%', '油墨不均', '纸张偏黄'],
    motion: { easing: 'steps(4, end)', entrance: '错位落版', transition: '两帧跳切' },
    rules: [
      '最多两色套印 + 纸色，不要渐变',
      '边缘允许轻微毛糙，不要锐利到像矢量图标',
      '文字用粗体无衬线，字距略紧',
    ],
  },
  {
    id: 'paper-cut',
    name: '纸雕分层',
    keywords: ['纸雕', '剪纸', 'paper', 'layered', '层叠', '立体书', '儿童'],
    palette: { background: '#f3e8d3', foreground: '#2a2118', accent: '#e2603c', support: '#3f7d5a' },
    fonts: { display: HAND, body: SANS },
    texture: ['投影 8–16px', '纸张边缘 1px 亮边', '多层景深', '柔和环境光'],
    motion: { easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)', entrance: '层间错峰上浮', transition: '层叠翻页' },
    rules: [
      '至少 3 层：背景、主体、前景装饰，层间投影方向一致',
      '颜色按层递减饱和度，越远越灰',
      '转场用「翻页/抽层」，不要用电子故障效果',
    ],
  },
  {
    id: 'swiss-brutalist',
    name: '瑞士粗野',
    keywords: ['瑞士', '粗野', 'brutalist', 'swiss', '网格', '极简', '展览'],
    palette: { background: '#f2f0eb', foreground: '#0d0d0d', accent: '#ff2d1f', support: '#1d4ed8' },
    fonts: { display: SANS, body: SANS, mono: MONO },
    texture: ['12 列硬网格', '超粗字重', '无圆角', '单色块'],
    motion: { easing: 'cubic-bezier(0.2, 0, 0, 1)', entrance: '整块横移', transition: '硬切' },
    rules: [
      '所有元素贴网格，允许大胆留白与出血',
      '字号跨度要大（正文 1，标题 6–10）',
      '只用一个强调色，面积不超过 12%',
    ],
  },
  {
    id: 'woodblock',
    name: '木刻版画',
    keywords: ['木刻', '版画', '浮世绘', 'ukiyo', 'woodblock', '国风', '东方'],
    palette: { background: '#efe3cd', foreground: '#20160f', accent: '#a8322a', support: '#28506b' },
    fonts: { display: SERIF, body: SANS },
    texture: ['刀刻粗线', '木纹底 3%', '套色偏移', '留白呼吸'],
    motion: { easing: 'cubic-bezier(0.3, 0, 0.2, 1)', entrance: '自左向右显影', transition: '卷轴横移' },
    rules: [
      '线条粗细对比明显，避免均匀细线',
      '颜色控制在 4 色以内，主色压住画面一角',
      '标题可竖排，但正文必须横排保证可读',
    ],
  },
  {
    id: 'blueprint',
    name: '蓝图工程',
    keywords: ['蓝图', '工程', 'blueprint', '技术', '拆解', 'exploded', '数据', '卫星'],
    palette: { background: '#0f2a44', foreground: '#e8f1ff', accent: '#59c3ff', support: '#ffd166' },
    fonts: { display: SANS, body: SANS, mono: MONO },
    texture: ['细网格 20px', '标注线 + 箭头', '半透明填充', '等距视角'],
    motion: { easing: 'cubic-bezier(0.25, 0.8, 0.25, 1)', entrance: '零件依次落位', transition: '线框展开' },
    rules: [
      '所有图形用线框或半透明填充，不用写实材质',
      '标注文字用等宽字体，字号小但对比足',
      '拆解图保持同一等距角度，不要混透视',
    ],
  },
  {
    id: 'neon-noir',
    name: '霓虹夜景',
    keywords: ['霓虹', 'neon', '夜景', '赛博', 'cyber', '科技', '游戏'],
    palette: { background: '#08080f', foreground: '#f4f2ff', accent: '#ff2e88', support: '#2ee6ff' },
    fonts: { display: SANS, body: SANS, mono: MONO },
    texture: ['发光描边', '湿地面反射', '体积雾', '扫描线 2%'],
    motion: { easing: 'cubic-bezier(0.16, 1, 0.3, 1)', entrance: '灯管点亮', transition: '电流闪切' },
    rules: [
      '黑底占 70% 以上，霓虹只做轮廓与高光',
      '一个画面最多两个霓虹色，避免彩虹',
      '标题可以发光，正文不要发光（可读性优先）',
    ],
  },
  {
    id: 'minimal-gallery',
    name: '极简画廊',
    keywords: ['极简', 'minimal', '画廊', 'gallery', '产品', '发布', '苹果', '高端'],
    palette: { background: '#f5f5f3', foreground: '#111111', accent: '#8a6a4f', support: '#c9c3b8' },
    fonts: { display: SANS, body: SANS },
    texture: ['巨大留白', '单一柔和投影', '材质近景', '无边框'],
    motion: { easing: 'cubic-bezier(0.22, 1, 0.36, 1)', entrance: '主体缓慢浮现', transition: '白场 4 帧' },
    rules: [
      '一屏只讲一件事，主体居中或严格三分',
      '背景与主体之间用明度差分层，不靠描边',
      '字幕字号小、字距松，位置固定在底部安全区',
    ],
  },
  {
    id: 'collage-zine',
    name: '拼贴 Zine',
    keywords: ['拼贴', 'collage', 'zine', '手账', '杂志剪贴', 'punk', '街头'],
    palette: { background: '#f1ead8', foreground: '#141414', accent: '#ff5a36', support: '#2f5bd3' },
    fonts: { display: HAND, body: SANS },
    texture: ['撕纸边', '胶带', '报纸网纹', '手写标注'],
    motion: { easing: 'steps(3, end)', entrance: '贴纸拍落', transition: '抽纸跳切' },
    rules: [
      '元素允许轻微旋转 ±3°，但阅读顺序要清楚',
      '混用 3 种材质就停，不要什么都往上贴',
      '手写只用于批注，正文保持可读字体',
    ],
  },
  {
    id: 'warm-documentary',
    name: '温暖纪实',
    keywords: ['纪实', 'documentary', '温暖', '人物', '访谈', '生活', '品牌故事'],
    palette: { background: '#f3ece1', foreground: '#241c15', accent: '#c96a3d', support: '#657a58' },
    fonts: { display: SERIF, body: SANS },
    texture: ['浅景深', '暖色高光', '细颗粒 3%', '自然光'],
    motion: { easing: 'cubic-bezier(0.4, 0, 0.2, 1)', entrance: '几乎不动，只做 2% 推近', transition: '叠化' },
    rules: [
      '运动幅度要小，把注意力留给人物与旁白',
      '色温偏暖，但肤色不能过橙',
      '字幕用半透明深色胶囊托底，避免压脸',
    ],
  },
]

/** 兼容旧命名。 */
export const ART_DIRECTIONS: StyleDirection[] = STYLE_DIRECTIONS

/**
 * 显式查找某个风格方向。**只在用户明确点名时调用**；
 * 找不到就返回 null，绝不回退到「随便挑一个」。
 */
export function findStyleDirection(value: unknown): StyleDirection | null {
  const key = String(value || '').trim().toLowerCase()
  if (!key) return null
  return (
    STYLE_DIRECTIONS.find((item) => item.id === key) ||
    STYLE_DIRECTIONS.find((item) => item.name.toLowerCase() === key) ||
    STYLE_DIRECTIONS.find((item) => item.keywords.some((keyword) => keyword.toLowerCase() === key)) ||
    null
  )
}

/** 显式风格方向的提示词片段；调用方必须先确认用户点名了它。 */
export function styleDirectionBrief(direction: StyleDirection): string {
  const { palette, fonts, texture, motion, rules } = direction
  return [
    `【用户指定的视觉方向 · ${direction.name}】`,
    `色板：背景 ${palette.background} / 前景 ${palette.foreground} / 主张 ${palette.accent} / 辅助 ${palette.support}；只用这 4 色及其明度变化。`,
    `字体：标题 ${fonts.display}；正文 ${fonts.body}${fonts.mono ? `；标注 ${fonts.mono}` : ''}。不引用远程字体。`,
    `材质：${texture.join('、')}。`,
    `运动：缓动 ${motion.easing}；入场 ${motion.entrance}；转场 ${motion.transition}。`,
    ...rules.map((rule) => `- ${rule}`),
  ].join('\n')
}

/** 兼容旧命名。 */
export const artDirectionBrief = styleDirectionBrief
