#!/usr/bin/env node
/**
 * 步帧资源生成 CLI —— 给本机 Agent 调用。
 *
 * 用法：
 *   node scripts/onestep-generate.mjs image --prompt "画面描述" [--ratio 16:9]
 *   node scripts/onestep-generate.mjs video --prompt "镜头描述" [--ratio adaptive|16:9] [--resolution 1080P] [--duration 5]
 *   node scripts/onestep-generate.mjs video --model HappyWan --prompt "镜头描述" [--ratio 16:9|adaptive] [--resolution 1080P] [--duration 5|-1 智能时长] [--audio true] [--reference_task_type auto|reference|edit|extend] [--first_frame 图] [--last_frame 图] [--reference_image 图] [--reference_video 视频] [--reference_audio 音频]
 *   node scripts/onestep-generate.mjs video --model HappyWan-Prime ...（参数与 HappyWan 相同）
 *   node scripts/onestep-generate.mjs video --model MiniMax-H3 --prompt "镜头描述" [--ratio 16:9] [--resolution 768P|2K] [--duration 5]
 *
 * 依赖环境变量：
 *   STEPFRAME_API_KEY    必填（仅创作模式由本地服务注入）
 *   STEPFRAME_BASE_URL   可选，默认 https://aiping.cn/api/v1
 *   ONESTEP_VIDEO_MODEL  可选，默认 HappyWan（由设置页「视频模型」同步）；也可用 --model 指定 HappyWan-Prime / MiniMax-H3
 *   ONESTEP_ALLOW_GENERATION=0 时直接退出，供普通对话 fail-closed
 *
 * 生成结果统一保存到数据目录的 generated/ 下并按类型分类：图片 images/、视频 videos/、音频 audio/，
 * 并在 stdout 打印 Markdown 可用的 /generated/... 链接（本地服务会托管这个目录）。
 */

import fs from 'node:fs/promises'
import {
  HAPPYWAN_TASKS_ENDPOINT as HAPPYWAN_CREATE_ENDPOINT,
  HAPPYWAN_QUERY_TASKS_ENDPOINT as HAPPYWAN_QUERY_ENDPOINT,
  HAPPYWAN_TASK_TYPES,
  HAPPYWAN_OUTPUT_FORMATS,
  HAPPYWAN_RATIOS,
  HAPPYWAN_RESOLUTIONS,
  normalizeHappyWanStatusValue as normalizeHappyWanStatus,
  normalizeHappyWanResolution,
} from '../server/shared/happyWan.mjs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { archiveLocalOutputs } from '../server/local/workHistory.mjs'
import { createStorageLayout, generatedFileUrl } from '../server/local/storage.mjs'
import { fileURLToPath } from 'node:url'
import {
  AGENT_VIDEO_MODEL_DEFINITIONS,
  DEFAULT_AGENT_VIDEO_MODEL,
  canonicalAgentVideoModelId,
} from '../server/shared/videoModels.mjs'

export { normalizeHappyWanResolution, normalizeHappyWanStatus }

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const storage = createStorageLayout(process.env.ONESTEP_DATA_DIR || projectRoot)
const outputDir = storage.generated
const historyRoot = storage.history
const archiveOptions = { root: historyRoot }

const API_BASE = (process.env.STEPFRAME_BASE_URL || 'https://aiping.cn/api/v1').replace(/\/+$/, '')
const API_KEY = process.env.STEPFRAME_API_KEY || process.env.STEPFRAME_KEY || ''

const IMAGE_MODEL = process.env.ONESTEP_IMAGE_MODEL || 'MiniMax-H3-Image'
const DEFAULT_VIDEO_MODEL = process.env.ONESTEP_VIDEO_MODEL || DEFAULT_AGENT_VIDEO_MODEL
// 旁白模型与音色表跟外部 Agent 网关共用一份，避免两套提示词选出不同声音。
const { SPEECH_MODEL, NARRATION_VOICES } = await import('../server/local/speech.mjs')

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

const VIDEO_RATIOS = AGENT_VIDEO_MODEL_DEFINITIONS['MiniMax-H3'].aspectRatios
const MINIMAX_CREATE_ENDPOINT = '/multimodal/minimax/videos/video_generation'
const MINIMAX_QUERY_ENDPOINT = '/multimodal/minimax/videos/query/video_generation'

