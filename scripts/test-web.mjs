/**
 * 网页读取回归（/local/web）。
 *
 * 全程使用本地 mock 页面：不访问真实网站、不花钱。
 * 覆盖：URL 校验与内网拦截、HTML 正文/标题/链接提取、重定向、超限、
 * 不支持类型、HTTP 错误、Origin 拦截，以及内置无头浏览器渲染动态页面。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {
  extractReadablePage,
  fetchPage,
  htmlToText,
  isPrivateIp,
  validateUrl,
} from '../server/local/web.mjs'

const LONG_TEXT = '超长网页内容测试。'.repeat(120)
const mock = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  if (url.pathname === '/page') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head>
      <title>测试页面 &amp; 文章</title>
      <meta name="description" content="这是页面摘要">
      <style>.hidden { display: none; }</style>
      <script>window.__secret = '脚本内容不应出现在正文';</script>
    </head><body>
      <h1>测试标题</h1>
      <p>正文内容：Stepframe 网页读取 &lt;测试&gt; &nbsp; 成功。</p>
      <a href="/child">子页面</a>
      <a href="https://example.org/external">外部链接</a>
      <a href="javascript:void(0)">脚本链接</a>
    </body></html>`)
    return
  }
  if (url.pathname === '/redirect') {
    res.writeHead(302, { Location: '/page' })
    res.end()
    return
  }
  if (url.pathname === '/large') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('x'.repeat(3 * 1024 * 1024))
    return
  }
  if (url.pathname === '/long') {
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end(LONG_TEXT)
    return
  }
  if (url.pathname === '/image') {
    res.writeHead(200, { 'Content-Type': 'image/png' })
    res.end(Buffer.from([137, 80, 78, 71]))
    return
  }
  if (url.pathname === '/missing') {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('not found')
    return
  }
  if (url.pathname === '/dynamic') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head><title>初始标题</title></head><body>
      <div id="root">loading</div>
      <div class="other">其他区域内容</div>
      <script>
        setTimeout(() => {
          document.title = '动态页面标题'
          document.getElementById('root').innerHTML = '<h1>动态标题</h1><p>动态内容已渲染 JS_RENDER_OK</p>'
        }, 120)
      </script>
    </body></html>`)
    return
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('not found')
})

// 1. URL 与内网地址校验（默认配置，不依赖网络）。
for (const address of [
  '127.0.0.1', '10.1.2.3', '172.16.0.5', '172.31.255.254', '192.168.1.1',
  '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1',
  '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1',
]) {
  assert.equal(isPrivateIp(address), true, `${address} 应判定为内网/保留地址`)
}
for (const address of ['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111']) {
  assert.equal(isPrivateIp(address), false, `${address} 应为公网地址`)
}
assert.equal(validateUrl('example.com').href, 'https://example.com/')
for (const blocked of [
  'http://127.0.0.1:5500/local/web/status',
  'http://localhost/',
  'http://foo.local/',
  'http://192.168.1.2/',
  'http://[::1]/',
]) {
  assert.throws(
    () => validateUrl(blocked, { allowPrivate: false }),
    (error) => error?.code === 'E_WEB_BLOCKED',
    `${blocked} 应被内网保护拦截`,
  )
}
for (const invalid of ['', 'file:///etc/passwd', 'javascript:alert(1)', 'http://user:pass@example.com/']) {
  assert.throws(
    () => validateUrl(invalid, { allowPrivate: false }),
    (error) => error?.code === 'E_WEB_URL',
    `${invalid} 应为非法网址`,
  )
}

// 2. HTML 提取：去脚本样式、解实体、保留标题层级与链接。
const html = `<html><head><title>标题 &amp; 实体</title><meta name="description" content="摘要内容"></head>
<body><style>p{color:red}</style><script>alert('x')</script>
<h1>一级标题</h1><p>第一段 &lt;内容&gt; &copy; 2026</p><a href="/next">下一页</a></body></html>`
assert.ok(!htmlToText(html).includes("alert('x')"))
const readable = extractReadablePage(html, 'https://example.com/page')
assert.equal(readable.title, '标题 & 实体')
assert.equal(readable.description, '摘要内容')
assert.ok(readable.text.includes('# 一级标题'))
assert.ok(readable.text.includes('第一段 <内容> © 2026'))
assert.ok(!readable.text.includes('color:red'))
assert.deepEqual(readable.links, [{ text: '下一页', url: 'https://example.com/next' }])

await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve))
const mockBase = `http://127.0.0.1:${mock.address().port}`

process.env.STEPFRAME_WEB_ALLOW_PRIVATE = '1'
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-web-'))
process.env.ONESTEP_DATA_DIR = dataDir
process.env.ONESTEP_GATEWAY_TOKEN = ''
delete process.env.ONESTEP_GATEWAY_TOKEN

const { startServer } = await import('../server/local/server.mjs')
const server = await startServer({ port: 0, open: false, quiet: true })

async function request(route, body, headers = {}) {
  const response = await fetch(`${server.url}${route}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, data: await response.json().catch(() => ({})) }
}

try {
  const status = await request('/local/web/status')
  assert.equal(status.status, 200)
  assert.equal(status.data.ok, true)
  assert.equal(status.data.browserAvailable, true, '应能检测到随应用分发/开发态浏览器内核')

  // 3. 静态抓取：标题、摘要、正文、链接、实体与控制字符。
  const page = await request('/local/web/fetch', { url: `${mockBase}/page`, maxChars: 4000 })
  assert.equal(page.status, 200, JSON.stringify(page.data))
  assert.equal(page.data.ok, true)
  assert.equal(page.data.title, '测试页面 & 文章')
  assert.equal(page.data.description, '这是页面摘要')
  assert.ok(page.data.text.includes('测试标题'))
  assert.ok(page.data.text.includes('正文内容：Stepframe 网页读取 <测试>'))
  assert.ok(page.data.text.includes('成功'))
  assert.ok(!page.data.text.includes('脚本内容不应出现在正文'))
  assert.ok(!page.data.text.includes('display: none'))
  assert.equal(page.data.truncated, false)
  assert.ok(page.data.total > 0)
  assert.deepEqual(page.data.links.map((item) => item.url), [
    `${mockBase}/child`,
    'https://example.org/external',
  ])

  // 4. 重定向跟随并更新 finalUrl；截断标记正确。
  const redirected = await request('/local/web/fetch', { url: `${mockBase}/redirect` })
  assert.equal(redirected.status, 200)
  assert.equal(redirected.data.finalUrl, `${mockBase}/page`)

  const long = await request('/local/web/fetch', { url: `${mockBase}/long`, maxChars: 200 })
  assert.equal(long.status, 200)
  assert.equal(long.data.truncated, true)
  assert.ok(long.data.total > 200)
  assert.match(long.data.text, /内容已截断/)

  // 5. 失败路径：超限、二进制类型、HTTP 错误、非法参数。
  const large = await request('/local/web/fetch', { url: `${mockBase}/large` })
  assert.equal(large.status, 413)
  assert.equal(large.data.error.code, 'E_WEB_TOO_LARGE')
  assert.ok(large.data.error.fix)

  const image = await request('/local/web/fetch', { url: `${mockBase}/image` })
  assert.equal(image.status, 422)
  assert.equal(image.data.error.code, 'E_WEB_UNSUPPORTED')

  const missing = await request('/local/web/fetch', { url: `${mockBase}/missing` })
  assert.equal(missing.status, 502)
  assert.equal(missing.data.error.code, 'E_WEB_HTTP')

  const bad = await request('/local/web/fetch', { url: 'ftp://example.com/file' })
  assert.equal(bad.status, 400)
  assert.equal(bad.data.error.code, 'E_WEB_URL')

  const evil = await request('/local/web/fetch', { url: `${mockBase}/page` }, { Origin: 'https://evil.example.com' })
  assert.equal(evil.status, 403)
  assert.equal(evil.data.error.code, 'E_ORIGIN_REJECTED')

  // 6. 浏览器工具：执行页面 JavaScript 后读取渲染文本，并支持 selector 限定区域。
  const dynamic = await request('/local/web/browser', {
    url: `${mockBase}/dynamic`, waitMs: 600, selector: '#root', maxChars: 2000,
  })
  assert.equal(dynamic.status, 200, JSON.stringify(dynamic.data))
  assert.equal(dynamic.data.ok, true)
  assert.equal(dynamic.data.source, 'browser_open')
  assert.equal(dynamic.data.title, '动态页面标题')
  assert.ok(dynamic.data.text.includes('动态内容已渲染 JS_RENDER_OK'))
  assert.ok(!dynamic.data.text.includes('其他区域内容'), 'selector 应只返回匹配区域')
  assert.equal(dynamic.data.selectorMatched, 1)

  // 7. 直接调用 fetchPage 也应返回与路由一致的字段。
  const direct = await fetchPage(`${mockBase}/page`, { maxChars: 500 })
  assert.equal(direct.ok, true)
  assert.equal(direct.source, 'web_fetch')

  console.log('✓ 网页读取：URL/内网拦截、正文提取、重定向、超限与错误、Origin、无头浏览器渲染全部通过')
} finally {
  await server.close?.()
  mock.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
}
