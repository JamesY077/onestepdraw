/**
 * ima 知识库回归（/local/knowledge 与 /local/v1/knowledge）。
 *
 * 全程用本地 mock 的 ima OpenAPI：不登录真实账号、不花钱、不依赖网络。
 * 覆盖：凭证解析、状态探测、列库、检索、读笔记 / 网页、超限、文件夹、
 * 参数校验、Origin 拦截、缺失凭证、CLI 与 MCP 工具面。
 */

import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')

const NOTE_TEXT = '品牌手册：产品于 2025 年 3 月发布，主打低功耗。'
const WEB_TEXT = '网页原文：客户名称为「示例科技」，合作始于 2024 年。'

/** macOS 自带 cupsfilter 可以造一个真 PDF；没有就跳过 PDF 用例。 */
let pdfBuffer = null
try {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-kb-pdf-'))
  const txt = path.join(work, 'kb.txt')
  fs.writeFileSync(txt, 'Stepframe knowledge PDF check 2026\n')
  const { execFileSync } = await import('node:child_process')
  pdfBuffer = execFileSync('cupsfilter', [txt], { maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })
  fs.rmSync(work, { recursive: true, force: true })
} catch {
  pdfBuffer = null
}

/** 一个最小的 ima OpenAPI mock，只实现步帧会调用的接口。 */
let imaRequests = 0
const mock = http.createServer((req, res) => {
  imaRequests += 1
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  const send = (status, payload, headers = {}) => {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers })
    res.end(body)
  }
  if (url.pathname === '/file.txt') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end(WEB_TEXT)
    return
  }
  if (url.pathname === '/big') {
    res.writeHead(200, { 'Content-Length': String(13 * 1024 * 1024), 'Content-Type': 'application/pdf' })
    res.end('')
    return
  }
  if (url.pathname === '/doc.pdf' && pdfBuffer) {
    res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Length': String(pdfBuffer.length) })
    res.end(pdfBuffer)
    return
  }
  if (req.method !== 'POST') {
    send(404, { code: 404, msg: 'not found' })
    return
  }

  let raw = ''
  req.on('data', (chunk) => (raw += chunk))
  req.on('end', () => {
    if (req.headers['ima-openapi-apikey'] !== 'test-key' || req.headers['ima-openapi-clientid'] !== 'test-client') {
      send(401, { code: 401, msg: 'invalid credential' })
      return
    }
    let body = {}
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {
      send(400, { code: 400, msg: 'bad json' })
      return
    }
    const base = `http://127.0.0.1:${mock.address().port}`

    if (url.pathname === '/openapi/wiki/v1/search_knowledge_base') {
      const list = [{ kb_id: 'kb_1', kb_name: '品牌资料', content_count: 3, description: '对外口径' }]
      const filtered = body.query ? list.filter((item) => item.kb_name.includes(body.query)) : list
      send(200, { code: 0, msg: 'success', data: { info_list: filtered, is_end: true, next_cursor: '' } })
      return
    }
    if (url.pathname === '/openapi/wiki/v1/search_knowledge') {
      send(200, {
        code: 0,
        msg: 'success',
        data: {
          info_list: [
            { media_id: 'media_note', title: '品牌手册', media_type: 11, parent_folder_id: '' },
            { media_id: 'media_web', title: '合作新闻', media_type: 6, parent_folder_id: '' },
            { media_id: 'folder_1', title: '旧资料', media_type: 0, parent_folder_id: '' },
          ],
          is_end: true,
          next_cursor: '',
        },
      })
      return
    }
    if (url.pathname === '/openapi/wiki/v1/get_media_info') {
      if (body.media_id === 'media_note') {
        send(200, { code: 0, msg: 'success', data: { notebook_ext_info: { notebook_id: 'note_1' } } })
        return
      }
      if (body.media_id === 'media_web') {
        send(200, { code: 0, msg: 'success', data: { title: '合作新闻.txt', url_info: { url: `${base}/file.txt` } } })
        return
      }
      if (body.media_id === 'media_big') {
        send(200, { code: 0, msg: 'success', data: { title: '白皮书.pdf', url_info: { url: `${base}/big` } } })
        return
      }
      if (body.media_id === 'media_pdf') {
        send(200, { code: 0, msg: 'success', data: { title: '检查单.pdf', url_info: { url: `${base}/doc.pdf` } } })
        return
      }
      send(200, { code: 0, msg: 'success', data: {} })
      return
    }
    if (url.pathname === '/openapi/note/v1/get_doc_content') {
      send(200, { code: 0, msg: 'success', data: { content: NOTE_TEXT } })
      return
    }
    send(404, { code: 404, msg: `unknown path ${url.pathname}` })
  })
})

