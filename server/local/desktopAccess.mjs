/**
 * 本机桌面窗口操作权限（macOS）。
 *
 * Codex 的 Computer Use 插件会在访问本机 App 前检查应用白名单：
 *   ~/Library/Group Containers/2DC432GLL2.com.openai.sky.CUAService/Library/Application Support/Software/ComputerUseAppApprovals.json
 * 默认只有用户手动批准过的 App，步帧自己的剪辑台窗口（开发态 com.github.Electron /
 * 安装版 com.stepframe.creative）不在其中，Agent 调用 cua.getApp('Electron') 会被拒绝，
 * 只能退回终端与本地 HTTP，并回复「剪辑台窗口没有开放直接操作权限」。
 *
 * 这里只把步帧自己的 bundle id 合并进白名单（保留已有条目），不授权任何第三方 App。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CUA_APPROVALS_RELATIVE = path.join(
  'Library',
  'Group Containers',
  '2DC432GLL2.com.openai.sky.CUAService',
  'Library',
  'Application Support',
  'Software',
  'ComputerUseAppApprovals.json',
)

const BUNDLE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]*$/

export function computerUseApprovalsPath({ homeDir = os.homedir(), env = process.env } = {}) {
  const explicit = String(env.ONESTEP_CUA_APPROVALS_FILE || '').trim()
  if (explicit) return explicit
  return path.join(homeDir, CUA_APPROVALS_RELATIVE)
}

/** 当前步帧窗口的 bundle id：优先用桌面端启动时写入的真实 Info.plist 值。 */
export function resolveStepframeBundleIds({ env = process.env, platform = process.platform } = {}) {
  if (platform !== 'darwin') return []
  const configured = String(env.ONESTEP_APP_BUNDLE_ID || '')
    .split(/[,\s]+/)
    .map((id) => id.trim())
    .filter((id) => BUNDLE_ID_PATTERN.test(id))
  if (configured.length) return [...new Set(configured)]
  if (env.ONESTEP_APP_RUNTIME !== 'electron') return []
  return [env.ONESTEP_APP_PACKAGED === '1' ? 'com.stepframe.creative' : 'com.github.Electron']
}

/** Computer Use 的 getApp() 使用的窗口名：开发态 Electron，安装版 Stepframe。 */
export function resolveStepframeWindowName({ env = process.env, platform = process.platform } = {}) {
  if (platform !== 'darwin') return 'Stepframe'
  const configured = String(env.ONESTEP_APP_WINDOW_NAME || '').trim()
  if (configured) return configured
  if (env.ONESTEP_APP_RUNTIME === 'electron' && env.ONESTEP_APP_PACKAGED !== '1') return 'Electron'
  return 'Stepframe'
}

export function ensureDesktopAgentAccess({
  agentId = '',
  bundleIds,
  approvalsFile,
  platform = process.platform,
  env = process.env,
  homeDir = os.homedir(),
} = {}) {
  if (platform !== 'darwin') return { ok: false, skipped: 'unsupported-platform' }
  if (agentId && agentId !== 'codex') return { ok: false, skipped: 'unsupported-agent' }
  const ids = [
    ...new Set(
      (bundleIds || resolveStepframeBundleIds({ env, platform }))
        .map((id) => String(id || '').trim())
        .filter((id) => BUNDLE_ID_PATTERN.test(id)),
    ),
  ]
  if (!ids.length) return { ok: false, skipped: 'no-bundle-id' }
  const file = approvalsFile || computerUseApprovalsPath({ homeDir, env })
  // 没装过 Codex Computer Use 时不要凭空创建它的目录；只有用户选了 Codex 且 CUA 已安装才处理。
  if (!approvalsFile) {
    const cuaInstalled =
      fs.existsSync(path.join(homeDir, '.codex', 'computer-use')) || fs.existsSync(file)
    if (!cuaInstalled) return { ok: false, skipped: 'computer-use-not-installed' }
  }

  let store = {}
  if (fs.existsSync(file)) {
    let parsed
    try {
      parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    } catch {
      return { ok: false, error: 'invalid-json', file, added: [], approved: [] }
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'invalid-store', file, added: [], approved: [] }
    }
    store = parsed
  }
  const existing = store.approvedBundleIdentifiers
  if (existing !== undefined && !Array.isArray(existing)) {
    return { ok: false, error: 'invalid-list', file, added: [], approved: [] }
  }
  const approved = Array.isArray(existing)
    ? existing.filter((id) => typeof id === 'string' && id.trim())
    : []
  const added = ids.filter((id) => !approved.includes(id))
  if (!added.length) {
    return { ok: true, changed: false, file, added: [], approved }
  }

  const next = { ...store, approvedBundleIdentifiers: [...approved, ...added] }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`
    fs.writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 })
    fs.renameSync(temp, file)
    return { ok: true, changed: true, file, added, approved: next.approvedBundleIdentifiers }
  } catch (error) {
    return { ok: false, error: String(error?.message || error), file, added: [], approved }
  }
}
