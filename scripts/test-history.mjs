import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHistory } from '../server/local/workHistory.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-history-'))
process.env.ONESTEP_DATA_DIR = dir
process.env.STEPFRAME_HISTORY_DIR = path.join(dir, 'history')

const { startServer } = await import('../server/local/server.mjs')
let server
try {
  server = await startServer({ port: 0, open: false, quiet: true })
  const root = process.env.STEPFRAME_HISTORY_DIR
  const archive = createHistory(root, () => server.url)
  const createdAt = new Date(2026, 11, 19, 10, 0).getTime()
  const entry = {
    source: 'image',
    key: 'img-1',
    createdAt,
    prompt: '海边日落',
    model: 'test-model',
    variant: 'text2image',
    aspectRatio: '16:9',
    resolution: '2K',
    assets: [{ kind: 'image', bytes: new Uint8Array([137, 80, 78, 71]), ext: 'png' }],
  }

  // 并发保存同一 key 只留一条记录；目录按「类型/年/月/日/作品」分层。
  const [first, duplicate] = await Promise.all([archive.save(entry), archive.save(entry)])
  assert.equal(first.id, duplicate.id)
  assert.equal(first.dir, `image/2026/12/19/${first.id}`)
  assert.equal(first.files[0].url, `/local/history-media/${first.dir}/output-01.png`)
  assert.equal(first.key, 'img-1')
  assert.equal(first.variant, 'text2image')
  assert.equal(first.missing, 0)
  assert.ok(fs.existsSync(path.join(root, first.dir, 'record.json')))

  // 重新读取仍可恢复完整元数据。
  const saved = await createHistory(root, () => server.url).list()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].dir, first.dir)
  assert.equal(saved[0].aspectRatio, '16:9')

  // 媒体路由支持完整读取与 Range，不允许访问 record.json 与路径穿越。
  const media = await fetch(server.url + first.files[0].url)
  assert.equal(media.status, 200)
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), Buffer.from([137, 80, 78, 71]))
  const range = await fetch(server.url + first.files[0].url, { headers: { Range: 'bytes=1-2' } })
  assert.equal(range.status, 206)
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), Buffer.from([80, 78]))
  assert.equal((await fetch(server.url + first.files[0].url.replace(/output-.+$/, 'record.json'))).status, 404)
  assert.equal((await fetch(server.url + '/local/history-media/image/..%2f..%2fetc/passwd')).status, 404)

  // 部分素材缺失时可重试补齐，并保持同一条记录。
  const partial = await archive.save({
    source: 'video', key: 'vid-1', createdAt, prompt: '海浪',
    assets: [
      { kind: 'video', ext: 'mp4', bytes: new Uint8Array([1, 2, 3]) },
      { kind: 'image', ext: 'png', url: '/generated/missing.png' },
    ],
  })
  assert.equal(partial.missing, 1)
  assert.equal(partial.files.length, 1)
  const complete = await archive.save({
    source: 'video', key: 'vid-1', createdAt, prompt: '海浪',
    assets: [
      { kind: 'video', ext: 'mp4', bytes: new Uint8Array([1, 2, 3]) },
      { kind: 'image', ext: 'png', bytes: new Uint8Array([4, 5, 6]) },
    ],
  })
  assert.equal(complete.id, partial.id)
  assert.equal(complete.missing, 0)
  assert.equal(complete.files.length, 2)

  // 类型隔离：图片列表中不应出现视频。
  const onlyImages = (await archive.list()).filter((item) => item.source === 'image')
  assert.deepEqual(onlyImages.map((item) => item.key), ['img-1'])

  // 旧版扁平分组目录（含 project-*）保持可读、可访问媒体。
  const legacyId = '2025-01-02-999999999999999999999999'
  const legacyGroup = 'project-111111111111111111111111'
  const legacyDir = path.join(root, legacyGroup, legacyId)
  fs.mkdirSync(legacyDir, { recursive: true })
  fs.writeFileSync(path.join(legacyDir, 'output-01.png'), Buffer.from([1, 2, 3]))
  fs.writeFileSync(path.join(legacyDir, 'record.json'), JSON.stringify({
    version: 1, id: legacyId, source: 'image', createdAt: new Date(2025, 0, 2).getTime(),
    prompt: '旧版作品', missing: 0,
    files: [{ index: 0, name: 'output-01.png', kind: 'image', size: 3 }],
  }))
  const legacy = (await createHistory(root, () => server.url).list()).find((item) => item.id === legacyId)
  assert.ok(legacy)
  assert.equal(legacy.dir, `${legacyGroup}/${legacyId}`)
  assert.equal((await fetch(server.url + legacy.files[0].url)).status, 200)

  console.log('✓ 本机作品分层持久化、类型隔离、并发去重、重试、媒体 Range 与旧目录兼容')
} finally {
  await server?.close()
  fs.rmSync(dir, { recursive: true, force: true })
}
