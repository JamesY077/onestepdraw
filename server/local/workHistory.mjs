// 每个作品独立写入，完成后才发布记录和素材。安装或编译程序无需读取这里。
import path from 'node:path'
import { createHash } from 'node:crypto'
import { constants, createWriteStream } from 'node:fs'
import * as fs from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'

const sources = new Set(['image', 'video', 'voice', 'model3d', 'agent'])
const sourcePattern = /^(image|video|voice|model3d|agent)$/
const legacyProjectPattern = /^project-[a-f0-9]{24}$/
const workDirPattern = /^\d{4}-\d{2}-\d{2}-[a-f0-9]{24}$/
const fileNamePattern = /^output-\d+\.[a-z0-9]{1,5}$/
const mimeExt = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
  'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mp4': 'm4a',
  'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/aac': 'aac',
  'model/gltf-binary': 'glb', 'model/gltf+json': 'gltf',
}
const extensions = new Set([...Object.values(mimeExt), 'bvh', 'fbx', 'npz', 'ply', 'obj', 'bin', 'pcm'])
const safeText = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : ''
const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 24)

function dateParts(timestamp) {
  const date = new Date(timestamp)
  const year = String(date.getFullYear())
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return { year, month, day, date: `${year}-${month}-${day}` }
}

async function directories(dir) {
  try {
    return (await fs.readdir(dir, { withFileTypes: true })).filter((item) => item.isDirectory() && !item.name.startsWith('.'))
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

const segments = (relative) => relative.split('/')

export function createHistory(root, getOrigin, { localFiles = false } = {}) {
  const pending = new Map()

  async function existsRecord(relativeDir) {
    try {
      await fs.access(path.join(root, ...segments(relativeDir), 'record.json'))
      return true
    } catch (error) {
      if (error.code === 'ENOENT') return false
      throw error
    }
  }

  async function readRecord(relativeDir) {
    const record = JSON.parse(await fs.readFile(path.join(root, ...segments(relativeDir), 'record.json'), 'utf8'))
    if (!record || typeof record !== 'object' || typeof record.id !== 'string' || !sources.has(record.source) || !Array.isArray(record.files)) {
      throw new TypeError('作品记录格式无效')
    }
    const files = []
    for (const file of record.files) {
      if (!file || typeof file.name !== 'string' || !fileNamePattern.test(file.name)) continue
      files.push({
        index: Number.isFinite(file.index) ? file.index : files.length,
        name: file.name,
        kind: ['image', 'video', 'audio'].includes(file.kind) ? file.kind : 'file',
        size: Number.isFinite(file.size) ? file.size : 0,
        url: '/local/history-media/' + relativeDir + '/' + file.name,
      })
    }
    files.sort((a, b) => a.index - b.index)
    return { ...record, dir: relativeDir, files }
  }

  async function download(asset) {
    if (asset.bytes instanceof Uint8Array) return new Response(asset.bytes, { headers: { 'Content-Type': asset.mime || 'application/octet-stream' } })
    const origin = getOrigin()
    let url = new URL(asset.url, origin)
    const signal = AbortSignal.timeout(300_000)
    for (let hop = 0; hop <= 5; hop++) {
      const localMedia = url.origin === origin && /^\/(generated|v2fun-assets|ai-image-assets)\//.test(url.pathname)
      if (!localMedia && url.protocol !== 'https:') throw new Error('素材地址不受支持')
      if (url.username || url.password) throw new Error('素材地址不受支持')
      const response = await fetch(url, { signal, redirect: 'manual', credentials: 'omit' })
      if (response.status >= 300 && response.status < 400 && response.headers.has('location')) {
        await response.body?.cancel()
        url = new URL(response.headers.get('location'), url)
        continue
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel()
        throw new Error('素材下载失败')
      }
      return response
    }
    throw new Error('素材地址重定向过多')
  }

  async function saveAsset(staging, asset, index) {
    const response = localFiles ? null : await download(asset)
    const mime = (response?.headers.get('content-type') || '').split(';')[0].toLowerCase()
    if (mime === 'text/html') {
      await response?.body?.cancel()
      throw new Error('素材地址返回了网页')
    }
    const suffix = String(asset.ext || '').toLowerCase().replace(/^\./, '')
    const urlSuffix = typeof asset.url === 'string' ? path.extname(URL.parse(asset.url, 'https://localhost')?.pathname || '').slice(1).toLowerCase() : ''
    const ext = mimeExt[mime] || (extensions.has(urlSuffix) ? urlSuffix : extensions.has(suffix) ? suffix : 'bin')
    const name = 'output-' + String(index + 1).padStart(2, '0') + '.' + ext
    const target = path.join(staging, name)
    if (localFiles) {
      await fs.copyFile(asset.file, target, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL)
      await fs.chmod(target, 0o600)
    } else {
      await pipeline(response.body, createWriteStream(target, { flags: 'wx', mode: 0o600 }))
    }
    const size = (await fs.stat(target)).size
    if (!size) throw new Error('素材为空')
    return { index, name, kind: ['image', 'video', 'audio'].includes(asset.kind) ? asset.kind : 'file', size }
  }

  async function write(relativeDir, id, input) {
    const target = path.join(root, ...segments(relativeDir))
    const parent = path.dirname(target)
    await fs.mkdir(parent, { recursive: true, mode: 0o700 })
    let previous
    try { previous = await readRecord(relativeDir) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    if (previous && !previous.missing) return previous

    const staging = await fs.mkdtemp(path.join(parent, '.saving-'))
    try {
      const files = previous?.files.map(({ url, ...file }) => file) || []
      const saved = []
      for (const [index, asset] of input.assets.entries()) {
        if (files.some((file) => file.index === index)) continue
        try {
          saved.push(await saveAsset(staging, asset, index))
        } catch {
          // 同一批中已经下载成功的素材仍可发布，重试时只补缺失项。
        }
      }
      if (!saved.length && !previous) throw new Error('未能保存素材')
      if (!saved.length) return previous
      files.push(...saved)
      files.sort((a, b) => a.index - b.index)
      const record = {
        version: 1, id, key: safeText(input.key, 240), source: input.source, createdAt: input.createdAt,
        prompt: safeText(input.prompt, 100_000), model: safeText(input.model, 240),
        title: safeText(input.title, 200), variant: safeText(input.variant, 60),
        project: safeText(input.project, 300), projectId: safeText(input.projectId, 240),
        aspectRatio: safeText(input.aspectRatio, 20), resolution: safeText(input.resolution, 30),
        duration: Number.isFinite(input.duration) ? input.duration : undefined,
        missing: input.assets.length - files.length, files,
      }
      await fs.writeFile(path.join(staging, 'record.json'), JSON.stringify(record, null, 2), { mode: 0o600 })
      if (previous) {
        for (const file of saved) await fs.rename(path.join(staging, file.name), path.join(target, file.name))
        await fs.rename(path.join(staging, 'record.json'), path.join(target, 'record.json'))
      } else {
        // 仅发布完整写入的文件，失败的下载可能留下半截临时文件。
        const names = new Set(['record.json', ...saved.map((item) => item.name)])
        for (const name of await fs.readdir(staging)) {
          if (!names.has(name)) await fs.unlink(path.join(staging, name))
        }
        try { await fs.rename(staging, target) }
        catch (error) { if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error }
      }
      return await readRecord(relativeDir)
    } finally {
      await fs.rm(staging, { recursive: true, force: true })
    }
  }

  return {
    root,
    save(input) {
      if (!sources.has(input?.source) || typeof input.key !== 'string' || !input.key ||
          !Number.isFinite(input.createdAt) || !Array.isArray(input.assets) || !input.assets.length) {
        throw new Error('作品记录无效')
      }
      const parts = dateParts(input.createdAt)
      const keyHash = digest(input.source + '/' + input.key)
      const id = parts.date + '-' + keyHash
      const newDir = `${input.source}/${parts.year}/${parts.month}/${parts.day}/${id}`
      // 兼容旧版扁平目录：旧版按 UTC 日期生成 id，并把关联项目放在 project-* 顶层目录。
      const legacyDate = new Date(input.createdAt).toISOString().slice(0, 10)
      const legacyId = legacyDate + '-' + keyHash
      const legacyGroup = input.projectId ? 'project-' + digest(String(input.projectId)) : input.source
      const legacyDir = `${legacyGroup}/${legacyId}`
      const pendingKey = `${input.source}/${id}`
      if (!pending.has(pendingKey)) {
        pending.set(pendingKey, (async () => {
          let relativeDir = newDir
          if (!(await existsRecord(newDir)) && (await existsRecord(legacyDir))) relativeDir = legacyDir
          // 旧记录沿用旧 id 与位置，避免同一条作品在升级后出现两份。
          return write(relativeDir, relativeDir === legacyDir ? legacyId : id, input)
        })().finally(() => pending.delete(pendingKey)))
      }
      return pending.get(pendingKey)
    },
    async list() {
      const records = []
      const seen = new Set()
      async function scan(relativeDir, depth) {
        if (depth > 4) return
        const base = relativeDir ? path.join(root, ...segments(relativeDir)) : root
        for (const item of await directories(base)) {
          if (item.name.startsWith('.')) continue
          if (!relativeDir && !sources.has(item.name) && !legacyProjectPattern.test(item.name)) continue
          const next = relativeDir ? `${relativeDir}/${item.name}` : item.name
          if (workDirPattern.test(item.name)) {
            try {
              const record = await readRecord(next)
              if (!seen.has(record.id)) {
                seen.add(record.id)
                records.push(record)
              }
            } catch (error) { if (error.code !== 'ENOENT' && !(error instanceof SyntaxError || error instanceof TypeError)) throw error }
            continue
          }
          await scan(next, depth + 1)
        }
      }
      await scan('', 0)
      return records.sort((a, b) => b.createdAt - a.createdAt)
    },
    get busy() { return pending.size > 0 },
    drain() { return Promise.allSettled(pending.values()) },
  }
}

/** 已落盘的 CLI 和成片产物从调用方指定的文件读取，桌面 IPC 无法传入本机路径。 */
export async function archiveLocalOutputs(input, options = {}) {
  const root = typeof options?.root === 'string' && options.root.trim()
    ? path.resolve(options.root)
    : process.env.STEPFRAME_HISTORY_DIR
  if (!root) return
  const history = createHistory(root, undefined, { localFiles: true })
  try {
    const record = await history.save(input)
    if (record.missing) console.warn('[stepframe] 部分作品尚未归档，原始文件保存在生成目录。')
  } catch {
    console.warn('[stepframe] 本机作品归档失败，原始生成文件仍保存在生成目录。')
  }
}

export const historySources = [...sources]
export { sourcePattern, legacyProjectPattern, workDirPattern }