await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
const mockBase = `http://127.0.0.1:${mock.address().port}`

process.env.IMA_BASE_URL = mockBase
process.env.IMA_OPENAPI_CLIENTID = 'test-client'
process.env.IMA_OPENAPI_APIKEY = 'test-key'
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-knowledge-'))
process.env.ONESTEP_DATA_DIR = dataDir
process.env.ONESTEP_GATEWAY_TOKEN = ''
delete process.env.ONESTEP_GATEWAY_TOKEN

const { startServer } = await import('../server/local/server.mjs')
const { describeKnowledge, resolveKnowledgeCredentials } = await import('../server/local/knowledge.mjs')
const { buildRunPrompt } = await import('../server/local/agents.mjs')

const server = await startServer({ port: 0, open: false, quiet: true })
const base = server.url
const token = fs.readFileSync(path.join(dataDir, 'generated', 'gateway', 'token'), 'utf8').trim()

async function request(pathname, { method = 'GET', body, auth = true, extraHeaders = {} } = {}) {
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers: {
      ...(auth ? { Authorization: `Bearer ${token}` } : {}),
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

function runCli(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/stepframe.mjs', ...args], {
      cwd: projectRoot,
      env: { ...process.env, STEPFRAME_BASE_URL: base, STEPFRAME_TOKEN: token },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => (stdout += chunk))
    child.stderr.on('data', (chunk) => (stderr += chunk))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

function runMcp(messages) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server/mcp/stepframe-mcp.mjs'], {
      cwd: projectRoot,
      env: { ...process.env, STEPFRAME_BASE_URL: base, STEPFRAME_TOKEN: token },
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

try {
  // 1. 凭证解析：环境变量优先；数据目录里的 600 文件次之；都没有就是未配置。
  const fromEnv = resolveKnowledgeCredentials({ dataDir, env: process.env })
  assert.equal(fromEnv?.source, 'env')

  const emptyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-kb-home-'))
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-kb-empty-'))
  assert.equal(describeKnowledge({ dataDir: emptyDir, env: {}, homeDir: emptyHome }).configured, false)

  fs.mkdirSync(path.join(emptyDir, 'generated', 'knowledge'), { recursive: true })
  fs.writeFileSync(
    path.join(emptyDir, 'generated', 'knowledge', 'ima.json'),
    JSON.stringify({ clientId: 'test-client', apiKey: 'test-key' }),
  )
  assert.equal(describeKnowledge({ dataDir: emptyDir, env: {}, homeDir: emptyHome }).configured, true)

  // 2. 状态：惰性探测 —— 宿主未打开 ima 页签时 probe=0，绝不访问 ima。
  imaRequests = 0
  const lazyStatus = await request('/local/knowledge/status?probe=0', { auth: false })
  assert.equal(lazyStatus.status, 200)
  assert.equal(lazyStatus.data.configured, true)
  assert.equal(lazyStatus.data.reachable, undefined)
  assert.equal(imaRequests, 0, '未主动打开 ima 页签时不应发出任何 ima 请求')

  // 用户主动打开 ima 页签（probe=1）后才探测连通并拉库。
  const probedStatus = await request('/local/knowledge/status?probe=1', { auth: false })
  assert.equal(probedStatus.status, 200)
  assert.equal(probedStatus.data.reachable, true)
  assert.ok(imaRequests > 0)

  // 2.1 状态：配置 + 真连通 + 能列出库。
  const status = await request('/local/v1/knowledge/status')
  assert.equal(status.status, 200)
  assert.equal(status.data.configured, true)
  assert.equal(status.data.reachable, true)
  assert.equal(status.data.bases, 1)
  assert.equal(status.data.sample[0].name, '品牌资料')

  // 3. 列库。
  const bases = await request('/local/v1/knowledge/bases?query=%E5%93%81%E7%89%8C')
  assert.equal(bases.status, 200)
  assert.equal(bases.data.items.length, 1)
  assert.equal(bases.data.items[0].id, 'kb_1')

  // 4. 检索：自动挑库、去重、顺带读第一条原文（笔记走 note 接口）。
  const search = await request('/local/v1/knowledge/search', {
    method: 'POST',
    body: { query: '发布时间', limit: 5, read: 1 },
  })
  assert.equal(search.status, 200)
  assert.equal(search.data.items.length, 3)
  assert.equal(search.data.searched, 1)
  assert.equal(search.data.items[0].mediaId, 'media_note')
  assert.equal(search.data.items[0].kind, 'note')
  assert.ok(search.data.items[0].text.includes('2025 年 3 月'))

  // 4.1 缓存不能把 read=0 的结果当成 read=1 复用。
  const cachedCold = await request('/local/v1/knowledge/search', {
    method: 'POST',
    body: { query: '发布时间2', limit: 3, read: 0 },
  })
  assert.equal(cachedCold.status, 200)
  assert.equal(cachedCold.data.items[0].text, undefined)
  const cachedWarm = await request('/local/v1/knowledge/search', {
    method: 'POST',
    body: { query: '发布时间2', limit: 3, read: 1 },
  })
  assert.equal(cachedWarm.status, 200)
  assert.ok(cachedWarm.data.items[0].text, '同一 query 改 read 参数后必须真的读原文')

  // 5. 读网页：下载后按文本解析。
  const web = await request('/local/v1/knowledge/read', { method: 'POST', body: { mediaId: 'media_web' } })
  assert.equal(web.status, 200)
  assert.equal(web.data.kind, 'text')
  assert.ok(web.data.text.includes('示例科技'))

  // 6. 超限与取不到正文，都要给出可执行的修法。
  const big = await request('/local/v1/knowledge/read', { method: 'POST', body: { mediaId: 'media_big' } })
  assert.equal(big.status, 422)
  assert.equal(big.data.error.code, 'E_KNOWLEDGE_TOO_LARGE')
  assert.ok(big.data.error.fix)

  const folder = await request('/local/v1/knowledge/read', { method: 'POST', body: { mediaId: 'folder_1' } })
  assert.equal(folder.status, 422)
  assert.equal(folder.data.error.code, 'E_KNOWLEDGE_NO_CONTENT')

  if (pdfBuffer) {
    const pdf = await request('/local/v1/knowledge/read', { method: 'POST', body: { mediaId: 'media_pdf' } })
    assert.equal(pdf.status, 200, JSON.stringify(pdf.data))
    assert.equal(pdf.data.kind, 'pdf')
    assert.ok(pdf.data.text.includes('Stepframe'), pdf.data.text)
  }

  // 7. 参数校验。
  const noQuery = await request('/local/v1/knowledge/search', { method: 'POST', body: {} })
  assert.equal(noQuery.status, 400)
  assert.equal(noQuery.data.error.code, 'E_KNOWLEDGE_QUERY')

  // 8. 鉴权、Origin 与应用内同源路由。
  const unauth = await request('/local/v1/knowledge/status', { auth: false })
  assert.equal(unauth.status, 401)

  const appRoute = await request('/local/knowledge/status', { auth: false })
  assert.equal(appRoute.status, 200)
  assert.equal(appRoute.data.configured, true)

  const evil = await request('/local/knowledge/status', {
    auth: false,
    extraHeaders: { Origin: 'https://evil.example.com' },
  })
  assert.equal(evil.status, 403)
  assert.equal(evil.data.error.code, 'E_ORIGIN_REJECTED')

  // 9. CLI：stdout 只有 JSON，外层 Agent 能直接解析。
  const cli = await runCli(['knowledge', 'search', '--query', '发布时间', '--read', '0', '--limit', '3'])
  assert.equal(cli.code, 0, cli.stderr)
  const cliData = JSON.parse(cli.stdout)
  assert.equal(cliData.ok, true)
  assert.equal(cliData.items.length, 3)

  // 10. MCP：工具可见，status 能透传。
  const mcp = await runMcp([
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } } },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'stepframe_knowledge_status', arguments: {} } },
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'stepframe_knowledge_search', arguments: { query: '发布时间', read: 0 } } },
  ])
  const byId = new Map(mcp.messages.filter((item) => item.id).map((item) => [item.id, item]))
  const toolNames = byId.get(2).result.tools.map((tool) => tool.name)
  for (const name of ['stepframe_knowledge_status', 'stepframe_knowledge_search', 'stepframe_knowledge_read']) {
    assert.ok(toolNames.includes(name), `MCP 缺少工具 ${name}`)
  }
  assert.equal(JSON.parse(byId.get(3).result.content[0].text).configured, true)
  assert.equal(JSON.parse(byId.get(4).result.content[0].text).items.length, 3)

  // 10.1 没选知识库 / 只选本机知识库时绝不经过 ima；本机 Agent 提示块也按选中来源收口。
  imaRequests = 0
  const emptyContext = await request('/local/v1/knowledge/context', {
    method: 'POST',
    body: { query: '任意问题', refs: [] },
  })
  assert.equal(emptyContext.status, 200)
  assert.equal(emptyContext.data.text, '')
  assert.equal(imaRequests, 0, '未选知识库时上下文接口不应访问 ima')

  const noKbPrompt = buildRunPrompt({ mode: 'chat', rootDir: projectRoot, baseUrl: base, agentName: 'Test Agent' })
  assert.ok(noKbPrompt.includes('用户本轮没有选择任何知识库：不要调用 /local/knowledge/* 或 ima'))
  const localOnlyPrompt = buildRunPrompt({
    mode: 'chat',
    rootDir: projectRoot,
    baseUrl: base,
    agentName: 'Test Agent',
    knowledge: { refs: [{ source: 'local', baseId: 'kb_local', baseName: '本机资料' }], context: '' },
  })
  assert.ok(localOnlyPrompt.includes('本机知识库接口'))
  assert.ok(!localOnlyPrompt.includes('ima 知识库接口：检索'))
  assert.ok(localOnlyPrompt.includes('只允许访问这些已选知识库'))
  const imaPrompt = buildRunPrompt({
    mode: 'chat',
    rootDir: projectRoot,
    baseUrl: base,
    agentName: 'Test Agent',
    knowledge: { refs: [{ source: 'ima', baseId: 'kb_1', baseName: '品牌资料' }], context: '', configured: true },
  })
  assert.ok(imaPrompt.includes('ima 知识库接口：检索'))
  assert.ok(!imaPrompt.includes('本机知识库接口：检索'))

  // 11. 我的知识库：建库 → 上传原件 → 解析入库 → 文件夹 → 检索 → 读原文 → 自动取证。
  const created = await request('/local/knowledge/local/bases', {
    method: 'POST',
    auth: false,
    body: { name: '品牌资料', description: '对外口径' },
  })
  assert.equal(created.status, 200, JSON.stringify(created.data))
  assert.equal(created.data.base.name, '品牌资料')
  const kbId = created.data.base.id

  const duplicated = await request('/local/knowledge/local/bases', {
    method: 'POST',
    auth: false,
    body: { name: '品牌资料' },
  })
  assert.equal(duplicated.status, 409)
  assert.equal(duplicated.data.error.code, 'E_KB_DUPLICATE')

  const sample = '# 星尘 Pro\n\n星尘 Pro 于 2025 年 3 月发布，主打低功耗与离线运行。\n\n续航 18 小时，支持 4K 60 帧。'
  const uploadResponse = await fetch(`${base}/local/upload`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/markdown', 'X-File-Name': encodeURIComponent('产品手册.md') },
    body: sample,
  })
  assert.equal(uploadResponse.status, 200)
  const uploaded = await uploadResponse.json()
  assert.ok(uploaded.path, JSON.stringify(uploaded))

  const folderCreated = await request('/local/knowledge/local/folders', {
    method: 'POST',
    auth: false,
    body: { action: 'create', baseId: kbId, name: '产品资料' },
  })
  assert.equal(folderCreated.status, 200, JSON.stringify(folderCreated.data))
  const folderId = folderCreated.data.folder.id

  const imported = await request('/local/knowledge/local/import', {
    method: 'POST',
    auth: false,
    body: { baseId: kbId, folderId, filePath: uploaded.path, name: '产品手册.md' },
  })
  assert.equal(imported.status, 200, JSON.stringify(imported.data))
  assert.equal(imported.data.document.title, '产品手册.md')
  assert.ok(imported.data.document.chunkCount >= 1)
  assert.equal(imported.data.document.folderId, folderId)
  const docId = imported.data.document.id

  const items = await request(`/local/knowledge/local/items?baseId=${encodeURIComponent(kbId)}`, { auth: false })
  assert.equal(items.status, 200)
  assert.equal(items.data.folders.length, 1)
  assert.equal(items.data.folders[0].docCount, 1)

  const localSearch = await request('/local/v1/knowledge/local/search', {
    method: 'POST',
    body: { query: '什么时候发布', baseIds: [kbId] },
  })
  assert.equal(localSearch.status, 200, JSON.stringify(localSearch.data))
  assert.ok(localSearch.data.items.length >= 1)
  assert.ok(localSearch.data.items[0].text.includes('2025 年 3 月'))

  const localRead = await request('/local/v1/knowledge/local/read', {
    method: 'POST',
    body: { baseId: kbId, docId },
  })
  assert.equal(localRead.status, 200)
  assert.ok(localRead.data.text.includes('续航 18 小时'))

  const context = await request('/local/v1/knowledge/context', {
    method: 'POST',
    body: { query: '发布时间与续航', refs: [{ source: 'local', baseId: kbId, baseName: '品牌资料' }] },
  })
  assert.equal(context.status, 200, JSON.stringify(context.data))
  assert.ok(context.data.text.includes('2025 年 3 月'))
  assert.equal(context.data.items[0].source, 'local')
  imaRequests = 0
  const localOnlyContext = await request('/local/knowledge/context', {
    method: 'POST',
    body: { query: '发布时间与续航', refs: [{ source: 'local', baseId: kbId, baseName: '品牌资料' }] },
  })
  assert.equal(localOnlyContext.status, 200)
  assert.ok(localOnlyContext.data.text.includes('2025 年 3 月'))
  assert.equal(imaRequests, 0, '只选本机知识库时不得访问 ima')

  const moved = await request('/local/knowledge/local/documents', {
    method: 'POST',
    auth: false,
    body: { action: 'move', baseId: kbId, docId, folderId: '' },
  })
  assert.equal(moved.status, 200)
  assert.equal(moved.data.folderId, '')

  const removedDoc = await request('/local/knowledge/local/documents', {
    method: 'POST',
    auth: false,
    body: { action: 'delete', baseId: kbId, docId },
  })
  assert.equal(removedDoc.status, 200)

  const removedBase = await request('/local/knowledge/local/bases/delete', {
    method: 'POST',
    auth: false,
    body: { baseId: kbId },
  })
  assert.equal(removedBase.status, 200)
  assert.equal(removedBase.data.removed, kbId)
  const afterDelete = await request('/local/knowledge/local/bases', { auth: false })
  assert.equal(afterDelete.data.items.length, 0)

  // 官方 ima-skill 随包安装，知识库规范由 Skill 提供而不是散落在提示词里。
  const imaSkillDir = path.join(projectRoot, 'skills', 'ima-skill')
  for (const file of ['SKILL.md', 'meta.json', 'ima_api.cjs', 'knowledge-base/SKILL.md', 'notes/SKILL.md']) {
    assert.ok(fs.existsSync(path.join(imaSkillDir, file)), `缺少 ima-skill/${file}`)
  }
  const imaMeta = JSON.parse(fs.readFileSync(path.join(imaSkillDir, 'meta.json'), 'utf8'))
  assert.equal(imaMeta.version, '1.1.10')
  const bridgeSkill = fs.readFileSync(path.join(projectRoot, 'skills', 'internal', 'ima-knowledge.md'), 'utf8')
  for (const needle of ['search_knowledge', 'get_media_info', '/local/knowledge/local/search', '参考来源']) {
    assert.ok(bridgeSkill.includes(needle), `知识库取证 Skill 缺少 ${needle}`)
  }

  console.log('✓ ima 知识库：凭证解析、状态、列库、检索、读笔记/网页、超限与文件夹、参数校验、Origin、CLI 与 MCP 全部通过（mock 服务，不访问真实账号）')
  console.log('✓ 我的知识库：建库/查重、上传解析、文件夹、检索、读原文、自动取证、移动/删除全部通过（本机文件，不联网）')
  console.log('✓ 官方 ima-skill 1.1.10 内置生效，知识库取证按 skills/internal/ima-knowledge.md 执行')
} finally {
  mock.close()
  server.close?.()
  fs.rmSync(dataDir, { recursive: true, force: true })
}
