/**
 * 生成 Remotion 的 FilmSpec：第 4 步做字幕与基础动画，第 5 步只换 polish 配置。
 * 两份配置来自同一条时间轴，保证 A/B 对比只差动效层级。
 */

import { fallbackCues } from './storyboard.mjs'
import { normalizeCueFonts } from './visual.mjs'

/** 第 4 步：干净底片，只有字幕、片头与轻微镜头运动。 */
export const BASE_POLISH = {
  recipes: ['remotion-base'],
  grain: 0,
  vignette: 0.08,
  camera: 0.05,
  lightSweep: false,
  flashCuts: false,
}

/** 第 5 步：video-shotcraft 的质感分层，默认克制，避免盖住画面。 */
export const SHOTCRAFT_POLISH = {
  recipes: ['depth-layer-moves', 'karaoke-fill-sync', 'flash-cut', 'grain-vignette'],
  grain: 0.05,
  vignette: 0.22,
  camera: 0.09,
  lightSweep: true,
  flashCuts: true,
}

export function buildFilmSpec(storyboard, cues, { video, polish, title, subtitle, fontScale = 1, captions = true, intro = true } = {}) {
  // captions:false 表示整片不要字幕：时间轴仍保留（转写/切点要用），只是不渲染。
  const resolvedCues = captions === false ? [] : cues?.length ? cues : fallbackCues(storyboard)
  // 以字面排版规则预先收紧字号：最多两行、不进入画面中部。
  // 这样「文字错位」在渲染前就被消掉，而不是渲染完再靠人眼发现。
  const normalized = normalizeCueFonts(resolvedCues, {
    width: storyboard.width,
    height: storyboard.height,
  })
  const scale = Math.max(0.6, Math.min(1, Number(fontScale) || 1))
  return {
    title: String(title || storyboard.title),
    subtitle: String(subtitle ?? storyboard.subtitle ?? ''),
    width: storyboard.width,
    height: storyboard.height,
    fps: storyboard.fps,
    duration: storyboard.duration,
    video: video || undefined,
    shots: storyboard.shots.map((shot) => ({
      id: shot.id,
      start: shot.start,
      end: shot.end,
      label: shot.label || '',
      caption: shot.caption || '',
      transition: shot.transition || 'none',
    })),
    cues: normalized.cues.map((cue) => ({
      start: Number(cue.start.toFixed(3)),
      end: Number(cue.end.toFixed(3)),
      text: cue.text,
      words: cue.words,
      fontSize: Math.max(22, Math.round(cue.fontSize * scale)),
    })),
    layoutAdjustments: normalized.adjustments,
    polish: { ...BASE_POLISH, ...(polish || {}) },
    theme: storyboard.theme,
    intro: intro !== false,
    captions: captions !== false,
  }
}

/** 写进 generated/film.ts 的 TS 源码；只含可 JSON 化的数据，避免注入。 */
export function filmSpecToModule(spec) {
  return `// 由 Stepframe 动画流水线生成，请勿手改。
import type { FilmSpec } from '../types'

const spec: FilmSpec = ${JSON.stringify(spec, null, 2)}

export default spec
`
}
