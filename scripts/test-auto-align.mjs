/**
 * 自动逐字对齐入口回归（纯本地，不调用任何付费模型）。
 *
 * 覆盖：音频/画面素材判定、缺素材弹窗分支、@逐字对齐 提示词包装、
 * 输入框 @ 引用高亮，以及按钮/弹窗/注入链路的源码接线。
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'vite'

const server = await createServer({
  server: { middlewareMode: true, watch: null },
  appType: 'custom',
  logLevel: 'error',
})

function projectWith(tracks) {
  return {
    id: 'prj_auto_align',
    name: '自动对齐测试片',
    aspectRatio: '16:9',
    resolution: '1080P',
    fps: 30,
    createdAt: 1,
    updatedAt: 1,
    assets: [],
    captions: [],
    tracks,
  }
}

function clip(id, kind, name) {
  return { id, kind, name, url: `/generated/${kind}/${id}`, start: 0, duration: 3 }
}

try {
  const {
    AUTO_ALIGN_MENTION,
    autoAlignMaterialState,
    buildAutoAlignPrompt,
    buildAutoAlignPlan,
  } = await server.ssrLoadModule('/src/features/edit/autoAlign.ts')
  const { splitMentionSegments } = await server.ssrLoadModule('/src/composables/useMentionRefs.ts')

  assert.equal(AUTO_ALIGN_MENTION, '@逐字对齐')

  // 空项目：音频与画面都缺，点击按钮应弹窗引导
  assert.deepEqual(autoAlignMaterialState(projectWith([])), {
    hasAudio: false,
    hasVisual: false,
    ready: false,
    missing: ['audio', 'visual'],
  })
  assert.deepEqual(autoAlignMaterialState(null).missing, ['audio', 'visual'])

  // 空轨道不算已有素材
  const emptyTracks = projectWith([
    { id: 'trk_a', kind: 'audio', name: '音频', clips: [] },
    { id: 'trk_v', kind: 'video', name: '画面', clips: [] },
  ])
  assert.equal(autoAlignMaterialState(emptyTracks).ready, false)

  // 只有音频：缺画面
  const audioOnly = projectWith([
    { id: 'trk_a', kind: 'audio', name: '旁白', clips: [clip('c1', 'audio', '旁白 1')] },
  ])
  assert.deepEqual(autoAlignMaterialState(audioOnly), {
    hasAudio: true,
    hasVisual: false,
    ready: false,
    missing: ['visual'],
  })

  // 只有画面：缺音频；放在画面轨里的音频片段也不能冒充音频轨
  const visualOnly = projectWith([
    {
      id: 'trk_v',
      kind: 'video',
      name: '画面',
      clips: [
        clip('c2', 'video', '镜头 1'),
        clip('c3', 'audio', '误放到画面轨的音频'),
      ],
    },
  ])
  assert.deepEqual(autoAlignMaterialState(visualOnly), {
    hasAudio: false,
    hasVisual: true,
    ready: false,
    missing: ['audio'],
  })

  // 音频轨 + 任意画面类型（video / image / animation / motion）都满足条件
  for (const visualKind of ['video', 'image', 'animation', 'motion']) {
    const state = autoAlignMaterialState(projectWith([
      { id: 'trk_a', kind: 'audio', name: '旁白', clips: [clip('a', 'audio', '旁白')] },
      { id: 'trk_v', kind: 'video', name: '画面', clips: [clip('v', visualKind, `画面-${visualKind}`)] },
    ]))
    assert.deepEqual(state, {
      hasAudio: true,
      hasVisual: true,
      ready: true,
      missing: [],
    }, `${visualKind} 应视为可对齐画面`)
  }

  // 弹窗内已选上传文件同样参与两侧判定：只有音频+画面同时具备才可确认
  assert.equal(autoAlignMaterialState(projectWith([]), { audioUploaded: true }).ready, false)
  assert.equal(autoAlignMaterialState(projectWith([]), { visualUploaded: true }).ready, false)
  assert.deepEqual(autoAlignMaterialState(projectWith([]), { audioUploaded: true }).missing, ['visual'])
  assert.deepEqual(autoAlignMaterialState(projectWith([]), { visualUploaded: true }).missing, ['audio'])
  assert.equal(autoAlignMaterialState(projectWith([]), { audioUploaded: true, visualUploaded: true }).ready, true)
  assert.equal(autoAlignMaterialState(audioOnly, { visualUploaded: true }).ready, true)
  assert.equal(autoAlignMaterialState(visualOnly, { audioUploaded: true }).ready, true)
  assert.equal(autoAlignMaterialState(audioOnly, { audioUploaded: true }).ready, false)
  assert.equal(autoAlignMaterialState(visualOnly, { visualUploaded: true }).ready, false)

  // 叠加轨上的画面片段也计入画面素材
  const overlayState = autoAlignMaterialState(projectWith([
    { id: 'trk_a', kind: 'audio', name: '旁白', clips: [clip('a', 'audio', '旁白')] },
    { id: 'trk_o', kind: 'overlay', name: '叠加', clips: [clip('m', 'motion', '标题动效')] },
  ]))
  assert.equal(overlayState.ready, true)

  // 提示词：以 @逐字对齐 开头，带项目与素材摘要，要求真实逐字时间 / 回写字幕 / 不重生成
  const readyProject = projectWith([
    { id: 'trk_a', kind: 'audio', name: '旁白', clips: [clip('a1', 'audio', '旁白 01'), clip('a2', 'audio', '旁白 02')] },
    { id: 'trk_v', kind: 'video', name: '画面', clips: [clip('v1', 'motion', '镜头一')] },
  ])
  const readyPrompt = buildAutoAlignPrompt(readyProject)
  assert.ok(readyPrompt.startsWith(AUTO_ALIGN_MENTION))
  assert.match(readyPrompt, /《自动对齐测试片》/)
  assert.match(readyPrompt, /「旁白 01」、 「旁白 02」|「旁白 01」、「旁白 02」/)
  assert.match(readyPrompt, /「镜头一」/)
  assert.match(readyPrompt, /本机语音模型转写/)
  assert.match(readyPrompt, /word-timestamps/)
  assert.match(readyPrompt, /不要按字数估算/)
  assert.match(readyPrompt, /不要重新生成配音或画面/)
  assert.match(readyPrompt, /回写到项目字幕 captions/)
  assert.match(readyPrompt, /不切在词中间/)
  assert.match(readyPrompt, /不要为此编写临时脚本/)
  assert.match(readyPrompt, /保存弹窗/)
  assert.doesNotMatch(readyPrompt, /尚未检测到画面片段/)

  // 缺画面时提示词明确说明当前没有画面，不迫使 Agent 编造
  const missingVisualPrompt = buildAutoAlignPrompt(audioOnly)
  assert.match(missingVisualPrompt, /音频旁白：「旁白 1」/)
  assert.match(missingVisualPrompt, /画面轨道：（暂无画面片段）/)
  assert.match(missingVisualPrompt, /尚未检测到画面片段/)
  const emptyPrompt = buildAutoAlignPrompt(null)
  assert.match(emptyPrompt, /《未命名项目》/)
  assert.match(emptyPrompt, /（暂无音频片段）/)

  // 对齐计划：真实逐字时间回写原字幕，画面切点吸附到口播停顿
  const planProject = projectWith([
    {
      id: 'trk_a',
      kind: 'audio',
      name: '旁白',
      clips: [{ ...clip('a1', 'audio', '旁白'), start: 0, duration: 6 }],
    },
    {
      id: 'trk_v',
      kind: 'video',
      name: '画面',
      clips: [
        { ...clip('v1', 'video', '镜头一'), start: 0, duration: 2 },
        { ...clip('v2', 'video', '镜头二'), start: 2, duration: 4 },
      ],
    },
  ])
  planProject.assets = [
    { id: 'ast_v1', kind: 'video', name: '镜头一', url: '/generated/v1.mp4', duration: 8, createdAt: 1 },
    { id: 'ast_v2', kind: 'video', name: '镜头二', url: '/generated/v2.mp4', duration: 8, createdAt: 1 },
  ]
  planProject.tracks[1].clips[0].assetId = 'ast_v1'
  planProject.tracks[1].clips[1].assetId = 'ast_v2'
  planProject.captions = [
    { id: 'cap1', text: '你好', start: 4.5, duration: 2 },
    { id: 'cap2', text: '世界', start: 6.5, duration: 2 },
  ]
  const plan = buildAutoAlignPlan(planProject, [
    {
      clipId: 'a1',
      clipStart: 0,
      clipDuration: 6,
      trimStart: 0,
      language: 'zh',
      cues: [
        { start: 0.2, end: 0.9, text: '你好' },
        { start: 2.2, end: 2.9, text: '世界' },
      ],
      words: [
        { text: '你', start: 0.2, end: 0.45 },
        { text: '好', start: 0.45, end: 0.9 },
        { text: '世', start: 2.2, end: 2.5 },
        { text: '界', start: 2.5, end: 2.9 },
      ],
    },
  ])
  assert.equal(plan.captionMode, 'aligned-existing')
  assert.equal(plan.captions.length, 2)
  assert.equal(plan.captions[0].text, '你好')
  assert.ok(Math.abs(plan.captions[0].start - 0.2) < 0.01)
  assert.ok(Math.abs(plan.captions[1].start - 2.2) < 0.01)
  assert.equal(plan.stats.words, 4)
  assert.equal(plan.stats.visualCuts, 1)
  // 切点从 2.0s 吸附到下一句开口 2.2s，前后两个片段同步调整
  const v1 = plan.cuts.find((cut) => cut.clipId === 'v1')
  const v2 = plan.cuts.find((cut) => cut.clipId === 'v2')
  assert.ok(v1 && v2)
  assert.ok(Math.abs(v1.duration - 2.2) < 0.01)
  assert.ok(Math.abs(v2.start - 2.2) < 0.01)
  assert.ok(Math.abs(v2.duration - 3.8) < 0.01)

  // 无字幕时直接按本机转写生成字幕
  const asrPlan = buildAutoAlignPlan(
    projectWith([{ id: 'trk_a', kind: 'audio', name: '旁白', clips: [clip('a1', 'audio', '旁白')] }]),
    [
      {
        clipStart: 1,
        clipDuration: 4,
        cues: [{ start: 0.1, end: 1.2, text: '第一句' }],
        words: [
          { text: '第', start: 0.1, end: 0.3 },
          { text: '一', start: 0.3, end: 0.6 },
          { text: '句', start: 0.6, end: 1.2 },
        ],
      },
    ],
  )
  assert.equal(asrPlan.captionMode, 'asr')
  assert.equal(asrPlan.captions.length, 1)
  assert.ok(Math.abs(asrPlan.captions[0].start - 1.1) < 0.01)
  assert.ok(asrPlan.warnings.some((warning) => /没有画面片段/.test(warning)))

  // 原生工具与执行链路接线：Agent 收到 @逐字对齐 后必须能真正落盘
  const { agentToolsForMode, presentAgentToolCall } = await server.ssrLoadModule('/src/features/agent/toolDefinitions.ts')
  const tool = agentToolsForMode('create', 'aigc').find((item) => item.function.name === 'auto_align')
  assert.ok(tool, '应提供原生 auto_align 工具')
  assert.equal(presentAgentToolCall({ name: 'auto_align', args: {} }).title, '自动逐字对齐')
  const agentStoreSource = readFileSync('src/stores/agentStore.ts', 'utf8')
  assert.match(agentStoreSource, /call\.name === 'auto_align'/)
  assert.match(agentStoreSource, /\/local\/transcribe/)
  assert.match(agentStoreSource, /buildAutoAlignPlan\(/)
  assert.match(agentStoreSource, /applyAutoAlign\(/)
  const storeSource = readFileSync('src/stores/editProjectStore.ts', 'utf8')
  assert.match(storeSource, /function applyAutoAlign/)
  assert.match(agentStoreSource, /async function performAutoAlign/, '自动逐字对齐必须走可复用的宿主执行入口')
  assert.match(agentStoreSource, /宿主已自动执行逐字对齐/, '本机 CLI 路径也要在收到 @逐字对齐 时先执行原生对齐')
  assert.match(agentStoreSource, /自动走一遍逐字对齐/, '同时生成画面和旁白时交付前应自动逐字对齐')
  assert.match(agentStoreSource, /markGeneratedTurnMedia/, '生成画面与旁白时要记录本轮生成素材并触发交付前对齐')
  const serverSource = readFileSync('server/local/server.mjs', 'utf8')
  assert.match(serverSource, /function resolveTranscribeFile/)
  assert.match(serverSource, /function handleTranscribe/)
  const localPromptSource = readFileSync('server/local/agents.mjs', 'utf8')
  assert.match(localPromptSource, /宿主已在本轮开始前用原生 auto_align 完成本机语音模型转写/, '本机 CLI 提示词要说明宿主已执行对齐，避免重复转写或另存副本')
  assert.match(localPromptSource, /禁止为逐字对齐创建任何临时脚本/, '本机 CLI 提示词要禁止为对齐生成临时脚本')
  assert.match(localPromptSource, /保存弹窗/, '对齐产物跟随项目存储，不触发下载保存弹窗')

  // 输入框高亮：@逐字对齐 必须被识别为引用 token，且不影响已有引用
  const segments = splitMentionSegments(`${AUTO_ALIGN_MENTION} 请执行 @素材1`, [AUTO_ALIGN_MENTION, '@素材1'])
  assert.deepEqual(
    segments.filter((item) => item.mention).map((item) => item.text),
    [AUTO_ALIGN_MENTION, '@素材1'],
  )
  assert.equal(segments[0].mention, true)
  assert.equal(segments.map((item) => item.text).join(''), `${AUTO_ALIGN_MENTION} 请执行 @素材1`)

  // 源码接线：时间轴按钮 → EditStudio 弹窗/上传/注入 → StudioChat 草稿 → AgentComposer 内置 @ 项
  const timelineSource = readFileSync('src/components/edit/TimelineTracks.vue', 'utf8')
  assert.match(timelineSource, /自动逐字对齐/)
  assert.match(timelineSource, /@click="\$emit\('auto-align'\)"/)
  assert.match(timelineSource, /autoAlignMaterialState/)

  const studioSource = readFileSync('src/views/EditStudio.vue', 'utf8')
  assert.match(studioSource, /@auto-align="openAutoAlign"/)
  assert.match(studioSource, /上传需要对齐的视频的音频/)
  assert.match(studioSource, /上传需要对齐的画面素材/)
  assert.match(studioSource, /autoAlignDialogState\.value\.ready/, '弹窗确认必须要求音频与画面两侧同时存在')
  assert.doesNotMatch(studioSource, /补充对齐的画面素材（可选）/, '画面素材不再是可选上传')
  assert.doesNotMatch(studioSource, /不上传也会先把提示词写入对话框/)
  assert.match(studioSource, /confirmAutoAlign/)
  assert.match(studioSource, /buildAutoAlignPrompt/)
  assert.match(studioSource, /insertAutoAlignPrompt/)

  const chatSource = readFileSync('src/components/edit/StudioChat.vue', 'utf8')
  assert.match(chatSource, /function insertAutoAlignPrompt/)
  assert.match(chatSource, /defineExpose\(\{ focusComposer, insertAutoAlignPrompt \}\)/)

  const composerSource = readFileSync('src/components/agent/AgentComposer.vue', 'utf8')
  assert.match(composerSource, /AUTO_ALIGN_MENTION/)
  assert.match(composerSource, /key: 'builtin-auto-align'/)
  assert.match(composerSource, /label: '自动逐字对齐'/)

  console.log('test-auto-align: ok')
} finally {
  await server.close()
}
