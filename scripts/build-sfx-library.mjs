#!/usr/bin/env node
/**
 * 自建音效库（全部为 Stepframe 原创程序化合成，不引用任何第三方音频/脚本）。
 *
 *   node scripts/build-sfx-library.mjs
 *
 * 产物：public/sfx/<id>.wav（44.1kHz / 16-bit / mono）与 src/features/template/sfxLibrary.ts。
 * 每条音效都带有动作标签、峰值时间（peakAtSec）与建议音量，
 * 动画模式可按代码时间轴位置把峰值对齐到动作点（start = anchor - peakAtSec）。
 * 许可证：CC0-1.0（可商用、可再分发、无需署名；随包保留本生成脚本便于审计）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, 'public', 'sfx')
fs.mkdirSync(outDir, { recursive: true })

const SR = 44100
const TAU = Math.PI * 2

const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(min, v))
const rng = (seed) => {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** 一条原创音效的 PCM 缓冲区与叠层工具。 */
function makeBuffer(durationSec) {
  const length = Math.max(1, Math.round(durationSec * SR))
  return { length, data: new Float32Array(length), durationSec: length / SR }
}

function addSample(buf, index, value) {
  if (index >= 0 && index < buf.length) buf.data[index] += value
}

function addOsc(buf, opts) {
  const {
    start = 0, dur = buf.durationSec - start,
    f0 = 440, f1 = f0, wave = 'sine',
    amp = 0.5, attack = 0.005, decay = 0.12, hold = 0,
    curve = 5, vibrato = 0, vibratoRate = 6, phase0 = 0,
  } = opts
  const startIdx = Math.round(start * SR)
  const endIdx = Math.min(buf.length, startIdx + Math.round(dur * SR))
  const total = (endIdx - startIdx) / SR
  let phase = phase0
  for (let i = startIdx; i < endIdx; i += 1) {
    const t = (i - startIdx) / SR
    const p = clamp(t / Math.max(0.0001, total))
    const freq = f0 + (f1 - f0) * p * p
    const vib = vibrato ? Math.sin(TAU * vibratoRate * t) * vibrato : 1
    phase += (TAU * freq * vib) / SR
    let s
    const ph = ((phase / TAU) % 1 + 1) % 1
    if (wave === 'sine') s = Math.sin(phase)
    else if (wave === 'triangle') s = 1 - 4 * Math.abs(ph - 0.5)
    else if (wave === 'square') s = ph < 0.5 ? 1 : -1
    else if (wave === 'saw') s = 2 * ph - 1
    else if (wave === 'soft-square') s = Math.tanh(Math.sin(phase) * 2.2)
    else s = Math.sin(phase)
    let env
    if (t < attack) env = t / Math.max(0.0001, attack)
    else if (hold && t < attack + hold) env = 1 - (t - attack) / Math.max(0.0001, attack + hold) * 0.18
    else {
      const d = Math.max(0.0001, t - attack - hold)
      env = Math.exp(-d * curve * 4)
    }
    addSample(buf, i, s * env * amp)
  }
}

function addNoise(buf, opts) {
  const {
    start = 0, dur = buf.durationSec - start, amp = 0.4,
    attack = 0.003, decay = 0.1, curve = 4, seed = 1,
    lowpass = 1, lowpassEnd = lowpass, highpass = 0, highpassEnd = highpass,
    crackle = 0,
  } = opts
  const rand = rng(seed)
  const startIdx = Math.round(start * SR)
  const endIdx = Math.min(buf.length, startIdx + Math.round(dur * SR))
  const total = (endIdx - startIdx) / SR
  let lp = 0
  let hp = 0
  let prev = 0
  for (let i = startIdx; i < endIdx; i += 1) {
    const t = (i - startIdx) / SR
    const p = clamp(t / Math.max(0.0001, total))
    const lpCoef = clamp(lowpass + (lowpassEnd - lowpass) * p, 0, 0.999)
    const hpCoef = clamp(highpass + (highpassEnd - highpass) * p, 0, 0.999)
    const raw = rand() * 2 - 1
    lp += (raw - lp) * (1 - lpCoef)
    let mixed = lp
    if (hpCoef > 0) {
      hp = hp + (lp - prev) * hpCoef
      prev = lp
      mixed = hp * (1 + hpCoef)
    }
    let env
    if (t < attack) env = t / Math.max(0.0001, attack)
    else env = Math.exp(-(t - attack) * curve * 4)
    let value = mixed * env * amp
    if (crackle && rand() < crackle) value += (rand() * 2 - 1) * amp * 0.7
    addSample(buf, i, value)
  }
}

function addToneBurst(buf, opts) {
  addOsc(buf, { wave: 'sine', ...opts })
}

function normalize(buf, targetPeak = 0.86) {
  let peak = 0
  for (let i = 0; i < buf.length; i += 1) peak = Math.max(peak, Math.abs(buf.data[i]))
  if (!peak) return buf
  const gain = targetPeak / peak
  // 末尾 8ms 淡出，避免截断爆音。
  const fade = Math.min(buf.length, Math.round(0.008 * SR))
  for (let i = 0; i < buf.length; i += 1) {
    let v = buf.data[i] * gain
    if (i >= buf.length - fade) v *= (buf.length - 1 - i) / fade
    buf.data[i] = v
  }
  return buf
}

function writeWav(file, buf) {
  const dataLength = buf.length * 2
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataLength, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(SR, 24)
  header.writeUInt32LE(SR * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataLength, 40)
  const pcm = Buffer.alloc(dataLength)
  for (let i = 0; i < buf.length; i += 1) {
    const s = clamp(buf.data[i], -1, 1)
    pcm.writeInt16LE(Math.round(s * 32767), i * 2)
  }
  fs.writeFileSync(file, Buffer.concat([header, pcm]))
}

/** 计算峰值出现时间（毫秒精度），用于动画模式把峰值对齐到动作时间点。 */
function peakTime(buf) {
  let best = 0
  let bestIndex = 0
  for (let i = 0; i < buf.length; i += 1) {
    const v = Math.abs(buf.data[i])
    if (v > best) {
      best = v
      bestIndex = i
    }
  }
  return bestIndex / SR
}

const CATEGORIES = [
  { id: 'ui', label: '界面交互', labelEn: 'UI Feedback' },
  { id: 'typing', label: '文字与输入', labelEn: 'Typing & Text' },
  { id: 'motion', label: '转场与动效', labelEn: 'Transition & Motion' },
  { id: 'feedback', label: '提示与状态', labelEn: 'Notification & State' },
  { id: 'texture', label: '氛围与质感', labelEn: 'Atmosphere & Texture' },
]

