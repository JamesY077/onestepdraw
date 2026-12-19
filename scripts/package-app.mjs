#!/usr/bin/env node
/**
 * 打包桌面端，并自动处理代码签名配置。
 *
 *   node scripts/package-app.mjs --mac
 *   node scripts/package-app.mjs --mac --dir
 *   node scripts/package-app.mjs --win --x64
 *   node scripts/package-app.mjs --mac --win
 *
 * 签名凭据从环境变量或 ~/stepframe-deploy/signing.env 读取（文件不进 git）：
 *
 *   # macOS：Developer ID Application 证书 + 公证凭据
 *   MAC_CSC_LINK=/absolute/path/DeveloperIDApplication.p12
 *   MAC_CSC_KEY_PASSWORD=证书密码
 *   APPLE_API_KEY=/absolute/path/AuthKey_XXXX.p8
 *   APPLE_API_KEY_ID=XXXXXXXXXX
 *   APPLE_API_ISSUER=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
 *   # 或者 APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID
 *
 *   # Windows：Authenticode 代码签名证书
 *   WIN_CSC_LINK=/absolute/path/windows-codesign.pfx
 *   WIN_CSC_KEY_PASSWORD=证书密码
 *
 * 没有对应证书时回退 ad-hoc 签名（仅用于本地开发）；传 --require-signing 可强制失败，
 * 避免未签名的安装包被误发布。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseEnvFile(file) {
  const result = {}
  if (!fs.existsSync(file)) return result
  for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    result[match[1]] = value
  }
  return result
}

function loadSigningEnv() {
  const file = path.resolve(
    process.env.STEPFRAME_SIGNING_ENV || path.join(os.homedir(), 'stepframe-deploy', 'signing.env'),
  )
  const values = parseEnvFile(file)
  for (const [key, value] of Object.entries(values)) {
    if (!process.env[key]) process.env[key] = value
  }
  return fs.existsSync(file) ? file : ''
}

function hasKeychainDeveloperId() {
  if (process.platform !== 'darwin') return false
  const result = spawnSync('security', ['find-identity', '-v', '-p', 'codesigning'], { encoding: 'utf8' })
  return result.status === 0 && /Developer ID Application/.test(result.stdout || '')
}

function hasNotarizationCredentials() {
  const apiKey = process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER
  const appleId =
    process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID
  const keychain = process.env.APPLE_KEYCHAIN_PROFILE
  return Boolean(apiKey || appleId || keychain)
}

function configureMacEnv() {
  if (process.env.MAC_CSC_LINK && !process.env.CSC_LINK) process.env.CSC_LINK = process.env.MAC_CSC_LINK
  if (process.env.MAC_CSC_KEY_PASSWORD && !process.env.CSC_KEY_PASSWORD) {
    process.env.CSC_KEY_PASSWORD = process.env.MAC_CSC_KEY_PASSWORD
  }
  const certLink = process.env.CSC_LINK
  const certName = process.env.CSC_NAME
  const hasCert = Boolean(certLink || certName || hasKeychainDeveloperId())
  const notarize = hasNotarizationCredentials()
  return { hasCert, notarize }
}

function configureWinEnv(buildingMacToo = false) {
  if (process.env.WIN_CSC_KEY_PASSWORD) {
    process.env.CSC_KEY_PASSWORD = process.env.WIN_CSC_KEY_PASSWORD
  }
  // --mac --win 同时构建时，CSC_LINK 可能是 macOS 的 .p12，Windows 只认 WIN_CSC_LINK。
  const certLink =
    process.env.WIN_CSC_LINK || (buildingMacToo ? '' : process.env.CSC_LINK)
  return { hasCert: Boolean(certLink || process.env.CSC_NAME) }
}

function runBuilder(platformArgs, configArgs) {
  if (process.platform !== 'darwin' && process.platform !== 'linux' && process.platform !== 'win32') {
    throw new Error(`Unsupported build host: ${process.platform}`)
  }
  const bin = path.join(
    root,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder',
  )
  // 发版时可以把产物隔离到 release/build-<version>/，不覆盖旧版本的安装包。
  const outputDir = process.env.STEPFRAME_OUTPUT_DIR
    ? path.resolve(root, process.env.STEPFRAME_OUTPUT_DIR)
    : ''
  const extra = outputDir && !configArgs.some((arg) => arg.includes('directories.output'))
    ? [`-c.directories.output=${outputDir}`]
    : []
  const result = spawnSync(bin, [...platformArgs, ...configArgs, ...extra], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (result.error) throw result.error
  return result.status ?? 1
}

const rawArgs = process.argv.slice(2)
const requireSigning =
  rawArgs.includes('--require-signing') || process.env.STEPFRAME_REQUIRE_SIGNING === '1'
const rest = rawArgs.filter((arg) => arg !== '--require-signing')
const wantsMac = rest.includes('--mac') || rest.includes('--macos')
const wantsWin = rest.includes('--win') || rest.includes('--windows')
const passthrough = rest.filter((arg) => arg !== '--mac' && arg !== '--macos' && arg !== '--win' && arg !== '--windows')
const signingEnvFile = loadSigningEnv()

if (!wantsMac && !wantsWin) {
  console.error('请指定 --mac 或 --win（可同时指定两个）。')
  process.exit(2)
}

if (signingEnvFile) console.log(`· 已读取签名配置：${signingEnvFile}`)

const tasks = []
if (wantsMac) tasks.push('mac')
if (wantsWin) tasks.push('win')

for (const platform of tasks) {
  if (platform === 'mac') {
    const mac = configureMacEnv()
    const configArgs = [...passthrough]
    if (mac.hasCert && mac.notarize) {
      console.log('✓ macOS：检测到 Developer ID 证书与公证凭据，将签名、公证并装订票据。')
      configArgs.push('-c.mac.hardenedRuntime=true', '-c.mac.notarize=true')
    } else if (mac.hasCert) {
      const message =
        '检测到 Developer ID 证书，但缺少公证凭据（APPLE_API_KEY/APPLE_API_KEY_ID/APPLE_API_ISSUER 或 APPLE_ID/APPLE_APP_SPECIFIC_PASSWORD/APPLE_TEAM_ID）；下载后仍可能出现 Gatekeeper 提示。'
      if (requireSigning) {
        console.error(`✗ ${message}`)
        process.exit(1)
      }
      console.warn(`! ${message}`)
      configArgs.push('-c.mac.notarize=false')
    } else {
      const message =
        '未检测到 Developer ID Application 证书，将回退 ad-hoc 签名；这样的安装包下载到其他 Mac 后仍会弹出 Gatekeeper 安全确认。'
      if (requireSigning) {
        console.error(`✗ ${message}`)
        process.exit(1)
      }
      console.warn(`! ${message}`)
      configArgs.push('-c.mac.identity=-', '-c.mac.hardenedRuntime=false')
    }
    const status = runBuilder(['--mac'], configArgs)
    if (status !== 0) process.exit(status)
  }

  if (platform === 'win') {
    const win = configureWinEnv(wantsMac)
    const configArgs = [...passthrough]
    if (win.hasCert) {
      console.log('✓ Windows：检测到代码签名证书，将为安装包与内置 exe 写入 Authenticode 签名。')
    } else {
      const message =
        '未检测到 Windows 代码签名证书（WIN_CSC_LINK / CSC_LINK），安装包未签名，下载时会出现“Windows 已保护你的电脑”SmartScreen 提示。'
      if (requireSigning) {
        console.error(`✗ ${message}`)
        process.exit(1)
      }
      console.warn(`! ${message}`)
    }
    const status = runBuilder(['--win'], configArgs)
    if (status !== 0) process.exit(status)
  }
}
