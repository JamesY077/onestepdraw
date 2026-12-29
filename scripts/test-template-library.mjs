#!/usr/bin/env node
/**
 * 模板库定期更新机制 + 音效库回归。
 *
 * 覆盖：
 * 1) public/template-library.json 清单字段与当前数量一致；
 * 2) createTemplateLibraryService 初始化、重复检查、远程清单发现新版本、非法远程清单容错；
 * 3) /local/templates/status|check 本机接口与 24h 调度间隔；
 * 4) 音效库提示词、动作峰值对齐与 <audio> 标签契约；
 * 5) /local/motion/import 支持 sfx:<id> 白名单导入。
 */

import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import {
  createTemplateLibraryService,
  countsSummary,
  validateTemplateLibraryManifest,
} from '../server/local/templateLibrary.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-template-library-'))

try {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public', 'template-library.json'), 'utf8'))
  assert.equal(manifest.schema, 1)
  assert.match(manifest.libraryVersion, /^\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/)
  assert.ok(manifest.updatedAt && !Number.isNaN(Date.parse(manifest.updatedAt)))
  assert.ok(manifest.counts.sfx >= 61, '音效库至少收录 61 条')
  assert.ok(Array.isArray(manifest.changelog) && manifest.changelog.length >= 1)
  assert.match(countsSummary(manifest.counts), /精选 \d+ · 动效 \d+ · 音效 \d+/)
  assert.ok(!/转场/.test(countsSummary(manifest.counts)), '模板库清单不再包含转场库')
  assert.throws(() => validateTemplateLibraryManifest({ schema: 2 }), /不支持的模板库清单版本/)
  console.log(`✓ 模板库清单：v${manifest.libraryVersion} · ${countsSummary(manifest.counts)}`)

  /* ------------------------- 更新服务：初始化 / 周期检查 ------------------------- */
  const serviceDirs = []
  const makeService = (fetchImpl = fetch) => {
    const dataDir = fs.mkdtempSync(path.join(tempRoot, 'state-'))
    serviceDirs.push(dataDir)
    return {
      dataDir,
      service: createTemplateLibraryService({ rootDir: root, dataDir, fetchImpl }),
    }
  }

  const remoteManifest = {
    ...manifest,
    libraryVersion: '2099.01.01.1',
    changelog: [{ version: '2099.01.01.1', at: '2099-01-01T00:00:00.000Z', summary: '远程新增 3 条音效' }],
  }
  const requests = []
  const { service, dataDir: stateDir } = makeService(async (url) => {
    requests.push(String(url))
    return new Response(JSON.stringify(remoteManifest), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  const initial = service.status()
  assert.equal(initial.manifest.libraryVersion, manifest.libraryVersion)
  assert.equal(initial.state.installedVersion, '')
  assert.equal(initial.intervalMs, 24 * 60 * 60 * 1000)

  const first = await service.check({ force: true, trigger: 'startup' })
  assert.equal(first.state.lastResult.status, 'updated')
  assert.equal(first.state.lastResult.trigger, 'startup')
  assert.equal(first.state.installedVersion, manifest.libraryVersion)
  assert.equal(first.state.history.length, 1)
  assert.match(first.state.history[0].summary, /初始化/)
  assert.ok(fs.existsSync(path.join(stateDir, 'template-library-state.json')), '检查状态应落盘到用户数据目录')

  const second = await service.check({ force: true, trigger: 'manual' })
  assert.equal(second.state.lastResult.status, 'up_to_date')
  assert.equal(second.state.history.length, 1, '版本未变化时不重复追加历史')
  assert.match(second.state.lastResult.summary, /已是最新/)

  // 远程清单只读校验，发现更高版本只提示更新，不下载 / 执行远程内容。
  process.env.STEPFRAME_TEMPLATE_FEED_URL = 'https://templates.example.com/template-library.json'
  const remote = await service.check({ force: true, trigger: 'manual' })
  assert.equal(remote.updateAvailable, true)
  assert.equal(remote.state.lastResult.remote.available, true)
  assert.equal(remote.state.lastResult.remote.version, '2099.01.01.1')
  assert.match(remote.state.lastResult.remote.notes[0], /远程新增/)
  delete process.env.STEPFRAME_TEMPLATE_FEED_URL

  // 非 http(s)、非 JSON、超过大小限制都只记录错误，不能让服务崩溃。
  process.env.STEPFRAME_TEMPLATE_FEED_URL = 'file:///etc/passwd'
  const badScheme = await service.check({ force: true, trigger: 'manual' })
  assert.match(badScheme.state.lastResult.remote.error, /只支持 http/)
  delete process.env.STEPFRAME_TEMPLATE_FEED_URL

  // 无强制时，24 小时内直接返回现状、不再发远程请求。
  const before = requests.length
  const throttled = await service.check({ force: false, trigger: 'scheduled' })
  assert.equal(throttled.state.lastResult.trigger, 'manual')
  assert.equal(requests.length, before)
  console.log('✓ 模板库更新服务：初始化、版本去重、远程发现更新、非法远程清单容错、周期间隔')

  /* ------------------------- 官网目录同步：手动 / 自动更新 ------------------------- */
  const fixtureCardHtml = (cards) => cards.map((card) => `
    <article data-template-card data-template-id="${card.id}" data-name="${card.name}"
      data-summary="${card.summary}" data-resource-kind="${card.resourceKind}"
      data-template-action="template_use"
      data-facets='${JSON.stringify(card.facets).replace(/'/g, '&#39;')}'
      data-order="${card.order}">
      <a href="/zh/templates/${card.id}/">
        <img src="${card.cover}" alt="">
        <video data-src="${card.video}"></video>
      </a>
    </article>`).join('')
  const fixtureListHtml = (cards) => `<!doctype html><html><head><title>模板</title></head><body>${fixtureCardHtml(cards)}</body></html>`
  const fixtureDetailHtml = (card) => `<!doctype html><html><body>
    <div data-detail-content data-resource-kind="${card.resourceKind}" data-name="${card.name}"
      data-summary="${card.summary}" data-cover="${card.cover}"></div>
    <a data-motion-download data-url="https://r.open-design.ai/files/${card.id}-motion.zip" href="#">motion</a>
    <a data-project-download href="https://r.open-design.ai/files/${card.id}-project.zip">工程</a>
  </body></html>`
  const fixtureBase = 'https://fixture.open-design.test/zh/templates/'
  const makeCards = (nameSuffix = '') => [
    {
      id: 'motion-fixture-a',
      name: `官网同步模板 A${nameSuffix}`,
      summary: '官网最新卡片摘要',
      resourceKind: 'editable_project',
      order: 0,
      cover: 'https://r.open-design.ai/files/cover-a.jpg',
      video: 'https://r.open-design.ai/files/video-a.mp4',
      facets: { uses: ['产品发布'], styles: ['界面动效'], brands: ['Figma'], colors: ['blue'], ratio: ['landscape'], duration: ['10to15'] },
    },
    {
      id: 'motion-fixture-b',
      name: '官网参考视频 B',
      summary: '参考视频类型',
      resourceKind: 'reference_video',
      order: 1,
      cover: 'https://r.open-design.ai/files/cover-b.jpg',
      video: 'https://r.open-design.ai/files/video-b.mp4',
      facets: { uses: ['品牌宣传'], styles: ['实拍剪辑'], brands: ['OpenAI'], colors: ['red'], ratio: ['portrait'], duration: ['under10'] },
    },
  ]
  const officialRequests = []
  let fixtureSuffix = ''
  let officialMode = 'ok'
  const officialDataDir = fs.mkdtempSync(path.join(tempRoot, 'official-'))
  const officialService = createTemplateLibraryService({
    rootDir: root,
    dataDir: officialDataDir,
    sourceUrl: fixtureBase,
    fetchImpl: async (url) => {
      const href = String(url)
      officialRequests.push(href)
      if (officialMode === 'fail') throw new Error('模拟官网不可达')
      if (href === fixtureBase) {
        return new Response(fixtureListHtml(makeCards(fixtureSuffix)), { status: 200, headers: { 'Content-Type': 'text/html' } })
      }
      const card = makeCards(fixtureSuffix).find((item) => href === `${fixtureBase}${item.id}/`)
      if (card) {
        return new Response(fixtureDetailHtml(card), { status: 200, headers: { 'Content-Type': 'text/html' } })
      }
      return new Response('not found', { status: 404 })
    },
  })
  const beforeOfficial = officialService.status()
  assert.equal(beforeOfficial.catalog.source, 'baseline')
  assert.equal(beforeOfficial.catalog.count, 345)
  assert.equal(beforeOfficial.catalog.editableCount, 284)
  assert.equal(officialService.readCatalog().templates.length, 345)

  const officialFirst = await officialService.check({ force: true, trigger: 'manual' })
  assert.equal(officialFirst.state.lastResult.official.checked, true)
  assert.equal(officialFirst.state.lastResult.official.changed, true)
  assert.equal(officialFirst.state.lastResult.official.count, 2)
  assert.equal(officialFirst.state.lastResult.official.editableCount, 1)
  assert.match(officialFirst.state.lastResult.summary, /模板库已初始化/)
  assert.equal(officialFirst.state.catalogCount, 2)
  assert.equal(officialFirst.state.catalogEditableCount, 1)
  assert.equal(officialFirst.state.history.length, 1)
  assert.ok(officialFirst.state.history[0].catalogHash)
  assert.ok(fs.existsSync(path.join(officialDataDir, 'motion-template-catalog.json')), '官网更新目录应落盘到用户数据目录')
  const catalogResponse = officialService.catalogResponse ? officialService.catalogResponse() : null
  const syncedCatalog = officialService.readCatalog()
  assert.equal(syncedCatalog.source, 'online')
  assert.equal(syncedCatalog.templates.length, 2)
  const syncedEditable = syncedCatalog.templates.find((item) => item.id === 'motion-fixture-a')
  assert.equal(syncedEditable.name, '官网同步模板 A')
  assert.equal(syncedEditable.editable, true)
  assert.equal(syncedEditable.projectZipUrl, 'https://r.open-design.ai/files/motion-fixture-a-project.zip')
  assert.equal(syncedEditable.motionDoc, 'https://r.open-design.ai/files/motion-fixture-a-motion.zip')
  assert.equal(syncedEditable.width, 1280)
  const syncedReference = syncedCatalog.templates.find((item) => item.id === 'motion-fixture-b')
  assert.equal(syncedReference.editable, false)
  assert.equal(syncedReference.projectZipUrl, undefined)
  assert.equal(syncedReference.width, 720)
  assert.equal(syncedReference.height, 1280)
  void catalogResponse

  const detailRequestCount = officialRequests.filter((href) => href.endsWith('/motion-fixture-a/')).length
  assert.equal(detailRequestCount, 1, '首次同步应抓详情页拿工程 ZIP')
  const officialSecond = await officialService.check({ force: true, trigger: 'manual' })
  assert.equal(officialSecond.state.lastResult.official.changed, false)
  assert.equal(officialSecond.state.lastResult.status, 'up_to_date')
  assert.equal(officialSecond.state.history.length, 1, '官网未变化时不重复记历史')
  assert.equal(
    officialRequests.filter((href) => href.endsWith('/motion-fixture-a/')).length,
    detailRequestCount,
    '官网未变化时不应重复抓详情页',
  )

  fixtureSuffix = '（新版）'
  const officialThird = await officialService.check({ force: true, trigger: 'manual' })
  assert.equal(officialThird.state.lastResult.official.changed, true)
  assert.equal(officialThird.state.lastResult.status, 'updated')
  assert.match(officialThird.state.lastResult.summary, /官网同步 2 条动效模板/)
  assert.equal(officialThird.state.history.length, 2)
  assert.equal(officialThird.state.history[0].trigger, 'manual')
  assert.equal(
    officialService.readCatalog().templates.find((item) => item.id === 'motion-fixture-a').name,
    '官网同步模板 A（新版）',
  )

  officialMode = 'fail'
  const officialFailed = await officialService.check({ force: true, trigger: 'manual' })
  assert.match(officialFailed.state.lastResult.official.error, /官网模板列表读取失败/)
  assert.equal(officialFailed.state.lastResult.status, 'up_to_date', '官网失败不能破坏本地可用目录')
  assert.equal(officialService.readCatalog().templates.length, 2)
  officialMode = 'ok'

  // 自动更新：调度器启动即检查一次，之后按间隔自动重抓官网并覆盖用户目录。
  const schedulerDataDir = fs.mkdtempSync(path.join(tempRoot, 'scheduler-'))
  let scheduledSuffix = ''
  const scheduledRequests = []
  process.env.STEPFRAME_TEMPLATE_CHECK_INTERVAL_MS = '120'
  const schedulerService = createTemplateLibraryService({
    rootDir: root,
    dataDir: schedulerDataDir,
    sourceUrl: fixtureBase,
    fetchImpl: async (url) => {
      const href = String(url)
      scheduledRequests.push(href)
      if (href === fixtureBase) {
        return new Response(fixtureListHtml(makeCards(scheduledSuffix)), { status: 200, headers: { 'Content-Type': 'text/html' } })
      }
      const card = makeCards(scheduledSuffix).find((item) => href === `${fixtureBase}${item.id}/`)
      if (card) return new Response(fixtureDetailHtml(card), { status: 200, headers: { 'Content-Type': 'text/html' } })
      return new Response('not found', { status: 404 })
    },
  })
  const waitFor = async (predicate, timeoutMs = 4000) => {
    const start = Date.now()
    while (Date.now() - start < timeoutMs) {
      if (predicate()) return
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    throw new Error('等待自动更新超时')
  }
  try {
    schedulerService.startScheduler()
    await waitFor(() => schedulerService.status().state.lastCheckedAt > 0)
    assert.equal(schedulerService.status().state.lastResult.trigger, 'startup')
    assert.equal(schedulerService.readCatalog().templates.find((item) => item.id === 'motion-fixture-a').name, '官网同步模板 A')
    scheduledSuffix = '（自动）'
    await waitFor(() => schedulerService.status().state.history.length >= 2)
    assert.equal(schedulerService.status().state.lastResult.trigger, 'scheduled')
    assert.equal(
      schedulerService.readCatalog().templates.find((item) => item.id === 'motion-fixture-a').name,
      '官网同步模板 A（自动）',
    )
    assert.ok(scheduledRequests.filter((href) => href === fixtureBase).length >= 2, '自动更新应重新请求官网列表')
  } finally {
    schedulerService.stopScheduler()
    delete process.env.STEPFRAME_TEMPLATE_CHECK_INTERVAL_MS
  }
  console.log('✓ 官网目录同步：手动检查抓取合并落盘、未变化不重复抓详情、失败容错、调度器自动更新')
  void officialDataDir

  /* ------------------------------ 前端目录与提示词 ------------------------------ */
  const vite = await createServer({ root, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
  try {
    const sfx = await vite.ssrLoadModule('/src/features/template/sfxLibrary.ts')
    const mention = await vite.ssrLoadModule('/src/features/template/mention.ts')

    assert.deepEqual(
      mention.templateMentionTokens([
        { source: 'builtin' },
        { source: 'sfx' },
        { source: 'sfx' },
        { source: 'motion' },
      ]),
      ['@模板1', '@音效1', '@音效2', '@模板2'],
      '模板 / 音效各自按 @标记编号',
    )

    assert.equal(sfx.SFX_CATEGORIES.length, 5)
    assert.ok(sfx.SFX_TEMPLATES.length >= 61)
    assert.ok(sfx.SFX_ACTION_PRESETS.length >= 24)
    for (const preset of sfx.SFX_ACTION_PRESETS) {
      assert.ok(sfx.sfxById(preset.primary), `动作预设 ${preset.action} 的首选音效存在`)
    }

    const click = sfx.sfxById('ui-click-soft')
    assert.ok(click)
    assert.equal(click.license, 'CC0-1.0')
    const cue = sfx.sfxCueStart(click, 1)
    assert.ok(Math.abs(cue - Math.max(0, 1 - click.peakAtSec)) < 1e-9)
    assert.equal(sfx.sfxCueStart(click, 0), 0, '动作锚点为 0 时音频起点不能为负')

    const tag = sfx.buildSfxAudioTag(click, { anchorSec: 1, srcPrefix: './assets/sfx/', trackIndex: 8 })
    assert.match(tag, /^<audio id="sfx-ui-click-soft" src="\.\/assets\/sfx\/ui-click-soft\.wav"/)
    assert.match(tag, /data-start="[0-9.]+"/)
    assert.match(tag, new RegExp(`data-duration="${click.durationSec.toFixed(3)}"`))
    assert.match(tag, /data-track-index="8"/)
    assert.match(tag, /data-volume="[0-9.]+"/)

    const sfxPrompt = sfx.buildSfxPrompt(click)
    assert.match(sfxPrompt, /peakAtSec/)
    assert.match(sfxPrompt, /sfx:ui-click-soft/)
    assert.match(sfxPrompt, /anchorSec - /)
    console.log(
      `✓ 音效库 ${sfx.SFX_TEMPLATES.length} 条：提示词、峰值对齐、audio 标签契约`,
    )
  } finally {
    await vite.close()
  }

  /* --------------------------- 本机路由 + 动效资源导入 --------------------------- */
  const dataDir = fs.mkdtempSync(path.join(tempRoot, 'server-'))
  process.env.ONESTEP_DATA_DIR = dataDir
  process.env.STEPFRAME_HISTORY_DIR = path.join(dataDir, 'history')
  process.env.STEPFRAME_TEMPLATE_CHECK_INTERVAL_MS = '86400000'
  process.env.STEPFRAME_TEMPLATE_SOURCE_URL = 'http://127.0.0.1:1/zh/templates/'
  const { startServer } = await import('../server/local/server.mjs')
  const server = await startServer({ port: 0, open: false, quiet: true })
  try {
    const statusRes = await fetch(`${server.url}/local/templates/status`)
    assert.equal(statusRes.status, 200)
    const status = await statusRes.json()
    assert.equal(status.ok, true)
    assert.equal(status.manifest.libraryVersion, manifest.libraryVersion)
    assert.equal(status.catalog.count, 345)
    assert.equal(status.catalog.editableCount, 284)

    const catalogRes = await fetch(`${server.url}/local/templates/catalog`)
    assert.equal(catalogRes.status, 200)
    const catalogPayload = await catalogRes.json()
    assert.equal(catalogPayload.ok, true)
    assert.equal(catalogPayload.count, 345)
    assert.equal(catalogPayload.editableCount, 284)
    assert.equal(catalogPayload.templates.length, 345)
    assert.ok(catalogPayload.templates.filter((item) => item.editable).every((item) => item.projectZipUrl))
    const catalogMethod = await fetch(`${server.url}/local/templates/catalog`, { method: 'POST' })
    assert.equal(catalogMethod.status, 405)

    const badOrigin = await fetch(`${server.url}/local/templates/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example.com' },
      body: JSON.stringify({ force: true }),
    })
    assert.equal(badOrigin.status, 403)

    const badMethod = await fetch(`${server.url}/local/templates/check`)
    assert.equal(badMethod.status, 405)

    const checkRes = await fetch(`${server.url}/local/templates/check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: server.url },
      body: JSON.stringify({ force: true }),
    })
    assert.equal(checkRes.status, 200)
    const checked = await checkRes.json()
    assert.equal(checked.state.installedVersion, manifest.libraryVersion)
    assert.ok(checked.state.lastResult)
    assert.ok(checked.state.lastResult.official, '手动检查必须实际请求官网目录并回报结果')
    assert.ok(checked.state.lastResult.official.error, '本地不可达时应返回官网错误而不崩溃')

    // 动效工程导入模板库资源：不新增工具，只扩展 import_motion_asset 的 source 白名单。
    const projectId = `tpl-lib-${Date.now()}`
    const projectDir = path.join(dataDir, 'motion-projects', projectId)
    fs.mkdirSync(projectDir, { recursive: true })
    fs.writeFileSync(path.join(projectDir, 'project.json'), JSON.stringify({ id: projectId, name: '模板库测试', createdAt: Date.now() }))
    fs.writeFileSync(path.join(projectDir, 'index.html'), '<!doctype html><html><body></body></html>')

    const importSfx = await fetch(`${server.url}/local/motion/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: projectId, source: 'sfx:ui-click-soft' }),
    })
    assert.equal(importSfx.status, 200)
    const sfxPayload = await importSfx.json()
    assert.equal(sfxPayload.ok, true)
    assert.equal(sfxPayload.kind, 'sfx')
    assert.equal(sfxPayload.path, 'assets/sfx/ui-click-soft.wav')
    assert.ok(fs.existsSync(path.join(projectDir, 'assets', 'sfx', 'ui-click-soft.wav')))
    assert.match(sfxPayload.meta.hint, /anchorSec - /)

    // 路径穿越 / 未知资源 / 已删除的转场导入必须拒绝。
    for (const source of ['sfx:../../etc/passwd', 'transition:tr-fade', 'sfx:not-a-real-sfx']) {
      const res = await fetch(`${server.url}/local/motion/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: projectId, source }),
      })
      assert.notEqual(res.status, 200, `${source} 应被拒绝`)
    }

    // import-sfx 便捷入口等价于 sfx:<id>。
    const shortcut = await fetch(`${server.url}/local/motion/import-sfx`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: projectId, sfxId: 'ui-tap-wood' }),
    })
    assert.equal(shortcut.status, 200)
    assert.equal((await shortcut.json()).kind, 'sfx')
    console.log('✓ /local/templates 接口与动效工程模板资源导入：白名单校验、越权拒绝、Origin 拦截')
  } finally {
    await server.close()
  }
} finally {
  delete process.env.STEPFRAME_TEMPLATE_FEED_URL
  delete process.env.STEPFRAME_TEMPLATE_CHECK_INTERVAL_MS
  delete process.env.STEPFRAME_TEMPLATE_SOURCE_URL
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
