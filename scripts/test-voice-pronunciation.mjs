/**
 * 配音注音回归（纯本地，不调用任何付费模型）。
 *
 * 覆盖：拼音输入解析、声调符号转换、多音字候选、规则过滤、
 * MiniMax `pronunciation_dict` 生成，以及语音请求体字段拼装。
 */
import assert from 'node:assert/strict'
import { createServer } from 'vite'

// api/voice.ts 会间接加载 api/config.ts（读取浏览器存储）；SSR 回归给最小存储壳。
const values = new Map()
const storage = {
  getItem: (key) => values.get(key) || null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
  clear: () => values.clear(),
}
globalThis.localStorage = storage
globalThis.sessionStorage = storage

const server = await createServer({
  server: { middlewareMode: true, watch: null },
  appType: 'custom',
  logLevel: 'error',
})

try {
  const voice = await server.ssrLoadModule('/src/features/voice/pronunciation.ts')
  const {
    PINYIN_TONES,
    parsePinyinInput,
    applyToneMark,
    formatPinyin,
    toNumberedPinyin,
    normalizePinyin,
    getToneLabel,
    getPinyinToneLabel,
    isHanChar,
    getPronunciationsForChar,
    countPronunciationOccurrences,
    getPronunciationOccurrenceAt,
    getPronunciationPosition,
    getPronunciationRuleKey,
    filterActivePronunciationRules,
    buildPronunciationDict,
  } = voice

  // 输入解析：无声调 / 数字声调 / 带调符号 / ü
  assert.deepEqual(
    { ...parsePinyinInput('zhong') },
    { raw: 'zhong', base: 'zhong', tone: null, empty: false, valid: true },
  )
  assert.equal(parsePinyinInput('').empty, true)
  assert.equal(parsePinyinInput('  ').empty, true)

  const numbered = parsePinyinInput('zhong4')
  assert.equal(numbered.base, 'zhong')
  assert.equal(numbered.tone, 4)
  assert.equal(numbered.valid, true)

  const marked = parsePinyinInput('zhòng')
  assert.equal(marked.base, 'zhong')
  assert.equal(marked.tone, 4)
  assert.equal(marked.valid, true)

  const spaced = parsePinyinInput(' lv 3 ')
  assert.equal(spaced.base, 'lv')
  assert.equal(spaced.tone, 3)
  assert.equal(spaced.valid, true)

  const umlaut = parsePinyinInput('lǜ')
  assert.equal(umlaut.base, 'lv')
  assert.equal(umlaut.tone, 4)
  assert.equal(umlaut.valid, true)

  const colonU = parsePinyinInput('nu:3')
  assert.equal(colonU.base, 'nv')
  assert.equal(colonU.tone, 3)

  assert.equal(parsePinyinInput('zhong6').valid, false)
  assert.equal(parsePinyinInput('abc').valid, false)
  assert.equal(parsePinyinInput('123').valid, false)
  assert.equal(parsePinyinInput('中').valid, false)

  // 声调符号输出
  assert.equal(applyToneMark('zhong', 1), 'zhōng')
  assert.equal(applyToneMark('zhong', 4), 'zhòng')
  assert.equal(applyToneMark('zhong', 5), 'zhong')
  assert.equal(applyToneMark('lv', 4), 'lǜ')
  assert.equal(applyToneMark('liu', 2), 'liú')
  assert.equal(applyToneMark('gui', 3), 'guǐ')
  assert.equal(formatPinyin('zhong4'), 'zhòng')
  assert.equal(formatPinyin('de5'), 'de')
  assert.equal(formatPinyin('zhong'), 'zhong', '未标声调时按轻声展示')
  assert.equal(formatPinyin('lue4'), 'lüè')
  assert.equal(parsePinyinInput('lue4').base, 'lve')
  assert.equal(formatPinyin('bad!'), '')

  assert.equal(toNumberedPinyin('zhong', 4), 'zhong4')
  assert.equal(normalizePinyin('zhòng'), 'zhong4')
  assert.equal(normalizePinyin('lv3'), 'lv3')
  assert.equal(normalizePinyin('zhong'), '')
  assert.equal(getToneLabel(1), '一声')
  assert.equal(getToneLabel(5), '轻声')
  assert.equal(getPinyinToneLabel('zhong4'), '四声')
  assert.equal(getPinyinToneLabel('de5'), '轻声')
  assert.equal(getPinyinToneLabel('de'), '轻声')

  assert.equal(PINYIN_TONES.length, 5)
  assert.deepEqual(PINYIN_TONES.map((item) => item.label), ['一声', '二声', '三声', '四声', '轻声'])

  // 汉字判定与多音字候选
  assert.equal(isHanChar('中'), true)
  assert.equal(isHanChar('A'), false)
  assert.equal(isHanChar('中国'), false)
  assert.equal(isHanChar('，'), false)

  const zhongReadings = getPronunciationsForChar('中')
  assert.equal(zhongReadings.length, 2)
  assert.deepEqual(zhongReadings.map((item) => item.pinyin), ['zhong1', 'zhong4'])
  assert.deepEqual(zhongReadings.map((item) => item.marked), ['zhōng', 'zhòng'])
  assert.equal(zhongReadings[1].label, '中奖 · 中意')
  assert.equal(getPronunciationsForChar('中').every((item) => item.toneLabel.length > 0), true)
  assert.equal(getPronunciationsForChar('好').length, 2)
  assert.equal(getPronunciationsForChar('一').length, 0, '非多音字交给用户手写拼音')

  // 规则过滤与 pronunciation_dict
  const rules = [
    { word: '中', pinyin: 'zhong4' },
    { word: '行', pinyin: 'hang2' },
    { word: '好', pinyin: 'hao4' },
  ]
  assert.deepEqual(
    filterActivePronunciationRules(rules, '命中目标，银行行长').map((item) => item.word),
    ['中', '行'],
  )
  assert.equal(filterActivePronunciationRules(rules, '').length, 0)

  assert.deepEqual(buildPronunciationDict(rules, '命中目标，银行行长'), {
    tone: ['中/(zhong4)', '行/(hang2)'],
  })
  assert.deepEqual(
    buildPronunciationDict(
      [
        { word: '重', pinyin: 'chong4' },
        { word: '重', pinyin: 'zhong4' },
      ],
      '重来',
    ),
    { tone: ['重/(chong4)'] },
    '同字规则只发送第一条',
  )
  assert.deepEqual(
    buildPronunciationDict([{ word: '处理', pinyin: 'chu3' }], '处理'),
    { tone: ['处理/(chu3)'] },
  )
  assert.equal(buildPronunciationDict([], '中'), undefined)
  assert.equal(buildPronunciationDict([{ word: '中', pinyin: 'zhong4' }], '行'), undefined)
  assert.equal(buildPronunciationDict([{ word: '中', pinyin: 'zhong' }], '中'), undefined)
  assert.equal(buildPronunciationDict([{ word: '中', pinyin: 'bad' }], '中'), undefined)
  assert.equal(buildPronunciationDict([{ word: '', pinyin: 'zhong4' }], '中'), undefined)

  // 位置定位：同一个字在不同位置分别记录，互不覆盖
  assert.equal(countPronunciationOccurrences('行走在银行', '行'), 2)
  assert.equal(getPronunciationOccurrenceAt('行走在银行', '行', 0), 0)
  assert.equal(getPronunciationOccurrenceAt('行走在银行', '行', 4), 1)
  assert.equal(getPronunciationPosition('行走在银行', '行', 0), 0)
  assert.equal(getPronunciationPosition('行走在银行', '行', 1), 4)
  assert.equal(getPronunciationPosition('行走在银行', '行', 2), -1)
  assert.equal(getPronunciationRuleKey({ word: '行', occurrence: 1 }), '行:1')
  assert.equal(getPronunciationRuleKey({ word: '行' }), '行:all')

  const occurrenceRules = [
    { word: '行', pinyin: 'xing2', occurrence: 0 },
    { word: '行', pinyin: 'hang2', occurrence: 1 },
  ]
  assert.deepEqual(
    filterActivePronunciationRules(occurrenceRules, '行走在银行').map((item) => getPronunciationRuleKey(item)),
    ['行:0', '行:1'],
  )
  assert.equal(
    filterActivePronunciationRules(occurrenceRules, '只有一处行').every((item) => item.occurrence === 0),
    true,
    '删除出现位置后索引越界的规则自动失效',
  )
  assert.deepEqual(buildPronunciationDict(occurrenceRules, '行走在银行'), {
    tone: ['行走/(xing2)走', '银行/银(hang2)'],
  })

  // 同一位置相同读音：仍发单字规则
  assert.deepEqual(
    buildPronunciationDict(
      [
        { word: '行', pinyin: 'xing2', occurrence: 0 },
        { word: '行', pinyin: 'xing2', occurrence: 1 },
      ],
      '行走在银行',
    ),
    { tone: ['行/(xing2)'] },
  )

  // 只标了同字其中一处时，只影响这一处
  assert.deepEqual(
    buildPronunciationDict([{ word: '行', pinyin: 'xing2', occurrence: 0 }], '行走在银行'),
    { tone: ['行走/(xing2)走'] },
  )

  // 相邻同字标了不同读音：用最小上下文词条同时表达
  assert.deepEqual(
    buildPronunciationDict(
      [
        { word: '行', pinyin: 'xing2', occurrence: 0 },
        { word: '行', pinyin: 'hang2', occurrence: 1 },
      ],
      '行行',
    ),
    { tone: ['行行/(xing2)(hang2)'] },
  )

  // 多个不同汉字分别标注（每次只改一个字，但一次任务可以有多条规则）
  assert.deepEqual(
    buildPronunciationDict(
      [
        { word: '中', pinyin: 'zhong4', occurrence: 0 },
        { word: '行', pinyin: 'hang2', occurrence: 0 },
        { word: '好', pinyin: 'hao4', occurrence: 0 },
      ],
      '我在中国银行工作，这很好。',
    ),
    {
      tone: ['中/(zhong4)', '行/(hang2)', '好/(hao4)'],
    },
  )

  // 请求体拼装：直接复用 api/voice.ts 的导出函数（不发请求）
  const voiceApi = await server.ssrLoadModule('/src/api/voice.ts')
  assert.equal(typeof voiceApi.buildSpeechRequestBody, 'function')
  const buildSpeechRequestBody = voiceApi.buildSpeechRequestBody
  const baseRequest = {
    model: 'MiniMax-Speech-2.8-hd',
    text: '命中目标',
    voice: { voiceId: 'v1', speed: 1, vol: 1, pitch: 0, emotion: '' },
    audio: { format: 'mp3', sampleRate: 32000, bitrate: 128000, channel: 1 },
    textNormalization: true,
    pronunciation: [{ word: '中', pinyin: 'zhong4' }],
  }
  const body = buildSpeechRequestBody(baseRequest)
  assert.deepEqual(body.pronunciation_dict, { tone: ['中/(zhong4)'] })
  assert.equal(body.text_normalization, true)
  assert.equal(body.stream, false)
  assert.equal(body.voice_setting.voice_id, 'v1')
  assert.equal('pronunciation_dict' in buildSpeechRequestBody({ ...baseRequest, pronunciation: [] }), false)

  const omitted = buildSpeechRequestBody({
    ...baseRequest,
    text: '没有这个字',
  })
  assert.equal('pronunciation_dict' in omitted, false)

  // 多条规则 + 同字不同位置同时透传
  const multiBody = buildSpeechRequestBody({
    ...baseRequest,
    text: '行走在银行',
    pronunciation: [
      { word: '行', pinyin: 'xing2', occurrence: 0 },
      { word: '行', pinyin: 'hang2', occurrence: 1 },
    ],
  })
  assert.deepEqual(multiBody.pronunciation_dict, {
    tone: ['行走/(xing2)走', '银行/银(hang2)'],
  })

  console.log('test-voice-pronunciation: ok')
} finally {
  await server.close()
}
