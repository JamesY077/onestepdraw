#!/usr/bin/env node
/**
 * 步帧 Stepframe 本地运行服务。
 *
 * - 托管 `dist/` 中的前端产物，并为 SPA 路由回退到 index.html；
 * - 把 `/api` 反向代理到 AIPing 官方接口（支持 SSE 流式透传）；
 * - 兼容旧的图片 / 3D 资源代理；
 * - 只监听 127.0.0.1，默认自动打开浏览器。
 *
 * 用法：
 *   node server/local/server.mjs
 *   node server/local/server.mjs --port 5800 --no-open
 */

import http from 'node:http'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { pipeline } from 'node:stream'
import { exec } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildCustomAgent, buildRunPrompt, detectAgents, getInstalledAgent, runAgent } from './agents.mjs'
import {
  ensureDesktopAgentAccess,
  resolveStepframeBundleIds,
  resolveStepframeWindowName,
} from './desktopAccess.mjs'
import { createGatewayService } from './gateway.mjs'
import { createAgentSkillService } from './agentSkill.mjs'
import {
  CREATION_FLOW_STAGE_DEFINITIONS,
  readCreationFlow,
  writeCreationFlow,
} from './creationFlow.mjs'
import {
  agentSettingsMeta,
  canonicalAgentVideoModelId,
  normalizeAgentVideoModelId,
  readAgentSettings,
  writeAgentSettings,
} from './agentSettings.mjs'
import { createKnowledgeService, describeKnowledge } from './knowledge.mjs'
import { createMotionService } from './motion.mjs'
import { createPipelineService, transcribeAudioFile } from './pipeline.mjs'
import { createPublicUploadService } from './publicUpload.mjs'
import { MIME_TYPES, sendFile } from './staticFiles.mjs'
import { ensureStorageLayout } from './storage.mjs'
import { createUpdateService } from './updates.mjs'
import { createTemplateLibraryService } from './templateLibrary.mjs'
import { createWebService } from './web.mjs'

export { sendFile }

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')
const distDir = path.join(rootDir, 'dist')
/** App 模式下素材写到用户数据目录，避免写进 .app 包体（升级会被覆盖）。 */
const dataDir = process.env.ONESTEP_DATA_DIR
  ? path.resolve(process.env.ONESTEP_DATA_DIR)
  : rootDir
const appVersion = (() => {
  if (process.env.ONESTEP_APP_VERSION) return String(process.env.ONESTEP_APP_VERSION).trim()
  try {
    return JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version || '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

const args = process.argv.slice(2)
const noOpen = args.includes('--no-open')
const portFlagIndex = args.indexOf('--port')
const requestedPort = Number(
  portFlagIndex >= 0 ? args[portFlagIndex + 1] : process.env.PORT || process.env.ONESTEP_PORT || 5500,
)
const host = process.env.ONESTEP_HOST || '127.0.0.1'
/** 默认工作区目录名：与前端 DEFAULT_WORKSPACE_FOLDER 保持一致。 */
const DEFAULT_WORKSPACE_FOLDER = 'stepframe'
const storageLayout = ensureStorageLayout(dataDir)

function createProxy(prefix, targetBase, stripPrefix = false) {
  const target = new URL(targetBase)
  const transport = target.protocol === 'http:' ? http : https
  const port = target.port || (target.protocol === 'http:' ? 80 : 443)

  return (req, res) => {
    let upstreamPath = req.url || '/'
    if (stripPrefix) {
      upstreamPath = upstreamPath.slice(prefix.length) || '/'
    }

    const headers = { ...req.headers, host: target.host }
    delete headers.connection
    delete headers.origin
    delete headers.referer

    const proxyReq = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port,
        method: req.method,
        path: upstreamPath,
        headers,
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
        // 预览切换素材或取消流式对话时，同时关闭上游响应。
        pipeline(proxyRes, res, () => {})
      },
    )

    proxyReq.on('error', (error) => {
      if (res.destroyed || res.headersSent) return res.destroy()
      sendJson(res, 502, { error: { message: `本地代理连接失败：${error.message}` } })
    })

    res.once('close', () => {
      if (!res.writableFinished) proxyReq.destroy()
    })
    req.pipe(proxyReq)
  }
}

const proxies = [
  { prefix: '/api', handler: createProxy('/api', process.env.STEPFRAME_TARGET || 'https://aiping.cn') },
  {
    prefix: '/v2fun-assets',
    handler: createProxy('/v2fun-assets', 'https://oss-cn-1.v2fun.art', true),
  },
  {
    prefix: '/ai-image-assets',
    handler: createProxy(
      '/ai-image-assets',
      'https://ark-acg-cn-beijing.tos-cn-beijing.volces.com',
      true,
    ),
  },
]

function readJsonBody(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求内容过大。'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8')
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        reject(new Error('请求内容不是合法 JSON。'))
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(payload))
}

