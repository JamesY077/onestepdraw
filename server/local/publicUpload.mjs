/**
 * 公网图片上传（腾讯云 COS）
 * ------------------------------------------------------------------
 * 用途：部分上游模型（如 MiniMax-H3 多图参考、Seedance 2 系列）在请求体过大时
 *       会 413 / 503，需要先把本地图片换成公网 HTTPS URL。
 *
 * 约定（本项目专用，不与服务器上其他项目混用）：
 * - 存储桶：art-agent-1314455608（可用 ONESTEP_COS_BUCKET 覆盖）
 * - 地域：ap-beijing
 * - 目录前缀：artagent/image/（可用 ONESTEP_COS_PREFIX 覆盖）
 * - 公网域名：artagent.nextmak.cn 目前只解析到应用服务器、没有 HTTPS 证书，
 *   所以默认直接使用 COS 源站域名；配置好 CDN 后把 ONESTEP_COS_PUBLIC_BASE 指向它即可。
 *
 * 密钥只存在本机（环境变量或数据目录下的 cos.json），不会打进前端产物。
 * 上传时按对象设置 public-read ACL，保证上游能匿名抓取。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const DEFAULTS = {
  bucket: 'art-agent-1314455608',
  region: 'ap-beijing',
  prefix: 'artagent/image',
  publicBase: '',
}

const MAX_IMAGE_BYTES = 20 * 1024 * 1024

function readConfigFile(dataDir) {
  if (!dataDir) return {}
  try {
    const file = path.join(dataDir, 'cos.json')
    if (!fs.existsSync(file)) return {}
    return JSON.parse(fs.readFileSync(file, 'utf8')) || {}
  } catch {
    return {}
  }
}

export function loadCosConfig(dataDir) {
  const file = readConfigFile(dataDir)
  const bucket = process.env.ONESTEP_COS_BUCKET || file.bucket || DEFAULTS.bucket
  const region = process.env.ONESTEP_COS_REGION || file.region || DEFAULTS.region
  const prefix = (process.env.ONESTEP_COS_PREFIX || file.prefix || DEFAULTS.prefix).replace(/^\/+|\/+$/g, '')
  const origin = process.env.ONESTEP_COS_PUBLIC_BASE || file.publicBase || DEFAULTS.publicBase
  return {
    secretId: process.env.ONESTEP_COS_SECRET_ID || file.secretId || '',
    secretKey: process.env.ONESTEP_COS_SECRET_KEY || file.secretKey || '',
    bucket,
    region,
    prefix,
    publicBase: (origin || `https://${bucket}.cos.${region}.myqcloud.com`).replace(/\/+$/, ''),
  }
}

function hmacSha1(key, value) {
  return crypto.createHmac('sha1', key).update(value, 'utf8').digest('hex')
}

function sha1(value) {
  return crypto.createHash('sha1').update(value, 'utf8').digest('hex')
}

function encodePath(key) {
  return key.split('/').map((part) => encodeURIComponent(part)).join('/')
}

/** 腾讯云 COS 签名 v5；只为 PUT 对象这一种请求实现，避免引入额外依赖。 */
export function buildCosAuthorization(config, key, extraHeaders = {}) {
  const now = Math.floor(Date.now() / 1000)
  const keyTime = `${now - 60};${now + 3600}`
  const signKey = hmacSha1(config.secretKey, keyTime)
  const pathname = `/${encodePath(key)}`

  const headers = {
    host: `${config.bucket}.cos.${config.region}.myqcloud.com`,
    ...extraHeaders,
  }
  const headerEntries = Object.entries(headers)
    .map(([name, value]) => [name.toLowerCase(), String(value)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const headerString = headerEntries
    .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
    .join('&')
  const headerList = headerEntries.map(([name]) => name).join(';')

  const httpString = `put\n${pathname}\n\n${headerString}\n`
  const stringToSign = `sha1\n${keyTime}\n${sha1(httpString)}\n`
  const signature = hmacSha1(signKey, stringToSign)

  return {
    authorization: [
      'q-sign-algorithm=sha1',
      `q-ak=${config.secretId}`,
      `q-sign-time=${keyTime}`,
      `q-key-time=${keyTime}`,
      `q-header-list=${headerList}`,
      'q-url-param-list=',
      `q-signature=${signature}`,
    ].join('&'),
    host: headers.host,
    pathname,
  }
}

function parseDataUri(value) {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(String(value || ''))
  if (!match) return null
  const mime = match[1] || 'image/png'
  const isBase64 = !!match[2]
  const payload = match[3] || ''
  const buffer = isBase64
    ? Buffer.from(payload, 'base64')
    : Buffer.from(decodeURIComponent(payload), 'utf8')
  return { mime, buffer }
}

function extensionFor(mime) {
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg'
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('gif')) return 'gif'
  if (mime.includes('svg')) return 'svg'
  return 'png'
}

export async function uploadImageToCos(dataDir, dataUri) {
  const config = loadCosConfig(dataDir)
  if (!config.secretId || !config.secretKey) {
    const error = new Error('未配置 COS 密钥（ONESTEP_COS_SECRET_ID / ONESTEP_COS_SECRET_KEY 或数据目录下的 cos.json）。')
    error.code = 'COS_NOT_CONFIGURED'
    throw error
  }

  const parsed = parseDataUri(dataUri)
  if (!parsed) {
    const error = new Error('图片必须是 dataURI（data:image/...;base64,...）。')
    error.code = 'COS_BAD_INPUT'
    throw error
  }
  if (parsed.buffer.length > MAX_IMAGE_BYTES) {
    const error = new Error(`单张图片不能超过 ${Math.round(MAX_IMAGE_BYTES / 1024 / 1024)}MB。`)
    error.code = 'COS_TOO_LARGE'
    throw error
  }

  const digest = crypto.createHash('sha1').update(parsed.buffer).digest('hex').slice(0, 16)
  const key = `${config.prefix}/${Date.now()}-${digest}.${extensionFor(parsed.mime)}`
  const signed = buildCosAuthorization(config, key, {
    'content-type': parsed.mime,
    'x-cos-acl': 'public-read',
  })

  const response = await fetch(`https://${signed.host}${signed.pathname}`, {
    method: 'PUT',
    headers: {
      Authorization: signed.authorization,
      'Content-Type': parsed.mime,
      'x-cos-acl': 'public-read',
      'Content-Length': String(parsed.buffer.length),
    },
    body: parsed.buffer,
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    const error = new Error(`COS 上传失败（${response.status}）：${detail.slice(0, 200)}`)
    error.code = 'COS_UPLOAD_FAILED'
    throw error
  }

  return {
    url: `${config.publicBase}/${encodePath(key)}`,
    key,
    bytes: parsed.buffer.length,
    bucket: config.bucket,
    region: config.region,
  }
}

function readJsonBody(req, limit = MAX_IMAGE_BYTES * 1.4) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new Error('请求体过大。'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('error', reject)
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : {})
      } catch (error) {
        reject(error)
      }
    })
  })
}

/** 挂到本地服务：POST /local/upload/image  { image: dataURI } -> { url, key } */
export function createPublicUploadService({ dataDir, sendJson }) {
  return {
    async handle(req, res) {
      if ((req.url || '').startsWith('/local/upload/image')) {
        if (req.method !== 'POST') {
          res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end('Method Not Allowed')
          return
        }
        try {
          const body = await readJsonBody(req)
          const result = await uploadImageToCos(dataDir, body?.image)
          sendJson(res, 200, result)
        } catch (error) {
          const status = error?.code === 'COS_NOT_CONFIGURED' ? 503 : error?.code === 'COS_BAD_INPUT' ? 400 : 502
          sendJson(res, status, { error: String(error?.message || error), code: error?.code || 'COS_UPLOAD_FAILED' })
        }
        return
      }
      sendJson(res, 404, { error: 'Not Found' })
    },
  }
}
