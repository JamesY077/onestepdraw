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
import { exec } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildCustomAgent, buildRunPrompt, detectAgents, getInstalledAgent, runAgent } from './agents.mjs'
import { createGatewayService } from './gateway.mjs'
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

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '../..')
const distDir = path.join(rootDir, 'dist')
/** App 模式下素材写到用户数据目录，避免写进 .app 包体（升级会被覆盖）。 */
const dataDir = process.env.ONESTEP_DATA_DIR
  ? path.resolve(process.env.ONESTEP_DATA_DIR)
  : rootDir

const args = process.argv.slice(2)
const noOpen = args.includes('--no-open')
const portFlagIndex = args.indexOf('--port')
const requestedPort = Number(
  portFlagIndex >= 0 ? args[portFlagIndex + 1] : process.env.PORT || process.env.ONESTEP_PORT || 5500,
)
const host = process.env.ONESTEP_HOST || '127.0.0.1'
/** 默认工作区目录名：与前端 DEFAULT_WORKSPACE_FOLDER 保持一致。 */
const DEFAULT_WORKSPACE_FOLDER = 'stepframe'

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.heic': 'image/heic',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/x-m4v',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.pdf': 'application/pdf',
  '.bvh': 'text/plain; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.ply': 'application/octet-stream',
  '.wasm': 'application/wasm',
}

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
        proxyRes.pipe(res)
      },
    )

    proxyReq.on('error', (error) => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
      }
      res.end(
        JSON.stringify({
          error: { message: `本地代理连接失败：${error.message}` },
        }),
      )
    })

    req.on('aborted', () => proxyReq.destroy())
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

/**
 * 静态文件响应：必须支持 Range。
 * `<video>` / `<audio>` 只能 seek 到服务端声明可寻址的区间；没有 206 时 Chrome 报告
 * `seekable=[0,0]`，带 trimStart 的素材会永远停在第 0 帧（AIGC 分格视频看起来像空白纸），
 * 音频也无法按播放头定位。这里按 RFC 7233 返回单区间 206。
 */
export function sendFile(res, filePath, statusCode = 200) {
  const extension = path.extname(filePath).toLowerCase()
  const stat = fs.statSync(filePath)
  const isHtml = extension === '.html'
  const headers = {
    'Content-Type': MIME_TYPES[extension] || 'application/octet-stream',
    'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
  }

  const rawRange = statusCode === 200 ? res.req?.headers?.range : undefined
  const match = typeof rawRange === 'string' ? /^bytes=(\d*)-(\d*)$/.exec(rawRange.trim()) : null
  if (match && (match[1] || match[2])) {
    const size = stat.size
    let start = match[1] ? Number(match[1]) : Number.NaN
    let end = match[2] ? Number(match[2]) : Number.NaN
    if (!Number.isFinite(start)) {
      // bytes=-N：取末尾 N 字节
      start = Math.max(0, size - end)
      end = size - 1
    } else if (!Number.isFinite(end)) {
      end = size - 1
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= size || start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}`, ...headers })
      res.end()
      return
    }
    end = Math.min(end, size - 1)
    res.writeHead(206, {
      ...headers,
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${size}`,
    })
    fs.createReadStream(filePath, { start, end }).pipe(res)
    return
  }

  res.writeHead(statusCode, { ...headers, 'Content-Length': stat.size })
  fs.createReadStream(filePath).pipe(res)
}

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

  const uploadDir = path.join(dataDir, 'generated', 'uploads')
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

