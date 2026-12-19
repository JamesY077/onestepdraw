import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import http from 'node:http'
import { createHistory } from '../server/local/workHistory.mjs'
import { once } from 'node:events'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-range-'))
process.env.ONESTEP_DATA_DIR = dir
process.env.STEPFRAME_HISTORY_DIR = path.join(dir, 'history')
const body = Buffer.from(Array.from({ length: 1000 }, (_, index) => index % 256))
const job = path.join(dir, 'generated', 'pipeline', 'pipe_testing')
fs.mkdirSync(job, { recursive: true })
fs.writeFileSync(path.join(job, 'job.json'), JSON.stringify({ id: 'pipe_testing' }))
fs.writeFileSync(path.join(job, 'final.mp4'), body)
fs.writeFileSync(path.join(job, 'empty.mp4'), '')

const closed = Promise.withResolvers()
const upstream = http.createServer((_req, res) => {
  res.once('close', closed.resolve)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  res.write('data: ready\n\n')
})
let server
try {
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  process.env.STEPFRAME_TARGET = 'http://127.0.0.1:' + upstream.address().port
  const { startServer } = await import('../server/local/server.mjs')
  const start = () => startServer({ port: 0, open: false, quiet: true })
  server = await start()
  const archive = createHistory(process.env.STEPFRAME_HISTORY_DIR, () => server.url)
  const entry = {
    source: 'video', key: 'sample', createdAt: Date.now(), projectId: 'sample-project', prompt: '测试',
    assets: [
      { kind: 'video', ext: 'mp4', url: '/generated/pipeline/pipe_testing/final.mp4' },
      { kind: 'image', ext: 'png', url: '/generated/missing.png' },
    ],
  }
  const [partial, concurrent] = await Promise.all([archive.save(entry), archive.save(entry)])
  assert.equal(partial.id, concurrent.id)
  assert.equal(partial.missing, 1)
  assert.equal(partial.files.length, 1)
  const first = partial.files[0].url
  const range = await fetch(server.url + first, { headers: { Range: 'bytes=0-0' } })
  assert.equal(range.status, 206)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), body.subarray(0, 1))
  entry.assets[0].url = '/generated/no-longer-available.mp4'
  entry.assets[1] = { kind: 'image', bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }
  const complete = await archive.save(entry)
  assert.equal(complete.missing, 0)
  assert.equal(complete.files.length, 2)
  assert.equal(complete.files[0].url, first)
  assert.equal(complete.key, 'sample')
  const created = new Date(entry.createdAt)
  const year = String(created.getFullYear())
  const month = String(created.getMonth() + 1).padStart(2, '0')
  const day = String(created.getDate()).padStart(2, '0')
  assert.equal(partial.dir, `video/${year}/${month}/${day}/${partial.id}`)
  assert.ok(fs.existsSync(path.join(process.env.STEPFRAME_HISTORY_DIR, partial.dir, 'record.json')))
  assert.deepEqual(await createHistory(process.env.STEPFRAME_HISTORY_DIR, () => server.url).list(), [complete])
  assert.equal((await fetch(server.url + first.replace(/output-.+$/, 'record.json'))).status, 404)
  assert.equal((await fetch(server.url + '/local/history-media/video/..%2f..%2fetc/passwd')).status, 404)
  assert.equal((await fetch(server.url + '/local/history-media/image/2026/12/19/not-a-work/output-01.png')).status, 404)

  // 旧版扁平目录（含 project-* 关联项目目录）仍可读取与访问媒体。
  const legacyDir = path.join(process.env.STEPFRAME_HISTORY_DIR, 'image', '2025-01-02-aaaaaaaaaaaaaaaaaaaaaaaa')
  fs.mkdirSync(legacyDir, { recursive: true })
  fs.writeFileSync(path.join(legacyDir, 'output-01.png'), Buffer.from([137, 80, 78]))
  const legacyRecord = {
    version: 1, id: '2025-01-02-aaaaaaaaaaaaaaaaaaaaaaaa', source: 'image',
    createdAt: new Date(2025, 0, 2, 12).getTime(), prompt: '旧版记录', model: 'legacy',
    missing: 0, files: [{ index: 0, name: 'output-01.png', kind: 'image', size: 3 }],
  }
  fs.writeFileSync(path.join(legacyDir, 'record.json'), JSON.stringify(legacyRecord))
  const legacyList = await createHistory(process.env.STEPFRAME_HISTORY_DIR, () => server.url).list()
  assert.equal(legacyList.length, 2)
  const legacy = legacyList.find((item) => item.id === legacyRecord.id)
  assert.equal(legacy.dir, 'image/2025-01-02-aaaaaaaaaaaaaaaaaaaaaaaa')
  assert.equal(legacy.files[0].url, '/local/history-media/image/2025-01-02-aaaaaaaaaaaaaaaaaaaaaaaa/output-01.png')
  assert.equal((await fetch(server.url + legacy.files[0].url)).status, 200)
  console.log('✓ 本机作品按类型/年/月/日分层持久化、兼容旧目录、并发去重、部分成功、重试与离线读取')

  for (const route of ['/generated/pipeline/pipe_testing/final.mp4', '/local/pipeline/file?id=pipe_testing']) {
    const request = (range, method = 'GET') => fetch(server.url + route, {
      method, headers: range ? { Range: range } : {},
    })
    const head = await request(undefined, 'HEAD')
    assert.equal(head.status, 200)
    assert.equal(head.headers.get('content-length'), '1000')
    assert.equal(head.headers.get('accept-ranges'), 'bytes')
    assert.equal(head.headers.get('cache-control'), 'no-store')
    assert.equal(head.body, null)

    const full = await request()
    assert.equal(full.status, 200)
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), body)
    for (const [range, from, to] of [
      ['0-0', 0, 0], ['100-199', 100, 199], ['900-', 900, 999],
      ['-64', 936, 999], ['990-1200', 990, 999], ['-1500', 0, 999],
    ]) {
      const response = await request('bytes=' + range)
      assert.equal(response.status, 206)
      assert.equal(response.headers.get('content-range'), `bytes ${from}-${to}/1000`)
      assert.equal(response.headers.get('content-length'), String(to - from + 1))
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), body.subarray(from, to + 1))
    }
    for (const range of ['1000-', '50-10', '-0', 'bad', '-']) {
      const invalid = await request('bytes=' + range)
      assert.equal(invalid.status, 416)
      assert.equal(invalid.headers.get('content-range'), 'bytes */1000')
      assert.equal(await invalid.text(), '')
    }
  }

  // 只使用测试目录中的占位文件，覆盖内部数据目录与符号链接。
  fs.mkdirSync(path.join(dir, 'generated', 'knowledge'), { recursive: true })
  for (const relative of ['knowledge/ima.json', 'gateway/private.txt', 'agent-settings.json', 'creation-flow.json']) {
    const target = path.join(dir, 'generated', relative)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, '{}')
    assert.equal((await fetch(server.url + '/generated/' + relative)).status, 404)
  }
  if (process.platform !== 'win32') {
    fs.symlinkSync('knowledge/ima.json', path.join(dir, 'generated', 'alias.json'))
    assert.equal((await fetch(server.url + '/generated/alias.json')).status, 404)
  }
  const empty = server.url + '/generated/pipeline/pipe_testing/empty.mp4'
  assert.equal(await (await fetch(empty)).text(), '')
  assert.equal((await fetch(empty, { headers: { Range: 'bytes=0-' } })).status, 416)
  for (const route of ['/assets/missing.js', '/generated/missing.mp4']) {
    assert.equal((await fetch(server.url + route)).status, 404)
  }
  const stream = await fetch(server.url + '/api/stream')
  assert.equal(stream.status, 200)
  await stream.body.cancel()
  await Promise.race([
    closed.promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('代理未关闭上游流')), 2500).unref()),
  ])
  await server.close()
  server = await start()
  assert.equal((await fetch(server.url + '/local/info')).status, 200)
  console.log('✓ 本地服务重启、取消流式代理、静态资源与成片接口的 HEAD、完整文件、单区间、空文件及异常请求')
} finally {
  upstream.closeAllConnections()
  upstream.close()
  await server?.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
