/**
 * 旁白合成（AIPing MiniMax Speech 2.8）。
 *
 * 内部 Agent、本机 CLI 与外部 Agent 网关共用这一份实现：
 * - 外部 Agent 只需要给文案和一个 Key，音色按 tone 自动挑选；
 * - 返回原始音频字节，由调用方决定落到哪个目录（生成目录 / 任务目录）。
 */

export const SPEECH_MODEL = process.env.ONESTEP_SPEECH_MODEL || 'MiniMax-Speech-2.8-hd'

/** 旁白音色：按 tone 给 2-3 个候选，最终取第一个；也可显式指定 voiceId。 */
export const NARRATION_VOICES = {
  narration: ['Chinese (Mandarin)_Gentleman', 'Chinese (Mandarin)_Male_Announcer', 'Chinese (Mandarin)_News_Anchor'],
  commercial: ['Chinese (Mandarin)_Reliable_Executive', 'Chinese (Mandarin)_Sweet_Lady', 'Chinese (Mandarin)_Crisp_Girl'],
  gentle: ['Chinese (Mandarin)_Warm_Girl', 'Chinese (Mandarin)_Gentle_Youth', 'Chinese (Mandarin)_Warm_Bestie'],
  bright: ['Chinese (Mandarin)_Crisp_Girl', 'Chinese (Mandarin)_Sweet_Lady', 'Chinese (Mandarin)_Straightforward_Boy'],
  news: ['Chinese (Mandarin)_News_Anchor', 'Chinese (Mandarin)_Male_Announcer', 'Chinese (Mandarin)_Reliable_Executive'],
}

const MAX_TEXT = 10_000

export function resolveApiBase(value) {
  return String(value || process.env.STEPFRAME_BASE_URL || 'https://aiping.cn/api/v1').replace(/\/+$/, '')
}

export class SpeechError extends Error {
  constructor(message, { status = 0, code = 'E_SPEECH_FAILED' } = {}) {
    super(message)
    this.name = 'SpeechError'
    this.status = status
    this.code = code
  }
}

/**
 * 合成旁白。
 * @param {object} input
 * @param {string} input.text
 * @param {string} input.apiKey
 * @param {string} [input.apiBaseUrl]
 * @param {string} [input.tone] narration / commercial / gentle / bright / news
 * @param {string} [input.voiceId]
 * @param {number} [input.speed]
 * @param {string} [input.emotion]
 * @returns {Promise<{buffer: Buffer, seconds: number, voiceId: string, model: string}>}
 */
export async function synthesizeSpeech({
  text,
  apiKey,
  apiBaseUrl,
  tone = 'narration',
  voiceId = '',
  speed = 1,
  emotion = '',
}) {
  const body = String(text || '').trim()
  if (!body) throw new SpeechError('旁白文本为空。', { code: 'E_SPEECH_TEXT_EMPTY' })
  if (body.length > MAX_TEXT) throw new SpeechError('旁白文本超过 1 万字，请按段落拆分后再生成。', { code: 'E_SPEECH_TEXT_TOO_LONG' })
  const key = String(apiKey || '').trim()
  if (!key) throw new SpeechError('没有可用的 AIPing Key，无法合成旁白。', { code: 'E_VOICE_KEY_MISSING' })

  const cjk = /[\u3400-\u9fff]/.test(body)
  const pool = NARRATION_VOICES[tone] || NARRATION_VOICES.narration
  const chosen = String(voiceId || '').trim() || (cjk ? pool[0] : 'English_Graceful_Lady')
  const rate = Math.min(2, Math.max(0.5, Number(speed) || 1))
  const voiceSetting = { voice_id: chosen, speed: rate, vol: 1, pitch: 0 }
  if (['happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised', 'calm'].includes(String(emotion))) {
    voiceSetting.emotion = String(emotion)
  }

  let response
  try {
    response = await fetch(`${resolveApiBase(apiBaseUrl)}/audio/speech`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: SPEECH_MODEL,
        text: body,
        stream: false,
        voice_setting: voiceSetting,
        audio_setting: { sample_rate: 32000, bitrate: 128000, format: 'mp3', channel: 1 },
        text_normalization: true,
      }),
      signal: AbortSignal.timeout(300_000),
    })
  } catch (error) {
    throw new SpeechError(`连接语音服务失败：${error?.message || error}`, { code: 'E_SPEECH_NETWORK' })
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
      data?.error?.message || data?.message || data?.msg || data?.detail || String(raw || '').slice(0, 300) || response.statusText
    throw new SpeechError(`语音合成失败（${response.status}）：${detail}`, { status: response.status })
  }
  const base = data?.base_resp
  if (base && typeof base.status_code === 'number' && base.status_code !== 0) {
    throw new SpeechError(base.status_msg || `语音合成失败（${base.status_code}）。`)
  }
  const hex = String(data?.data?.audio || '').trim()
  if (!hex || !/^[0-9a-fA-F]+$/.test(hex)) {
    throw new SpeechError('语音合成没有返回音频数据，请稍后重试。', { code: 'E_SPEECH_EMPTY' })
  }
  return {
    buffer: Buffer.from(hex, 'hex'),
    seconds: Math.max(1, Math.round((Number(data?.extra_info?.audio_length) || 0) / 1000)),
    voiceId: chosen,
    model: SPEECH_MODEL,
  }
}
