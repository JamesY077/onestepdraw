import type { ImageGenerateRequest } from '@/types/api'
import type { ImageProviderAdapter } from './types'
import { imageModelModules, minimaxH3ImageModel } from '@/models/image'

export const imageProviders: ImageProviderAdapter[] = imageModelModules.map((model) => model.adapter)

/**
 * 按模型 id 选适配器。
 * 未命中时用当前默认模型（MiniMax H3 Image）的协议兜底，
 * 而不是回落到已经下线的 Doubao Seedream——那样只会把请求打到错误协议上。
 */
export function getImageProvider(params: ImageGenerateRequest): ImageProviderAdapter {
  const model = params.model?.toLowerCase()
  return imageProviders.find((provider) => model && provider.models.some((candidate) => candidate.toLowerCase() === model)) || minimaxH3ImageModel.adapter
}