const SFX = [
  // ---------- 界面交互 ----------
  {
    id: 'ui-click-soft', name: '轻点击', nameEn: 'Soft Click', category: 'ui',
    description: '短促柔软的按钮点击声，适合常规确认与切换。',
    actions: ['click', 'tap'], tags: ['按钮', '通用'], volume: 0.55,
    synth: (b) => {
      addOsc(b, { dur: 0.05, f0: 1400, f1: 620, wave: 'sine', amp: 0.75, attack: 0.001, curve: 16 })
      addNoise(b, { dur: 0.03, amp: 0.35, attack: 0.0005, decay: 0.02, curve: 24, lowpass: 0.2, highpass: 0.75, seed: 11 })
    },
  },
  {
    id: 'ui-click-hard', name: '硬点击', nameEn: 'Hard Click', category: 'ui',
    description: '更脆更亮的点击声，适合高频操作与键盘确认。',
    actions: ['click', 'tap'], tags: ['按钮', '清脆'], volume: 0.5,
    synth: (b) => {
      addOsc(b, { dur: 0.04, f0: 2400, f1: 900, wave: 'triangle', amp: 0.65, attack: 0.0005, curve: 20 })
      addNoise(b, { dur: 0.025, amp: 0.5, attack: 0.0004, decay: 0.02, curve: 26, lowpass: 0.08, highpass: 0.85, seed: 12 })
      addOsc(b, { dur: 0.06, f0: 180, f1: 90, wave: 'sine', amp: 0.25, attack: 0.001, curve: 14 })
    },
  },
  {
    id: 'ui-tap-glass', name: '玻璃轻敲', nameEn: 'Tap Glass', category: 'ui',
    description: '带清亮泛音的玻璃敲击，适合精致界面与卡片触碰。',
    actions: ['tap', 'select'], tags: ['玻璃', '精致'], volume: 0.45,
    synth: (b) => {
      addOsc(b, { dur: 0.32, f0: 1860, wave: 'sine', amp: 0.55, attack: 0.001, curve: 9 })
      addOsc(b, { dur: 0.24, f0: 2790, wave: 'sine', amp: 0.24, attack: 0.001, curve: 12 })
      addOsc(b, { dur: 0.14, f0: 930, wave: 'sine', amp: 0.18, attack: 0.001, curve: 14 })
    },
  },
  {
    id: 'ui-tap-wood', name: '木质敲击', nameEn: 'Tap Wood', category: 'ui',
    description: '温暖的木质敲击声，适合手工、纸张与自然主题。',
    actions: ['tap', 'click'], tags: ['温暖', '自然'], volume: 0.5,
    synth: (b) => {
      addOsc(b, { dur: 0.12, f0: 460, f1: 180, wave: 'sine', amp: 0.7, attack: 0.001, curve: 13 })
      addNoise(b, { dur: 0.035, amp: 0.42, attack: 0.0005, decay: 0.025, curve: 22, lowpass: 0.55, seed: 13 })
      addOsc(b, { dur: 0.06, f0: 920, f1: 420, wave: 'triangle', amp: 0.16, attack: 0.001, curve: 18 })
    },
  },
  {
    id: 'ui-hover-tick', name: '悬停轻响', nameEn: 'Hover Tick', category: 'ui',
    description: '极轻的悬停提示音，不打扰内容阅读。',
    actions: ['hover', 'focus'], tags: ['悬停', '轻'], volume: 0.28,
    synth: (b) => {
      addOsc(b, { dur: 0.04, f0: 1320, f1: 1180, wave: 'sine', amp: 0.5, attack: 0.002, curve: 18 })
    },
  },
  {
    id: 'ui-toggle-on', name: '开关打开', nameEn: 'Toggle On', category: 'ui',
    description: '上滑点亮式开关音，适合设置项与功能开启。',
    actions: ['toggle', 'on'], tags: ['开关', '开启'], volume: 0.45,
    synth: (b) => {
      addOsc(b, { dur: 0.1, f0: 520, f1: 880, wave: 'triangle', amp: 0.5, attack: 0.002, curve: 10 })
      addOsc(b, { start: 0.055, dur: 0.12, f0: 1175, wave: 'sine', amp: 0.34, attack: 0.002, curve: 11 })
    },
  },
  {
    id: 'ui-toggle-off', name: '开关关闭', nameEn: 'Toggle Off', category: 'ui',
    description: '下滑收束的开关音，与打开声成对使用。',
    actions: ['toggle', 'off'], tags: ['开关', '关闭'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.1, f0: 880, f1: 470, wave: 'triangle', amp: 0.5, attack: 0.002, curve: 11 })
      addOsc(b, { start: 0.045, dur: 0.1, f0: 392, wave: 'sine', amp: 0.28, attack: 0.002, curve: 13 })
    },
  },
  {
    id: 'ui-select-chip', name: '选中标签', nameEn: 'Select Chip', category: 'ui',
    description: '双音确认的轻快选中音，适合标签与筛选项。',
    actions: ['select', 'choose'], tags: ['选中', '双音'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.09, f0: 784, wave: 'sine', amp: 0.42, attack: 0.002, curve: 12 })
      addOsc(b, { start: 0.055, dur: 0.14, f0: 1047, wave: 'sine', amp: 0.5, attack: 0.002, curve: 10 })
    },
  },
  {
    id: 'ui-pop-open', name: '弹出', nameEn: 'Pop Open', category: 'ui',
    description: '带气泡感的上扬弹出音，适合菜单与卡片出现。',
    actions: ['open', 'popup'], tags: ['弹出', '气泡'], volume: 0.45,
    synth: (b) => {
      addOsc(b, { dur: 0.13, f0: 320, f1: 980, wave: 'sine', amp: 0.7, attack: 0.003, curve: 9 })
      addOsc(b, { dur: 0.05, f0: 196, f1: 392, wave: 'triangle', amp: 0.28, attack: 0.002, curve: 14 })
    },
  },
  {
    id: 'ui-pop-close', name: '收起', nameEn: 'Pop Close', category: 'ui',
    description: '短促回落的气泡收起音，适合菜单关闭。',
    actions: ['close', 'popup'], tags: ['收起', '气泡'], volume: 0.4,
    synth: (b) => {
      addOsc(b, { dur: 0.12, f0: 720, f1: 240, wave: 'sine', amp: 0.64, attack: 0.002, curve: 11 })
    },
  },
  {
    id: 'ui-checkbox-check', name: '勾选确认', nameEn: 'Check Confirm', category: 'ui',
    description: '清脆双音勾选声，适合待办与清单完成。',
    actions: ['check', 'select'], tags: ['清单', '勾选'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.07, f0: 660, wave: 'triangle', amp: 0.45, attack: 0.002, curve: 15 })
      addOsc(b, { start: 0.06, dur: 0.12, f0: 990, wave: 'triangle', amp: 0.5, attack: 0.002, curve: 12 })
      addNoise(b, { dur: 0.05, amp: 0.12, lowpass: 0.3, highpass: 0.6, seed: 14 })
    },
  },
  {
    id: 'ui-slider-tick', name: '滑块刻度', nameEn: 'Slider Tick', category: 'ui',
    description: '细微的刻度嗒声，适合滑块、进度条与数值调整。',
    actions: ['adjust', 'hover'], tags: ['滑块', '刻度'], volume: 0.3,
    synth: (b) => {
      addOsc(b, { dur: 0.03, f0: 1720, f1: 1300, wave: 'sine', amp: 0.5, attack: 0.0005, curve: 22 })
      addNoise(b, { dur: 0.02, amp: 0.2, lowpass: 0.15, highpass: 0.8, seed: 15 })
    },
  },
  {
    id: 'ui-menu-open', name: '菜单展开', nameEn: 'Menu Open', category: 'ui',
    description: '轻柔上行的菜单展开音，带一点空气感。',
    actions: ['open', 'menu'], tags: ['菜单', '展开'], volume: 0.38,
    synth: (b) => {
      addOsc(b, { dur: 0.18, f0: 420, f1: 760, wave: 'sine', amp: 0.45, attack: 0.006, curve: 8 })
      addNoise(b, { dur: 0.16, amp: 0.16, attack: 0.02, lowpass: 0.75, seed: 16 })
    },
  },
  {
    id: 'ui-menu-close', name: '菜单收起', nameEn: 'Menu Close', category: 'ui',
    description: '柔和下行的菜单收起音。',
    actions: ['close', 'menu'], tags: ['菜单', '收起'], volume: 0.36,
    synth: (b) => {
      addOsc(b, { dur: 0.17, f0: 720, f1: 380, wave: 'sine', amp: 0.42, attack: 0.004, curve: 9 })
      addNoise(b, { dur: 0.13, amp: 0.12, lowpass: 0.7, seed: 17 })
    },
  },
  {
    id: 'ui-copy-confirm', name: '复制成功', nameEn: 'Copy Confirm', category: 'ui',
    description: '干净的两声确认音，适合复制、保存与轻量成功反馈。',
    actions: ['success', 'copy'], tags: ['确认', '轻量'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.08, f0: 988, wave: 'sine', amp: 0.42, attack: 0.002, curve: 12 })
      addOsc(b, { start: 0.07, dur: 0.16, f0: 1319, wave: 'sine', amp: 0.5, attack: 0.002, curve: 9 })
    },
  },

  // ---------- 文字与输入 ----------
  {
    id: 'typing-key-1', name: '键盘敲击 1', nameEn: 'Key Type 1', category: 'typing',
    description: '机械键盘单键敲击，适合打字机与代码输入画面。',
    actions: ['type', 'keypress'], tags: ['键盘', '打字'], volume: 0.32,
    synth: (b) => {
      addNoise(b, { dur: 0.035, amp: 0.65, attack: 0.0004, decay: 0.02, curve: 24, lowpass: 0.25, highpass: 0.55, seed: 21 })
      addOsc(b, { dur: 0.045, f0: 190, f1: 110, wave: 'sine', amp: 0.32, attack: 0.001, curve: 18 })
    },
  },
  {
    id: 'typing-key-2', name: '键盘敲击 2', nameEn: 'Key Type 2', category: 'typing',
    description: '略高的键盘敲击声，和 1 号交替可避免机械重复。',
    actions: ['type', 'keypress'], tags: ['键盘', '打字'], volume: 0.3,
    synth: (b) => {
      addNoise(b, { dur: 0.03, amp: 0.6, attack: 0.0004, decay: 0.02, curve: 25, lowpass: 0.18, highpass: 0.68, seed: 22 })
      addOsc(b, { dur: 0.04, f0: 240, f1: 130, wave: 'triangle', amp: 0.3, attack: 0.001, curve: 19 })
    },
  },
  {
    id: 'typing-key-3', name: '键盘敲击 3', nameEn: 'Key Type 3', category: 'typing',
    description: '更闷的键盘敲击声，适合空格或重音键位。',
    actions: ['type', 'keypress'], tags: ['键盘', '重音'], volume: 0.34,
    synth: (b) => {
      addNoise(b, { dur: 0.04, amp: 0.55, attack: 0.0004, decay: 0.026, curve: 22, lowpass: 0.45, highpass: 0.4, seed: 23 })
      addOsc(b, { dur: 0.055, f0: 150, f1: 86, wave: 'sine', amp: 0.36, attack: 0.001, curve: 16 })
    },
  },
  {
    id: 'typing-backspace', name: '删除键', nameEn: 'Backspace', category: 'typing',
    description: '短促下行的删除键音，适合删字与撤回。',
    actions: ['delete', 'backspace'], tags: ['删除', '撤回'], volume: 0.32,
    synth: (b) => {
      addOsc(b, { dur: 0.07, f0: 620, f1: 360, wave: 'triangle', amp: 0.55, attack: 0.001, curve: 15 })
      addNoise(b, { dur: 0.025, amp: 0.24, lowpass: 0.28, highpass: 0.5, seed: 24 })
    },
  },
  {
    id: 'typing-send', name: '发送消息', nameEn: 'Send Message', category: 'typing',
    description: '轻快的上行发送音，适合聊天消息发出。',
    actions: ['send', 'submit'], tags: ['发送', '消息'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.14, f0: 560, f1: 1180, wave: 'sine', amp: 0.55, attack: 0.004, curve: 9 })
      addNoise(b, { dur: 0.18, amp: 0.18, attack: 0.03, lowpass: 0.82, lowpassEnd: 0.55, seed: 25 })
    },
  },
  {
    id: 'typing-text-reveal', name: '文字揭示', nameEn: 'Text Reveal', category: 'typing',
    description: '柔和扫过的文字出现音，适合关键词与标题揭示。',
    actions: ['reveal', 'appear'], tags: ['标题', '揭示'], volume: 0.36,
    synth: (b) => {
      addNoise(b, { dur: 0.24, amp: 0.38, attack: 0.06, curve: 4, lowpass: 0.88, lowpassEnd: 0.45, seed: 26 })
      addOsc(b, { dur: 0.2, f0: 660, f1: 990, wave: 'sine', amp: 0.22, attack: 0.03, curve: 7 })
    },
  },
  {
    id: 'typing-stroke-write', name: '手写笔触', nameEn: 'Stroke Write', category: 'typing',
    description: '短促纸面摩擦声，适合手写文字与签名动画。',
    actions: ['write', 'typing'], tags: ['手写', '纸张'], volume: 0.3,
    synth: (b) => {
      addNoise(b, { dur: 0.28, amp: 0.35, attack: 0.04, decay: 0.05, curve: 3, lowpass: 0.75, highpass: 0.35, crackle: 0.02, seed: 27 })
      addOsc(b, { dur: 0.25, f0: 260, f1: 220, wave: 'triangle', amp: 0.08, attack: 0.05, curve: 5, vibrato: 0.02 })
    },
  },
  {
    id: 'typing-message-pop', name: '消息弹出', nameEn: 'Message Pop', category: 'typing',
    description: '带双音的气泡消息音，适合聊天气泡与新消息提示。',
    actions: ['message', 'notify'], tags: ['消息', '气泡'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.09, f0: 620, f1: 880, wave: 'sine', amp: 0.5, attack: 0.002, curve: 12 })
      addOsc(b, { start: 0.07, dur: 0.14, f0: 1046, wave: 'sine', amp: 0.42, attack: 0.002, curve: 10 })
    },
  },

  // ---------- 转场与动效 ----------
  {
    id: 'motion-whoosh-soft', name: '柔风转场', nameEn: 'Whoosh Soft', category: 'motion',
    description: '柔和扫风，适合页面切换与图层移动。',
    actions: ['transition', 'whoosh'], tags: ['转场', '柔和'], volume: 0.4,
    synth: (b) => {
      addNoise(b, { dur: 0.5, amp: 0.55, attack: 0.14, decay: 0.16, curve: 3, lowpass: 0.86, lowpassEnd: 0.42, highpass: 0.1, seed: 31 })
      addOsc(b, { dur: 0.45, f0: 140, f1: 320, wave: 'sine', amp: 0.12, attack: 0.14, curve: 5 })
    },
  },
  {
    id: 'motion-whoosh-fast', name: '疾风掠过', nameEn: 'Whoosh Fast', category: 'motion',
    description: '更快更亮的扫风，适合快速转场与卡点。',
    actions: ['transition', 'whoosh'], tags: ['转场', '快速'], volume: 0.44,
    synth: (b) => {
      addNoise(b, { dur: 0.28, amp: 0.62, attack: 0.045, decay: 0.06, curve: 5, lowpass: 0.65, lowpassEnd: 0.9, highpass: 0.35, seed: 32 })
      addOsc(b, { dur: 0.24, f0: 280, f1: 720, wave: 'triangle', amp: 0.12, attack: 0.04, curve: 7 })
    },
  },
  {
    id: 'motion-swoosh-reverse', name: '反向回扫', nameEn: 'Swoosh Reverse', category: 'motion',
    description: '由亮到暗的反向扫风，适合返回与撤销。',
    actions: ['transition', 'back'], tags: ['转场', '返回'], volume: 0.4,
    synth: (b) => {
      addNoise(b, { dur: 0.36, amp: 0.56, attack: 0.05, decay: 0.14, curve: 4, lowpass: 0.92, lowpassEnd: 0.4, highpass: 0.3, seed: 33 })
      addOsc(b, { dur: 0.3, f0: 640, f1: 260, wave: 'triangle', amp: 0.1, attack: 0.04, curve: 7 })
    },
  },
  {
    id: 'motion-rise-air', name: '上扬气流', nameEn: 'Rise Air', category: 'motion',
    description: '逐渐上升的气流，适合元素登场与字幕上浮。',
    actions: ['appear', 'rise'], tags: ['上扬', '登场'], volume: 0.36,
    synth: (b) => {
      addNoise(b, { dur: 0.55, amp: 0.45, attack: 0.26, decay: 0.12, curve: 3, lowpass: 0.82, lowpassEnd: 0.48, highpass: 0.2, seed: 34 })
      addOsc(b, { dur: 0.5, f0: 220, f1: 660, wave: 'sine', amp: 0.16, attack: 0.25, curve: 5 })
    },
  },
  {
    id: 'motion-sub-drop', name: '低频下潜', nameEn: 'Sub Drop', category: 'motion',
    description: '低频下潜冲击，适合大字砸落与段落开启。',
    actions: ['impact', 'drop'], tags: ['低频', '冲击'], volume: 0.5,
    synth: (b) => {
      addOsc(b, { dur: 0.65, f0: 120, f1: 42, wave: 'sine', amp: 0.85, attack: 0.004, curve: 4 })
      addNoise(b, { dur: 0.12, amp: 0.2, attack: 0.002, decay: 0.05, curve: 8, lowpass: 0.6, seed: 35 })
    },
  },
  {
    id: 'motion-impact-deep', name: '深沉撞击', nameEn: 'Impact Deep', category: 'motion',
    description: '带短尾的深沉撞击，适合画面重击与标题出现。',
    actions: ['impact', 'hit'], tags: ['撞击', '重音'], volume: 0.55,
    synth: (b) => {
      addOsc(b, { dur: 0.42, f0: 95, f1: 46, wave: 'sine', amp: 0.9, attack: 0.002, curve: 6 })
      addNoise(b, { dur: 0.18, amp: 0.42, attack: 0.001, decay: 0.06, curve: 9, lowpass: 0.5, seed: 36 })
      addOsc(b, { dur: 0.05, f0: 420, f1: 160, wave: 'triangle', amp: 0.25, attack: 0.001, curve: 16 })
    },
  },
  {
    id: 'motion-impact-soft', name: '轻柔落点', nameEn: 'Impact Soft', category: 'motion',
    description: '不刺耳的轻落点，适合卡片落位与小元素入场。',
    actions: ['impact', 'drop'], tags: ['落位', '轻'], volume: 0.38,
    synth: (b) => {
      addOsc(b, { dur: 0.18, f0: 180, f1: 82, wave: 'sine', amp: 0.72, attack: 0.004, curve: 10 })
      addNoise(b, { dur: 0.08, amp: 0.16, attack: 0.01, lowpass: 0.65, seed: 37 })
    },
  },
  {
    id: 'motion-glitch-burst', name: '故障爆发', nameEn: 'Glitch Burst', category: 'motion',
    description: '短促数字故障噪点，适合赛博与卡点切换。',
    actions: ['glitch', 'transition'], tags: ['故障', '数字'], volume: 0.36,
    synth: (b) => {
      addNoise(b, { dur: 0.16, amp: 0.55, attack: 0.002, decay: 0.04, curve: 8, lowpass: 0.12, highpass: 0.82, crackle: 0.3, seed: 38 })
      addOsc(b, { dur: 0.05, f0: 1900, f1: 700, wave: 'square', amp: 0.22, attack: 0.001, curve: 18 })
      addOsc(b, { start: 0.07, dur: 0.06, f0: 420, f1: 1600, wave: 'square', amp: 0.16, attack: 0.001, curve: 16 })
    },
  },
  {
    id: 'motion-swipe-left', name: '左滑切换', nameEn: 'Swipe Left', category: 'motion',
    description: '向左滑动的短风声，适合轮播与卡片左滑。',
    actions: ['swipe', 'transition'], tags: ['滑动', '左'], volume: 0.38,
    synth: (b) => {
      addNoise(b, { dur: 0.24, amp: 0.5, attack: 0.07, decay: 0.05, curve: 5, lowpass: 0.8, lowpassEnd: 0.4, highpass: 0.22, seed: 39 })
      addOsc(b, { dur: 0.2, f0: 420, f1: 240, wave: 'triangle', amp: 0.12, attack: 0.05, curve: 8 })
    },
  },
  {
    id: 'motion-swipe-right', name: '右滑切换', nameEn: 'Swipe Right', category: 'motion',
    description: '向右滑动的短风声，与左滑成对。',
    actions: ['swipe', 'transition'], tags: ['滑动', '右'], volume: 0.38,
    synth: (b) => {
      addNoise(b, { dur: 0.24, amp: 0.5, attack: 0.07, decay: 0.05, curve: 5, lowpass: 0.78, lowpassEnd: 0.38, highpass: 0.22, seed: 40 })
      addOsc(b, { dur: 0.2, f0: 300, f1: 520, wave: 'triangle', amp: 0.1, attack: 0.05, curve: 8 })
    },
  },
  {
    id: 'motion-shutter-click', name: '快门咔嚓', nameEn: 'Shutter Click', category: 'motion',
    description: '两段式相机快门声，适合照片切换与定格画面。',
    actions: ['shutter', 'click'], tags: ['快门', '定格'], volume: 0.44,
    synth: (b) => {
      addNoise(b, { dur: 0.035, amp: 0.6, attack: 0.0005, decay: 0.02, curve: 24, lowpass: 0.2, highpass: 0.72, seed: 41 })
      addNoise(b, { start: 0.075, dur: 0.05, amp: 0.5, attack: 0.0005, decay: 0.03, curve: 18, lowpass: 0.35, highpass: 0.6, seed: 42 })
      addOsc(b, { start: 0.075, dur: 0.08, f0: 280, f1: 140, wave: 'sine', amp: 0.3, attack: 0.001, curve: 15 })
    },
  },
  {
    id: 'motion-sparkle-shimmer', name: '闪耀粒子', nameEn: 'Sparkle Shimmer', category: 'motion',
    description: '一串细碎高音闪光，适合奖励、魔法与高光时刻。',
    actions: ['sparkle', 'reward'], tags: ['闪耀', '高音'], volume: 0.34,
    synth: (b) => {
      const notes = [1568, 1976, 2349, 2637, 3136]
      notes.forEach((f, i) => addOsc(b, { start: i * 0.055, dur: 0.26, f0: f, wave: 'sine', amp: 0.36 - i * 0.03, attack: 0.002, curve: 12 }))
      addNoise(b, { dur: 0.4, amp: 0.12, attack: 0.12, lowpass: 0.9, highpass: 0.65, seed: 43 })
    },
  },
  {
    id: 'motion-wind-gust', name: '一阵风', nameEn: 'Wind Gust', category: 'motion',
    description: '稍长的自然风感，适合场景转换与留白。',
    actions: ['transition', 'wind'], tags: ['自然', '转场'], volume: 0.36,
    synth: (b) => {
      addNoise(b, { dur: 0.8, amp: 0.48, attack: 0.32, decay: 0.18, curve: 2.4, lowpass: 0.9, lowpassEnd: 0.45, highpass: 0.18, seed: 44 })
      addOsc(b, { dur: 0.75, f0: 160, f1: 240, wave: 'sine', amp: 0.1, attack: 0.3, curve: 4 })
    },
  },
  {
    id: 'motion-riser-short', name: '短促上升', nameEn: 'Riser Short', category: 'motion',
    description: '短促上升音，适合进入下一段前的蓄力。',
    actions: ['transition', 'build'], tags: ['蓄力', '上升'], volume: 0.4,
    synth: (b) => {
      addOsc(b, { dur: 0.6, f0: 180, f1: 960, wave: 'saw', amp: 0.22, attack: 0.35, curve: 3.5, vibrato: 0.012, vibratoRate: 10 })
      addNoise(b, { dur: 0.55, amp: 0.4, attack: 0.4, curve: 3, lowpass: 0.7, lowpassEnd: 0.92, highpass: 0.4, seed: 45 })
    },
  },

  // ---------- 提示与状态 ----------
  {
    id: 'feedback-success-chime', name: '成功铃音', nameEn: 'Success Chime', category: 'feedback',
    description: '明亮三音上行，适合任务完成与提交成功。',
    actions: ['success', 'complete'], tags: ['成功', '上行'], volume: 0.42,
    synth: (b) => {
      ;[523, 659, 784].forEach((f, i) => addOsc(b, { start: i * 0.085, dur: 0.34, f0: f, wave: 'sine', amp: 0.48, attack: 0.003, curve: 9 }))
      addOsc(b, { start: 0.17, dur: 0.45, f0: 1046, wave: 'sine', amp: 0.24, attack: 0.004, curve: 8 })
    },
  },
  {
    id: 'feedback-success-pop', name: '成功气泡', nameEn: 'Success Pop', category: 'feedback',
    description: '轻巧的成功气泡音，适合紧凑界面反馈。',
    actions: ['success', 'complete'], tags: ['成功', '轻巧'], volume: 0.4,
    synth: (b) => {
      addOsc(b, { dur: 0.12, f0: 660, f1: 1320, wave: 'sine', amp: 0.55, attack: 0.002, curve: 11 })
      addOsc(b, { start: 0.08, dur: 0.18, f0: 1568, wave: 'sine', amp: 0.34, attack: 0.002, curve: 12 })
    },
  },
  {
    id: 'feedback-error-buzz', name: '错误蜂鸣', nameEn: 'Error Buzz', category: 'feedback',
    description: '低沉的错误双蜂鸣，适合校验失败与禁止操作。',
    actions: ['error', 'fail'], tags: ['错误', '提示'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.14, f0: 150, f1: 130, wave: 'soft-square', amp: 0.55, attack: 0.004, curve: 5, vibrato: 0.015, vibratoRate: 32 })
      addOsc(b, { start: 0.17, dur: 0.16, f0: 130, f1: 110, wave: 'soft-square', amp: 0.55, attack: 0.004, curve: 5, vibrato: 0.015, vibratoRate: 30 })
    },
  },
  {
    id: 'feedback-error-double', name: '错误双音', nameEn: 'Error Double', category: 'feedback',
    description: '较柔和的双降调提示，适合表单校验失败。',
    actions: ['error', 'fail'], tags: ['错误', '柔和'], volume: 0.4,
    synth: (b) => {
      addOsc(b, { dur: 0.16, f0: 440, f1: 392, wave: 'triangle', amp: 0.5, attack: 0.003, curve: 8 })
      addOsc(b, { start: 0.15, dur: 0.22, f0: 349, f1: 294, wave: 'triangle', amp: 0.5, attack: 0.003, curve: 7 })
    },
  },
  {
    id: 'feedback-warning-beep', name: '警告提示', nameEn: 'Warning Beep', category: 'feedback',
    description: '两声中频警告音，适合提醒与潜在风险。',
    actions: ['warning', 'alert'], tags: ['警告', '提醒'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.11, f0: 880, wave: 'soft-square', amp: 0.45, attack: 0.003, curve: 8 })
      addOsc(b, { start: 0.13, dur: 0.11, f0: 880, wave: 'soft-square', amp: 0.45, attack: 0.003, curve: 8 })
    },
  },
  {
    id: 'feedback-notify-ping', name: '通知叮', nameEn: 'Notify Ping', category: 'feedback',
    description: '清亮单声通知音，适合新消息与系统通知。',
    actions: ['notify', 'notification'], tags: ['通知', '清亮'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.5, f0: 1175, wave: 'sine', amp: 0.55, attack: 0.002, curve: 8 })
      addOsc(b, { dur: 0.28, f0: 2350, wave: 'sine', amp: 0.2, attack: 0.002, curve: 12 })
    },
  },
  {
    id: 'feedback-coin-collect', name: '金币入袋', nameEn: 'Coin Collect', category: 'feedback',
    description: '经典双音金币声，适合积分、抽奖与游戏化反馈。',
    actions: ['reward', 'collect'], tags: ['金币', '游戏'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.09, f0: 988, wave: 'square', amp: 0.22, attack: 0.002, curve: 14 })
      addOsc(b, { start: 0.07, dur: 0.3, f0: 1319, wave: 'square', amp: 0.24, attack: 0.002, curve: 9 })
      addOsc(b, { start: 0.07, dur: 0.3, f0: 2637, wave: 'sine', amp: 0.14, attack: 0.002, curve: 10 })
    },
  },
  {
    id: 'feedback-reward-unlock', name: '解锁礼花', nameEn: 'Reward Unlock', category: 'feedback',
    description: '上行琶音加闪光，适合解锁与奖励揭晓。',
    actions: ['reward', 'unlock'], tags: ['解锁', '奖励'], volume: 0.42,
    synth: (b) => {
      ;[523, 659, 784, 1046, 1318].forEach((f, i) => addOsc(b, { start: i * 0.06, dur: 0.36, f0: f, wave: 'sine', amp: 0.42, attack: 0.003, curve: 9 }))
      addNoise(b, { start: 0.24, dur: 0.35, amp: 0.16, attack: 0.05, lowpass: 0.88, highpass: 0.6, seed: 51 })
    },
  },
  {
    id: 'feedback-level-up', name: '升级号角', nameEn: 'Level Up', category: 'feedback',
    description: '有推进感的升级音，适合成长与里程碑。',
    actions: ['reward', 'levelup'], tags: ['升级', '里程碑'], volume: 0.44,
    synth: (b) => {
      addOsc(b, { dur: 0.2, f0: 392, wave: 'triangle', amp: 0.45, attack: 0.004, curve: 6 })
      addOsc(b, { start: 0.14, dur: 0.22, f0: 523, wave: 'triangle', amp: 0.45, attack: 0.004, curve: 6 })
      addOsc(b, { start: 0.28, dur: 0.42, f0: 784, wave: 'triangle', amp: 0.5, attack: 0.004, curve: 7 })
      addOsc(b, { start: 0.28, dur: 0.42, f0: 1046, wave: 'sine', amp: 0.24, attack: 0.01, curve: 7 })
    },
  },
  {
    id: 'feedback-countdown-tick', name: '倒计时滴答', nameEn: 'Countdown Tick', category: 'feedback',
    description: '干脆的倒计时滴答声，适合倒数与限时提示。',
    actions: ['countdown', 'tick'], tags: ['倒计时', '节拍'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.045, f0: 1180, f1: 900, wave: 'triangle', amp: 0.55, attack: 0.001, curve: 20 })
      addNoise(b, { dur: 0.018, amp: 0.28, lowpass: 0.18, highpass: 0.82, seed: 52 })
    },
  },
  {
    id: 'feedback-countdown-end', name: '倒计时结束', nameEn: 'Countdown End', category: 'feedback',
    description: '三连音收束的倒计时结束提示。',
    actions: ['countdown', 'end'], tags: ['倒计时', '结束'], volume: 0.44,
    synth: (b) => {
      addOsc(b, { dur: 0.12, f0: 1319, wave: 'sine', amp: 0.5, attack: 0.002, curve: 10 })
      addOsc(b, { start: 0.11, dur: 0.12, f0: 1319, wave: 'sine', amp: 0.5, attack: 0.002, curve: 10 })
      addOsc(b, { start: 0.22, dur: 0.45, f0: 1760, wave: 'sine', amp: 0.55, attack: 0.003, curve: 8 })
    },
  },
  {
    id: 'feedback-loading-pulse', name: '加载脉冲', nameEn: 'Loading Pulse', category: 'feedback',
    description: '柔和循环脉冲，适合加载与等待状态。',
    actions: ['loading', 'loop'], tags: ['加载', '循环'], loop: true, volume: 0.3,
    synth: (b) => {
      addOsc(b, { dur: 0.9, f0: 220, f1: 330, wave: 'sine', amp: 0.35, attack: 0.22, curve: 2.5, vibrato: 0.015, vibratoRate: 2 })
      addOsc(b, { dur: 0.9, f0: 440, f1: 660, wave: 'sine', amp: 0.12, attack: 0.3, curve: 3 })
    },
  },

  // ---------- 氛围与质感 ----------
  {
    id: 'texture-bell-soft', name: '柔钟', nameEn: 'Bell Soft', category: 'texture',
    description: '温暖柔和的钟声，适合章节开始与情感落点。',
    actions: ['bell', 'chapter'], tags: ['钟声', '温暖'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 1.1, f0: 523, wave: 'sine', amp: 0.5, attack: 0.004, curve: 4 })
      addOsc(b, { dur: 0.8, f0: 1046, wave: 'sine', amp: 0.22, attack: 0.004, curve: 6 })
      addOsc(b, { dur: 0.6, f0: 1568, wave: 'sine', amp: 0.12, attack: 0.004, curve: 8 })
    },
  },
  {
    id: 'texture-marimba-note', name: '木琴单音', nameEn: 'Marimba Note', category: 'texture',
    description: '圆润木琴音，适合信息图卡片出现与轻松旁白。',
    actions: ['note', 'popup'], tags: ['木琴', '圆润'], volume: 0.42,
    synth: (b) => {
      addOsc(b, { dur: 0.4, f0: 523, wave: 'sine', amp: 0.6, attack: 0.003, curve: 8 })
      addOsc(b, { dur: 0.22, f0: 1046, wave: 'sine', amp: 0.24, attack: 0.002, curve: 14 })
      addNoise(b, { dur: 0.03, amp: 0.1, lowpass: 0.5, seed: 61 })
    },
  },
  {
    id: 'texture-synth-blip', name: '合成器点音', nameEn: 'Synth Blip', category: 'texture',
    description: '复古合成器 blip，适合科技界面与数据跳动。',
    actions: ['blip', 'data'], tags: ['合成器', '科技'], volume: 0.36,
    synth: (b) => {
      addOsc(b, { dur: 0.12, f0: 880, f1: 1320, wave: 'square', amp: 0.4, attack: 0.002, curve: 12 })
      addOsc(b, { dur: 0.12, f0: 440, f1: 660, wave: 'triangle', amp: 0.22, attack: 0.002, curve: 12 })
    },
  },
  {
    id: 'texture-bass-thump', name: '贝斯心跳', nameEn: 'Bass Thump', category: 'texture',
    description: '厚实低频脉冲，适合节奏铺垫与字幕强调。',
    actions: ['beat', 'impact'], tags: ['低频', '节奏'], volume: 0.5,
    synth: (b) => {
      addOsc(b, { dur: 0.34, f0: 82, f1: 44, wave: 'sine', amp: 0.9, attack: 0.006, curve: 6 })
      addNoise(b, { dur: 0.06, amp: 0.12, attack: 0.002, lowpass: 0.55, seed: 62 })
    },
  },
  {
    id: 'texture-glass-tap', name: '水晶碰杯', nameEn: 'Glass Chime', category: 'texture',
    description: '高亮水晶音，适合精致转场与品牌高光。',
    actions: ['sparkle', 'select'], tags: ['水晶', '高光'], volume: 0.4,
    synth: (b) => {
      addOsc(b, { dur: 0.65, f0: 2093, wave: 'sine', amp: 0.45, attack: 0.002, curve: 7 })
      addOsc(b, { dur: 0.5, f0: 3136, wave: 'sine', amp: 0.2, attack: 0.002, curve: 9 })
      addOsc(b, { dur: 0.3, f0: 1046, wave: 'sine', amp: 0.16, attack: 0.002, curve: 12 })
    },
  },
  {
    id: 'texture-paper-swipe', name: '翻纸', nameEn: 'Paper Swipe', category: 'texture',
    description: '纸张翻动摩擦声，适合书页与手账主题。',
    actions: ['swipe', 'transition'], tags: ['纸张', '翻页'], volume: 0.36,
    synth: (b) => {
      addNoise(b, { dur: 0.32, amp: 0.45, attack: 0.06, decay: 0.09, curve: 3.2, lowpass: 0.86, lowpassEnd: 0.55, highpass: 0.45, seed: 63 })
    },
  },
  {
    id: 'texture-camera-shutter', name: '胶片快门', nameEn: 'Film Shutter', category: 'texture',
    description: '带机械余韵的胶片快门，适合照片叙事与复古。',
    actions: ['shutter', 'click'], tags: ['胶片', '复古'], volume: 0.42,
    synth: (b) => {
      addNoise(b, { dur: 0.03, amp: 0.65, attack: 0.0004, decay: 0.02, curve: 25, lowpass: 0.25, highpass: 0.65, seed: 64 })
      addNoise(b, { start: 0.06, dur: 0.07, amp: 0.5, attack: 0.0004, decay: 0.04, curve: 16, lowpass: 0.45, highpass: 0.5, seed: 65 })
      addOsc(b, { start: 0.06, dur: 0.12, f0: 160, f1: 100, wave: 'sine', amp: 0.28, attack: 0.001, curve: 14 })
    },
  },
  {
    id: 'texture-vinyl-crackle', name: '黑胶底噪', nameEn: 'Vinyl Crackle', category: 'texture',
    description: '短片段黑胶爆豆声，适合怀旧与复古氛围。',
    actions: ['ambience', 'loop'], tags: ['黑胶', '底噪'], loop: true, volume: 0.24,
    synth: (b) => {
      addNoise(b, { dur: 1.2, amp: 0.16, attack: 0.15, decay: 0.12, curve: 1.2, lowpass: 0.86, highpass: 0.3, crackle: 0.025, seed: 66 })
      addOsc(b, { dur: 1.1, f0: 60, wave: 'sine', amp: 0.05, attack: 0.2, curve: 1.2 })
    },
  },
  {
    id: 'texture-heartbeat', name: '心跳', nameEn: 'Heartbeat', category: 'texture',
    description: '两拍心跳，适合紧张、情感与倒计时氛围。',
    actions: ['beat', 'ambience'], tags: ['心跳', '紧张'], volume: 0.46,
    synth: (b) => {
      addOsc(b, { dur: 0.18, f0: 78, f1: 46, wave: 'sine', amp: 0.85, attack: 0.008, curve: 9 })
      addOsc(b, { start: 0.24, dur: 0.22, f0: 68, f1: 40, wave: 'sine', amp: 0.66, attack: 0.01, curve: 8 })
    },
  },
  {
    id: 'texture-drone-swell', name: '氛围铺底', nameEn: 'Drone Swell', category: 'texture',
    description: '缓慢起伏的氛围长音，适合开场铺垫与转场。',
    actions: ['ambience', 'open'], tags: ['氛围', '铺底'], volume: 0.3,
    synth: (b) => {
      addOsc(b, { dur: 1.6, f0: 110, f1: 138, wave: 'sine', amp: 0.35, attack: 0.5, hold: 0.4, curve: 1.6 })
      addOsc(b, { dur: 1.6, f0: 165, f1: 207, wave: 'triangle', amp: 0.14, attack: 0.6, hold: 0.4, curve: 1.8 })
      addNoise(b, { dur: 1.5, amp: 0.14, attack: 0.6, decay: 0.1, curve: 1.4, lowpass: 0.92, highpass: 0.2, seed: 67 })
    },
  },
  {
    id: 'texture-chime-arpeggio', name: '风铃琶音', nameEn: 'Chime Arpeggio', category: 'texture',
    description: '一串轻柔风铃，适合结尾、成功与品牌收束。',
    actions: ['reward', 'success'], tags: ['风铃', '收束'], volume: 0.38,
    synth: (b) => {
      ;[784, 988, 1175, 1568].forEach((f, i) => addOsc(b, { start: i * 0.085, dur: 0.55, f0: f, wave: 'sine', amp: 0.4 - i * 0.04, attack: 0.003, curve: 8 }))
    },
  },
  {
    id: 'texture-digital-scan', name: '数字扫描', nameEn: 'Digital Scan', category: 'texture',
    description: '快速扫频的科技感数字音，适合加载与扫描动画。',
    actions: ['scan', 'loading'], tags: ['扫描', '科技'], volume: 0.34,
    synth: (b) => {
      for (let i = 0; i < 5; i += 1) {
        addOsc(b, { start: i * 0.075, dur: 0.06, f0: 700 + i * 240, f1: 1500 + i * 240, wave: 'sine', amp: 0.4, attack: 0.002, curve: 14 })
      }
      addNoise(b, { dur: 0.36, amp: 0.12, attack: 0.1, lowpass: 0.3, highpass: 0.75, seed: 68 })
    },
  },
]