export function parseArgs(argv) {
  const [kind, ...rest] = argv
  const options = {}
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const value = rest[index + 1]
    let parsed = 'true'
    if (value !== undefined && !value.startsWith('--')) {
      parsed = value
      index += 1
    }
    if (Object.prototype.hasOwnProperty.call(options, key)) {
      options[key] = Array.isArray(options[key]) ? [...options[key], parsed] : [options[key], parsed]
    } else {
      options[key] = parsed
    }
  }
  return { kind, options }
}

export function optionValues(options, ...keys) {
  const values = []
  for (const key of keys) {
    const raw = options[key]
    if (raw === undefined) continue
    const list = Array.isArray(raw) ? raw : [raw]
    for (const item of list) {
      const value = String(item).trim()
      const parts = /^data:/i.test(value) ? [value] : value.split(',')
      for (const part of parts) {
        const trimmed = part.trim()
        if (trimmed) values.push(trimmed)
      }
    }
  }
  return values
}

export function optionValue(options, ...keys) {
  // 单值参数保留提示词、路径及 data URL 内部的逗号。
  for (const key of keys) {
    const value = options[key]
    const last = Array.isArray(value) ? value.at(-1) : value
    if (last !== undefined && String(last).trim()) return String(last).trim()
  }
  return undefined
}

export function parseBoolOption(value, fallback) {
  if (value === undefined) return fallback
  const raw = String(value).trim().toLowerCase()
  if (['true', '1', 'yes', 'on'].includes(raw)) return true
  if (['false', '0', 'no', 'off'].includes(raw)) return false
  return fallback
}

export function canonicalVideoModel(value) {
  const input = String(value ?? '').trim()
  return canonicalAgentVideoModelId(input) || input || DEFAULT_AGENT_VIDEO_MODEL
}

export function isHappyWanModel(model) {
  return AGENT_VIDEO_MODEL_DEFINITIONS[canonicalVideoModel(model)]?.provider === 'happywan'
}

function mediaMimeType(filePath, kind) {
  const extension = path.extname(filePath).toLowerCase()
  if (kind === 'image') {
    if (extension === '.png') return 'image/png'
    if (extension === '.webp') return 'image/webp'
    if (extension === '.gif') return 'image/gif'
    return 'image/jpeg'
  }
  if (kind === 'video') {
    if (extension === '.webm') return 'video/webm'
    if (extension === '.mov') return 'video/quicktime'
    return 'video/mp4'
  }
  if (extension === '.wav') return 'audio/wav'
  if (extension === '.mp4' || extension === '.m4a') return 'audio/mp4'
  if (extension === '.ogg') return 'audio/ogg'
  return 'audio/mpeg'
}

export async function toMediaUrl(value, kind, label) {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (/^(?:https?:\/\/|data:)/i.test(raw)) return raw
  const generated = raw.match(/^\/?generated\/(.+)$/)
  const filePath = generated ? path.resolve(outputDir, generated[1]) : path.resolve(projectRoot, raw)
  try {
    const buffer = await fs.readFile(filePath)
    return `data:${mediaMimeType(filePath, kind)};base64,${buffer.toString('base64')}`
  } catch {
    fail(`${label} 素材无法读取：${raw}（请传公网 URL、data URL 或本机存在的文件路径）。`)
  }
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

async function saveBuffer(buffer, filename, fallback, category = 'images') {
  const categoryDir = category === 'images'
    ? storage.images
    : category === 'videos'
      ? storage.videos
      : category === 'audio'
        ? storage.audio
        : outputDir
  await fs.mkdir(categoryDir, { recursive: true })
  const ext = path.extname(filename)
  const filePath = path.join(categoryDir, path.basename(filename, ext) + '-' + randomUUID().slice(0, 8) + ext)
  await fs.writeFile(filePath, buffer)
  return {
    absolutePath: filePath,
    relativePath: generatedFileUrl(outputDir, filePath),
    extension: path.extname(filePath).slice(1) || fallback,
  }
}

async function saveRemote(url, filenamePrefix, fallbackExtension, category = 'images') {
  if (url.startsWith('data:')) {
    const base64 = url.split(',')[1] || ''
    const buffer = Buffer.from(base64, 'base64')
    return saveBuffer(buffer, `${filenamePrefix}.${fallbackExtension}`, fallbackExtension, category)
  }

  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`下载生成结果失败（${response.status}）。`)
  const buffer = Buffer.from(await response.arrayBuffer())
  const extension = extensionOf(url, fallbackExtension).replace('.', '')
  return saveBuffer(buffer, `${filenamePrefix}.${extension}`, extension, category)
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
    const file = await saveRemote(urls[index], `${timestamp()}-image-${index + 1}`, 'png', 'images')
    files.push(file)
  }

  await archiveLocalOutputs({
    source: 'agent', key: files[0].relativePath, createdAt: Date.now(), prompt, model: IMAGE_MODEL, aspectRatio: ratio,
    assets: files.map((item) => ({ file: item.absolutePath, kind: 'image', ext: item.extension })),
  }, archiveOptions)
  console.log(`图片生成完成（${IMAGE_MODEL}，${ratio}）。`)
  files.forEach((file, index) => {
    console.log(`图片 ${index + 1}：${file.absolutePath}`)
    console.log(`Markdown：![结果 ${index + 1}](${file.relativePath})`)
  })
}

