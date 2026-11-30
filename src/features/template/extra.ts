import type { BuiltinTemplate, TemplateCategory } from './types'
import wallstreetExplainerGuide from './guides/wallstreet-explainer.md?raw'
import papercraftGuide from './guides/papercraft.md?raw'
import { GIF_FACTORY_CATEGORIES, GIF_FACTORY_TEMPLATES } from './gifFactory'

/**
 * 手工维护的模板，与 code-animation-prompts 的来源分开存放。
 * `scripts/import-code-animation-templates.py` 会重写 builtin.ts，
 * 但只覆盖它自己生成的那部分，这里的条目通过 ...EXTRA_TEMPLATES 合并进去。
 */

export const EXTRA_CATEGORIES: TemplateCategory[] = [
  {
    id: 'finance',
    label: '财经解读',
    labelEn: 'Finance',
  },
  ...GIF_FACTORY_CATEGORIES,
]

export const EXTRA_TEMPLATES: BuiltinTemplate[] = [
  {
    id: 'ws-explainer',
    code: 'W1',
    name: '华尔街财经解读',
    nameEn: 'Wall Street Explainer',
    category: '财经解读',
    categoryEn: 'Finance',
    demo: '',
    poster: '/templates/wallstreet/number.jpg',
    still: true,
    generated: false,
    references: [
      '/templates/wallstreet/title.jpg',
      '/templates/wallstreet/equation.jpg',
      '/templates/wallstreet/article.jpg',
      '/templates/wallstreet/chart.jpg',
    ],
    guide: wallstreetExplainerGuide,
  },
  {
    id: 'pc-papercraft',
    code: 'PC1',
    name: '纸雕立体书',
    nameEn: 'Pop-up Papercraft',
    category: 'Code Video',
    categoryEn: 'Code Video',
    demo: '任何题材：把产品、城市、基地或故事做成一本从内部看过去的立体纸雕书；可附参考图、品牌色与必须出现的元素。',
    poster: '/templates/papercraft/poster.jpg',
    still: true,
    generated: false,
    references: [
      '/templates/papercraft/reference-space-station.jpg',
      '/templates/papercraft/reference-city-rain.jpg',
      '/templates/papercraft/reference-reef.jpg',
    ],
    guide: papercraftGuide,
  },
  ...GIF_FACTORY_TEMPLATES,
]