const ACTION_PRESETS = [
  { action: 'click', label: '点击 / 按钮', primary: 'ui-click-soft', alternates: ['ui-click-hard', 'ui-tap-wood'] },
  { action: 'tap', label: '轻触 / 卡片', primary: 'ui-tap-glass', alternates: ['ui-tap-wood', 'ui-click-soft'] },
  { action: 'hover', label: '悬停 / 聚焦', primary: 'ui-hover-tick', alternates: ['ui-slider-tick'] },
  { action: 'toggle', label: '开关切换', primary: 'ui-toggle-on', alternates: ['ui-toggle-off', 'ui-select-chip'] },
  { action: 'select', label: '选中 / 勾选', primary: 'ui-select-chip', alternates: ['ui-checkbox-check', 'ui-tap-glass'] },
  { action: 'open', label: '弹出 / 展开', primary: 'ui-pop-open', alternates: ['ui-menu-open', 'motion-rise-air'] },
  { action: 'close', label: '收起 / 关闭', primary: 'ui-pop-close', alternates: ['ui-menu-close'] },
  { action: 'type', label: '打字 / 键盘', primary: 'typing-key-1', alternates: ['typing-key-2', 'typing-key-3'] },
  { action: 'delete', label: '删除 / 撤回', primary: 'typing-backspace', alternates: [] },
  { action: 'send', label: '发送消息', primary: 'typing-send', alternates: ['typing-message-pop'] },
  { action: 'reveal', label: '文字揭示', primary: 'typing-text-reveal', alternates: ['motion-rise-air', 'typing-stroke-write'] },
  { action: 'transition', label: '转场 / 换场', primary: 'motion-whoosh-soft', alternates: ['motion-whoosh-fast', 'motion-wind-gust', 'motion-whoosh-soft'] },
  { action: 'swipe', label: '滑动切换', primary: 'motion-swipe-left', alternates: ['motion-swipe-right', 'texture-paper-swipe'] },
  { action: 'impact', label: '重击 / 落点', primary: 'motion-impact-deep', alternates: ['motion-sub-drop', 'motion-impact-soft'] },
  { action: 'appear', label: '元素登场', primary: 'motion-rise-air', alternates: ['ui-pop-open', 'texture-marimba-note'] },
  { action: 'success', label: '成功 / 完成', primary: 'feedback-success-chime', alternates: ['feedback-success-pop', 'ui-copy-confirm', 'texture-chime-arpeggio'] },
  { action: 'error', label: '错误 / 失败', primary: 'feedback-error-buzz', alternates: ['feedback-error-double'] },
  { action: 'warning', label: '警告 / 提醒', primary: 'feedback-warning-beep', alternates: ['feedback-notify-ping'] },
  { action: 'notify', label: '通知 / 消息', primary: 'feedback-notify-ping', alternates: ['typing-message-pop'] },
  { action: 'reward', label: '奖励 / 解锁', primary: 'feedback-reward-unlock', alternates: ['feedback-coin-collect', 'motion-sparkle-shimmer', 'feedback-level-up'] },
  { action: 'countdown', label: '倒计时', primary: 'feedback-countdown-tick', alternates: ['feedback-countdown-end'] },
  { action: 'loading', label: '加载 / 循环', primary: 'feedback-loading-pulse', alternates: ['texture-digital-scan'] },
  { action: 'sparkle', label: '闪光 / 高光', primary: 'motion-sparkle-shimmer', alternates: ['texture-glass-tap', 'texture-bell-soft'] },
  { action: 'ambience', label: '氛围铺底', primary: 'texture-drone-swell', alternates: ['texture-vinyl-crackle', 'texture-heartbeat'] },
]

