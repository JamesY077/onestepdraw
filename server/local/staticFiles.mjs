import { open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

export const MIME_TYPES = {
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

/** 视频和音频拖动依赖单区间请求。首字节、开放区间、后缀区间都按闭区间计算。 */
function byteRange(value, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim())
  if (!match || !size || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return start <= end ? { start, end } : null
}

/** 同一文件句柄用于读取长度和传输。仅 SPA 路由允许缺失文件交由调用方回退。 */
export async function sendFile(res, filePath, statusCode = 200, {
  cacheControl = 'no-store', contentType, optional = false, generatedRoot,
} = {}) {
  let handle
  try {
    if (generatedRoot) {
      // 网关凭据和知识库配置与生成素材共用数据目录，禁止静态路由直接读取。
      const root = await realpath(generatedRoot).catch(() => '')
      if (!root) {
        if (optional) return false
        res.writeHead(404)
        res.end()
        return true
      }
      const target = await realpath(filePath).catch(() => '')
      if (!target) {
        if (optional) return false
        res.writeHead(404)
        res.end()
        return true
      }
      const relative = path.relative(root, target)
      const top = relative.split(path.sep)[0].toLowerCase()
      if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`) ||
          ['gateway', 'knowledge', 'updates', 'agent-settings.json', 'creation-flow.json'].includes(top)) {
        res.writeHead(404)
        res.end()
        return true
      }
      filePath = target
    }
    handle = await open(filePath, 'r')
    const stat = await handle.stat()
    if (!stat.isFile()) {
      if (optional) return false
      res.writeHead(404)
      res.end()
      return true
    }
    const headers = {
      'Content-Type': contentType || MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
      'Content-Length': stat.size,
    }
    const head = res.req?.method === 'HEAD'
    const raw = !head && statusCode === 200 && res.req?.headers?.range
    const range = raw ? byteRange(raw, stat.size) : undefined
    if (range === null) {
      res.writeHead(416, { ...headers, 'Content-Length': 0, 'Content-Range': 'bytes */' + stat.size })
      res.end()
      return true
    }
    if (range) {
      headers['Content-Length'] = range.end - range.start + 1
      headers['Content-Range'] = 'bytes ' + range.start + '-' + range.end + '/' + stat.size
    }
    res.writeHead(range ? 206 : statusCode, headers)
    if (head || !stat.size) res.end()
    else await pipeline(handle.createReadStream(range), res)
  } catch (error) {
    if (res.headersSent || res.destroyed) {
      // 拖动播放头时浏览器会主动取消旧请求，pipeline 同时关闭文件流。
      res.destroy()
    } else {
      const missing = ['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)
      if (optional && missing) return false
      res.writeHead(missing ? 404 : 500)
      res.end()
    }
  } finally {
    await handle?.close()
  }
  return true
}