export function readTaskId(data) {
  const task = data?.task || data?.output || data?.data?.output || data?.data?.task || data?.data || data
  return String(task?.task_id || task?.id || '')
}

export function readVideoStatus(data) {
  const task = data?.task || data?.data?.task || data?.data || data
  return {
    status: String(task?.status || task?.state || 'pending').toLowerCase(),
    videoUrl:
      task?.content?.url || task?.content?.video_url || task?.video_url || task?.url || '',
    coverUrl: task?.content?.cover_url || task?.cover_url || task?.thumbnail || '',
    error: task?.error?.message || task?.error || task?.err_msg || '',
  }
}

/** 任务创建后的时长展示：编辑固定 -1 跟随原视频，其余 -1 为智能时长。 */
export function formatHappyWanDurationLabel(summary) {
  if (summary.duration !== -1) return `${summary.duration}s`
  return summary.taskType === 'edit' ? '-1（跟随原视频）' : '-1（智能时长）'
}

export function readHappyWanStatus(data) {
  const output = data?.output || data?.data?.output || data?.data || data
  const task = output || {}
  const code = task.code || task.error_code
  const message = task.message || task.msg || task.error?.message || task.error
  const error = [code, message]
    .filter((part) => part !== undefined && part !== null && String(part).trim() && String(part).trim() !== '0')
    .map((part) => String(part).trim())
    .join(': ')
  return {
    status: normalizeHappyWanStatus(task.task_status || task.status || task.state),
    videoUrl: task.video_url || data?.video_url || '',
    coverUrl: task.last_frame_url || data?.last_frame_url || '',
    error,
  }
}