function currentBaseUrl() {
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : startPort
  return `http://${host}:${port}`
}

async function handleAgents(req, res, requestUrl) {
  const refresh = new URL(requestUrl, 'http://localhost').searchParams.get('refresh') === '1'
  try {
    const agents = await detectAgents({ refresh })
    sendJson(res, 200, {
      agents,
      rootDir,
      platform: process.platform,
      scannedAt: new Date().toISOString(),
    })
  } catch (error) {
    sendJson(res, 500, { error: { message: error?.message || '扫描本机 Agent 失败。' } })
  }
}

/** 保存用户上传的参考素材到 generated/uploads，返回可直接访问的地址。 */
function handleUpload(req, res) {
  const rawName = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : ''
  let fileName = ''
  try {
    fileName = decodeURIComponent(rawName)
  } catch {
    fileName = rawName
  }
  fileName = path.basename(fileName || `upload-${Date.now()}`).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  if (!fileName || fileName === '.' || fileName === '..') fileName = `upload-${Date.now()}`

  const contentType = String(req.headers['content-type'] || 'application/octet-stream').split(';')[0].trim()
  let extension = path.extname(fileName).toLowerCase()
  if (!extension) {
    const guessed = Object.entries(MIME_TYPES).find(([, mime]) => mime.split(';')[0] === contentType)
    extension = guessed ? guessed[0] : ''
    if (extension) fileName = `${fileName}${extension}`
  }

  const uploadDir = storageLayout.uploads
  try {
    fs.mkdirSync(uploadDir, { recursive: true })
  } catch (error) {
    sendJson(res, 500, { error: { message: `无法创建上传目录：${error.message}` } })
    return
  }

  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const target = path.join(uploadDir, `${unique}-${fileName}`)
  // 默认不设上限：长录音、多机位素材都是正常需求，只受磁盘空间限制。
  const limit = Number(process.env.ONESTEP_UPLOAD_LIMIT_BYTES || 0)
  const output = fs.createWriteStream(target)
  let size = 0
  let failed = false

  const abort = (message) => {
    if (failed) return
    failed = true
    output.destroy()
    fs.rm(target, { force: true }, () => {})
    sendJson(res, 413, { error: { message } })
  }

  req.on('data', (chunk) => {
    if (failed) return
    size += chunk.length
    if (limit > 0 && size > limit) {
      abort(`单个素材超过 ${Math.round(limit / 1024 / 1024)}MB 上限。`)
      req.destroy()
    }
  })
  req.on('error', () => abort('上传中断，请重试。'))
  output.on('error', (error) => abort(`保存失败：${error.message}`))
  output.on('finish', () => {
    if (failed) return
    sendJson(res, 200, {
      url: `/generated/uploads/${encodeURIComponent(path.basename(target))}`,
      path: target,
      name: fileName,
      size,
    })
  })
  req.pipe(output)
}

/**
 * 解析需要转写的音频文件：只接受上传目录里的文件，或本地服务 /generated 下的音频，
 * 避免把任意本机路径交给语音模型。
 */
