/**
 * 内置风格模板的艺术方向（Art Direction）。
 *
 * 356 条内置模板只有一段母题提示词，容易落到「照着关键词画」的平均水平。
 * 这里把可商用的开源设计系统（Adobe Spectrum / GitHub Primer / Material 3 的
 * 通用做法）压成一组可执行的视觉配方：有限色板、字体分工、材质层、运动曲线。
 *
 * 只做「配方」，不复制任何品牌资产或字体文件：
 * - 色板是本项目自定的中性色 + 强调色，不引用品牌色值；
 * - 字体只用系统字体栈（离线可用），不下载新字体；
 * - 纹理与动效优先用 CSS / Canvas / GSAP 就能实现的规则。
 *
 * 参考（均为可商用许可）：
 * - Adobe Spectrum（Apache-2.0）：语义色角色与可访问对比度
 * - GitHub Primer（MIT）：中性色阶与前景/背景配对
 * - Material Design 3（Apache-2.0）：tonal palette 与层级
 * - OpenMotion（Apache-2.0）/ HyperFrames：动效节奏与镜头契约
 */

export interface ArtDirection {
  id: string
  name: string
  /** 命中这些词（名称/提示词里出现）时优先选它。 */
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
  /** 直接写进提示词的硬规则，避免模型自由发挥成「AI 味」。 */
  rules: string[]
}

/** 通用离线字体栈：不依赖任何下载字体。 */
const SANS = '"PingFang SC", "Hiragino Sans GB", "Heiti SC", "Microsoft YaHei", system-ui, sans-serif'
const SERIF = '"Songti SC", "STSong", "Noto Serif CJK SC", Georgia, "Times New Roman", serif'
const MONO = '"SF Mono", Menlo, Consolas, "JetBrains Mono", monospace'
const HAND = '"Comic Sans MS", "Marker Felt", "Chalkboard SE", "PingFang SC", sans-serif'

export const ART_DIRECTIONS: ArtDirection[] = [
  {
    id: 'comic-ink',
    name: '美漫手绘',
    keywords: ['美漫', '漫画', '手绘', 'comic', 'ink', 'halftone', '网店', '网点', '分镜'],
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

const DEFAULT_DIRECTION = ART_DIRECTIONS[0]

/** 按名称 + 提示词命中关键词，命中最多者优先；同分按数组顺序。 */
export function resolveArtDirection(input: { name?: string; category?: string; guide?: string } = {}): ArtDirection {
  const haystack = [input.name, input.category, input.guide].filter(Boolean).join(' ').toLowerCase()
  if (!haystack) return DEFAULT_DIRECTION
  let best = DEFAULT_DIRECTION
  let bestScore = 0
  for (const direction of ART_DIRECTIONS) {
    let score = 0
    for (const keyword of direction.keywords) {
      if (haystack.includes(keyword.toLowerCase())) score += keyword.length > 2 ? 2 : 1
    }
    if (score > bestScore) {
      best = direction
      bestScore = score
    }
  }
  return best
}

/** 压成一段可拼进 guide 的硬约束，控制长度，避免撑爆上下文。 */
export function artDirectionBrief(direction: ArtDirection): string {
  const { palette, fonts, texture, motion, rules } = direction
  return [
    `【艺术方向 · ${direction.name}】`,
    `色板：背景 ${palette.background} / 前景 ${palette.foreground} / 主张 ${palette.accent} / 辅助 ${palette.support}；只用这 4 色及其明度变化。`,
    `字体：标题 ${fonts.display}；正文 ${fonts.body}${fonts.mono ? `；标注 ${fonts.mono}` : ''}。不引用远程字体。`,
    `材质：${texture.join('、')}。`,
    `运动：缓动 ${motion.easing}；入场 ${motion.entrance}；转场 ${motion.transition}。`,
    ...rules.map((rule) => `- ${rule}`),
  ].join('\n')
}
