#!/usr/bin/env node
/**
 * 步帧 MCP 服务（stdio）。
 *
 * 让 Codex / dsh / Claude Code 等支持 MCP 的超级 Agent 直接发现并调用步帧：
 *
 *   {
 *     "mcpServers": {
 *       "stepframe": {
 *         "command": "node",
 *         "args": ["/path/to/stepframe/server/mcp/stepframe-mcp.mjs"],
 *         "env": { "STEPFRAME_BASE_URL": "http://127.0.0.1:41739" }
 *       }
 *     }
 *   }
 *
 * 只做协议适配：校验、排队、渲染、产物都在本机 /local/v1 网关里，和 UI 用同一套流程。
 * stdio 上只发 JSON-RPC，日志一律写 stderr。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')
const PROTOCOL_VERSION = '2024-11-05'
const SERVER_INFO = { name: 'stepframe', version: '1.0.0' }
const CANDIDATE_BASES = ['http://127.0.0.1:41739', 'http://127.0.0.1:5500']
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])

function log(message) {
  process.stderr.write(`[stepframe-mcp] ${message}\n`)
}

function tokenCandidates() {
  const list = []
  const explicit = String(process.env.STEPFRAME_TOKEN_FILE || '').trim()
  if (explicit) list.push(path.resolve(explicit))
  if (process.env.ONESTEP_DATA_DIR) list.push(path.join(process.env.ONESTEP_DATA_DIR, 'generated', 'gateway', 'token'))
  list.push(path.join(projectRoot, 'generated', 'gateway', 'token'))
  list.push(path.join(os.homedir(), 'Library', 'Application Support', 'Stepframe', 'data', 'generated', 'gateway', 'token'))
  list.push(path.join(os.homedir(), '.stepframe', 'gateway', 'token'))
  return list
}

function resolveToken() {
  if (process.env.STEPFRAME_TOKEN) return process.env.STEPFRAME_TOKEN.trim()
  if (process.env.ONESTEP_GATEWAY_TOKEN) return process.env.ONESTEP_GATEWAY_TOKEN.trim()
  for (const file of tokenCandidates()) {
    try {
      const value = fs.readFileSync(file, 'utf8').trim()
      if (value) return value
    } catch {
      // 继续找。
    }
  }
  return ''
}

let cachedBase = ''

async function baseUrl() {
  if (cachedBase) return cachedBase
  const explicit = (process.env.STEPFRAME_BASE_URL || '').replace(/\/+$/, '')
  const candidates = explicit ? [explicit] : CANDIDATE_BASES
  for (const base of candidates) {
    try {
      const response = await fetch(`${base}/local/v1/health`, { signal: AbortSignal.timeout(1200) })
      if (!response.ok) continue
      const data = await response.json()
      if (data?.ok) {
        cachedBase = base
        return base
      }
    } catch {
      // 换下一个候选。
    }
  }
  throw new Error(
    `找不到正在运行的步帧服务（尝试：${candidates.join(', ')}）。请先启动 Stepframe 桌面版，或设置 STEPFRAME_BASE_URL。`,
  )
}

async function api(pathname, { method = 'GET', body, headers = {} } = {}) {
  const base = await baseUrl()
  const token = resolveToken()
  if (!token) {
    throw new Error(`没有找到步帧网关 Token（${tokenCandidates().join(' 或 ')}）。可用 STEPFRAME_TOKEN 指定。`)
  }
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(process.env.STEPFRAME_API_KEY ? { 'X-Stepframe-Api-Key': process.env.STEPFRAME_API_KEY } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  })
  const text = await response.text()
  try {
    return { status: response.status, data: text ? JSON.parse(text) : {} }
  } catch {
    return { status: response.status, data: { ok: false, error: { message: text.slice(0, 400) } } }
  }
}

async function waitForJob(jobId, seconds) {
  const deadline = Date.now() + Math.max(0, seconds) * 1000
  let job = null
  while (Date.now() < deadline) {
    const { data } = await api(`/local/v1/jobs/${encodeURIComponent(jobId)}`)
    job = data?.job || job
    if (job && TERMINAL.has(job.status)) return job
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  return job
}

const TOOLS = [
  {
    name: 'stepframe_guide',
    description:
      '读取步帧的能力清单：设置页 9 环创作流程（推荐指导）、固定流程、基础规则、默认分辨率/帧率、错误码、限制与调用示例。开始任何出片任务前可先调用它。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'stepframe_flow',
    description:
      '读取「设置 · 创作流程」当前生效的 9 环阶段与逐环 Skill。它是推荐指导，可按需跳过、合并或调整；brief.flow.stages 为可选进度记录，缺失、乱序或 skipped 不会被拒绝。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'stepframe_settings',
    description:
      '读取「设置 · 视频模型」当前对话 AIGC 默认视频模型与可选模型能力（初始 HappyWan）。外部 Agent 缺省遵循该模型；单次生成显式指定模型时以用户为准。9 环创作流程为推荐指导，不是硬门禁。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'stepframe_validate',
    description:
      '只校验 brief，不出片不花钱。返回 violations（含 code/field/fix）与 warnings；按 fix 改完再继续。',
    inputSchema: {
      type: 'object',
      properties: {
        brief: { type: 'object', description: '成片 brief：{title, flow?:{stages:[{id,status:"done",output}]}, shots:[{id,narration,duration,source?}], voice?, resolution?}。flow.stages 为可选进度记录。' },
      },
      required: ['brief'],
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_plan',
    description:
      '预演：校验基础结构、素材与模板后，把 brief 规范成 storyboard.json / edl.json / subtitles.srt 并返回产物清单，不渲染、不花钱。flow.stages 为可选记录，缺失或跳过不会拒绝。',
    inputSchema: {
      type: 'object',
      properties: { brief: { type: 'object' }, waitSeconds: { type: 'number', description: '等待秒数，默认 20' } },
      required: ['brief'],
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_render',
    description:
      '真正出片：按「文案 → 配音 → 动画 → 审查」执行，返回任务状态与 final.mp4 / subtitles.srt / report.json 的下载地址。设置页 9 环流程与 flow.stages 均为可选指导，可直接渲染，也可先用 stepframe_plan 预演。',
    inputSchema: {
      type: 'object',
      properties: {
        brief: { type: 'object' },
        waitSeconds: { type: 'number', description: '等待秒数，0 = 立即返回任务 id 后轮询（默认 0）' },
        idempotencyKey: { type: 'string', description: '防重复提交的幂等键' },
      },
      required: ['brief'],
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_status',
    description: '查询任务状态、阶段、产物与 verdict（visual 审查 / 降级阶段 / issues）。',
    inputSchema: {
      type: 'object',
      properties: { jobId: { type: 'string' } },
      required: ['jobId'],
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_cancel',
    description: '取消任务：排队中的立即出队，运行中的在下一个阶段边界停止。',
    inputSchema: {
      type: 'object',
      properties: { jobId: { type: 'string' } },
      required: ['jobId'],
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_templates',
    description: '检索模板库（内置风格模板 + 动效模板）。拿到真实 id 后填进 shots[].template，禁止自造模板名。',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, limit: { type: 'number' } },
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_motions',
    description: '列出现有的动效工程（motion_xxx）。shots[].motionId 必须是这里真实存在的工程。',
    inputSchema: {
      type: 'object',
      properties: { limit: { type: 'number' } },
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_knowledge_status',
    description:
      '检查 ima 知识库是否已配置、能否连通、可读几个库。写旁白或事实性文案前先看一眼；未配置时照常写作，但不要声称引用过知识库。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'stepframe_knowledge_search',
    description:
      '在 ima 知识库里检索事实依据（只读，不花钱）。返回 mediaId / 标题 / 片段；read>0 时附带前几条原文。引用时写条目标题，检索为空就明说没有找到依据。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要查的事实，比如「产品发布时间」；不要塞整段脚本。' },
        baseId: { type: 'string', description: '限定某个知识库；不传则自动挑库检索。' },
        limit: { type: 'number', description: '返回条数，默认 8，最多 20。' },
        read: { type: 'number', description: '同时读几条原文，0-3，默认 1。' },
        maxChars: { type: 'number', description: '单条原文最多返回多少字，默认 4000。' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_knowledge_read',
    description: '读取 ima 知识库某个条目的原文（笔记 / 网页 / PDF / Office / 文本）。mediaId 必须来自 stepframe_knowledge_search。',
    inputSchema: {
      type: 'object',
      properties: {
        mediaId: { type: 'string' },
        maxChars: { type: 'number', description: '最多返回多少字，默认 6000，最多 20000。' },
      },
      required: ['mediaId'],
      additionalProperties: false,
    },
  },
  {
    name: 'stepframe_voice',
    description: '单独合成旁白（需要 STEPFRAME_API_KEY），返回 voiceover.mp3 的下载地址与时长。',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        tone: { type: 'string', enum: ['narration', 'commercial', 'gentle', 'bright', 'news'] },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
]

function textResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  }
}

async function callTool(name, args) {
  if (name === 'stepframe_guide') {
    const { data } = await api('/local/v1/manifest')
    return textResult(data)
  }
  if (name === 'stepframe_flow' || name === 'stepframe_creation_flow') {
    const { status, data } = await api('/local/v1/creation-flow')
    return textResult(data, status >= 400)
  }
  if (name === 'stepframe_settings' || name === 'stepframe_agent_settings') {
    const { status, data } = await api('/local/v1/agent-settings')
    return textResult(data, status >= 400)
  }
  if (name === 'stepframe_validate') {
    const { status, data } = await api('/local/v1/validate', { method: 'POST', body: args.brief || {} })
    return textResult({ ok: status === 200, ...data })
  }
  if (name === 'stepframe_plan') {
    const wait = Math.max(0, Math.min(600, Number(args.waitSeconds ?? 20)))
    const { status, data } = await api(`/local/v1/plans?wait=${wait}`, { method: 'POST', body: args.brief || {} })
    return textResult({ ok: status < 400 && data?.job?.status !== 'failed', ...data })
  }
  if (name === 'stepframe_render') {
    const wait = Math.max(0, Math.min(600, Number(args.waitSeconds ?? 0)))
    const headers = args.idempotencyKey ? { 'Idempotency-Key': String(args.idempotencyKey) } : {}
    const { status, data } = await api(`/local/v1/films?wait=${wait}`, {
      method: 'POST',
      body: args.brief || {},
      headers,
    })
    return textResult({ ok: status < 400 && data?.job?.status !== 'failed', ...data })
  }
  if (name === 'stepframe_status') {
    const { data } = await api(`/local/v1/jobs/${encodeURIComponent(String(args.jobId || ''))}`)
    return textResult(data)
  }
  if (name === 'stepframe_cancel') {
    const { data } = await api(`/local/v1/jobs/${encodeURIComponent(String(args.jobId || ''))}/cancel`, {
      method: 'POST',
      body: {},
    })
    return textResult(data)
  }
  if (name === 'stepframe_templates') {
    const query = encodeURIComponent(String(args.query || ''))
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 8))
    const { data } = await api(`/local/v1/templates?query=${query}&limit=${limit}`)
    return textResult(data)
  }
  if (name === 'stepframe_motions') {
    const limit = Math.max(1, Math.min(200, Number(args.limit) || 50))
    const { data } = await api(`/local/v1/motions?limit=${limit}`)
    return textResult(data)
  }
  if (name === 'stepframe_knowledge_status') {
    const { data } = await api('/local/v1/knowledge/status')
    return textResult(data)
  }
  if (name === 'stepframe_knowledge_search') {
    const { status, data } = await api('/local/v1/knowledge/search', {
      method: 'POST',
      body: {
        query: String(args.query || ''),
        ...(args.baseId ? { baseId: String(args.baseId) } : {}),
        limit: Math.max(1, Math.min(20, Number(args.limit) || 8)),
        read: Math.max(0, Math.min(3, Number(args.read ?? 1) || 0)),
        ...(args.maxChars ? { maxChars: Number(args.maxChars) } : {}),
      },
    })
    return textResult({ ok: status === 200 && data?.ok !== false, ...data }, status >= 400)
  }
  if (name === 'stepframe_knowledge_read') {
    const { status, data } = await api('/local/v1/knowledge/read', {
      method: 'POST',
      body: {
        mediaId: String(args.mediaId || ''),
        ...(args.maxChars ? { maxChars: Number(args.maxChars) } : {}),
      },
    })
    return textResult({ ok: status === 200 && data?.ok !== false, ...data }, status >= 400)
  }
  if (name === 'stepframe_voice') {
    const { status, data } = await api('/local/v1/voice?wait=600', {
      method: 'POST',
      body: { text: String(args.text || ''), tone: String(args.tone || 'narration') },
    })
    return textResult({ ok: status < 400 && data?.job?.status !== 'failed', ...data })
  }
  throw new Error(`未知工具：${name}`)
}

function send(payload) {
  process.stdout.write(`${JSON.stringify(payload)}\n`)
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } })
}

async function handleMessage(message) {
  const { id, method, params } = message || {}
  if (!method) return
  if (method === 'initialize') {
    reply(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: false } },
      serverInfo: SERVER_INFO,
      instructions:
        '步帧负责把逐镜文案与素材做成成片，并开放全部权限。可先调 stepframe_guide / stepframe_flow 读取「设置 · 创作流程」当前 9 环 Skill 与推荐顺序，对话视频默认模型遵循 stepframe_settings；9 环为推荐指导，可按需跳过、合并或调整，brief.flow.stages 为可选进度记录，缺失、乱序、skipped、skip 参数或 model 覆盖都不会被拒绝。建议按 stepframe_validate → stepframe_plan → stepframe_render 执行；任何基础校验失败按 violations[].fix 修改。',
    })
    return
  }
  if (method === 'notifications/initialized' || method.startsWith('notifications/')) return
  if (method === 'ping') {
    reply(id, {})
    return
  }
  if (method === 'tools/list') {
    reply(id, { tools: TOOLS })
    return
  }
  if (method === 'tools/call') {
    const name = params?.name
    const args = params?.arguments || {}
    try {
      const result = await callTool(name, args)
      reply(id, result)
    } catch (error) {
      reply(id, textResult({ ok: false, error: { message: String(error?.message || error) } }, true))
    }
    return
  }
  if (id !== undefined) replyError(id, -32601, `不支持的方法：${method}`)
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
let pending = 0
let inputClosed = false

function maybeExit() {
  if (inputClosed && pending === 0) process.exit(0)
}

rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let message
  try {
    message = JSON.parse(trimmed)
  } catch {
    log('收到非 JSON 行，已忽略。')
    return
  }
  pending += 1
  void handleMessage(message)
    .catch((error) => {
      log(`处理消息失败：${error?.message || error}`)
      if (message?.id !== undefined) replyError(message.id, -32603, String(error?.message || error))
    })
    .finally(() => {
      pending -= 1
      maybeExit()
    })
})
// 客户端关闭 stdin 后先把在途请求答完再退出，避免 tools/call 被吞掉。
rl.on('close', () => {
  inputClosed = true
  maybeExit()
})

log('已启动（stdio）。等待 MCP 客户端调用…')