export async function buildHappyWanVideoRequest(options, model, prompt) {
  const firstFrame = optionValue(options, 'first_frame', 'first-frame')
  const lastFrame = optionValue(options, 'last_frame', 'last-frame')
  const referenceImages = optionValues(options, 'reference_image', 'reference-image', 'reference_images', 'reference-images')
  const referenceVideos = optionValues(options, 'reference_video', 'reference-video', 'reference_videos', 'reference-videos')
  const referenceAudios = optionValues(options, 'reference_audio', 'reference-audio', 'reference_audios', 'reference-audios')

  const media = []
  if (firstFrame) media.push({ type: 'first_frame', url: await toMediaUrl(firstFrame, 'image', '首帧') })
  if (lastFrame) media.push({ type: 'last_frame', url: await toMediaUrl(lastFrame, 'image', '尾帧') })
  for (const [index, value] of referenceImages.entries()) {
    media.push({ type: 'reference_image', url: await toMediaUrl(value, 'image', `参考图 ${index + 1}`) })
  }
  for (const [index, value] of referenceVideos.entries()) {
    media.push({ type: 'reference_video', url: await toMediaUrl(value, 'video', `参考视频 ${index + 1}`) })
  }
  for (const [index, value] of referenceAudios.entries()) {
    media.push({ type: 'reference_audio', url: await toMediaUrl(value, 'audio', `参考音频 ${index + 1}`) })
  }

  const hasFrames = !!(firstFrame || lastFrame)
  const hasReferenceMedia = media.some((item) => item.type.startsWith('reference_'))
  if (hasFrames && hasReferenceMedia) {
    fail('HappyWan 的首帧 / 尾帧不能与参考图、参考视频、参考音频混用，请只保留一种素材方式。')
  }

  const rawTaskType = String(
    optionValue(options, 'reference_task_type', 'reference-task-type', 'task_type', 'task-type', 'mode') || 'auto',
  ).trim().toLowerCase()
  const taskType = HAPPYWAN_TASK_TYPES.includes(rawTaskType)
    ? rawTaskType
    : rawTaskType === 'editvideo' || rawTaskType === 'video-edit'
      ? 'edit'
      : rawTaskType === 'extendvideo' || rawTaskType === 'video-extend'
        ? 'extend'
        : 'auto'
  if (taskType === 'extend') {
    if (!referenceVideos.length) {
      fail('HappyWan「延长视频」只支持上传参考视频（--reference_video）。')
    }
    if (referenceImages.length || referenceAudios.length || firstFrame || lastFrame) {
      fail('HappyWan「延长视频」仅支持参考视频，不能同时携带图片、音频或首尾帧。')
    }
  }
  if (!prompt.trim() && !media.length) {
    fail('HappyWan 至少需要提示词（--prompt）或一个输入素材。')
  }

  const input = {}
  if (prompt.trim()) input.prompt = prompt
  if (media.length) input.media = media

  const isLockedTask = taskType === 'edit' || taskType === 'extend'
  const rawRatio = optionValue(options, 'ratio', 'aspect_ratio', 'aspect-ratio')
  if (!isLockedTask && rawRatio && !HAPPYWAN_RATIOS.includes(rawRatio)) {
    fail(`HappyWan ratio 仅支持：${HAPPYWAN_RATIOS.join(' / ')}。`)
  }
  const ratio = isLockedTask ? 'adaptive' : rawRatio || 'adaptive'

  const rawResolution = String(optionValue(options, 'resolution') || '').trim().toUpperCase()
  const resolution = normalizeHappyWanResolution(rawResolution)
  if (rawResolution && !['2K', '4K'].includes(rawResolution) &&
      !HAPPYWAN_RESOLUTIONS.some((item) => item === rawResolution || item === rawResolution + 'P')) {
    fail('HappyWan resolution 仅支持：1080P / 720P / 480P。')
  }

  const rawDuration = optionValue(options, 'duration')
  let duration
  if (taskType === 'edit') duration = -1
  else if (String(rawDuration) === '-1') duration = -1
  else {
    const parsed = rawDuration === undefined ? 5 : Math.round(Number(rawDuration))
    if (!Number.isFinite(parsed) || parsed < 2 || parsed > 45) {
      fail('HappyWan duration 仅支持 -1 或 2-45 秒整数。')
    }
    duration = parsed
  }

  const audio = parseBoolOption(optionValue(options, 'audio'), true)
  const watermark = parseBoolOption(optionValue(options, 'watermark'), false)
  const parameters = {
    reference_task_type: taskType,
    resolution,
    ratio,
    duration,
    audio,
    watermark,
  }
  const returnLastFrame = optionValue(options, 'return_last_frame', 'return-last-frame')
  if (returnLastFrame !== undefined) {
    parameters.return_last_frame = parseBoolOption(returnLastFrame, true)
  }
  const outputFormat = String(optionValue(options, 'output_format', 'output-format') || '').trim().toLowerCase()
  if (outputFormat) {
    if (!HAPPYWAN_OUTPUT_FORMATS.includes(outputFormat)) {
      fail('HappyWan output_format 仅支持 mp4 / mov。')
    }
    parameters.output_format = outputFormat
  }

  return {
    body: { model, input, parameters },
    summary: { ratio, resolution, duration, taskType, audio },
  }
}

