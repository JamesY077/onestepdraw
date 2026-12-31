import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { createServer } from 'vite'
import { createPinia, setActivePinia } from 'pinia'

const values = new Map()
const storage = {
  getItem: (key) => values.get(key) || null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
  clear: () => values.clear(),
}
globalThis.localStorage = storage
globalThis.sessionStorage = storage
// editProjectStore 删除项目时需要同步归档/还原 agent 对话，间接引入 router；Node 回归给最小浏览器壳。
globalThis.window = {
  history: { state: null, pushState: () => {}, replaceState: () => {}, go: () => {} },
  location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/', search: '', hash: '' },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: globalThis.setTimeout,
  clearTimeout: globalThis.clearTimeout,
}
globalThis.location = globalThis.window.location
globalThis.history = globalThis.window.history
globalThis.document = {
  documentElement: { classList: { contains: () => false } },
  querySelector: () => null,
  addEventListener: () => {},
  removeEventListener: () => {},
}

const server = await createServer({
  server: { middlewareMode: true, watch: null },
  appType: 'custom',
  logLevel: 'error',
})

try {
  const revision = await server.ssrLoadModule('/src/features/agent/clipRevision.ts')
  const routing = await server.ssrLoadModule('/src/features/agent/conversationRouting.ts')
  const engineIntent = await server.ssrLoadModule('/src/features/agent/engineIntent.ts')
  const productionModule = await server.ssrLoadModule('/src/features/agent/production.ts')
  const promptModule = await server.ssrLoadModule('/src/features/agent/prompt.ts')
  const createSkillModule = await server.ssrLoadModule('/src/features/agent/createSkill.ts')
  const toolDefinitionsModule = await server.ssrLoadModule('/src/features/agent/toolDefinitions.ts')
  const { buildImageParams, buildVideoParams } = await server.ssrLoadModule('/src/features/generate/buildParams.ts')
  const { aspectRatioToDimensions } = await server.ssrLoadModule('/src/features/generate/aspectRatio.ts')
  const {
    getDefaultVideoDuration,
    getDefaultVideoResolution,
    getModelCapability,
    getSupportedAspectRatios,
    getSupportedVideoDurations,
    getSupportedVideoResolutions,
    PREFERRED_DEFAULT_MODEL_IDS,
  } = await server.ssrLoadModule('/src/types/model.ts')
  const {
    HAPPYWAN_TASKS_ENDPOINT,
    HAPPYWAN_QUERY_TASKS_ENDPOINT,
    buildHappyWanMedia,
    buildHappyWanRequestBody,
    normalizeHappyWanResponse,
    normalizeHappyWanStatusResponse,
    createHappyWanProvider,
  } = await server.ssrLoadModule('/src/api/providers/video/happywanShared.ts')
  const {
    AGENT_VIDEO_MODEL_CAPABILITIES,
    agentVideoDurationForClip,
    describeAgentVideoModelCapability,
    getPreferredAgentVideoModelId,
    normalizeAgentVideoAspectRatio,
    normalizeAgentVideoDuration,
    normalizeAgentVideoResolution,
    projectResolutionForAgentVideoModel,
    resolveAgentVideoModel,
    setPreferredAgentVideoModel,
  } = await server.ssrLoadModule('/src/features/agent/videoModel.ts')
  const { buildAgentGeneration, describeAgentGeneration } = await server.ssrLoadModule('/src/features/agent/tools.ts')
  const { normalizeStoryboardToolInput } = await server.ssrLoadModule('/src/features/agent/production.ts')
  const { resolveActualVideoDuration, resolveVideoPollTimeoutMs } = await server.ssrLoadModule('/src/features/generate/video.ts')
  const { ensureHappyWanVideoForModel } = await server.ssrLoadModule('/src/features/generate/upload.ts')
  const { buildSeedanceRequestBody } = await server.ssrLoadModule('/src/api/providers/video/seedanceShared.ts')
  const {
    buildMinimaxH3ImageRequestBody,
    getMinimaxH3ImageEndpoint,
  } = await server.ssrLoadModule('/src/api/providers/image/minimaxH3Shared.ts')
  const { getExpandTargetSize } = await server.ssrLoadModule('/src/features/generate/expand.ts')
  const { AGENT_IMAGE_MODEL } = await server.ssrLoadModule('/src/features/agent/tools.ts')
  const { getCloneDemoModel } = await server.ssrLoadModule('/src/features/voice/models.ts')
  const {
    BUILTIN_AGENT_NAME,
    BUILTIN_ENGINE_ID,
    useLocalAgentStore,
  } = await server.ssrLoadModule('/src/stores/localAgentStore.ts')

  setActivePinia(createPinia())
  const localAgentStore = useLocalAgentStore()
  localAgentStore.select(BUILTIN_ENGINE_ID)
  assert.equal(BUILTIN_AGENT_NAME, 'Stepframe Agent')
  assert.equal(localAgentStore.selectedLabel, BUILTIN_AGENT_NAME)
  assert.equal(localAgentStore.isLocalEngine, false)

  for (const model of ['MiniMax-Speech-2.8-hd', 'speech-2.8-hd', 'unknown-voice-model']) {
    assert.equal(getCloneDemoModel(model), 'MiniMax-Speech-2.8-hd')
  }

  assert.equal(PREFERRED_DEFAULT_MODEL_IDS.image[0], 'MiniMax-H3-Image')
  // 上游已下线 Seedream 5.0 Lite（404），默认必须落在 MiniMax-H3-Image。
  assert.equal(AGENT_IMAGE_MODEL, 'MiniMax-H3-Image')
  for (const model of ['MiniMax-H3-Image', 'MiniMax-H3-Image-Highspeed']) {
    const capability = getModelCapability(model)
    assert.deepEqual(capability?.imageResolutions, ['1K', '2K', '4K'])
    assert.deepEqual(capability?.inputs, ['text', 'image'])
    assert.deepEqual(capability?.localUploadInputs, ['image'])
    assert.equal(capability?.imageReferenceMode, 'multi')
    assert.equal(capability?.imageReferenceLimit, 16)
  }

  const base = {
    trackId: 'track-1',
    trackName: '轨道 1',
    trackKind: 'video',
    start: 2,
    duration: 6,
  }
  const image = { ...base, id: 'image-1', name: '原图', kind: 'image', url: 'https://img.local/original.png' }
  const video = { ...base, id: 'video-1', name: '原视频', kind: 'video', url: 'https://video.local/original.mp4' }
  const audio = { ...base, id: 'audio-1', name: '原音频', kind: 'audio', url: 'https://audio.local/original.mp3' }
  const animation = {
    ...base,
    id: 'animation-1',
    name: '标题动画',
    kind: 'animation',
    url: 'data:text/html,old',
    code: '<html><body>old</body></html>',
    codeLanguage: 'html',
  }

  assert.equal(revision.routeSelectedClips([image, video]), 'media')
  assert.equal(revision.routeSelectedClips([animation]), 'animation')
  assert.equal(revision.routeSelectedClips([image, animation]), 'mixed')
  assert.equal(revision.routeSelectedClips([audio]), 'audio')
  assert.equal(revision.routeSelectedClips([]), 'none')

  const motion = { ...animation, id: 'motion-1', name: '动效工程', kind: 'motion', motionId: 'motion_1' }
  assert.equal(revision.requestsWholeAnimationEdit('1.整个动画右上角的那些散点全部删除。\n2.动画中左上角的AIPING换成@素材1'), true)
  assert.equal(revision.requestsWholeAnimationEdit('全部的动画部分都不要放大了'), true)
  assert.equal(revision.requestsWholeAnimationEdit('只改选中的 S08，把这里居中'), false)
  assert.equal(revision.requestsWholeAnimationEdit('这个动画中左上角换成 Logo'), false, '“这个动画中”是单片段指代，不应升级成全局')
  const globalMotionPrompt = revision.buildMotionEditSystemPrompt([motion], 'builtin', { wholeAnimationScope: true })
  assert.match(globalMotionPrompt, /覆盖整个动画的修改要求/)
  assert.match(globalMotionPrompt, /全部动效工程/)
  // 全权限开放：任何模式、任何片段类型与混选都不再被宿主拒绝。
  assert.equal(revision.validateSelectedClipMode([image, video, audio], 'aigc'), null)
  assert.equal(revision.validateSelectedClipMode([motion, animation], 'animation'), null)
  assert.equal(revision.validateSelectedClipMode([motion], 'aigc'), null)
  assert.equal(revision.validateSelectedClipMode([image], 'animation'), null)
  assert.equal(revision.validateSelectedClipMode([motion], 'animation', { requestedAigcConversion: true }), null)
  assert.equal(revision.validateSelectedClipMode([motion], 'aigc', { requestedAigcConversion: true }), null)
  for (const engine of ['aigc', 'animation']) {
    assert.equal(revision.validateSelectedClipMode([image, motion], engine), null)
  }

  const attachmentImage = {
    id: 'attachment-image', kind: 'image', name: '上传原图.png', mime: 'image/png', size: 1,
    url: image.url, createdAt: Date.now(),
  }
  const attachmentVideo = {
    id: 'attachment-video', kind: 'video', name: '上传原视频.mp4', mime: 'video/mp4', size: 1,
    url: video.url, duration: 6, createdAt: Date.now(),
  }
  assert.equal(routing.routeConversationRequest({
    content: '把背景改成雨夜', attachments: [attachmentImage],
  }), 'attachment-media')
  assert.equal(routing.routeConversationRequest({
    content: '把原视频里的人物去掉', attachments: [attachmentVideo],
  }), 'attachment-media')
  assert.equal(routing.routeConversationRequest({
    content: '给我修改建议，不要修改', attachments: [attachmentImage],
  }), 'none')
  assert.equal(routing.routeConversationRequest({
    content: '参考这张图生成一个相似场景', attachments: [attachmentImage],
  }), 'none')
  assert.equal(routing.routeConversationRequest({
    content: '直接修改源码', clips: [animation], attachments: [attachmentImage],
  }), 'animation')
  assert.equal(routing.routeConversationRequest({
    content: '复刻 动效模板库，替换为我的 Logo 与品牌', attachments: [attachmentImage], creativeEngine: 'animation',
  }), 'agent', '动画模式的 Logo 必须进入 Agent/动效引擎，不得进入附件付费编辑')
  assert.equal(routing.routeConversationRequest({
    content: '把这张 Logo 的白色背景去掉', attachments: [attachmentImage], creativeEngine: 'aigc',
  }), 'attachment-media', 'AIGC 普通附件编辑保持原路线')

  const originalRequest = '保留人物，只把背景改成雨夜。'
  assert.equal(revision.selectedClipPrompt(originalRequest, image), originalRequest)
  assert.equal(
    revision.selectedClipPrompt(originalRequest, { ...image, note: '不要改变构图。' }),
    '不要改变构图。\n保留人物，只把背景改成雨夜。',
  )

  const imageReference = revision.mediaReferenceForClip(image)
  const videoReference = revision.mediaReferenceForClip(video)
  const imageParams = await buildImageParams(
    originalRequest,
    'Doubao-Seedream-5.0-lite',
    imageReference,
    '16:9',
    'seedream-5-lite',
    undefined,
    'multi',
  )
  assert.equal(imageParams.prompt, originalRequest)
  assert.deepEqual(imageParams.image, [image.url])

  for (const model of ['MiniMax-H3-Image', 'MiniMax-H3-Image-Highspeed']) {
    const params = await buildImageParams(
      '一只橘猫趴在窗台上晒太阳',
      model,
      null,
      '16:9',
      'minimax-h3',
    )
    assert.deepEqual(params, {
      prompt: '一只橘猫趴在窗台上晒太阳',
      model,
      size: '2720x1536',
      response_format: 'url',
    })
    assert.equal(getMinimaxH3ImageEndpoint(params), '/images/generations')

    const references = Array.from({ length: 16 }, (_, index) => ({
      ...imageReference,
      name: `参考图${index + 1}.png`,
      refLabel: `图片${index + 1}`,
      url: `https://img.local/reference-${index + 1}.png`,
    }))
    const editParams = await buildImageParams(
      '把 @图片1 的橘猫放进 @图片2 的房间，保留 @图片16 的光线',
      model,
      references,
      '16:9',
      'minimax-h3',
      undefined,
      'multi',
      '4K',
    )
    assert.equal(editParams.image.length, 16)
    assert.equal(getMinimaxH3ImageEndpoint(editParams), '/images/edits')
    const editBody = buildMinimaxH3ImageRequestBody(editParams, model)
    assert.equal(editBody.image, undefined)
    assert.equal(editBody.images.length, 16)
    assert.deepEqual(editBody.images[0], { image_url: references[0].url })
    assert.deepEqual(editBody.images[15], { image_url: references[15].url })
    assert.equal(editBody.size, '5472x3072')
    assert.throws(
      () => buildMinimaxH3ImageRequestBody({
        ...editParams,
        image: Array.from({ length: 17 }, (_, index) => `https://img.local/${index}.png`),
      }, model),
      /最多支持 16 张/,
    )
  }
  const portraitParams = await buildImageParams(
    '竖版海报', 'MiniMax-H3-Image-Highspeed', null, '9:16', 'minimax-h3',
  )
  assert.equal(portraitParams.size, '1536x2720')

  const minimax4KSizes = {
    '21:9': '6272x2688',
    '16:9': '5472x3072',
    '3:2': '5024x3360',
    '4:3': '4736x3552',
    '1:1': '4096x4096',
    '3:4': '3552x4736',
    '2:3': '3360x5024',
    '9:16': '3072x5472',
  }
  for (const [ratio, size] of Object.entries(minimax4KSizes)) {
    const params = await buildImageParams(
      '原生 4K 细节测试', 'MiniMax-H3-Image', imageReference, ratio, 'minimax-h3', undefined, undefined, '4K',
    )
    assert.equal(params.size, size)
    assert.equal(params.image, image.url)
    assert.equal(params.response_format, 'url')
    const { width, height } = aspectRatioToDimensions(ratio, 'minimax-h3', '4K')
    assert.equal(`${width}x${height}`, size)
    assert.ok(width * height >= 16000000 && width * height <= 20000000)
  }
  const minimax1KParams = await buildImageParams(
    '快速草稿', 'MiniMax-H3-Image-Highspeed', null, '1:1', 'minimax-h3', undefined, undefined, '1K',
  )
  assert.equal(minimax1KParams.size, '1024x1024')
  assert.deepEqual(getExpandTargetSize('16:9', 'minimax-h3', '4K'), {
    width: 5472,
    height: 3072,
    size: '5472x3072',
  })
  assert.deepEqual(getExpandTargetSize('16:9'), {
    width: 2720,
    height: 1536,
    size: '2720x1536',
  })

  // 不传模式时按模型能力解析：默认模型走 MiniMax 协议，不能串到 Seedream。
  const defaultModelParams = await buildImageParams(
    '默认模型回归', PREFERRED_DEFAULT_MODEL_IDS.image[0], imageReference, '1:1', undefined, undefined, 'multi',
  )
  assert.equal(defaultModelParams.size, '2048x2048')
  assert.equal(defaultModelParams.response_format, 'url')
  assert.equal(defaultModelParams.output_format, undefined)
  assert.deepEqual(defaultModelParams.image, [image.url])

  // 显式指定 Seedream 时仍按它自己的协议构建（保留历史项目兼容）。
  const seedreamParams = await buildImageParams(
    'Seedream 兼容回归', 'Doubao-Seedream-5.0-lite', imageReference, '1:1', 'seedream-5-lite', undefined, 'multi', '4K',
  )
  assert.equal(seedreamParams.size, '2048x2048')
  assert.deepEqual(seedreamParams.image, [image.url])

  const seedanceResolutionCases = [
    { model: 'Doubao-Seedance-2.0', options: ['480p', '720p', '1080p', '4k'], selected: '4k' },
    { model: 'Doubao-Seedance-2.5', options: ['480p', '720p', '1080p', '4k'], selected: '1080p' },
    { model: 'Doubao-Seedance-2.0-fast', options: ['480p', '720p'], selected: '480p' },
    { model: 'Doubao-Seedance-2.0-mini', options: ['480p', '720p'], selected: '720p' },
  ]
  for (const { model, options, selected } of seedanceResolutionCases) {
    assert.deepEqual(getModelCapability(model)?.videoResolutions, options)
    assert.equal(getDefaultVideoResolution(model), '720p')
    const params = await buildVideoParams(
      '一朵云缓缓掠过雪山', model, null, '16:9', 5, 'seedance-2', 'off', selected, 'text2video',
    )
    assert.equal(params.resolution, selected)
    assert.equal(params.aspect_ratio, '16:9')
    const body = buildSeedanceRequestBody(params, model)
    assert.equal(body.resolution, selected)
    assert.equal(body.ratio, '16:9')
  }

  // 未传档位时保持 Seedance 官方默认 720p；Fast / Mini 不错误下发高分辨率。
  const seedanceDefaultParams = await buildVideoParams(
    '默认分辨率回归', 'Doubao-Seedance-2.0', null, '16:9', 5, 'seedance-2', 'off', null, 'text2video',
  )
  assert.equal(buildSeedanceRequestBody(seedanceDefaultParams, 'Doubao-Seedance-2.0').resolution, '720p')
  assert.equal(buildSeedanceRequestBody({
    ...seedanceDefaultParams,
    model: 'Doubao-Seedance-2.0-fast',
    resolution: '4k',
  }, 'Doubao-Seedance-2.0-fast').resolution, '720p')

  const videoParams = await buildVideoParams(
    originalRequest,
    'MiniMax-H3',
    videoReference,
    '16:9',
    6,
    'minimax-h3',
    'off',
    '768P',
    'editVideo',
  )
  assert.equal(videoParams.prompt, originalRequest)
  assert.deepEqual(videoParams.reference_videos, [video.url])
  assert.equal(videoParams.first_frame_image, undefined)
  assert.equal(videoParams.img_url, undefined)

  const generated = revision.createMediaRevisionGeneration(video, originalRequest, {
    aspectRatio: '16:9',
    resolution: '768P',
    expectedRevision: 7,
  })
  assert.equal(generated.intent, 'edit')
  assert.equal(generated.targetClipId, video.id)
  assert.equal(generated.targetSourceUrl, video.url)
  assert.equal(generated.targetRevision, 7)
  assert.equal(generated.prompt, originalRequest)

  const attachmentGeneration = routing.createAttachmentMediaGeneration(
    attachmentVideo,
    originalRequest,
    { aspectRatio: '16:9', resolution: '768P' },
  )
  assert.equal(attachmentGeneration.intent, 'edit')
  assert.equal(attachmentGeneration.targetClipId, undefined)
  assert.equal(attachmentGeneration.targetSourceUrl, attachmentVideo.url)
  assert.equal(attachmentGeneration.prompt, originalRequest)
  assert.equal(attachmentGeneration.duration, 6)
  assert.equal(
    routing.attachmentReferenceForGeneration([attachmentImage, attachmentVideo], 'video').url,
    attachmentVideo.url,
  )
  assert.equal(
    routing.attachmentReferenceForGeneration([attachmentImage, attachmentVideo], 'image').url,
    attachmentImage.url,
  )

  // HappyWan / HappyWan-Prime：模型能力、input.media[] 素材协议、参数锁定与状态归一化。
  for (const model of ['HappyWan', 'HappyWan-Prime']) {
    const capability = getModelCapability(model)
    assert.equal(capability?.videoRequestMode, 'happywan')
    assert.deepEqual(capability?.videoResolutions, ['1080P', '720P', '480P'])
    assert.deepEqual(capability?.inputs, ['text', 'image', 'video', 'audio'])
    assert.equal(getDefaultVideoResolution(model), '1080P')
    assert.equal(getDefaultVideoDuration(model), 5)
    assert.deepEqual(getSupportedVideoResolutions(model), ['1080P', '720P', '480P'])
    assert.equal(capability?.supportsSmartVideoDuration, true)
    const durationOptions = getSupportedVideoDurations(model) || []
    const durations = durationOptions.map((item) => item.value)
    assert.equal(durations[0], 2)
    assert.equal(durations.at(-2), 45)
    assert.equal(durations.at(-1), -1)
    assert.equal(durationOptions.at(-1)?.label, '智能时长')
    assert.deepEqual(getSupportedAspectRatios(model, 'text2video'), ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'])
    assert.deepEqual(getSupportedAspectRatios(model, 'editVideo'), ['adaptive'])
    assert.deepEqual(getSupportedAspectRatios(model, 'extendVideo'), ['adaptive'])
  }

  const hwImageFile = (url, purpose) => ({
    name: `${purpose || 'image'}.png`,
    type: 'image',
    url,
    size: 0,
    ...(purpose ? { purpose } : {}),
  })
  const hwVideoFile = (url, purpose = 'multimodal-video') => ({
    name: 'reference.mp4',
    type: 'video',
    url,
    size: 0,
    purpose,
  })
  const hwAudioFile = (url) => ({
    name: 'reference.mp3',
    type: 'audio',
    url,
    size: 0,
    purpose: 'multimodal-audio',
  })

  // 文生视频：默认参数与官方协议一致。
  const hwTextParams = await buildVideoParams(
    '一只橘猫安静地趴在窗台上晒太阳',
    'HappyWan',
    null,
    '16:9',
    5,
    'happywan',
    'off',
    '1080P',
    'text2video',
  )
  assert.deepEqual(buildHappyWanRequestBody(hwTextParams), {
    model: 'HappyWan',
    input: { prompt: '一只橘猫安静地趴在窗台上晒太阳' },
    parameters: {
      reference_task_type: 'auto',
      resolution: '1080P',
      ratio: '16:9',
      duration: 5,
      audio: true,
      watermark: false,
    },
  })

  // 图生 / 尾帧 / 首尾帧：purpose 标记与历史字段统一归到 first_frame / last_frame。
  const hwFirstParams = await buildVideoParams(
    '让画面动起来',
    'HappyWan',
    hwImageFile('https://img.local/first.png'),
    '16:9',
    6,
    'happywan',
    'off',
    '720P',
    'image2video',
  )
  assert.equal(hwFirstParams.first_frame_image, 'https://img.local/first.png')
  const hwFirstBody = buildHappyWanRequestBody(hwFirstParams)
  assert.deepEqual(hwFirstBody.input.media, [{ type: 'first_frame', url: 'https://img.local/first.png' }])
  assert.equal(hwFirstBody.parameters.resolution, '720P')
  assert.equal(hwFirstBody.parameters.duration, 6)

  const hwEndParams = await buildVideoParams(
    '视频如何走向这个结尾',
    'HappyWan',
    [{ ...hwImageFile('https://img.local/last.png'), purpose: 'end-frame' }],
    '9:16',
    8,
    'happywan',
    'off',
    '1080P',
    'endFrame2video',
  )
  assert.equal(hwEndParams.first_frame_image, undefined)
  assert.equal(hwEndParams.last_frame_image, 'https://img.local/last.png')
  assert.deepEqual(buildHappyWanRequestBody(hwEndParams).input.media, [
    { type: 'last_frame', url: 'https://img.local/last.png' },
  ])

  const hwStartEndParams = await buildVideoParams(
    '从清晨走到黄昏',
    'HappyWan',
    [
      hwImageFile('https://img.local/start.png', 'start-frame'),
      hwImageFile('https://img.local/end.png', 'end-frame'),
    ],
    '16:9',
    10,
    'happywan',
    'off',
    '1080P',
    'startEnd2video',
  )
  assert.deepEqual(buildHappyWanRequestBody(hwStartEndParams).input.media, [
    { type: 'first_frame', url: 'https://img.local/start.png' },
    { type: 'last_frame', url: 'https://img.local/end.png' },
  ])

  // 多模态参考：参考图 / 视频 / 音频按类型归类，顺序稳定。
  const hwRefParams = await buildVideoParams(
    '参考图片、视频与音频生成',
    'HappyWan-Prime',
    [
      hwImageFile('https://img.local/ref.png', 'multimodal-image'),
      hwVideoFile('https://vid.local/ref.mp4'),
      hwAudioFile('https://aud.local/ref.mp3'),
    ],
    '16:9',
    10,
    'happywan',
    'off',
    '480P',
    'multimodalReference2video',
  )
  assert.deepEqual(hwRefParams.reference_images, ['https://img.local/ref.png'])
  assert.deepEqual(hwRefParams.reference_videos, ['https://vid.local/ref.mp4'])
  assert.deepEqual(hwRefParams.reference_audios, ['https://aud.local/ref.mp3'])
  const hwRefBody = buildHappyWanRequestBody(hwRefParams)
  assert.equal(hwRefBody.model, 'HappyWan-Prime')
  assert.deepEqual(hwRefBody.input.media, [
    { type: 'reference_image', url: 'https://img.local/ref.png' },
    { type: 'reference_video', url: 'https://vid.local/ref.mp4' },
    { type: 'reference_audio', url: 'https://aud.local/ref.mp3' },
  ])
  assert.equal(hwRefBody.parameters.resolution, '480P')
  assert.equal(hwRefBody.parameters.ratio, '16:9')
  assert.equal(hwRefBody.parameters.duration, 10)

  // 智能时长：普通生成、图生与延长都原样透传 duration=-1（由模型按提示词决定，最长 45 秒）。
  const hwSmartParams = await buildVideoParams(
    '一只橘猫在窗台上伸懒腰，最后跳下窗台',
    'HappyWan',
    null,
    '16:9',
    -1,
    'happywan',
    'off',
    '1080P',
    'text2video',
  )
  assert.equal(hwSmartParams.duration, -1)
  assert.equal(buildHappyWanRequestBody(hwSmartParams).parameters.duration, -1)
  const hwSmartFirstParams = await buildVideoParams(
    '让画面动起来',
    'HappyWan-Prime',
    hwImageFile('https://img.local/smart-first.png'),
    'adaptive',
    -1,
    'happywan',
    'off',
    '1080P',
    'image2video',
  )
  assert.equal(hwSmartFirstParams.duration, -1)
  assert.equal(buildHappyWanRequestBody(hwSmartFirstParams).parameters.duration, -1)
  const hwSmartExtendParams = await buildVideoParams(
    '镜头继续向前推进',
    'HappyWan',
    [hwVideoFile('https://vid.local/smart-extend.mp4')],
    'adaptive',
    -1,
    'happywan',
    'off',
    '1080P',
    'extendVideo',
  )
  assert.equal(hwSmartExtendParams.duration, -1)
  assert.equal(buildHappyWanRequestBody(hwSmartExtendParams).parameters.duration, -1)

  // 编辑视频：可同时带参考图与参考视频，强制 adaptive / -1。
  const hwEditFiles = [
    hwVideoFile('https://vid.local/edit.mp4'),
    hwImageFile('https://img.local/edit-ref.png', 'multimodal-image'),
  ]
  const hwEditParams = await buildVideoParams(
    '把路人移除并换成晚霞',
    'HappyWan',
    hwEditFiles,
    '16:9',
    6,
    'happywan',
    'off',
    '1080P',
    'editVideo',
  )
  assert.equal(hwEditParams.reference_task_type, 'edit')
  assert.equal(hwEditParams.duration, -1)
  assert.equal(hwEditParams.aspect_ratio, 'adaptive')
  assert.equal(hwEditParams.ratio, 'adaptive')
  const hwEditBody = buildHappyWanRequestBody(hwEditParams)
  assert.equal(hwEditBody.parameters.reference_task_type, 'edit')
  assert.equal(hwEditBody.parameters.ratio, 'adaptive')
  assert.equal(hwEditBody.parameters.duration, -1)
  assert.deepEqual(hwEditBody.input.media, [
    { type: 'reference_image', url: 'https://img.local/edit-ref.png' },
    { type: 'reference_video', url: 'https://vid.local/edit.mp4' },
  ])

  // 延长视频：仅参考视频，强制 adaptive，可保留指定时长或 -1。
  const hwExtendParams = await buildVideoParams(
    '镜头继续向前推进',
    'HappyWan',
    [hwVideoFile('https://vid.local/extend.mp4')],
    '16:9',
    9,
    'happywan',
    'off',
    '1080P',
    'extendVideo',
  )
  assert.equal(hwExtendParams.reference_task_type, 'extend')
  assert.equal(hwExtendParams.ratio, 'adaptive')
  assert.equal(hwExtendParams.duration, 9)
  const hwExtendBody = buildHappyWanRequestBody(hwExtendParams)
  assert.equal(hwExtendBody.parameters.reference_task_type, 'extend')
  assert.equal(hwExtendBody.parameters.ratio, 'adaptive')
  assert.equal(hwExtendBody.parameters.duration, 9)
  assert.deepEqual(hwExtendBody.input.media, [
    { type: 'reference_video', url: 'https://vid.local/extend.mp4' },
  ])
  await assert.rejects(
    () => buildVideoParams('延长视频', 'HappyWan', [hwImageFile('https://img.local/only.png', 'multimodal-image')], '16:9', 5, 'happywan', 'off', '1080P', 'extendVideo'),
    /只支持上传参考视频/,
  )
  await assert.rejects(
    () => buildVideoParams('延长视频', 'HappyWan', [hwVideoFile('https://vid.local/extend.mp4'), hwImageFile('https://img.local/extra.png', 'multimodal-image')], '16:9', 5, 'happywan', 'off', '1080P', 'extendVideo'),
    /仅支持参考视频/,
  )

  // 共享协议层兜底校验：互斥、延长限制、空请求、透传参数与响应归一化。
  assert.throws(
    () => buildHappyWanMedia({ firstFrame: 'https://img.local/first.png', referenceImages: ['https://img.local/ref.png'] }),
    /不能与参考图/,
  )
  assert.throws(
    () => buildHappyWanMedia({ lastFrame: 'https://img.local/last.png', referenceAudios: ['https://aud.local/ref.mp3'] }),
    /不能与参考图/,
  )
  assert.throws(
    () => buildHappyWanRequestBody({ prompt: 'x', model: 'HappyWan', reference_task_type: 'extend' }),
    /只支持上传参考视频/,
  )
  assert.throws(
    () => buildHappyWanRequestBody({ prompt: 'x', model: 'HappyWan', reference_task_type: 'extend', reference_videos: ['https://vid.local/a.mp4'], reference_images: ['https://img.local/a.png'] }),
    /仅支持参考视频/,
  )
  assert.throws(() => buildHappyWanRequestBody({ model: 'HappyWan' }), /至少需要提示词/)
  const hwExtraBody = buildHappyWanRequestBody({
    prompt: '镜头缓慢推进',
    model: 'HappyWan-Prime',
    reference_task_type: 'reference',
    aspect_ratio: '21:9',
    resolution: '720P',
    duration: 12,
    audio: false,
    watermark: true,
    return_last_frame: true,
    output_format: 'mov',
  }, 'HappyWan')
  assert.deepEqual(hwExtraBody, {
    model: 'HappyWan-Prime',
    input: { prompt: '镜头缓慢推进' },
    parameters: {
      reference_task_type: 'reference',
      resolution: '720P',
      ratio: '21:9',
      duration: 12,
      audio: false,
      watermark: true,
      return_last_frame: true,
      output_format: 'mov',
    },
  })
  assert.equal(buildHappyWanRequestBody({ prompt: 'x' }, 'HappyWan-Prime').model, 'HappyWan-Prime')

  const hwCreated = normalizeHappyWanResponse({
    output: { task_id: 'hw_task_1', task_status: 'PENDING' },
    request_id: 'hw_req_1',
  }, 'HappyWan-Prime')
  assert.equal(hwCreated.id, 'hw_task_1')
  assert.equal(hwCreated.task_id, 'hw_task_1')
  assert.equal(hwCreated.status, 'pending')
  assert.equal(hwCreated.state, 'PENDING')
  assert.equal(hwCreated.provider, 'happywan')
  assert.equal(hwCreated.model, 'HappyWan-Prime')
  assert.equal(hwCreated.aiping_id, 'hw_req_1')
  assert.equal(hwCreated.object, 'video.generation')

  const hwSucceeded = normalizeHappyWanStatusResponse({
    model: 'HappyWan',
    output: {
      task_id: 'hw_task_1',
      task_status: 'SUCCEEDED',
      video_url: 'https://cdn.local/hw.mp4',
      last_frame_url: 'https://cdn.local/hw-last.png',
    },
    usage: { output_video_duration: 5 },
    request_id: 'hw_req_2',
  }, 'fallback_task')
  assert.equal(hwSucceeded.id, 'hw_task_1')
  assert.equal(hwSucceeded.task_id, 'hw_task_1')
  assert.equal(hwSucceeded.status, 'succeeded')
  assert.equal(hwSucceeded.state, 'SUCCEEDED')
  assert.equal(hwSucceeded.video_url, 'https://cdn.local/hw.mp4')
  assert.equal(hwSucceeded.last_frame_url, 'https://cdn.local/hw-last.png')
  assert.equal(hwSucceeded.provider, 'happywan')
  assert.equal(hwSucceeded.model, 'HappyWan')
  assert.equal(hwSucceeded.aiping_id, 'hw_req_2')
  assert.deepEqual(hwSucceeded.data, [{
    url: 'https://cdn.local/hw.mp4',
    thumbnail: 'https://cdn.local/hw-last.png',
    duration: 5,
  }])
  assert.equal(hwSucceeded.error, undefined)

  // 智能时长任务当上游暂未给出 usage 时不能把 -1 当作实际时长。
  const hwSmartPendingDuration = normalizeHappyWanStatusResponse({
    output: {
      task_id: 'hw_task_smart',
      task_status: 'SUCCEEDED',
      video_url: 'https://cdn.local/hw-smart.mp4',
      duration: -1,
    },
    usage: {},
  }, 'hw_task_smart')
  assert.equal(hwSmartPendingDuration.data?.[0]?.duration, 0)
  const hwSmartSucceeded = normalizeHappyWanStatusResponse({
    output: {
      task_id: 'hw_task_smart_2',
      task_status: 'SUCCEEDED',
      video_url: 'https://cdn.local/hw-smart-2.mp4',
    },
    usage: { output_video_duration: 7 },
  }, 'hw_task_smart_2')
  assert.equal(hwSmartSucceeded.data?.[0]?.duration, 7)

  const hwFailed = normalizeHappyWanStatusResponse({
    output: { task_id: 'hw_task_2', task_status: 'FAILED', code: 'InvalidParameter', message: 'duration out of range' },
  }, 'hw_task_2')
  assert.equal(hwFailed.status, 'failed')
  assert.equal(hwFailed.error, 'InvalidParameter: duration out of range')
  assert.equal(normalizeHappyWanStatusResponse({ output: { task_id: 'hw_task_3', task_status: 'CANCELED' } }, 'hw_task_3').status, 'cancelled')
  assert.equal(normalizeHappyWanStatusResponse({ output: { task_id: 'hw_task_4', task_status: 'RUNNING' } }, 'hw_task_4').status, 'running')
  assert.equal(normalizeHappyWanStatusResponse({ output: { task_id: 'hw_task_5', task_status: 'UNKNOWN' } }, 'hw_task_5').status, 'unknown')

  const hwProvider = createHappyWanProvider('HappyWan-Prime')
  assert.equal(hwProvider.provider, 'happywan')
  assert.deepEqual(hwProvider.models, ['HappyWan-Prime'])
  assert.equal(hwProvider.getEndpoint({}), HAPPYWAN_TASKS_ENDPOINT)
  assert.equal(hwProvider.buildRequestBody({ prompt: 'x', model: 'HappyWan-Prime' }).model, 'HappyWan-Prime')
  assert.equal(hwProvider.normalizeResponse({ output: { task_id: 'adapter_task', task_status: 'RUNNING' } })?.provider, 'happywan')

  // 上传校验：HappyWan 视频素材仅接受视频 dataURI / 公网地址，且受 50MB 限制。
  assert.equal(await ensureHappyWanVideoForModel('https://vid.local/remote.mp4'), 'https://vid.local/remote.mp4')
  assert.equal(await ensureHappyWanVideoForModel('data:video/mp4;base64,AAAA'), 'data:video/mp4;base64,AAAA')
  await assert.rejects(
    () => ensureHappyWanVideoForModel('data:text/plain;base64,AAAA'),
    (error) => error?.code === 'VIDEO_INVALID',
  )

  // 前端主链路：generateVideo / 状态查询走 HappyWan 专用端点与协议。
  const { saveApiAuth, clearApiAuth } = await server.ssrLoadModule('/src/api/config.ts')
  const hwRequests = []
  let rejectCreate = false
  const upstream = createHttpServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const url = req.url
    const raw = Buffer.concat(chunks).toString()
    hwRequests.push({ method: req.method.toLowerCase(), url, body: raw && JSON.parse(raw) })
    res.setHeader('Content-Type', 'application/json')
    if (req.headers.authorization !== 'Bearer mock-key') {
      res.writeHead(401).end('{}')
    } else if (url === HAPPYWAN_TASKS_ENDPOINT && req.method === 'POST') {
      if (rejectCreate) res.writeHead(400).end(JSON.stringify({ message: 'invalid resolution value' }))
      else res.end(JSON.stringify({ output: { task_id: 'hw_task_1', task_status: 'PENDING' } }))
    } else if (url === `${HAPPYWAN_QUERY_TASKS_ENDPOINT}/hw_task_1` && req.method === 'GET') {
      res.end(JSON.stringify({
        model: 'HappyWan-Prime',
        output: {
          task_id: 'hw_task_1',
          task_status: 'SUCCEEDED',
          video_url: 'https://cdn.local/hw.mp4',
          last_frame_url: 'https://cdn.local/hw-last.png',
        },
      }))
    } else {
      res.writeHead(404).end('{}')
    }
  })
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve))
  try {
    saveApiAuth('mock-key', `http://127.0.0.1:${upstream.address().port}`)
    const { generateVideo, getVideoStatusWithProvider } = await server.ssrLoadModule('/src/api/stepframe.ts')
    const hwRequestParams = await buildVideoParams(
      '参考图片和视频生成',
      'HappyWan-Prime',
      [
        hwImageFile('https://img.local/ref.png', 'multimodal-image'),
        hwVideoFile('https://vid.local/ref.mp4'),
      ],
      '4:3',
      8,
      'happywan',
      'off',
      '720P',
      'multimodalReference2video',
    )
    const hwTask = await generateVideo(hwRequestParams)
    assert.equal(hwTask.id, 'hw_task_1')
    assert.equal(hwTask.status, 'pending')
    assert.equal(hwTask.provider, 'happywan')
    assert.equal(hwRequests.at(-1).method, 'post')
    assert.equal(hwRequests.at(-1).url, HAPPYWAN_TASKS_ENDPOINT)
    assert.deepEqual(hwRequests.at(-1).body, {
      model: 'HappyWan-Prime',
      input: {
        prompt: '参考图片和视频生成',
        media: [
          { type: 'reference_image', url: 'https://img.local/ref.png' },
          { type: 'reference_video', url: 'https://vid.local/ref.mp4' },
        ],
      },
      parameters: {
        reference_task_type: 'auto',
        resolution: '720P',
        ratio: '4:3',
        duration: 8,
        audio: true,
        watermark: false,
      },
    })
    const hwStatus = await getVideoStatusWithProvider('hw_task_1', 'happywan')
    assert.equal(hwRequests.at(-1).method, 'get')
    assert.equal(hwRequests.at(-1).url, `${HAPPYWAN_QUERY_TASKS_ENDPOINT}/hw_task_1`)
    assert.equal(hwStatus.status, 'succeeded')
    assert.equal(hwStatus.video_url, 'https://cdn.local/hw.mp4')
    assert.equal(hwStatus.last_frame_url, 'https://cdn.local/hw-last.png')
    assert.equal(hwStatus.data?.[0]?.thumbnail, 'https://cdn.local/hw-last.png')
    assert.equal(hwStatus.provider, 'happywan')

    rejectCreate = true
    await assert.rejects(() => generateVideo(hwRequestParams), /仅支持 1080P、720P、480P/)
  } finally {
    clearApiAuth()
    await new Promise(resolve => upstream.close(resolve))
  }

  // 轮询预算：HappyWan 至少 15 分钟，长视频按 45 秒/秒放大，上限 45 分钟。
  assert.equal(resolveVideoPollTimeoutMs({ provider: 'happywan', duration: 5 }), 15 * 60_000)
  assert.equal(resolveVideoPollTimeoutMs({ provider: 'happywan', duration: 30 }), 30 * 45_000)
  assert.equal(resolveVideoPollTimeoutMs({ provider: 'happywan', duration: -1 }), 45 * 45_000)
  assert.equal(resolveVideoPollTimeoutMs({ provider: 'happywan', duration: -1, hasReferenceMedia: true }), 45 * 45_000)
  assert.equal(resolveVideoPollTimeoutMs({ provider: 'happywan', duration: 100 }), 45 * 60_000)
  assert.equal(resolveActualVideoDuration({ seconds: 7 }), 7)
  assert.equal(resolveActualVideoDuration({ data: [{ url: 'x', duration: 9 }] }), 9)
  assert.equal(resolveActualVideoDuration({ seconds: -1, data: [{ url: 'x', duration: -1 }] }), undefined)
  assert.equal(resolveActualVideoDuration({ data: [{ url: 'x', duration: 0 }] }), undefined)
  assert.equal(resolveActualVideoDuration({ seconds: -1, data: [{ url: 'x', duration: 8.5 }] }), 8.5)
  assert.equal(resolveActualVideoDuration(null), undefined)

  // Agent 视频模型能力：默认 HappyWan；HappyWan-Prime / MiniMax-H3 仍可显式指定并各自归一化。
  assert.equal(resolveAgentVideoModel().model, 'HappyWan')
  assert.equal(resolveAgentVideoModel('happywan-prime').model, 'HappyWan-Prime')
  assert.equal(resolveAgentVideoModel('HappyWan').provider, 'happywan')
  assert.equal(resolveAgentVideoModel('HappyWan').requestMode, 'happywan')
  assert.equal(resolveAgentVideoModel('MiniMax-H3').provider, 'minimax-h3')
  assert.equal(AGENT_VIDEO_MODEL_CAPABILITIES['HappyWan-Prime'].defaultResolution, '1080P')
  assert.equal(AGENT_VIDEO_MODEL_CAPABILITIES['HappyWan'].supportsSmartVideoDuration, true)
  assert.equal(AGENT_VIDEO_MODEL_CAPABILITIES['HappyWan-Prime'].supportsSmartVideoDuration, true)
  assert.equal(AGENT_VIDEO_MODEL_CAPABILITIES['MiniMax-H3'].supportsSmartVideoDuration, false)
  assert.match(describeAgentVideoModelCapability(resolveAgentVideoModel('HappyWan')), /智能时长/)
  assert.doesNotMatch(describeAgentVideoModelCapability(resolveAgentVideoModel('MiniMax-H3')), /智能时长/)
  assert.equal(normalizeAgentVideoResolution('4K', resolveAgentVideoModel('HappyWan')), '1080P')
  assert.equal(normalizeAgentVideoResolution('4K', resolveAgentVideoModel()), '1080P')
  assert.equal(normalizeAgentVideoResolution('4K', resolveAgentVideoModel('MiniMax-H3')), '2K')
  assert.equal(normalizeAgentVideoResolution('480', resolveAgentVideoModel('HappyWan')), '480P')
  assert.equal(normalizeAgentVideoResolution('720P', resolveAgentVideoModel()), '720P')
  assert.equal(normalizeAgentVideoResolution('720P', resolveAgentVideoModel('MiniMax-H3')), '768P')
  assert.equal(normalizeAgentVideoDuration(45, resolveAgentVideoModel('HappyWan')), 45)
  assert.equal(normalizeAgentVideoDuration(1, resolveAgentVideoModel('HappyWan')), 2)
  assert.equal(normalizeAgentVideoDuration(45, resolveAgentVideoModel()), 45)
  assert.equal(normalizeAgentVideoDuration(45, resolveAgentVideoModel('MiniMax-H3')), 15)
  assert.equal(normalizeAgentVideoDuration(-1, resolveAgentVideoModel('HappyWan')), -1)
  assert.equal(normalizeAgentVideoDuration('-1', resolveAgentVideoModel('HappyWan-Prime')), -1)
  assert.equal(normalizeAgentVideoDuration(-1, resolveAgentVideoModel('MiniMax-H3')), 4)
  assert.equal(normalizeAgentVideoAspectRatio('4:3', resolveAgentVideoModel('HappyWan')), '4:3')
  assert.equal(normalizeAgentVideoAspectRatio('adaptive', resolveAgentVideoModel('HappyWan-Prime')), 'adaptive')
  assert.equal(normalizeAgentVideoAspectRatio('4:3', resolveAgentVideoModel()), '4:3')
  assert.equal(normalizeAgentVideoAspectRatio('4:3', resolveAgentVideoModel('MiniMax-H3')), '16:9')
  assert.equal(projectResolutionForAgentVideoModel('4K', resolveAgentVideoModel('HappyWan')), '1080P')
  assert.equal(projectResolutionForAgentVideoModel('720P', resolveAgentVideoModel('HappyWan')), '720P')
  assert.equal(projectResolutionForAgentVideoModel('4K', resolveAgentVideoModel()), '1080P')
  assert.equal(projectResolutionForAgentVideoModel('4K', resolveAgentVideoModel('MiniMax-H3')), '2K')
  assert.equal(agentVideoDurationForClip(20, resolveAgentVideoModel('HappyWan')), 20)
  assert.equal(agentVideoDurationForClip(20, resolveAgentVideoModel()), 20)
  assert.equal(agentVideoDurationForClip(20, resolveAgentVideoModel('MiniMax-H3')), 15)
  assert.equal(agentVideoDurationForClip(-1, resolveAgentVideoModel('HappyWan')), 5)

  const hwAgentGeneration = buildAgentGeneration({
    name: 'generate_video',
    args: {
      prompt: '镜头缓慢推近，雨夜霓虹街头',
      model: 'HappyWan-Prime',
      resolution: '4K',
      duration: 30,
      aspect_ratio: '4:3',
    },
  })
  assert.equal(hwAgentGeneration?.model, 'HappyWan-Prime')
  assert.equal(hwAgentGeneration?.modelLabel, 'HappyWan Prime')
  assert.equal(hwAgentGeneration?.resolution, '1080P')
  assert.equal(hwAgentGeneration?.duration, 30)
  assert.equal(hwAgentGeneration?.aspectRatio, '4:3')
  const defaultAgentGeneration = buildAgentGeneration({
    name: 'generate_video',
    args: { prompt: '默认模型走 HappyWan', duration: 5, aspect_ratio: '16:9' },
  })
  assert.equal(defaultAgentGeneration?.model, 'HappyWan')
  assert.equal(defaultAgentGeneration?.resolution, '1080P')
  assert.equal(defaultAgentGeneration?.duration, 5)
  const miniMaxAgentGeneration = buildAgentGeneration({
    name: 'generate_video',
    args: { prompt: '显式指定 MiniMax-H3', model: 'MiniMax-H3', duration: 5, aspect_ratio: '16:9' },
  })
  assert.equal(miniMaxAgentGeneration?.model, 'MiniMax-H3')
  assert.equal(miniMaxAgentGeneration?.resolution, '768P')
  assert.equal(miniMaxAgentGeneration?.duration, 5)
  const smartAgentGeneration = buildAgentGeneration({
    name: 'generate_video',
    args: { prompt: '让模型自己决定时长', model: 'HappyWan-Prime', duration: -1, aspect_ratio: '16:9' },
  })
  assert.equal(smartAgentGeneration?.duration, -1)
  assert.match(describeAgentGeneration(smartAgentGeneration), /智能时长/)
  assert.doesNotMatch(describeAgentGeneration(smartAgentGeneration), /-1s/)
  const smartMiniMaxGeneration = buildAgentGeneration({
    name: 'generate_video',
    args: { prompt: 'MiniMax 不支持智能时长', model: 'MiniMax-H3', duration: -1, aspect_ratio: '16:9' },
  })
  assert.equal(smartMiniMaxGeneration?.duration, 4)

  const hwStoryboardInput = normalizeStoryboardToolInput({
    title: 'HappyWan 分镜',
    brief: '用 HappyWan-Prime 生成一支 20 秒短片',
    continuity: '同一角色与场景',
    aspect_ratio: '16:9',
    resolution: '720P',
    model: 'HappyWan-Prime',
    delivery: 'full',
    shots: [{ id: 'S01', prompt: '首镜', duration: 20 }],
  })
  assert.equal(hwStoryboardInput.videoModel, 'HappyWan-Prime')
  assert.equal(hwStoryboardInput.resolution, '720P')
  assert.equal(hwStoryboardInput.shots[0].duration, 20)
  const defaultStoryboardInput = normalizeStoryboardToolInput({
    title: '默认分镜',
    brief: '默认 MiniMax-H3',
    continuity: '同一角色与场景',
    aspect_ratio: '16:9',
    resolution: '2K',
    delivery: 'full',
    shots: [{ id: 'S01', prompt: '首镜', duration: 4 }],
  })
  assert.equal(defaultStoryboardInput.videoModel, 'HappyWan')
  const explicitMiniMaxStoryboardInput = normalizeStoryboardToolInput({
    title: '显式 MiniMax 分镜',
    brief: '显式 MiniMax-H3',
    continuity: '同一角色与场景',
    aspect_ratio: '16:9',
    resolution: '2K',
    model: 'MiniMax-H3',
    delivery: 'full',
    shots: [{ id: 'S01', prompt: '首镜', duration: 4 }],
  })
  assert.equal(explicitMiniMaxStoryboardInput.videoModel, 'MiniMax-H3')
  assert.equal(explicitMiniMaxStoryboardInput.shots[0].duration, 4)

  const hwRevisionGeneration = revision.createMediaRevisionGeneration({
    id: 'clip_hw',
    kind: 'video',
    name: '镜头',
    url: 'https://vid.local/hw.mp4',
    duration: 20,
  }, '把画面改成夜景', { aspectRatio: '16:9', resolution: '4K' }, undefined, { model: 'HappyWan' })
  assert.equal(hwRevisionGeneration.model, 'HappyWan')
  assert.equal(hwRevisionGeneration.modelLabel, 'HappyWan')
  assert.equal(hwRevisionGeneration.resolution, '1080P')
  assert.equal(hwRevisionGeneration.duration, 20)
  const defaultRevisionGeneration = revision.createMediaRevisionGeneration({
    id: 'clip_mm',
    kind: 'video',
    name: '镜头',
    url: 'https://vid.local/mm.mp4',
    duration: 20,
  }, '把画面改成夜景', { aspectRatio: '16:9', resolution: '4K' })
  assert.equal(defaultRevisionGeneration.model, 'HappyWan')
  assert.equal(defaultRevisionGeneration.resolution, '1080P')
  assert.equal(defaultRevisionGeneration.duration, 20)
  const miniMaxRevisionGeneration = revision.createMediaRevisionGeneration({
    id: 'clip_mm',
    kind: 'video',
    name: '镜头',
    url: 'https://vid.local/mm.mp4',
    duration: 20,
  }, '把画面改成夜景', { aspectRatio: '16:9', resolution: '4K' }, undefined, { model: 'MiniMax-H3' })
  assert.equal(miniMaxRevisionGeneration.model, 'MiniMax-H3')
  assert.equal(miniMaxRevisionGeneration.resolution, '2K')
  assert.equal(miniMaxRevisionGeneration.duration, 15)

  // 本机 CLI 脚本：直接导入纯函数验证 HappyWan 请求体、状态解析与参数冲突拦截。
  const generateCli = await import('./onestep-generate.mjs')
  const dataUri = 'data:image/png;base64,AAAA'
  const { options: mediaOptions } = generateCli.parseArgs([
    'video', '--prompt', 'Cat, sunlight, breeze', '--reference_image', dataUri,
    '--reference_image', 'a.png,b.png',
  ])
  assert.equal(generateCli.optionValue(mediaOptions, 'prompt'), 'Cat, sunlight, breeze')
  assert.deepEqual(generateCli.optionValues(mediaOptions, 'reference_image'), [dataUri, 'a.png', 'b.png'])
  const parsedCliArgs = generateCli.parseArgs([
    'video',
    '--model', 'HappyWan',
    '--reference_image', 'https://img.local/a.png',
    '--reference_image', 'https://img.local/b.png',
    '--audio', 'false',
    '--prompt', '镜头描述',
  ])
  assert.equal(parsedCliArgs.kind, 'video')
  assert.deepEqual(generateCli.optionValues(parsedCliArgs.options, 'reference_image'), ['https://img.local/a.png', 'https://img.local/b.png'])
  assert.equal(generateCli.optionValue(parsedCliArgs.options, 'audio'), 'false')
  assert.equal(generateCli.optionValue(parsedCliArgs.options, 'prompt'), '镜头描述')
  assert.equal(generateCli.canonicalVideoModel('happywan-prime'), 'HappyWan-Prime')
  assert.equal(generateCli.canonicalVideoModel(''), 'HappyWan')
  assert.equal(generateCli.canonicalVideoModel('MiniMax-H3'), 'MiniMax-H3')
  assert.equal(generateCli.isHappyWanModel('HappyWan'), true)
  assert.equal(generateCli.isHappyWanModel('MiniMax-H3'), false)

  const cliDefault = await generateCli.buildHappyWanVideoRequest({}, 'HappyWan', '一只橘猫')
  assert.deepEqual(cliDefault.body, {
    model: 'HappyWan',
    input: { prompt: '一只橘猫' },
    parameters: {
      reference_task_type: 'auto',
      resolution: '1080P',
      ratio: 'adaptive',
      duration: 5,
      audio: true,
      watermark: false,
    },
  })
  const cliFrames = await generateCli.buildHappyWanVideoRequest({
    first_frame: 'https://img.local/first.png',
    last_frame: 'https://img.local/last.png',
    duration: '8',
  }, 'HappyWan-Prime', '从首帧过渡到尾帧')
  assert.equal(cliFrames.body.model, 'HappyWan-Prime')
  assert.deepEqual(cliFrames.body.input.media, [
    { type: 'first_frame', url: 'https://img.local/first.png' },
    { type: 'last_frame', url: 'https://img.local/last.png' },
  ])
  assert.equal(cliFrames.body.parameters.duration, 8)
  const cliSmart = await generateCli.buildHappyWanVideoRequest({
    duration: '-1',
  }, 'HappyWan', '让模型按提示词决定时长')
  assert.equal(cliSmart.body.parameters.duration, -1)
  assert.equal(cliSmart.summary.duration, -1)
  assert.equal(cliSmart.summary.taskType, 'auto')
  assert.equal(generateCli.formatHappyWanDurationLabel(cliSmart.summary), '-1（智能时长）')
  const cliSmartExtend = await generateCli.buildHappyWanVideoRequest({
    reference_task_type: 'extend',
    reference_video: 'https://vid.local/extend.mp4',
    duration: '-1',
  }, 'HappyWan', '延长并让模型决定时长')
  assert.equal(cliSmartExtend.body.parameters.duration, -1)
  assert.equal(cliSmartExtend.summary.duration, -1)
  assert.equal(cliSmartExtend.summary.taskType, 'extend')
  assert.equal(generateCli.formatHappyWanDurationLabel(cliSmartExtend.summary), '-1（智能时长）')
  assert.equal(generateCli.formatHappyWanDurationLabel(cliFrames.summary), '8s')
  const cliRefs = await generateCli.buildHappyWanVideoRequest({
    reference_image: ['https://img.local/a.png', 'https://img.local/b.png'],
    reference_video: 'https://vid.local/a.mp4',
    reference_audio: 'https://aud.local/a.mp3',
    ratio: '9:16',
    resolution: '720',
    duration: '12',
    audio: 'false',
    watermark: 'true',
    return_last_frame: 'true',
    output_format: 'mov',
  }, 'HappyWan', '多模态参考')
  assert.deepEqual(cliRefs.body.input.media, [
    { type: 'reference_image', url: 'https://img.local/a.png' },
    { type: 'reference_image', url: 'https://img.local/b.png' },
    { type: 'reference_video', url: 'https://vid.local/a.mp4' },
    { type: 'reference_audio', url: 'https://aud.local/a.mp3' },
  ])
  assert.deepEqual(cliRefs.body.parameters, {
    reference_task_type: 'auto',
    resolution: '720P',
    ratio: '9:16',
    duration: 12,
    audio: false,
    watermark: true,
    return_last_frame: true,
    output_format: 'mov',
  })
  const cliEdit = await generateCli.buildHappyWanVideoRequest({
    reference_task_type: 'edit',
    reference_video: 'https://vid.local/edit.mp4',
    reference_image: 'https://img.local/ref.png',
    ratio: '16:9',
    duration: '10',
  }, 'HappyWan', '把天空换成晚霞')
  assert.equal(cliEdit.body.parameters.reference_task_type, 'edit')
  assert.equal(cliEdit.body.parameters.ratio, 'adaptive')
  assert.equal(cliEdit.body.parameters.duration, -1)
  assert.equal(generateCli.formatHappyWanDurationLabel(cliEdit.summary), '-1（跟随原视频）')
  assert.deepEqual(cliEdit.body.input.media, [
    { type: 'reference_image', url: 'https://img.local/ref.png' },
    { type: 'reference_video', url: 'https://vid.local/edit.mp4' },
  ])
  const cliExtend = await generateCli.buildHappyWanVideoRequest({
    reference_task_type: 'extend',
    reference_video: 'https://vid.local/extend.mp4',
    ratio: '16:9',
    duration: '9',
  }, 'HappyWan', '继续向前推进')
  assert.equal(cliExtend.body.parameters.reference_task_type, 'extend')
  assert.equal(cliExtend.body.parameters.ratio, 'adaptive')
  assert.equal(cliExtend.body.parameters.duration, 9)
  assert.deepEqual(cliExtend.body.input.media, [
    { type: 'reference_video', url: 'https://vid.local/extend.mp4' },
  ])
  assert.deepEqual(generateCli.readHappyWanStatus({
    model: 'HappyWan',
    output: {
      task_id: 'cli_task',
      task_status: 'SUCCEEDED',
      video_url: 'https://cdn.local/cli.mp4',
      last_frame_url: 'https://cdn.local/cli-last.png',
    },
  }), {
    status: 'succeeded',
    videoUrl: 'https://cdn.local/cli.mp4',
    coverUrl: 'https://cdn.local/cli-last.png',
    error: '',
  })
  assert.equal(
    generateCli.readHappyWanStatus({
      output: { task_status: 'FAILED', code: 'InvalidParameter', message: 'bad duration' },
    }).error,
    'InvalidParameter: bad duration',
  )
  const cliEnv = { ...process.env, STEPFRAME_API_KEY: 'mock-key' }
  const runCliFailure = (args) => spawnSync(process.execPath, ['scripts/onestep-generate.mjs', ...args], {
    cwd: process.cwd(),
    env: cliEnv,
    encoding: 'utf8',
  })
  const cliExtendWithoutVideo = runCliFailure([
    'video', '--model', 'HappyWan', '--prompt', '延长', '--reference_task_type', 'extend',
  ])
  assert.equal(cliExtendWithoutVideo.status, 1)
  assert.match(cliExtendWithoutVideo.stderr, /只支持上传参考视频/)
  const cliFrameConflict = runCliFailure([
    'video', '--model', 'HappyWan', '--prompt', '冲突',
    '--first_frame', 'https://img.local/first.png',
    '--reference_image', 'https://img.local/ref.png',
  ])
  assert.equal(cliFrameConflict.status, 1)
  assert.match(cliFrameConflict.stderr, /不能与参考图/)
  const cliBadDuration = runCliFailure([
    'video', '--model', 'HappyWan', '--prompt', '时长', '--duration', '1',
  ])
  assert.equal(cliBadDuration.status, 1)
  assert.match(cliBadDuration.stderr, /2-45/)
  const cliEmptyPrompt = runCliFailure(['video', '--model', 'HappyWan'])
  assert.equal(cliEmptyPrompt.status, 1)
  assert.match(cliEmptyPrompt.stderr, /至少需要提示词/)

  // 设置页切换对话默认视频模型后，所有缺省解析立即跟随，并同步到本机服务与 localStorage。
  values.clear()
  setPreferredAgentVideoModel('HappyWan')
  assert.equal(getPreferredAgentVideoModelId(), 'HappyWan')
  const { useSettingsStore } = await server.ssrLoadModule('/src/stores/settingsStore.ts')
  const fetchCalls = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url: String(url), init })
    return { ok: true, json: async () => ({ ok: true }) }
  }
  try {
    setActivePinia(createPinia())
    const settingsStore = useSettingsStore()
    settingsStore.loadFromStorage()
    assert.equal(settingsStore.agentVideoModel, 'HappyWan')
    assert.equal(resolveAgentVideoModel().model, 'HappyWan')

    settingsStore.setAgentVideoModel('MiniMax-H3')
    assert.equal(settingsStore.agentVideoModel, 'MiniMax-H3')
    assert.equal(getPreferredAgentVideoModelId(), 'MiniMax-H3')
    assert.equal(resolveAgentVideoModel().model, 'MiniMax-H3')
    assert.equal(JSON.parse(storage.getItem('settings')).agentVideoModel, 'MiniMax-H3')
    assert.equal(fetchCalls.at(-1)?.url, '/local/agent-settings')
    assert.deepEqual(JSON.parse(fetchCalls.at(-1)?.init?.body), { agentVideoModel: 'MiniMax-H3' })

    const switchedGeneration = buildAgentGeneration({
      name: 'generate_video',
      args: { prompt: '跟随设置默认', duration: 5 },
    })
    assert.equal(switchedGeneration?.model, 'MiniMax-H3')
    assert.equal(switchedGeneration?.resolution, '768P')
    assert.equal(switchedGeneration?.aspectRatio, '16:9')
    const switchedStoryboard = normalizeStoryboardToolInput({
      title: '切换默认模型分镜',
      brief: '缺省模型跟随设置',
      continuity: '同一角色与场景',
      aspect_ratio: '16:9',
      resolution: '1080P',
      delivery: 'full',
      shots: [{ id: 'S01', prompt: '首镜', duration: 5 }],
    })
    assert.equal(switchedStoryboard.videoModel, 'MiniMax-H3')

    // 重新打开页面（新 store）时恢复已保存的默认模型。
    setPreferredAgentVideoModel('HappyWan')
    setActivePinia(createPinia())
    const reloadedSettings = useSettingsStore()
    reloadedSettings.loadFromStorage()
    assert.equal(reloadedSettings.agentVideoModel, 'MiniMax-H3')
    assert.equal(getPreferredAgentVideoModelId(), 'MiniMax-H3')

    // 智能时长 videoDuration=-1 为有效选项，读取与保存时不能被默认 5 秒覆盖。
    storage.setItem('settings', JSON.stringify({ mediaType: 'video', selectedModel: 'HappyWan', videoDuration: -1, agentVideoModel: 'MiniMax-H3' }))
    reloadedSettings.loadFromStorage()
    assert.equal(reloadedSettings.videoDuration, -1)
    reloadedSettings.saveToStorage()
    assert.equal(JSON.parse(storage.getItem('settings')).videoDuration, -1)

    // 损坏/未知的设置值回落到 HappyWan，不能把非法模型带给生成入口。
    storage.setItem('settings', JSON.stringify({ agentVideoModel: 'gpt-video' }))
    reloadedSettings.loadFromStorage()
    assert.equal(reloadedSettings.agentVideoModel, 'HappyWan')
    assert.equal(resolveAgentVideoModel().model, 'HappyWan')

    // 没有本地设置时也要把运行时偏好重置回 HappyWan，避免跨会话残留。
    storage.removeItem('settings')
    setPreferredAgentVideoModel('MiniMax-H3')
    reloadedSettings.loadFromStorage()
    assert.equal(reloadedSettings.agentVideoModel, 'HappyWan')
    assert.equal(getPreferredAgentVideoModelId(), 'HappyWan')
  } finally {
    globalThis.fetch = originalFetch
    values.clear()
  }

  const nextHtml = '<html><body><h1>new</h1></body></html>'
  const patch = `\`\`\`onestep-animation\n${JSON.stringify({ edits: [{ clipId: animation.id, sourceType: 'html', code: nextHtml }] })}\n\`\`\``
  const validPatch = revision.animationEditsForSelection(patch, [animation])
  assert.equal(validPatch.error, undefined)
  assert.equal(validPatch.edits[0].code, nextHtml)
  assert.equal(
    revision.extractAgentAnimationEdits(patch)[0].sourceType,
    'html',
  )
  assert.ok(revision.animationEditsForSelection(patch.replaceAll(animation.id, 'unselected'), [animation]).error)
  assert.ok(revision.animationEditsForSelection('模型误返回 generate_video', [animation]).error)

  setActivePinia(createPinia())
  const {
    useEditProjectStore,
    projectDuration,
    motionIdFromRenderUrl,
    motionEntryUrl,
    restoreLiveMotionClip,
  } = await server.ssrLoadModule('/src/stores/editProjectStore.ts')
  // 旧版渲染把动效片段替换成 MP4：加载时必须恢复 live 工程，避免空白旧产物占住轨道。
  const renderedUrl = '/generated/motion_6752d6053e33458f-1795759896026.mp4'
  assert.equal(motionIdFromRenderUrl(renderedUrl), 'motion_6752d6053e33458f')
  const restoredClip = restoreLiveMotionClip({
    id: 'restored', kind: 'video', name: 'S02', start: 5, duration: 5, url: renderedUrl,
  })
  assert.equal(restoredClip.kind, 'motion')
  assert.equal(restoredClip.motionId, 'motion_6752d6053e33458f')
  assert.equal(restoredClip.url, motionEntryUrl('motion_6752d6053e33458f'))
  const userVideo = restoreLiveMotionClip({
    id: 'user-video', kind: 'video', name: '用户替换视频', start: 0, duration: 4,
    url: 'https://video.local/original.mp4', motionId: 'motion_keep',
  })
  assert.equal(userVideo.kind, 'video', '用户主动替换的普通视频不得被改回动效工程')
  assert.equal(userVideo.url, 'https://video.local/original.mp4')
  const store = useEditProjectStore()
  const project = store.createProject('片段回写测试')
  const imageClip = store.appendAsset(project.id, {
    name: '图片', kind: 'image', url: image.url, source: 'library',
  }, { at: 3, duration: 6 })
  const videoClip = store.appendAsset(project.id, {
    name: '视频', kind: 'video', url: video.url, duration: 6, source: 'library',
  }, { at: 12, duration: 6 })
  const untouched = store.appendAsset(project.id, {
    name: '未选择', kind: 'image', url: 'https://img.local/untouched.png', source: 'library',
  }, { at: 30, duration: 4 })
  assert.ok(imageClip && videoClip && untouched)
  const initial = {
    image: { start: imageClip.start, duration: imageClip.duration, trimStart: imageClip.trimStart, opacity: imageClip.opacity },
    video: { start: videoClip.start, duration: videoClip.duration, trimStart: videoClip.trimStart },
  }
  const mediaRevision = project.revision || 0
  const mediaResult = store.replaceClipAssets(project.id, [
    {
      clipId: imageClip.id,
      expectedUrl: image.url,
      input: { kind: 'image', url: 'https://img.local/edited.png' },
    },
    {
      clipId: videoClip.id,
      expectedUrl: video.url,
      input: { kind: 'video', url: 'https://video.local/edited.mp4', duration: 6 },
    },
  ], mediaRevision)
  assert.equal(mediaResult.status, 'applied')
  assert.equal(imageClip.url, 'https://img.local/edited.png')
  assert.equal(videoClip.url, 'https://video.local/edited.mp4')
  assert.deepEqual(
    { start: imageClip.start, duration: imageClip.duration, trimStart: imageClip.trimStart, opacity: imageClip.opacity },
    initial.image,
  )
  assert.deepEqual(
    { start: videoClip.start, duration: videoClip.duration, trimStart: videoClip.trimStart },
    initial.video,
  )
  assert.equal(untouched.url, 'https://img.local/untouched.png')
  assert.equal(project.revision, mediaRevision + 1)
  assert.equal(store.undo(project.id), true)
  const restoredImage = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === imageClip.id)
  const restoredVideo = project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === videoClip.id)
  assert.equal(restoredImage.url, image.url)
  assert.equal(restoredVideo.url, video.url)

  const staleRevision = project.revision || 0
  store.updateClip(project.id, untouched.id, { name: '用户已改动' })
  const stale = store.replaceClipAssets(project.id, [{
    clipId: imageClip.id,
    expectedUrl: image.url,
    input: { kind: 'image', url: 'https://img.local/should-not-write.png' },
  }], staleRevision)
  assert.equal(stale.status, 'stale')
  assert.equal(restoredImage.url, image.url)

  const animationClip = store.appendAsset(project.id, {
    name: '动画', kind: 'animation', url: animation.url, code: animation.code,
    codeLanguage: 'html', duration: 5, source: 'upload',
  }, { at: 40, duration: 5 })
  assert.ok(animationClip)
  const animationStart = animationClip.start
  const animationRevision = project.revision || 0
  const animationResult = store.replaceAnimationSources(project.id, [{
    clipId: animationClip.id,
    code: nextHtml,
    codeLanguage: 'html',
    expectedUrl: animation.url,
    expectedCode: animation.code,
  }], animationRevision)
  assert.equal(animationResult.status, 'applied')
  assert.equal(animationClip.code, nextHtml)
  assert.equal(animationClip.start, animationStart)
  assert.equal(animationClip.duration, 5)
  assert.equal(project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === untouched.id)?.name, '用户已改动')
  assert.equal(store.undo(project.id), true)
  assert.equal(project.tracks.flatMap((track) => track.clips).find((clip) => clip.id === animationClip.id)?.code, animation.code)

  // 动效模板库 封面只用于模板浏览：任何入口入轨都不能变成 motion poster，渲染替换后也不能残留。
  const motionProject = store.createProject('动效模板库 封面隔离测试')
  const motionClip = store.appendAsset(motionProject.id, {
    name: '模板动效', kind: 'motion', url: '/local/motion/view/mock/index.html', motionId: 'mock',
    thumbnail: '/local/motion/asset?url=template-cover.jpg', source: 'library',
  }, { at: 0, duration: 5 })
  assert.ok(motionClip)
  assert.equal(motionClip.thumbnail, undefined)
  assert.equal(motionProject.assets.find((asset) => asset.id === motionClip.assetId)?.thumbnail, undefined)
  const ordinaryVideo = store.appendAsset(motionProject.id, {
    name: '合法视频封面', kind: 'video', url: 'https://video.local/poster.mp4',
    thumbnail: 'https://video.local/poster.jpg', source: 'library',
  }, { at: 6, duration: 4 })
  assert.equal(ordinaryVideo.thumbnail, 'https://video.local/poster.jpg')
  motionClip.thumbnail = '/local/motion/asset?url=legacy-cover.jpg'
  assert.equal(store.replaceMotionClipWithVideo(motionProject.id, motionClip.id, { url: '/generated/mock.mp4', duration: 5 }), true)
  assert.equal(motionClip.kind, 'video')
  assert.equal(motionClip.thumbnail, undefined)
  const studioPreviewSource = readFileSync(new URL('../src/components/edit/StudioPreview.vue', import.meta.url), 'utf8')
  const composerSource = readFileSync(new URL('../src/components/agent/AgentComposer.vue', import.meta.url), 'utf8')
  const agentStoreSource = readFileSync(new URL('../src/stores/agentStore.ts', import.meta.url), 'utf8')
  assert.match(agentStoreSource, /templateStyleContractFor\(conversation\)/, '生成链路必须带模板风格约束')
  assert.match(agentStoreSource, /styleContract\?\.prompt \|\| ''/, '逐镜参考图提示词必须先写模板风格')
  assert.match(agentStoreSource, /styleContract\?\.prompt \? `\$\{styleContract\.prompt\}/, '动画逐镜提示词必须带模板风格')
  const studioChatSource = readFileSync(new URL('../src/components/edit/StudioChat.vue', import.meta.url), 'utf8')
  const mentionMenuSource = readFileSync(new URL('../src/components/agent/MentionMenu.vue', import.meta.url), 'utf8')
  assert.match(composerSource, /\.applied-templates \{[\s\S]*?flex-wrap: nowrap/, '模板 chip 必须单行横滚，不得把输入区撑高')
  assert.match(composerSource, /\.attach-tray \{[\s\S]*?flex-wrap: nowrap/, '附件 tray 必须单行横滚，加素材时不得上下跳')
  assert.match(mentionMenuSource, /width: auto/, '@ 引用面板宽度必须跟随输入框')
  assert.match(mentionMenuSource, /max-width: min\(380px, calc\(100vw - 24px\)\)/, '@ 引用面板不得超出视口')
  // 输入框的可见文字画在镜像层，光标画在 textarea：两层只要有 1px 宽度差，长文本换行点就会错开。
  const mentionInputSource = readFileSync(new URL('../src/components/agent/MentionInput.vue', import.meta.url), 'utf8')
  const toolDefinitionsSource = readFileSync(new URL('../src/features/agent/toolDefinitions.ts', import.meta.url), 'utf8')
  const harnessSource = readFileSync(new URL('../src/features/agent/harness.ts', import.meta.url), 'utf8')
  assert.match(toolDefinitionsSource, /单镜重做时只需要返回被重做的那个镜头/, '单镜重做不能逼模型重发全部镜头的 SVG')
  assert.match(toolDefinitionsSource, /不要重发其他镜头的 SVG/, '单镜重做要明确不重发其他镜头')
  assert.match(harnessSource, /OUTPUT_BUDGET_LADDER/, '输出被截断时必须逐级提升额度')
  assert.match(harnessSource, /contextBudgetCharsFor/, '上下文预算必须按模型真实上下文计算')
  assert.match(harnessSource, /MAX_CONTEXT_CHAR_BUDGET = 1_000_000/, '1M 上下文的模型要开到 100 万字符')
  assert.match(harnessSource, /262_144/, '输出额度阶梯要能吃满推理模型的长思考')
  assert.match(agentStoreSource, /contextChars: contextBudgetCharsFor\(/, '请求必须把模型上下文预算传给 harness')
  assert.match(agentStoreSource, /shots 只放 \$\{shotId\} 一镜/, '单镜重做的请求只能要求返回目标镜')
  assert.match(mentionInputSource, /\.mi-mirror,\s*\n\.mi-input \{[\s\S]*?width: 100%[\s\S]*?padding: 0/, '镜像层与输入层必须共用同一盒模型')
  assert.match(mentionInputSource, /scrollbar-width: none/, '输入层必须隐藏滚动条，避免出现宽度差导致光标与文字错行')
  assert.match(mentionInputSource, /\.mi-input::-webkit-scrollbar \{[\s\S]*?width: 0/, 'Chromium 下也要隐藏滚动条')
  assert.doesNotMatch(mentionInputSource, /mirror\.style\.width/, '不得用取整的 clientWidth 去改镜像层宽度')
  assert.match(composerSource, /if \(!accepted\) return/, '未受理时不得清空 Composer 草稿')
  assert.doesNotMatch(composerSource, /emit\('send', payload\)\s*text\.value = ''/, '发送事件后不得无条件清空')
  assert.match(studioChatSource, /\.then\(\(accepted\) => \{[\s\S]*?acknowledge\(accepted\)[\s\S]*?if \(!accepted\) return[\s\S]*?emit\('consume-pending'\)/, '待发送批次只能在 store 受理后消费')
  assert.match(studioChatSource, /onAccepted: \(\) => \{[\s\S]{0,240}?acknowledge\(true\)/, 'store 受理后必须立刻清空输入框，不等整轮任务结束')
  assert.match(studioChatSource, /onMounted\(scrollToLatest\)/, '重新进入项目必须直接停在最新消息')
  assert.match(studioChatSource, /watch\(\(\) => props\.conversationId, scrollToLatest\)/, '切换会话也要定位到最新消息')
  const motionPlayer = studioPreviewSource.match(/<hyperframes-player[\s\S]*?\/>/)?.[0] || ''
  assert.ok(motionPlayer, '主画面必须保留 动效播放器')
  assert.ok(motionPlayer.includes(':src="item.src"'), '动效播放器必须使用带版本参数的预览地址，不能固定原始 URL 命中旧缓存')
  assert.match(studioPreviewSource, /versionedMotionPreviewUrl\(clip\.url, sourceVersion\)/, '动效预览地址必须按 sourceVersion 生成 cache-busting 参数')
  assert.match(studioPreviewSource, /\[props\.project\.tracks, props\.project\.captions, props\.project\.assets\]/, '素材源时长变化也必须触发预览重新取景')
  assert.match(agentStoreSource, /performAutoAlign\(conversation, \{\}, startRevision\)/, '本机 CLI 收到 @逐字对齐 时宿主必须先执行原生对齐')
  assert.match(agentStoreSource, /\.includes\(AUTO_ALIGN_MENTION\)/, '本机 CLI 路径必须识别 @逐字对齐')
  assert.ok(!motionPlayer.includes(':poster='), '所有 motion 模板的主画面都不得绑定封面 poster')
  assert.equal((studioPreviewSource.match(/@seeked="syncMedia"/g) || []).length, 2, '视频与音频在异步 seek 完成后都必须按最新播放头再定位')
  assert.match(studioPreviewSource, /@timeupdate="syncMotion\(item\.clip\)"/, '动效引擎 异步 state 回写后也必须按最新播放头校正')
  assert.match(studioPreviewSource, /Math\.abs\(el\.currentTime - target\) > 0\.24 && !el\.seeking/)
  assert.match(studioPreviewSource, /\$\{track\.id\}-\$\{clip\.id\}-\$\{clip\.assetId \|\| ''\}-v\$\{sourceVersion\}/, 'motion 写回必须重建主 Player，而非只刷新检查器')
  assert.match(studioPreviewSource, /播放头正好停在片段末尾时继续显示最后一帧/, '片尾（工程总长）必须保留最后一帧，不能变黑屏')
  assert.match(studioPreviewSource, /clip\.duration - frame/, 'Player 在精确 duration 会渲染空白，定位需回退一帧')

  // 主画面元素定位、框选去祖先、多元素上下文与 iframe 坐标换算。
  const {
    motionElementKey,
    motionElementSelector,
    collapseMotionAncestors,
    snapshotMotionElement,
  } = await server.ssrLoadModule('/src/features/edit/motionElements.ts')
  const fakeElement = (tagName, options = {}) => ({
    tagName,
    id: options.id || '',
    parentElement: options.parent || null,
    children: options.children || [],
    textContent: options.text || '',
    getAttribute: (name) => name === 'data-hf-id' ? options.hfId || null : name === 'src' ? options.src || null : null,
    getBoundingClientRect: () => options.rect || { left: 0, top: 0, width: 100, height: 40, right: 100, bottom: 40 },
    contains(other) {
      return this.children.includes(other) || this.children.some((child) => child.contains(other))
    },
  })
  const body = fakeElement('BODY')
  const section = fakeElement('SECTION', { parent: body })
  const title = fakeElement('H1', { parent: section, hfId: 'hero title', text: '  主标题  ', rect: { left: 20, top: 30, width: 200, height: 50, right: 220, bottom: 80 } })
  const sibling = fakeElement('H1', { parent: section })
  section.children = [title, sibling]
  body.children = [section]
  assert.equal(motionElementSelector(title), '[data-hf-id="hero\\ title"]')
  assert.equal(motionElementSelector(sibling), 'section:nth-of-type(1) > h1:nth-of-type(2)')
  assert.deepEqual(collapseMotionAncestors([section, title, sibling]), [title, sibling])
  assert.equal(motionElementKey({ selector: '#x', hfId: 'hero' }), 'hf:hero')
  const snapshot = snapshotMotionElement(
    title,
    { left: 100, top: 50, width: 640, height: 360 },
    { left: 20, top: 10, width: 640, height: 360 },
    1.25,
    { width: 1280, height: 720 },
  )
  assert.deepEqual(snapshot.boundingBox, { x: 90, y: 55, width: 100, height: 25 })
  assert.equal(snapshot.textContent, '主标题')
  assert.equal(snapshot.role, '文字')
  assert.equal(snapshot.region, '左上方')
  assert.equal(snapshot.sectionLabel, '当前画面')
  // 没有 id 的元素也要能说清自己是谁：带上最近一层带 id 的容器。
  const panel = fakeElement('DIV', { id: 'panel', parent: body })
  panel.closest = (selector) => (selector === '[id]' ? panel : null)
  const chip = fakeElement('SPAN', { parent: panel })
  const chipSnapshot = snapshotMotionElement(
    chip,
    { left: 0, top: 0, width: 640, height: 360 },
    { left: 0, top: 0, width: 640, height: 360 },
    0,
    { width: 1280, height: 720 },
  )
  assert.equal(chipSnapshot.label, '容器（panel › span）', '无 id 元素必须有可读的容器层级名称')
  const { describeClipContext } = await server.ssrLoadModule('/src/features/agent/clipContext.ts')
  const titleElement = {
    ...snapshot,
    sourceFile: 'index.html',
    sectionId: 's02',
    sectionLabel: 'S02 · 产品演示',
    sectionSelector: 'section#s02.clip',
    moduleLabel: '文案区',
    moduleSelector: 'div.copy',
    modulePath: 'div.copy',
    parentPath: 'div.copy',
    region: '画面中央',
    role: '文字',
    sourceLine: 5,
    sourceExcerpt: '<h1 data-hf-id="hero title">主标题</h1>',
  }
  const logoElement = {
    selector: '#logo', id: 'logo', label: 'Logo', tagName: 'img', src: 'assets/logo.svg',
    sourceFile: 'index.html', selectedAtMotionTime: 1.25,
    boundingBox: { x: 1, y: 2, width: 3, height: 4 },
    sectionId: 's02', sectionLabel: 'S02 · 产品演示', sectionSelector: 'section#s02.clip',
    moduleLabel: 'header.brand', moduleSelector: 'header.brand', modulePath: 'header.brand',
    parentPath: 'header.brand', region: '左上方', role: 'Logo',
    sourceLine: 9,
    sourceExcerpt: '<img id="logo" src="assets/logo.svg">',
  }
  const motionContext = describeClipContext([{
    id: 'motion-clip', name: '品牌动画', kind: 'motion', trackId: 'track', trackName: '轨道 1', trackKind: 'video',
    start: 0, duration: 4, url: '/local/motion/view/m1/index.html', motionId: 'm1',
    motionElements: [titleElement, logoElement],
    motionElementEdits: [
      { note: '主标题改成「全天候持续评测」', elements: [titleElement] },
      { note: 'Logo 放大 10%，保持原色', elements: [logoElement] },
    ],
  }])
  assert.match(motionContext, /主画面选中 2 个元素/)
  assert.match(motionContext, /选中元素 1：/)
  assert.match(motionContext, /选中元素 2：Logo/)
  assert.match(motionContext, /assets\/logo\.svg/)
  assert.match(motionContext, /所属镜头：S02 · 产品演示/)
  assert.match(motionContext, /所属模块：文案区/)
  assert.match(motionContext, /所属模块：header\.brand/)
  assert.match(motionContext, /画面位置：画面中央/)
  assert.match(motionContext, /本轮要求：主标题改成「全天候持续评测」/)
  assert.match(motionContext, /本轮要求：Logo 放大 10%，保持原色/)
  assert.match(motionContext, /禁止全局替换/)
  const globalClipContext = describeClipContext([{ ...motion, id: 'motion-clip', name: 'S08 · 定角色', trackName: '轨道 1', start: 49, duration: 11, scope: 'clip', note: '居中' }], { wholeAnimationScope: true })
  assert.match(globalClipContext, /含整个动画范围要求/)
  assert.match(globalClipContext, /全部动效工程/)
  assert.doesNotMatch(globalClipContext, /只改这些/)
  const overallClipContext = describeClipContext(
    [{ ...motion, id: 'motion-clip', name: 'S08 · 定角色', trackName: '轨道 1', start: 49, duration: 11, scope: 'clip', note: '这里居中' }],
    { overallInstruction: true },
  )
  assert.match(overallClipContext, /定向修改/)
  assert.match(overallClipContext, /面向整支片的整体修改要求/)
  assert.match(overallClipContext, /修改意见只绑定各自对应的片段/)
  assert.doesNotMatch(overallClipContext, /只改这些/)
  const revisionModule = await server.ssrLoadModule('/src/features/agent/clipRevision.ts')
  assert.equal(revisionModule.hasOverallInstruction('把 S02 的标题改成红色，并把第 3 段节奏放慢'), true)
  assert.equal(revisionModule.hasOverallInstruction('只修改选中的两个元素，其他内容保持不变'), false)
  assert.equal(revisionModule.hasOverallInstruction('同一条片段意见', [{ note: '同一条片段意见' }]), false, '正文只是片段意见的重复拷贝时仍按片段级处理')
  const overallMotionPrompt = revisionModule.buildMotionEditSystemPrompt([{
    id: 'clip-1', name: 'S01', kind: 'motion', motionId: 'motion_1', trackId: 't1', trackName: '轨道 1', start: 0, duration: 6, note: '这里居中',
  }], 'builtin', { overallInstruction: true })
  assert.match(overallMotionPrompt, /面向整支片的整体修改要求/)
  assert.match(overallMotionPrompt, /未选中的片段/)
  assert.doesNotMatch(overallMotionPrompt, /本轮只允许修改这些选中工程/)
  assert.match(motionContext, /所有模式与引擎都可直接编辑动效工程源码/)
  assert.match(motionContext, /不需要切换模式/)
  assert.ok(
    motionContext.indexOf('本轮要求：主标题改成') < motionContext.indexOf('本轮要求：Logo 放大 10%'),
    '元素意见必须按各自元素顺序绑定，不能串到另一个元素上',
  )

  // 预览框直接操作：选中后可以删除 / 改字 / 拖动，写回只替换目标元素那一段源码。
  assert.match(studioPreviewSource, /emit\('edit-motion-element'/, '预览框必须把元素操作交给宿主写回')
  assert.match(studioPreviewSource, /确认删除/, '删除必须是两步确认，避免误点')
  assert.match(studioPreviewSource, /beginTextEdit/, '选中的文字元素要能直接改字')
  assert.match(studioPreviewSource, /action: 'move'/, '拖动画框要按位移写回源码')
  const editStudioSource = readFileSync(new URL('../src/views/EditStudio.vue', import.meta.url), 'utf8')
  assert.match(editStudioSource, /@edit-motion-element="handleMotionElementEdit"/)
  assert.match(editStudioSource, /removeMotionElement\(/, '删除必须按元素源码位置做最小替换')
  assert.doesNotMatch(editStudioSource, /本轮只改这个元素/, '选择元素时不再提示“本轮只改这个元素”')
  // 工具栏必须吞掉 pointerup：放行到选择层会重新点选，直接清掉「确认删除」状态，删除永远点不成功。
  assert.match(
    studioPreviewSource,
    /class="motion-selection-tools"[\s\S]{0,220}@pointerup\.stop/,
    '元素工具栏要吞掉 pointerup，否则确认删除会被重新点选打断',
  )
  assert.match(
    studioPreviewSource,
    /class="motion-text-edit"[\s\S]{0,160}@pointerup\.stop/,
    '改字输入框也要吞掉 pointerup，点击确定不能被当成重新点选',
  )
  assert.match(
    studioPreviewSource,
    /closest\?\.\('\.motion-selection-tools, \.motion-text-edit'\)/,
    '框选结束必须忽略来自工具栏/输入框的 pointerup',
  )
  assert.doesNotMatch(
    studioPreviewSource,
    /selectionStart \|\| \{/,
    '没有 pointerdown 的 pointerup 不得补一次点选',
  )
  // 发送受理后同时清空输入框与选中元素。
  assert.match(studioChatSource, /if \(clips\.length\) emit\('sent'\)/, '带片段的消息受理后要通知宿主清空选中元素')
  assert.match(editStudioSource, /@sent="clearTimelineSelection"/, '宿主收到 sent 后清空时间轴与元素选择')
  // 元素意见必须说清「改的是哪个元素」：名称 + 镜头/模块 + 画面位置 + 源码行号 + 原文。
  assert.match(studioChatSource, /function elementPart[\s\S]{0,320}sourceLine/, '待发送区元素说明必须带源码行号')
  assert.match(editStudioSource, /function motionElementPlace[\s\S]{0,320}region/, '选中提示必须给出镜头/模块/画面位置')
  assert.match(editStudioSource, /attachElementSourceHints/, '选中元素时要补源码行号与原文片段')
  assert.match(studioPreviewSource, /sourceLine: selected\.sourceLine/, '重建选中框时必须保留源码行号')
  assert.match(studioPreviewSource, /watch\(selectionKeySignature/, '只有选中元素集合变化才清掉删除确认状态')
  assert.match(motionContext, /所在片段「/, '元素上下文必须标明它属于哪个片段')
  assert.match(motionContext, /源码第 \d+ 行/)

  const {
    locateMotionElement,
    removeMotionElement,
    renameMotionElementText,
    nudgeMotionElement,
  } = await server.ssrLoadModule('/src/features/edit/motionSourceEdit.ts')
  const editableSource = [
    '<!doctype html>',
    '<html><body>',
    '  <section id="s02" class="clip">',
    '    <div class="copy">',
    '      <h1 data-hf-id="hero title">全天候持续评测</h1>',
    '      <p class="sub">同名文案</p><p class="sub">同名文案</p>',
    '    </div>',
    '    <img id="logo" src="assets/logo.svg">',
    '  </section>',
    '</body></html>',
  ].join('\n')
  const located = locateMotionElement(editableSource, { hfId: 'hero title', tagName: 'h1' })
  assert.ok(located, '按 data-hf-id 必须能定位元素')
  assert.equal(located.line, 5)
  assert.match(located.snippet, /全天候持续评测/)
  const removed = removeMotionElement(editableSource, located)
  assert.doesNotMatch(removed, /全天候持续评测/, '删除只移除目标元素')
  assert.match(removed, /id="logo"/, '删除不能误伤其他元素')
  assert.match(removed, /section id="s02"/, '删除不能破坏镜头结构')
  const renamed = renameMotionElementText(editableSource, located, '全天候持续评测', '全天候实时评测')
  assert.match(renamed, /全天候实时评测/)
  assert.doesNotMatch(renamed, /全天候持续评测/)
  assert.throws(
    () => renameMotionElementText(editableSource, located, '同名文案', '新文案'),
    /不唯一/,
    '元素内文字不唯一时必须拒绝替换',
  )
  const moved = nudgeMotionElement(editableSource, located, 12, -8)
  assert.match(moved, /style="translate: 12px -8px;"/)
  const movedAgain = nudgeMotionElement(moved, locateMotionElement(moved, { hfId: 'hero title' }), 3, 4)
  assert.match(movedAgain, /translate: 15px -4px/, '连续拖动要累加而不是覆盖')
  assert.match(movedAgain, /data-hf-id="hero title"/, '微调位置不能丢属性')

  // 没有 id / data-hf-id 的元素只能靠 selector 链定位；必须逐级下钻，
  // 不能把同名元素的改动写到第一个同标签元素（例如 #root）上。
  const chainSource = [
    '<!doctype html>',
    '<html><body>',
    '<div id="root">',
    '  <div id="scene">',
    '    <div class="first"></div>',
    '    <div class="notes">',
    '      <div class="note-line">第一行</div>',
    '      <div class="note-line">第二行</div>',
    '    </div>',
    '  </div>',
    '</div>',
    '</body></html>',
  ].join('\n')
  const chainSelector = 'div:nth-of-type(1) > div:nth-of-type(1) > div:nth-of-type(2) > div:nth-of-type(2)'
  const chainLocated = locateMotionElement(chainSource, { selector: chainSelector, tagName: 'div' })
  assert.ok(chainLocated, 'selector 链必须能定位无 id 元素')
  assert.match(chainLocated.snippet, /第二行/)
  assert.doesNotMatch(chainLocated.snippet, /第一行/, '不能命中同级的第一个同名元素')
  const chainMoved = nudgeMotionElement(chainSource, chainLocated, 9, 6)
  assert.match(chainMoved, /<div class="note-line" style="translate: 9px 6px;">第二行<\/div>/)
  assert.doesNotMatch(chainMoved, /id="root"[^>]*translate/, '位移不能落到外层容器上')

  // 发送前补源码行号与片段：模型不必先整份读取工程就能 patch。
  const { withMotionSourceHints } = await server.ssrLoadModule('/src/features/agent/clipSourceHints.ts')
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('/local/motion/read')) {
      return new Response(JSON.stringify({ ok: true, content: chainSource }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    return realFetch(url, init)
  }
  try {
    const hinted = await withMotionSourceHints([{
      id: 'motion-clip', name: '动效', kind: 'motion', trackId: 'track', trackName: '轨道 1',
      trackKind: 'video', start: 0, duration: 4, url: '/local/motion/view/m1/index.html', motionId: 'm1',
      motionElements: [{ selector: chainSelector, tagName: 'div', label: '第二行' }],
    }])
    assert.equal(hinted[0].motionElements[0].sourceLine, 8, '必须补上元素所在行号')
    assert.match(hinted[0].motionElements[0].sourceExcerpt, /第二行/)
    assert.doesNotMatch(hinted[0].motionElements[0].sourceExcerpt, /class="first"/, '片段只截取目标元素附近内容')
  } finally {
    globalThis.fetch = realFetch
  }

  // 模板页往返只合并提示词；文字、附件和上传中的计数按会话/项目隔离。
  const { useComposerDraftStore } = await server.ssrLoadModule('/src/stores/composerDraftStore.ts')
  const { mergeComposerPrompt } = await server.ssrLoadModule('/src/features/template/navigation.ts')
  const drafts = useComposerDraftStore()
  drafts.stateOf('chat:a').text = '保留我的原始需求'
  drafts.stateOf('chat:a').attachments = [attachmentImage]
  drafts.stateOf('chat:a').pendingCount = 1
  drafts.stateOf('edit:b').text = '另一个项目'
  assert.equal(drafts.stateOf('edit:b').attachments.length, 0)
  assert.equal(mergeComposerPrompt('模板说明\n我的要求：', drafts.stateOf('chat:a').text), '模板说明\n我的要求：\n保留我的原始需求')
  assert.match(mergeComposerPrompt('模板说明', '原始需求'), /模板说明\n\n我的原需求：\n原始需求/)
  assert.deepEqual(drafts.stateOf('chat:a').attachments[0], attachmentImage)
  assert.equal(drafts.stateOf('chat:a').pendingCount, 1)
  drafts.clear('chat:a')
  assert.equal(drafts.stateOf('chat:a').text, '')
  assert.equal(drafts.stateOf('chat:a').attachments.length, 0)
  assert.equal(drafts.stateOf('edit:b').text, '另一个项目')

  const { clipOpacityAt, clipVolumeAt } = await server.ssrLoadModule('/src/features/edit/keyframes.ts')
  const studio = store.createProject('字幕关键帧与版本测试')
  const curveClip = store.appendAsset(studio.id, {
    name: '曲线图片', kind: 'image', url: 'https://img.local/curve.png', source: 'library',
  }, { at: 0, duration: 4 })
  assert.ok(curveClip)
  const keyframes = [
    { id: 'a', time: 0, value: 0, easing: 'linear' },
    { id: 'b', time: 2, value: 1, easing: 'ease-in-out' },
    { id: 'c', time: 4, value: 0.5, easing: 'linear' },
  ]
  store.updateClipKeyframes(studio.id, curveClip.id, 'opacity', keyframes)
  store.updateClipKeyframes(studio.id, curveClip.id, 'volume', keyframes)
  assert.equal(clipOpacityAt(curveClip, 1), 0.5)
  assert.equal(clipVolumeAt(curveClip, 3), 0.75)
  assert.equal(clipOpacityAt(curveClip, -1), 0)
  assert.equal(clipOpacityAt(curveClip, 5), 0.5)
  const cue = store.addCaption(studio.id, { text: '第一句字幕', start: 6, duration: 2 })
  assert.ok(cue)
  assert.equal(projectDuration(studio), 8)
  const saved = store.saveVersion(studio.id, '修改前')
  assert.ok(saved)
  store.updateCaption(studio.id, cue.id, { text: '改后的字幕', start: 8 })
  store.updateClip(studio.id, curveClip.id, { start: 3, opacity: 0.2 })
  assert.equal(projectDuration(studio), 10)
  assert.equal(store.restoreVersion(studio.id, saved.id), true)
  const restoredCurve = studio.tracks.flatMap((track) => track.clips).find((clip) => clip.id === curveClip.id)
  assert.equal(restoredCurve.start, 0)
  assert.equal(restoredCurve.opacityKeyframes.length, 3)
  assert.equal(studio.captions[0].text, '第一句字幕')
  assert.equal(studio.captions[0].start, 6)
  assert.equal(studio.versions.length, 1)
  assert.equal(store.undo(studio.id), true)
  assert.equal(studio.captions[0].text, '改后的字幕')

  const secondCurve = store.appendAsset(studio.id, {
    name: '跨轨图片', kind: 'image', url: 'https://img.local/track.png', source: 'library',
  }, { at: 3, duration: 2 })
  assert.ok(secondCurve)
  const sourceTrack = studio.tracks.find((track) => track.clips.some((clip) => clip.id === secondCurve.id))
  const targetTrack = studio.tracks.find((track) => track.clips.some((clip) => clip.id === curveClip.id))
  assert.ok(sourceTrack && targetTrack && sourceTrack.id !== targetTrack.id)
  assert.equal(store.moveClip(studio.id, secondCurve.id, 12, targetTrack.id), true)
  assert.ok(targetTrack.clips.some((clip) => clip.id === secondCurve.id))
  assert.ok(!studio.tracks.some((track) => track.id === sourceTrack.id))
  assert.equal(store.undo(studio.id), true)
  assert.ok(studio.tracks.some((track) => track.id === sourceTrack.id))

  // 拖到哪就落在哪：目标位置被占用时顺延相撞片段，而不是跳到远处空档。
  const dropProject = store.createProject('拖拽落点测试')
  const dropTrack = dropProject.tracks.find((track) => track.kind === 'video')
  const firstDrop = store.appendAsset(dropProject.id, {
    name: '前段', kind: 'image', url: 'https://img.local/drop-a.png', source: 'library',
  }, { at: 0, duration: 5, trackId: dropTrack?.id })
  const secondDrop = store.appendAsset(dropProject.id, {
    name: '后段', kind: 'image', url: 'https://img.local/drop-b.png', source: 'library',
  }, { at: 10, duration: 3, trackId: dropTrack?.id })
  assert.ok(firstDrop && secondDrop)
  assert.equal(dropTrack?.clips.length, 2)
  assert.equal(store.moveClip(dropProject.id, secondDrop.id, 2), true)
  assert.equal(secondDrop.start, 2, '拖到选定位置要直接落位')
  assert.ok(Math.abs(firstDrop.start - 5) < 1e-6, '被占用的片段顺延到拖入片段之后')
  assert.equal(store.undo(dropProject.id), true)
  const restoredDrop = store.getProject(dropProject.id)
  const restoredFirst = restoredDrop?.tracks.flatMap((track) => track.clips).find((clip) => clip.id === firstDrop.id)
  const restoredSecond = restoredDrop?.tracks.flatMap((track) => track.clips).find((clip) => clip.id === secondDrop.id)
  assert.equal(restoredSecond?.start, 10)
  assert.equal(restoredFirst?.start, 0)
  // 新增素材拖到占用位置：同样原位落位并顺延相撞片段，不换轨道。
  const thirdDrop = store.appendAsset(dropProject.id, {
    name: '插入段', kind: 'image', url: 'https://img.local/drop-c.png', source: 'library',
  }, { at: 1, duration: 2, trackId: dropTrack?.id })
  assert.ok(thirdDrop)
  assert.equal(thirdDrop.start, 1)
  const currentDropTrack = dropProject.tracks.find((track) => track.clips.some((clip) => clip.id === thirdDrop.id))
  assert.ok(currentDropTrack, '插入的片段要留在原轨道')
  assert.equal(currentDropTrack?.clips.length, 3, '不因占用而新建轨道')
  const movedFirst = currentDropTrack?.clips.find((clip) => clip.id === firstDrop.id)
  assert.ok(movedFirst && Math.abs(movedFirst.start - 3) < 1e-6, '相撞片段从拖入片段结尾继续排')
  for (const track of dropProject.tracks) {
    const ordered = [...track.clips].sort((a, b) => a.start - b.start)
    for (let index = 1; index < ordered.length; index += 1) {
      assert.ok(
        ordered[index].start + 1e-6 >= ordered[index - 1].start + ordered[index - 1].duration,
        '同一轨道内仍然不允许叠放',
      )
    }
  }

  // 删除素材：素材库条目和引用它的片段一起移除，撤销能一起恢复。
  const removeProject = store.createProject('素材删除测试')
  const removeClip = store.appendAsset(removeProject.id, {
    name: '待删素材', kind: 'video', url: 'https://vid.local/remove.mp4', source: 'library',
  }, { at: 0, duration: 4 })
  assert.ok(removeClip?.assetId)
  assert.equal(store.assetUsageCount(removeProject, removeClip.assetId), 1)
  assert.equal(store.removeAsset(removeProject.id, removeClip.assetId), true)
  assert.equal(store.getProject(removeProject.id)?.assets.length, 0, '素材条目要移除')
  assert.equal(
    store.getProject(removeProject.id)?.tracks.flatMap((track) => track.clips).length,
    0,
    '引用该素材的片段要一起移除',
  )
  assert.equal(store.undo(removeProject.id), true)
  assert.equal(store.getProject(removeProject.id)?.assets.length, 1, '撤销要恢复素材')
  assert.equal(
    store.getProject(removeProject.id)?.tracks.flatMap((track) => track.clips).length,
    1,
    '撤销要恢复片段',
  )

  // 项目删除必须连同关联对话进入回收站；14 天内可还原并重建双向关联，过期/永久删除彻底清理。
  const { TRASH_RETENTION_MS } = await server.ssrLoadModule('/src/stores/editProjectStore.ts')
  const { useAgentStore } = await server.ssrLoadModule('/src/stores/agentStore.ts')
  const agent = useAgentStore()
  const trashProject = store.createProject('回收站回归测试')
  const trashConversation = agent.createConversation(true)
  trashConversation.title = '回收站关联对话'
  trashConversation.messages.push({
    id: 'msg-trash', role: 'user', content: '这段对话要跟着项目一起回收', createdAt: Date.now(),
  })
  agent.flush()
  store.updateProject(trashProject.id, { conversationId: trashConversation.id })
  agent.attachProject(trashConversation.id, trashProject.id)
  store.deleteProject(trashProject.id)
  assert.equal(store.getProject(trashProject.id), null, '删除项目后项目应从列表移除')
  assert.equal(agent.findConversation(trashConversation.id), null, '删除项目必须同步删除关联对话')
  const trashEntry = store.sortedTrash.find((entry) => entry.id === trashProject.id)
  assert.ok(trashEntry, '删除的项目必须进入回收站')
  assert.equal(trashEntry.conversation?.id, trashConversation.id, '关联对话必须一并归档')
  assert.equal(trashEntry.expiresAt - trashEntry.deletedAt, TRASH_RETENTION_MS, '回收站保留 14 天')
  const conversationsAfterDelete = JSON.parse(localStorage.getItem('onestep_agent_conversations_v1') || '[]')
  assert.ok(!conversationsAfterDelete.some((item) => item.id === trashConversation.id), '对话存储中也不得残留')
  const restoredProject = store.restoreTrashProject(trashProject.id)
  assert.ok(restoredProject, '回收站项目必须可以还原')
  assert.equal(store.getProject(trashProject.id)?.conversationId, trashConversation.id, '还原后项目重新绑定对话')
  const restoredConversation = agent.findConversation(trashConversation.id)
  assert.equal(restoredConversation?.projectId, trashProject.id, '还原后对话重新绑定项目')
  assert.equal(restoredConversation?.messages[0]?.content, '这段对话要跟着项目一起回收', '归档对话内容完整还原')
  assert.ok(!store.sortedTrash.some((entry) => entry.id === trashProject.id), '还原后移出回收站')
  store.deleteProject(trashProject.id)
  const expiredAt = store.sortedTrash.find((entry) => entry.id === trashProject.id).expiresAt + 1
  assert.equal(store.purgeExpiredTrash(expiredAt), 1, '超过 14 天的回收站项目必须自动清理')
  assert.equal(store.getProject(trashProject.id), null)
  assert.equal(agent.findConversation(trashConversation.id), null)
  assert.ok(
    !JSON.parse(localStorage.getItem('onestep_edit_trash_v1') || '[]').some((item) => item.id === trashProject.id),
    '过期条目必须从回收站存储里清除',
  )

  const permanentProject = store.createProject('回收站永久删除测试')
  const permanentConversation = agent.createConversation(true)
  permanentConversation.messages.push({
    id: 'msg-permanent', role: 'user', content: '永久删除测试', createdAt: Date.now(),
  })
  agent.flush()
  store.updateProject(permanentProject.id, { conversationId: permanentConversation.id })
  agent.attachProject(permanentConversation.id, permanentProject.id)
  store.deleteProject(permanentProject.id)
  assert.equal(store.permanentlyDeleteTrash(permanentProject.id), true, '回收站支持永久删除')
  assert.equal(store.restoreTrashProject(permanentProject.id), null, '永久删除后不可还原')
  assert.equal(agent.findConversation(permanentConversation.id), null)
  assert.ok(
    !JSON.parse(localStorage.getItem('onestep_edit_trash_v1') || '[]').some((item) => item.id === permanentProject.id),
    '永久删除必须从回收站存储里彻底移除',
  )

  const danglingProject = store.createProject('悬空对话还原测试')
  store.updateProject(danglingProject.id, { conversationId: 'conv_missing' })
  store.deleteProject(danglingProject.id)
  const restoredDangling = store.restoreTrashProject(danglingProject.id)
  assert.equal(restoredDangling?.conversationId, undefined, '归档时找不到对话，还原不能留下悬空 conversationId')

  const projectListSource = readFileSync(new URL('../src/views/ProjectList.vue', import.meta.url), 'utf8')
  assert.match(projectListSource, /回收站/, '项目页必须提供回收站入口')
  assert.match(
    projectListSource,
    /handlePermanentDelete[\s\S]*?confirmDialog[\s\S]*?confirmDialog/,
    '永久删除必须二次确认',
  )
  assert.match(projectListSource, /天后清理/, '回收站必须显示剩余可还原天数')
  assert.match(projectListSource, /pl-trash-bar/, '回收站必须有明确的顶部信息条')
  assert.match(projectListSource, /is-trash/, '回收站项目卡片必须有独立视觉状态')
  assert.match(projectListSource, /is-restore/, '回收站必须提供独立还原按钮')

  const { verifyExport } = await server.ssrLoadModule('/src/features/edit/exportVerification.ts')
  const checkProject = store.createProject('导出校验测试')
  const checkClip = store.appendAsset(checkProject.id, {
    name: '校验视频', kind: 'video', url: video.url, source: 'library',
  }, { at: 0, duration: 4 })
  assert.ok(checkClip)
  assert.equal(projectDuration(checkProject), 5)
  assert.deepEqual(verifyExport(checkProject, { width: 1280, height: 720, duration: 5, hasAudio: false, bytes: 10240 }, { width: 1280, height: 720, duration: 5, hasAudio: true }), [])
  const withCaption = store.addCaption(checkProject.id, { text: '校验字幕', start: 3, duration: 2.5 })
  assert.ok(withCaption)
  assert.equal(projectDuration(checkProject), 5.5)
  const drift = verifyExport(checkProject, { width: 1280, height: 720, duration: 5.5, hasAudio: false, bytes: 10240 }, { width: 1280, height: 720, duration: 4, hasAudio: false })
  assert.ok(drift.some((issue) => issue.code === 'duration-drift'))
  assert.ok(drift.some((issue) => issue.code === 'audio-missing'))

  const { GIF_FACTORY_CATEGORIES, GIF_FACTORY_TEMPLATES } = await server.ssrLoadModule('/src/features/template/gifFactory.ts')
  const { BUILTIN_TEMPLATES } = await server.ssrLoadModule('/src/features/template/builtin.ts')
  assert.equal(GIF_FACTORY_CATEGORIES.length, 9)
  assert.equal(GIF_FACTORY_TEMPLATES.length, 21)
  assert.equal(new Set(GIF_FACTORY_TEMPLATES.map((item) => item.id)).size, 21)
  assert.equal(BUILTIN_TEMPLATES.filter((item) => item.id.startsWith('gf-')).length, 21)
  assert.ok(BUILTIN_TEMPLATES.some((item) => item.id === 'ws-explainer'))
  for (const template of GIF_FACTORY_TEMPLATES) {
    assert.match(template.guide, /## 素材输入/)
    assert.match(template.guide, /GIF 工厂/)
    assert.match(template.guide, /用户附件始终是内容主体/)
    assert.ok(template.poster.endsWith('.jpg'))
    assert.ok(existsSync(new URL(`../public${template.poster}`, import.meta.url)))
    if (template.animatedPreview) {
      assert.ok(template.animatedPreview.endsWith('.gif'))
      assert.ok(existsSync(new URL(`../public${template.animatedPreview}`, import.meta.url)))
    }
    if (template.previewKind === 'schematic') assert.match(template.guide, /中性方法示意/)
  }

  const { useTemplateStore } = await server.ssrLoadModule('/src/stores/templateStore.ts')
  const { collectAttachmentImages, describeTemplates, resolveTemplatePackage, MAX_MODEL_IMAGES } = await server.ssrLoadModule('/src/features/agent/attachments.ts')
  const templateStore = useTemplateStore()
  templateStore.clearApplied()
  const pixelTemplate = GIF_FACTORY_TEMPLATES.find((item) => item.id === 'gf-pixel-light')
  templateStore.applyBuiltin(pixelTemplate)
  templateStore.applyBuiltin(pixelTemplate)
  assert.equal(templateStore.applied.length, 1)
  assert.deepEqual(templateStore.applied[0].images, [`${pixelTemplate.poster}?v=4`])
  assert.ok(!templateStore.applied[0].images[0].endsWith('.gif?v=4'))
  const referenceImages = collectAttachmentImages([attachmentImage], templateStore.applied)
  assert.equal(referenceImages[0], `${pixelTemplate.poster}?v=4`, '模板封面必须先于素材送进模型')
  assert.equal(referenceImages[1], attachmentImage.url)
  // 没有参考图的模板也必须整包带走封面；不能被 still/generated 标记漏掉。
  templateStore.applyBuiltin({ ...pixelTemplate, id: 'pc-test-no-still', still: false, generated: false })
  const noStill = templateStore.applied.find((item) => item.id === 'pc-test-no-still')
  assert.deepEqual(noStill.images, [`${pixelTemplate.poster}?v=4`])
  templateStore.clearApplied()
  templateStore.applyBuiltin(pixelTemplate)
  assert.match(describeTemplates(templateStore.applied), /## 素材输入/)
  templateStore.applyBuiltin(GIF_FACTORY_TEMPLATES.find((item) => item.id === 'gf-lenticular'))
  assert.equal(templateStore.applied.length, 2)
  assert.match(templateStore.applied[1].guide, /不包含原仓库的第三方角色/)
  templateStore.clearApplied()

  const papercraft = BUILTIN_TEMPLATES.find((item) => item.id === 'pc-papercraft')
  assert.ok(papercraft, 'papercraft 模板应已入库')
  assert.equal(papercraft.category, 'Code Video')
  assert.match(papercraft.guide, /纸雕立体书/)
  assert.match(papercraft.guide, /死哑光/)
  assert.ok(existsSync(new URL(`../public${papercraft.poster}`, import.meta.url)))
  for (const reference of papercraft.references || []) {
    assert.ok(existsSync(new URL(`../public${reference}`, import.meta.url)), `缺少参考图 ${reference}`)
  }
  templateStore.applyBuiltin(papercraft)
  assert.equal(templateStore.applied[0].images.length, 1 + (papercraft.references || []).length)
  assert.match(describeTemplates(templateStore.applied), /ID pc-papercraft/)
  assert.match(describeTemplates(templateStore.applied), /没有可复制的工程文件/)
  assert.ok(BUILTIN_TEMPLATES.every((item) => Boolean(item.poster)), '每个内置模板都必须有封面可以送进模型')
  templateStore.clearApplied()

  // 多个模板 + 多张素材：每个模板包至少一张图，素材也不会被模板挤掉。
  const manyTemplates = [
    { id: 'tpl-a', name: 'A', category: '风格', guide: 'A 说明', images: ['/a-cover.jpg', '/a-1.jpg', '/a-2.jpg'] },
    { id: 'tpl-b', name: 'B', category: '风格', guide: 'B 说明', images: ['/b-cover.jpg', '/b-1.jpg'] },
    { id: 'tpl-c', name: 'C', category: '风格', guide: 'C 说明', images: ['/c-cover.jpg'] },
  ]
  const manyAttachments = [
    { id: 'u1', kind: 'image', name: '1.png', url: '/user-1.jpg' },
    { id: 'u2', kind: 'image', name: '2.png', url: '/user-2.jpg' },
    { id: 'u3', kind: 'image', name: '3.png', url: '/user-3.jpg' },
  ]
  const packageImages = collectAttachmentImages(manyAttachments, manyTemplates)
  for (const cover of ['/a-cover.jpg', '/b-cover.jpg', '/c-cover.jpg']) {
    assert.ok(packageImages.includes(cover), `模板封面必须随包送出：${cover}`)
  }
  assert.ok(packageImages.includes('/user-1.jpg'), '用户素材不能被模板挤光')
  assert.ok(packageImages.length <= MAX_MODEL_IMAGES)
  assert.equal(new Set(packageImages).size, packageImages.length, '送的图片不能重复')
  assert.ok(
    packageImages.slice(0, 3).every((url) => /-cover\.jpg$/.test(url)),
    '每张模板封面必须排在最前，避免被截断',
  )

  // 本轮没有重新引用模板时，沿用最近一次引用过的模板包（跨轮改稿仍然有图）。
  const history = [
    { role: 'user', content: '用这个模板做片子', templates: manyTemplates },
    { role: 'assistant', content: '已出分镜' },
    { role: 'user', content: '把 S03 的节奏改慢一点' },
  ]
  assert.equal(resolveTemplatePackage(history, history.at(-1)).length, 3)
  assert.equal(resolveTemplatePackage(history, history[0]).length, 3)
  assert.equal(resolveTemplatePackage([{ role: 'user', content: '没有模板' }], null), undefined)

  // 完全没有参考图的模板也要明确告诉模型「只能按说明复刻」，不能假装有图。
  const noImageText = describeTemplates([{ name: '纯文字风格', category: '风格', guide: '只有说明。', images: [] }])
  assert.match(noImageText, /参考图：没有/)
  assert.match(noImageText, /动手前先列出你提取到的视觉特征/)

  // 生成时必须带模板风格约束：图片 / 视频 / 动效三条链路共用同一段文字。
  const { buildTemplateStyleContract } = await server.ssrLoadModule('/src/features/template/styleContract.ts')
  const styleContract = buildTemplateStyleContract([
    { name: papercraft.name, category: papercraft.category, guide: papercraft.guide, images: ['/templates/papercraft/poster.jpg'] },
  ])
  assert.match(styleContract.prompt, /【模板风格约束/)
  assert.match(styleContract.prompt, /纸雕立体书/)
  assert.match(styleContract.prompt, /1 张模板参考图/)
  assert.ok(styleContract.prompt.length <= 700, '风格约束必须压到 700 字以内')
  assert.equal(buildTemplateStyleContract([]), undefined)
  const noImageContract = buildTemplateStyleContract([
    { name: '纯文字风格', category: '风格', guide: '风格：只有说明，没有参考图。', images: [] },
  ])
  assert.match(noImageContract.prompt, /没有参考图/)
  const longContract = buildTemplateStyleContract([
    {
      name: '长说明',
      category: '风格',
      guide: Array.from({ length: 80 }, (_, index) => `配色第 ${index} 条：主色 #123456，强调色 #abcdef。`).join('\n'),
      images: [],
    },
  ])
  assert.ok(longContract.prompt.length <= 700)

  const { MOTION_TEMPLATES } = await server.ssrLoadModule('/src/features/template/motionTemplateCatalog.ts')
  assert.ok(MOTION_TEMPLATES.length > 0)
  assert.ok(!MOTION_TEMPLATES.some((item) => item.id === 'motion-orbit-launch'))
  assert.ok(
    MOTION_TEMPLATES.every((item) => Boolean(item.cover || item.video || item.editable)),
    '动效模板库 模板必须至少有一项视觉依据',
  )

  const { buildAgentSystemPrompt } = await server.ssrLoadModule('/src/features/agent/prompt.ts')
  const prompt = buildAgentSystemPrompt({ mode: 'create', automation: 'auto', creativeEngine: 'animation' })
  assert.match(prompt, /禁止.*需要我继续吗/)
  assert.match(prompt, /完全模式：所有未定细节按推荐值自行决定/)
  assert.match(prompt, /整片用新模板重做/)
  assert.match(prompt, /「模板包」/)
  assert.match(prompt, /先真正看图再动手/)
  assert.match(prompt, /首帧已成立/)
  assert.match(prompt, /首帧状态 \/ 视觉事件 \/ 落点/)
  assert.match(prompt, /选中时间轴片段时.*按片段真实类型处理/)
  assert.match(prompt, /所有模式与引擎都可使用以上全部工具/)
  assert.match(prompt, /同一轮可混合选择/)
  assert.match(prompt, /无需用户切换模式或分开选择/)
  assert.doesNotMatch(prompt, /模式边界/)
  assert.doesNotMatch(prompt, /切换到「AIGC 模式」/)
  const aigcPrompt = buildAgentSystemPrompt({ mode: 'create', automation: 'default', creativeEngine: 'aigc' })
  assert.match(aigcPrompt, /当前默认走 AIGC 链路/)
  assert.match(aigcPrompt, /不需要切换模式/)
  assert.doesNotMatch(aigcPrompt, /AIGC 模式只能修改图片、视频、音频等 AIGC 片段/)
  assert.doesNotMatch(aigcPrompt, /切换到「动画模式」/)
  const chatPrompt = buildAgentSystemPrompt({ mode: 'chat', automation: 'default' })
  assert.match(chatPrompt, /「要不要继续」不是需要拍板的问题/)
  assert.match(chatPrompt, /所有模式已开放完整工具集/)
  assert.match(chatPrompt, /同样拥有全部工具与完整权限/)
  assert.match(chatPrompt, /不要调用 suggest_create_mode 或输出 onestep-mode-handoff/)

  // 剪辑台改稿同样受成片规范约束：不能把首帧改回空白，也不能删掉本镜的视觉事件。
  const motionEditPrompt = revision.buildMotionEditSystemPrompt([{
    id: 'clip-1',
    name: 'S01',
    kind: 'motion',
    motionId: 'motion_a48ac158ccf54819',
    trackId: 'track-1',
    trackName: '轨道 1',
    start: 0,
    duration: 6,
  }])
  const animationEditPrompt = revision.buildAnimationEditSystemPrompt([animation])
  for (const [label, text] of [['动效工程', motionEditPrompt], ['代码动画', animationEditPrompt]]) {
    assert.match(text, /改稿必须守住成片规范/, `${label}改稿提示必须带成片规范`)
    assert.match(text, /不得把首帧改成空白/, `${label}改稿提示必须守住首帧`)
    assert.match(text, /stepframe-motion\/v1/, `${label}改稿提示必须带规范版本号`)
  }

  // 引擎路由规则必须写进设置页「创作流程」官方 Skill，所有用户默认一致，不能只修这一次对话。
  const pipelineVideoSkill = readFileSync(new URL('../skills/pipeline/06-video.md', import.meta.url), 'utf8')
  const pipelineReadme = readFileSync(new URL('../skills/pipeline/README.md', import.meta.url), 'utf8')
  const creationFlowDoc = readFileSync(new URL('../docs/creation-flow.md', import.meta.url), 'utf8')
  for (const [label, text] of [
    ['第 6 环视频生成 Skill', pipelineVideoSkill],
    ['创作流程 README', pipelineReadme],
    ['创作流程规范', creationFlowDoc],
  ]) {
    assert.match(text, /AIGC 模式优先|AIGC 模式默认/, `${label} 必须写清 AIGC 模式默认链路`)
    assert.match(text, /动画模式优先|动画模式默认/, `${label} 必须写清动画模式默认链路`)
    assert.match(text, /全权限开放/, `${label} 必须写清所有 Agent 全权限开放`)
    assert.match(text, /混选/, `${label} 必须写清混选按片段类型处理`)
    assert.match(text, /不需要切换模式|无需(?:用户)?切换模式|不再要求用户先切换模式/, `${label} 必须说明不需要切换模式`)
    assert.match(text, /原位替换/, `${label} 必须说明生成后原位替换`)
    assert.match(text, /motionId/, `${label} 必须说明替换后清除旧工程绑定`)
    assert.doesNotMatch(text, /模式边界|禁止混选|只能修改图片|只能修改动效|切换到「AIGC 模式」|切换到「动画模式」/, `${label} 不得残留旧的模式硬拦截`)
  }
  assert.match(pipelineVideoSkill, /点名镜号只覆盖该镜/)
  assert.match(pipelineVideoSkill, /逐镜混合引擎/)
  assert.doesNotMatch(pipelineVideoSkill, /hyperframes|openmotion/i, '用户可见流程 Skill 不得出现第三方字样')

  const { BUILTIN_DISTILLED_SKILLS } = await server.ssrLoadModule('/src/features/skill/library/builtin.ts')
  const { MAX_ACTIVE_SKILLS } = await server.ssrLoadModule('/src/stores/skillStore.ts')
  const gifSkills = BUILTIN_DISTILLED_SKILLS.filter((skill) => skill.id.startsWith('gif-'))
  assert.equal(gifSkills.length, 4)
  assert.equal(MAX_ACTIVE_SKILLS, 3)
  for (const skill of gifSkills) {
    assert.doesNotMatch(skill.content, /Stepframe 接入说明|Lemo-Opuscar|Punk-Posters/, `${skill.id} 正文不能残留外部接入说明或第三方品牌`)
    assert.match(skill.content, /镜头|关键帧|旁白|单页|字稿/, `${skill.id} 正文要保留可执行做法`)
    assert.match(skill.origin, /WoYun520\/gif-factory/)
    assert.match(skill.license, /素材|字体|案例/)
  }

  // 本机 Agent 没有宿主工具：改稿提示必须换成 /local/motion 接口，入轨用 onestep-motion-clip 块。
  const localMotionPrompt = revision.buildMotionEditSystemPrompt([{
    id: 'clip-1',
    name: 'S01',
    kind: 'motion',
    motionId: 'motion_a48ac158ccf54819',
    trackId: 'track-1',
    trackName: '轨道 1',
    start: 0,
    duration: 6,
  }], 'local')
  assert.match(localMotionPrompt, /\/local\/motion\/read/)
  assert.ok(!/直接用 write_motion_project/.test(localMotionPrompt), '本机 Agent 不能被要求调用宿主工具')
  assert.match(localMotionPrompt, /stepframe-motion\/v1/)
  const localRuntimePrompt = revision.buildLocalMotionRuntimePrompt()
  assert.match(localRuntimePrompt, /\/local\/motion\/create/)
  assert.match(localRuntimePrompt, /\/local\/motion\/write/)
  assert.match(localRuntimePrompt, /```onestep-motion-clip/)
  assert.match(localRuntimePrompt, /```onestep-timeline/)
  assert.match(localRuntimePrompt, /已有片段的 duration 同步/, '本机动效提示必须要求改稿后同步已有片段时间轴时长')

  const { extractAgentMotionClips, stripAgentControlBlocks } = await server.ssrLoadModule('/src/features/agent/tools.ts')
  const motionClips = extractAgentMotionClips(
    '已建好工程。\n```onestep-motion-clip\n{"motionId":"motion_abc123","name":"S01 标题","start":0,"duration":6}\n```',
  )
  assert.equal(motionClips.length, 1)
  assert.equal(motionClips[0].motionId, 'motion_abc123')
  assert.equal(motionClips[0].duration, 6)
  assert.equal(motionClips[0].start, 0)
  assert.equal(
    extractAgentMotionClips('```onestep-motion-clip\n{"motionId":"../etc/passwd"}\n```').length,
    0,
    'motionId 必须符合 motion_* 形式，不能写任意路径',
  )
  assert.ok(
    !stripAgentControlBlocks('已建好。\n```onestep-motion-clip\n{"motionId":"motion_abc123"}\n```').includes('onestep-motion-clip'),
    '控制块不能显示给用户',
  )

  // 剪辑台面板很窄：Agent 菜单必须收进视口，上方放不下就翻到下方。
  const { placePopover } = await server.ssrLoadModule('/src/features/ui/popoverPlacement.ts')
  const clippedMenu = placePopover({
    button: { top: 800, right: 1200, bottom: 830, left: 1160 },
    anchorLeft: 1154,
    menuWidth: 320,
    menuHeight: 367,
    viewportWidth: 1440,
    viewportHeight: 900,
    align: 'left',
  })
  assert.ok(clippedMenu)
  const menuRight = 1154 + Number.parseFloat(clippedMenu.left) + 320
  assert.ok(menuRight <= 1440 - 12 + 0.5, `菜单右边缘 ${menuRight} 超出了视口`)
  assert.ok(Number.parseFloat(clippedMenu.left) < 0, '靠右时应向左收，而不是继续向右顶')
  assert.equal(clippedMenu.bottom, 'calc(100% + 8px)')
  const flippedMenu = placePopover({
    button: { top: 40, right: 600, bottom: 70, left: 560 },
    anchorLeft: 556,
    menuWidth: 320,
    menuHeight: 367,
    viewportWidth: 1440,
    viewportHeight: 900,
    align: 'left',
  })
  assert.equal(flippedMenu?.top, 'calc(100% + 8px)', '上方空间不足时菜单应向下展开')
  assert.equal(flippedMenu?.bottom, 'auto')
  const tinyMenu = placePopover({
    button: { top: 400, right: 320, bottom: 430, left: 280 },
    anchorLeft: 276,
    menuWidth: 336,
    menuHeight: 200,
    viewportWidth: 320,
    viewportHeight: 700,
    align: 'right',
  })
  assert.equal(tinyMenu?.maxWidth, '296px', '窗口比菜单还窄时按视口宽度收边')

  // 配音优先：素材比镜头短时按比例慢放，导出/预览都不冻结尾帧。
  const { clipStretch, videoFrameTimestamps } = await server.ssrLoadModule('/src/features/edit/exportVideo.ts')
  assert.equal(clipStretch({ kind: 'video', duration: 2.9, trimStart: 2.2 }, 5.167), 1)
  assert.ok(Math.abs(clipStretch({ kind: 'video', duration: 8.08, trimStart: 0 }, 5.167) - 1.5636) < 0.01)
  assert.ok(Math.abs(clipStretch({ kind: 'video', duration: 6.26, trimStart: 0.6 }, 5.167) - 1.37) < 0.02)
  assert.equal(clipStretch({ kind: 'video', duration: 6.26 }, 0), 1)
  // 顺序解码游标的时间戳必须与逐帧取帧一致：只取片段可见帧、带 trimStart 偏移、慢放按倍率展开。
  const normalStamps = videoFrameTimestamps(
    { kind: 'video', start: 1, duration: 2, trimStart: 0.5 },
    4.167,
    10,
    50,
  )
  assert.equal(normalStamps.length, 20, '只解码片段可见的帧')
  assert.equal(normalStamps[0], 0.5)
  assert.ok(Math.abs(normalStamps.at(-1) - 2.4) < 1e-6)
  const slowStamps = videoFrameTimestamps(
    { kind: 'video', start: 0, duration: 8.08, trimStart: 0 },
    5.167,
    10,
    90,
  )
  assert.equal(slowStamps.length, 81)
  assert.ok(slowStamps.every((value, index) => index === 0 || value > slowStamps[index - 1]), '慢放取帧时间戳单调递增')
  assert.ok(slowStamps.at(-1) <= 5.167, '慢放不能读到素材尾帧之后')

  // 通用模式：由 AI 按片段类型选择链路，不预设具体引擎；混选同样不再拒绝。
  assert.equal(revision.validateSelectedClipMode([image, video, audio], 'general'), null)
  assert.equal(revision.validateSelectedClipMode([motion, animation], 'general'), null)
  assert.equal(revision.validateSelectedClipMode([motion], 'general', { requestedAigcConversion: true }), null)
  assert.equal(revision.validateSelectedClipMode([image, motion], 'general'), null)
  const generalMotionPrompt = revision.buildMotionEditSystemPrompt([motion], 'builtin', { generalMode: true })
  assert.match(generalMotionPrompt, /当前处于通用模式/)
  assert.match(generalMotionPrompt, /明确要求改用 AIGC/)
  assert.match(generalMotionPrompt, /不需要用户切换模式/)
  assert.doesNotMatch(generalMotionPrompt, /当前处于动画模式/)
  const animationMotionPrompt = revision.buildMotionEditSystemPrompt([motion], 'builtin')
  assert.match(animationMotionPrompt, /当前处于动画模式/)
  assert.match(animationMotionPrompt, /不需要用户切换模式/)
  assert.doesNotMatch(animationMotionPrompt, /切换到「AIGC 模式」/)

  // 通用模式的对话路由：不绕过模型直接进入附件素材编辑；只有 AIGC 模式保留直改。
  const directAttachmentEditInput = {
    content: '把这张图改成夜景',
    attachments: [{
      id: 'att-general-1',
      kind: 'image',
      name: 'product.png',
      mime: 'image/png',
      size: 12,
      url: 'https://mock.local/product.png',
      createdAt: 1,
    }],
  }
  assert.equal(routing.routeConversationRequest({ ...directAttachmentEditInput, creativeEngine: 'general' }), 'agent')
  assert.equal(routing.routeConversationRequest({ ...directAttachmentEditInput, creativeEngine: 'animation' }), 'agent')
  assert.equal(routing.routeConversationRequest({ ...directAttachmentEditInput, creativeEngine: 'aigc' }), 'attachment-media')

  // 通用模式的并发与工具/提示词契约：未决定链路时按保守的 2 路；逐镜 engine 进入统一归一化。
  assert.equal(productionModule.generationConcurrencyForEngine('general'), 2)
  assert.equal(productionModule.generationConcurrencyForEngine('animation'), 2)
  assert.equal(productionModule.generationConcurrencyForEngine('aigc'), 5)
  const normalizedGeneralStoryboard = productionModule.normalizeStoryboardToolInput({
    title: '通用模式两镜',
    brief: '由 AI 决定代码动画或 AIGC',
    continuity: '同一品牌背景',
    storyboard_text: 'S01 动画开场\nS02 AIGC 产品特写',
    aspect_ratio: '16:9',
    resolution: '768P',
    delivery: 'full',
    shots: [
      { id: 'S01', prompt: 'S01 动画标题', duration: 4, engine: 'animation' },
      { id: 'S02', prompt: 'S02 写实产品', duration: 4, engine: 'aigc' },
    ],
  })
  assert.deepEqual(normalizedGeneralStoryboard.shots.map((shot) => shot.engine), ['animation', 'aigc'])
  assert.equal(engineIntent.engineLabel('general'), '通用模式')
  assert.equal(engineIntent.engineLabel('animation'), '动画工程')
  assert.equal(engineIntent.engineLabel('aigc'), 'AIGC')
  const generalScopedIntent = engineIntent.engineIntentForMessage('S02 用 AIGC 生成，其余用动画')
  assert.equal(generalScopedIntent.explicit, true)
  assert.equal(generalScopedIntent.shotEngines.S02, 'aigc')
  assert.equal(generalScopedIntent.globalEngine, 'animation')
  assert.equal(generalScopedIntent.preferredEngine, undefined, '混合引擎指令不能把整轮工具排序偏到一侧')
  assert.equal(engineIntent.engineIntentForMessage('全部用动画模式').preferredEngine, 'animation')

  const generalSystemPrompt = promptModule.buildAgentSystemPrompt({
    mode: 'create',
    automation: 'default',
    creativeEngine: 'general',
  })
  assert.match(generalSystemPrompt, /创作对话 · 通用模式/)
  assert.match(generalSystemPrompt, /由你根据用户目标、参考素材与交付物自行判断/)
  assert.match(generalSystemPrompt, /每个 shot 必须显式填写 engine="animation" 或 engine="aigc"/)
  assert.match(generalSystemPrompt, /当前是通用模式/)
  assert.match(generalSystemPrompt, /不需要切换模式/)
  const generalFlowPrompt = createSkillModule.createFlowSystemPrompt({
    automation: 'default',
    creativeEngine: 'general',
  })
  assert.match(generalFlowPrompt, /创作对话 · 通用模式/)
  assert.doesNotMatch(
    generalFlowPrompt,
    new RegExp(createSkillModule.CREATE_FLOW_SKILL_NAME),
    '通用模式不能退回默认脚本 Skill 预设链路',
  )
  const generalTools = toolDefinitionsModule.agentToolsForMode('create', 'general')
  assert.deepEqual(
    generalTools.map((tool) => tool.function.name),
    toolDefinitionsModule.AGENT_NATIVE_TOOLS.map((tool) => tool.function.name),
    '通用模式无显式偏好时保持工具自然顺序',
  )
  const prepareStoryboardTool = generalTools.find((tool) => tool.function.name === 'prepare_storyboard')
  const shotEngineSchema = prepareStoryboardTool?.function.parameters?.properties?.shots?.items?.properties?.engine
  assert.deepEqual(shotEngineSchema?.enum, ['animation', 'aigc'], 'prepare_storyboard 必须支持逐镜 engine')
  const preferredAigcTools = toolDefinitionsModule.agentToolsForMode('create', 'general', 'aigc')
    .map((tool) => tool.function.name)
  assert.ok(preferredAigcTools.indexOf('generate_video') < preferredAigcTools.indexOf('create_motion_project'))
  const preferredAnimationTools = toolDefinitionsModule.agentToolsForMode('create', 'general', 'animation')
    .map((tool) => tool.function.name)
  assert.ok(preferredAnimationTools.indexOf('create_motion_project') < preferredAnimationTools.indexOf('generate_video'))

  // 三态创作引擎持久化：通用模式必须被记住，读回仍是 general。
  const { useChatModeStore } = await server.ssrLoadModule('/src/stores/chatModeStore.ts')
  const chatMode = useChatModeStore()
  chatMode.setCreativeEngine('general')
  assert.equal(JSON.parse(localStorage.getItem('onestep_chat_mode_v1') || '{}').creativeEngine, 'general')
  assert.equal(chatMode.isGeneral, true)
  assert.equal(chatMode.creativeEngineLabel, '通用模式')
  chatMode.setCreativeEngine('animation')
  assert.equal(JSON.parse(localStorage.getItem('onestep_chat_mode_v1') || '{}').creativeEngine, 'animation')
  chatMode.setCreativeEngine('general')

  console.log('✓ 对话路由、固定目标回写、GIF 工厂模板/预览/Skill、HappyWan 双模型协议/CLI/Agent 能力测试通过')
} finally {
  await server.close()
}
