/**
 * 动效模板库 模板目录 + 动效工程的无付费回归。
 * 不访问任何真实生成接口；motion.md 用本地 mock fetch，渲染 CLI 不在本测试里触发。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'
import { createMotionService, motionRenderEnvironment, bundledBrowserPath, bundledToolPath, motionRenderRuntime, resolveMotionEsbuild, resolveRenderWorkers, resolveRenderConcurrency, buildRenderArgs, parseRenderProgress, compositionDuration, markMotionShot, motionRootComposition, localizeRemoteScripts, motionSourceReady, validateMotionCompositionSource, frameCoverage, frameDiff, frameChangedRatio, detectStaticTail, evaluateFrameCraft, runtimeDirName, resolveCompositorBinaries } from '../server/local/motion.mjs'
import { analyzeFrameAesthetic, reviewAesthetic } from '../pipeline/core/aesthetic.mjs'
import { prepareAnimationCompositionSource } from '../server/local/animationExport.mjs'

const values = new Map()
const storage = {
  getItem: (key) => values.get(key) || null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
  clear: () => values.clear(),
}
globalThis.localStorage = storage
globalThis.sessionStorage = storage

setActivePinia(createPinia())
const vite = await createServer({ server: { middlewareMode: true, watch: null }, appType: 'custom', logLevel: 'error' })
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-motion-'))
const rootDir = process.cwd()

function makeRes() {
  return {
    status: 0,
    payload: null,
    headers: {},
    setHeader(key, value) { this.headers[key] = value },
    writeHead(status) { this.status = status },
    end() {},
  }
}

const sendJson = (res, status, payload) => {
  res.status = status
  res.payload = payload
}
const sendFile = (res, file) => {
  res.status = 200
  res.file = file
}

function request(service, url, body) {
  const req = {
    url,
    method: body === undefined ? 'GET' : 'POST',
    on(event, handler) {
      if (event === 'data' && body !== undefined) handler(JSON.stringify(body))
      if (event === 'end') handler()
    },
  }
  const res = makeRes()
  return service.handle(req, res).then(() => res)
}

try {
  const { MOTION_TEMPLATES } = await vite.ssrLoadModule('/src/features/template/motionTemplateCatalog.ts')
  const {
    motionTemplateTags,
    buildMotionTemplateHandoff,
    buildReferenceRemakePrompt,
  } = await vite.ssrLoadModule('/src/features/template/motionTemplateTypes.ts')
  const { parseMotionVariables } = await vite.ssrLoadModule('/src/stores/motionStore.ts')
  const { useMotionStore } = await vite.ssrLoadModule('/src/stores/motionStore.ts')
  const { executeMotionTool, motionDimensions, motionSourceHasAsset, motionTimingProblems } = await vite.ssrLoadModule('/src/features/agent/motionTools.ts')
  const { useEditProjectStore } = await vite.ssrLoadModule('/src/stores/editProjectStore.ts')
  assert.deepEqual(motionDimensions({ aspectRatio: '9:16', resolution: '768P' }), { width: 720, height: 1280 })
  assert.deepEqual(motionDimensions({ aspectRatio: '16:9', resolution: '2K' }), { width: 2560, height: 1440 })
  assert.deepEqual(motionDimensions({ aspectRatio: '16:9', resolution: '1080P' }), { width: 1920, height: 1080 })
  assert.deepEqual(motionDimensions({ aspectRatio: '9:16', resolution: '1080P' }), { width: 1080, height: 1920 })
  // 导出尺寸按同一套短边档位换算：1080P 的 16:9 出 1920×1080，竖屏出 1080×1920。
  const { exportOutputSize } = await vite.ssrLoadModule('/src/features/edit/exportVideo.ts')
  const { EXPORT_FORMATS, exportFormatInfo } = await vite.ssrLoadModule('/src/features/edit/exportVideo.ts')
  assert.deepEqual(EXPORT_FORMATS.map((item) => item.id), ['mp4', 'mov', 'webm'], '默认 MP4，并提供 MOV / WebM')
  assert.equal(exportFormatInfo().id, 'mp4', '不传格式时必须回落到 MP4')
  assert.equal(exportFormatInfo('mov').mime, 'video/quicktime')
  assert.equal(exportFormatInfo('webm').mime, 'video/webm')
  assert.equal(exportFormatInfo('webm').extension, 'webm')
  assert.deepEqual(exportOutputSize({ aspectRatio: '16:9', resolution: '1080P' }), { width: 1920, height: 1080 })
  assert.deepEqual(exportOutputSize({ aspectRatio: '9:16', resolution: '1080P' }), { width: 1080, height: 1920 })
  assert.deepEqual(exportOutputSize({ aspectRatio: '16:9', resolution: '768P' }), { width: 1366, height: 768 })
  assert.deepEqual(motionDimensions({ aspectRatio: '9:16', resolution: '2K' }), { width: 1440, height: 2560 })
  assert.deepEqual(motionDimensions({ aspectRatio: '16:9', resolution: '4K' }), { width: 3840, height: 2160 })
  assert.deepEqual(motionDimensions({ aspectRatio: '9:16', resolution: '4K' }), { width: 2160, height: 3840 })
  assert.deepEqual(exportOutputSize({ aspectRatio: '16:9', resolution: '2K' }), { width: 2560, height: 1440 })
  assert.deepEqual(exportOutputSize({ aspectRatio: '16:9', resolution: '4K' }), { width: 3840, height: 2160 })
  assert.deepEqual(exportOutputSize({ aspectRatio: '9:16', resolution: '4K' }), { width: 2160, height: 3840 })
  const { assertExportableClips, decodeAnimationSource } = await vite.ssrLoadModule('/src/features/edit/exportVideo.ts')
  const mixedEngineProject = {
    tracks: [
      { kind: 'video', clips: [{ id: 'v1', kind: 'video', name: 'AIGC 镜头' }] },
      { kind: 'video', clips: [{ id: 'm1', kind: 'motion', name: '动效工程' }] },
      { kind: 'video', clips: [{ id: 'a1', kind: 'animation', name: '代码动画' }] },
    ],
  }
  assert.doesNotThrow(
    () => assertExportableClips(mixedEngineProject),
    'AIGC、动效工程与代码动画混合项目必须允许整片导出',
  )
  assert.throws(
    () => assertExportableClips({ tracks: [{ kind: 'video', clips: [{ id: 'x', kind: 'unknown', name: '未知片段' }] }] }),
    /未知片段.*暂不支持整片导出/,
  )
  const dataUrlHtml = '<!doctype html><html><body><div class="box">旧项目动画</div></body></html>'
  assert.equal(
    decodeAnimationSource({ url: `data:text/html;charset=utf-8,${encodeURIComponent(dataUrlHtml)}` }),
    dataUrlHtml,
    '只保存 url 的旧代码动画也要能解出源码参与导出',
  )
  assert.ok(motionSourceHasAsset('<!-- <img src="assets/uploads/fake.svg"> --><script>const fake="assets/uploads/fake.svg"</script><img src="assets/uploads/brand%20logo.svg">', 'assets/uploads/brand logo.svg'))
  assert.ok(!motionSourceHasAsset('<!-- <img src="assets/uploads/fake.svg"> --><script>const fake="assets/uploads/fake.svg"</script>', 'assets/uploads/fake.svg'))
  const { routeConversationRequest } = await vite.ssrLoadModule('/src/features/agent/conversationRouting.ts')
  const { buildAgentSystemPrompt } = await vite.ssrLoadModule('/src/features/agent/prompt.ts')
  const {
    motionFrameFixPrompt,
    motionRenderBlockMessage,
    isMotionRuntimeUnavailableMessage,
    isMotionRuntimeUnavailableFinding,
    MOTION_FRAME_BLOCK_CODES,
    MOTION_STANDARD_ID,
  } = await vite.ssrLoadModule('/src/features/agent/motionCraft.ts')
  const { agentToolsForMode } = await vite.ssrLoadModule('/src/features/agent/toolDefinitions.ts')
  const { flashComposerPrompt, consumeComposerPromptContext } = await vite.ssrLoadModule('/src/features/template/navigation.ts')

  // 1. 目录快照完整、ID 唯一、可编辑工程带文件清单。
  assert.ok(MOTION_TEMPLATES.length >= 340, `模板数量异常：${MOTION_TEMPLATES.length}`)
  assert.equal(new Set(MOTION_TEMPLATES.map((item) => item.id)).size, MOTION_TEMPLATES.length)
  assert.ok(
    MOTION_TEMPLATES.every((item) => item.name && /^(motion|black-friday)-/.test(item.id)),
    '模板 ID 必须来自 hosted 目录或黑五精选',
  )
  assert.ok(
    MOTION_TEMPLATES.filter((item) => item.id.startsWith('black-friday-')).length >= 50,
    '黑五营销精选应已并入模板库',
  )
  const editable = MOTION_TEMPLATES.filter((item) => item.editable)
  assert.ok(editable.length >= 280, `可编辑工程模板数量异常：${editable.length}`)
  assert.ok(editable.every((item) => item.projectZipUrl || item.files.length > 0), '可编辑模板必须带工程 ZIP 或文件清单')
  assert.ok(editable.filter((item) => item.projectZipUrl).length >= 280, '官网可编辑工程应带 ZIP 下载地址')
  assert.ok(
    editable.filter((item) => item.files.length > 0).every((item) =>
      item.files.some((file) => file.path === 'index.html') && item.files.every((file) => file.url),
    ),
    '旧版逐文件清单必须包含 index.html 且每个文件有下载地址',
  )
  const draftTemplate = MOTION_TEMPLATES.find((item) => item.id === 'motion-dac924da-010f-4445-baf3-a39cb033e48f')
  assert.equal(draftTemplate?.editable, true, '官网标记为 editable_project 且提供工程 ZIP 的模板应可编辑')
  assert.ok(draftTemplate?.projectZipUrl)

  // 2. 标签拆分与复刻交接提示词。
  const sample = MOTION_TEMPLATES.find((item) => item.motionDoc) || MOTION_TEMPLATES[0]
  assert.deepEqual(motionTemplateTags({ useCase: '产品发布', presentation: '图形动效, 实拍剪辑' }), ['产品发布', '图形动效', '实拍剪辑'])
  const handoff = buildMotionTemplateHandoff(sample)
  assert.ok(handoff.includes(sample.id))
  assert.ok(handoff.includes('不承诺精确复刻'))
  assert.ok(handoff.includes(sample.motionDoc))
  assert.ok(handoff.endsWith('我的要求：'))
  assert.ok(buildReferenceRemakePrompt('https://example.com/a.mp4').includes('https://example.com/a.mp4'))
  const logo = {
    id: 'logo', kind: 'image', name: 'Logo.png', mime: 'image/png', size: 3,
    url: '/generated/uploads/logo.png', createdAt: Date.now(),
  }
  assert.equal(routeConversationRequest({
    content: `${handoff}\n替换 Logo 并修改文案`, attachments: [logo], creativeEngine: 'animation',
  }), 'agent', '真实 动效模板库 交接 + Logo 必须绕过旧附件编辑')
  assert.equal(routeConversationRequest({
    content: '把 Logo 白色背景去掉', attachments: [logo], creativeEngine: 'aigc',
  }), 'attachment-media')
  flashComposerPrompt(handoff, 'animation')
  assert.deepEqual(consumeComposerPromptContext(), { prompt: handoff, creativeEngine: 'animation' })

  // 3. 参数契约解析：类型、默认值、单引号与 &#39; 转义、坏 JSON 不炸。
  const parsed = parseMotionVariables(`<html data-composition-variables='[{"id":"title","type":"string","label":"标题","default":"It&#39;s ok"},{"id":"accent","type":"color","default":"#fff"},{"id":"count","type":"number","default":3},{"id":"mood","type":"enum","options":["a","b"]}]'>`)
  assert.equal(parsed.length, 4)
  assert.equal(parsed[0].default, "It's ok")
  assert.equal(parsed[1].type, 'color')
  assert.equal(parsed[3].options[1], 'b')
  assert.deepEqual(parseMotionVariables('<html data-composition-variables=\'{bad}\'>'), [])
  assert.deepEqual(parseMotionVariables('<html>'), [])

  // 4. 本地动效服务：建工程、参数写回 HTML、路径与来源白名单。
  const service = createMotionService({ dataDir, rootDir, sendJson, sendFile })

  // 4.1 模板目录：前端登记后，本机 CLI Agent 用 HTTP 就能检索模板，不依赖宿主工具。
  const catalogPost = await request(service, '/local/motion/templates', {
    motion: MOTION_TEMPLATES.slice(0, 6).map((template) => ({
      id: template.id,
      name: template.name,
      summary: template.summary,
      style: template.style,
      brand: template.brand,
      useCase: template.useCase,
      presentation: template.presentation,
      colors: template.colors,
      duration: template.duration,
      width: template.width,
      height: template.height,
      editable: template.editable,
      indexUrl: template.indexUrl,
      motionDoc: template.motionDoc,
      files: template.files,
    })),
    builtin: [
      { id: 'ca-a1', code: 'A1', name: '字雨', category: 'motion', guide: '文字像雨一样落下，逐字高亮。' },
      { id: 'ca-cartoon', code: 'C7', name: '美漫分镜', category: 'cartoon', guide: '粗描边、网点纸与拟声词，分镜格推进。' },
    ],
  })
  assert.equal(catalogPost.status, 200)
  assert.deepEqual(catalogPost.payload.totals, { motion: 6, builtin: 2 })
  const searchBuiltin = await request(service, `/local/motion/templates?query=${encodeURIComponent('美漫')}`)
  assert.equal(searchBuiltin.payload.builtin[0]?.id, 'builtin:ca-cartoon', '换风格时必须能搜到内置风格模板')
  const searchTag = await request(service, '/local/motion/templates?tag=cartoon')
  assert.ok(searchTag.payload.builtin.some((item) => item.id === 'builtin:ca-cartoon'))
  const fullBuiltin = await request(service, '/local/motion/templates?id=builtin:C7')
  assert.equal(fullBuiltin.payload.source, 'builtin')
  assert.match(fullBuiltin.payload.template.guide, /网点纸/)
  assert.match(fullBuiltin.payload.aesthetic.brief, /通用审美规范/, '模板完整条目必须附带与内置一致的通用审美规范')
  assert.equal(fullBuiltin.payload.motionStandard.id, 'stepframe-motion/v1')
  assert.match(fullBuiltin.payload.motionStandard.contract, /成片契约/)
  assert.match(fullBuiltin.payload.motionStandard.selfCheck, /写回前自查/)
  const fullMotionTemplate = await request(service, `/local/motion/templates?id=${encodeURIComponent(MOTION_TEMPLATES[0].id)}`)
  assert.equal(fullMotionTemplate.payload.source, 'motion')
  assert.ok(Array.isArray(fullMotionTemplate.payload.template.files), '完整条目必须带工程文件清单')
  assert.equal(fullMotionTemplate.payload.aesthetic.spec, 'stepframe-aesthetic-v1')
  const missingTemplate = await request(service, '/local/motion/templates?id=builtin:missing')
  assert.equal(missingTemplate.status, 404)
  // 目录落盘：服务重启后 CLI 仍能检索，不必等前端重新登记。
  const restarted = createMotionService({ dataDir, rootDir, sendJson, sendFile })
  const afterRestart = await request(restarted, '/local/motion/templates?tag=cartoon')
  assert.ok(afterRestart.payload.builtin.some((item) => item.id === 'builtin:ca-cartoon'), '模板目录必须持久化')
  const renderEnv = motionRenderEnvironment({ PATH: '/mock/bin', HYPERFRAMES_FFMPEG_PATH: '/mock/ffmpeg' })
  assert.equal(renderEnv.ELECTRON_RUN_AS_NODE, '1', 'Electron 启动 动效引擎 CLI 及 reaper 时必须强制使用 Node 模式')
  assert.equal(renderEnv.HYPERFRAMES_NO_TELEMETRY, '1')
  assert.equal(renderEnv.HYPERFRAMES_FFMPEG_PATH, '/mock/ffmpeg', '显式 ffmpeg 配置不应被覆盖')
  assert.equal(renderEnv.PATH, '/mock/bin')

  // 渲染用的 Chromium 必须随 App 分发：优先 Resources，其次开发态 .runtime，
  // 不能等到首次渲染再下载，也不能依赖用户装 Chrome。
  const binaryName = process.platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'
  const runtimeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-browser-'))
  const devRuntime = path.join(runtimeRoot, '.runtime', 'chromium')
  fs.mkdirSync(devRuntime, { recursive: true })
  fs.writeFileSync(path.join(devRuntime, binaryName), '')
  assert.equal(bundledBrowserPath({ rootDir: runtimeRoot, resourcesPath: '' }), path.join(devRuntime, binaryName))
  const packedRoot = path.join(runtimeRoot, 'resources', 'chromium')
  fs.mkdirSync(packedRoot, { recursive: true })
  fs.writeFileSync(path.join(packedRoot, binaryName), '')
  assert.equal(
    bundledBrowserPath({ rootDir: runtimeRoot, resourcesPath: path.join(runtimeRoot, 'resources') }),
    path.join(packedRoot, binaryName),
    '打包后必须优先使用 App 内自带的 Chromium',
  )
  assert.equal(bundledBrowserPath({ rootDir: runtimeRoot, resourcesPath: path.join(runtimeRoot, 'missing') }), path.join(devRuntime, binaryName))
  // 旧版本的 .runtime/chrome-headless-shell 布局仍要能找到，避免升级后失效。
  const legacyRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-browser-legacy-'))
  const legacyDir = path.join(legacyRoot, '.runtime', 'chrome-headless-shell')
  fs.mkdirSync(legacyDir, { recursive: true })
  fs.writeFileSync(path.join(legacyDir, binaryName), '')
  assert.equal(bundledBrowserPath({ rootDir: legacyRoot, resourcesPath: '' }), path.join(legacyDir, binaryName))
  const bundledEnv = motionRenderEnvironment({ PATH: '/mock/bin' }, { rootDir: runtimeRoot, resourcesPath: '' })
  assert.equal(bundledEnv.HYPERFRAMES_BROWSER_PATH, path.join(devRuntime, binaryName), '渲染前必须把内置 Chromium 指给 动效引擎')
  const explicitEnv = motionRenderEnvironment(
    { HYPERFRAMES_BROWSER_PATH: '/custom/chrome' },
    { rootDir: runtimeRoot, resourcesPath: '' },
  )
  assert.equal(explicitEnv.HYPERFRAMES_BROWSER_PATH, '/custom/chrome', '显式指定浏览器时不要覆盖')
  // FFmpeg 也支持随包分发；没有内置时仍按 Homebrew / PATH 回退。
  const ffmpegRuntime = path.join(runtimeRoot, '.runtime', 'ffmpeg')
  fs.mkdirSync(ffmpegRuntime, { recursive: true })
  const ffmpegName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
  const ffprobeName = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'
  fs.writeFileSync(path.join(ffmpegRuntime, ffmpegName), '')
  fs.writeFileSync(path.join(ffmpegRuntime, ffprobeName), '')
  assert.equal(bundledToolPath('ffmpeg', { rootDir: runtimeRoot, resourcesPath: '' }), path.join(ffmpegRuntime, ffmpegName))
  const bundledFfmpegEnv = motionRenderEnvironment({ PATH: '/mock/bin' }, { rootDir: runtimeRoot, resourcesPath: '' })
  assert.equal(bundledFfmpegEnv.HYPERFRAMES_FFMPEG_PATH, path.join(ffmpegRuntime, ffmpegName))
  assert.equal(bundledFfmpegEnv.HYPERFRAMES_FFPROBE_PATH, path.join(ffmpegRuntime, ffprobeName))
  const missingRuntime = motionRenderRuntime({ rootDir: runtimeRoot, resourcesPath: path.join(runtimeRoot, 'missing') })
  assert.equal(missingRuntime.cliReady, false)
  assert.equal(missingRuntime.esbuildReady, false)
  assert.equal(missingRuntime.ready, false)

  // 三平台分目录：Windows 用 win32-x64 避免和 Intel Mac 的 x64 冲突。
  assert.equal(runtimeDirName('darwin', 'arm64'), 'arm64')
  assert.equal(runtimeDirName('darwin', 'x64'), 'x64')
  assert.equal(runtimeDirName('win32', 'x64'), 'win32-x64')
  const splitRuntime = path.join(runtimeRoot, '.runtime')
  const splitChrome = path.join(splitRuntime, 'chromium', 'x64')
  const winChrome = path.join(splitRuntime, 'chromium', 'win32-x64')
  fs.mkdirSync(splitChrome, { recursive: true })
  fs.mkdirSync(winChrome, { recursive: true })
  fs.writeFileSync(path.join(splitChrome, 'chrome-headless-shell'), '')
  fs.writeFileSync(path.join(winChrome, 'chrome-headless-shell.exe'), '')
  // 根目录仍有旧平铺文件时，分架构目录优先。
  const legacyChrome = path.join(splitRuntime, 'chromium', binaryName)
  if (fs.existsSync(legacyChrome)) fs.rmSync(legacyChrome)
  fs.writeFileSync(legacyChrome, '')
  assert.equal(
    bundledBrowserPath({ rootDir: runtimeRoot, resourcesPath: '', platform: 'darwin', arch: 'x64' }),
    path.join(splitChrome, 'chrome-headless-shell'),
  )
  assert.equal(
    bundledBrowserPath({ rootDir: runtimeRoot, resourcesPath: '', platform: 'win32', arch: 'x64' }),
    path.join(winChrome, 'chrome-headless-shell.exe'),
  )
  const splitFfmpeg = path.join(splitRuntime, 'ffmpeg', 'win32-x64')
  fs.mkdirSync(splitFfmpeg, { recursive: true })
  fs.writeFileSync(path.join(splitFfmpeg, 'ffmpeg.exe'), '')
  fs.writeFileSync(path.join(splitFfmpeg, 'ffprobe.exe'), '')
  assert.equal(
    bundledToolPath('ffmpeg', { rootDir: runtimeRoot, resourcesPath: '', platform: 'win32', arch: 'x64' }),
    path.join(splitFfmpeg, 'ffmpeg.exe'),
  )
  const winCompositor = path.join(splitRuntime, 'compositor', 'win32-x64')
  fs.mkdirSync(winCompositor, { recursive: true })
  fs.writeFileSync(path.join(winCompositor, 'remotion.exe'), '')
  assert.equal(
    resolveCompositorBinaries({ rootDir: runtimeRoot, resourcesPath: '', platform: 'win32', arch: 'x64' }),
    winCompositor,
  )
  const packedCompositor = path.join(runtimeRoot, 'resources', 'compositor')
  fs.mkdirSync(packedCompositor, { recursive: true })
  fs.writeFileSync(path.join(packedCompositor, 'remotion'), '')
  assert.equal(
    resolveCompositorBinaries({ rootDir: runtimeRoot, resourcesPath: path.join(runtimeRoot, 'resources') }),
    packedCompositor,
    '打包后必须优先使用 Resources/compositor',
  )
  // 安装版 esbuild 回归：hyperframes 运行时动态 import esbuild，必须能解析 JS 入口与平台二进制。
  const esbuildRuntime = resolveMotionEsbuild({ rootDir })
  assert.equal(esbuildRuntime.ready, true, `esbuild 运行时不可用：${esbuildRuntime.reason}`)
  assert.ok(fs.existsSync(esbuildRuntime.entry) && fs.existsSync(esbuildRuntime.binary))
  const devRuntimeCheck = motionRenderRuntime({ rootDir, resourcesPath: path.join(rootDir, 'missing') })
  assert.equal(devRuntimeCheck.esbuildReady, true)
  // 只有 hyperframes、没有 esbuild 的目录必须明确报不可用（模拟旧安装包）。
  const missingEsbuildRoot = path.join(runtimeRoot, 'missing-esbuild')
  fs.mkdirSync(path.join(missingEsbuildRoot, 'node_modules', 'hyperframes'), { recursive: true })
  fs.writeFileSync(path.join(missingEsbuildRoot, 'node_modules', 'hyperframes', 'package.json'), '{"name":"hyperframes","version":"0.9.7"}')
  const missingEsbuild = resolveMotionEsbuild({ rootDir: missingEsbuildRoot })
  assert.equal(missingEsbuild.ready, false)
  assert.match(missingEsbuild.reason, /esbuild|Cannot find/i)
  // 打包配置不得再排除 esbuild / @esbuild，否则安装包能建工程却无法复查和出片。
  const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
  assert.ok(!packageJson.build.files.some((pattern) => /esbuild/i.test(pattern) && pattern.startsWith('!')), 'package.json build.files 不得排除 esbuild')
  // 检测环境故障与内容问题的分类回归。
  assert.equal(isMotionRuntimeUnavailableMessage("Cannot find package 'esbuild' imported from /Applications/Stepframe.app/Contents/Resources/app/node_modules/hyperframes/dist/chunk.js"), true)
  assert.equal(isMotionRuntimeUnavailableMessage('动效运行组件缺失（esbuild）：安装包不完整'), true)
  assert.equal(isMotionRuntimeUnavailableMessage('首帧几乎是空背景（有效像素 0.4%）'), false)
  assert.equal(isMotionRuntimeUnavailableFinding({ code: 'runtime_error', message: "Cannot find package 'esbuild'" }), true)
  assert.equal(isMotionRuntimeUnavailableFinding({ code: 'blank_opening', message: '首帧几乎是空背景' }), false)
  fs.rmSync(runtimeRoot, { recursive: true, force: true })

  // 导出慢的根因回归：auto worker 会关掉 drawElement 快速捕获，短片必须固定 1 个 worker。
  assert.equal(resolveRenderWorkers({ durationSeconds: 6, fps: 30 }), 1)
  assert.equal(resolveRenderWorkers({ durationSeconds: 30, fps: 30 }), 1)
  assert.equal(resolveRenderWorkers({ durationSeconds: 31, fps: 30 }), 2)
  assert.equal(resolveRenderWorkers({ durationSeconds: 120, fps: 30 }), 4)
  assert.equal(resolveRenderWorkers({}), 1, '读不到时长时保守用 1 个 worker，保证快速捕获可用')
  const shortArgs = buildRenderArgs({
    cli: '/cli.mjs', dir: '/proj', output: '/out.mp4', fps: 30, duration: 6,
    params: { title: '新标题' },
  })
  assert.equal(shortArgs.workers, 1)
  assert.equal(shortArgs.args[shortArgs.args.indexOf('--workers') + 1], '1')
  assert.equal(shortArgs.args[shortArgs.args.indexOf('--format') + 1], 'mp4')
  assert.equal(shortArgs.args[shortArgs.args.indexOf('-f') + 1], '30')
  assert.deepEqual(shortArgs.args.slice(-2), ['--variables', JSON.stringify({ title: '新标题' })])
  const longArgs = buildRenderArgs({ cli: '/cli.mjs', dir: '/proj', output: '/out.mp4', fps: 30, duration: 45 })
  assert.equal(longArgs.workers, 2)
  assert.ok(!longArgs.args.includes('--variables'), '没有参数时不要传空 --variables')
  // 时间轴只用前 4 秒：传 --end 截断，避免 48s 模板整段出片。
  const trimmedArgs = buildRenderArgs({ cli: '/cli.mjs', dir: '/proj', output: '/out.mp4', fps: 30, duration: 48, end: 4 })
  assert.equal(trimmedArgs.args[trimmedArgs.args.indexOf('--end') + 1], '4')
  assert.equal(trimmedArgs.workers, 1, 'worker 数按实际渲染区间而不是整段时长计算')
  const wholeArgs = buildRenderArgs({ cli: '/cli.mjs', dir: '/proj', output: '/out.mp4', fps: 30, duration: 4.8, end: 4.8 })
  assert.ok(!wholeArgs.args.includes('--end'), '需要的区间等于整段时不要截断')

  // 进度取最后一条完整的 @hf-progress；被 chunk 截断的半行 JSON 不能污染进度。
  assert.deepEqual(
    parseRenderProgress('@hf-progress {"code":"compile","pct":5}\n@hf-progress {"code":"capture","done":90,"total":180,"pct":52}\n@hf-progress {"code":"capture","done":1'),
    { pct: 52, code: 'capture', label: '渲染画面', done: 90, total: 180 },
  )
  assert.equal(parseRenderProgress('没有进度'), null)
  assert.equal(parseRenderProgress(''), null)

  const created = await request(service, '/local/motion/create', { name: '回归工程' })
  assert.equal(created.status, 200)
  const project = created.payload.project
  assert.ok(project.id.startsWith('motion_'))
  const dir = path.join(dataDir, 'motion-projects', project.id)
  assert.ok(fs.existsSync(path.join(dir, 'index.html')))
  assert.ok(fs.existsSync(path.join(dir, 'assets', 'gsap.min.js')), 'GSAP 必须随工程落盘，预览不依赖外网')
  assert.equal(compositionDuration(dir), 6, '根合成时长必须从 data-composition-id 那一行读取，用于成片校验')

  // 4.0 最近渲染产物：短于时间轴需要的旧切片不能复用，否则后半段黑场。
  const generatedDir = path.join(dataDir, 'generated')
  const stamp = Date.now()
  const fullRender = path.join(generatedDir, `${project.id}-${stamp - 20000}.mp4`)
  const shortRender = path.join(generatedDir, `${project.id}-${stamp - 10000}-e4000.mp4`)
  fs.writeFileSync(fullRender, '')
  fs.writeFileSync(shortRender, '')
  fs.utimesSync(path.join(dir, 'index.html'), new Date(stamp - 60000), new Date(stamp - 60000))
  fs.utimesSync(fullRender, new Date(stamp - 20000), new Date(stamp - 20000))
  fs.utimesSync(shortRender, new Date(stamp - 10000), new Date(stamp - 10000))
  const needThree = await request(service, `/local/motion/render/latest?id=${project.id}&end=3`)
  assert.equal(path.basename(needThree.payload.url), path.basename(shortRender), '够长的切片优先复用')
  assert.equal(needThree.payload.stale, false)
  const needFive = await request(service, `/local/motion/render/latest?id=${project.id}&end=5`)
  assert.equal(path.basename(needFive.payload.url), path.basename(fullRender), '4s 切片不够 5s 时必须退回完整渲染')
  const fullOnly = await request(service, `/local/motion/render/latest?id=${project.id}`)
  assert.equal(path.basename(fullOnly.payload.url), path.basename(fullRender), '不传 end 只复用完整渲染')
  fs.rmSync(fullRender, { force: true })
  fs.rmSync(shortRender, { force: true })
  const starter = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  assert.ok(starter.includes('data-composition-id="main"'))
  assert.ok(starter.includes('window.__timelines'))
  const portrait = await request(service, '/local/motion/create', { name: '竖屏工程', width: 720, height: 1280 })
  assert.equal(portrait.status, 200)
  assert.equal(portrait.payload.project.width, 720)
  assert.equal(portrait.payload.project.height, 1280)
  const portraitStarter = fs.readFileSync(path.join(dataDir, 'motion-projects', portrait.payload.project.id, 'index.html'), 'utf8')
  assert.ok(portraitStarter.includes('data-width="720" data-height="1280"'))
  const timed = await request(service, '/local/motion/create', { name: '时长匹配工程', duration: 3.5 })
  assert.equal(timed.status, 200)
  assert.equal(timed.payload.project.duration, 3.5, '空白工程必须按请求时长生成根合成')
  const timedStarter = fs.readFileSync(path.join(dataDir, 'motion-projects', timed.payload.project.id, 'index.html'), 'utf8')
  assert.ok(timedStarter.includes('data-duration="3.5"'), '根合成与片段都要按请求时长写入')
  assert.ok(timedStarter.includes('const DURATION = 3.5'), '默认时间线也要用请求时长')
  assert.ok(!timedStarter.includes('__DURATION__'), '模板占位符必须全部替换')
  await request(service, '/local/motion/discard', { id: timed.payload.project.id })
  const discarded = await request(service, '/local/motion/discard', { id: portrait.payload.project.id })
  assert.equal(discarded.status, 200)
  assert.ok(!fs.existsSync(path.join(dataDir, 'motion-projects', portrait.payload.project.id)), '回滚必须删除整个孤儿工程目录')
  await assert.rejects(() => request(service, '/local/motion/discard', { id: '../../outside' }), /不存在|不合法/)
  await assert.rejects(
    () => request(service, '/local/motion/write', { id: project.id, content: '<html><body>只有场景，没有合成轨道</body></html>' }),
    /动效工程结构不完整/,
    '非法源码必须写回失败，不能成功保存后只显示播放器占位页',
  )
  assert.equal(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), starter, '校验失败不得覆盖上一份可用工程')
  // 写入带 requiredDuration / duration 时必须校验动画撑满目标镜头时长，与内置 write_motion_project 一致。
  await assert.rejects(
    () => request(service, '/local/motion/write', { id: project.id, content: starter, shotId: 'S01', requiredDuration: 8 }),
    /动效时长不足（需要 8 秒）/,
    '写回短于目标镜头时长的源码必须被拒绝',
  )
  assert.equal(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), starter, '时长校验失败不得覆盖上一份可用工程')
  const timedWrite = await request(service, '/local/motion/write', {
    id: project.id,
    content: starter,
    shotId: 'S01',
    requiredDuration: 6,
  })
  assert.equal(timedWrite.status, 200)
  assert.equal(timedWrite.payload.standard, 'stepframe-motion/v1')
  assert.equal(timedWrite.payload.timing.requiredDuration, 6)
  assert.equal(timedWrite.payload.timing.rootDuration, 6)
  assert.equal((await request(service, '/local/motion/write', { id: project.id, content: starter })).status, 200)

  const updated = await request(service, '/local/motion/update', { id: project.id, params: { title: '新标题', accent: '#123456' } })
  assert.equal(updated.status, 200)
  const afterParams = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  assert.ok(afterParams.includes('新标题'), '参数必须写回 HTML 默认值，预览与渲染才一致')
  assert.ok(afterParams.includes('#123456'))
  assert.equal(updated.payload.project.params.title, '新标题')

  // 4.1 动效工程克隆：独立目录 / 新 id / 不带渲染缓存；改副本源码与产物不影响原工程。
  assert.equal(resolveRenderConcurrency({ cpus: 4 }), 1)
  assert.equal(resolveRenderConcurrency({ cpus: 8 }), 2)
  assert.equal(resolveRenderConcurrency({ cpus: 16 }), 3)
  fs.mkdirSync(path.join(dir, '.hyperframes'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.hyperframes', 'cache.bin'), 'cache')
  const clonedResponse = await request(service, '/local/motion/clone', { id: project.id, name: '独立副本' })
  assert.equal(clonedResponse.status, 200)
  const cloned = clonedResponse.payload.project
  assert.ok(cloned.id.startsWith('motion_') && cloned.id !== project.id)
  const clonedDir = path.join(dataDir, 'motion-projects', cloned.id)
  assert.equal(cloned.duration, 6, '克隆返回的工程时长要与源码根合成一致')
  assert.ok(fs.existsSync(path.join(clonedDir, 'assets', 'gsap.min.js')), '克隆必须带齐工程资源')
  assert.ok(!fs.existsSync(path.join(clonedDir, '.hyperframes')), '渲染缓存不能复制进独立工程')
  const clonedMeta = JSON.parse(fs.readFileSync(path.join(clonedDir, 'project.json'), 'utf8'))
  assert.equal(clonedMeta.id, cloned.id)
  assert.equal(clonedMeta.name, '独立副本')
  const originalSource = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
  const clonedSource = fs.readFileSync(path.join(clonedDir, 'index.html'), 'utf8')
  assert.equal(clonedSource, originalSource)
  const shortCloneWrite = await request(service, '/local/motion/write', {
    id: cloned.id,
    content: clonedSource.replace(/data-duration="6"/g, 'data-duration="4"') + '\n<!-- clone-only -->',
  })
  assert.equal(shortCloneWrite.status, 200)
  assert.equal(shortCloneWrite.payload.project.duration, 4, '写回后元数据时长必须跟随根合成更新')
  assert.equal(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'), originalSource, '修改副本源码绝不能影响原工程')
  fs.rmSync(path.join(dir, '.hyperframes'), { recursive: true, force: true })
  const cloneLatest = await request(service, `/local/motion/render/latest?id=${cloned.id}&end=4`)
  assert.equal(cloneLatest.payload.url, '', '新克隆工程不能复用原工程的渲染产物')

  const referenceTemplate = MOTION_TEMPLATES.find((item) => !item.editable)
  assert.ok(referenceTemplate, '官网参考视频模板必须保留为参考型条目')
  const referenceDraft = await request(service, '/local/motion/create', {
    name: '参考复刻',
    template: { ...referenceTemplate, editable: false, motionDoc: '', motionGuide: '' },
  })
  const referenceIndex = await request(service, '/local/motion/read', { id: referenceDraft.payload.project.id, path: 'index.html' })
  assert.ok(referenceIndex.payload.content.includes('window.__timelines'), '参考型模板必须从完整空白工程开始')
  assert.ok(!referenceIndex.payload.content.includes('assets/motion.js'), '不得复制缺文件的上游草稿')

  // 4.1 可编辑模板：保留模板原画幅（预览/导出统一 contain），注入镜号后即可直接使用。
  const portraitTemplateHtml = [
    '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="assets/styles.css"></head><body>',
    '<main id="root" data-composition-id="google-salsa-089" data-start="0" data-duration="4.8" data-width="406" data-height="720">',
    '<section class="scene"><h1>Vertical</h1></section></main>',
    '</body></html>',
  ].join('')
  const templateRoot = motionRootComposition(portraitTemplateHtml)
  assert.equal(templateRoot?.id, 'google-salsa-089', '根合成不能只认 main')
  assert.equal(motionRootComposition('<html><body><div data-composition-id="main" data-width="1280" data-height="720"></div></body></html>')?.width, 1280)
  const markedTemplate = markMotionShot(portraitTemplateHtml, 'S01')
  assert.ok(markedTemplate.startsWith('<!doctype html><html data-stepframe-shot="S01">'))
  // 没有 <html> 外壳的片段工程：镜号写到合成根上，同样算完成。
  const fragmentTemplate = '<main data-composition-id="fragment" data-start="0" data-duration="3" data-width="640" data-height="360"></main>'
  const fragmentMarked = markMotionShot(fragmentTemplate, 'S09')
  assert.ok(fragmentMarked.startsWith('<main data-stepframe-shot="S09"'))
  assert.ok(motionSourceReady(fragmentMarked, { width: 640, height: 360, shotId: 'S09' }))
  assert.ok(motionSourceReady(markedTemplate, { width: 406, height: 720, shotId: 'S01' }))
  assert.ok(!motionSourceReady(markedTemplate, { width: 1280, height: 720 }), '工程真实画幅必须匹配')
  assert.ok(!motionSourceReady(markedTemplate, { width: 406, height: 720, shotId: 'S02' }), '缺镜号不能算完成')
  // 官方模板可以没有 class="clip"/data-track-index；只要有 clip 才强制轨道字段。
  assert.equal(validateMotionCompositionSource(portraitTemplateHtml), true)
  assert.throws(
    () => validateMotionCompositionSource('<div data-composition-id="x" data-duration="4" data-start="0"><section class="clip" data-start="0"></section></div>'),
    /轨道 data-track-index/,
  )

  // 远程脚本必须本地化：GSAP 的 jsdelivr/unpkg 双引要换成本地副本并去重，未知外链直接摘掉。
  const remoteSource = [
    '<html><head>',
    '<script src="https://cdn.jsdelivr.net/npm/gsap@3.12.5/dist/gsap.min.js"></script>',
    '<script src="https://unpkg.com/gsap@3.12.5/dist/gsap.min.js"></script>',
    '<script src="https://example.com/unknown.js"></script>',
    '</head><body></body></html>',
  ].join('\n')
  const localized = localizeRemoteScripts(remoteSource, {
    resolveAsset: (base) => (base === 'gsap.min.js' ? '/tmp/gsap.min.js' : ''),
  })
  assert.ok(!/https?:\/\//.test(localized.source), '远程脚本必须全部处理掉')
  assert.equal(localized.source.match(/src="assets\/gsap\.min\.js"/g)?.length, 1, '重复的 GSAP 只保留一份')
  assert.equal(localized.dropped, 1, '找不到本地副本的外链要统计并摘掉')
  assert.deepEqual(localized.used.map((item) => item.base), ['gsap.min.js', 'gsap.min.js'])
  const untouched = localizeRemoteScripts('<script src="assets/gsap.min.js"></script>', { resolveAsset: () => '' })
  assert.equal(untouched.source, '<script src="assets/gsap.min.js"></script>', '本地脚本不应被改动')

  const storedZip = (files) => {
    const local = []
    const central = []
    let offset = 0
    for (const [name, content] of Object.entries(files)) {
      const nameBytes = Buffer.from(name, 'utf8')
      const data = Buffer.from(content)
      const header = Buffer.alloc(30)
      header.writeUInt32LE(0x04034b50, 0)
      header.writeUInt16LE(20, 4)
      header.writeUInt16LE(0, 6)
      header.writeUInt32LE(0, 14)
      header.writeUInt32LE(data.length, 18)
      header.writeUInt32LE(data.length, 22)
      header.writeUInt16LE(nameBytes.length, 26)
      header.writeUInt16LE(0, 28)
      local.push(header, nameBytes, data)
      const directory = Buffer.alloc(46)
      directory.writeUInt32LE(0x02014b50, 0)
      directory.writeUInt16LE(20, 4)
      directory.writeUInt16LE(20, 6)
      directory.writeUInt16LE(0, 8)
      directory.writeUInt32LE(0, 16)
      directory.writeUInt32LE(data.length, 20)
      directory.writeUInt32LE(data.length, 24)
      directory.writeUInt16LE(nameBytes.length, 28)
      directory.writeUInt32LE(offset, 42)
      central.push(directory, nameBytes)
      offset += header.length + nameBytes.length + data.length
    }
    const centralBytes = Buffer.concat(central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(Object.keys(files).length, 8)
    end.writeUInt16LE(Object.keys(files).length, 10)
    end.writeUInt32LE(centralBytes.length, 12)
    end.writeUInt32LE(offset, 16)
    return Buffer.concat([...local, centralBytes, end])
  }
  const zipTemplateHtml = [
    '<!doctype html><html><head><meta charset="utf-8"></head><body>',
    '<main id="root" data-composition-id="zip-template" data-start="0" data-duration="3" data-width="800" data-height="600">',
    '<section><h1>ZIP 模板</h1></section></main></body></html>',
  ].join('')
  const originalTemplateFetch = globalThis.fetch
  const templateFiles = {
    'https://r.open-design.ai/files/portrait-index': portraitTemplateHtml,
    'https://r.open-design.ai/files/portrait-style': 'html,body{margin:0;background:#111}',
    'https://r.open-design.ai/files/project.zip': storedZip({
      'project-root/index.html': zipTemplateHtml,
      'project-root/assets/extra.txt': 'zip asset',
    }),
  }
  globalThis.fetch = async (url) => {
    const body = templateFiles[String(url)]
    if (body === undefined) throw new Error(`未 mock 的模板资源：${url}`)
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } })
  }
  try {
    const templateProject = await request(service, '/local/motion/create', {
      name: '模板适配回归',
      width: 1280,
      height: 720,
      shotId: 'S01',
      template: {
        id: 'motion-fake', editable: true, width: 406, height: 720,
        files: [
          { path: 'index.html', url: 'https://r.open-design.ai/files/portrait-index' },
          { path: 'assets/styles.css', url: 'https://r.open-design.ai/files/portrait-style' },
        ],
      },
    })
    assert.equal(templateProject.status, 200)
    assert.equal(templateProject.payload.project.sourceReady, true, '完整模板副本应直接可用')
    assert.equal(templateProject.payload.project.width, 406, '工程画幅必须记录模板真实画幅')
    assert.equal(templateProject.payload.project.height, 720)
    const templateDir = path.join(dataDir, 'motion-projects', templateProject.payload.project.id)
    const templateIndex = fs.readFileSync(path.join(templateDir, 'index.html'), 'utf8')
    const keptRoot = motionRootComposition(templateIndex)
    assert.equal(keptRoot.width, 406, '不得改写模板根画幅')
    assert.equal(keptRoot.height, 720)
    assert.ok(!/style="[^"]*transform:/.test(keptRoot.tag), '不得给模板根元素塞缩放 transform')
    assert.ok(templateIndex.includes('data-stepframe-shot="S01"'), '模板副本必须带镜号，宿主才能确认归属')
    assert.equal(compositionDuration(templateDir), 4.8, '注入镜号不能改动时长')
    const templateWrite = await request(service, '/local/motion/write', {
      id: templateProject.payload.project.id,
      content: templateIndex,
    })
    assert.equal(templateWrite.status, 200, '官方模板源码写回不能被轨道校验误拦')

    // 官网可编辑工程整包 ZIP：解压时剥掉公共顶层目录，并保留真实画幅。
    const zipProject = await request(service, '/local/motion/create', {
      name: 'ZIP 工程模板',
      width: 1280,
      height: 720,
      shotId: 'S01',
      template: {
        id: 'motion-zip-fake', editable: true, width: 1280, height: 720,
        projectZipUrl: 'https://r.open-design.ai/files/project.zip',
      },
    })
    assert.equal(zipProject.status, 200)
    assert.equal(zipProject.payload.project.sourceReady, true, 'ZIP 模板解压后应直接可用')
    assert.equal(zipProject.payload.project.width, 800, 'ZIP 模板应读取根合成真实画幅')
    assert.equal(zipProject.payload.project.height, 600)
    const zipDir = path.join(dataDir, 'motion-projects', zipProject.payload.project.id)
    assert.ok(fs.readFileSync(path.join(zipDir, 'index.html'), 'utf8').includes('ZIP 模板'))
    assert.equal(fs.readFileSync(path.join(zipDir, 'assets', 'extra.txt'), 'utf8'), 'zip asset')
    assert.ok(!fs.existsSync(path.join(zipDir, 'project-root')), '公共顶层目录应被剥离')
  } finally {
    globalThis.fetch = originalTemplateFetch
  }

  // 4.2 整片导出代码动画：源码包装成完整合成、临时工程不污染用户列表、丢弃时连产物一起清理。
  const animationSource = '<!doctype html><html><head><style>.box{animation:slide 2s linear infinite}@keyframes slide{from{transform:translateX(0)}to{transform:translateX(120px)}}</style></head><body><div class="box clip">代码动画</div></body></html>'
  const preparedAnimation = prepareAnimationCompositionSource(animationSource, {
    width: 1280, height: 720, duration: 4, name: '片头动画',
  })
  assert.match(preparedAnimation, /<body data-composition-id="main" data-start="0" data-duration="4"/)
  assert.match(preparedAnimation, /data-track-index="1"/)
  assert.equal(validateMotionCompositionSource(preparedAnimation), true)
  const jsxPlaceholder = prepareAnimationCompositionSource('export default function App(){return null}', {
    language: 'tsx', name: 'React 片头', width: 1920, height: 1080, duration: 3,
  })
  assert.match(jsxPlaceholder, /TSX 代码动画/)
  assert.ok(!/hyperframes|openmotion/i.test(jsxPlaceholder), '导出画面不得出现第三方引擎字样')
  validateMotionCompositionSource(jsxPlaceholder)
  const animationProject = await request(service, '/local/motion/animation-create', {
    name: '片头动画', source: animationSource, sourceType: 'html', width: 1280, height: 720, fps: 30, duration: 4,
  })
  assert.equal(animationProject.status, 200)
  const animationId = animationProject.payload.project.id
  assert.match(animationId, /^anim_/)
  const animationList = await request(service, '/local/motion/list')
  assert.ok(!animationList.payload.projects.some((item) => item.id === animationId), '临时导出工程不能出现在用户工程列表')
  const animationHtml = fs.readFileSync(path.join(dataDir, 'motion-projects', animationId, 'index.html'), 'utf8')
  assert.match(animationHtml, /data-composition-id="main"/)
  assert.match(animationHtml, /data-duration="4"/)
  const animationOutput = path.join(dataDir, 'generated', `${animationId}-1.mp4`)
  fs.writeFileSync(animationOutput, 'fake')
  const animationDiscard = await request(service, '/local/motion/discard', { id: animationId })
  assert.equal(animationDiscard.status, 200)
  assert.ok(!fs.existsSync(path.join(dataDir, 'motion-projects', animationId)))
  assert.ok(!fs.existsSync(animationOutput), '丢弃临时导出工程时必须清理渲染产物')
  await assert.rejects(
    () => request(service, '/local/motion/animation-create', { name: '空动画', source: '   ', duration: 3 }),
    /缺少源码|无法转换/,
  )
  // 异常退出遗留的临时工程与产物，服务重启时统一清掉。
  const orphanProject = await request(service, '/local/motion/animation-create', {
    name: '残留动画', source: animationSource, sourceType: 'html', width: 1280, height: 720, duration: 2,
  })
  const orphanId = orphanProject.payload.project.id
  const orphanOutput = path.join(dataDir, 'generated', `${orphanId}-2.mp4`)
  fs.writeFileSync(orphanOutput, 'fake')
  const pruned = createMotionService({ dataDir, rootDir, sendJson, sendFile })
  assert.ok(!fs.existsSync(path.join(dataDir, 'motion-projects', orphanId)), '启动时要清理遗留的临时动画工程')
  assert.ok(!fs.existsSync(orphanOutput), '启动时要清理遗留的临时动画产物')
  const prunedList = await request(pruned, '/local/motion/list')
  assert.ok(!prunedList.payload.projects.some((item) => item.id === orphanId))

  // 4.3 对话复制：正文与思考内容必须可选，流式更新不得覆盖正在进行的选区；桌面端补齐右键与 Ctrl+C。
  const markdownViewSource = fs.readFileSync(path.join(rootDir, 'src/components/agent/MarkdownView.vue'), 'utf8')
  assert.ok(/user-select:\s*text/.test(markdownViewSource), 'Markdown 正文必须允许鼠标选中复制')
  assert.ok(/selectionInsideRoot/.test(markdownViewSource), '流式更新时必须保护正在进行的选区')
  const agentMessageSource = fs.readFileSync(path.join(rootDir, 'src/components/agent/AgentMessage.vue'), 'utf8')
  assert.ok(/user-select:\s*text/.test(agentMessageSource), '用户气泡与思考正文必须允许鼠标选中复制')
  const electronSource = fs.readFileSync(path.join(rootDir, 'electron/main.mjs'), 'utf8')
  assert.ok(/context-menu/.test(electronSource), '桌面端选中文字后右键必须能复制')
  assert.ok(/webContents\.copy\(\)/.test(electronSource) && /before-input-event/.test(electronSource), '桌面端 Ctrl+C 必须映射为复制选中文字')

  const written = await request(service, '/local/motion/write', { id: project.id, path: 'notes.md', content: '# hi' })
  assert.equal(written.status, 200)
  const readBack = await request(service, '/local/motion/read', { id: project.id, path: 'notes.md' })
  assert.equal(readBack.payload.content, '# hi')
  const traversal = await request(service, '/local/motion/read', { id: project.id, path: '../../etc/passwd' }).catch((error) => ({ error }))
  assert.ok(traversal.error || !traversal.payload?.content, '目录穿越必须被拒绝')
  await assert.rejects(
    () => request(service, '/local/motion/asset?url=' + encodeURIComponent('https://evil.example.com/x.mp4')),
    /不允许的资源来源/,
  )
  await assert.rejects(
    () => request(service, '/local/motion/asset?url=' + encodeURIComponent('http://r.open-design.ai/x')),
    /不允许的资源来源|资源地址不合法/,
  )

  const uploadDir = path.join(dataDir, 'generated', 'uploads')
  fs.mkdirSync(uploadDir, { recursive: true })
  fs.writeFileSync(path.join(uploadDir, 'brand logo.png'), Buffer.from([1, 2, 3]))
  const imported = await request(service, '/local/motion/import', {
    id: project.id,
    source: '/generated/uploads/brand%20logo.png',
    fileName: '品牌 Logo.png',
  })
  assert.equal(imported.status, 200)
  assert.match(imported.payload.path, /^assets\/uploads\/[a-f0-9]{8}-品牌 Logo\.png$/)
  assert.deepEqual(fs.readFileSync(path.join(dir, imported.payload.path)), Buffer.from([1, 2, 3]))
  await assert.rejects(
    () => request(service, '/local/motion/import', { id: project.id, source: path.join(dir, 'index.html') }),
    /只允许导入本机/,
  )
  await assert.rejects(
    () => request(service, '/local/motion/import', { id: project.id, source: '/generated/uploads/../../secret' }),
    /只允许导入本机|不存在或路径不合法/,
  )

  const served = await request(service, `/local/motion/view/${project.id}/index.html`)
  assert.equal(served.file, path.join(dir, 'index.html'))
  // 目录式预览必须让 index.html 里的 assets/... 相对路径直接可访问，否则 Logo/照片会 404。
  const servedAsset = await request(service, `/local/motion/view/${project.id}/${imported.payload.path}`)
  assert.equal(servedAsset.file, path.join(dir, imported.payload.path))
  const listed = await request(service, '/local/motion/list')
  assert.ok(listed.payload.projects.some((item) => item.id === project.id))
  assert.match(project.entryUrl, new RegExp(`/local/motion/view/${project.id}/index\\.html$`))

  // 5. Agent 工具：检索、读取模板（mock motion.md）、未知模板报错。
  const found = await executeMotionTool({ name: 'list_motion_templates', args: { query: sample.name.slice(0, 4), limit: 3 } }, {}, {})
  assert.ok(found.templates.length >= 1)
  assert.ok(found.templates[0].id.startsWith('motion-'))
  assert.ok(!('files' in found.templates[0]), '检索结果不应带完整文件清单')

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response('# 动效说明\n镜头顺序与停留点', { status: 200 })
  const detail = await executeMotionTool({ name: 'read_motion_template', args: { templateId: sample.id } }, {}, {})
  assert.match(detail.motionDocument, /动效说明/)
  assert.ok(detail.template.reviewFocus !== undefined)
  assert.ok(detail.template.referenceVideo.includes('/local/motion/asset'))
  globalThis.fetch = originalFetch

  await assert.rejects(
    () => executeMotionTool({ name: 'read_motion_template', args: { templateId: 'motion-not-exist' } }, {}, {}),
    /目录里没有模板/,
  )

  // 5.0 内置 356 条风格模板也要能检索：用户说「做成美漫」时不能只翻 动效模板库 目录。
  const comicSearch = await executeMotionTool({ name: 'list_motion_templates', args: { query: '美漫', limit: 6 } }, {}, {})
  assert.ok(comicSearch.builtinTemplates.some((item) => item.name === '美漫网点'), '美漫风格必须能检索到')
  const comicTemplate = comicSearch.builtinTemplates.find((item) => item.name === '美漫网点')
  assert.ok(comicTemplate.id.startsWith('builtin:'))
  const comicDetail = await executeMotionTool({ name: 'read_motion_template', args: { templateId: comicTemplate.id } }, {}, {})
  assert.equal(comicDetail.source, 'builtin')
  assert.match(comicDetail.motionDocument, /美漫网点/)
  assert.match(comicDetail.motionDocument, /【通用审美规范/, '读取模板必须附带通用审美规范')
  assert.match(comicDetail.motionDocument, /stepframe-aesthetic-v1/)
  assert.match(comicDetail.motionDocument, /不改变模板自身的画风/, '通用规范不能覆盖模板画风')
  assert.doesNotMatch(comicDetail.motionDocument, /色板：背景|#ff476c/, '不得给模板注入预设色板')
  assert.equal(comicTemplate.aesthetic, 'stepframe-aesthetic-v1')
  assert.equal(comicTemplate.artDirection, undefined, '不得再给模板随机挂艺术方向')

  // 5.0.1 审美规范只有一份；读取同一条模板两次结果一致，不受任何风格预设影响。
  const { AESTHETIC_SPEC, aestheticBrief } = await vite.ssrLoadModule('/src/features/template/aestheticSpec.ts')
  assert.equal(AESTHETIC_SPEC.id, 'stepframe-aesthetic-v1')
  assert.ok(AESTHETIC_SPEC.rules.length >= 10)
  assert.match(aestheticBrief(), /视觉层级/)
  assert.match(aestheticBrief(), /不改变模板自身的画风/)
  assert.match(aestheticBrief(), /字体族 ≤ 2/)
  const again = await executeMotionTool({ name: 'read_motion_template', args: { templateId: comicTemplate.id } }, {}, {})
  assert.equal(again.motionDocument, comicDetail.motionDocument, '同一模板的读取结果必须稳定')

  // 5.0.2 源码层审美体检：远程资源、字体族、字号下限都能确定性抓到。
  const cleanSource = reviewAesthetic({
    files: [
      {
        path: 'index.html',
        content: '<style>.t{font-family:"PingFang SC",sans-serif;font-size:48px;color:#111111}</style>',
      },
    ],
    width: 1920,
    height: 1080,
  })
  assert.equal(cleanSource.findings.length, 0)
  assert.equal(cleanSource.score, 100)

  // transform-box: fill-box 与 GSAP 缩放同时出现时，原点会叠加两次；必须报 error。
  const originClash = reviewAesthetic({
    files: [
      {
        path: 'index.html',
        content:
          '<style>#card{transform-box:fill-box;transform-origin:50% 50%}</style>' +
          '<script>tl.fromTo("#card", { scale: 0.82 }, { scale: 1 })</script>',
      },
    ],
    width: 1920,
    height: 1080,
  })
  assert.ok(
    originClash.findings.some((item) => item.code === 'svg_transform_origin_double' && item.severity === 'error'),
    'fill-box 与 GSAP scale 同时出现必须报 error',
  )

  const messySource = reviewAesthetic({
    files: [
      {
        path: 'index.html',
        content: [
          '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet">',
          '<style>',
          '.a{font-family:Inter}',
          '.b{font-family:Georgia,serif}',
          '.c{font-family:"Courier New",monospace}',
          '.x{font-size:9px}',
          '.y{font-size:11px}',
          '.z{font-size:13px}',
          '</style>',
        ].join('\n'),
      },
    ],
    width: 1920,
    height: 1080,
  })
  const messyCodes = messySource.findings.map((item) => item.code)
  assert.ok(messyCodes.includes('remote_asset'), '远程字体必须报 error')
  assert.ok(messyCodes.includes('font_families'), '超过 2 个字体族必须提示')
  assert.ok(messyCodes.includes('text_too_small'), '小于正文下限的字号必须提示')
  assert.equal(messySource.findings.find((item) => item.code === 'remote_asset').severity, 'error')
  assert.ok(messySource.score < 100)

  // 5.0.3 画面层审美体检：色簇过多、强调色铺满都能抓到。
  const flood = Buffer.alloc(64 * 36 * 3)
  for (let index = 0; index < 64 * 36; index += 1) {
    flood[index * 3] = 255
    flood[index * 3 + 1] = 20
    flood[index * 3 + 2] = 20
  }
  const floodReport = analyzeFrameAesthetic([{ time: 0, rgb: flood }])
  assert.ok(floodReport.findings.some((item) => item.code === 'accent_flood'))
  assert.ok(floodReport.checks.find((item) => item.id === 'frame-palette').status === 'pass')

  const busy = Buffer.alloc(100 * 100 * 3)
  for (let index = 0; index < 100 * 100; index += 1) {
    const color = index % 48
    busy[index * 3] = (color * 5) % 256
    busy[index * 3 + 1] = (color * 7) % 256
    busy[index * 3 + 2] = (color * 11) % 256
  }
  const busyReport = analyzeFrameAesthetic([{ time: 0, rgb: busy }])
  assert.ok(busyReport.findings.some((item) => item.code === 'busy_palette'), '色簇过多必须提示')
  await assert.rejects(
    () => executeMotionTool({ name: 'create_motion_project', args: { name: 'x' } }, {}, {}),
    /没有关联剪辑项目/,
  )

  // 5.1 逐镜创建：shotId 必须下传；模板副本返回 sourceReady 时，只 create 不 write 也算可用。
  const editProjects = useEditProjectStore()
  const toolProject = editProjects.createProject('动效工具回归')
  assert.equal(toolProject.resolution, '2K', '新项目默认导出 2K')
  assert.equal(toolProject.fps, 60, '新项目默认 60fps')
  const salsa = MOTION_TEMPLATES.find((item) => item.id === 'motion-5eb6929e-d9f3-4a49-a69e-0363e45884dc')
  const toolShot = {
    id: 'S01', prompt: '竖屏模板', duration: 4, timelineStart: 0, status: 'running',
    requiredAssetSources: [], requiredAssetPaths: [],
  }
  const toolConversation = {
    id: 'conv_motion_tool',
    projectId: toolProject.id,
    production: {
      id: 'prod_motion_tool', engine: 'animation', status: 'running',
      aspectRatio: '16:9', resolution: '768P', shots: [toolShot],
    },
  }
  const createBodies = []
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url)
    if (href.includes('/local/motion/create')) {
      const body = JSON.parse(init.body)
      createBodies.push(body)
      return new Response(JSON.stringify({
        project: {
          id: 'motion_ready', name: body.name, entry: 'index.html',
          entryUrl: '/local/motion/view/motion_ready/index.html', templateId: salsa.id,
          sourceUrl: '', width: 406, height: 720, fps: 30,
          createdAt: Date.now(), updatedAt: Date.now(), params: {}, missingFiles: [],
          sourceReady: true,
        },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    throw new Error(`未拦截的请求：${href}`)
  }
  try {
    const createdByTool = await executeMotionTool(
      { name: 'create_motion_project', args: { name: salsa.name, templateId: salsa.id, at: 0, duration: 4 } },
      toolConversation,
      {},
    )
    assert.equal(createdByTool.ok, true)
    assert.equal(createBodies.length, 1)
    assert.equal(createBodies[0].shotId, 'S01', '逐镜创建必须把镜号传给服务端')
    assert.equal(createBodies[0].width, 1280)
    assert.equal(createBodies[0].height, 720)
    assert.equal(createBodies[0].duration, 4, '逐镜创建必须把镜头时长传给工程模板')
    assert.equal(toolShot.motionWidth, 406, '必须记住模板真实画幅，写回时才能校验')
    assert.equal(toolShot.motionHeight, 720)
    assert.equal(toolShot.motionSourceReady, true, '完整模板副本无需再 write 也能记为可用')
    assert.ok(toolShot.clipId)
    const toolClip = editProjects.getProject(toolProject.id)?.tracks.flatMap((track) => track.clips)
      .find((clip) => clip.id === toolShot.clipId)
    assert.ok(toolClip)
    assert.equal(toolClip.url, '/local/motion/view/motion_ready/index.html')
  } finally {
    globalThis.fetch = originalFetch
  }

  // 5.2 分割 / 复制 / 粘贴产生的动效片段必须分叉为独立工程；历史共享片段首次改写前也能自动分叉。
  const bridgeFetch = async (url, init = {}) => {
    const method = init.method || 'GET'
    const rawBody = init.body ? String(init.body) : undefined
    const req = {
      url: String(url),
      method,
      on(event, handler) {
        if (event === 'data' && rawBody !== undefined) handler(rawBody)
        if (event === 'end') handler()
      },
    }
    const res = makeRes()
    await service.handle(req, res)
    return new Response(JSON.stringify(res.payload ?? {}), {
      status: res.status || 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }
  const forkProject = editProjects.createProject('动效片段独立回归')
  const sharedClip = editProjects.appendAsset(forkProject.id, {
    kind: 'motion',
    name: '共享动效',
    url: `/local/motion/view/${project.id}/index.html`,
    motionId: project.id,
    duration: 6,
    source: 'chat',
  }, { at: 0, duration: 6 })
  assert.ok(sharedClip)
  const splitRightId = editProjects.splitClip(forkProject.id, sharedClip.id, 3)
  assert.ok(splitRightId)
  const clipIn = (projectId, clipId) => editProjects.getProject(projectId)?.tracks
    .flatMap((track) => track.clips).find((clip) => clip.id === clipId)
  globalThis.fetch = bridgeFetch
  try {
    const forkedId = await editProjects.ensureMotionClipIndependent(forkProject.id, splitRightId)
    assert.notEqual(forkedId, project.id, '分割出的片段必须复制到新工程')
    const left = clipIn(forkProject.id, sharedClip.id)
    const right = clipIn(forkProject.id, splitRightId)
    assert.equal(left.motionId, project.id, '左半段保留原工程')
    assert.equal(left.url, `/local/motion/view/${project.id}/index.html`)
    assert.equal(left.trimStart, 0)
    assert.equal(right.motionId, forkedId, '右半段绑定独立工程 id')
    assert.equal(right.url, `/local/motion/view/${forkedId}/index.html`)
    assert.ok(Math.abs(right.trimStart - 3) < 1e-6, '分割后的右半段必须保留 trimStart=3 的取景偏移')
    const forkedAsset = editProjects.getProject(forkProject.id).assets.find((asset) => asset.id === right.assetId)
    assert.equal(forkedAsset?.motionId, forkedId, '独立工程必须有独立素材记录')
    assert.equal(forkedAsset?.url, right.url)

    // 源码隔离：只改右半段独立工程，左半段源码保持原样。
    const originalPath = path.join(dataDir, 'motion-projects', project.id, 'index.html')
    const forkedPath = path.join(dataDir, 'motion-projects', forkedId, 'index.html')
    const originalBefore = fs.readFileSync(originalPath, 'utf8')
    assert.equal(fs.readFileSync(forkedPath, 'utf8'), originalBefore)
    const rightWrite = await request(service, '/local/motion/write', {
      id: forkedId,
      content: `${originalBefore}\n<!-- only-right -->`,
    })
    assert.equal(rightWrite.status, 200)
    assert.ok(fs.readFileSync(forkedPath, 'utf8').includes('only-right'))
    assert.equal(fs.readFileSync(originalPath, 'utf8'), originalBefore, '修改右半段源码绝不能改写左半段')
    // 渲染产物隔离：原工程的新渲染文件不会被右半段误用。
    const originalRender = path.join(dataDir, 'generated', `${project.id}-${Date.now()}.mp4`)
    fs.writeFileSync(originalRender, '')
    const originalLatest = await request(service, `/local/motion/render/latest?id=${project.id}`)
    assert.equal(path.basename(originalLatest.payload.url), path.basename(originalRender))
    const independentLatest = await request(service, `/local/motion/render/latest?id=${forkedId}`)
    assert.equal(independentLatest.payload.url, '', '右半段渲染产物必须归独立工程')
    fs.rmSync(originalRender, { force: true })

    // 已独立片段重复调用必须幂等，不反复复制工程或素材。
    const assetsBefore = editProjects.getProject(forkProject.id).assets.length
    assert.equal(await editProjects.ensureMotionClipIndependent(forkProject.id, splitRightId), forkedId)
    assert.equal(editProjects.getProject(forkProject.id).assets.length, assetsBefore)

    // 复制片段：新片段分叉，原片段继续用原工程。
    const duplicatedId = editProjects.duplicateClip(forkProject.id, sharedClip.id)
    assert.ok(duplicatedId)
    const duplicatedMotionId = await editProjects.ensureMotionClipIndependent(forkProject.id, duplicatedId)
    assert.notEqual(duplicatedMotionId, project.id)
    assert.notEqual(duplicatedMotionId, forkedId)
    assert.equal(clipIn(forkProject.id, sharedClip.id).motionId, project.id, '复制不能改掉原片段工程')
    assert.equal(clipIn(forkProject.id, duplicatedId).motionId, duplicatedMotionId)

    // 粘贴片段（剪贴板快照与原片段共享工程）同样分叉。
    const trackId = editProjects.getProject(forkProject.id).tracks.find((track) => track.kind === 'video')?.id
    assert.ok(trackId)
    const [clipboardSnapshot] = editProjects.getProject(forkProject.id).tracks[0].clips
    const pastedId = editProjects.insertClip(forkProject.id, trackId, { ...clipboardSnapshot }, 20)
    assert.ok(pastedId)
    const pastedMotionId = await editProjects.ensureMotionClipIndependent(forkProject.id, pastedId)
    assert.notEqual(pastedMotionId, project.id)
    assert.notEqual(pastedMotionId, duplicatedMotionId)
    assert.equal(clipIn(forkProject.id, pastedId).motionId, pastedMotionId)

    // 历史遗留：S12 两段仍共用同一个已被改写为 4 秒的工程，右半段 trimStart=4.9886s。
    // 分叉右半段时源已不覆盖旧取景窗口，必须自动归零；左半段保持绑定原工程。
    const legacyProject = editProjects.createProject('历史共享片段回归')
    const legacyLeft = editProjects.appendAsset(legacyProject.id, {
      kind: 'motion', name: 'S12 左半段', url: `/local/motion/view/${cloned.id}/index.html`,
      motionId: cloned.id, duration: 4.9886, source: 'chat',
    }, { at: 0, duration: 4.9886 })
    const legacyRight = editProjects.appendAsset(legacyProject.id, {
      kind: 'motion', name: 'S12 右半段', url: `/local/motion/view/${cloned.id}/index.html`,
      motionId: cloned.id, duration: 4.0114, source: 'chat',
    }, { at: 10, duration: 4.0114 })
    legacyRight.trimStart = 4.9886
    const legacyForkedId = await editProjects.ensureMotionClipIndependent(legacyProject.id, legacyRight.id)
    assert.notEqual(legacyForkedId, cloned.id)
    assert.equal(clipIn(legacyProject.id, legacyLeft.id).motionId, cloned.id, '只分叉选中的右半段')
    assert.equal(clipIn(legacyProject.id, legacyRight.id).trimStart, 0, '源时长不再覆盖 trimStart 时必须归零')

    // 写回后取景窗口归一：整段重写为与片段等长时归零，仍覆盖原窗口时保持偏移。
    const normalizeClip = editProjects.appendAsset(legacyProject.id, {
      kind: 'motion', name: '写回归一', url: `/local/motion/view/${legacyForkedId}/index.html`,
      motionId: legacyForkedId, duration: 4.0114, source: 'chat',
    }, { at: 20, duration: 4.0114 })
    normalizeClip.trimStart = 4.9886
    editProjects.normalizeMotionClipWindow(legacyProject.id, legacyForkedId, 4)
    assert.equal(normalizeClip.trimStart, 0, '工程重写为片段等长后取景起点必须归零')
    normalizeClip.trimStart = 3
    editProjects.normalizeMotionClipWindow(legacyProject.id, legacyForkedId, 9)
    assert.equal(normalizeClip.trimStart, 3, '工程仍覆盖原取景窗口时不能擅自改偏移')

    // 动效窗口约束：入轨、裁剪、改取景起点与改写源时都不能让片段超过工程源时长。
    const clampProject = editProjects.createProject('动效窗口约束回归')
    const clampClip = editProjects.appendAsset(clampProject.id, {
      kind: 'motion', name: '短工程', url: '/local/motion/view/motion_short/index.html',
      motionId: 'motion_short', duration: 5, source: 'library',
    }, { at: 0, duration: 9 })
    assert.ok(clampClip)
    assert.equal(clampClip.duration, 5, '动效入轨不能超过工程源时长')
    editProjects.updateClip(clampProject.id, clampClip.id, { duration: 8 })
    assert.equal(clampClip.duration, 5, '拉长动效片段不能超过源时长')
    editProjects.updateClip(clampProject.id, clampClip.id, { trimStart: 3, duration: 5 })
    assert.equal(clampClip.duration, 2, '取景起点之后只剩源内余量')
    editProjects.updateClip(clampProject.id, clampClip.id, { trimStart: 8 })
    assert.equal(clampClip.trimStart, 0, '取景起点超出源时长必须归零')
    assert.equal(clampClip.duration, 5)
    assert.equal(editProjects.syncMotionAssetDuration(clampProject.id, 'motion_short', 8), true)
    assert.equal(
      editProjects.getProject(clampProject.id).assets.find((asset) => asset.id === clampClip.assetId)?.duration,
      8,
      '写回工程后必须同步素材源时长',
    )
    editProjects.updateClip(clampProject.id, clampClip.id, { duration: 8 })
    assert.equal(clampClip.duration, 8)
    editProjects.normalizeMotionClipWindow(clampProject.id, 'motion_short', 6)
    assert.equal(clampClip.duration, 6, '源缩短后片段同步收回到源时长')

    const { describeClipContext } = await vite.ssrLoadModule('/src/features/agent/clipContext.ts')
    const trimContext = describeClipContext([{
      id: 'clip_trim', name: 'S12 右半段', kind: 'motion', trackId: 'trk', trackName: '轨道 1',
      trackKind: 'video', start: 95.4, duration: 4.01, trimStart: 4.9886, motionId: forkedId, scope: 'clip',
    }])
    assert.ok(trimContext.includes('trimStart=5.0s'), '选中片段上下文必须告诉模型源内取景起点')
    assert.ok(trimContext.includes('独立'), '上下文必须说明片段已独立')
  } finally {
    globalThis.fetch = originalFetch
  }

  // 本机 CLI 直接改盘时，宿主重读源码必须升版，剪辑区预览才会重建为最新画面。
  const motionStore = useMotionStore()
  const storeReads = ['<html>A</html>']
  globalThis.fetch = async (url) => {
    if (String(url).includes('/local/motion/read')) {
      return new Response(JSON.stringify({ ok: true, content: storeReads.at(-1) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    throw new Error(`未拦截的请求：${url}`)
  }
  try {
    const firstLoad = await motionStore.refreshFromDisk('motion_probe')
    assert.equal(firstLoad.sourceVersion, 1, '首次读取就要升版，保证预览加载最新源码')
    const unchanged = await motionStore.refreshFromDisk('motion_probe')
    assert.equal(unchanged.sourceVersion, 1, '源码没变时不必重建播放器')
    storeReads.push('<html>B</html>')
    const externalWrite = await motionStore.refreshFromDisk('motion_probe')
    assert.equal(externalWrite.sourceVersion, 2, '外部写入后必须升版，预览才会换成最新画面')
    assert.equal(externalWrite.source, '<html>B</html>')
  } finally {
    globalThis.fetch = originalFetch
  }

  // 工程时长元数据变化同样要推进 sourceVersion，并更新 store 里的 meta。
  let metaProbe = { id: 'motion_meta_probe', duration: 6, entryUrl: '/local/motion/view/motion_meta_probe/index.html' }
  globalThis.fetch = async (url) => {
    if (String(url).includes('/local/motion/list')) {
      return new Response(JSON.stringify({ ok: true, projects: [metaProbe] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    if (String(url).includes('/local/motion/read')) {
      return new Response(JSON.stringify({ ok: true, content: '<html>same</html>' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    throw new Error(`未拦截的请求：${url}`)
  }
  try {
    const loadedMeta = await motionStore.refreshFromDisk('motion_meta_probe')
    assert.equal(loadedMeta.sourceVersion, 1)
    assert.equal(loadedMeta.meta?.duration, 6)
    metaProbe = { ...metaProbe, duration: 4 }
    const changedMeta = await motionStore.refreshFromDisk('motion_meta_probe')
    assert.equal(changedMeta.sourceVersion, 2, '工程时长变化后必须升版，预览与取景才按新时长重建')
    assert.equal(changedMeta.meta?.duration, 4)
  } finally {
    globalThis.fetch = originalFetch
  }

  // 动效复查工具：检测环境缺 esbuild 时必须明确告知不要改稿，而不是伪装成源码错误。
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url)
    if (href.includes('/local/motion/check')) {
      return new Response(JSON.stringify({
        ok: true, passed: false, motionId: 'motion_runtime', checkedAt: Date.now(), durationMs: 1,
        browserSkipped: true, summary: { errorCount: 1, warningCount: 0, infoCount: 0, findings: 1 },
        findings: [{
          stage: 'runtime', severity: 'error', code: 'runtime_error',
          message: "Cannot find package 'esbuild' imported from /Applications/Stepframe.app/Contents/Resources/app/node_modules/hyperframes/dist/chunk.js",
          selector: '', sourceFile: 'index.html', time: 0,
        }],
        log: '',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/motion/frames')) {
      return new Response(JSON.stringify({
        ok: true, motionId: 'motion_runtime', frames: [], findings: [],
        summary: { errorCount: 0, warningCount: 0, motionRange: 0 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    throw new Error(`未拦截的请求：${href}`)
  }
  try {
    const unavailableReview = await executeMotionTool(
      { name: 'review_motion_project', args: { motionId: 'motion_runtime' } },
      {},
      {},
    )
    assert.equal(unavailableReview.ok, true, '环境故障不能作为工具失败逼模型返工')
    assert.equal(unavailableReview.reviewUnavailable, true)
    assert.equal(unavailableReview.passed, false, '环境不可用时不能声称复查通过')
    assert.equal(unavailableReview.summary.errorCount, 0)
    assert.equal(unavailableReview.findings.length, 0, 'esbuild 等环境 finding 不得混入源码问题')
    assert.match(unavailableReview.message, /不要因此修改源码/)
    assert.match(unavailableReview.message, /esbuild/)
  } finally {
    globalThis.fetch = originalFetch
  }
  // 渲染门禁抓帧遇环境故障同样直接说明环境问题，不引导模型改源码。
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url)
    if (href.includes('/local/motion/frames')) {
      return new Response(JSON.stringify({
        ok: false,
        error: "动效运行组件缺失（esbuild）：安装包不完整，请重新安装 Stepframe。（Cannot find package 'esbuild'）",
      }), { status: 500, headers: { 'Content-Type': 'application/json' } })
    }
    throw new Error(`未拦截的请求：${href}`)
  }
  try {
    await assert.rejects(
      () => executeMotionTool({ name: 'render_motion_project', args: { motionId: 'motion_runtime' } }, {}, {}),
      /不要修改源码/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }

  // 成片级检查：只靠 lint 抓不到「开场空白 / 整镜静止」，必须能对真实帧判定。
  const flat = new Uint8Array(64 * 36).fill(240)
  assert.equal(frameCoverage(flat), 0, '整幅纯背景必须判为零覆盖')
  const halfInk = new Uint8Array(64 * 36).fill(240)
  halfInk.fill(20, 0, halfInk.length / 2)
  assert.ok(Math.abs(frameCoverage(halfInk) - 0.5) < 0.02, '半数像素有内容时应接近 50% 覆盖')
  assert.equal(frameDiff(flat, flat), 0, '完全相同两帧的差异必须为 0')
  assert.ok(frameDiff(flat, halfInk) > 0.1, '明暗变化必须被算进运动量')
  assert.equal(frameChangedRatio(flat, flat), 0, '完全相同两帧的变化像素占比必须为 0')
  assert.ok(Math.abs(frameChangedRatio(flat, halfInk) - 0.5) < 0.02, '半数像素变化必须被识别')
  // 只改一小块画面（书写、数字增长）时平均差会很低，但变化像素占比仍能判定「在动」。
  const smallChange = new Uint8Array(flat)
  smallChange.fill(20, 0, 20)
  assert.ok(frameDiff(flat, smallChange) < 0.01, '小面积变化的全屏平均差确实很低')
  assert.ok(frameChangedRatio(flat, smallChange) > 0.005, '小面积变化必须仍被判定为有运动')

  // 时长契约：根合成与片段轨道都要覆盖需要的秒数，多片段顺序排布按最远终点判断。
  const multiClipSource = '<div id="root" data-composition-id="main" data-duration="6"></div><section class="clip" data-start="0" data-duration="3"></section><section class="clip" data-start="3" data-duration="3"></section>'
  assert.deepEqual(motionTimingProblems(multiClipSource, 6), [], '顺序多片段覆盖到 6 秒时不能误报')
  const shortRoot = motionTimingProblems(multiClipSource, 7)
  assert.ok(shortRoot.some((item) => item.includes('根合成')), '根合成短于需求必须指出')
  assert.ok(shortRoot.some((item) => item.includes('片段轨道')), '片段轨道短于需求必须指出')
  assert.ok(
    motionTimingProblems('<div data-composition-id="main" data-duration="6"></div><section class="clip" data-start="0" data-duration="4"></section>', 6)
      .some((item) => item.includes('片段轨道')),
    '根够长但片段轨道提前结束也要报错',
  )
  assert.ok(
    motionTimingProblems('<section class="clip" data-start="0" data-duration="6"></section>', 6)[0].includes('缺少根合成'),
    '缺少根合成必须报错',
  )
  assert.deepEqual(motionTimingProblems(multiClipSource, 0), [], '没有时长要求时不限制')

  // 后段静止检测：最后一段采样帧几乎不变且整镜曾运动过，才是提前静止。
  const craftFrame = (time, luma) => ({ time, luma, coverage: 0.5 })
  const movingFrames = [
    craftFrame(0, flat), craftFrame(1, halfInk), craftFrame(2, flat), craftFrame(3, halfInk),
  ]
  assert.equal(detectStaticTail(movingFrames, 3).staticTail, false, '片尾仍在运动不能误报')
  const tailFrames = [
    craftFrame(0, flat), craftFrame(1, halfInk), craftFrame(2, halfInk), craftFrame(3, halfInk),
  ]
  const tailReport = detectStaticTail(tailFrames, 3)
  assert.equal(tailReport.staticTail, true, '动画提前结束后只剩静止尾帧必须识别')
  assert.equal(tailReport.lastChanged, 0)
  assert.equal(detectStaticTail(tailFrames.slice(0, 2), 3).staticTail, false, '两帧不足以判断尾段静止')
  const craftFindings = evaluateFrameCraft(tailFrames, { rootDuration: 2, expectedDuration: 3.5 })
  assert.ok(craftFindings.findings.some((item) => item.code === 'static_tail'), '帧判定必须给出 static_tail')
  assert.ok(craftFindings.findings.some((item) => item.code === 'short_duration'), '工程短于片段必须给出 short_duration')
  assert.ok(MOTION_FRAME_BLOCK_CODES.has('static_tail') && MOTION_FRAME_BLOCK_CODES.has('short_duration'), '后段静止与时长不足必须是拦截项')

  const animationPrompt = buildAgentSystemPrompt({ mode: 'create', creativeEngine: 'animation' })
  assert.ok(animationPrompt.includes('首帧已成立'), '动画模式系统提示词必须带成片契约')
  assert.ok(animationPrompt.includes('撑满') && animationPrompt.includes('禁止提前结束'), '提示词必须强调动画撑满片段时长')
  assert.ok(animationPrompt.includes('后段提前静止') && animationPrompt.includes('工程时长不足'), '提示词必须提醒复查后段提前静止与工程时长不足问题')
  assert.ok(animationPrompt.includes('至少一次看得见的尺度或状态变化'), '成片契约必须要求主体发生可感知变化')
  assert.ok(animationPrompt.includes('动效模板、内置风格模板'), '契约必须明确覆盖内置风格模板')
  assert.ok(animationPrompt.includes('首帧状态') && animationPrompt.includes('视觉事件'), '动画模式必须带分镜三要素要求')
  assert.ok(animationPrompt.includes(MOTION_STANDARD_ID), '系统提示词必须带规范版本号，便于追溯')
  assert.ok(animationPrompt.includes('grill-me 创作澄清协议'), '动画创作必须注入 grill-me，不能因新流程跳过澄清')
  assert.ok(animationPrompt.includes('onestep-ask'), '动画澄清必须使用提问卡片协议')
  assert.ok(animationPrompt.includes('最多 2 问'), '动画澄清必须限制提问轮数，避免停在确认前')
  assert.ok(animationPrompt.includes('动画工程交付'), '动画工程交付说明不能被协议替换掉')
  assert.ok(animationPrompt.includes('generate_voiceover'), '旁白文本存在时必须能直接生成旁白')
  assert.ok(animationPrompt.includes('不要理会旧的“必须先征得同意”限制'), '旁白文本存在时可直接生成，不再要求先征得同意')
  assert.ok(animationPrompt.includes('本机语音模型重新转写对齐'), '成片后改稿要能用本机语音模型重新对齐字幕')
  assert.ok(animationPrompt.includes('list_motion_templates'), '换风格必须保留模板检索能力')
  assert.ok(animationPrompt.includes('不要声称“没有模板检索工具”'), '提示词必须禁止谎称没有模板工具')
  const aigcPrompt = buildAgentSystemPrompt({ mode: 'create', creativeEngine: 'aigc' })
  assert.ok(!aigcPrompt.includes('首帧已成立'), 'AIGC 模式不应带动效契约')
  assert.ok(aigcPrompt.includes('create_motion_project'), 'AIGC 模式下用户点名动效工程时必须能调用代码动画工具')
  assert.ok(aigcPrompt.includes('不需要用户切换模式'), 'AIGC 模式不能把动效请求推回模式切换')

  // 出片门禁：error 级成片问题必须能拦下渲染，并给出可执行改法。
  assert.ok(MOTION_FRAME_BLOCK_CODES.has('blank_opening') && MOTION_FRAME_BLOCK_CODES.has('static_shot'), '首帧空白与整镜静止必须是拦截项')
  const blockMessage = motionRenderBlockMessage([
    { code: 'blank_opening', message: '首帧几乎是空背景（有效像素 0.4%）。' },
  ])
  assert.ok(blockMessage.includes('已阻止渲染'), '门禁提示必须说明已阻止渲染')
  assert.ok(blockMessage.includes('blank_opening') && blockMessage.includes('force=true'), '门禁提示必须带问题码与跳过方式')

  // 工具 schema：分镜字段要写清三要素，出片工具要暴露 force 开关。
  const animationTools = agentToolsForMode('create', 'animation')
  const storyboardTool = animationTools.find((tool) => tool.function.name === 'prepare_storyboard')
  assert.ok(
    JSON.stringify(storyboardTool).includes('首帧状态') && JSON.stringify(storyboardTool).includes('视觉事件'),
    'prepare_storyboard 必须要求写清首帧状态与视觉事件',
  )
  const renderTool = animationTools.find((tool) => tool.function.name === 'render_motion_project')
  assert.ok(renderTool?.function.parameters?.properties?.force, 'render_motion_project 必须提供 force 跳过开关')

  const fixPrompt = motionFrameFixPrompt('S02', [
    { code: 'blank_opening', message: '首帧几乎是空背景（有效像素 0.4%）。' },
  ])
  assert.ok(fixPrompt.includes('S02') && fixPrompt.includes('0.4%'), '改稿提示必须带上实测问题')
  assert.ok(fixPrompt.includes('第 0 帧'), '首帧空白必须给出可执行的改法')

  console.log('✓ 动效模板库 目录、复刻提示词、参数契约、动效工程服务与 Agent 动效工具全部通过（无付费调用）')
} finally {
  await vite.close()
  fs.rmSync(dataDir, { recursive: true, force: true })
}
