/**
 * 动画成片流水线的无付费回归：只测纯函数与本地文件，不触发真实渲染。
 * 需要端到端时用 npm run test:pipeline:integration（会真的跑 ffmpeg + Remotion）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  GRADE_PRESETS,
  concatSegments,
  probeMedia,
  solidClip,
  run,
  cuesToSrt,
  formatSrtTime,
  gradeFilterFromStats,
  measureAudioLevel,
  resolveGrade,
  safeJoin,
} from '../pipeline/core/media.mjs'
import { buildEdl, edlIssues, mapOutputToSource } from '../pipeline/core/edl.mjs'
import { buildFilmSpec, BASE_POLISH, SHOTCRAFT_POLISH } from '../pipeline/core/film.mjs'
import {
  charUnits,
  estimateCueLayout,
  frameMetrics,
  normalizeCueFonts,
  reviewTimes,
  SUBTITLE_TOP_LIMIT,
  summarizeBars,
} from '../pipeline/core/visual.mjs'
import { fallbackCues, normalizeStoryboard, splitWordsWithTiming } from '../pipeline/core/storyboard.mjs'
import { reviewSourceBounds } from '../pipeline/core/bounds.mjs'
import { findMidWordCuts, joinTokens, normalizeCjkPunctuation, parseAsrJson, splitLongCues } from '../pipeline/core/transcript.mjs'
import { alignShotsToNarration, applyNarrationTiming, matchNarrationTimes, narrationTotalDuration } from '../pipeline/core/align.mjs'
import { bundledBrowserPath, bundledToolPath } from '../server/local/motion.mjs'

let checks = 0
function check(name, fn) {
  fn()
  checks += 1
  console.log(`✓ ${name}`)
}

// ---------- 分镜 ----------
check('分镜：镜号唯一、时长累加、16:9 画幅', () => {
  const board = normalizeStoryboard({
    title: '测试片',
    aspect_ratio: '16:9',
    resolution: '1080P',
    shots: [
      { id: 'S01', duration: 3, prompt: '开场' },
      { id: 'S02', duration: 4.5 },
    ],
  })
  assert.equal(board.width, 1920)
  assert.equal(board.height, 1080)
  assert.equal(board.duration, 7.5)
  assert.deepEqual(board.shots.map((shot) => [shot.start, shot.end]), [[0, 3], [3, 7.5]])
})

check('分镜：9:16 与 768P 得到竖屏尺寸', () => {
  const board = normalizeStoryboard({
    aspect_ratio: '9:16',
    resolution: '768P',
    shots: [{ id: 'S01', duration: 3 }],
  })
  // resolution 是长边：竖屏 768P = 720×1280，和剪辑台导出、动效工程保持同一套尺寸。
  assert.equal(board.width, 720)
  assert.equal(board.height, 1280)
  assert.equal(board.resolution, '768P')
})

check('分镜：默认 2K，且支持 4K 横竖屏', () => {
  const hd = normalizeStoryboard({ shots: [{ id: 'S01', duration: 3 }] })
  assert.equal(hd.resolution, '2K')
  assert.deepEqual([hd.width, hd.height], [2560, 1440])
  const uhd = normalizeStoryboard({
    aspect_ratio: '16:9',
    resolution: '4K',
    shots: [{ id: 'S01', duration: 3 }],
  })
  assert.deepEqual([uhd.width, uhd.height], [3840, 2160])
  const vertical = normalizeStoryboard({
    aspect_ratio: '9:16',
    resolution: '4K',
    shots: [{ id: 'S01', duration: 3 }],
  })
  assert.deepEqual([vertical.width, vertical.height], [2160, 3840])
})

check('分镜：重复镜号与空分镜直接报错', () => {
  assert.throws(() => normalizeStoryboard({ shots: [] }), /至少需要 1 个镜头/)
  assert.throws(
    () => normalizeStoryboard({ shots: [{ id: 'S01', duration: 2 }, { id: 'S01', duration: 2 }] }),
    /镜号重复/,
  )
})

check('兜底字幕：按标点与中文两字切块，时间不重叠', () => {
  const words = splitWordsWithTiming('清晨的城市刚刚醒来，然后出发。', 0, 3)
  assert.ok(words.length >= 3)
  for (let index = 1; index < words.length; index += 1) {
    assert.ok(words[index].start >= words[index - 1].start)
  }
  assert.ok(Math.abs(words.at(-1).end - 3) < 0.001)
})

check('兜底字幕：没有 caption 的镜头不产生空字幕', () => {
  const board = normalizeStoryboard({ shots: [{ id: 'S01', duration: 2, caption: '一句话' }, { id: 'S02', duration: 2 }] })
  const cues = fallbackCues(board)
  assert.equal(cues.length, 1)
  assert.equal(cues[0].text, '一句话')
})

// ---------- 语音转写解析 ----------
const asrFixture = {
  result: { language: 'zh' },
  transcription: [
    {
      offsets: { from: 0, to: 1800 },
      text: ' 清晨的城市刚刚醒来，',
      tokens: [
        { text: '[_BEG_]', offsets: { from: 0, to: 0 } },
        { text: '清', offsets: { from: 100, to: 300 } },
        { text: '晨', offsets: { from: 300, to: 500 } },
        { text: '的', offsets: { from: 500, to: 700 } },
        { text: '城', offsets: { from: 700, to: 900 } },
        { text: '市', offsets: { from: 900, to: 1100 } },
        { text: '刚', offsets: { from: 1100, to: 1300 } },
        { text: '刚', offsets: { from: 1300, to: 1500 } },
        { text: '醒', offsets: { from: 1500, to: 1700 } },
        { text: '来', offsets: { from: 1700, to: 1800 } },
        { text: '[_TT_1800]', offsets: { from: 1800, to: 1800 } },
      ],
    },
    {
      offsets: { from: 2000, to: 2400 },
      text: '然后出发。',
      tokens: [],
    },
  ],
}

check('语音：丢弃特殊 token，保留逐字时间', () => {
  const parsed = parseAsrJson(asrFixture)
  assert.equal(parsed.language, 'zh')
  assert.equal(parsed.cues.length, 2)
  assert.equal(parsed.cues[0].text, '清晨的城市刚刚醒来，')
  assert.equal(parsed.words.length, 12)
  assert.equal(parsed.words[0].text, '清')
  assert.equal(parsed.words[0].start, 0.1)
  assert.equal(parsed.words.at(-1).end, 2.4)
})

check('语音：没有 token 时按段内字数分配时间', () => {
  const parsed = parseAsrJson(asrFixture)
  const cue = parsed.cues[1]
  assert.ok(cue.words.length >= 2)
  assert.ok(cue.words[0].start >= 2 && cue.words.at(-1).end <= 2.41)
})

check('语音：切点落在字中间会被报告', () => {
  const board = normalizeStoryboard({
    shots: [{ id: 'S01', duration: 1.2 }, { id: 'S02', duration: 2 }],
  })
  const parsed = parseAsrJson(asrFixture)
  const issues = findMidWordCuts(board.shots, parsed.words)
  assert.equal(issues.length, 1)
  assert.equal(issues[0].shotId, 'S02')
})

check('语音：切在标点停顿里不算切在字中间', () => {
  const board = normalizeStoryboard({
    shots: [{ id: 'S01', duration: 2 }, { id: 'S02', duration: 2 }],
  })
  const issues = findMidWordCuts(board.shots, [
    { text: '。', start: 1.9, end: 2.1 },
    { text: '下', start: 2.2, end: 2.4 },
  ])
  assert.equal(issues.length, 0)
})

check('语音：整段旁白按句读与时长切成多条字幕', () => {
  const words = []
  const text = '第一幕,清晨的城市刚刚醒来。第二幕,咖啡在杯子里打着转。第三幕,我们出发去很远的地方。'
  let t = 0
  for (const char of text) {
    words.push({ text: char, start: t, end: t + 0.2 })
    t += 0.22
  }
  const cues = splitLongCues([{ start: 0, end: t, text, words }])
  assert.ok(cues.length >= 3, JSON.stringify(cues.map((cue) => cue.text)))
  assert.ok(cues.every((cue) => cue.text.length <= 20), JSON.stringify(cues.map((cue) => cue.text)))
  assert.ok(cues.every((cue) => cue.end - cue.start <= 4.6))
  // 切点必须落在句读上，不能把句子截成半个词。
  assert.ok(cues.every((cue) => /[。！？,，]$/.test(cue.text.trim())))
})

check('语音：中文行半角标点转全角，英文与小数保持原样', () => {
  assert.equal(normalizeCjkPunctuation('版本 3.5,更新了;再试?'), '版本 3.5，更新了；再试？')
  assert.equal(normalizeCjkPunctuation('v3.5, ok?'), 'v3.5, ok?')
})

check('语音：拉丁词之间补空格，中文和标点不补', () => {
  assert.equal(joinTokens([{ text: 'Hello' }, { text: 'world' }, { text: ',' }]), 'Hello world,')
  assert.equal(joinTokens([{ text: '清' }, { text: '晨' }, { text: '，' }, { text: '出发' }]), '清晨，出发')
})

// ---------- 调色 ----------
check('调色：所有校正都在 ±8% 附近且无偏色', () => {
  const filter = gradeFilterFromStats({ yMean: 0.2, yRange: 0.3, satMean: 0.1 })
  assert.match(filter, /^eq=/)
  const contrast = Number((filter.match(/contrast=([\d.]+)/) || [])[1] || 1)
  const gamma = Number((filter.match(/gamma=([\d.]+)/) || [])[1] || 1)
  const saturation = Number((filter.match(/saturation=([\d.]+)/) || [])[1] || 1)
  assert.ok(contrast >= 0.94 && contrast <= 1.08)
  assert.ok(gamma >= 0.94 && gamma <= 1.1)
  assert.ok(saturation >= 0.94 && saturation <= 1.06)
  assert.ok(!/colorbalance|curves/.test(filter))
})

check('调色：预设名与原始 filter 都能解析', () => {
  assert.equal(resolveGrade('subtle'), GRADE_PRESETS.subtle)
  assert.equal(resolveGrade('auto'), '__AUTO__')
  assert.equal(resolveGrade('eq=contrast=1.1'), 'eq=contrast=1.1')
  assert.equal(resolveGrade(''), '')
})

// ---------- EDL ----------
check('EDL：输出区间连续，能反查源时间', () => {
  const board = normalizeStoryboard({
    shots: [
      { id: 'S01', duration: 2, source: '/tmp/a.mp4' },
      { id: 'S02', duration: 3, source: '/tmp/b.mp4', sourceStart: 1 },
    ],
  })
  const edl = buildEdl(board)
  assert.deepEqual(edlIssues(edl), [])
  const trace = mapOutputToSource(edl, 2.5)
  assert.equal(trace.shotId, 'S02')
  assert.equal(trace.sourceTime, 1.5)
})

check('EDL：没有素材的镜头保留为图形层', () => {
  const board = normalizeStoryboard({ shots: [{ id: 'S01', duration: 2 }] })
  const edl = buildEdl(board)
  assert.equal(edl.ranges[0].sourceKind, 'none')
  assert.equal(edl.ranges[0].source, '')
})

// ---------- Remotion 参数 ----------
check('FilmSpec：第 4/5 步共用时间轴，只差 polish', () => {
  const board = normalizeStoryboard({
    shots: [{ id: 'S01', duration: 2, caption: '第一句' }, { id: 'S02', duration: 2, caption: '第二句' }],
  })
  const base = buildFilmSpec(board, [], { polish: BASE_POLISH })
  const final = buildFilmSpec(board, [], { polish: SHOTCRAFT_POLISH })
  assert.equal(base.duration, 4)
  assert.equal(base.cues.length, 2)
  assert.deepEqual(base.shots.map((shot) => shot.id), ['S01', 'S02'])
  assert.equal(base.polish.grain, 0)
  assert.ok(final.polish.grain > base.polish.grain)
  assert.ok(final.polish.vignette > base.polish.vignette)
})

// ---------- 成片视觉审查 ----------
check('视觉审查：短字幕两行以内、停在画面下部安全区', () => {
  const layout = estimateCueLayout({ text: '清晨的城市刚刚醒来' }, { width: 1920, height: 1080 })
  assert.ok(layout.lines <= 2, JSON.stringify(layout))
  assert.ok(layout.topRatio >= SUBTITLE_TOP_LIMIT, JSON.stringify(layout))
  assert.equal(charUnits('中'), 1)
  assert.ok(charUnits('A') < 0.6)
})

check('视觉审查：超长字幕在渲染前被收紧字号，不进入画面中部', () => {
  const long =
    '这是一句特别特别长的字幕用来测试排版规则会不会把字号收紧到两行以内并且稳定留在画面下部安全区里同时还不能压到人物脸部也不能超出左右安全边距'
  const { cues, adjustments } = normalizeCueFonts([{ start: 0, end: 4, text: long }], {
    width: 1280,
    height: 720,
  })
  const layout = estimateCueLayout(cues[0], { width: 1280, height: 720 })
  assert.ok(cues[0].fontSize <= 38, JSON.stringify(cues[0]))
  assert.ok(layout.lines <= 2, JSON.stringify(layout))
  assert.ok(layout.topRatio >= SUBTITLE_TOP_LIMIT, JSON.stringify(layout))
  assert.equal(adjustments.length, 1)
})

check('视觉审查：FilmSpec 带字号与排版调整记录', () => {
  const board = normalizeStoryboard({ shots: [{ id: 'S01', duration: 2, caption: '一句很短的字幕' }] })
  const spec = buildFilmSpec(board, [], {})
  assert.ok(spec.cues[0].fontSize >= 27)
  assert.ok(Array.isArray(spec.layoutAdjustments))
})

check('视觉审查：黑边与空帧能从抽帧指标里识别', () => {
  const width = 320
  const height = 180
  const flat = Buffer.alloc(width * height * 3, 128)
  const uniform = frameMetrics(flat, width, height)
  assert.equal(uniform.bars.top, 0)
  assert.equal(uniform.std, 0)

  const barred = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = y < height * 0.2 ? 0 : 128
      const index = (y * width + x) * 3
      barred[index] = value
      barred[index + 1] = value
      barred[index + 2] = value
    }
  }
  const letterboxed = frameMetrics(barred, width, height)
  assert.ok(letterboxed.bars.top > 0.15, JSON.stringify(letterboxed.bars))

  // 深色主题底（#0d0f12 亮度约 14）有内容，不是黑边；否则自动裁切会切掉底部字幕。
  const darkTheme = Buffer.alloc(width * height * 3)
  for (let index = 0; index < darkTheme.length; index += 3) {
    darkTheme[index] = 13
    darkTheme[index + 1] = 15
    darkTheme[index + 2] = 18
  }
  const dark = frameMetrics(darkTheme, width, height)
  assert.equal(dark.bars.top, 0, JSON.stringify(dark.bars))
  assert.equal(dark.bars.bottom, 0, JSON.stringify(dark.bars))

  const black = frameMetrics(Buffer.alloc(width * height * 3, 0), width, height)
  assert.ok(black.mean < 8 && black.std < 6, JSON.stringify(black))
})

check('视觉审查：抽样时间覆盖每条字幕中点', () => {
  const times = reviewTimes(10, [{ start: 2, end: 4 }, { start: 6, end: 8 }], { samples: 4 })
  assert.ok(times.includes(3))
  assert.ok(times.includes(7))
  assert.ok(times.every((time) => time >= 0 && time < 10))
})

check('视觉审查：深色片头标题带不会被误判成黑边', () => {
  const zero = { top: 0, bottom: 0, left: 0, right: 0 }
  const frames = Array.from({ length: 7 }, (_, index) => ({
    bars: index === 1 ? { ...zero, top: 0.3 } : zero,
  }))
  const titleCard = summarizeBars(frames)
  assert.equal(titleCard.letterbox, false)
  assert.equal(titleCard.bars.top, 0)

  const letterboxed = Array.from({ length: 7 }, () => ({
    bars: { top: 0.12, bottom: 0.12, left: 0, right: 0 },
  }))
  const bars = summarizeBars(letterboxed)
  assert.equal(bars.letterbox, true)
  assert.equal(bars.vertical, true)
  assert.ok(bars.bars.top > 0.1)
})

// ---------- 版面边界审查 ----------
check('边界审查：文字超出画幅判为 error', () => {
  const source = `<div data-width="1920" data-height="1080"><svg viewBox="0 0 1920 1080">
    <rect width="1920" height="1080" fill="#fff5dd" />
    <text x="1890" y="540" font-size="80">右边超出去的一句话</text>
  </svg></div>`
  const findings = reviewSourceBounds(source)
  assert.equal(findings.length, 1)
  assert.equal(findings[0].code, 'text-outside-canvas')
  assert.equal(findings[0].severity, 'error')
})

check('边界审查：文字被自己的底色卡片裁切判为 warning', () => {
  const source = `<div data-width="1920" data-height="1080"><svg viewBox="0 0 1920 1080">
    <rect width="1920" height="1080" fill="#fff5dd" />
    <rect x="600" y="292" width="300" height="120" rx="24" fill="#fff5dd" />
    <text x="750" y="360" text-anchor="middle" font-size="52">安全检查项五个字</text>
  </svg></div>`
  const findings = reviewSourceBounds(source)
  assert.ok(findings.some((item) => item.code === 'text-outside-card' && item.severity === 'warning'))
})

check('边界审查：文字在卡片内不误报', () => {
  const source = `<div data-width="1920" data-height="1080"><svg viewBox="0 0 1920 1080">
    <rect width="1920" height="1080" fill="#fff5dd" />
    <rect x="1240" y="604" width="330" height="118" rx="26" fill="#ff476c" />
    <text x="1405" y="678" text-anchor="middle" font-size="40">100+ 道题</text>
  </svg></div>`
  assert.deepEqual(reviewSourceBounds(source), [])
})

// ---------- 字幕文件 ----------
check('SRT：时间格式与毫秒进位正确', () => {
  assert.equal(formatSrtTime(0), '00:00:00.000')
  assert.equal(formatSrtTime(1.9996), '00:00:02.000')
  assert.equal(formatSrtTime(3672.5), '01:01:12.500')
  const srt = cuesToSrt([{ start: 0, end: 1, text: '你好' }])
  assert.match(srt, /^1\n00:00:00\.000 --> 00:00:01\.000\n你好\n$/)
})

// ---------- 打包完整性 ----------
check('打包：本地语音模型、Remotion bundle 都随 App 分发', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const files = pkg.build.files.join('\n')
  assert.match(files, /pipeline\/remotion\/bundle/)
  const resources = JSON.stringify([
    ...(pkg.build.extraResources || []),
    ...(pkg.build.mac?.extraResources || []),
    ...(pkg.build.win?.extraResources || []),
  ])
  assert.match(resources, /asr\/bin\/stepframe-asr/)
  assert.match(resources, /stepframe-asr\.exe/)
  assert.match(resources, /stepframe-asr-v1\.bin/)
  // 权重可以随包分发（MIT），但第三方许可声明必须一起进包。
  assert.match(resources, /THIRD-PARTY-NOTICES/), 'ASR 许可是商用分发前提'
  assert.ok(!/whisper|ggml/.test(resources), 'App 资源名里不能出现上游引擎/权重名')
  assert.ok(pkg.dependencies['@remotion/renderer'], '运行时渲染需要 @remotion/renderer')
  assert.match(pkg.scripts['app:pack'], /prepare:pipeline/)
  assert.match(pkg.scripts['app:dmg'], /prepare:pipeline/)
  assert.match(pkg.scripts['app:win'], /prepare:pipeline -- --win/)
  assert.match(pkg.scripts['app:all'], /prepare:pipeline -- --all/)
  // 默认合成必须是仓库内文件，不能再引用被 gitignore 的 generated/ 目录。
  const film = fs.readFileSync(new URL('../pipeline/remotion/src/Film.tsx', import.meta.url), 'utf8')
  assert.ok(!film.includes("generated/film"), 'Film.tsx 不能依赖未入库的 generated/film')
  assert.ok(fs.existsSync(new URL('../pipeline/remotion/src/defaultFilm.ts', import.meta.url)))
  assert.equal(
    pkg.build.mac.hardenedRuntime,
    true,
    '正式签名必须开启 hardened runtime 才能公证',
  )
  assert.ok(!('identity' in pkg.build.mac), '不能写死 ad-hoc 签名，否则会绕过 Developer ID 证书')
  assert.ok(
    fs.existsSync(new URL('../build/entitlements.mac.plist', import.meta.url)),
    'macOS 公证需要 entitlements 文件',
  )
  assert.match(pkg.scripts['app:dmg'], /package-app\.mjs/)
  assert.match(pkg.scripts['app:all'], /package-app\.mjs/)
  assert.match(pkg.scripts['verify:signing'], /verify-signing\.mjs/)
})

// ---------- 渲染容错 ----------
check('渲染：Remotion 超时重试，失败仍保留字幕', () => {
  const source = fs.readFileSync(new URL('../server/local/pipeline.mjs', import.meta.url), 'utf8')
  assert.match(source, /timeoutInMilliseconds = 240_000/, '首次渲染不能沿用 30s 默认超时')
  assert.match(source, /concurrency: 1/, '重试要降并发，避开并发抓帧卡死')
  assert.match(source, /timeoutInMilliseconds: 300_000/, '重试要放宽单帧超时')
  assert.match(source, /renderRemotionWithRetry/, 'Remotion 失败必须重试一次')
  assert.match(source, /fallbackToRoughWithSubtitles/, '重试失败要退回粗剪并烧字幕')
  assert.match(source, /reportNotes/, '降级交付必须写进自检说明')
})

// ---------- 路径安全 ----------
check('路径：不允许越出任务目录', () => {
  const base = path.join(os.tmpdir(), 'pipeline-base')
  assert.equal(safeJoin(base, '../etc/passwd'), '')
  assert.equal(safeJoin(base, 'final.mp4'), path.join(base, 'final.mp4'))
  assert.equal(safeJoin(base, 'a/../../b'), '')
})

// ---------- 静音检测 ----------
const ffmpeg = (await import('ffmpeg-static')).default || 'ffmpeg'
if (ffmpeg && fs.existsSync(ffmpeg)) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-audio-level-'))
  const silent = path.join(dir, 'silent.wav')
  const tone = path.join(dir, 'tone.wav')
  await run(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1', silent])
  await run(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=16000', '-t', '1', tone])
  const silentLevel = await measureAudioLevel(silent, { ffmpeg })
  const toneLevel = await measureAudioLevel(tone, { ffmpeg })
  check('音轨：静音峰值低于 -60dB，有声片段能被识别', () => {
    assert.ok(silentLevel.max < -60, `静音峰值应低于 -60dB，实际 ${silentLevel.max}`)
    assert.ok(toneLevel.max > -30, `正弦波峰值应高于 -30dB，实际 ${toneLevel.max}`)
  })
  fs.rmSync(dir, { recursive: true, force: true })
}

// ---------- 转写提示 ----------
{
  const { asrNarrationHint } = await import('../server/local/pipeline.mjs')
  check('转写：已知旁白作为初始提示，纠正同音字', () => {
    const board = normalizeStoryboard({
      title: '提示',
      shots: [{ id: 'S01', duration: 3, caption: '洞察表现，从容选择' }],
    })
    assert.equal(asrNarrationHint(board, '榜单一目了然，洞察表现'), '榜单一目了然，洞察表现')
    assert.equal(asrNarrationHint(board, ''), '洞察表现，从容选择')
    assert.ok(asrNarrationHint(board, '旁'.repeat(2000)).length <= 600, '提示必须截断，避免撑爆上下文')
  })
  const { correctWithNarration } = await import('../pipeline/core/transcript.mjs')
  check('转写：已知旁白校正同音字但保留时间戳', () => {
    const text = '拆开模型列表几十家服务商'
    const parsed = {
      language: 'zh',
      cues: [{
        start: 0.23,
        end: 3.22,
        text,
        words: [...text].map((ch, index) => ({
          text: ch,
          start: Number((0.23 + index * 0.2).toFixed(2)),
          end: Number((0.43 + index * 0.2).toFixed(2)),
        })),
      }],
      words: [],
    }
    const fixed = correctWithNarration(parsed, '打开模型列表几十家服务商，')
    assert.equal(fixed.cues[0].text, '打开模型列表几十家服务商')
    assert.equal(fixed.cues[0].start, 0.23, '时间戳不能改')
    assert.equal(fixed.cues[0].words[0].end, 0.43, '逐字时间不能改')
    assert.equal(fixed.correction.applied, true)
    assert.equal(fixed.words.length, text.length, '扁平词表要跟着更新')
    const unrelated = correctWithNarration(parsed, '今天天气不错我们出门散步去吧')
    assert.equal(unrelated.cues[0].text, text, '旁白差异过大时不能硬套')
    assert.equal(unrelated.correction.applied, false)
  })
}

// ---------- 配音优先对齐 ----------
check('配音优先：句读对齐把切点放到下一句开口前，且不切在上一句最后一个字之前', () => {
  const lines = ['第一句话先说清楚。', '第二句话再接上。', '最后收个尾。']
  const words = []
  const timings = [
    [0.2, 2.4], [2.8, 4.6], [5.2, 6.4],
  ]
  lines.forEach((line, index) => {
    const chars = [...line.replace(/[，。！？；：、,.!?;:…—·"'“”‘’（）()【】\[\]《》<>~～|/\\-\s]/g, '')]
    const [start, end] = timings[index]
    const span = (end - start) / chars.length
    chars.forEach((ch, charIndex) => {
      words.push({ text: ch, start: start + span * charIndex, end: start + span * (charIndex + 1) })
    })
  })
  const match = matchNarrationTimes(lines, words)
  assert.ok(match && match.times.length === 3)
  assert.ok(match.similarity > 0.9)
  const aligned = alignShotsToNarration(lines.map((_, index) => ({ id: `S0${index + 1}` })), lines, words, { totalDuration: 7 })
  assert.equal(aligned.applied, true)
  assert.equal(aligned.shots[0].start, 0)
  assert.ok(aligned.shots[0].end <= 2.8, '第一刀要在第二句开口前')
  assert.ok(aligned.shots[0].end >= 2.4 + 0.05, '第一刀不能早于第一句最后一个字')
  assert.ok(Math.abs(aligned.shots[2].end - 7) < 0.01, '末镜要覆盖到音轨结尾')
})

check('配音优先：逐句 voiceStart 优先于 ASR 时间', () => {
  const lines = ['甲句。', '乙句。']
  const words = [
    { text: '甲', start: 3.0, end: 3.4 }, { text: '句', start: 3.4, end: 3.8 },
    { text: '乙', start: 4.2, end: 4.6 }, { text: '句', start: 4.6, end: 5.0 },
  ]
  const shots = [
    { id: 'S01', voiceStart: 0.1 },
    { id: 'S02', voiceStart: 4.0 },
  ]
  const aligned = alignShotsToNarration(shots, lines, words, { totalDuration: 5.2 })
  assert.equal(aligned.applied, true)
  assert.equal(aligned.shots[0].start, 0)
  assert.ok(Math.abs(aligned.shots[0].end - 3.94) < 0.02, '切点贴住逐句真实开口，不用 ASR 的 4.2')
})

check('配音优先：ASR 句尾漂移时，逐句 voiceStart 仍决定切点', () => {
  const shots = [
    { id: 'S11', voiceStart: 48.913 },
    { id: 'S12', voiceStart: 52.599 },
  ]
  const words = [
    { text: '选', start: 49.0, end: 49.3 }, { text: '模', start: 49.3, end: 49.6 },
    { text: '型', start: 49.6, end: 49.9 }, { text: '合', start: 55.0, end: 55.3 },
    { text: '上', start: 55.3, end: 55.6 },
  ]
  const match = matchNarrationTimes(['选模型。', '合上。'], words)
  const aligned = applyNarrationTiming(shots, match, { totalDuration: 57.8 })
  assert.equal(aligned.shots[1].start, 52.539, '第二镜必须从真实 voiceStart 前 0.06s 开始')
  assert.ok(aligned.shots[1].duration > 5, '末镜不能被 ASR 漂移压到两秒多')
})

check('配音优先：成片总时长等于旁白音轨，不被 ASR 末字撑长', () => {
  assert.equal(narrationTotalDuration({ audioDuration: 44.97, lastWordEnd: 44.97 }), 44.97)
  assert.equal(narrationTotalDuration({ audioDuration: 0, lastWordEnd: 3.2 }), 3.75)
})

check('配音优先：相似度太低时不改时长，只报原因', () => {
  const result = alignShotsToNarration(
    [{ id: 'S01' }, { id: 'S02' }],
    ['完全不同的两句话。', '第二句也不一样。'],
    [{ text: '毫', start: 0, end: 0.2 }, { text: '无', start: 0.2, end: 0.4 }, { text: '关', start: 0.4, end: 0.6 }, { text: '系', start: 0.6, end: 0.8 }],
    { totalDuration: 4 },
  )
  assert.equal(result.applied, false)
  assert.ok(result.reason, '失败要给出可读原因')
  assert.equal(result.shots.length, 2, '失败时不改动镜头')
})

// ---------- 可选集成 ----------
const integration = process.argv.includes('--integration')
if (integration) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-pipeline-'))
  const board = normalizeStoryboard({
    title: '集成测试',
    shots: [
      { id: 'S01', duration: 2, caption: '第一镜' },
      { id: 'S02', duration: 2, caption: '第二镜' },
    ],
  })
  process.env.ONESTEP_DATA_DIR = dir
  let server
  try {
    const { startServer } = await import('../server/local/server.mjs')
    const { selectComposition, renderMedia } = await import('@remotion/renderer')
    const browserExecutable = process.env.REMOTION_BROWSER_EXECUTABLE || bundledBrowserPath()
    assert.ok(browserExecutable, '请先执行 npm run prepare:runtime 或指定 REMOTION_BROWSER_EXECUTABLE')
    server = await startServer({ port: 0, open: false, quiet: true })
    const clips = []
    const size = { width: 640, height: 360, fps: 30 }
    for (const shot of board.shots) {
      clips.push(await solidClip(path.join(dir, shot.id + '.mp4'), {
        ...size, ffmpeg, color: shot.id === 'S01' ? '#1f3a4d' : '#4d3323', duration: shot.duration,
      }))
    }
    await concatSegments(clips, path.join(dir, 'generated', 'rough.mp4'), { ffmpeg })
    const inputProps = buildFilmSpec({ ...board, ...size }, [], {
      video: server.url + '/generated/rough.mp4',
    })
    const options = {
      serveUrl: path.resolve('pipeline/remotion/bundle'), inputProps, browserExecutable, logLevel: 'error',
    }
    const composition = await selectComposition({ ...options, id: 'Film' })
    const outputLocation = path.join(dir, 'final.mp4')
    await renderMedia({ ...options, composition, outputLocation, codec: 'h264', concurrency: 2 })
    const result = await probeMedia(outputLocation, { ffprobe: bundledToolPath('ffprobe') || 'ffprobe' })
    assert.equal(result.width, size.width)
    assert.equal(result.height, size.height)
    assert.equal(result.fps, size.fps)
    assert.ok(Math.abs(result.duration - board.duration) < 0.1)
    console.log('✓ 集成：ffmpeg 拼接两镜，通过本地服务读取素材，Remotion 渲染并校验成片')
  } finally {
    await server?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

console.log(`\n动画流水线回归通过：${checks} 项`)
