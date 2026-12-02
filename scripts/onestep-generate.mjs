#!/usr/bin/env node
/**
 * 步帧资源生成 CLI —— 给本机 Agent 调用。
 *
 * 用法：
 *   node scripts/onestep-generate.mjs image --prompt "画面描述" [--ratio 16:9]
 *   node scripts/onestep-generate.mjs video --prompt "镜头描述" [--ratio 16:9] [--resolution 768P] [--duration 5]
 *
 * 依赖环境变量：
 *   AIPING_API_KEY    必填（仅创作模式由本地服务注入）
 *   AIPING_BASE_URL   可选，默认 https://aiping.cn/api/v1
 *   ONESTEP_ALLOW_GENERATION=0 时直接退出，供普通对话 fail-closed
 *
 * 生成结果保存到项目根目录的 generated/，并在 stdout 打印 Markdown 可用的
 * /generated/... 链接（本地服务会托管这个目录）。
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const outputDir = path.join(projectRoot, 'generated')

const API_BASE = (process.env.AIPING_BASE_URL || 'https://aiping.cn/api/v1').replace(/\/+$/, '')
const API_KEY = process.env.AIPING_API_KEY || process.env.AIPING_KEY || ''

const IMAGE_MODEL = process.env.ONESTEP_IMAGE_MODEL || 'Doubao-Seedream-5.0-lite'
const VIDEO_MODEL = process.env.ONESTEP_VIDEO_MODEL || 'MiniMax-H3'
const SPEECH_MODEL = process.env.ONESTEP_SPEECH_MODEL || 'MiniMax-Speech-2.8-hd'

/** 旁白音色：按 tone 给 2-3 个候选，最终取第一个；也可用 --voice 指定。 */
const NARRATION_VOICES = {
  narration: ['Chinese (Mandarin)_Gentleman', 'Chinese (Mandarin)_Male_Announcer', 'Chinese (Mandarin)_News_Anchor'],
  commercial: ['Chinese (Mandarin)_Reliable_Executive', 'Chinese (Mandarin)_Sweet_Lady', 'Chinese (Mandarin)_Crisp_Girl'],
  gentle: ['Chinese (Mandarin)_Warm_Girl', 'Chinese (Mandarin)_Gentle_Youth', 'Chinese (Mandarin)_Warm_Bestie'],
  bright: ['Chinese (Mandarin)_Crisp_Girl', 'Chinese (Mandarin)_Sweet_Lady', 'Chinese (Mandarin)_Straightforward_Boy'],
  news: ['Chinese (Mandarin)_News_Anchor', 'Chinese (Mandarin)_Male_Announcer', 'Chinese (Mandarin)_Reliable_Executive'],
}

const IMAGE_SIZES = {
  '21:9': '3136x1344',
  '16:9': '2848x1600',
  '3:2': '2496x1664',
  '4:3': '2304x1728',
  '1:1': '2048x2048',
  '3:4': '1728x2304',
  '2:3': '1664x2496',
  '9:16': '1600x2848',
}

const VIDEO_RATIOS = ['16:9', '9:16', '1:1']

function parseArgs(argv) {
  const [kind, ...rest] = argv
  const options = {}
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const value = rest[index + 1]
    if (value === undefined || value.startsWith('--')) {
      options[key] = 'true'
      continue
    }
    options[key] = value
    index += 1
  }
  return { kind, options }
}

function fail(message) {
  console.error(`错误：${message}`)
  process.exit(1)
}