function resolveTranscribeFile(body) {
  const uploadDir = path.resolve(storageLayout.uploads)
  const rawPath = String(body?.path || '').trim()
  if (rawPath) {
    const file = path.resolve(rawPath)
    let realFile = ''
    let realUploadDir = ''
    try {
      realUploadDir = fs.realpathSync(uploadDir)
      realFile = fs.realpathSync(file)
    } catch {
      realFile = ''
    }
    if (
      file.startsWith(`${uploadDir}${path.sep}`) &&
      realFile &&
      realUploadDir &&
      realFile.startsWith(`${realUploadDir}${path.sep}`) &&
      fs.statSync(realFile).isFile()
    ) {
      return { file: realFile }
    }
    return { error: '只能转写刚刚上传到本机的音频文件。' }
  }

  const rawUrl = String(body?.url || '').trim()
  if (!rawUrl.startsWith('/generated/')) {
    return { error: '需要上传音频的本地路径，或 /generated/ 音频地址。' }
  }
  let relative = ''
  try {
    relative = decodeURIComponent(rawUrl.slice('/generated/'.length).split(/[?#]/)[0])
  } catch {
    relative = ''
  }
  const generatedDir = path.resolve(storageLayout.generated)
  const candidate = path.resolve(generatedDir, relative)
  let realFile = ''
  let realGeneratedDir = ''
  try {
    realGeneratedDir = fs.realpathSync(generatedDir)
    realFile = fs.realpathSync(candidate)
  } catch {
    realFile = ''
  }
  if (
    !relative ||
    !candidate.startsWith(`${generatedDir}${path.sep}`) ||
    !realFile ||
    !realGeneratedDir ||
    !realFile.startsWith(`${realGeneratedDir}${path.sep}`) ||
    !fs.statSync(realFile).isFile()
  ) {
    return { error: '找不到可转写的项目音频文件。' }
  }
  return { file: realFile }
}

/** 对话附件与剪辑台的音频转写：返回逐字/逐词时间，供自动逐字对齐使用。 */
async function handleTranscribe(req, res, url) {
  let body
  try {
    body = await readJsonBody(req, 200_000)
  } catch (error) {
    sendJson(res, 400, { error: { message: error.message } })
    return
  }
  const resolved = resolveTranscribeFile(body)
  if (!resolved.file) {
    sendJson(res, 400, { error: { message: resolved.error || '音频文件不可转写。' } })
    return
  }
  try {
    const parsed = await transcribeAudioFile(resolved.file, {
      rootDir,
      language: typeof body?.language === 'string' ? body.language.slice(0, 24) : 'auto',
      prompt: typeof body?.prompt === 'string' ? body.prompt.slice(0, 600) : '',
    })
    const text = parsed.cues.map((cue) => cue.text).join('\n').trim()
    sendJson(res, 200, {
      text,
      language: parsed.language || '',
      cueCount: parsed.cues.length,
      wordCount: parsed.words.length,
      cues: parsed.cues,
      words: parsed.words,
    })
  } catch (error) {
    sendJson(res, 500, { error: { message: String(error?.message || error).slice(0, 300) } })
  }
}

/** 设置页「创作流程」同步：读写应用自己的 creation-flow.json，供所有 Agent 入口读取。 */
async function handleCreationFlowRoute(req, res) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
  if (origin) {
    try {
      const hostname = new URL(origin).hostname
      if (!['127.0.0.1', 'localhost', '::1'].includes(hostname)) {
        sendJson(res, 403, { ok: false, error: { message: '拒绝来自其他站点的创作流程写入。' } })
        return
      }
    } catch {
      sendJson(res, 403, { ok: false, error: { message: 'Origin 不合法。' } })
      return
    }
  }
  if (req.method === 'GET') {
    const flow = readCreationFlow({ rootDir, dataDir })
    sendJson(res, 200, { ok: true, ...flow })
    return
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: { message: '只支持 GET / POST。' } })
    return
  }
  let body
  try {
    body = await readJsonBody(req, 500_000)
  } catch (error) {
    sendJson(res, 400, { ok: false, error: { message: error?.message || '请求解析失败。' } })
    return
  }
  try {
    const flow = writeCreationFlow({ rootDir, dataDir, payload: body })
    sendJson(res, 200, { ok: true, creationFlow: flow })
  } catch (error) {
    sendJson(res, 400, {
      ok: false,
      error: { code: error?.code || 'E_CREATION_FLOW_INVALID', message: String(error?.message || error) },
    })
  }
}

/** 设置页「视频模型」同步：读写应用自己的 agent-settings.json，供所有 Agent 入口读取。 */
async function handleAgentSettingsRoute(req, res) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
  if (origin) {
    try {
      const hostname = new URL(origin).hostname
      if (!['127.0.0.1', 'localhost', '::1'].includes(hostname)) {
        sendJson(res, 403, { ok: false, error: { message: '拒绝来自其他站点的视频模型配置写入。' } })
        return
      }
    } catch {
      sendJson(res, 403, { ok: false, error: { message: 'Origin 不合法。' } })
      return
    }
  }
  if (req.method === 'GET') {
    sendJson(res, 200, { ok: true, ...agentSettingsMeta({ dataDir }) })
    return
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: { message: '只支持 GET / POST。' } })
    return
  }
  let body
  try {
    body = await readJsonBody(req, 20_000)
  } catch (error) {
    sendJson(res, 400, { ok: false, error: { message: error?.message || '请求解析失败。' } })
    return
  }
  try {
    writeAgentSettings({ dataDir, payload: body })
    sendJson(res, 200, { ok: true, agentSettings: agentSettingsMeta({ dataDir }) })
  } catch (error) {
    sendJson(res, 400, {
      ok: false,
      error: { code: error?.code || 'E_AGENT_SETTINGS_INVALID', message: String(error?.message || error) },
    })
  }
}

