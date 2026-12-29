#!/usr/bin/env node
/**
 * 步帧外部 Agent CLI（给 Codex / dsh / Claude Code 等超级 Agent 用）。
 *
 *   node scripts/stepframe.mjs manifest
 *   node scripts/stepframe.mjs flow
 *   node scripts/stepframe.mjs settings
 *   node scripts/stepframe.mjs validate --brief brief.json
 *   node scripts/stepframe.mjs plan --brief brief.json
 *   node scripts/stepframe.mjs render --brief brief.json --wait 900
 *   node scripts/stepframe.mjs status gw_xxx
 *   node scripts/stepframe.mjs events gw_xxx
 *   node scripts/stepframe.mjs cancel gw_xxx
 *   node scripts/stepframe.mjs fetch gw_xxx final.mp4 --out ./out.mp4
 *   node scripts/stepframe.mjs templates --query 美漫
 *   node scripts/stepframe.mjs voice --text "…" --out ./voice.mp3
 *
 * 约定：
 * - stdout 只输出 JSON，方便外层 Agent 直接解析；进度写 stderr。
 * - 服务地址/Tokens 支持参数或环境变量：
 *   --base-url / STEPFRAME_BASE_URL（默认自动探测 41739、5500）
 *   --token    / STEPFRAME_TOKEN     （默认读应用数据目录里的 gateway token）
 *   --api-key  / STEPFRAME_API_KEY      （仅旁白合成与 voice.mode=auto 需要）
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const CANDIDATE_BASES = ['http://127.0.0.1:41739', 'http://127.0.0.1:5500']
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])

function parseArgs(argv) {
  const [command, ...rest] = argv
  const options = { _: [] }
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (!token.startsWith('--')) {
      options._.push(token)
      continue
    }
    const key = token.slice(2)
    const value = rest[index + 1]
    if (value === undefined || value.startsWith('--')) {
      options[key] = true
      continue
    }
    options[key] = value
    index += 1
  }
  return { command, options }
}

function log(message) {
  process.stderr.write(`${message}\n`)
}

function print(payload) {
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`)
}

function fail(message, extra = {}) {
  print({ ok: false, error: { message }, ...extra })
  process.exit(1)
}

function tokenCandidates() {
  const list = []
  const explicit = String(process.env.STEPFRAME_TOKEN_FILE || '').trim()
  if (explicit) list.push(path.resolve(explicit))
  const dataDir = process.env.ONESTEP_DATA_DIR
  if (dataDir) list.push(path.join(dataDir, 'generated', 'gateway', 'token'))
  list.push(path.join(projectRoot, 'generated', 'gateway', 'token'))
  list.push(path.join(os.homedir(), 'Library', 'Application Support', 'Stepframe', 'data', 'generated', 'gateway', 'token'))
  list.push(path.join(os.homedir(), '.stepframe', 'gateway', 'token'))
  return list
}

function readToken(options) {
  if (options.token && options.token !== true) return String(options.token).trim()
  if (process.env.STEPFRAME_TOKEN) return process.env.STEPFRAME_TOKEN.trim()
  if (process.env.ONESTEP_GATEWAY_TOKEN) return process.env.ONESTEP_GATEWAY_TOKEN.trim()
  for (const file of tokenCandidates()) {
    try {
      const value = fs.readFileSync(file, 'utf8').trim()
      if (value) return value
    } catch {
      // 继续找下一个候选。
    }
  }
  return ''
}

async function probe(base) {
  try {
    const response = await fetch(`${base}/local/v1/health`, { signal: AbortSignal.timeout(1200) })
    if (!response.ok) return null
    const data = await response.json()
    return data?.ok ? { base, health: data } : null
  } catch {
    return null
  }
}

async function resolveBase(options) {
  const explicit = options['base-url'] || process.env.STEPFRAME_BASE_URL
  if (explicit && explicit !== true) {
    const base = String(explicit).replace(/\/+$/, '')
    const found = await probe(base)
    if (!found) fail(`连不上步帧服务：${base}`, { hint: '先启动 Stepframe（打包版或 npm run serve）。' })
    return found
  }
  for (const base of CANDIDATE_BASES) {
    const found = await probe(base)
    if (found) return found
  }
  fail('没有找到正在运行的步帧服务。', { hint: '启动 Stepframe 桌面版，或 npm run serve；也可用 --base-url 指定。' })
  return null
}

function briefFrom(options) {
  if (options.json && options.json !== true) {
    try {
      return JSON.parse(String(options.json))
    } catch {
      fail('--json 不是合法 JSON。')
    }
  }
  const file = typeof options.brief === 'string' ? options.brief : ''
  if (!file) fail('需要 --brief <file> 或 --json \'{"…"}\'。')
  try {
    if (file === '-') {
      const raw = fs.readFileSync(0, 'utf8')
      return JSON.parse(raw)
    }
    const raw = fs.readFileSync(path.resolve(file), 'utf8')
    return JSON.parse(raw)
  } catch (error) {
    fail(`读取 brief 失败：${error?.message || error}`)
  }
  return null
}

function makeClient(base, token, apiKey) {
  const call = async (pathname, { method = 'GET', body, headers = {}, raw = false } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(apiKey ? { 'X-Stepframe-Api-Key': apiKey } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(120_000),
    })
    if (raw) return response
    const text = await response.text()
    let data = {}
    try {
      data = text ? JSON.parse(text) : {}
    } catch {
      data = { ok: false, error: { message: text.slice(0, 400) } }
    }
    return { status: response.status, data }
  }
  return { call }
}

function describeStage(job) {
  const stages = job?.stages || []
  const running = stages.find((stage) => stage.status === 'running')
  if (running) return `${running.name}${running.detail ? `：${running.detail}` : ''}`
  const last = [...stages].reverse().find((stage) => stage.status && stage.status !== 'pending')
  return last ? `${last.name}（${last.status}）` : job?.status || ''
}

async function waitForJob(client, id, maxSeconds) {
  const deadline = Date.now() + maxSeconds * 1000
  let lastLine = ''
  let job = null
  while (Date.now() < deadline) {
    const { data } = await client.call(`/local/v1/jobs/${encodeURIComponent(id)}`)
    job = data?.job || job
    if (job) {
      const line = `${job.status} · ${describeStage(job)}`
      if (line !== lastLine) {
        lastLine = line
        log(`[stepframe] ${line}`)
      }
      if (TERMINAL.has(job.status)) return job
    }
    await new Promise((resolve) => setTimeout(resolve, 2000))
  }
  log('[stepframe] 等待超时，任务仍在后台继续。')
  return job
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2))
  if (!command || command === 'help' || options.help) {
    log(
      [
        '用法：node scripts/stepframe.mjs <command> [options]',
        '',
        '  manifest                    读取能力清单与规范（推荐第一步，含设置页 9 环创作流程参考）',
        '  flow                        读取「设置 · 创作流程」当前 9 环 Skill 与推荐顺序（可选）',
        '  settings                    读取「设置 · 视频模型」当前默认对话视频模型与能力',
        '  health                      服务与运行时自检',
        '  validate --brief a.json     只校验，不出片',
        '  plan --brief a.json         预演：storyboard / EDL / 字幕',
        '  render --brief a.json --wait 900   真正出片并等待',
        '  status <id> | events <id> | cancel <id>',
        '  artifacts <id> | fetch <id> <name> --out path',
        '  templates --query 美漫',
        '  motions                     列出可用动效工程',
        '  voice --text "…" --out voice.mp3',
        '  knowledge status | bases [--query 库名]',
        '  knowledge search --query "事实" [--read 1] [--base kb_id] [--limit 8]',
        '  knowledge read --media media_id [--chars 6000]',
        '  knowledge local-bases（列出用户上传的本机知识库）',
        '  knowledge local-search --query "事实" [--base kb_id] [--limit 8]',
        '  knowledge local-read --base kb_id --doc doc_id [--chars 6000]',
        '',
        '公共参数：--base-url、--token、--api-key、--json',
      ].join('\n'),
    )
    return
  }

  const { base, health } = await resolveBase(options)
  const token = readToken(options)
  if (!token) {
    fail('没有找到步帧网关 Token。', {
      hint: `Token 文件：${tokenCandidates().join(' 或 ')}；也可用 --token / STEPFRAME_TOKEN。`,
    })
  }
  const apiKey = typeof options['api-key'] === 'string' ? options['api-key'] : process.env.STEPFRAME_API_KEY || ''
  const client = makeClient(base, token, apiKey)

  if (command === 'health') {
    print({ ok: true, base, health })
    return
  }

  if (command === 'manifest') {
    const { status, data } = await client.call('/local/v1/manifest')
    if (status !== 200) fail('读取 manifest 失败。', { response: data })
    print(data)
    return
  }

  if (command === 'flow' || command === 'creation-flow') {
    const { status, data } = await client.call('/local/v1/creation-flow')
    if (status !== 200) fail('读取创作流程配置失败。', { response: data })
    print(data)
    return
  }

  if (command === 'settings' || command === 'agent-settings') {
    const { status, data } = await client.call('/local/v1/agent-settings')
    if (status !== 200) fail('读取视频模型配置失败。', { response: data })
    print(data)
    return
  }

  if (command === 'validate') {
    const brief = briefFrom(options)
    const { status, data } = await client.call('/local/v1/validate', { method: 'POST', body: brief })
    print({ ok: status === 200 ? true : false, ...data })
    if (status !== 200) process.exit(1)
    return
  }

  if (command === 'plan' || command === 'render') {
    const brief = briefFrom(options)
    const wait = Math.max(0, Math.min(900, Number(options.wait) || 0))
    const endpoint = command === 'plan' ? '/local/v1/plans' : '/local/v1/films'
    const body = command === 'render' && options['dry-run'] ? { ...brief, dryRun: true } : brief
    const headers = {}
    if (typeof options['idempotency-key'] === 'string') headers['Idempotency-Key'] = options['idempotency-key']
    const { status, data } = await client.call(`${endpoint}?wait=0`, { method: 'POST', body, headers })
    if (status >= 400 || !data?.job) {
      print({ ok: false, ...data })
      process.exit(1)
    }
    let job = data.job
    log(`[stepframe] 已受理 ${job.id}（${job.kind}）`)
    if (wait > 0) job = (await waitForJob(client, job.id, wait)) || job
    print({ ok: job.status !== 'failed', base, job })
    if (job.status === 'failed') process.exit(1)
    return
  }

  if (command === 'status') {
    const id = options._[0]
    if (!id) fail('需要任务 id。')
    const { data } = await client.call(`/local/v1/jobs/${encodeURIComponent(id)}`)
    print(data)
    return
  }

  if (command === 'events') {
    const id = options._[0]
    if (!id) fail('需要任务 id。')
    const response = await client.call(`/local/v1/jobs/${encodeURIComponent(id)}/events`, { raw: true })
    if (!response.ok) fail(`订阅失败（${response.status}）。`)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const chunks = buffer.split('\n\n')
      buffer = chunks.pop() || ''
      for (const chunk of chunks) {
        const line = chunk.split('\n').find((item) => item.startsWith('data:'))
        if (!line) continue
        const payload = JSON.parse(line.slice(5).trim())
        if (payload.type === 'ping') continue
        log(`[stepframe] ${payload.job?.status || payload.type} · ${describeStage(payload.job || {})}`)
        if (payload.type === 'done') print({ ok: payload.job.status !== 'failed', job: payload.job })
      }
    }
    return
  }

  if (command === 'cancel') {
    const id = options._[0]
    if (!id) fail('需要任务 id。')
    const { data } = await client.call(`/local/v1/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} })
    print(data)
    return
  }

  if (command === 'artifacts') {
    const id = options._[0]
    if (!id) fail('需要任务 id。')
    const { data } = await client.call(`/local/v1/jobs/${encodeURIComponent(id)}`)
    print({ ok: !!data?.job, artifacts: data?.job?.artifacts || [] })
    return
  }

  if (command === 'fetch') {
    const id = options._[0]
    const name = options._[1]
    if (!id || !name) fail('用法：fetch <id> <artifact-name> --out path')
    const response = await client.call(`/local/v1/jobs/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(name)}`, { raw: true })
    if (!response.ok) {
      const text = await response.text()
      fail(`下载失败（${response.status}）：${text.slice(0, 300)}`)
    }
    const out = path.resolve(typeof options.out === 'string' ? options.out : path.basename(name))
    fs.mkdirSync(path.dirname(out), { recursive: true })
    const buffer = Buffer.from(await response.arrayBuffer())
    fs.writeFileSync(out, buffer)
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex')
    log(`[stepframe] 已保存 ${out}（${(buffer.length / 1024 / 1024).toFixed(2)} MB）`)
    print({ ok: true, path: out, bytes: buffer.length, sha256 })
    return
  }

  if (command === 'templates') {
    const query = typeof options.query === 'string' ? options.query : ''
    const limit = Math.max(1, Math.min(50, Number(options.limit) || 8))
    const { data } = await client.call(`/local/v1/templates?query=${encodeURIComponent(query)}&limit=${limit}`)
    print(data)
    return
  }

  if (command === 'motions') {
    const limit = Math.max(1, Math.min(200, Number(options.limit) || 50))
    const { data } = await client.call(`/local/v1/motions?limit=${limit}`)
    print(data)
    return
  }

  if (command === 'knowledge') {
    const action = String(options._[0] || 'status')
    if (action === 'status') {
      const { data } = await client.call('/local/v1/knowledge/status')
      print({ ok: data.ok !== false, ...data })
      return
    }
    if (action === 'bases') {
      const query = typeof options.query === 'string' ? options.query : ''
      const limit = Math.max(1, Math.min(20, Number(options.limit) || 20))
      const { status, data } = await client.call(
        `/local/v1/knowledge/bases?query=${encodeURIComponent(query)}&limit=${limit}`,
      )
      print({ ok: status === 200 && data.ok !== false, ...data })
      if (status !== 200) process.exit(1)
      return
    }
    if (action === 'search') {
      const query = typeof options.query === 'string' ? options.query : String(options._[1] || '')
      if (!query.trim()) fail('需要 --query "关键词"。')
      const body = {
        query,
        limit: Math.max(1, Math.min(20, Number(options.limit) || 8)),
        read: Math.max(0, Math.min(3, Number(options.read) || 0)),
      }
      if (typeof options.base === 'string') body.baseId = options.base
      if (options.chars) body.maxChars = Number(options.chars)
      const { status, data } = await client.call('/local/v1/knowledge/search', { method: 'POST', body })
      print({ ok: status === 200 && data.ok !== false, ...data })
      if (status !== 200) process.exit(1)
      return
    }
    if (action === 'read') {
      const mediaId = typeof options.media === 'string' ? options.media : String(options._[1] || '')
      if (!mediaId.trim()) fail('需要 --media <mediaId>。')
      const body = { mediaId }
      if (options.chars) body.maxChars = Number(options.chars)
      const { status, data } = await client.call('/local/v1/knowledge/read', { method: 'POST', body })
      print({ ok: status === 200 && data.ok !== false, ...data })
      if (status !== 200) process.exit(1)
      return
    }
    if (action === 'local-bases') {
      const { status, data } = await client.call('/local/v1/knowledge/local/bases')
      print({ ok: status === 200 && data.ok !== false, ...data })
      if (status !== 200) process.exit(1)
      return
    }
    if (action === 'local-search') {
      const query = typeof options.query === 'string' ? options.query : String(options._[1] || '')
      if (!query.trim()) fail('需要 --query "关键词"。')
      const body = {
        query,
        limit: Math.max(1, Math.min(30, Number(options.limit) || 8)),
      }
      if (typeof options.base === 'string') body.baseIds = [options.base]
      const { status, data } = await client.call('/local/v1/knowledge/local/search', { method: 'POST', body })
      print({ ok: status === 200 && data.ok !== false, ...data })
      if (status !== 200) process.exit(1)
      return
    }
    if (action === 'local-read') {
      const baseId = typeof options.base === 'string' ? options.base : ''
      const docId = typeof options.doc === 'string' ? options.doc : ''
      if (!baseId.trim() || !docId.trim()) fail('需要 --base kb_id 和 --doc doc_id。')
      const body = { baseId, docId }
      if (options.chars) body.maxChars = Number(options.chars)
      const { status, data } = await client.call('/local/v1/knowledge/local/read', { method: 'POST', body })
      print({ ok: status === 200 && data.ok !== false, ...data })
      if (status !== 200) process.exit(1)
      return
    }
    fail(`未知的知识库子命令：${action}`, { hint: '可用：status / bases / search / read / local-bases / local-search / local-read。' })
  }

  if (command === 'voice') {
    const text = typeof options.text === 'string' ? options.text : ''
    if (!text) fail('需要 --text。')
    const { status, data } = await client.call('/local/v1/voice?wait=600', {
      method: 'POST',
      body: { text, tone: options.tone || 'narration', speed: Number(options.speed) || 1 },
    })
    if (status >= 400 || data?.job?.status === 'failed') {
      print({ ok: false, ...data })
      process.exit(1)
    }
    const job = data.job
    const artifact = (job.artifacts || []).find((item) => item.name === 'voiceover.mp3')
    if (!artifact) fail('旁白任务完成但没有音频产物。', { job })
    const response = await client.call(artifact.url, { raw: true })
    if (!response.ok) fail(`下载旁白失败（${response.status}）。`)
    const out = path.resolve(typeof options.out === 'string' ? options.out : 'voiceover.mp3')
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, Buffer.from(await response.arrayBuffer()))
    log(`[stepframe] 旁白已保存 ${out}`)
    print({ ok: true, job, path: out, sha256: artifact.sha256 })
    return
  }

  fail(`未知命令：${command}`, { hint: '运行 node scripts/stepframe.mjs help' })
}

main().catch((error) => {
  fail(String(error?.stack || error?.message || error).slice(0, 1200))
})
