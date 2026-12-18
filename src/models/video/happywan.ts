import { createHappyWanProvider } from '@/api/providers/video/happywanShared'
import type { VideoModelModule } from '../types'
import { createModelExample } from '../types'

/**
 * HappyWan：AI Ping 多模态视频生成模型。
 * - 走 /multimodal/happywan/videos/video-synthesis，input.media[] 素材协议。
 * - 支持文生视频、首/尾帧图生视频、多模态参考、视频编辑与视频延长。
 * - 分辨率 1080P / 720P / 480P；时长 -1（智能时长）或 2-45 秒；支持 7 种画幅。
 */
export const happywanModel: VideoModelModule = {
  id: 'HappyWan',
  displayName: 'HappyWan',
  capability: {
    mediaType: 'video',
    inputs: ['text', 'image', 'video', 'audio'],
    localUploadInputs: ['image', 'video', 'audio'],
    availabilityNote: 'supports-multimodal-upload',
    videoRequestMode: 'happywan',
    videoDurations: [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 45],
    supportsSmartVideoDuration: true,
    videoResolutions: ['1080P', '720P', '480P'],
  },
  adapter: createHappyWanProvider('HappyWan'),
  example: createModelExample({
    title: 'HappyWan 视频生成示例',
    description: '使用 HappyWan 生成视频，支持首尾帧、多模态参考、视频编辑与视频延长。',
    request: {
      model: 'HappyWan',
      prompt: '一只橘猫安静地趴在窗台上晒太阳，微风吹动白色纱帘，柔和自然光。',
      duration: 5,
      aspect_ratio: '16:9',
      resolution: '1080P',
      audio: true,
    },
    code: `import { generateVideo } from '@/api/stepframe'

await generateVideo({
  model: 'HappyWan',
  prompt: '一只橘猫安静地趴在窗台上晒太阳，微风吹动白色纱帘，柔和自然光。',
  duration: 5,
  aspect_ratio: '16:9',
  resolution: '1080P',
  audio: true,
})`,
  }),
}

/** HappyWan-Prime：HappyWan 的高质量档位，接口协议与参数完全一致。 */
export const happywanPrimeModel: VideoModelModule = {
  id: 'HappyWan-Prime',
  displayName: 'HappyWan Prime',
  capability: {
    mediaType: 'video',
    inputs: ['text', 'image', 'video', 'audio'],
    localUploadInputs: ['image', 'video', 'audio'],
    availabilityNote: 'supports-multimodal-upload',
    videoRequestMode: 'happywan',
    videoDurations: [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 45],
    supportsSmartVideoDuration: true,
    videoResolutions: ['1080P', '720P', '480P'],
  },
  adapter: createHappyWanProvider('HappyWan-Prime'),
  example: createModelExample({
    title: 'HappyWan-Prime 视频生成示例',
    description: '使用 HappyWan-Prime 生成高质量视频，支持首尾帧、多模态参考、视频编辑与视频延长。',
    request: {
      model: 'HappyWan-Prime',
      prompt: '镜头缓慢推近，雨夜霓虹街头，人物侧脸回望，浅景深，电影级调色。',
      duration: 5,
      aspect_ratio: '16:9',
      resolution: '1080P',
      audio: true,
    },
    code: `import { generateVideo } from '@/api/stepframe'

await generateVideo({
  model: 'HappyWan-Prime',
  prompt: '镜头缓慢推近，雨夜霓虹街头，人物侧脸回望，浅景深，电影级调色。',
  duration: 5,
  aspect_ratio: '16:9',
  resolution: '1080P',
  audio: true,
})`,
  }),
}