async function handleAgentRun(req, res, url) {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
  if (origin) {
    let originHost = ''
    try {
      originHost = new URL(origin).host
    } catch {
      originHost = ''
    }
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : startPort
    const allowedHosts = new Set([`${host}:${port}`, `localhost:${port}`, `127.0.0.1:${port}`])
    if (!originHost || !allowedHosts.has(originHost)) {
      sendJson(res, 403, { error: { message: '拒绝来自其他站点的 Agent 调用。' } })
      return
    }
  }

  const contentType = String(req.headers['content-type'] || '').toLowerCase()
  if (!contentType.includes('application/json')) {
    sendJson(res, 415, { error: { message: '请求必须使用 application/json。' } })
    return
  }

  let body
  try {
    body = await readJsonBody(req)
  } catch (error) {
    sendJson(res, 400, { error: { message: error?.message || '请求解析失败。' } })
    return
  }

  const agentId = typeof body?.agentId === 'string' ? body.agentId : ''
  const messages = Array.isArray(body?.messages) ? body.messages : []
  const apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : ''
  const apiBaseUrl = typeof body?.apiBaseUrl === 'string' ? body.apiBaseUrl.trim() : ''
  const model = typeof body?.model === 'string' ? body.model.trim().slice(0, 120) : ''
  const mode = body?.mode === 'create' ? 'create' : 'chat'
  const automation = body?.automation === 'auto' ? 'auto' : 'default'
  const creativeEngine =
    body?.creativeEngine === 'animation' || body?.creativeEngine === 'general'
      ? body.creativeEngine
      : 'aigc'
  const projectSummary =
    typeof body?.projectSummary === 'string' ? body.projectSummary.slice(0, 6000) : ''
  const skills = typeof body?.skills === 'string' ? body.skills.slice(0, 20000) : ''
  // 创作流程以设置页同步到本地服务的 9 环配置为权威；前端也会带同一份结构化阶段。
  // 只有 9 个环节齐全的客户端配置才被采用，否则一律回落到本地服务配置，避免绕过/缺环。
  const serverFlow = readCreationFlow({ rootDir, dataDir })
  const requestedStages = Array.isArray(body?.pipelineSkills) ? body.pipelineSkills : []
  const knownStageIds = new Set(CREATION_FLOW_STAGE_DEFINITIONS.map((stage) => stage.id))
  const requestedIds = new Set(
    requestedStages
      .map((stage) => String(stage?.stageId || stage?.id || '').trim())
      .filter((id) => knownStageIds.has(id)),
  )
  const pipelineStages = requestedIds.size === knownStageIds.size ? requestedStages : serverFlow.stages
  // 视频模型以设置页同步到本地服务的配置为权威；前端请求可带同一份选择，非法值不覆盖服务端配置。
  const storedAgentSettings = readAgentSettings({ dataDir })
  const requestedVideoModel = canonicalAgentVideoModelId(body?.agentVideoModel)
  const agentVideoModel = requestedVideoModel || normalizeAgentVideoModelId(storedAgentSettings.agentVideoModel)

  if (!agentId) {
    sendJson(res, 400, { error: { message: '缺少 agentId。' } })
    return
  }

  let installed = null
  if (agentId === 'custom') {
    const custom = body?.custom && typeof body.custom === 'object' ? body.custom : null
    installed = buildCustomAgent({
      name: typeof custom?.name === 'string' ? custom.name : '',
      command: typeof custom?.command === 'string' ? custom.command : '',
    })
    if (!installed) {
      sendJson(res, 400, { error: { message: '自定义命令为空，请先在设置里填写。' } })
      return
    }
  } else {
    installed = await getInstalledAgent(agentId)
  }

  if (!installed) {
    sendJson(res, 404, { error: { message: '没有检测到该 Agent，请先在设置里扫描或安装。' } })
    return
  }

  const { preset, command } = installed
  const baseUrl = currentBaseUrl()
  // Codex 的 Computer Use 需要把步帧自己的窗口写进应用白名单，否则本机 Agent 无法直接看剪辑台。
  const isCodexAgent =
    preset.id === 'codex' || /(^|[\\/])codex(?:\.exe)?$/i.test(String(command || ''))
  const desktopAccess = isCodexAgent
    ? {
        ...ensureDesktopAgentAccess({ agentId: 'codex' }),
        windowName: resolveStepframeWindowName(),
        bundleId: resolveStepframeBundleIds()[0] || '',
      }
    : null
  const prompt = buildRunPrompt({
    messages,
    rootDir,
    baseUrl,
    agentName: preset.name,
    mode,
    automation,
    creativeEngine,
    projectSummary,
    skills,
    pipelineStages,
    agentVideoModel,
    desktopAccess,
    knowledge: {
      ...describeKnowledge({ dataDir }),
      refs: Array.isArray(body?.knowledge?.refs) ? body.knowledge.refs : [],
      context: typeof body?.knowledge?.context === 'string' ? body.knowledge.context : '',
    },
  })

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  if (typeof res.flushHeaders === 'function') res.flushHeaders()

  const send = (payload) => {
    if (res.writableEnded) return
    res.write(`data: ${JSON.stringify(payload)}\n\n`)
  }

  send({
    type: 'start',
    agent: { id: preset.id, name: preset.name, vendor: preset.vendor },
    baseUrl,
  })
  if (desktopAccess?.ok) {
    if (desktopAccess.changed) {
      send({
        type: 'log',
        text: `已开放剪辑台窗口操作权限（${desktopAccess.added.join('、')}）。\n`,
      })
    }
  } else if (desktopAccess && !desktopAccess.skipped) {
    send({
      type: 'log',
      text: `未能自动开放剪辑台窗口操作权限：${desktopAccess.error || '未知原因'}。\n`,
    })
  }

  const { child, done, stop } = runAgent({
    preset,
    command,
    prompt,
    rootDir,
    baseUrl,
    model,
    agentVideoModel,
    apiKey: apiKey.length >= 8 && !/\s/.test(apiKey) ? apiKey : '',
    apiBaseUrl,
    onDelta: (text) => send({ type: 'delta', text }),
    onLog: (text) => send({ type: 'log', text }),
  })

  let closed = false
  const finish = (payload) => {
    if (closed) return
    closed = true
    send(payload)
    if (!res.writableEnded) res.end()
  }

  // 任务只由用户主动暂停/停止或子进程自行结束来收尾，不再设置自动超时硬停。
  res.on('close', () => {
    if (closed) return
    closed = true
    stop('SIGTERM')
  })

  done.then((result) => {
    if (result.error) {
      finish({ type: 'error', message: result.error })
      return
    }
    finish({
      type: 'done',
      exitCode: result.exitCode,
      stderrTail: result.stderrTail || '',
    })
  })
}

