import type { ImageModelModule } from '../types'
import type { ModelCapability } from '@/types/model'
import { doubaoSeedream50LiteModel } from './doubaoSeedream50Lite'
import { mossImageSftModel } from './mossImage'
import { minimaxH3ImageHighspeedModel, minimaxH3ImageModel } from './minimaxH3Image'

export { doubaoSeedream50LiteModel } from './doubaoSeedream50Lite'
export { mossImageSftModel } from './mossImage'
export { minimaxH3ImageHighspeedModel, minimaxH3ImageModel } from './minimaxH3Image'

// 顺序即默认优先级：列表首项是当前账号可用的默认图片模型。
export const imageModelModules: ImageModelModule[] = [
  minimaxH3ImageModel,
  minimaxH3ImageHighspeedModel,
  mossImageSftModel,
  doubaoSeedream50LiteModel,
]

/**
 * 账号路由里已经下线、调用必然 404 的模型。
 * 旧版本把它写进了 localStorage 的默认选中项，登录后必须主动迁移掉，
 * 否则「新建项目 → 生成图片」会一直失败。
 */
export const RETIRED_IMAGE_MODEL_IDS = ['doubao-seedream-5.0-lite']

export function isRetiredImageModel(model?: string | null) {
  if (!model) return false
  return RETIRED_IMAGE_MODEL_IDS.includes(model.toLowerCase())
}

/** 按模型 id 取请求参数模式；只有明确命中模型时才返回，避免猜错上游协议。 */
export function imageRequestModeForModel(
  model?: string | null,
): ModelCapability['imageRequestMode'] | undefined {
  if (!model) return undefined
  const target = model.toLowerCase()
  const hit = imageModelModules.find((item) => item.id.toLowerCase() === target)
  return hit?.capability.imageRequestMode
}
