/**
 * macOS 兼容性回归：同一份源码要能同时出 Apple Silicon 与 Intel 安装包，
 * 并且随包的原生组件最低系统不高于 macOS 13（Ventura）。
 *
 * 只检查配置与已准备好的构建产物，不联网、不触发渲染；
 * 没准备运行时时跳过对应文件检查（打包脚本本身会报错）。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const build = pkg.build || {}
const TARGET_ARCHS = ['arm64', 'x64']
const MACOS_FLOOR = '13.0'

let checks = 0
function check(name, fn) {
  fn()
  checks += 1
  console.log(`✓ ${name}`)
}
function skip(name, reason) {
  console.log(`· ${name}（跳过：${reason}）`)
}

const exists = (file) => fs.existsSync(file)

function runTool(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  return result.status === 0 ? String(result.stdout || '') : ''
}

function lipoArchs(file) {
  return runTool('lipo', ['-archs', file]).trim().split(/\s+/).filter(Boolean)
}

function minMacosSlices(file) {
  const lines = runTool('otool', ['-l', file]).split('\n')
  const versions = []
  let mode = ''
  for (const line of lines) {
    if (line.includes('cmd LC_BUILD_VERSION')) mode = 'minos'
    else if (line.includes('cmd LC_VERSION_MIN_MACOSX')) mode = 'version'
    else if (line.includes('Load command')) mode = ''
    else if (mode === 'minos') {
      const match = line.match(/\bminos\s+(\d+\.\d+(?:\.\d+)?)/)
      if (match) {
        versions.push(match[1])
        mode = ''
      }
    } else if (mode === 'version') {
      // 老工具链只有 LC_VERSION_MIN_MACOSX，字段名是 version 而不是 minos。
      const match = line.match(/\bversion\s+(\d+\.\d+(?:\.\d+)?)/)
      if (match) {
        versions.push(match[1])
        mode = ''
      }
    }
  }
  return versions
}

function versionAtMost(version, ceiling) {
  const left = String(version).split('.').map(Number)
  const right = String(ceiling).split('.').map(Number)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] || 0
    const b = right[index] || 0
    if (a !== b) return a < b
  }
  return true
}

const archName = (arch) => (arch === 'x64' ? 'x86_64' : 'arm64')

function assertArch(file, arch, label) {
  const actual = lipoArchs(file)
  assert.ok(
    actual.includes(archName(arch)),
    `${label} 架构不匹配：${file} 是 ${actual.join(' + ') || '未知'}，需要 ${archName(arch)}`,
  )
}

function assertMacosFloor(file, label) {
  const slices = minMacosSlices(file)
  assert.ok(slices.length, `${label} 读不到最低系统版本：${file}`)
  const highest = slices.reduce((worst, item) => (versionAtMost(item, worst) ? worst : item), '0.0')
  assert.ok(
    versionAtMost(highest, MACOS_FLOOR),
    `${label} 最低系统是 macOS ${highest}，高于目标 ${MACOS_FLOOR}：${file}`,
  )
}

if (process.platform !== 'darwin') {
  console.log(`· 非 macOS 平台（${process.platform}），跳过原生组件检查`)
} else {
  check('打包目标同时包含 arm64 与 x64', () => {
    const target = (build.mac?.target || []).find((item) => item?.target === 'dmg')
    const archs = target?.arch || []
    for (const arch of TARGET_ARCHS) assert.ok(archs.includes(arch), `缺少 ${arch} 的 DMG 目标`)
    assert.match(build.artifactName || '', /\$\{arch\}/, '安装包文件名必须带 ${arch}，否则两个架构会互相覆盖')
    assert.ok(!build.electronDist, 'electronDist 会固定成构建机架构的 Electron，Intel 包会打不开')
    assert.ok(
      versionAtMost(build.mac?.minimumSystemVersion || MACOS_FLOOR, MACOS_FLOOR),
      `Info.plist 最低系统不能高于 ${MACOS_FLOOR}`,
    )
  })

  check('原生运行时按 ${arch} 分别打包', () => {
    const resources = build.extraResources || []
    for (const name of ['chromium', 'ffmpeg', 'compositor']) {
      const item = resources.find((entry) => entry?.to === name)
      assert.ok(item, `extraResources 缺少 ${name}`)
      assert.match(item.from || '', /\$\{arch\}$/, `${name} 的来源必须按架构区分`)
    }
  })

  check('Remotion 渲染器与预编译 bundle 版本一致', () => {
    const renderer = JSON.parse(
      fs.readFileSync(path.join(root, 'node_modules', '@remotion', 'renderer', 'package.json'), 'utf8'),
    ).version
    const remotionPkg = JSON.parse(
      fs.readFileSync(path.join(root, 'pipeline', 'remotion', 'package.json'), 'utf8'),
    )
    assert.equal(remotionPkg.dependencies?.remotion, renderer, 'pipeline/remotion 与 @remotion/renderer 版本必须一致')
    const installed = path.join(root, 'pipeline', 'remotion', 'node_modules', 'remotion', 'package.json')
    if (exists(installed)) {
      assert.equal(JSON.parse(fs.readFileSync(installed, 'utf8')).version, renderer, '已安装的 remotion 版本不一致')
    }
    const marker = path.join(root, '.runtime', 'remotion-bundle.json')
    if (exists(marker) && exists(path.join(root, 'pipeline', 'remotion', 'bundle', 'index.html'))) {
      assert.equal(JSON.parse(fs.readFileSync(marker, 'utf8')).version, renderer, 'bundle 是旧版本编译的，需重建')
    }
  })

  // @remotion/renderer 把 react 声明成 peerDependency，但它的 dist 里直接 require('react/jsx-runtime')。
  // electron-builder 只收进 dependencies，漏掉就会出现「装好的 App 渲染时报 Cannot find module 'react/jsx-runtime'」。
  check('渲染器的 peer 依赖已声明为运行时依赖', () => {
    const renderer = JSON.parse(
      fs.readFileSync(path.join(root, 'node_modules', '@remotion', 'renderer', 'package.json'), 'utf8'),
    )
    for (const name of Object.keys(renderer.peerDependencies || {})) {
      assert.ok(pkg.dependencies?.[name], `${name} 是 @remotion/renderer 的运行时依赖，必须写进 dependencies`)
    }
  })

  const asrBin = path.join(root, '.runtime', 'tools', 'asr', 'bin', 'stepframe-asr')
  if (exists(asrBin)) {
    check('语音运行时是 arm64 + x86_64 通用二进制', () => {
      const archs = lipoArchs(asrBin)
      for (const arch of TARGET_ARCHS) assertArch(asrBin, arch, '语音运行时')
      assert.ok(archs.length >= 2, `语音运行时是单架构：${archs.join(' + ')}`)
    })
    check(`语音运行时最低系统不高于 macOS ${MACOS_FLOOR}`, () => assertMacosFloor(asrBin, '语音运行时'))
  } else {
    skip('语音运行时', '尚未运行 npm run setup:pipeline')
  }

  for (const arch of TARGET_ARCHS) {
    const ffmpeg = path.join(root, '.runtime', 'ffmpeg', arch, 'ffmpeg')
    const ffprobe = path.join(root, '.runtime', 'ffmpeg', arch, 'ffprobe')
    if (!exists(ffmpeg) || !exists(ffprobe)) {
      skip(`${arch} ffmpeg`, '尚未运行 npm run prepare:runtime')
    } else {
      check(`${arch} ffmpeg / ffprobe 架构正确`, () => {
        assertArch(ffmpeg, arch, 'ffmpeg')
        assertArch(ffprobe, arch, 'ffprobe')
        assertMacosFloor(ffmpeg, 'ffmpeg')
        assertMacosFloor(ffprobe, 'ffprobe')
        // 旧流程会把 node_modules 里过期的 ffmpeg(6.0 之前) 复制进来，这里兜住。
        const version = runTool(ffmpeg, ['-version']).match(/ffmpeg version (\d+)\./)
        assert.ok(version, `读不到 ffmpeg 版本：${ffmpeg}`)
        assert.ok(Number(version[1]) >= 6, `${arch} ffmpeg 版本过旧：${version[1]}.x`)
      })
    }

    const chromium = path.join(root, '.runtime', 'chromium', arch, 'chrome-headless-shell')
    if (exists(chromium)) {
      check(`${arch} 无头 Chromium 架构与最低系统正确`, () => {
        assertArch(chromium, arch, 'Chromium')
        assertMacosFloor(chromium, 'Chromium')
      })
    } else {
      skip(`${arch} Chromium`, '尚未运行 npm run prepare:runtime')
    }

    const compositor = path.join(root, '.runtime', 'compositor', arch, 'remotion')
    if (exists(compositor)) {
      check(`${arch} Remotion 合成器架构与最低系统正确`, () => {
        assertArch(compositor, arch, 'Remotion 合成器')
        assertMacosFloor(compositor, 'Remotion 合成器')
      })
    } else {
      skip(`${arch} Remotion 合成器`, '尚未运行 npm run prepare:runtime')
    }
  }

  const electronPlist = path.join(root, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'Info.plist')
  if (exists(electronPlist)) {
    check('Electron 本体最低系统不高于目标', () => {
      const value = runTool('/usr/libexec/PlistBuddy', ['-c', 'Print :LSMinimumSystemVersion', electronPlist]).trim()
      assert.ok(value, '读不到 Electron 的 LSMinimumSystemVersion')
      assert.ok(versionAtMost(value, MACOS_FLOOR), `Electron 最低系统是 macOS ${value}`)
    })
  }
}

console.log(`\n${checks} 项检查通过`)
