import type { TemplateLike } from '@/features/agent/attachments'

/** 写进生成提示词里的固定标记，用来避免重复拼接。 */
export const STYLE_CONTRACT_MARK = '【模板风格约束'

export interface TemplateStyleContract {
  /** 模板名（多个用「 + 」连接）。 */
  name: string
  /** 直接拼在生成提示词前面的风格约束（已压缩到可控长度）。 */
  prompt: string
  /** 模板包里的参考图（封面在前），可用于视觉对齐。 */
  images: string[]
}

const MAX_PROMPT_CHARS = 700
const FEATURE_PATTERN =
  /配色|色板|调色|palette|颜色|主色|字体|字重|字号|材质|纹理|质感|光影|光照|打光|镜头|构图|景别|景深|机位|节奏|动效|转场|线条|描边|留白|版式|排版|颗粒|噪点|渐变|阴影/i

function clamp(value: string, max: number): string {
  const text = value.trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/** 从风格说明里挑出真正影响画面的句子：配色、材质、光线、镜头、节奏、字体。 */
function featureLines(guide: string): string[] {
  const lines = guide
    .split(/\n+/)
    .map((line) => line.replace(/^[\s>*#\-–—·\d.、)）]+/, '').trim())
    .filter((line) => line.length >= 4)

  const picked = lines.filter((line) => FEATURE_PATTERN.test(line))
  const source = picked.length ? picked : lines.slice(0, 5)
  const unique: string[] = []
  for (const line of source) {
    const text = clamp(line, 110)
    if (text && !unique.some((item) => item.includes(text) || text.includes(item))) unique.push(text)
    if (unique.length >= 6) break
  }
  return unique
}

/**
 * 把用户引用的模板压缩成一条「风格约束」，交给图片 / 视频 / 动效生成时强制对齐。
 * 模板是整包：名字、分类、关键画面特征、参考图数量都写清楚，避免模型只记得题材忘了风格。
 */
export function buildTemplateStyleContract(
  templates: TemplateLike[] | undefined | null,
): TemplateStyleContract | undefined {
  const list = (templates || []).filter((template) => template && template.name)
  if (!list.length) return undefined

  const blocks: string[] = []
  for (const template of list) {
    const features = featureLines(template.guide || '')
    const head = `模板「${template.name}」（${template.category}）`
    blocks.push(features.length ? `${head}：\n- ${features.join('\n- ')}` : `${head}：按模板风格说明复刻。`)
  }

  const images = [
    ...new Set(list.flatMap((template) => (template.images || []).filter(Boolean))),
  ]
  const reference = images.length
    ? `\n以附带的 ${images.length} 张模板参考图为准（封面在前）：只借鉴材质、配色、光影、字体与镜头语言，按本镜脚本重新组织画面，不要照抄参考图的题材与主体。`
    : '\n本模板没有参考图：只能按上面的风格说明复刻，动手前先列出你提取到的视觉特征。'

  const prompt = clamp(
    `${STYLE_CONTRACT_MARK} · 必须对齐】\n本镜以模板风格为准；脚本与风格冲突时，保留脚本的内容与动作，视觉按模板。${reference}\n${blocks.join('\n')}`,
    MAX_PROMPT_CHARS,
  )

  return {
    name: list.map((template) => template.name).join(' + '),
    prompt,
    images,
  }
}
