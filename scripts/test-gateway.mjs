/**
 * 外部 Agent 网关回归（/local/v1）。
 *
 * 只跑「不花钱」的路径：manifest、鉴权、规范校验、预演产物、幂等、取消语义、
 * MCP 协议与 CLI 输出。真正渲染耗时且依赖 ffmpeg/Remotion，由 test:pipeline 覆盖。
 */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-gateway-'))
process.env.ONESTEP_DATA_DIR = dataDir
process.env.ONESTEP_GATEWAY_TOKEN = ''
delete process.env.ONESTEP_GATEWAY_TOKEN

const { startServer } = await import('../server/local/server.mjs')

// 预置一个动效工程，验证 motionId 必须真实存在（列表来自 motion-projects 目录）。
fs.mkdirSync(path.join(dataDir, 'motion-projects', 'motion_test'), { recursive: true })
fs.writeFileSync(
  path.join(dataDir, 'motion-projects', 'motion_test', 'project.json'),
  JSON.stringify({ id: 'motion_test', name: '测试动效', width: 1920, height: 1080, duration: 6, updatedAt: Date.now() }),
)

const server = await startServer({ port: 0, open: false, quiet: true })
const base = server.url
const tokenFile = path.join(dataDir, 'generated', 'gateway', 'token')
const token = fs.readFileSync(tokenFile, 'utf8').trim()

const headers = (extra = {}) => ({ Authorization: `Bearer ${token}`, ...extra })

async function request(pathname, { method = 'GET', body, auth = true, extraHeaders = {} } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(auth ? headers() : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  let data = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }
  return { status: response.status, data }
}

const flowStages = [
  { id: 'intake', status: 'done', output: '创作简报：一句话、受众、时长、画幅与声音方向已确认。' },
  { id: 'director', status: 'done', output: '导演阐述：一个情绪、母题、物件、打破与最终画面已定。' },
  { id: 'script', status: 'done', output: '逐镜分镜脚本：S01 提出问题，S02 给出落点。' },
  { id: 'lookbook', status: 'done', output: '视觉设定：统一色温、构图与角色/产品连续性。' },
  { id: 'keyframes', status: 'done', output: '关键帧预演：每镜首帧与字幕位置已核对。' },
]
const flow = { stages: flowStages }

const brief = {
  title: '示例：并行创作',
  resolution: '2K',
  flow,
  shots: [
    { id: 'S01', narration: '先说清楚问题，再动手。', caption: '先说清楚问题', duration: 4 },
    { id: 'S02', narration: '第二步才是画面。', duration: 3 },
  ],
}

const codes = (result) => (result.data.violations || []).map((item) => item.code)