const DEFAULT_DURATION = { ui: 0.6, typing: 0.7, motion: 1.1, feedback: 1.3, texture: 2.1 }

/** 去掉末尾的静音尾巴，保留 12ms 自然收尾。 */
function trimTail(buf) {
  let last = buf.length - 1
  while (last > 0 && Math.abs(buf.data[last]) < 0.0008) last -= 1
  const keep = Math.min(buf.length, last + Math.round(0.012 * SR))
  if (keep >= buf.length) return buf
  return { length: keep, data: buf.data.slice(0, keep), durationSec: keep / SR }
}

const items = []
const problems = []
for (const entry of SFX) {
  const durationSec = entry.durationSec || DEFAULT_DURATION[entry.category] || 0.8
  const length = Math.max(1, Math.round(durationSec * SR))
  const working = { length, data: new Float32Array(length), durationSec: length / SR }
  try {
    entry.synth(working)
  } catch (error) {
    problems.push(`${entry.id}: ${error?.message || error}`)
    continue
  }
  normalize(working)
  const trimmed = trimTail(working)
  let peak = 0
  let rms = 0
  for (let i = 0; i < trimmed.length; i += 1) {
    const v = Math.abs(trimmed.data[i])
    peak = Math.max(peak, v)
    rms += v * v
  }
  rms = Math.sqrt(rms / trimmed.length)
  if (peak < 0.05 || rms < 0.003) {
    problems.push(`${entry.id}: 音频过轻（peak=${peak.toFixed(3)} rms=${rms.toFixed(4)}）`)
    continue
  }
  const peakAtSec = Number(peakTime(trimmed).toFixed(3))
  const finalDurationSec = Number(trimmed.durationSec.toFixed(3))
  writeWav(path.join(outDir, `${entry.id}.wav`), trimmed)
  items.push({
    id: entry.id,
    name: entry.name,
    nameEn: entry.nameEn,
    category: entry.category,
    categoryLabel: CATEGORIES.find((c) => c.id === entry.category)?.label || entry.category,
    description: entry.description,
    actions: entry.actions,
    tags: entry.tags,
    durationSec: finalDurationSec,
    peakAtSec,
    /** 建议：把音频起点放在动作点之前 peakAtSec 秒，让峰值落在动作上。 */
    align: 'peak',
    loop: Boolean(entry.loop),
    volume: entry.volume,
    path: `/sfx/${entry.id}.wav`,
    license: 'CC0-1.0',
    source: 'Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）',
  })
}
if (problems.length) {
  console.error(`音效库生成失败：\n- ${problems.join('\n- ')}`)
  process.exit(1)
}