async function generateVideo(options) {
  const prompt = String(optionValue(options, 'prompt', 'text') || '').trim()
  const model = canonicalVideoModel(optionValue(options, 'model') || DEFAULT_VIDEO_MODEL)
  const happywan = isHappyWanModel(model)
  if (!prompt && !happywan) fail('video 需要 --prompt 参数。')

  let createEndpoint
  let body
  let summary
  if (happywan) {
    const built = await buildHappyWanVideoRequest(options, model, prompt)
    body = built.body
    summary = built.summary
    createEndpoint = HAPPYWAN_CREATE_ENDPOINT
  } else {
    const ratio = VIDEO_RATIOS.includes(optionValue(options, 'ratio', 'aspect_ratio', 'aspect-ratio'))
      ? optionValue(options, 'ratio', 'aspect_ratio', 'aspect-ratio')
      : '16:9'
    const resolution = String(optionValue(options, 'resolution') || '').toUpperCase() === '2K' ? '2K' : '768P'
    const duration = Math.min(15, Math.max(4, Math.round(Number(optionValue(options, 'duration')) || 5)))
    body = {
      model,
      content: [{ type: 'text', text: prompt }],
      resolution,
      duration,
      ratio,
    }
    summary = { ratio, resolution, duration }
    createEndpoint = MINIMAX_CREATE_ENDPOINT
  }

  const created = await api(createEndpoint, { method: 'POST', body })

  const taskId = readTaskId(created)
  if (!taskId) fail('视频任务创建成功，但没有返回任务 ID。')

  const durationLabel = formatHappyWanDurationLabel(summary)
  console.log(`视频任务已创建（${model}，${summary.ratio}，${summary.resolution}，${durationLabel}${summary.taskType ? `，${summary.taskType}` : ''}）。`)
  console.log(`task_id：${taskId}`)
  console.log('开始等待生成结果，通常需要 1–5 分钟…')

  const pollUrl = happywan
    ? `${HAPPYWAN_QUERY_ENDPOINT}/${encodeURIComponent(taskId)}`
    : `${MINIMAX_QUERY_ENDPOINT}/${encodeURIComponent(taskId)}`
  const deadline = Date.now() + (happywan ? 45 * 60 * 1000 : 20 * 60 * 1000)
  let last = { status: 'pending', videoUrl: '', coverUrl: '', error: '' }

  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5000))
    const data = await api(pollUrl, { timeoutMs: 60_000 })
    last = happywan ? readHappyWanStatus(data) : readVideoStatus(data)

    if (['completed', 'succeed', 'succeeded', 'success', 'done'].includes(last.status)) break
    if (['failed', 'error', 'cancelled', 'canceled', 'unknown', 'expired'].includes(last.status)) {
      fail(last.error || `视频生成失败（task: ${taskId}）。`)
    }
  }

  if (!last.videoUrl) {
    fail(`等待超时，视频仍在生成（task: ${taskId}）。可以稍后用同一 task_id 查询。`)
  }

  const video = await saveRemote(last.videoUrl, `${timestamp()}-video`, 'mp4', 'videos')
  let cover = null
  if (last.coverUrl) {
    try {
      cover = await saveRemote(last.coverUrl, `${timestamp()}-video-cover`, 'png', 'images')
    } catch {
      cover = null
    }
  }

  await archiveLocalOutputs({
    source: 'agent', key: taskId, createdAt: Date.now(), prompt, model,
    aspectRatio: summary.ratio, resolution: summary.resolution, duration: summary.duration,
    assets: [{ file: video.absolutePath, kind: 'video', ext: video.extension }],
  }, archiveOptions)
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

  const file = await saveBuffer(Buffer.from(hex, 'hex'), `${timestamp()}-voiceover.mp3`, 'mp3', 'audio')
  const seconds = Math.max(1, Math.round((Number(data?.extra_info?.audio_length) || 0) / 1000))
  await archiveLocalOutputs({
    source: 'voice', key: file.relativePath, createdAt: Date.now(), prompt: text, model: SPEECH_MODEL, duration: seconds,
    assets: [{ file: file.absolutePath, kind: 'audio', ext: file.extension }],
  }, archiveOptions)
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
    fail('缺少 STEPFRAME_API_KEY。请在步帧页面登录后，由本地服务注入，或手动 export STEPFRAME_API_KEY=sk-...')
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
  console.log('  node scripts/onestep-generate.mjs video --prompt "镜头描述" [--ratio adaptive] [--resolution 1080P] [--duration 5]')
  console.log('  node scripts/onestep-generate.mjs video --model HappyWan|HappyWan-Prime --prompt "镜头描述" [--ratio 16:9|adaptive] [--resolution 1080P|720P|480P] [--duration 2-45|-1]（-1 为智能时长，由模型按提示词决定，最长 45 秒；编辑固定 -1 跟随原视频） [--audio true|false] [--reference_task_type auto|reference|edit|extend] [--first_frame 图] [--last_frame 图] [--reference_image 图] [--reference_video 视频] [--reference_audio 音频]')
  console.log('  node scripts/onestep-generate.mjs voice --text "旁白全文" [--tone narration|commercial|gentle|bright|news] [--voice 音色ID] [--speed 1]')
  if (kind) process.exit(1)
}

const isDirectRun = !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isDirectRun) {
  main().catch((error) => fail(error?.message || String(error)))
}
