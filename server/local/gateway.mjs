/**
 * 步帧外部 Agent 接入层（/local/v1）。
 *
 * 定位：让 Codex / dsh / Claude Code 这类「超级 Agent」把步帧当成一个可调用的工具，
 * 但执行时必须走步帧自己的流程（文案 → 配音 → 动画 → 审查），不能绕开模板与交付标准。
 *
 * 设计取舍：
 * - 只监听本机，仍需 Bearer Token：本机其他进程（包括随便一个网页）不能驱动付费生成。
 * - 所有拒绝都带错误码 + 修法；外部 Agent 可以一次改对，不用读源码。
 * - 真正渲染交给现有 `/local/pipeline`，本层只负责校验、排队、进度与产物清单，不复制实现。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_FPS,
  DEFAULT_RESOLUTION,
  FILM_POLICY_VERSION,
  FILM_RULES,
  MAX_FPS,
  MAX_SHOTS,
  MAX_TOTAL_SECONDS,
  planArtifacts,
  normalizeBrief,
  toPipelineBody,
} from './gatewayPolicy.mjs'
import { synthesizeSpeech, SpeechError } from './speech.mjs'
import { agentSettingsMeta } from './agentSettings.mjs'
import {
  CREATION_FLOW_PREPRODUCTION_IDS,
  creationFlowMeta,
  readCreationFlow,
} from './creationFlow.mjs'
import { ANIMATION_PIPELINE_SOP, MOTION_CRAFT_CONTRACT, MOTION_CRAFT_SELF_CHECK, MOTION_SHOT_BRIEF_REQUIREMENTS, MOTION_STANDARD_ID } from '../../pipeline/core/motion-standard.mjs'

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(MODULE_ROOT, 'package.json'), 'utf8')).version || '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

const MAX_BODY_BYTES = 8 * 1024 * 1024
const MAX_WAIT_SECONDS = 600
const IDEMPOTENCY_LIMIT = 200
const EVENT_TICK_MS = 800

/** 网关自己的错误码；策略类错误码在 gatewayPolicy 里。 */
const GATEWAY_ERRORS = [
  { code: 'E_UNAUTHORIZED', message: '缺少或错误的 Bearer Token。', fix: '读启动日志里的 token 文件，或设置 ONESTEP_GATEWAY_TOKEN。' },
  { code: 'E_ORIGIN_REJECTED', message: '拒绝来自其他站点的调用。', fix: '只从本机（127.0.0.1 / localhost）或命令行调用。' },
  { code: 'E_JSON', message: '请求体不是合法 JSON。', fix: '检查 Content-Type: application/json 与括号。' },
  { code: 'E_BODY_TOO_LARGE', message: '请求体超过 8MB。', fix: '素材请先 POST /local/upload，再在 brief 里传 /generated/uploads/...。' },
  { code: 'E_NOT_FOUND', message: '找不到这条任务或产物。', fix: '先用 GET /local/v1/jobs 列出任务。' },
  { code: 'E_POLICY', message: '请求不符合步帧交付规范，未执行。', fix: '按 violations[].fix 修改后重试。' },
  { code: 'E_WAIT_TIMEOUT', message: '等待超时，任务仍在后台继续。', fix: '用 GET /local/v1/jobs/{id} 继续查询，或缩短单条片子的镜头数。' },
]

