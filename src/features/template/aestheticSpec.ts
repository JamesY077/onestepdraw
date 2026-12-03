import spec from '../../../pipeline/core/aesthetic-spec.json'

/**
 * 通用审美规范（与画风无关）。
 *
 * 规范只有一份：`pipeline/core/aesthetic-spec.json`。
 * - Agent 读模板时拼进提示词（本文件）；
 * - 收尾复查 /local/motion/check 与 /local/motion/frames 用同一份数据做机器体检。
 *
 * 它不定义任何画风，也不替换模板自身的配色与字体；
 * 12 套「风格方向」已经删除——用户点名风格时直接按需求描述实现，不再预置色板。
 */

export interface AestheticRule {
  id: string
  name: string
  rule: string
}

export interface AestheticSpec {
  id: string
  name: string
  version: number
  description: string
  safeArea: number
  subtitleZone: number
  limits: {
    fontFamilies: number
    typeSizes: number
    minTextRatio: number
    textBlocks: number
    concurrentMotion: number
    paletteColors: number
    paletteRoles: number
    accentCoverage: number
    contrast: number
    easings: number
    subtitleLines: number
    subtitleChars: number
    vignette: number
    grain: number
  }
  motion: {
    entrance: [number, number]
    exit: [number, number]
    stagger: [number, number]
  }
  rules: AestheticRule[]
}

export const AESTHETIC_SPEC = spec as AestheticSpec

/** 压成一段可拼进提示词的小规范；与机器体检共用同一份阈值。 */
export function aestheticBrief(): string {
  const { limits, motion } = AESTHETIC_SPEC
  return [
    `【${AESTHETIC_SPEC.name} · ${AESTHETIC_SPEC.id}】`,
    '以下规则只提高完成度，不改变模板自身的画风、配色与字体；模板已经指定的，以模板为准。',
    ...AESTHETIC_SPEC.rules.map((item) => `- ${item.name}：${item.rule}`),
    `- 机器检查：字体族 ≤ ${limits.fontFamilies}、字号档位 ≤ ${limits.typeSizes}、正文 ≥ 画面高度 ${(limits.minTextRatio * 100).toFixed(1)}%、主色角色 ≤ ${limits.paletteRoles}、强调色面积 ≤ ${(limits.accentCoverage * 100).toFixed(0)}%、缓动 ≤ ${limits.easings} 条。`,
    `- 节奏：入场 ${motion.entrance[0]}–${motion.entrance[1]}s，退场 ${motion.exit[0]}–${motion.exit[1]}s，错峰 ${motion.stagger[0]}–${motion.stagger[1]}ms。`,
  ].join('\n')
}
