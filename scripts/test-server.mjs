import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { sendFile } from '../server/local/server.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-range-'))
const file = path.join(dir, 'sample.mp4')
const body = Buffer.from(Array.from({ length: 1000 }, (_, index) => index % 256))
fs.writeFileSync(file, body)

/** 伪 res：记录状态/头，并把流收集成 Buffer。 */
function makeRes(range) {
  const chunks = []
  const res = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(Buffer.from(chunk))
      callback()
    },
  })
  res.statusCode = 0
  res.headers = null
  res.req = { headers: range ? { range } : {} }
  res.writeHead = (status, headers) => {
    res.statusCode = status
    res.headers = headers
    return res
  }
  res.body = () => Buffer.concat(chunks)
  return res
}

async function request(range) {
  const res = makeRes(range)
  sendFile(res, file)
  await new Promise((resolve) => res.on('finish', resolve))
  return res
}

try {
  const full = await request()
  assert.equal(full.statusCode, 200)
  assert.equal(full.headers['Accept-Ranges'], 'bytes')
  assert.equal(full.headers['Content-Length'], 1000)
  assert.equal(full.body().length, 1000)

  const middle = await request('bytes=100-199')
  assert.equal(middle.statusCode, 206, 'Range 请求必须返回 206')
  assert.equal(middle.headers['Content-Range'], 'bytes 100-199/1000')
  assert.equal(middle.headers['Content-Length'], 100)
  assert.deepEqual(middle.body(), body.subarray(100, 200))

  const open = await request('bytes=900-')
  assert.equal(open.statusCode, 206)
  assert.equal(open.headers['Content-Range'], 'bytes 900-999/1000')
  assert.deepEqual(open.body(), body.subarray(900))

  const tail = await request('bytes=-64')
  assert.equal(tail.statusCode, 206)
  assert.equal(tail.headers['Content-Range'], 'bytes 936-999/1000')
  assert.deepEqual(tail.body(), body.subarray(936))

  const invalid = await request('bytes=2000-')
  assert.equal(invalid.statusCode, 416, '越界 Range 必须返回 416')
  assert.equal(invalid.headers['Content-Range'], 'bytes */1000')

  console.log('✓ 静态文件 Range：200 / 206 单区间 / 开放区间 / 末尾区间 / 416 全部通过')
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