async function api(pathname, { method = 'GET', body, timeoutMs = 180_000 } = {}) {
  let response
  try {
    response = await fetch(`${API_BASE}${pathname}`, {
      method,
      headers: {
        Authorization: `Bearer ${API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    fail(`连接 AIPing 失败：${error?.message || error}`)
  }

  const raw = await response.text()
  let data = {}
  try {
    data = raw ? JSON.parse(raw) : {}
  } catch {
    data = { raw }
  }

  if (!response.ok) {
    const detail =
      data?.error?.message ||
      data?.message ||
      data?.msg ||
      data?.detail ||
      raw.slice(0, 300) ||
      response.statusText
    fail(`AIPing 请求失败（${response.status}）：${detail}`)
  }

  return data
}

function timestamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

function extensionOf(url, fallback) {
  try {
    const extension = path.extname(new URL(url).pathname).toLowerCase()
    if (extension) return extension
  } catch {
    // data: URL 或非法 URL 时用兜底扩展名。
  }
  return fallback
}

async function saveBuffer(buffer, filename, fallback) {
  await fs.mkdir(outputDir, { recursive: true })
  const filePath = path.join(outputDir, filename)
  await fs.writeFile(filePath, buffer)
  return {
    absolutePath: filePath,
    relativePath: `/generated/${path.basename(filePath)}`,
    extension: path.extname(filePath).slice(1) || fallback,
  }
}

async function saveRemote(url, filenamePrefix, fallbackExtension) {
  if (url.startsWith('data:')) {
    const base64 = url.split(',')[1] || ''
    const buffer = Buffer.from(base64, 'base64')
    return saveBuffer(buffer, `${filenamePrefix}.${fallbackExtension}`, fallbackExtension)
  }

  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`下载生成结果失败（${response.status}）。`)
  const buffer = Buffer.from(await response.arrayBuffer())
  const extension = extensionOf(url, fallbackExtension).replace('.', '')
  return saveBuffer(buffer, `${filenamePrefix}.${extension}`, extension)
}

async function generateImage(options) {
  const prompt = String(options.prompt || '').trim()
  if (!prompt) fail('image 需要 --prompt 参数。')

  const ratio = IMAGE_SIZES[options.ratio] ? options.ratio : options.size && IMAGE_SIZES[options.size] ? options.size : '16:9'
  const data = await api('/images/generations', {
    method: 'POST',
    body: {
      model: IMAGE_MODEL,
      prompt,
      size: IMAGE_SIZES[ratio],
      output_format: 'png',
      watermark: false,
      sequential_image_generation: 'disabled',
    },
  })

  const urls = (Array.isArray(data?.data) ? data.data : [])
    .map((item) => (item?.url ? item.url : item?.b64_json ? `data:image/png;base64,${item.b64_json}` : ''))
    .filter(Boolean)

  if (!urls.length) fail('图片生成成功，但没有返回图片地址。')

  const files = []
  for (let index = 0; index < urls.length; index += 1) {
    const file = await saveRemote(urls[index], `${timestamp()}-image-${index + 1}`, 'png')
    files.push(file)
  }

  console.log(`图片生成完成（${IMAGE_MODEL}，${ratio}）。`)
  files.forEach((file, index) => {
    console.log(`图片 ${index + 1}：${file.absolutePath}`)
    console.log(`Markdown：![结果 ${index + 1}](${file.relativePath})`)
  })
}

function readTaskId(data) {
  const task = data?.task || data?.data?.task || data?.data || data
  return String(task?.task_id || task?.id || '')
}

function readVideoStatus(data) {
  const task = data?.task || data?.data?.task || data?.data || data
  return {
    status: String(task?.status || task?.state || 'pending').toLowerCase(),
    videoUrl:
      task?.content?.url || task?.content?.video_url || task?.video_url || task?.url || '',
    coverUrl: task?.content?.cover_url || task?.cover_url || task?.thumbnail || '',
    error: task?.error?.message || task?.error || task?.err_msg || '',
  }
}

async function generateVideo(options) {
  const prompt = String(options.prompt || '').trim()
  if (!prompt) fail('video 需要 --prompt 参数。')

  const ratio = VIDEO_RATIOS.includes(options.ratio) ? options.ratio : '16:9'
  const resolution = String(options.resolution || '').toUpperCase() === '2K' ? '2K' : '768P'
  const duration = Math.min(15, Math.max(4, Math.round(Number(options.duration) || 5)))

  const created = await api('/multimodal/minimax/videos/video_generation', {
    method: 'POST',
    body: {
      model: VIDEO_MODEL,
      content: [{ type: 'text', text: prompt }],
      resolution,
      duration,
      ratio,
    },
  })

  const taskId = readTaskId(created)
  if (!taskId) fail('视频任务创建成功，但没有返回任务 ID。')

  console.log(`视频任务已创建（${VIDEO_MODEL}，${ratio}，${resolution}，${duration}s）。`)
  console.log(`task_id：${taskId}`)
  console.log('开始等待生成结果，通常需要 1–5 分钟…')

  const deadline = Date.now() + 20 * 60 * 1000
  let last = { status: 'pending', videoUrl: '', coverUrl: '', error: '' }

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    const data = await api(
      `/multimodal/minimax/videos/query/video_generation/${encodeURIComponent(taskId)}`,
      { timeoutMs: 60_000 },
    )
    last = readVideoStatus(data)

    if (['completed', 'succeed', 'succeeded', 'success', 'done'].includes(last.status)) break
    if (['failed', 'error', 'cancelled', 'expired'].includes(last.status)) {
      fail(last.error || `视频生成失败（task: ${taskId}）。`)
    }
  }

  if (!last.videoUrl) {
    fail(`等待超时，视频仍在生成（task: ${taskId}）。可以稍后用同一 task_id 查询。`)
  }

  const video = await saveRemote(last.videoUrl, `${timestamp()}-video`, 'mp4')
  let cover = null
  if (last.coverUrl) {
    try {
      cover = await saveRemote(last.coverUrl, `${timestamp()}-video-cover`, 'png')
    } catch {
      cover = null
    }
  }

  console.log('视频生成完成。')
  console.log(`视频：${video.absolutePath}`)
  if (cover) console.log(`封面：${cover.absolutePath}`)
  if (cover) console.log(`Markdown：![视频封面](${cover.relativePath})`)
  console.log(`播放链接：[点击播放视频](${video.relativePath})`)
  console.log(`Video URL：${video.relativePath}`)
}

async function generateVoice(options) {
  const text = String(options.text || options.prompt || '').trim()
  if (!text) fail('voice 需要 --text 参数。')
  if (text.length > 10000) fail('旁白文本超过 1 万字，请按段落拆分后再生成。')

  const cjk = /[\u3400-\u9fff]/.test(text)
  const tone = String(options.tone || 'narration')
  const pool = NARRATION_VOICES[tone] || NARRATION_VOICES.narration
  const voiceId = String(options.voice || options.voiceId || '').trim() || (cjk ? pool[0] : 'English_Graceful_Lady')
  const speed = Math.max(0.5, Math.min(2, Number(options.speed) || 1))
  const emotion = ['happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised', 'calm'].includes(String(options.emotion))
    ? String(options.emotion)
    : ''

  const voiceSetting = { voice_id: voiceId, speed, vol: 1, pitch: 0 }
  if (emotion) voiceSetting.emotion = emotion

  const data = await api('/audio/speech', {
    method: 'POST',
    timeoutMs: 300_000,
    body: {
      model: SPEECH_MODEL,
      text,
      stream: false,
      voice_setting: voiceSetting,
      audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
      text_normalization: true,
    },
  })

  const base = data?.base_resp
  if (base && typeof base.status_code === 'number' && base.status_code !== 0) {
    fail(base.status_msg || `语音合成失败（${base.status_code}）。`)
  }
  const hex = String(data?.data?.audio || '').trim()
  if (!hex || !/^[0-9a-fA-F]+$/.test(hex)) fail('语音合成没有返回音频数据，请稍后重试。')

  const file = await saveBuffer(Buffer.from(hex, 'hex'), `${timestamp()}-voiceover.mp3`, 'mp3')
  const seconds = Math.max(1, Math.round((Number(data?.extra_info?.audio_length) || 0) / 1000))
  console.log(`旁白生成完成（${SPEECH_MODEL}，音色 ${voiceId}，约 ${seconds} 秒）。`)
  console.log(`音频：${file.absolutePath}`)
  console.log(`Markdown：[旁白音频](${file.relativePath})`)
  console.log(`Audio Path：${file.absolutePath}`)
}

async function main() {
  const { kind, options } = parseArgs(process.argv.slice(2))
  const allowGeneration = process.env.ONESTEP_ALLOW_GENERATION !== '0'
  // 旁白合成是用户逐次确认后才调用的付费能力，动画模式单独放行；图片/视频仍受总开关约束。
  const allowVoice = allowGeneration || process.env.ONESTEP_ALLOW_VOICE === '1'
  if (kind !== 'voice' && !allowGeneration) {
    fail('当前是普通对话，素材生成已禁用。请先在界面确认切换到创作模式。')
  }
  if (kind === 'voice' && !allowVoice) {
    fail('当前模式未允许生成旁白，请先在对话里确认。')
  }
  if (!API_KEY) {
    fail('缺少 AIPING_API_KEY。请在步帧页面登录后，由本地服务注入，或手动 export AIPING_API_KEY=sk-...')
  }

  if (kind === 'voice') {
    await generateVoice(options)
    return
  }
  if (kind === 'image') {
    await generateImage(options)
    return
  }
  if (kind === 'video') {
    await generateVideo(options)
    return
  }

  console.log('用法：')
  console.log('  node scripts/onestep-generate.mjs image --prompt "画面描述" [--ratio 16:9]')
  console.log('  node scripts/onestep-generate.mjs video --prompt "镜头描述" [--ratio 16:9] [--resolution 768P] [--duration 5]')
  console.log('  node scripts/onestep-generate.mjs voice --text "旁白全文" [--tone narration|commercial|gentle|bright|news] [--voice 音色ID] [--speed 1]')
  if (kind) process.exit(1)
}

main().catch((error) => fail(error?.message || String(error)))
