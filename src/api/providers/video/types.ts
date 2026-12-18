import type { VideoGenerateRequest, VideoGenerateResponse } from '@/types/api'

export type VideoProviderName = 'vidu' | 'minimax' | 'minimax-h3' | 'kling' | 'kling-v4' | 'seedance' | 'happywan'


export interface VideoProviderAdapter {
  provider: VideoProviderName
  models: string[]
  buildRequestBody: (params: VideoGenerateRequest) => Record<string, unknown>
  getEndpoint: (body: Record<string, unknown>) => string
  buildFallbackBodies?: (body: Record<string, unknown>) => Record<string, unknown>[]
  normalizeResponse?: (data: any, providerCreateEndpoint?: string) => VideoGenerateResponse
  statusEndpoints?: (taskId: string) => string[]
}
