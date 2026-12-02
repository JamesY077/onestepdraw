import type { FilmSpec } from './types'

/**
 * 默认片子只在没有流水线运行时用于 Studio 预览。
 * 流水线渲染时由 --props / inputProps 注入真实 FilmSpec。
 */
const fallback: FilmSpec = {
  title: 'Stepframe',
  subtitle: '动画成片流水线',
  width: 1920,
  height: 1080,
  fps: 30,
  duration: 6,
  shots: [{ id: 'S01', start: 0, end: 6, label: 'S01', transition: 'flash' }],
  cues: [{ start: 0.4, end: 3.2, text: '分镜、粗剪、字幕、动效，一条流水线完成。' }],
  polish: {
    recipes: ['depth-layer-moves', 'karaoke-fill-sync'],
    grain: 0.05,
    vignette: 0.22,
    camera: 0.05,
    lightSweep: true,
    flashCuts: true,
  },
  theme: {
    accent: '#f45d3d',
    background: '#0d0f12',
    foreground: '#f7f4ee',
    fontFamily:
      '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",-apple-system,BlinkMacSystemFont,"Helvetica Neue",Arial,sans-serif',
  },
}

export default fallback
