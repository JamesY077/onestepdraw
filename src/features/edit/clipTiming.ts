import type { TimelineClip } from '@/types/edit'

/** 片段超出素材可用长度时返回慢放倍率（≥1），否则 1。预览与导出必须共用这一套计算。 */
export function clipStretch(
  clip: Pick<TimelineClip, 'duration' | 'trimStart'>,
  sourceDuration: number,
): number {
  const offset = Math.max(0, clip.trimStart || 0)
  const available = Number(sourceDuration) - offset
  if (!Number.isFinite(available) || available <= 0.05) return 1
  return Math.max(1, clip.duration / available)
}