try {
  // 1. 健康检查不需要 Token；manifest / 任务接口必须带 Token。
  const health = await request('/local/v1/health', { auth: false })
  assert.equal(health.status, 200)
  assert.equal(health.data.ok, true)
  assert.equal(health.data.authRequired, true)
  assert.equal(health.data.auth, false)
  assert.equal(health.data.runtime.ffmpeg, true)

  const unauth = await request('/local/v1/manifest', { auth: false })
  assert.equal(unauth.status, 401)
  assert.equal(unauth.data.error.code, 'E_UNAUTHORIZED')

  const wrong = await request('/local/v1/manifest', { extraHeaders: { Authorization: 'Bearer nope' }, auth: false })
  assert.equal(wrong.status, 401)

  const blocked = await request('/local/v1/manifest', { extraHeaders: { Origin: 'https://evil.example.com' } })
  assert.equal(blocked.status, 403)
  assert.equal(blocked.data.error.code, 'E_ORIGIN_REJECTED')

  // 2. manifest 是外部 Agent 的唯一说明书：流程、规则、限制、示例都要在。
  const manifest = await request('/local/v1/manifest')
  assert.equal(manifest.status, 200)
  assert.equal(manifest.data.name, 'Stepframe')
  assert.equal(manifest.data.policy, 'stepframe-film/v1')
  assert.ok(manifest.data.rules.length >= 6)
  assert.ok(manifest.data.rules.some((rule) => rule.code === 'E_NARRATION_MISSING'))
  assert.ok(manifest.data.flow.some((step) => step.id === 'validate'))
  assert.equal(manifest.data.defaults.resolution, '2K')
  assert.equal(manifest.data.defaults.fps, 60)
  assert.equal(manifest.data.defaults.agentVideoModel, 'HappyWan')
  assert.equal(manifest.data.agentVideoModel.agentVideoModel, 'HappyWan')
  assert.ok(manifest.data.flow.some((step) => step.id === 'agent-settings'))
  assert.match(manifest.data.agentPrompt.join('\n'), /视频默认模型/)
  assert.equal(manifest.data.limits.maxShots, 60)
  assert.ok(manifest.data.entrypoints.mcp.includes('stepframe'))
  assert.ok(manifest.data.agentPrompt.length >= 5)
  assert.match(manifest.data.examples.render, /\/local\/v1\/films/)
  assert.equal(manifest.data.creationFlow.policy, 'stepframe-pipeline/v1')
  assert.equal(manifest.data.creationFlow.stages.length, 9)
  assert.ok(manifest.data.creationFlow.fingerprint)
  assert.ok(manifest.data.creationFlow.recommendedStages.includes('intake'))
  assert.ok(manifest.data.creationFlow.recommendedStages.includes('keyframes'))
  assert.equal(manifest.data.creationFlow.recommendedBriefField, 'flow.stages')
  assert.ok(!manifest.data.rules.some((rule) => rule.code === 'E_CREATION_FLOW_INCOMPLETE'))
  assert.ok(!manifest.data.rules.some((rule) => rule.code === 'E_STAGE_SKIP'))
  assert.ok(!manifest.data.rules.some((rule) => rule.code === 'E_MODEL_OVERRIDE'))
  assert.match(manifest.data.summary, /完整权限/)
  assert.match(manifest.data.summary, /9 环创作指导/)
  assert.match(manifest.data.agentPrompt.join('\n'), /设置页 9 环/)
  assert.match(manifest.data.agentPrompt.join('\n'), /可作为参考/)
  assert.match(manifest.data.agentPrompt.join('\n'), /flow\.stages/)
  assert.match(manifest.data.agentPrompt.join('\n'), /不会被拒绝/)
  assert.ok(manifest.data.flow.some((step) => step.id === 'creation-flow'))
  assert.equal(manifest.data.motionStandard.id, 'stepframe-motion/v1', '外部网关 manifest 必须携带同一份成片规范')
  assert.match(manifest.data.motionStandard.contract, /成片契约/)
  assert.match(manifest.data.motionStandard.selfCheck, /写回前自查/)
  assert.match(manifest.data.agentPrompt.join('\n'), /stepframe-motion\/v1/)

  const initialAgentSettings = await request('/local/v1/agent-settings')
  assert.equal(initialAgentSettings.status, 200)
  assert.equal(initialAgentSettings.data.agentSettings.agentVideoModel, 'HappyWan')
  assert.ok(initialAgentSettings.data.agentSettings.options.some((item) => item.model === 'HappyWan-Prime'))
  assert.ok(initialAgentSettings.data.agentSettings.options.some((item) => item.model === 'MiniMax-H3'))
  assert.equal(initialAgentSettings.data.agentSettings.options.find((item) => item.model === 'HappyWan')?.supportsSmartVideoDuration, true)
  assert.equal(initialAgentSettings.data.agentSettings.options.find((item) => item.model === 'MiniMax-H3')?.supportsSmartVideoDuration, false)
  assert.ok(initialAgentSettings.data.agentSettings.rules.some((rule) => rule.includes('智能时长')))

  // 设置页切换默认视频模型后，外部网关与 CLI / MCP 立即读到同一份配置，9 环门禁不变。
  const badAgentSettings = await request('/local/agent-settings', {
    method: 'POST',
    body: { agentVideoModel: 'gpt-video' },
  })
  assert.equal(badAgentSettings.status, 400)
  assert.equal(badAgentSettings.data.error.code, 'E_AGENT_SETTINGS_INVALID')
  const saveAgentSettings = await request('/local/agent-settings', {
    method: 'POST',
    body: { agentVideoModel: 'MiniMax-H3' },
  })
  assert.equal(saveAgentSettings.status, 200)
  assert.equal(saveAgentSettings.data.agentSettings.agentVideoModel, 'MiniMax-H3')
  const switchedAgentSettings = await request('/local/v1/agent-settings')
  assert.equal(switchedAgentSettings.data.agentSettings.agentVideoModel, 'MiniMax-H3')
  const switchedManifest = await request('/local/v1/manifest')
  assert.equal(switchedManifest.data.defaults.agentVideoModel, 'MiniMax-H3')
  assert.equal(switchedManifest.data.creationFlow.stages.length, 9)
  const resetAgentSettings = await request('/local/agent-settings', {
    method: 'POST',
    body: { agentVideoModel: 'HappyWan' },
  })
  assert.equal(resetAgentSettings.status, 200)
  assert.equal(resetAgentSettings.data.agentSettings.agentVideoModel, 'HappyWan')

  const currentFlow = await request('/local/v1/creation-flow')
  assert.equal(currentFlow.status, 200)
  assert.equal(currentFlow.data.stages.length, 9)
  assert.equal(currentFlow.data.fingerprint, manifest.data.creationFlow.fingerprint)
  assert.equal(currentFlow.data.motionStandard.id, 'stepframe-motion/v1', 'creation-flow 也必须附带同一份成片规范')

  // 设置页发布自定义 Skill 后，外部入口立即读到同一份配置与指纹。
  const customStages = currentFlow.data.stages.map((stage) =>
    stage.stageId === 'director'
      ? {
          ...stage,
          skillName: 'Stepframe-自定义导演',
          name: '导演构思',
          content: '自定义导演规范：五个锚点必须形成闭环，并给出唯一打破点。',
          isDefault: false,
        }
      : stage,
  )
  const partialPublish = await request('/local/creation-flow', {
    method: 'POST',
    body: { version: 'stepframe-pipeline/v1', stages: customStages.slice(0, 3) },
  })
  assert.equal(partialPublish.status, 400)
  assert.equal(partialPublish.data.error.code, 'E_CREATION_FLOW_INVALID')

  const publish = await request('/local/creation-flow', {
    method: 'POST',
    body: { version: 'stepframe-pipeline/v1', assignments: { director: 'upload:0' }, stages: customStages },
  })
  assert.equal(publish.status, 200)
  assert.equal(publish.data.creationFlow.customizedCount, 1)
  assert.notEqual(publish.data.creationFlow.fingerprint, currentFlow.data.fingerprint)

  const afterPublish = await request('/local/v1/creation-flow')
  assert.equal(afterPublish.data.stages.find((stage) => stage.stageId === 'director').skillName, 'Stepframe-自定义导演')
  assert.match(afterPublish.data.stages.find((stage) => stage.stageId === 'director').content, /五个锚点必须形成闭环/)
  const manifestAfterPublish = await request('/local/v1/manifest')
  assert.equal(manifestAfterPublish.data.creationFlow.fingerprint, publish.data.creationFlow.fingerprint)
  assert.match(manifestAfterPublish.data.agentPrompt.join('\n'), /Stepframe-自定义导演/)
  assert.match(manifestAfterPublish.data.creationFlow.stages.find((stage) => stage.stageId === 'director').content, /自定义导演规范/)

  // 外部 Agent 拥有完整权限：缺少、缺环、乱序、skipped、空产出与绕过参数都不会被拒绝。
  const { flow: _omitFlow, ...briefWithoutFlow } = brief
  const missingFlow = await request('/local/v1/validate', { method: 'POST', body: briefWithoutFlow })
  assert.equal(missingFlow.status, 200)
  assert.equal(missingFlow.data.ok, true)
  assert.equal(missingFlow.data.plan.creationFlow, null)
  assert.ok(!codes(missingFlow).some((code) => code.startsWith('E_CREATION_FLOW') || code === 'E_STAGE_SKIP'))

  const partialFlow = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, flow: { stages: flowStages.slice(0, 2) } },
  })
  assert.equal(partialFlow.status, 200)
  assert.equal(partialFlow.data.ok, true)
  assert.equal(
    partialFlow.data.plan.creationFlow.stages.find((stage) => stage.stageId === 'script').status,
    'pending',
  )

  const outOfOrder = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, flow: { stages: [flowStages[1], flowStages[0], ...flowStages.slice(2)] } },
  })
  assert.equal(outOfOrder.status, 200)
  assert.equal(outOfOrder.data.ok, true)

  const skippedStage = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, flow: { stages: flowStages.map((stage, index) => (index === 1 ? { ...stage, status: 'skipped' } : stage)) } },
  })
  assert.equal(skippedStage.status, 200)
  assert.equal(skippedStage.data.ok, true)
  assert.equal(
    skippedStage.data.plan.creationFlow.stages.find((stage) => stage.stageId === 'director').status,
    'skipped',
  )

  const noOutput = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, flow: { stages: flowStages.map((stage, index) => (index === 4 ? { ...stage, output: '' } : stage)) } },
  })
  assert.equal(noOutput.status, 200)
  assert.equal(noOutput.data.ok, true)

  const unknownStage = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, flow: { stages: [...flowStages, { id: 'unknown-stage', status: 'done', output: 'x' }] } },
  })
  assert.equal(unknownStage.status, 200)
  assert.ok(unknownStage.data.warnings.some((item) => item.code === 'W_CREATION_FLOW_STAGE_IGNORED'))

  const bypassFlow = await request('/local/v1/validate', { method: 'POST', body: { ...brief, skipCreationFlow: true } })
  assert.equal(bypassFlow.status, 200)
  assert.equal(bypassFlow.data.ok, true)
  assert.ok(bypassFlow.data.warnings.some((item) => item.code === 'W_FLOW_SKIP_IGNORED' && item.field === 'skipCreationFlow'))

  // 3. 规范校验：合格 brief 直接给出可核对的计划。
  const good = await request('/local/v1/validate', { method: 'POST', body: brief })
  assert.equal(good.status, 200)
  assert.equal(good.data.ok, true)
  assert.equal(good.data.plan.width, 2560)
  assert.equal(good.data.plan.height, 1440)
  assert.equal(good.data.plan.duration, 7)
  assert.equal(good.data.plan.shotCount, 2)
  assert.equal(good.data.plan.voice.mode, 'auto')
  assert.equal(good.data.plan.creationFlow.stages.length, 9)
  assert.deepEqual(
    good.data.plan.creationFlow.stages.filter((stage) => stage.status === 'done').map((stage) => stage.stageId),
    ['intake', 'director', 'script', 'lookbook', 'keyframes'],
  )
  assert.ok(good.data.creationFlow.stages.some((stage) => stage.skillName === 'Stepframe-自定义导演'))

  // 4. 跑偏的请求必须被拦住，并给出可修正的 code / fix。
  const noShots = await request('/local/v1/validate', { method: 'POST', body: { title: 'x' } })
  assert.equal(noShots.status, 422)
  assert.ok(codes(noShots).includes('E_SHOTS_MISSING'))

  const modelOverride = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, model: 'gpt-video', quantize: 'int8' },
  })
  assert.equal(modelOverride.status, 200)
  assert.equal(modelOverride.data.ok, true)
  assert.equal(
    modelOverride.data.warnings.filter((item) => item.code === 'W_MODEL_OVERRIDE_IGNORED').length,
    2,
  )
  assert.ok(!codes(modelOverride).includes('E_MODEL_OVERRIDE'))

  const skipStage = await request('/local/v1/validate', { method: 'POST', body: { ...brief, skipReview: true } })
  assert.equal(skipStage.status, 200)
  assert.equal(skipStage.data.ok, true)
  assert.ok(skipStage.data.warnings.some((item) => item.code === 'W_FLOW_SKIP_IGNORED'))

  const badResolution = await request('/local/v1/validate', { method: 'POST', body: { ...brief, resolution: '8K' } })
  assert.equal(badResolution.status, 422)
  assert.ok(codes(badResolution).includes('E_RESOLUTION_INVALID'))

  const badFps = await request('/local/v1/validate', { method: 'POST', body: { ...brief, fps: 120 } })
  assert.equal(badFps.status, 422)
  assert.ok(codes(badFps).includes('E_FPS_INVALID'))

  const missingNarration = await request('/local/v1/validate', {
    method: 'POST',
    body: { title: 'x', flow, shots: [{ id: 'S01', duration: 4 }, { id: 'S02', narration: '有', duration: 3 }] },
  })
  assert.equal(missingNarration.status, 422)
  assert.ok(codes(missingNarration).includes('E_NARRATION_MISSING'))
  assert.match(missingNarration.data.violations[0].message, /S01/)

  const missingSource = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, shots: [{ id: 'S01', narration: '旁白', duration: 4, source: '/nope/missing.mp4' }] },
  })
  assert.equal(missingSource.status, 422)
  assert.ok(codes(missingSource).includes('E_SOURCE_MISSING'))

  // 应用内地址由本地服务托管，不需要按文件路径存在（否则上传后的素材会被误杀）。
  const appSource = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, shots: [{ id: 'S01', narration: '旁白', duration: 4, source: '/generated/uploads/clip.mp4' }] },
  })
  assert.equal(appSource.status, 200)

  const duplicate = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, shots: [{ id: 'S01', narration: 'a', duration: 4 }, { id: 'S01', narration: 'b', duration: 4 }] },
  })
  assert.equal(duplicate.status, 422)
  assert.ok(codes(duplicate).includes('E_SHOT_ID_DUPLICATE'))

  const silent = await request('/local/v1/validate', {
    method: 'POST',
    body: { title: 'x', voice: { mode: 'none' }, shots: [{ id: 'S01', duration: 4 }] },
  })
  assert.equal(silent.status, 422)
  assert.ok(codes(silent).includes('E_CAPTION_MISSING'))

  // 模板 id 必须来自模板库：先登记一份测试目录，再试一个不存在的 id。
  await request('/local/motion/templates', {
    method: 'POST',
    body: { builtin: [{ id: 'test', code: 'test', name: '测试模板' }], motion: [] },
  })
  const badTemplate = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, shots: [{ id: 'S01', narration: '旁白', duration: 4, template: 'builtin:not-real' }] },
  })
  assert.equal(badTemplate.status, 422)
  assert.ok(codes(badTemplate).includes('E_TEMPLATE_UNKNOWN'))

  const goodTemplate = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, shots: [{ id: 'S01', narration: '旁白', duration: 4, template: 'builtin:test' }] },
  })
  assert.equal(goodTemplate.status, 200)

  // 动效工程同样必须来自本机工程目录，外部不能凭空引用。
  const motions = await request('/local/v1/motions')
  assert.equal(motions.status, 200)
  assert.ok(motions.data.items.some((item) => item.id === 'motion_test'))

  const badMotion = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, shots: [{ id: 'S01', narration: '旁白', duration: 4, motionId: 'motion_missing' }] },
  })
  assert.equal(badMotion.status, 422)
  assert.ok(codes(badMotion).includes('E_MOTION_UNKNOWN'))

  const goodMotion = await request('/local/v1/validate', {
    method: 'POST',
    body: { ...brief, shots: [{ id: 'S01', narration: '旁白', duration: 4, motionId: 'motion_test' }] },
  })
  assert.equal(goodMotion.status, 200)

  // 5. 需要旁白但没给 Key：film 直接拒绝（plan 只给 warning，不合成）。
  const needsKey = await request('/local/v1/films', { method: 'POST', body: brief })
  assert.equal(needsKey.status, 422)
  assert.ok(codes(needsKey).includes('E_VOICE_KEY_MISSING'))

  const planNoKey = await request('/local/v1/plans', { method: 'POST', body: brief })
  assert.equal(planNoKey.status, 202)
  assert.equal(planNoKey.data.job.status, 'succeeded')
  assert.equal(planNoKey.data.job.dryRun, true)

  // 6. 预演产物可以下载、可以追溯、可以幂等重放。
  const planJob = planNoKey.data.job
  const names = planJob.artifacts.map((item) => item.name).sort()
  assert.deepEqual(names, ['brief.json', 'edl.json', 'storyboard.json', 'subtitles.srt'])

  const storyboard = await fetch(`${base}/local/v1/jobs/${planJob.id}/artifacts/storyboard.json`, { headers: headers() })
  assert.equal(storyboard.status, 200)
  const storyboardJson = await storyboard.json()
  assert.equal(storyboardJson.shots.length, 2)
  assert.equal(storyboardJson.shots[0].narration, brief.shots[0].narration)
  assert.equal(storyboardJson.width, 2560)

  const srt = await fetch(`${base}/local/v1/jobs/${planJob.id}/artifacts/subtitles.srt`, { headers: headers() })
  assert.equal(srt.status, 200)
  const srtText = await srt.text()
  assert.match(srtText, /先说清楚问题/)
  assert.match(srtText, /00:00:00[.,]000 --> /)

  const missingArtifact = await fetch(`${base}/local/v1/jobs/${planJob.id}/artifacts/nope.mp4`, { headers: headers() })
  assert.equal(missingArtifact.status, 404)

  const replay = await request('/local/v1/plans', {
    method: 'POST',
    body: brief,
    extraHeaders: { 'Idempotency-Key': 'gateway-test-1' },
  })
  const replayAgain = await request('/local/v1/plans', {
    method: 'POST',
    body: brief,
    extraHeaders: { 'Idempotency-Key': 'gateway-test-1' },
  })
  assert.equal(replayAgain.data.job.id, replay.data.job.id)
  assert.equal(replayAgain.data.replayed, true)

  // 7. dryRun 出片：只出计划，明确告诉外部 Agent 下一步做什么。
  const dry = await request('/local/v1/films', { method: 'POST', body: { ...brief, dryRun: true } })
  assert.equal(dry.status, 202)
  assert.equal(dry.data.job.dryRun, true)
  assert.equal(dry.data.job.status, 'succeeded')
  assert.match(dry.data.job.next, /预演/)

  // 8. 取消语义：已结束的任务不重复取消；未知任务 404。
  const cancelDone = await request(`/local/v1/jobs/${planJob.id}/cancel`, { method: 'POST', body: {} })
  assert.equal(cancelDone.status, 200)
  assert.match(cancelDone.data.note, /无需取消/)

  const unknownJob = await request('/local/v1/jobs/gw_doesnotexist')
  assert.equal(unknownJob.status, 404)

  const jobs = await request('/local/v1/jobs?limit=10')
  assert.equal(jobs.status, 200)
  assert.ok(jobs.data.jobs.length >= 3)
  assert.ok(jobs.data.jobs.every((job) => job.artifacts.every((artifact) => artifact.url.startsWith('/local/v1/jobs/'))))

  const templates = await request('/local/v1/templates?query=test')
  assert.equal(templates.status, 200)
  assert.ok(Array.isArray(templates.data.items))

  // 9. CLI：stdout 必须是可解析的 JSON，方便外层 Agent 直接消费。
  // CLI 也能只靠 STEPFRAME_TOKEN_FILE 读取 Token（Skill / MCP 配置推荐的接入方式）。
  const cliTokenFile = await runNode(
    ['scripts/stepframe.mjs', 'manifest', '--base-url', base],
    { STEPFRAME_TOKEN: '', STEPFRAME_TOKEN_FILE: tokenFile },
  )
  assert.equal(cliTokenFile.code, 0, cliTokenFile.stderr)
  assert.equal(JSON.parse(cliTokenFile.stdout).policy, 'stepframe-film/v1')

  const cliManifest = await runNode(['scripts/stepframe.mjs', 'manifest', '--base-url', base, '--token', token])
  assert.equal(cliManifest.code, 0, cliManifest.stderr)
  const cliJson = JSON.parse(cliManifest.stdout)
  assert.equal(cliJson.policy, 'stepframe-film/v1')
  assert.equal(cliJson.creationFlow.stages.length, 9)
  assert.match(cliJson.agentPrompt.join('\n'), /flow\.stages/)

  const cliSettings = await runNode(['scripts/stepframe.mjs', 'settings', '--base-url', base, '--token', token])
  assert.equal(cliSettings.code, 0, cliSettings.stderr)
  const cliSettingsJson = JSON.parse(cliSettings.stdout)
  assert.equal(cliSettingsJson.agentSettings.agentVideoModel, 'HappyWan')

  const cliFlow = await runNode(['scripts/stepframe.mjs', 'flow', '--base-url', base, '--token', token])
  assert.equal(cliFlow.code, 0, cliFlow.stderr)
  const cliFlowJson = JSON.parse(cliFlow.stdout)
  assert.equal(cliFlowJson.stages.length, 9)
  assert.equal(cliFlowJson.fingerprint, afterPublish.data.fingerprint)

  const cliValidate = await runNode([
    'scripts/stepframe.mjs',
    'validate',
    '--base-url',
    base,
    '--token',
    token,
    '--json',
    JSON.stringify(brief),
  ])
  assert.equal(cliValidate.code, 0, cliValidate.stderr)
  const cliValidateJson = JSON.parse(cliValidate.stdout)
  assert.equal(cliValidateJson.ok, true)

  const cliBad = await runNode([
    'scripts/stepframe.mjs',
    'validate',
    '--base-url',
    base,
    '--token',
    token,
    '--json',
    '{"title":"x","model":"other"}',
  ])
  assert.equal(cliBad.code, 1)
  const cliBadJson = JSON.parse(cliBad.stdout)
  assert.equal(cliBadJson.ok, false)
  assert.ok((cliBadJson.violations || []).some((item) => item.code === 'E_SHOTS_MISSING'))
  assert.ok((cliBadJson.warnings || []).some((item) => item.code === 'W_MODEL_OVERRIDE_IGNORED'))

  // 1.1 设置页「Skill 安装」：无需 Token 即可读取供其他 Agent 使用的 Skill / 安装指令 / MCP 配置。
  const info = await request('/local/info', { auth: false })
  assert.equal(info.status, 200)
  assert.equal(info.data.gateway.baseUrl, base)
  assert.equal(info.data.agentSkill.endpoint, '/local/agent-skill')
  assert.equal(info.data.agentSkill.markdown, '/local/agent-skill/stepframe.md')

  const skillResponse = await fetch(`${base}/local/agent-skill`)
  assert.equal(skillResponse.status, 200)
  const skillPayload = await skillResponse.json()
  assert.equal(skillPayload.ok, true)
  assert.equal(skillPayload.skill.id, 'stepframe')
  assert.equal(skillPayload.skill.filename, 'SKILL.md')
  assert.equal(skillPayload.skill.baseUrl, base)
  assert.equal(skillPayload.skill.tokenFile, tokenFile)
  assert.equal(skillPayload.skill.hasToken, true)
  assert.match(skillPayload.skill.markdown, /^---\nname: stepframe\n/m)
  assert.match(skillPayload.skill.markdown, new RegExp(base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(skillPayload.skill.markdown, /local\/v1\/manifest/)
  assert.match(skillPayload.skill.markdown, /STEPFRAME_TOKEN_FILE/)
  assert.match(skillPayload.skill.markdown, /stepframe_render/)
  assert.ok(!skillPayload.skill.markdown.includes(token), 'Skill 中不能写入真实 Token')
  assert.ok(skillPayload.skill.installPrompt.includes(skillPayload.skill.markdown))
  assert.match(skillPayload.skill.installPrompt, /--- BEGIN SKILL\.md ---/)
  assert.equal(skillPayload.skill.mcpConfig.mcpServers.stepframe.command, 'node')
  assert.equal(skillPayload.skill.mcpConfig.mcpServers.stepframe.args[0], path.join(projectRoot, 'server/mcp/stepframe-mcp.mjs'))
  assert.equal(skillPayload.skill.mcpConfig.mcpServers.stepframe.env.STEPFRAME_BASE_URL, base)
  assert.equal(skillPayload.skill.mcpConfig.mcpServers.stepframe.env.STEPFRAME_TOKEN_FILE, tokenFile)
  assert.ok(skillPayload.skill.paths.cliScript.endsWith(path.join('scripts', 'stepframe.mjs')))

  const skillMd = await fetch(`${base}/local/agent-skill/stepframe.md?download=1`)
  assert.equal(skillMd.status, 200)
  assert.match(skillMd.headers.get('content-type') || '', /text\/markdown/)
  assert.match(skillMd.headers.get('content-disposition') || '', /attachment; filename="SKILL\.md"/)
  assert.equal(await skillMd.text(), skillPayload.skill.markdown)

  const skillPost = await request('/local/agent-skill', { method: 'POST', auth: false, body: {} })
  assert.equal(skillPost.status, 405)
  const skillUnknown = await request('/local/agent-skill/not-real.md', { auth: false })
  assert.equal(skillUnknown.status, 404)

  // 10. MCP：initialize → tools/list → 真调一次 guide。
  const mcp = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'stepframe_guide', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'stepframe_flow', arguments: {} } },
    { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'stepframe_settings', arguments: {} } },
  ])
  const byId = new Map(mcp.messages.filter((item) => item.id).map((item) => [item.id, item]))
  assert.equal(byId.get(1).result.serverInfo.name, 'stepframe')
  const toolNames = byId.get(2).result.tools.map((tool) => tool.name)
  for (const name of ['stepframe_guide', 'stepframe_flow', 'stepframe_settings', 'stepframe_validate', 'stepframe_plan', 'stepframe_render', 'stepframe_status', 'stepframe_cancel', 'stepframe_templates', 'stepframe_motions']) {
    assert.ok(toolNames.includes(name), `MCP 缺少工具 ${name}`)
  }
  assert.match(byId.get(1).result.instructions, /stepframe_flow/)
  assert.match(byId.get(1).result.instructions, /flow\.stages/)
  const guide = JSON.parse(byId.get(3).result.content[0].text)
  assert.equal(guide.policy, 'stepframe-film/v1')
  assert.equal(guide.creationFlow.stages.length, 9)
  const mcpFlow = JSON.parse(byId.get(4).result.content[0].text)
  assert.equal(mcpFlow.stages.length, 9)
  assert.equal(mcpFlow.stages.find((stage) => stage.stageId === 'director').skillName, 'Stepframe-自定义导演')
  const mcpSettings = JSON.parse(byId.get(5).result.content[0].text)
  assert.equal(mcpSettings.agentSettings.agentVideoModel, 'HappyWan')

  // Skill 里的 MCP 配置只传 STEPFRAME_TOKEN_FILE，不把 Token 写进配置；客户端也必须能正常调用。
  const mcpByTokenFile = await runMcp(
    [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'stepframe_guide', arguments: {} } },
    ],
    { STEPFRAME_TOKEN: '', STEPFRAME_TOKEN_FILE: tokenFile },
  )
  const tokenFileGuide = mcpByTokenFile.messages.find((item) => item.id === 2)
  assert.equal(JSON.parse(tokenFileGuide.result.content[0].text).policy, 'stepframe-film/v1')

  console.log('✓ 外部 Agent 网关：鉴权/Origin、manifest、规范拦截（模型覆盖/跳阶段/分辨率/帧率/缺旁白/缺素材/重复镜号/未知模板/未知动效）、应用内素材地址、预演产物、幂等、dryRun、取消语义、CLI 与 MCP 全部通过（不发起付费渲染）')
} finally {
  await server.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
}

function runNode(args, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: projectRoot,
      env: { ...process.env, STEPFRAME_TOKEN: token, ...extraEnv },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

function runMcp(messages, extraEnv = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server/mcp/stepframe-mcp.mjs'], {
      cwd: projectRoot,
      env: { ...process.env, STEPFRAME_BASE_URL: base, STEPFRAME_TOKEN: token, ...extraEnv },
    })
    const collected = []
    let buffer = ''
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error('MCP 测试超时'))
    }, 20_000)
    child.stdout.on('data', (chunk) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const line of lines) {
        if (!line.trim()) continue
        collected.push(JSON.parse(line))
      }
      if (collected.length >= messages.filter((item) => item.id).length) {
        clearTimeout(timer)
        child.kill('SIGTERM')
        resolve({ messages: collected })
      }
    })
    child.stderr.on('data', () => {})
    child.on('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    for (const message of messages) child.stdin.write(`${JSON.stringify(message)}\n`)
  })
}
