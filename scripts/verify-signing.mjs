#!/usr/bin/env node
/**
 * 校验安装包的代码签名与苹果公证结果。
 *
 *   node scripts/verify-signing.mjs --release-dir=release
 *   node scripts/verify-signing.mjs --release-dir=release/build-1.2.0
 *
 * macOS 会检查 Developer ID 签名、所有嵌套 Mach-O、spctl 与 stapler；
 * Windows 会检查 exe 是否包含 Authenticode 证书表，有 osslsigncode 时再完整验签。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const releaseDirArg = args.find((item) => item.startsWith('--release-dir='))
const releaseDir = path.resolve(root, releaseDirArg ? releaseDirArg.slice('--release-dir='.length) : 'release')

function run(command, commandArgs, options = {}) {
  return spawnSync(command, commandArgs, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  })
}

const failures = []
const notes = []

function fail(message) {
  failures.push(message)
  console.log(`  ✗ ${message}`)
}

function ok(message) {
  console.log(`  ✓ ${message}`)
}

function isMachO(file) {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(4)
    if (fs.readSync(fd, buffer, 0, 4, null) !== 4) return false
    const hex = buffer.toString('hex')
    return ['feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', 'bebafeca'].includes(hex)
  } catch {
    return false
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

const MACHO_BINARIES = [
  'Contents/MacOS/Stepframe',
  'Contents/Resources/chromium/chrome-headless-shell',
  'Contents/Resources/ffmpeg/ffmpeg',
  'Contents/Resources/ffmpeg/ffprobe',
  'Contents/Resources/compositor/remotion',
  'Contents/Resources/asr/bin/stepframe-asr',
]

function verifyMacApp(appPath) {
  const label = path.relative(releaseDir, appPath) || appPath
  if (!fs.existsSync(appPath)) {
    notes.push(`未找到 ${label}，跳过`)
    return
  }
  console.log(`\n▶ macOS：${label}`)
  if (process.platform !== 'darwin') {
    fail(`${label} 需要在 macOS 上校验签名`)
    return
  }

  const verify = run('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
  if (verify.status === 0) ok('codesign --verify --deep --strict 通过')
  else fail(`codesign 校验失败：${(verify.stderr || verify.stdout || '').trim()}`)

  const info = run('codesign', ['-dv', '--verbose=4', appPath])
  const infoText = `${info.stdout || ''}\n${info.stderr || ''}`
  const authority = /Authority=Developer ID Application: ([^\n]+)/.exec(infoText)
  const team = /TeamIdentifier=([^\n]+)/.exec(infoText)?.[1]?.trim() || ''
  if (authority) ok(`主程序签名：Developer ID Application: ${authority[1].trim()}`)
  else fail('主程序不是 Developer ID Application 签名')
  if (team && team !== 'not set') ok(`Team ID：${team}`)
  else fail('主程序缺少 Team ID（仍是 ad-hoc 或未签名）')

  for (const relative of MACHO_BINARIES) {
    const file = path.join(appPath, relative)
    if (!fs.existsSync(file)) {
      fail(`缺少内置运行时：${relative}`)
      continue
    }
    const child = run('codesign', ['-dv', '--verbose=2', file])
    const childText = `${child.stdout || ''}\n${child.stderr || ''}`
    const childAuthority = /Authority=Developer ID Application: ([^\n]+)/.exec(childText)
    const childTeam = /TeamIdentifier=([^\n]+)/.exec(childText)?.[1]?.trim() || ''
    if (child.status === 0 && childAuthority && childTeam && childTeam !== 'not set') {
      ok(`${relative} 已使用 Developer ID 签名`)
    } else {
      fail(`${relative} 没有 Developer ID 签名`)
    }
  }

  let nestedUnsigned = 0
  const stack = [appPath]
  while (stack.length) {
    const current = stack.pop()
    const stat = fs.lstatSync(current)
    if (stat.isSymbolicLink()) continue
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(current)) stack.push(path.join(current, entry))
      continue
    }
    if (!isMachO(current)) continue
    const result = run('codesign', ['-dv', '--verbose=2', current])
    const text = `${result.stdout || ''}\n${result.stderr || ''}`
    if (result.status !== 0 || !/Authority=Developer ID Application:/.test(text)) {
      nestedUnsigned += 1
      if (nestedUnsigned <= 8) fail(`嵌套二进制未用 Developer ID 签名：${path.relative(appPath, current)}`)
    }
  }
  if (!nestedUnsigned) ok('所有嵌套 Mach-O 均使用 Developer ID 签名')
  else fail(`共有 ${nestedUnsigned} 个嵌套 Mach-O 未使用 Developer ID 签名`)

  const staple = run('xcrun', ['stapler', 'validate', appPath])
  if (staple.status === 0) ok('公证票据已装订（stapler validate）')
  else fail(`未装订公证票据：${(staple.stderr || staple.stdout || '').trim()}`)

  const assess = run('spctl', ['--assess', '--type', 'execute', '--verbose=4', appPath])
  const assessText = `${assess.stdout || ''}\n${assess.stderr || ''}`
  if (assess.status === 0 && /accepted/.test(assessText) && /Notarized Developer ID/.test(assessText)) {
    ok('Gatekeeper 评估：accepted（Notarized Developer ID）')
  } else {
    fail(`Gatekeeper 评估未通过：${assessText.trim().replace(/\s+/g, ' ')}`)
  }
}

function peCertificateInfo(file) {
  const buffer = fs.readFileSync(file)
  if (buffer.length < 64 || buffer.readUInt16LE(0) !== 0x5a4d) return { validPe: false, signed: false, size: 0 }
  const peOffset = buffer.readUInt32LE(0x3c)
  if (peOffset + 24 > buffer.length || buffer.toString('ascii', peOffset, peOffset + 4) !== 'PE\0\0') {
    return { validPe: false, signed: false, size: 0 }
  }
  const optionalOffset = peOffset + 24
  const magic = buffer.readUInt16LE(optionalOffset)
  const dataDirectoryOffset = optionalOffset + (magic === 0x20b ? 112 : 96)
  const securityOffset = dataDirectoryOffset + 4 * 8
  if (securityOffset + 8 > buffer.length) return { validPe: true, signed: false, size: 0 }
  const size = buffer.readUInt32LE(securityOffset + 4)
  return { validPe: true, signed: size > 0, size }
}

function verifyWindowsFile(file) {
  const label = path.relative(releaseDir, file) || file
  const info = peCertificateInfo(file)
  if (!info.validPe) {
    fail(`${label} 不是有效的 PE 文件`)
    return
  }
  if (!info.signed) {
    fail(`${label} 未签名（没有 Authenticode 证书表）`)
    return
  }
  const hasOssl = run('which', ['osslsigncode']).status === 0
  if (hasOssl) {
    const verify = run('osslsigncode', ['verify', '-in', file])
    if (verify.status === 0) ok(`${label} Authenticode 验签通过`)
    else fail(`${label} osslsigncode 验签失败：${(verify.stderr || verify.stdout || '').trim()}`)
  } else {
    ok(`${label} 含 Authenticode 签名（本机无 osslsigncode，未做链验签）`)
  }
}

function verifyWindows() {
  const installer = path.join(releaseDir, `Stepframe-${JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version}-x64.exe`)
  const unpacked = path.join(releaseDir, 'win-unpacked')
  const files = []
  if (fs.existsSync(installer)) files.push(installer)
  if (fs.existsSync(unpacked)) {
    const stack = [unpacked]
    while (stack.length) {
      const current = stack.pop()
      const stat = fs.lstatSync(current)
      if (stat.isSymbolicLink()) continue
      if (stat.isDirectory()) {
        for (const entry of fs.readdirSync(current)) stack.push(path.join(current, entry))
      } else if (/\.exe$/i.test(current)) {
        files.push(current)
      }
    }
  }
  if (!files.length) {
    notes.push('未找到 Windows 安装包，跳过')
    return
  }
  console.log('\n▶ Windows：Authenticode 签名')
  for (const file of files) verifyWindowsFile(file)
}

const macApps = [
  path.join(releaseDir, 'mac-arm64', 'Stepframe.app'),
  path.join(releaseDir, 'mac', 'Stepframe.app'),
]
for (const app of macApps) verifyMacApp(app)
verifyWindows()

console.log('')
if (notes.length) for (const note of notes) console.log(`· ${note}`)
if (failures.length) {
  console.error(`✗ 签名校验失败：${failures.length} 项`)
  process.exit(1)
}
console.log('✓ 安装包签名校验全部通过')