/** 对话附件的音频转写：只接受本机刚上传的文件，避免把任意路径交给语音模型。 */
async function handleTranscribe(req, res) {
  let body
  try {
    body = await readJsonBody(req, 200_000)
  } catch (error) {
    sendJson(res, 400, { error: { message: error.message } })
    return
  }
  const uploadDir = path.resolve(dataDir, 'generated', 'uploads')
  const file = path.resolve(String(body?.path || ''))
  if (!file.startsWith(`${uploadDir}${path.sep}`) || !fs.existsSync(file)) {
    sendJson(res, 400, { error: { message: '只能转写刚刚上传到本机的音频文件。' } })
    return
  }
  try {
    const parsed = await transcribeAudioFile(file, { rootDir, language: body?.language })
    const text = parsed.cues.map((cue) => cue.text).join('\n').trim()
    sendJson(res, 200, {
      text,
      cueCount: parsed.cues.length,
      wordCount: parsed.words.length,
      cues: parsed.cues,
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

async function handleAgentRun(req, res) {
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
    knowledge: describeKnowledge({ dataDir }),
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
    // 模式只决定默认路径：用户明确点名另一条路径时（动画模式要 AIGC 素材、AIGC 模式要代码动画）
    // 也要放行，否则本机 Agent 只能口头拒绝。付费生成仍受提示词的「仅在用户明确要求时调用」约束。
    allowGeneration: mode === 'create',
    allowVoice: mode === 'create',
    onDelta: (text) => send({ type: 'delta', text }),
    onLog: (text) => send({ type: 'log', text }),
  })

  let closed = false
  const finish = (payload) => {
    if (closed) return
    closed = true
    clearTimeout(timer)
    send(payload)
    if (!res.writableEnded) res.end()
  }

  const timer = setTimeout(() => {
    stop('SIGTERM')
    finish({ type: 'error', message: 'Agent 运行超过 30 分钟，已自动停止。' })
  }, 30 * 60 * 1000)
  timer.unref?.()

  res.on('close', () => {
    if (closed) return
    closed = true
    clearTimeout(timer)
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

// 工作区目录：创建默认目录，或校验用户指定的目录是否可以登记。
if (pathname === '/local/workspace/ensure' && req.method === 'POST') {
  const body = await readJsonBody(req)
  const requested = typeof body?.path === 'string' && body.path.trim()
    ? path.resolve(body.path.trim())
    : path.join(os.homedir(), 'Documents', DEFAULT_WORKSPACE_FOLDER)
  try {
    fs.mkdirSync(requested, { recursive: true })
    const stat = fs.statSync(requested)
    if (!stat.isDirectory()) throw new Error('目标不是目录')
    sendJson(res, 200, { ok: true, path: requested, created: true })
  } catch (error) {
    sendJson(res, 400, { ok: false, path: requested, error: String(error?.message || error) })
  }
  return
}

// 目录选择：校验 + 列出子目录，供「指定本地工作目录」使用。
if (pathname === '/local/workspace/list' && req.method === 'POST') {
  const body = await readJsonBody(req)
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

}

const motionService = createMotionService({ dataDir, rootDir, sendJson, sendFile })
const publicUploadService = createPublicUploadService({ dataDir, sendJson })
const pipelineService = createPipelineService({
  dataDir,
  rootDir,
  sendJson,
  sendFile,
  getServerUrl: () => `http://127.0.0.1:${server.address()?.port || process.env.PORT || 41739}`,
})
/** ima 知识库：只读检索，供写旁白/文案前取证，不参与成片流水线。 */
const knowledgeService = createKnowledgeService({ dataDir, sendJson })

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

const server = http.createServer((req, res) => {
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

  if ((req.url || '').startsWith('/local/v1/')) {
    void gatewayService.handle(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: { code: 'E_INTERNAL', message: String(error?.message || error) } })
    })
    return
  }

  if ((req.url || '').startsWith('/local/pipeline/')) {
    void pipelineService.handle(req, res).catch((error) => {
      sendJson(res, 400, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  if ((req.url || '').startsWith('/local/motion/')) {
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

  if ((req.url || '').startsWith('/local/upload/image')) {
    void publicUploadService.handle(req, res).catch((error) => {
      sendJson(res, 502, { error: String(error?.message || error) })
    })
    return
  }

  // 工作区目录接口需要读请求体，交给异步处理，避免在执行器里 await。
  if ((req.url || '').startsWith('/local/workspace/')) {
    void handleWorkspaceRoute(req, res).catch((error) => {
      sendJson(res, 500, { ok: false, error: String(error?.message || error) })
    })
    return
  }

  const requestUrl = req.url || '/'

  for (const proxy of proxies) {
    if (requestUrl === proxy.prefix || requestUrl.startsWith(`${proxy.prefix}/`)) {
      proxy.handler(req, res)
      return
    }
  }

  if (requestUrl === '/local/upload') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }
    handleUpload(req, res)
    return
  }

  if (requestUrl === '/local/transcribe') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }
    void handleTranscribe(req, res)
    return
  }

  if (requestUrl === '/local/agent/run') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Method Not Allowed')
      return
    }
    void handleAgentRun(req, res)
    return
  }

  if (requestUrl.startsWith('/local/agents')) {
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

  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '')


  if (pathname.startsWith('/local/history-media/')) {
    const root = process.env.STEPFRAME_HISTORY_DIR
    const file = pathname.slice('/local/history-media/'.length)
    const workId = '\\d{4}-\\d{2}-\\d{2}-[a-f0-9]{24}'
    // 新目录按「类型/年/月/日/作品」分层；旧版「分组/作品」扁平目录继续可读。
    const permitted = new RegExp(
      '^(?:(?:image|video|voice|model3d|agent)/\\d{4}/\\d{2}/\\d{2}/' + workId +
      '|(?:image|video|voice|model3d|agent|project-[a-f0-9]{24})/' + workId +
      ')/output-\\d+\\.[a-z0-9]{1,5}$',
    )
    if (!root || !permitted.test(file) || req.headers.host !== new URL(currentBaseUrl()).host ||
        req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(404)
      res.end()
      return
    }
    const target = path.join(root, file)
    let realRoot = ''
    let realTarget = ''
    try {
      realRoot = fs.realpathSync(root)
      realTarget = fs.realpathSync(target)
    } catch { /* 文件或根目录不存在时统一按 404 处理。 */ }
    if (!realRoot || realTarget !== path.join(realRoot, file)) {
      res.writeHead(404)
      res.end()
      return
    }
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox")
    sendFile(res, realTarget)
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
        // 外部 Agent 接入：Agent 只需要知道 manifest 与 token 文件位置。
        gateway: {
          manifest: '/local/v1/manifest',
          tokenFile: gatewayService.tokenFile,
          hasToken: !!gatewayService.token,
        },
      }),
    )
    return
  }

  if (pathname.startsWith('/generated/')) {
    const relative = path.normalize(pathname.slice('/generated/'.length)).replace(/^(\.\.[/\\])+/, '')
    const generatedRoot = path.join(dataDir, 'generated')
    const filePath = path.join(generatedRoot, relative)
    if (filePath.startsWith(generatedRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      sendFile(res, filePath)
      return
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
    return
  }

  const candidate = path.join(distDir, safePath)

  // 防止目录穿越。
  if (!candidate.startsWith(distDir)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Forbidden')
    return
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    if (req.method === 'HEAD') {
      const stat = fs.statSync(candidate)
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[path.extname(candidate).toLowerCase()] || 'application/octet-stream',
        'Content-Length': stat.size,
      })
      res.end()
      return
    }
    sendFile(res, candidate)
    return
  }

  const indexPath = path.join(distDir, 'index.html')
  if (fs.existsSync(indexPath)) {
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end()
      return
    }
    sendFile(res, indexPath)
    return
  }

  res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(
    `<!doctype html><html><body style="font-family:system-ui;padding:40px;color:#1d1d1b">
      <h1>还没有构建前端</h1>
      <p>请先在项目目录运行 <code>npm run build</code>，再启动本地服务。</p>
    </body></html>`,
  )
})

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

let started = false

/**
 * 启动本地服务。
 * Electron 主进程直接复用这个函数，用 port=0 让系统分配端口。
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
        started = false
        reject(error)
      }

      const onListening = () => {
        server.removeListener('error', onError)
        if (started) return
        started = true
        const address = server.address()
        const actualPort = typeof address === 'object' && address ? address.port : candidate
        const url = `http://${host}:${actualPort}`
        if (!quiet) {
          console.log('')
          console.log('  步帧 Stepframe · 本地 AI 创作助手')
          console.log(`  已启动：${url}`)
          if (actualPort !== startPort) {
            console.log(`  端口 ${startPort} 已被占用，已自动切换到 ${actualPort}`)
          }
          console.log('  按 Ctrl+C 停止服务')
          console.log('')
          // 外部 Agent（Codex / dsh / MCP 客户端）通过固定入口接入；token 只写在本机。
          console.log(`  外部 Agent 网关：${url}/local/v1/manifest`)
          console.log(`  接入 Token：${gatewayService.tokenFile}`)
          console.log('')
        }
        if (open) openBrowser(url)
        resolve({
          url,
          port: actualPort,
          close: () => new Promise((done) => server.close(() => done())),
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