async function handleWorkspaceRoute(req, res) {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const pathname = url.pathname

  // 工作区目录：创建默认目录，或登记用户指定的目录。
  if (pathname === '/local/workspace/ensure' && req.method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) })
      return
    }
    const requested = typeof body?.path === 'string' && body.path.trim()
      ? path.resolve(body.path.trim())
      : path.join(os.homedir(), 'Documents', DEFAULT_WORKSPACE_FOLDER)
    try {
      fs.mkdirSync(requested, { recursive: true })
      if (!fs.statSync(requested).isDirectory()) throw new Error('目标不是目录')
      sendJson(res, 200, { ok: true, path: requested, created: true })
    } catch (error) {
      sendJson(res, 400, { ok: false, path: requested, error: String(error?.message || error) })
    }
    return
  }

  // 目录选择：校验 + 列出子目录，供「指定本地工作目录」使用。
  if (pathname === '/local/workspace/list' && req.method === 'POST') {
    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) })
      return
    }
    const requested = typeof body?.path === 'string' && body.path.trim()
      ? path.resolve(body.path)
      : os.homedir()
    try {
      const stat = fs.statSync(requested)
      if (!stat.isDirectory()) throw new Error('目标不是目录')
      const entries = fs
        .readdirSync(requested, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .slice(0, 200)
        .map((entry) => ({ name: entry.name, path: path.join(requested, entry.name) }))
        .sort((a, b) => a.name.localeCompare(b.name))
      sendJson(res, 200, { ok: true, path: requested, parent: path.dirname(requested), entries })
    } catch (error) {
      sendJson(res, 400, { ok: false, path: requested, error: String(error?.message || error) })
    }
    return
  }

  sendJson(res, 404, { ok: false, error: '未知的工作区接口。' })
}

const motionService = createMotionService({
  dataDir,
  rootDir,
  sendJson,
  sendFile,
  projectRoot: storageLayout.motionProjects,
  cacheRoot: storageLayout.motionCache,
  generatedRoot: storageLayout.generated,
  exportRoot: storageLayout.videos,
  uploadsRoot: storageLayout.uploads,
  historyRoot: storageLayout.history,
})
const publicUploadService = createPublicUploadService({ dataDir, sendJson })
const pipelineService = createPipelineService({
  dataDir,
  rootDir,
  sendJson,
  sendFile,
  getServerUrl: () => `http://127.0.0.1:${server.address()?.port || process.env.PORT || 41739}`,
  pipelineRoot: storageLayout.pipeline,
  exportRoot: storageLayout.generated,
  historyRoot: storageLayout.history,
})
/** ima 知识库：只读检索，供写旁白/文案前取证，不参与成片流水线。 */
const knowledgeService = createKnowledgeService({ dataDir, sendJson })
/** 网页读取：内置 Agent 分析用户给出的网址（静态抓取 + 无头浏览器渲染）。 */
const webService = createWebService({ sendJson, generatedDir: storageLayout.generated })

