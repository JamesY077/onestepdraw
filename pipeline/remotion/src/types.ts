export interface FilmWord {
  start: number
  end: number
  text: string
}

export interface FilmCue {
  start: number
  end: number
  text: string
  words?: FilmWord[]
  /** 流水线按版面规则预先算好的字号；缺省时组件内再按字数兜底。 */
  fontSize?: number
}

export interface FilmShot {
  id: string
  start: number
  end: number
  label?: string
  caption?: string
  /** flash | wipe | none；由 video-shotcraft 的转场卡选择。 */
  transition?: 'flash' | 'wipe' | 'none'
}

export interface PolishConfig {
  /** 选中的 video-shotcraft 镜头卡 id，写进成片元数据，便于回溯。 */
  recipes: string[]
  grain: number
  vignette: number
  camera: number
  lightSweep: boolean
  flashCuts: boolean
}

export interface FilmTheme {
  accent: string
  background: string
  foreground: string
  fontFamily: string
}

export interface FilmSpec {
  title: string
  subtitle: string
  width: number
  height: number
  fps: number
  duration: number
  /** public/ 下的文件名；没有粗剪视频时只渲染文字层。 */
  video?: string
  shots: FilmShot[]
  cues: FilmCue[]
  /** 渲染前为排版收紧过的字幕清单（仅用于报告，不参与渲染）。 */
  layoutAdjustments?: Array<{ text: string; from: number; to: number; lines: number; topRatio: number }>
  polish: PolishConfig
  theme: FilmTheme
  /** 片头标题带；false 时直接从第一镜开始（成片里不需要二次片头）。 */
  intro?: boolean
  /** 逐字字幕；false 时整片不渲染字幕（时间轴仍可用于切点）。 */
  captions?: boolean
}
