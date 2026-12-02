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
  polish: PolishConfig
  theme: FilmTheme
}