/**
 * 外部 Agent 网关：Codex / dsh 等超级 Agent 通过 /local/v1 调用步帧出片。
 * 只监听本机 + Bearer Token，规范校验与渲染都复用现有流水线。
 */
const gatewayService = createGatewayService({
  dataDir,
  rootDir,
  sendJson,
  sendFile,
  getServerUrl: () => `http://127.0.0.1:${server.address()?.port || process.env.PORT || 41739}`,
  pipelineService,
  knowledgeService,
})

/** 设置页「Skill 安装」：生成可复制 / 下载的 SKILL.md 与 MCP 配置，让其他 Agent 接入步帧。 */
const agentSkillService = createAgentSkillService({
  rootDir,
  tokenFile: gatewayService.tokenFile,
  hasToken: !!gatewayService.token,
  version: appVersion,
  getBaseUrl: () => currentBaseUrl(),
  sendJson,
})

/** 版本更新：检查清单、自动下载并校验安装包、记录更新公告展示状态。 */
const updateService = createUpdateService({
  appVersion,
  dataDir: storageLayout.root,
  packaged: !!process.resourcesPath,
})

/** 模板库定期更新：对比内置模板清单版本，自动/手动记录同步结果与更新历史。 */
const templateLibraryService = createTemplateLibraryService({
  rootDir,
  dataDir: storageLayout.root,
})

/**
 * /local/updates：检查更新、自动下载安装包、保存更新设置、跳过版本与公告确认。
 * 只返回可展示的字段；真正的网络请求都在服务端做，避免浏览器 CORS 问题。
 */
async function handleUpdates(req, res, requestUrl) {
  let pathname
  try {
    pathname = new URL(requestUrl, 'http://localhost').pathname
  } catch {
    sendJson(res, 400, { ok: false, error: 'Bad Request' })
    return
  }
  if (pathname === '/local/updates/state') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
      return
    }
    sendJson(res, 200, updateService.state())
    return
  }
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
    return
  }
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin : ''
  if (origin) {
    try {
      const hostname = new URL(origin).hostname
      if (!['127.0.0.1', 'localhost', '::1'].includes(hostname)) {
        sendJson(res, 403, { ok: false, error: '拒绝来自其他站点的更新设置写入。' })
        return
      }
    } catch {
      sendJson(res, 403, { ok: false, error: 'Origin 不合法。' })
      return
    }
  }
  let body = {}
  try {
    body = await readJsonBody(req, 64 * 1024)
  } catch (error) {
    sendJson(res, 400, { ok: false, error: String(error?.message || error) })
    return
  }
  try {
    if (pathname === '/local/updates/check') {
      sendJson(res, 200, await updateService.check({ force: body.force === true }))
      return
    }
    if (pathname === '/local/updates/settings') {
      sendJson(res, 200, updateService.updateSettings(body))
      return
    }
    if (pathname === '/local/updates/skip') {
      sendJson(res, 200, updateService.skip(body.version))
      return
    }
    if (pathname === '/local/updates/unskip') {
      sendJson(res, 200, updateService.unskip(body.version))
      return
    }
    if (pathname === '/local/updates/dismiss') {
      sendJson(res, 200, updateService.dismiss(body.version))
      return
    }
    if (pathname === '/local/updates/download') {
      sendJson(res, 200, updateService.download({ force: body.force === true }))
      return
    }
    if (pathname === '/local/updates/announcement') {
      sendJson(res, 200, updateService.ackAnnouncement(body.version))
      return
    }
    sendJson(res, 404, { ok: false, error: 'Not Found' })
  } catch (error) {
    sendJson(res, 400, { ok: false, error: String(error?.message || error) })
  }
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch(() => {
    if (res.headersSent || res.destroyed) return res.destroy()
    res.writeHead(500)
    res.end('Internal Server Error')
  })
})

