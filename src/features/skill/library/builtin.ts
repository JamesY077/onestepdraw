/**
 * 内置「蒸馏 Skill」库。
 *
 * 这些 Skill 是把书、长视频、播客、课程里的方法论重新写成可执行规范后的结果，
 * 不是书摘：每份都包含何时使用、步骤、输出格式、检查清单与反例。
 * 蒸馏方法参考 cangjie-skill 的 RIA-TV++，Skill 正文存放在 skills/library/ 下。
 */

import videoScriptSkill from '../../../../skills/video-script/SKILL.md?raw'
import type { DistilledSkill, SkillChannel, SkillSourceType } from './types'

const libraryModules = import.meta.glob('../../../../skills/library/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

function readLibrary(file: string): string {
  const key = Object.keys(libraryModules).find((path) => path.endsWith(`/${file}`))
  return key ? libraryModules[key] : ''
}

const SHORT_VIDEO_SCRIPT = videoScriptSkill

interface BuiltinMeta {
  id: string
  name: string
  summary: string
  sourceType: SkillSourceType
  sourceTitle: string
  origin?: string
  license?: string
  /** 是否第三方来源；默认按存在外部 origin 判断，也可显式指定。 */
  thirdParty?: boolean
  channels: SkillChannel[]
  domains: string[]
  /** 读取 skills/library 下的文件；省略时使用单独导入的正文。 */
  file?: string
  content?: string
}

const BUILTIN_META: BuiltinMeta[] = [
  {
    id: 'short-video-script',
    name: '短视频脚本导演',
    summary: '把一句话变成可执行分镜：先定命题与落点，再拆镜头、写每镜提示词、按镜生成。',
    sourceType: 'github',
    sourceTitle: 'grill-me + video-director',
    origin: 'https://github.com/win4r/video-director',
    license: 'MIT',
    channels: ['video', 'chat', 'copy'],
    domains: ['视频', '脚本', '分镜'],
    content: SHORT_VIDEO_SCRIPT,
  },
  {
    id: 'viral-copywriting',
    name: '爆款文案',
    summary: '标题钩子、证据链、价值主张与单一行动指令，专治「没人看完」。',
    sourceType: 'book',
    sourceTitle: '《爆款文案》',
    license: 'MIT',
    channels: ['copy', 'video', 'chat'],
    domains: ['写作', '营销'],
    file: 'viral-copywriting.md',
  },
  {
    id: 'gif-signature',
    name: '动态艺术签名',
    summary: '按真实字形设计中英文连笔、意象融字、乐器融字与墨迹聚合动画。',
    sourceType: 'github',
    sourceTitle: '步帧字形与纸艺动效',
    origin: 'https://github.com/WoYun520/gif-factory/tree/main/skills/dynamic-art-signature',
    license: 'MIT（字体与案例按各自许可）',
    channels: ['chat', 'image', 'video'],
    domains: ['动态签名', '字稿', '书写动画'],
    file: 'gif-signature.md',
  },
  {
    id: 'gif-cinematic-title',
    name: '电影片头字设计',
    summary: '把片名、字形与场景作为整体设计，支持自定义字稿、手写笔势与中英文排法。',
    sourceType: 'github',
    sourceTitle: '步帧字形与纸艺动效',
    origin: 'https://github.com/WoYun520/gif-factory/tree/main/skills/cinematic-title-lettering',
    license: 'MIT（字体与案例按各自许可）',
    channels: ['chat', 'image', 'video', 'copy'],
    domains: ['电影片头', '字形', '排版'],
    file: 'gif-cinematic-title.md',
  },
  {
    id: 'gif-storybook',
    name: '低帧动态绘本',
    summary: '将故事拆成固定构图、单次动作与结果停留的连续书页。',
    sourceType: 'github',
    sourceTitle: '步帧字形与纸艺动效',
    origin: 'https://github.com/WoYun520/gif-factory/tree/main/skills/compact-storybook',
    license: 'MIT（素材与音乐按各自许可）',
    channels: ['chat', 'image', 'video', 'copy'],
    domains: ['动态绘本', '连续性', '分镜'],
    file: 'gif-storybook.md',
  },
  {
    id: 'gif-mechanism-explainer',
    name: 'vibe 知识图解',
    summary: '用摄影纸艺、贴纸、复古档案或同屏实验讲清机关、物理与金融机制。',
    sourceType: 'github',
    sourceTitle: '步帧字形与纸艺动效',
    origin: 'https://github.com/WoYun520/gif-factory/tree/main/skills/paper-mechanism-explainer',
    license: 'MIT（素材与字体按各自许可）',
    channels: ['chat', 'image', 'video', 'copy'],
    domains: ['知识视频', '图解', '实验'],
    file: 'gif-mechanism-explainer.md',
  },
  {
    id: 'reference-reanimate',
    name: '参考动画复刻',
    summary: '把网站、录屏、MP4、GIF 或 Lottie 的动效逐帧拆成时间与缓动规格，再重写并逐帧比对。',
    sourceType: 'github',
    sourceTitle: 'reanimate',
    origin: 'https://github.com/NiazMorshed2007/reanimate',
    license: 'MIT',
    channels: ['chat', 'video'],
    domains: ['动效', '复刻', '逐帧分析'],
    file: 'reference-reanimate.md',
  },
  {
    id: 'motion-language',
    name: '动效语言',
    summary: '写分镜前先定意图、层级、物理感、时长、缓动与 stagger，输出全片复用的动效规格。',
    sourceType: 'github',
    sourceTitle: 'motion-design-skill',
    origin: 'https://github.com/LottieFiles/motion-design-skill',
    license: 'MIT',
    channels: ['chat', 'video'],
    domains: ['动效', '节奏', '规范'],
    file: 'motion-language.md',
  },
  {
    id: 'style-recipes',
    name: '风格配方与手绘引擎',
    summary: '在 MG 风格库、艺术绘画解说、确定性手绘三条路线里选一条，先出风格卡再写分镜。',
    sourceType: 'github',
    sourceTitle: 'mg-styles-15 · huashu-art-motion · anidoodle',
    origin: 'https://github.com/Vincentwei1021/mg-styles-15',
    license: 'MIT（各上游素材与字体按各自许可）',
    channels: ['chat', 'image', 'video'],
    domains: ['风格', '手绘', '视觉设计'],
    file: 'style-recipes.md',
  },
  {
    id: 'blender-3d',
    name: 'Blender 3D 资产',
    summary: '建模、UV、PBR、绑定、动画、灯光与渲染，产出 glTF/USD/PNG 序列作为镜头素材。',
    sourceType: 'github',
    sourceTitle: 'blender-skills',
    origin: 'https://github.com/EL4CTEO/blender-skills',
    license: 'MIT',
    channels: ['chat', 'image', 'video'],
    domains: ['3D', '建模', '渲染'],
    file: 'blender-3d.md',
  },
  {
    id: 'cinetic-director',
    name: '发布片导演',
    summary: '用故事、概念、节拍、一个世界与携带主体的转场导演发布片，每 0.8–2.2 秒一个新节拍。',
    sourceType: 'github',
    sourceTitle: 'cinetic',
    origin: 'https://github.com/Leonxlnx/cinetic',
    license: 'MIT（Remotion 与音效另按各自许可）',
    channels: ['chat', 'video'],
    domains: ['发布片', '导演', 'Remotion'],
    file: 'cinetic-director.md',
  },
  {
    id: 'motion-qa',
    name: '动效品控',
    summary: '用 G0–G5 门禁查死帧、可读性、单一重点、页面装饰与结尾拖长，输出可复检报告。',
    sourceType: 'github',
    sourceTitle: 'motionmaxxing',
    origin: 'https://github.com/Tejashmakwana/motionmaxxing',
    license: 'Apache-2.0（内嵌 GSAP 为非开源许可）',
    channels: ['chat', 'video'],
    domains: ['品控', '审查', '节奏'],
    file: 'motion-qa.md',
  },
  {
    id: 'manim-math',
    name: '公式动画',
    summary: '用 Manim 把公式、几何、坐标系与推导过程做成精确的程序化动画。',
    sourceType: 'github',
    sourceTitle: 'Manim Community',
    origin: 'https://github.com/ManimCommunity/manim',
    license: 'MIT',
    channels: ['chat', 'video'],
    domains: ['数学动画', '科普', 'Python'],
    file: 'manim-math.md',
  },
  {
    id: 'three-effects',
    name: 'Three.js 粒子与后期',
    summary: '用 three.quarks 做粒子、postprocessing 做 Bloom/景深/暗角，并把调参数值固定进代码。',
    sourceType: 'github',
    sourceTitle: 'three.quarks · react-postprocessing',
    origin: 'https://github.com/Alchemist0823/three.quarks',
    license: 'MIT（postprocessing 为 Zlib）',
    channels: ['chat', 'video'],
    domains: ['3D', '粒子', '后期'],
    file: 'three-effects.md',
  },
  {
    id: 'effectcraft',
    name: '合成器分镜',
    summary: '用 EffectCraft 的 MCP/CLI 按命令建图层、加关键帧、预览并导出，适合多层合成镜头。',
    sourceType: 'github',
    sourceTitle: 'EffectCraft',
    origin: 'https://github.com/storytold/effectcraft',
    license: 'Apache-2.0 / MIT 双许可',
    channels: ['chat', 'video'],
    domains: ['合成', '关键帧', 'Lottie'],
    file: 'effectcraft.md',
  },
  {
    id: 'ffmpeg-toolkit',
    name: '本地转码与质检',
    summary: '用带契约的本地 FFmpeg 脚本做切拼、改画幅、变速、字幕、响度、平台导出与成片检查。',
    sourceType: 'github',
    sourceTitle: 'ffmpeg-skill',
    origin: 'https://github.com/kajisho5/ffmpeg-skill',
    license: 'MIT',
    channels: ['chat', 'video'],
    domains: ['转码', '质检', '导出'],
    file: 'ffmpeg-toolkit.md',
  },
  {
    id: 'beat-sync',
    name: '音乐卡点',
    summary: '用 librosa 拟合真实 BPM 与相位，把转场和动效锚到拍上，并在渲后回测误差。',
    sourceType: 'github',
    sourceTitle: 'librosa',
    origin: 'https://github.com/librosa/librosa',
    license: 'ISC',
    channels: ['chat', 'video'],
    domains: ['音乐', '节奏', '卡点'],
    file: 'beat-sync.md',
  },
  {
    id: 'audio-assets',
    name: '开放音效检索',
    summary: '从 Openverse 检索 CC0 / CC BY 音效与底乐，落地为本地文件并记清署名。',
    sourceType: 'article',
    sourceTitle: 'Openverse API',
    origin: 'https://api.openverse.org/v1/',
    license: '音频按各自 CC 许可',
    channels: ['chat', 'video'],
    domains: ['音频', '素材', '授权'],
    file: 'audio-assets.md',
  },
  {
    id: 'word-timestamps',
    name: '逐词时间戳',
    summary: '用 WhisperX 做词级强制对齐，拿到每个词的开口与结束时间，并人工补齐数字与专名。',
    sourceType: 'github',
    sourceTitle: 'WhisperX',
    origin: 'https://github.com/m-bain/whisperX',
    license: 'BSD-2-Clause',
    channels: ['chat', 'video'],
    domains: ['字幕', '语音', '对齐'],
    file: 'word-timestamps.md',
  },
  {
    id: 'remotion-engine',
    name: 'Remotion 工程',
    summary: '用官方 Remotion Skills 写可逐帧渲染的 React 视频，并与项目的 2K/60、离线与字幕规范对齐。',
    sourceType: 'github',
    sourceTitle: 'Remotion Skills',
    origin: 'https://github.com/remotion-dev/skills',
    license: 'MIT（Remotion 本体按公司规模商用许可）',
    channels: ['chat', 'video'],
    domains: ['React', 'Remotion', '工程'],
    file: 'remotion-engine.md',
  },
]

export const BUILTIN_DISTILLED_SKILLS: DistilledSkill[] = BUILTIN_META.map((meta) => ({
  id: meta.id,
  name: meta.name,
  summary: meta.summary,
  sourceType: meta.sourceType,
  sourceTitle: meta.sourceTitle,
  origin: meta.origin,
  license: meta.license,
  thirdParty: meta.thirdParty ?? Boolean(meta.origin),
  channels: meta.channels,
  domains: meta.domains,
  skillCount: 1,
  content: meta.content || readLibrary(meta.file || ''),
  kind: 'builtin' as const,
}))