const ts = `/**
 * 自建音效库（由 scripts/build-sfx-library.mjs 生成，请勿手改）。
 *
 * 全部音频为 Stepframe 原创程序化合成，CC0-1.0，可商用、可再分发。
 * 没有复制或引用任何第三方音效包 / 脚本；生成过程可审计、可重跑。
 * 动画模式按代码位置加音效：把音频起点放在动作时间点之前 peakAtSec 秒（start = anchor - peakAtSec），
 * 以 <audio id="sfx-xxx" src="/sfx/xxx.wav" data-start="..." data-duration="..." data-track-index="..." data-volume="..."> 写入工程。
 */

export interface SfxCategory {
  id: string
  label: string
  labelEn: string
}

export interface SfxTemplate {
  id: string
  name: string
  nameEn: string
  category: string
  categoryLabel: string
  description: string
  actions: string[]
  tags: string[]
  durationSec: number
  peakAtSec: number
  align: 'peak'
  loop: boolean
  volume: number
  path: string
  license: string
  source: string
}

export interface SfxActionPreset {
  action: string
  label: string
  primary: string
  alternates: string[]
}

export const SFX_CATEGORIES: SfxCategory[] = ${JSON.stringify(CATEGORIES, null, 2)}

export const SFX_TEMPLATES: SfxTemplate[] = ${JSON.stringify(items, null, 2)}

export const SFX_ACTION_PRESETS: SfxActionPreset[] = ${JSON.stringify(ACTION_PRESETS, null, 2)}

export const SFX_LIBRARY_META = {
  version: '1.0.0',
  generatedAt: ${JSON.stringify(new Date().toISOString())},
  license: 'CC0-1.0',
  origin: 'Stepframe original procedural synthesis',
  generator: 'scripts/build-sfx-library.mjs',
}

export function sfxById(id: string): SfxTemplate | undefined {
  return SFX_TEMPLATES.find((item) => item.id === id)
}

export function sfxTags(template: SfxTemplate): string[] {
  return [template.categoryLabel, ...template.tags]
}

/** 动作点 → 推荐音效（供模板库面板与动画模式提示词共用）。 */
export function sfxForAction(action: string): SfxTemplate[] {
  const preset = SFX_ACTION_PRESETS.find((item) => item.action === action)
  if (!preset) return []
  return [preset.primary, ...preset.alternates].map((id) => sfxById(id)).filter(Boolean) as SfxTemplate[]
}

/** 把动作锚点时间对齐到音频峰值：返回音频应开始的秒数（不早于 0 时可标记 preRoll）。 */
export function sfxCueStart(template: SfxTemplate, anchorSec: number): number {
  return Math.max(0, Number((anchorSec - template.peakAtSec).toFixed(3)))
}

export interface SfxAudioTagOptions {
  anchorSec: number
  trackIndex?: number
  volume?: number
  srcPrefix?: string
  idPrefix?: string
}

/** 生成可写入动效工程的 <audio> 标签，峰值与动作锚点对齐。 */
export function buildSfxAudioTag(template: SfxTemplate, options: SfxAudioTagOptions): string {
  const start = sfxCueStart(template, Number(options.anchorSec) || 0)
  const track = Number.isFinite(Number(options.trackIndex)) ? Number(options.trackIndex) : 8
  const volume = options.volume ?? template.volume
  const prefix = options.srcPrefix ?? ''
  const idPrefix = options.idPrefix ?? 'sfx'
  const fileName = template.path.split('/').pop() || \`\${template.id}.wav\`
  const src = prefix ? \`\${prefix.replace(/\\/?$/, '/')}\${fileName}\` : template.path
  return \`<audio id="\${idPrefix}-\${template.id}" src="\${src}" data-start="\${start.toFixed(3)}" data-duration="\${template.durationSec.toFixed(3)}" data-track-index="\${track}" data-volume="\${Number(volume).toFixed(2)}"></audio>\`
}

export function buildSfxPrompt(template: SfxTemplate): string {
  const preset = SFX_ACTION_PRESETS.find((item) => item.primary === template.id || item.alternates.includes(template.id))
  return [
    \`请使用音效库音效「\${template.name}」（\${template.id}）配合动画。\`,
    \`- 用途：\${template.description}\`,
    \`- 文件：\${template.path}；时长 \${template.durationSec}s；峰值在 \${template.peakAtSec}s；建议音量 \${template.volume}\`,
    \`- 动作标签：\${template.actions.join('、')}；分类：\${template.categoryLabel}\${preset ? \`；典型动作：\${preset.label}\` : ''}\`,
    \`- 按代码位置加音效：找到 GSAP 时间轴里动作发生的秒数 anchorSec，本音效峰值时间 peakAtSec = \${template.peakAtSec}s，把音频 <audio> 的 data-start 设为 anchorSec - peakAtSec = anchorSec - \${template.peakAtSec}（不早于 0），让峰值落在动作上；通过宿主 import_motion_asset（source 用 sfx:\${template.id}）或本地接口 /local/motion/import-sfx 把音频复制进工程后再写相对路径。\`,
    \`- 示例标签（锚点 0s）：\${buildSfxAudioTag(template, { anchorSec: template.peakAtSec, srcPrefix: './assets/sfx/' })}\`,
    \`- 许可证：\${template.license}（\${template.source}）\`,
  ].join('\\n')
}
`
fs.writeFileSync(path.join(root, 'src', 'features', 'template', 'sfxLibrary.ts'), ts)
fs.writeFileSync(
  path.join(outDir, 'manifest.json'),
  JSON.stringify(
    {
      schema: 1,
      version: '1.0.0',
      generatedAt: new Date().toISOString(),
      license: 'CC0-1.0',
      origin: 'Stepframe original procedural synthesis',
      generator: 'scripts/build-sfx-library.mjs',
      categories: CATEGORIES,
      actionPresets: ACTION_PRESETS,
      items,
    },
    null,
    2,
  ) + '\n',
)
console.log(`✓ 已生成 ${items.length} 条原创音效 → public/sfx/，目录写入 src/features/template/sfxLibrary.ts（总大小约 ${(items.reduce((sum, item) => sum + fs.statSync(path.join(outDir, `${item.id}.wav`)).size, 0) / 1024 / 1024).toFixed(1)} MB）`)
