export type TemplateMentionKind = 'template' | 'sfx'

/** 模板、音效统一存在 applied 里，但 @ 引用用各自可读的标记。 */
export function templateMentionKind(source?: string): TemplateMentionKind {
  if (source === 'sfx') return 'sfx'
  return 'template'
}

export function templateMentionLabel(kind: TemplateMentionKind): string {
  if (kind === 'sfx') return '音效'
  return '模板'
}

/**
 * 按引用顺序生成 @标记：
 * - 普通 / 动效 / 自定义模板：@模板1、@模板2 …
 * - 音效库引用：@音效1、@音效2 …
 */
export function templateMentionTokens(
  templates: Array<{ source?: string }> | undefined | null,
): string[] {
  const counts: Record<TemplateMentionKind, number> = { template: 0, sfx: 0 }
  return (templates || []).map((template) => {
    const kind = templateMentionKind(template.source)
    counts[kind] += 1
    return `@${templateMentionLabel(kind)}${counts[kind]}`
  })
}

export function templateMentionTokenAt(
  templates: Array<{ source?: string }> | undefined | null,
  index: number,
): string {
  return templateMentionTokens(templates)[index] || ''
}