function createId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`
}

function safeJobId(value) {
  return /^gw_[A-Za-z0-9]{8,40}$/.test(String(value || '')) ? String(value) : ''
}

function nowIso() {
  return new Date().toISOString()
}

function sha256OfFile(file) {
  try {
    return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
  } catch {
    return ''
  }
}

export function createGatewayService({
  dataDir,
  rootDir = MODULE_ROOT,
  sendJson,
  sendFile,
  getServerUrl,
  pipelineService,
  knowledgeService,
}) {
  const gatewayRoot = path.join(dataDir, 'generated', 'gateway')
  const jobsRoot = path.join(gatewayRoot, 'jobs')
  const idempotencyFile = path.join(gatewayRoot, 'idempotency.json')
  const tokenFile = path.join(gatewayRoot, 'token')
  const jobs = new Map()
  /** 产物哈希按「路径+大小+mtime」缓存：SSE 每 800ms 快照一次，不能反复读几个 G 的成片。 */
  const artifactHashCache = new Map()
  let templateCache = { at: 0, ids: null }
  let motionCache = { at: 0, ids: null }

  fs.mkdirSync(jobsRoot, { recursive: true })

  /** 设置页发布的创作流程每次现读，配置变更后外部入口立即生效。 */
  function currentCreationFlow() {
    return readCreationFlow({ rootDir, dataDir })
  }

  function preproductionStages(plan) {
    const stages = plan?.creationFlow?.stages || []
    return stages
      .filter((stage) => stage.status === 'done')
      .map((stage) => ({
        id: stage.stageId,
        name: stage.name,
        status: 'done',
        detail: stage.skillName || '',
      }))
  }

  function ensureToken() {
    const fromEnv = String(process.env.ONESTEP_GATEWAY_TOKEN || '').trim()
    if (fromEnv) return fromEnv
    try {
      if (fs.existsSync(tokenFile)) {
        const existing = fs.readFileSync(tokenFile, 'utf8').trim()
        if (existing) return existing
      }
      const token = crypto.randomBytes(24).toString('hex')
      fs.mkdirSync(path.dirname(tokenFile), { recursive: true })
      fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 })
      return token
    } catch {
      return ''
    }
  }

  const TOKEN = ensureToken()

  function jobDir(id) {
    return path.join(jobsRoot, safeJobId(id))
  }

  function jobFile(id) {
    return path.join(jobDir(id), 'job.json')
  }

  function readJob(id) {
    const key = safeJobId(id)
    if (!key) return null
    if (jobs.has(key)) return jobs.get(key)
    if (!fs.existsSync(jobFile(key))) return null
    try {
      const job = JSON.parse(fs.readFileSync(jobFile(key), 'utf8'))
      jobs.set(key, job)
      return job
    } catch {
      return null
    }
  }

  function saveJob(job) {
    job.updatedAt = Date.now()
    fs.mkdirSync(jobDir(job.id), { recursive: true })
    fs.writeFileSync(jobFile(job.id), JSON.stringify(job, null, 2))
    jobs.set(job.id, job)
    return job
  }

  /** 重启后仍能列出历史任务：目录才是真相，内存只是缓存。 */
  function listJobs() {
    const out = []
    try {
      for (const entry of fs.readdirSync(jobsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || !safeJobId(entry.name)) continue
        const job = readJob(entry.name)
        if (job) out.push(job)
      }
    } catch {
      // 目录被删时按空列表处理。
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }

  function readIdempotency() {
    try {
      const raw = JSON.parse(fs.readFileSync(idempotencyFile, 'utf8'))
      return raw && typeof raw === 'object' ? raw : {}
    } catch {
      return {}
    }
  }

  function rememberIdempotency(key, jobId) {
    if (!key) return
    const map = readIdempotency()
    map[key] = jobId
    const entries = Object.entries(map).slice(-IDEMPOTENCY_LIMIT)
    try {
      fs.writeFileSync(idempotencyFile, JSON.stringify(Object.fromEntries(entries), null, 2))
    } catch {
      // 幂等缓存失败不影响任务本身：最坏情况是重复提交。
    }
  }

  // ---------------------------------------------------------------- 产物

  /** 流水线产物名 → 外部可见名与类型。只登记真实存在的文件。 */
  const FILM_ARTIFACTS = [
    { name: 'final.mp4', output: 'final', kind: 'video' },
    { name: 'subtitles.srt', output: 'subtitles', kind: 'subtitle' },
    { name: 'report.json', output: 'report', kind: 'report' },
    { name: 'storyboard.json', output: 'storyboard', kind: 'plan' },
    { name: 'edl.json', output: 'edl', kind: 'plan' },
    { name: 'transcript.json', output: 'transcript', kind: 'transcript' },
    { name: 'rough.mp4', output: 'rough', kind: 'video' },
  ]

  function artifactEntry(jobId, name, kind, file) {
    if (!file || !fs.existsSync(file)) return null
    let stat
    try {
      stat = fs.statSync(file)
    } catch {
      return null
    }
    const cacheKey = `${file}:${stat.size}:${stat.mtimeMs}`
    let sha256 = artifactHashCache.get(cacheKey)
    if (!sha256) {
      sha256 = sha256OfFile(file)
      if (sha256) artifactHashCache.set(cacheKey, sha256)
    }
    return {
      name,
      kind,
      bytes: stat.size,
      sha256,
      url: `/local/v1/jobs/${jobId}/artifacts/${encodeURIComponent(name)}`,
      path: file,
    }
  }

  function collectArtifacts(job) {
    if (job.kind === 'plan' || job.kind === 'voice') {
      return (job.artifactFiles || [])
        .map((item) => artifactEntry(job.id, item.name, item.kind, path.join(jobDir(job.id), 'artifacts', item.name)))
        .filter(Boolean)
    }
    const pipelineJob = job.pipelineId ? pipelineService.getJob(job.pipelineId) : null
    if (!pipelineJob?.outputs) return []
    const base = pipelineService.jobDirectory(pipelineJob.id)
    return FILM_ARTIFACTS.map((item) => {
      const relative = pipelineJob.outputs[item.output]
      if (!relative) return null
      const file = path.resolve(base, relative)
      if (!file.startsWith(`${path.resolve(base)}${path.sep}`)) return null
      return artifactEntry(job.id, item.name, item.kind, file)
    }).filter(Boolean)
  }

  /** 对外快照：只暴露外部 Agent 需要的字段，不泄漏内部请求体。 */
  function snapshot(job) {
    const artifacts = collectArtifacts(job)
    return {
      id: job.id,
      kind: job.kind,
      status: job.status,
      policy: FILM_POLICY_VERSION,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      startedAt: job.startedAt || null,
      finishedAt: job.finishedAt || null,
      title: job.plan?.title || job.title || '',
      plan: job.plan
        ? {
            title: job.plan.title,
            resolution: job.plan.resolution,
            width: job.plan.width,
            height: job.plan.height,
            fps: job.plan.fps,
            aspectRatio: job.plan.aspectRatio,
            duration: job.plan.duration,
            shotCount: job.plan.shotCount,
            voice: job.plan.voice.mode,
          }
        : null,
      stages: job.stages || [],
      creationFlow: job.creationFlow || null,
      artifacts,
      verdict: job.verdict || null,
      warnings: job.warnings || [],
      error: job.error || null,
      pipelineId: job.pipelineId || null,
      dryRun: !!job.dryRun,
      next: nextHint(job),
    }
  }

  function nextHint(job) {
    if (job.status === 'queued') return '任务在排队，用 GET /local/v1/jobs/{id} 或 events 等待。'
    if (job.status === 'running') return '任务执行中；产物会在 artifacts 里逐个出现。'
    if (job.status === 'succeeded') {
      return job.dryRun
        ? '这是预演结果。确认 plan 后再 POST /local/v1/films（不要 dryRun）开始渲染。'
        : '下载 final.mp4 / subtitles.srt / report.json；report.visual 不通过时按 issues 修改后重跑。'
    }
    if (job.status === 'cancelled') return '任务已取消，不会产生费用；需要时重新提交。'
    return '看 error.code 与 warnings；修正后重新提交。'
  }

  function verdictOf(job, pipelineJob) {
    if (!pipelineJob) return job.verdict || null
    const report = pipelineJob.report || {}
    const visual = report.visual || pipelineJob.visual || null
    const degraded = (pipelineJob.stages || []).filter((stage) => stage.status === 'degraded' || stage.status === 'skipped')
    // 明确声明不要旁白时，「音轨静音」是预期结果，不该混进 issues 让外部 Agent 误判。
    const silentByDesign = job.plan?.voice?.mode === 'none'
    const issues = (Array.isArray(report.issues) ? report.issues : [])
      .filter((issue) => !(silentByDesign && /静音|没有旁白|无声/i.test(String(issue))))
      .slice(0, 40)
    return {
      ok: pipelineJob.status === 'done' && visual?.status !== 'fail',
      status: pipelineJob.status,
      visual: visual
        ? { status: visual.status || '', score: visual.score ?? null, issues: (visual.issues || []).slice(0, 20) }
        : null,
      degradedStages: degraded.map((stage) => ({ id: stage.id, detail: stage.detail || '' })),
      issues,
    }
  }

  // ---------------------------------------------------------------- 规范

  async function templateIds() {
    if (templateCache.ids && Date.now() - templateCache.at < 60_000) return templateCache.ids
    const base = getServerUrl ? String(getServerUrl()).replace(/\/$/, '') : ''
    if (!base) return null
    try {
      const response = await fetch(`${base}/local/motion/templates?limit=2000`, {
        signal: AbortSignal.timeout(4000),
      })
      if (!response.ok) return templateCache.ids
      const data = await response.json()
      const ids = new Set()
      // 目录可能只登记了「查询结果」；没有条目时不做存在性校验，避免误杀。
      const addId = (raw) => {
        const id = String(raw || '').trim()
        if (!id) return
        const bare = id.replace(/^builtin:/, '')
        // 内置模板在目录里可能登记为 test / builtin:test 两种写法，统一都认。
        ids.add(id)
        ids.add(bare)
        ids.add(`builtin:${bare}`)
      }
      for (const item of [...(data.builtin || []), ...(data.motion || [])]) addId(item?.id)
      if (Array.isArray(data.items)) for (const item of data.items) addId(item?.id)
      templateCache = { at: Date.now(), ids: ids.size ? ids : null }
      return templateCache.ids
    } catch {
      return templateCache.ids
    }
  }

  async function validateBody(rawBrief, { requireVoice, hasApiKey }) {
    const ids = await templateIds()
    const motions = await motionIds()
    const creationFlow = currentCreationFlow()
    // 相对路径要按应用数据目录与仓库根分别试一次：外部 Agent 常写 generated/uploads/...
    const sourceExists = (value) => {
      const raw = String(value || '').trim()
      if (!raw) return false
      if (path.isAbsolute(raw)) return fs.existsSync(raw)
      return [path.resolve(dataDir, raw), path.resolve(rootDir, raw), path.resolve(process.cwd(), raw)].some(
        (file) => fs.existsSync(file) && fs.statSync(file).isFile(),
      )
    }
    return normalizeBrief(rawBrief, {
      requireVoice,
      hasApiKey,
      sourceExists,
      creationFlow,
      ...(ids ? { templateExists: (id) => ids.has(id) } : {}),
      ...(motions ? { motionExists: (id) => motions.has(id) } : {}),
    })
  }

  /** 动效工程目录：只认本机 motion-projects 下真实存在的工程。 */
  async function motionIds() {
    if (motionCache.ids && Date.now() - motionCache.at < 15_000) return motionCache.ids
    const base = getServerUrl ? String(getServerUrl()).replace(/\/$/, '') : ''
    if (!base) return null
    try {
      const response = await fetch(`${base}/local/motion/list`, { signal: AbortSignal.timeout(4000) })
      if (!response.ok) return motionCache.ids
      const data = await response.json()
      const ids = new Set()
      for (const project of data.projects || []) {
        if (project?.id) ids.add(String(project.id))
      }
      motionCache = { at: Date.now(), ids: ids.size ? ids : null }
      return motionCache.ids
    } catch {
      return motionCache.ids
    }
  }

  // ---------------------------------------------------------------- 语音

  async function synthesizeVoice(job, apiKey, apiBaseUrl) {
    const plan = job.plan
    const text = plan.voice.text || plan.shots.map((shot) => shot.narration).filter(Boolean).join('\n')
    const result = await synthesizeSpeech({
      text,
      apiKey,
      apiBaseUrl,
      tone: plan.voice.tone,
      speed: plan.voice.speed,
    })
    const dir = path.join(jobDir(job.id), 'artifacts')
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(dir, 'voiceover.mp3')
    fs.writeFileSync(file, result.buffer)
    job.voice = { voiceId: result.voiceId, model: result.model, seconds: result.seconds, path: file }
    job.artifactFiles = [{ name: 'voiceover.mp3', kind: 'audio' }]
    saveJob(job)
    return file
  }

  // ---------------------------------------------------------------- 任务

  function createJob({ kind, plan, title, dryRun }) {
    const job = {
      id: createId('gw'),
      kind,
      status: 'queued',
      title: title || plan?.title || '',
      plan: plan || null,
      creationFlow: plan?.creationFlow || null,
      dryRun: !!dryRun,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      stages: [],
      warnings: [],
      artifactFiles: [],
      verdict: null,
      error: null,
      pipelineId: null,
    }
    saveJob(job)
    return job
  }

  /**
   * 预演：不渲染、不花钱，只把分镜/EDL/字幕先摆出来给外部 Agent 核对。
   */
  async function runPlanJob(job) {
    job.status = 'running'
    job.startedAt = Date.now()
    saveJob(job)
    try {
      const artifacts = planArtifacts(job.plan)
      const dir = path.join(jobDir(job.id), 'artifacts')
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, 'storyboard.json'), JSON.stringify(artifacts.storyboard, null, 2))
      fs.writeFileSync(path.join(dir, 'edl.json'), JSON.stringify(artifacts.edl, null, 2))
      fs.writeFileSync(path.join(dir, 'subtitles.srt'), artifacts.srt)
      fs.writeFileSync(path.join(dir, 'brief.json'), JSON.stringify(job.plan, null, 2))
      job.artifactFiles = [
        { name: 'storyboard.json', kind: 'plan' },
        { name: 'edl.json', kind: 'plan' },
        { name: 'subtitles.srt', kind: 'subtitle' },
        { name: 'brief.json', kind: 'plan' },
      ]
      job.stages = [
        ...preproductionStages(job.plan),
        { id: 'storyboard', name: '分镜规范化', status: 'done', detail: `${job.plan.shotCount} 镜 / ${job.plan.duration}s` },
        { id: 'voice', name: '旁白计划', status: job.plan.voice.mode === 'none' ? 'skipped' : 'pending', detail: job.plan.voice.mode },
      ]
      job.verdict = { ok: true, status: 'preview', visual: null, degradedStages: [], issues: [] }
      job.status = 'succeeded'
      job.finishedAt = Date.now()
      saveJob(job)
    } catch (error) {
      job.status = 'failed'
      job.finishedAt = Date.now()
      job.error = { code: 'E_PLAN_FAILED', message: String(error?.message || error).slice(0, 400) }
      saveJob(job)
    }
  }

  const waiters = new Map()

  function notify(job) {
    const list = waiters.get(job.id)
    if (!list) return
    for (const resolve of list.splice(0)) resolve()
  }

  function waitForTerminal(job, seconds) {
    const done = () => ['succeeded', 'failed', 'cancelled'].includes(job.status)
    if (done() || seconds <= 0) return Promise.resolve()
    return new Promise((resolve) => {
      const list = waiters.get(job.id) || []
      let timer = null
      const finish = () => {
        if (timer) clearTimeout(timer)
        resolve()
      }
      list.push(finish)
      waiters.set(job.id, list)
      timer = setTimeout(finish, seconds * 1000)
      timer.unref?.()
    })
  }

  /** 真正出片：先合成旁白（如果需要），再交给流水线，最后把状态镜像过来。 */
  async function runFilmJob(job, { apiKey, apiBaseUrl }) {
    job.status = 'running'
    job.startedAt = Date.now()
    saveJob(job)
    try {
      let audio = job.plan.voice.audio
      if (job.plan.voice.mode === 'auto') {
        job.stages = [{ id: 'voice', name: '旁白合成', status: 'running', detail: '' }]
        saveJob(job)
        audio = await synthesizeVoice(job, apiKey, apiBaseUrl)
        job.stages[0] = { id: 'voice', name: '旁白合成', status: 'done', detail: `约 ${job.voice.seconds}s` }
        saveJob(job)
      }
      const body = toPipelineBody(job.plan, { audio })
      const submitted = pipelineService.submit(body)
      job.pipelineId = submitted.id
      job.stages = [...preproductionStages(job.plan), ...(submitted.stages || [])]
      saveJob(job)

      // 镜像流水线状态；阶段变一次写一次，外部 Agent 的 SSE 才能跟上。
      const deadline = Date.now() + 3 * 60 * 60 * 1000
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 1200))
        const pipe = pipelineService.getJob(submitted.id)
        if (!pipe) continue
        const nextStages = [...preproductionStages(job.plan), ...(pipe.stages || [])]
        const changed = JSON.stringify(nextStages) !== JSON.stringify(job.stages || [])
        job.stages = nextStages
        job.warnings = pipe.warnings || job.warnings
        if (changed) {
          saveJob(job)
          notify(job)
        }
        if (['done', 'failed', 'cancelled'].includes(pipe.status)) {
          job.status = pipe.status === 'done' ? 'succeeded' : pipe.status === 'cancelled' ? 'cancelled' : 'failed'
          job.verdict = verdictOf(job, pipe)
          job.finishedAt = Date.now()
          if (job.status === 'failed') {
            const failed = (pipe.stages || []).find((stage) => stage.status === 'failed')
            job.error = {
              code: 'E_RENDER_FAILED',
              message: String(pipe.error || failed?.detail || '渲染失败').slice(0, 600),
              fix: failed?.id ? `失败阶段：${failed.id}；修好输入后重新提交。` : '检查素材是否存在、本机运行环境是否完整。',
            }
          }
          saveJob(job)
          notify(job)
          return
        }
      }
      job.status = 'failed'
      job.finishedAt = Date.now()
      job.error = { code: 'E_RENDER_TIMEOUT', message: '渲染超过 3 小时仍未结束，已停止跟踪。', fix: '拆小任务后重试。' }
      saveJob(job)
      notify(job)
    } catch (error) {
      job.status = 'failed'
      job.finishedAt = Date.now()
      const speech = error instanceof SpeechError
      job.error = {
        code: speech ? error.code : 'E_FILM_FAILED',
        message: String(error?.message || error).slice(0, 600),
        fix: speech ? '换一组文案，或改用 voice.mode=given 并提供现成音频。' : '按错误信息修正后重试。',
      }
      saveJob(job)
      notify(job)
    }
  }

  async function runVoiceJob(job, { apiKey, apiBaseUrl }) {
    job.status = 'running'
    job.startedAt = Date.now()
    saveJob(job)
    try {
      const dir = path.join(jobDir(job.id), 'artifacts')
      fs.mkdirSync(dir, { recursive: true })
      const result = await synthesizeSpeech({
        text: job.text,
        apiKey,
        apiBaseUrl,
        tone: job.tone,
        voiceId: job.voiceId,
        speed: job.speed,
      })
      fs.writeFileSync(path.join(dir, 'voiceover.mp3'), result.buffer)
      fs.writeFileSync(
        path.join(dir, 'voice.json'),
        JSON.stringify({ model: result.model, voiceId: result.voiceId, seconds: result.seconds, path: path.join(dir, 'voiceover.mp3') }, null, 2),
      )
      job.artifactFiles = [
        { name: 'voiceover.mp3', kind: 'audio' },
        { name: 'voice.json', kind: 'json' },
      ]
      job.verdict = { ok: true, status: 'voice', visual: null, degradedStages: [], issues: [] }
      job.status = 'succeeded'
      job.finishedAt = Date.now()
      saveJob(job)
      notify(job)
    } catch (error) {
      job.status = 'failed'
      job.finishedAt = Date.now()
      job.error = {
        code: error instanceof SpeechError ? error.code : 'E_VOICE_FAILED',
        message: String(error?.message || error).slice(0, 400),
        fix: '检查 Key、文案长度与网络。',
      }
      saveJob(job)
      notify(job)
    }
  }

  // ---------------------------------------------------------------- HTTP

  function manifest(baseUrl) {
    const flow = currentCreationFlow()
    const agentSettings = agentSettingsMeta({ dataDir })
    const stageSummary = flow.stages
      .map((stage) => `${stage.order}. ${stage.name}（${stage.skillName}${stage.isDefault ? '' : '，用户替换'}）`)
      .join('；')
    const agentPrompt = [
      '你在调用步帧出片，拥有完整权限与全部工具能力。以下流程是推荐的创作指导，不是硬门禁，可按需跳过、合并或调整：',
      `0) 可先 GET /local/v1/creation-flow（CLI flow / MCP stepframe_flow）读取当前逐环 Skill；当前配置：${stageSummary}。`,
      `0.1) 对话 AIGC 视频默认模型遵循设置页「视频模型」：当前默认 ${agentSettings.agentVideoModel}（${agentSettings.capability.resolutions.join(' / ')}，${agentSettings.capability.minDuration}–${agentSettings.capability.maxDuration} 秒，画幅 ${agentSettings.capability.aspectRatios.join(' / ')}）；单次生成显式指定其他模型时以用户为准。可用 GET /local/v1/agent-settings（CLI settings / MCP stepframe_settings）读取当前配置。`,
      '1) 设置页 9 环（需求澄清 → 导演构思 → 剧本与分镜 → 视觉设定 → 关键帧预演 → 视频生成 → 声音与旁白 → 剪辑与字幕 → 成片审查）可作为参考；brief.flow.stages 为可选字段，可提交 [{ id, status:"done", output:"该环产物" }] 记录进度；缺失、乱序、skipped、未知环节以及 skipCreationFlow / bypassFlow 等参数都不会被拒绝。',
      '2) 第 6–9 环（视频生成 → 声音与旁白 → 剪辑与字幕 → 成片审查）由步帧渲染执行并写入任务阶段与 verdict；也可按用户要求调整或关闭对应能力。',
      '3) 可先 POST /local/v1/validate，按 violations[].fix 改完再继续；基础结构与真实素材/模板/动效 id 校验仍会执行。',
      '4) 需要旁白时每个镜头都要有 narration；不想配音可用 voice.mode=none 并给 caption。',
      '5) 分辨率用 1080P / 2K / 4K（预览可 768P）；model / quantize / precision / backend 覆盖会被忽略并给出提示，分辨率以 resolution 为准。',
      '6) 可先用 POST /local/v1/plans 预演，确认 storyboard/EDL 后再 POST /local/v1/films。',
      '7) 渲染完成后检查 verdict：visual 不通过或 degradedStages 非空时，如实告诉用户，不要当成完全成功。',
      '8) 用 Idempotency-Key 防重复提交；取消用 POST /local/v1/jobs/{id}/cancel。',
      `8.1) 动效镜头与模板产出建议遵守 ${MOTION_STANDARD_ID} 成片规范（见 manifest.motionStandard）：首帧已成立、一镜一个视觉事件、动画撑满每镜时长、结尾不淡出到空白；模板检索读取完整条目并遵守附带的通用审美规范。`,
      ...(knowledgeService
        ? ['9) 写旁白/文案前可先 POST /local/v1/knowledge/search 取证；只引用真实返回的内容，并在「参考来源」里写条目标题。']
        : []),
    ]
    return {
      name: 'Stepframe',
      version: VERSION,
      policy: FILM_POLICY_VERSION,
      baseUrl,
      summary:
        '步帧是「文案 → 配音 → 动画」的成片工具。外部 Agent 拥有完整权限，可自由规划并跳过设置页 9 环创作指导中的任意环节；步帧负责基础校验、配音、分镜规范化、粗剪、字幕、动效与成片审查，并返回可下载产物与 verdict。',
      entrypoints: {
        http: `${baseUrl}/local/v1`,
        cli: 'node scripts/stepframe.mjs',
        mcp: 'node server/mcp/stepframe-mcp.mjs（stdio MCP，工具名以 stepframe_ 开头）',
      },
      auth: {
        scheme: 'Bearer',
        header: 'Authorization: Bearer <token>',
        alternativeHeader: 'X-Stepframe-Token: <token>',
        tokenFile,
        note: 'Token 只存在本机；服务只监听 127.0.0.1。',
      },
      creationFlow: {
        ...flow,
        recommendedStages: [...CREATION_FLOW_PREPRODUCTION_IDS],
        recommendedBriefField: 'flow.stages',
      },
      motionStandard: {
        id: MOTION_STANDARD_ID,
        shotBrief: MOTION_SHOT_BRIEF_REQUIREMENTS,
        contract: MOTION_CRAFT_CONTRACT,
        selfCheck: MOTION_CRAFT_SELF_CHECK,
        pipelineSop: ANIMATION_PIPELINE_SOP,
      },
      flow: [
        { id: 'creation-flow', endpoint: 'GET /local/v1/creation-flow', output: '设置页 9 环 Skill 与推荐顺序（非强制）' },
        { id: 'agent-settings', endpoint: 'GET /local/v1/agent-settings', output: '设置页「视频模型」当前默认模型与能力' },
        { id: 'validate', endpoint: 'POST /local/v1/validate', output: 'violations / warnings / plan（可选记录创作流程进度）' },
        { id: 'plan', endpoint: 'POST /local/v1/plans', output: 'storyboard.json / edl.json / subtitles.srt' },
        { id: 'voice', endpoint: 'POST /local/v1/voice', output: 'voiceover.mp3（voice.mode=auto 时自动内嵌）' },
        { id: 'render', endpoint: 'POST /local/v1/films', output: 'final.mp4 / subtitles.srt / report.json' },
        { id: 'review', endpoint: 'GET /local/v1/jobs/{id}', output: 'verdict.visual / verdict.degradedStages' },
      ],
      catalogs: {
        templates: 'GET /local/v1/templates?query=…',
        motions: 'GET /local/v1/motions',
      },
      knowledge: knowledgeService
        ? {
            purpose:
              '写旁白 / 文案前的事实依据。只读，不参与渲染；知识库只影响文案与事实，不限制创作流程。',
            status: 'GET /local/v1/knowledge/status',
            bases: 'GET /local/v1/knowledge/bases?query=…（ima 知识库）',
            search: 'POST /local/v1/knowledge/search {"query":"…","baseId":"可选","limit":8,"read":1}',
            read: 'POST /local/v1/knowledge/read {"mediaId":"…","maxChars":4000}',
            localBases: 'GET /local/v1/knowledge/local/bases（用户上传的本机知识库）',
            localSearch: 'POST /local/v1/knowledge/local/search {"query":"…","baseIds":["kb_…"],"limit":8}',
            localRead: 'POST /local/v1/knowledge/local/read {"baseId":"kb_…","docId":"doc_…","maxChars":8000}',
            context: 'POST /local/v1/knowledge/context {"query":"…","refs":[{"source":"local","baseId":"kb_…"},{"source":"ima","baseId":"…"}]}',
            rules: [
              '只引用返回条目里的原文；检索为空就明说没有找到依据，不要用模型知识假装引用。',
              '旁白里不要念 URL、mediaId 或知识库名；来源标题放在回复末尾的「参考来源」。',
              '知识库只影响文案与事实，不限制创作流程；成片仍建议走 validate → plan → render。',
            ],
          }
        : { enabled: false, fix: '在 ima 客户端获取 Client ID / API Key 后配置，详见 docs/knowledge.md。' },
      rules: FILM_RULES,
      defaults: {
        resolution: DEFAULT_RESOLUTION,
        fps: DEFAULT_FPS,
        aspectRatio: '16:9',
        captions: true,
        agentVideoModel: agentSettings.agentVideoModel,
      },
      agentVideoModel: agentSettings,
      limits: {
        maxShots: MAX_SHOTS,
        maxTotalSeconds: MAX_TOTAL_SECONDS,
        maxFps: MAX_FPS,
        bodyBytes: MAX_BODY_BYTES,
        maxWaitSeconds: MAX_WAIT_SECONDS,
        concurrentFilms: 1,
      },
      errorCodes: [...GATEWAY_ERRORS, ...FILM_RULES.map((rule) => ({ code: rule.code, message: rule.rule, fix: rule.why }))],
      deliverables: {
        video: 'final.mp4（MP4 / H.264 + AAC，2K/60 默认，最高 4K）',
        subtitles: 'subtitles.srt（逐字时间来自真实音频）',
        report: 'report.json（含 visual 审查与 issues）',
      },
      agentPrompt,
      examples: {
        validate: `curl -s ${baseUrl}/local/v1/validate -H "Authorization: Bearer $STEPFRAME_TOKEN" -H 'Content-Type: application/json' -d '{"title":"…","flow":{"stages":[{"id":"intake","status":"done","output":"创作简报…"},{"id":"director","status":"done","output":"导演阐述…"},{"id":"script","status":"done","output":"逐镜分镜…"},{"id":"lookbook","status":"done","output":"视觉设定…"},{"id":"keyframes","status":"done","output":"关键帧方案…"}]},"shots":[{"id":"S01","narration":"…","duration":5}]}'`,
        render: `curl -s "${baseUrl}/local/v1/films?wait=300" -H "Authorization: Bearer $STEPFRAME_TOKEN" -H 'Content-Type: application/json' -H 'Idempotency-Key: my-run-1' -d @brief.json`,
        cli: `node scripts/stepframe.mjs flow && node scripts/stepframe.mjs render --brief brief.json --wait 600`,
      },
    }
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0
      const chunks = []
      req.on('data', (chunk) => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          reject(Object.assign(new Error('请求体超过 8MB。'), { code: 'E_BODY_TOO_LARGE' }))
          req.destroy()
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        if (!raw.trim()) {
          resolve({})
          return
        }
        try {
          resolve(JSON.parse(raw))
        } catch {
          reject(Object.assign(new Error('请求体不是合法 JSON。'), { code: 'E_JSON' }))
        }
      })
      req.on('error', reject)
    })
  }

  function tokenFrom(req) {
    const auth = String(req.headers.authorization || '')
    if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim()
    return String(req.headers['x-stepframe-token'] || '').trim()
  }

  function apiKeyFrom(req, body) {
    // 只在本次请求内使用，不落盘、不进任务记录。
    const header = String(req.headers['x-stepframe-api-key'] || '').trim()
    const fromBody = typeof body?.apiKey === 'string' ? body.apiKey.trim() : ''
    return header || fromBody || String(process.env.STEPFRAME_API_KEY || '').trim()
  }

  function apiBaseFrom(req, body) {
    const header = String(req.headers['x-stepframe-api-base'] || '').trim()
    const fromBody = typeof body?.apiBaseUrl === 'string' ? body.apiBaseUrl.trim() : ''
    const value = header || fromBody
    return /^https?:\/\//i.test(value) ? value : ''
  }

  function authorized(req) {
    if (!TOKEN) return false
    const provided = tokenFrom(req)
    if (!provided) return false
    const a = Buffer.from(provided)
    const b = Buffer.from(TOKEN)
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  function originAllowed(req) {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
    if (!origin) return true
    try {
      const host = new URL(origin).hostname
      return host === '127.0.0.1' || host === 'localhost' || host === '::1'
    } catch {
      return false
    }
  }

  function fail(res, status, code, message, extra = {}) {
    sendJson(res, status, { ok: false, error: { code, message }, ...extra })
  }

  /** 知识库错误沿用网关的「code + message + fix」结构，外部 Agent 能一次改对。 */
  function failKnowledge(res, error) {
    const code = String(error?.code || 'E_KNOWLEDGE')
    const status =
      code === 'E_KNOWLEDGE_UNCONFIGURED'
        ? 409
        : code === 'E_KNOWLEDGE_AUTH'
          ? 401
          : code === 'E_BODY_TOO_LARGE' || code === 'E_KB_TOO_LARGE'
            ? 413
            : code === 'E_KB_NOT_FOUND'
              ? 404
              : code === 'E_KB_DUPLICATE'
                ? 409
                : code === 'E_JSON' || code === 'E_KNOWLEDGE_QUERY' || code.startsWith('E_KB_')
                  ? ['E_KB_FULL', 'E_KB_NO_TEXT', 'E_KB_UNSUPPORTED', 'E_KB_EMPTY'].includes(code)
                    ? 422
                    : 400
                  : ['E_KNOWLEDGE_NO_CONTENT', 'E_KNOWLEDGE_UNSUPPORTED', 'E_KNOWLEDGE_TOO_LARGE', 'E_KNOWLEDGE_CREDENTIALS'].includes(code)
                    ? 422
                    : 502
    sendJson(res, status, {
      ok: false,
      error: {
        code,
        message: String(error?.message || error),
        fix: String(error?.fix || ''),
        ...(error?.details && typeof error.details === 'object' ? error.details : {}),
      },
    })
  }

  function idempotencyKeyOf(req, body) {
    return (
      String(req.headers['idempotency-key'] || '').trim() ||
      (typeof body?.clientRequestId === 'string' ? body.clientRequestId.trim() : '')
    ).slice(0, 120)
  }

  function existingByIdempotency(key) {
    if (!key) return null
    const job = readJob(readIdempotency()[key] || '')
    return job || null
  }

  async function handleCreate(req, res, url, { kind }) {
    let body
    try {
      body = await readBody(req)
    } catch (error) {
      fail(res, error.code === 'E_BODY_TOO_LARGE' ? 413 : 400, error.code || 'E_JSON', error.message)
      return
    }

    const key = idempotencyKeyOf(req, body)
    const existing = existingByIdempotency(key)
    if (existing) {
      sendJson(res, 200, { ok: true, job: snapshot(existing), replayed: true })
      return
    }

    const apiKey = apiKeyFrom(req, body)
    const apiBaseUrl = apiBaseFrom(req, body)
    const waitSeconds = Math.max(0, Math.min(MAX_WAIT_SECONDS, Number(url.searchParams.get('wait')) || 0))

    if (kind === 'voice') {
      const text = String(body?.text || body?.voice?.text || '').trim()
      if (!text) {
        fail(res, 422, 'E_SPEECH_TEXT_EMPTY', '缺少 text。', { violations: [{ code: 'E_SPEECH_TEXT_EMPTY', field: 'text', message: '没有旁白文本。', fix: '传 {text:"…"}' }] })
        return
      }
      if (!apiKey) {
        fail(res, 422, 'E_VOICE_KEY_MISSING', '没有可用的 AIPing Key。', {
          violations: [{ code: 'E_VOICE_KEY_MISSING', field: 'headers', message: '缺少 Key。', fix: '加 X-Stepframe-Api-Key 头。' }],
        })
        return
      }
      const job = createJob({ kind: 'voice', title: '旁白合成' })
      job.text = text.slice(0, 10_000)
      job.tone = String(body?.tone || 'narration')
      job.voiceId = String(body?.voiceId || '')
      job.speed = Number(body?.speed) || 1
      saveJob(job)
      rememberIdempotency(key, job.id)
      void runVoiceJob(job, { apiKey, apiBaseUrl })
      if (waitSeconds) await waitForTerminal(job, waitSeconds)
      sendJson(res, 202, { ok: true, job: snapshot(job) })
      return
    }

    const validation = await validateBody(body, {
      // 预演（dryRun）不合成旁白，所以只对真正出片要求 Key。
      requireVoice: kind === 'film' && body?.dryRun !== true,
      hasApiKey: !!apiKey,
    })
    if (!validation.ok) {
      sendJson(res, 422, {
        ok: false,
        error: { code: 'E_POLICY', message: '请求不符合步帧交付规范，未执行。' },
        violations: validation.violations,
        warnings: validation.warnings,
        next: '按 violations[].fix 改完后重试。',
      })
      return
    }

    const job = createJob({
      kind,
      plan: validation.plan,
      title: validation.plan.title,
      dryRun: kind === 'plan' ? true : body?.dryRun === true,
    })
    job.warnings = validation.warnings
    saveJob(job)
    rememberIdempotency(key, job.id)

    if (kind === 'plan' || job.dryRun) {
      await runPlanJob(job)
    } else {
      void runFilmJob(job, { apiKey, apiBaseUrl })
    }
    if (waitSeconds) await waitForTerminal(job, waitSeconds)
    sendJson(res, 202, { ok: true, job: snapshot(job) })
  }

  function streamEvents(req, res, job) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    if (typeof res.flushHeaders === 'function') res.flushHeaders()
    let closed = false
    let last = ''
    const send = (payload) => {
      if (res.writableEnded) return
      res.write(`data: ${JSON.stringify(payload)}\n\n`)
    }
    const tick = () => {
      if (closed) return
      const current = snapshot(readJob(job.id) || job)
      const fingerprint = JSON.stringify({ status: current.status, stages: current.stages, artifacts: current.artifacts.length })
      if (fingerprint !== last) {
        last = fingerprint
        send({ type: 'job', job: current })
      } else {
        send({ type: 'ping', at: Date.now() })
      }
      if (['succeeded', 'failed', 'cancelled'].includes(current.status)) {
        send({ type: 'done', job: current })
        closed = true
        clearInterval(timer)
        if (!res.writableEnded) res.end()
      }
    }
    const timer = setInterval(tick, EVENT_TICK_MS)
    timer.unref?.()
    res.on('close', () => {
      closed = true
      clearInterval(timer)
    })
    tick()
  }

  async function handle(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    const pathname = url.pathname
    const baseUrl = getServerUrl ? String(getServerUrl()).replace(/\/$/, '') : ''

    if (!originAllowed(req)) {
      fail(res, 403, 'E_ORIGIN_REJECTED', '拒绝来自其他站点的调用。')
      return
    }

    // 没有任何凭据的探测请求只返回「需要 Token」，方便外部 Agent 判断服务是否在跑。
    if (pathname === '/local/v1/health' && req.method === 'GET') {
      const runtime = pipelineService.runtimeReport()
      sendJson(res, 200, {
        ok: true,
        authRequired: true,
        version: VERSION,
        policy: FILM_POLICY_VERSION,
        runtime: {
          ffmpeg: !!runtime.ffmpeg,
          asr: !!runtime.asr?.ready,
          remotion: !!runtime.remotion?.ready,
        },
        auth: authorized(req),
        queued: listJobs().filter((job) => ['queued', 'running'].includes(job.status)).length,
      })
      return
    }

    if (!authorized(req)) {
      fail(res, 401, 'E_UNAUTHORIZED', '缺少或错误的 Bearer Token。', {
        hint: `Token 文件：${tokenFile}（或设置 ONESTEP_GATEWAY_TOKEN）。`,
        manifest: '/local/v1/manifest',
      })
      return
    }

    if (pathname === '/local/v1/manifest' && req.method === 'GET') {
      sendJson(res, 200, manifest(baseUrl || `http://127.0.0.1`))
      return
    }

    if (pathname === '/local/v1/agent-settings' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, agentSettings: agentSettingsMeta({ dataDir }) })
      return
    }

    if (pathname === '/local/v1/creation-flow' && req.method === 'GET') {
      const flow = currentCreationFlow()
      sendJson(res, 200, {
        ok: true,
        ...flow,
        recommendedStages: [...CREATION_FLOW_PREPRODUCTION_IDS],
        motionStandard: {
          id: MOTION_STANDARD_ID,
          shotBrief: MOTION_SHOT_BRIEF_REQUIREMENTS,
          contract: MOTION_CRAFT_CONTRACT,
          selfCheck: MOTION_CRAFT_SELF_CHECK,
          pipelineSop: ANIMATION_PIPELINE_SOP,
        },
      })
      return
    }

    if (pathname === '/local/v1/templates' && req.method === 'GET') {
      const base = baseUrl || 'http://127.0.0.1'
      const query = url.searchParams.get('query') || ''
      const limit = Math.max(1, Math.min(50, Number(url.searchParams.get('limit')) || 8))
      try {
        const response = await fetch(
          `${base}/local/motion/templates?query=${encodeURIComponent(query)}&limit=${limit}`,
          { signal: AbortSignal.timeout(8000) },
        )
        const data = await response.json()
        if (!response.ok) {
          fail(res, 502, 'E_TEMPLATES_UNAVAILABLE', data?.error || '模板库暂不可用。')
          return
        }
        const items = [...(data.builtin || []), ...(data.motion || []), ...(data.items || [])]
        sendJson(res, 200, {
          ok: true,
          query,
          items: items.slice(0, limit).map((item) => ({
            id: item.id,
            source: item.source || 'builtin',
            name: item.name,
            summary: item.summary || item.description || '',
            tags: item.tags || [],
            duration: item.duration ?? null,
          })),
          totals: data.totals || null,
        })
      } catch (error) {
        fail(res, 502, 'E_TEMPLATES_UNAVAILABLE', String(error?.message || error))
      }
      return
    }

    if (pathname === '/local/v1/motions' && req.method === 'GET') {
      const base = baseUrl || 'http://127.0.0.1'
      const limit = Math.max(1, Math.min(200, Number(url.searchParams.get('limit')) || 50))
      try {
        const response = await fetch(`${base}/local/motion/list`, { signal: AbortSignal.timeout(8000) })
        const data = await response.json()
        if (!response.ok) {
          fail(res, 502, 'E_MOTION_UNAVAILABLE', data?.error || '动效工程暂不可用。')
          return
        }
        const items = (data.projects || []).slice(0, limit).map((project) => ({
          id: project.id,
          name: project.name || '',
          width: project.width ?? null,
          height: project.height ?? null,
          duration: project.duration ?? null,
          updatedAt: project.updatedAt ?? null,
        }))
        sendJson(res, 200, { ok: true, items, total: (data.projects || []).length })
      } catch (error) {
        fail(res, 502, 'E_MOTION_UNAVAILABLE', String(error?.message || error))
      }
      return
    }

    if (pathname === '/local/v1/knowledge/status' && req.method === 'GET') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      sendJson(res, 200, await knowledgeService.status())
      return
    }

    if (pathname === '/local/v1/knowledge/local/bases' && req.method === 'GET') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      sendJson(res, 200, { ok: true, items: knowledgeService.local.listBases() })
      return
    }

    if (pathname === '/local/v1/knowledge/local/search' && req.method === 'POST') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      let body
      try {
        body = await readBody(req)
      } catch (error) {
        fail(res, error.code === 'E_BODY_TOO_LARGE' ? 413 : 400, error.code || 'E_JSON', error.message)
        return
      }
      try {
        sendJson(res, 200, knowledgeService.local.search(body))
      } catch (error) {
        failKnowledge(res, error)
      }
      return
    }

    if (pathname === '/local/v1/knowledge/local/read' && req.method === 'POST') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      let body
      try {
        body = await readBody(req)
      } catch (error) {
        fail(res, error.code === 'E_BODY_TOO_LARGE' ? 413 : 400, error.code || 'E_JSON', error.message)
        return
      }
      try {
        sendJson(res, 200, knowledgeService.local.readDocument(body))
      } catch (error) {
        failKnowledge(res, error)
      }
      return
    }

    if (pathname === '/local/v1/knowledge/context' && req.method === 'POST') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      let body
      try {
        body = await readBody(req)
      } catch (error) {
        fail(res, error.code === 'E_BODY_TOO_LARGE' ? 413 : 400, error.code || 'E_JSON', error.message)
        return
      }
      try {
        sendJson(res, 200, await knowledgeService.buildContext(body))
      } catch (error) {
        failKnowledge(res, error)
      }
      return
    }

    if (pathname === '/local/v1/knowledge/bases' && req.method === 'GET') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      try {
        const query = url.searchParams.get('query') || ''
        const limit = Math.max(1, Math.min(20, Number(url.searchParams.get('limit')) || 20))
        sendJson(res, 200, await knowledgeService.listBases({ query, limit }))
      } catch (error) {
        failKnowledge(res, error)
      }
      return
    }

    if (pathname === '/local/v1/knowledge/search' && req.method === 'POST') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      let body
      try {
        body = await readBody(req)
      } catch (error) {
        fail(res, error.code === 'E_BODY_TOO_LARGE' ? 413 : 400, error.code || 'E_JSON', error.message)
        return
      }
      try {
        sendJson(res, 200, await knowledgeService.search(body))
      } catch (error) {
        failKnowledge(res, error)
      }
      return
    }

    if (pathname === '/local/v1/knowledge/read' && req.method === 'POST') {
      if (!knowledgeService) {
        fail(res, 501, 'E_KNOWLEDGE_DISABLED', '当前构建没有启用知识库。')
        return
      }
      let body
      try {
        body = await readBody(req)
      } catch (error) {
        fail(res, error.code === 'E_BODY_TOO_LARGE' ? 413 : 400, error.code || 'E_JSON', error.message)
        return
      }
      try {
        sendJson(res, 200, await knowledgeService.read(body))
      } catch (error) {
        failKnowledge(res, error)
      }
      return
    }

    if (pathname === '/local/v1/validate' && req.method === 'POST') {      let body
      try {
        body = await readBody(req)
      } catch (error) {
        fail(res, error.code === 'E_BODY_TOO_LARGE' ? 413 : 400, error.code || 'E_JSON', error.message)
        return
      }
      const apiKey = apiKeyFrom(req, body)
      const validation = await validateBody(body, { requireVoice: false, hasApiKey: !!apiKey })
      const flowMeta = creationFlowMeta(currentCreationFlow())
      sendJson(res, validation.ok ? 200 : 422, {
        ok: validation.ok,
        policy: FILM_POLICY_VERSION,
        plan: validation.plan,
        creationFlow: flowMeta,
        violations: validation.violations,
        warnings: validation.warnings,
        next: validation.ok
          ? '先用 POST /local/v1/plans 预演，再 POST /local/v1/films 渲染。'
          : '按 violations[].fix 修改后重试；flow.stages 为可选进度记录，缺失、乱序或 skipped 不影响通过。',
      })
      return
    }

    if (pathname === '/local/v1/plans' && req.method === 'POST') {
      await handleCreate(req, res, url, { kind: 'plan' })
      return
    }

    if (pathname === '/local/v1/films' && req.method === 'POST') {
      await handleCreate(req, res, url, { kind: 'film' })
      return
    }

    if (pathname === '/local/v1/voice' && req.method === 'POST') {
      await handleCreate(req, res, url, { kind: 'voice' })
      return
    }

    if (pathname === '/local/v1/jobs' && req.method === 'GET') {
      const status = url.searchParams.get('status') || ''
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get('limit')) || 20))
      const list = listJobs()
        .filter((job) => !status || job.status === status)
        .slice(0, limit)
        .map(snapshot)
      sendJson(res, 200, { ok: true, jobs: list })
      return
    }

    const jobMatch = /^\/local\/v1\/jobs\/(gw_[A-Za-z0-9]{8,40})(\/events|\/cancel|\/artifacts\/[^/]+)?$/.exec(pathname)
    if (jobMatch) {
      const job = readJob(jobMatch[1])
      if (!job) {
        fail(res, 404, 'E_NOT_FOUND', '找不到这条任务。')
        return
      }
      const action = jobMatch[2] || ''
      if (!action && (req.method === 'GET' || req.method === 'HEAD')) {
        sendJson(res, 200, { ok: true, job: snapshot(job) })
        return
      }
      if (action === '/events' && req.method === 'GET') {
        streamEvents(req, res, job)
        return
      }
      if (action === '/cancel' && req.method === 'POST') {
        if (['succeeded', 'failed', 'cancelled'].includes(job.status)) {
          sendJson(res, 200, { ok: true, job: snapshot(job), note: '任务已结束，无需取消。' })
          return
        }
        job.cancelRequested = true
        if (job.pipelineId) pipelineService.cancel(job.pipelineId)
        if (job.status === 'queued' && !job.pipelineId) {
          job.status = 'cancelled'
          job.finishedAt = Date.now()
          job.error = { code: 'E_CANCELLED', message: '任务在开始前被取消。', fix: '需要时重新提交。' }
        }
        saveJob(job)
        notify(job)
        sendJson(res, 200, { ok: true, job: snapshot(job) })
        return
      }
      if (action.startsWith('/artifacts/')) {
        const name = decodeURIComponent(action.slice('/artifacts/'.length))
        const artifact = collectArtifacts(job).find((item) => item.name === name)
        if (!artifact) {
          fail(res, 404, 'E_ARTIFACT_NOT_FOUND', `还没有产物：${name}。`, { artifacts: collectArtifacts(job).map((item) => item.name) })
          return
        }
        if (!fs.existsSync(artifact.path)) {
          fail(res, 410, 'E_ARTIFACT_GONE', '产物文件已不在磁盘上。')
          return
        }
        sendFile(res, artifact.path)
        return
      }
      fail(res, 405, 'E_METHOD', '这个任务接口不支持该请求方法。')
      return
    }

    fail(res, 404, 'E_NOT_FOUND', '未知的网关接口，先 GET /local/v1/manifest。')
  }

  return {
    handle,
    token: TOKEN,
    tokenFile,
    manifest: () => manifest(getServerUrl ? String(getServerUrl()).replace(/\/$/, '') : 'http://127.0.0.1'),
  }
}
