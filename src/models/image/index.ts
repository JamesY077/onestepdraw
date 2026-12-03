import type { ImageModelModule } from '../types'
import type { ModelCapability } from '@/types/model'
import { doubaoSeedream50LiteModel } from './doubaoSeedream50Lite'
import { mossImageSftModel } from './mossImage'
import { minimaxH3ImageHighspeedModel, minimaxH3ImageModel } from './minimaxH3Image'

export { doubaoSeedream50LiteModel } from './doubaoSeedream50Lite'
export { mossImageSftModel } from './mossImage'
export { minimaxH3ImageHighspeedModel, minimaxH3ImageModel } from './minimaxH3Image'

export const imageModelModules: ImageModelModule[] = [
  doubaoSeedream50LiteModel,
  minimaxH3ImageModel,
  minimaxH3ImageHighspeedModel,
  mossImageSftModel,
]

/** 按模型 id 取请求参数模式；只有明确命中模型时才返回，避免猜错上游协议。 */
export function imageRequestModeForModel(
  model?: string | null,
): ModelCapability['imageRequestMode'] | undefined {
  if (!model) return undefined
  const target = model.toLowerCase()
  const hit = imageModelModules.find((item) => item.id.toLowerCase() === target)
  return hit?.capability.imageRequestMode
}