async function handleRequest(req, res) {
  const initialUrl = req.url || '/'
  let parsedUrl
  try {
    parsedUrl = new URL(initialUrl, 'http://localhost')
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Bad Request')
    return
  }
  const routePath = parsedUrl.pathname

  if ((req.url || '') === '/local/creation-flow' || (req.url || '').startsWith('/local/creation-flow?')) {
    void handleCreationFlowRoute(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: { message: String(error?.message || error) } })
    })
    return
  }

  if ((req.url || '') === '/local/agent-settings' || (req.url || '').startsWith('/local/agent-settings?')) {
    void handleAgentSettingsRoute(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: { message: String(error?.message || error) } })
    })
    return
  }

  if (routePath === '/local/agent-skill' || routePath.startsWith('/local/agent-skill/')) {
    void agentSkillService.handle(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  if ((req.url || '').startsWith('/local/v1/')) {
    void gatewayService.handle(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: { code: 'E_INTERNAL', message: String(error?.message || error) } })
    })
    return
  }

  if (routePath.startsWith('/local/updates/')) {
    void handleUpdates(req, res, initialUrl).catch((error) => {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  if (routePath.startsWith('/local/templates/')) {
    void templateLibraryService.handle(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  if (routePath.startsWith('/local/pipeline/')) {
    void pipelineService.handle(req, res).catch((error) => {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  if (routePath.startsWith('/local/motion/')) {
    void motionService.handle(req, res).catch((error) => {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  if ((req.url || '').startsWith('/local/knowledge/')) {
    void knowledgeService.handle(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: { code: 'E_INTERNAL', message: String(error?.message || error) } })
    })
    return
  }

  if (routePath.startsWith('/local/web/')) {
    void webService.handle(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: { code: 'E_INTERNAL', message: String(error?.message || error) } })
    })
    return
  }

  if ((req.url || '').startsWith('/local/upload/image')) {
    void publicUploadService.handle(req, res).catch((error) => {
      sendJson(res, 502, { error: String(error?.message || error) })
    })
    return
  }

  // 工作区目录接口需要读请求体，交给异步处理，避免在执行器里 await。
  if (routePath.startsWith('/local/workspace/')) {
    void handleWorkspaceRoute(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  const requestUrl = initialUrl

  for (const proxy of proxies) {
    if (requestUrl === proxy.prefix || requestUrl.startsWith(`${proxy.prefix}/`)) {
      proxy.handler(req, res)
      return
    }
  }

  if (routePath === '/local/upload') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }
    handleUpload(req, res)
    return
  }

  if (routePath === '/local/transcribe') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }
    void handleTranscribe(req, res)
    return
  }

  if (routePath === '/local/agent/run') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }
    void handleAgentRun(req, res, parsedUrl)
    return
  }

  if (routePath.startsWith('/local/agents')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }
    void handleAgents(req, res, requestUrl)
    return
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Method Not Allowed')
    return
  }

  let pathname
  try {
    pathname = decodeURIComponent(new URL(requestUrl, 'http://localhost').pathname)
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Bad Request')
    return
  }

  // 本地环境信息：设置页用它展示项目在磁盘上的真实路径。
  if (pathname === '/local/info') {
    const homeDir = os.homedir()
    const documentsDir = path.join(homeDir, 'Documents')
    const defaultWorkspacePath = path.join(documentsDir, DEFAULT_WORKSPACE_FOLDER)
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(
      JSON.stringify({
        name: 'onestep',
        rootDir,
        platform: process.platform,
        homeDir,
        documentsDir,
        defaultWorkspacePath,
        defaultWorkspaceExists: fs.existsSync(defaultWorkspacePath),
        version: appVersion,
        storageDir: storageLayout.root,
        storage: {
          root: storageLayout.root,
          generated: storageLayout.generated,
          images: storageLayout.images,
          videos: storageLayout.videos,
          audio: storageLayout.audio,
          uploads: storageLayout.uploads,
          pipeline: storageLayout.pipeline,
          motionProjects: storageLayout.motionProjects,
          projects: storageLayout.projects,
          history: storageLayout.history,
        },
        // 外部 Agent 接入：Agent 只需要知道 manifest 与 token 文件位置。
        gateway: {
          baseUrl: currentBaseUrl(),
          manifest: '/local/v1/manifest',
          tokenFile: gatewayService.tokenFile,
          hasToken: !!gatewayService.token,
        },
        agentSkill: {
          endpoint: '/local/agent-skill',
          markdown: '/local/agent-skill/stepframe.md',
          download: '/local/agent-skill/stepframe.md?download=1',
        },
      }),
    )
    return
  }

  if (pathname.startsWith('/local/history-media/')) {
    const file = pathname.slice('/local/history-media/'.length)
    const workId = '\\d{4}-\\d{2}-\\d{2}-[a-f0-9]{24}'
    // 新目录按「类型/年/月/日/作品」分层；旧版「分组/作品」扁平目录继续可读。
    const permitted = new RegExp(
      '^(?:(?:image|video|voice|model3d|agent)/\\d{4}/\\d{2}/\\d{2}/' + workId +
      '|(?:image|video|voice|model3d|agent|project-[a-f0-9]{24})/' + workId +
      ')/output-\\d+\\.[a-z0-9]{1,5}$',
    )
    const roots = []
    if (process.env.STEPFRAME_HISTORY_DIR) roots.push(path.resolve(process.env.STEPFRAME_HISTORY_DIR))
    if (storageLayout.history && !roots.includes(storageLayout.history)) roots.push(storageLayout.history)
    if (!roots.length || !permitted.test(file) || req.headers.host !== new URL(currentBaseUrl()).host ||
        req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(404)
      res.end()
      return
    }
    for (const root of roots) {
      const target = path.join(root, file)
      const realRoot = await fs.promises.realpath(root).catch(() => '')
      const realTarget = await fs.promises.realpath(target).catch(() => '')
      if (!realRoot || !realTarget || realTarget !== path.join(realRoot, file)) continue
      try {
        if (!fs.statSync(realTarget).isFile()) continue
      } catch {
        continue
      }
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
      return sendFile(res, realTarget)
    }
    res.writeHead(404)
    res.end()
    return
  }

  const generated = pathname.startsWith('/generated/')
  const generatedRoot = storageLayout.generated
  const root = generated ? generatedRoot : distDir
  const relative = generated ? pathname.slice('/generated/'.length) : pathname.slice(1)
  const candidate = path.resolve(root, relative || 'index.html')
  if (!candidate.startsWith(root + path.sep) || candidate.includes('\0')) {
    res.writeHead(403)
    res.end('Forbidden')
    return
  }

  const asset = pathname.startsWith('/assets/')
  const cacheControl = asset && /-[\w-]{8,}\.[a-z0-9]+$/i.test(candidate)
    ? 'public, max-age=31536000, immutable'
    : 'no-cache'
  if (generated) {
    if (await sendFile(res, candidate, 200, { generatedRoot, optional: true })) return
    res.writeHead(404)
    res.end()
    return
  }
  if (asset) return sendFile(res, candidate, 200, { cacheControl })
  if (await sendFile(res, candidate, 200, { cacheControl, optional: true })) return

  const indexPath = path.join(distDir, 'index.html')
  if (candidate !== indexPath && await sendFile(res, indexPath, 200, { cacheControl, optional: true })) return

  res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(
    `<!doctype html><html><body style="font-family:system-ui;padding:40px;color:#1d1d1b">
      <h1>还没有构建前端</h1>
      <p>请先在项目目录运行 <code>npm run build</code>，再启动本地服务。</p>
    </body></html>`,
  )
}

function openBrowser(url) {
  if (noOpen) return
  const command =
    process.platform === 'darwin'
      ? `open "${url}"`
      : process.platform === 'win32'
        ? `start "" "${url}"`
        : `xdg-open "${url}"`
  exec(command, () => {
    // 打开浏览器失败时不影响服务本身。
  })
}

/**
 * 启动本地服务。
 * Electron 和浏览器共用此入口。测试可用 port=0 让系统分配端口。
 */
export function startServer({
  port = startPort,
  open = !noOpen,
  quiet = false,
  remainingAttempts = 20,
} = {}) {
  return new Promise((resolve, reject) => {
    const attempt = (candidate, left) => {
      const onError = (error) => {
        server.removeListener('listening', onListening)
        if (error.code === 'EADDRINUSE' && left > 0) {
          attempt(candidate + 1, left - 1)
          return
        }
        reject(error)
      }

      const onListening = () => {
        server.removeListener('error', onError)
        const address = server.address()
        const actualPort = typeof address === 'object' && address ? address.port : candidate
        const url = `http://${host}:${actualPort}`
        if (!quiet) {
          console.log('')
          console.log('  步帧 Stepframe · 本地 AI 创作助手')
          console.log(`  已启动：${url}`)
          if (port && actualPort !== port) {
            console.log(`  端口 ${port} 已被占用，已自动切换到 ${actualPort}`)
          }
          console.log('  按 Ctrl+C 停止服务')
          console.log('')
          // 外部 Agent（Codex / dsh / MCP 客户端）通过固定入口接入；token 只写在本机。
          console.log(`  外部 Agent 网关：${url}/local/v1/manifest`)
          console.log(`  接入 Token：${gatewayService.tokenFile}`)
          console.log('')
        }
        if (open) openBrowser(url)
        templateLibraryService.startScheduler()
        resolve({
          url,
          port: actualPort,
          close: () => {
            templateLibraryService.stopScheduler()
            return new Promise((done) => server.close(() => done()))
          },
          updateService,
          templateLibraryService,
        })
      }

      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(candidate, host)
    }

    attempt(port, remainingAttempts)
  })
}

const startPort = Number.isFinite(requestedPort) ? requestedPort : 5500

const isMain = (() => {
  const entry = process.argv[1]
  if (!entry) return false
  try {
    return path.resolve(entry) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
})()

if (isMain) {
  if (!fs.existsSync(distDir)) {
    console.warn('提示：dist 目录不存在，页面会提示先运行 npm run build。')
  }

  startServer().catch((error) => {
    console.error(`步帧本地服务启动失败：${error.message}`)
    process.exit(1)
  })

  const shutdown = () => {
    console.log('\n正在停止步帧本地服务…')
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 1500).unref()
  }

  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}
