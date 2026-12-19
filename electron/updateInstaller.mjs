/**
 * 应用内更新的安装阶段（仅 Electron 主进程使用）。
 *
 * 下载、大小与 SHA-256 校验都在本地更新服务里完成；这里拿到已经校验过的
 * 安装包路径后，负责在用户确认安装时替换 / 安装新版本并重新启动应用。
 *
 * macOS：启动一个脱离当前进程的辅助脚本，等主程序退出后挂载 DMG，
 *        用 ditto 把新的 .app 替换掉当前 .app（必要时通过系统授权弹窗提权），
 *        清理隔离属性后重新打开。
 * Windows：静默运行 NSIS 安装包（/S --updated --force-run），安装完成后自动启动新版。
 *
 * 不依赖 Developer ID / Authenticode 证书也能工作；证书只影响系统层的安全提示。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'"'"'`)}'`
}

/** 从可执行文件路径向上找到当前所在的 .app（macOS）。 */
export function findMacAppBundle(execPath) {
  let current = path.resolve(String(execPath || ''))
  while (true) {
    if (current.toLowerCase().endsWith('.app')) return current
    const parent = path.dirname(current)
    if (parent === current) return ''
    current = parent
  }
}

/** Windows NSIS 安装器参数：静默安装、按升级流程处理、安装完成后自动启动。 */
export function buildWindowsInstallerArgs() {
  // assisted installer 会从注册表读取原有安装目录，不需要 /D=；/D 必须放最后且不能加引号。
  return ['/S', '--updated', '--force-run']
}

/**
 * 生成 macOS 安装辅助脚本。
 * 关键点：等旧主进程真正退出后再替换 .app，失败时把旧版本还原并打开 DMG 让用户手动处理。
 */
export function buildMacInstallScript({
  artifactPath,
  targetAppPath,
  parentPid,
  logFile = '',
}) {
  const dmg = shellQuote(artifactPath)
  const target = shellQuote(targetAppPath)
  const log = shellQuote(logFile || '/dev/null')
  const safeTarget = String(targetAppPath || '')
  return `#!/bin/bash
set -u
LOG=${log}
if [ "$LOG" != "/dev/null" ]; then
  mkdir -p "$(dirname "$LOG")" 2>/dev/null || true
  exec >>"$LOG" 2>&1
fi
echo "[update] $(date '+%Y-%m-%d %H:%M:%S') start version install"
DMG=${dmg}
TARGET=${target}
PARENT_PID=${Number(parentPid) || 0}

alive() {
  kill -0 "$1" 2>/dev/null
}

if [ "$PARENT_PID" -gt 0 ]; then
  i=0
  while [ "$i" -lt 240 ]; do
    if ! alive "$PARENT_PID"; then break; fi
    sleep 0.25
    i=$((i + 1))
  done
  if alive "$PARENT_PID"; then
    echo "[update] parent process $PARENT_PID did not exit, abort"
    exit 1
  fi
fi

MOUNT="$(mktemp -d "\${TMPDIR:-/tmp}/stepframe-update.XXXXXX")" || exit 1
cleanup() {
  hdiutil detach "$MOUNT" -quiet -force >/dev/null 2>&1 || true
  rmdir "$MOUNT" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if ! hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MOUNT" "$DMG" >/dev/null; then
  echo "[update] mount failed: $DMG"
  open "$DMG" >/dev/null 2>&1 || true
  exit 1
fi

SRC=""
for candidate in "$MOUNT"/*.app; do
  if [ -d "$candidate" ]; then SRC="$candidate"; break; fi
done
if [ -z "$SRC" ]; then
  echo "[update] no .app found in dmg"
  open "$DMG" >/dev/null 2>&1 || true
  exit 1
fi
echo "[update] source: $SRC -> target: $TARGET"

PARENT_DIR="$(dirname "$TARGET")"
BACKUP="$PARENT_DIR/.Stepframe-update-backup-$$"
ADMIN_SCRIPT="$(mktemp "\${TMPDIR:-/tmp}/stepframe-update-admin.XXXXXX")" || exit 1

restore_direct() {
  if [ -e "$BACKUP" ]; then
    rm -rf "$TARGET" 2>/dev/null || true
    mv "$BACKUP" "$TARGET" 2>/dev/null || true
  fi
}

try_direct() {
  if [ -e "$TARGET" ]; then
    mv "$TARGET" "$BACKUP" || return 1
  fi
  if ! ditto "$SRC" "$TARGET"; then
    echo "[update] ditto failed"
    restore_direct
    return 1
  fi
  rm -rf "$BACKUP" 2>/dev/null || true
  xattr -dr com.apple.quarantine "$TARGET" >/dev/null 2>&1 || true
  return 0
}

if try_direct; then
  echo "[update] installed without elevation"
else
  echo "[update] direct install failed, asking for administrator privileges"
  cat > "$ADMIN_SCRIPT" <<ADMIN
#!/bin/bash
set -e
if [ -e ${target} ]; then
  rm -rf ${shellQuote(`${safeTarget}.update-backup`)} || true
  mv ${target} ${shellQuote(`${safeTarget}.update-backup`)}
fi
if ! ditto "$SRC" ${target}; then
  rm -rf ${target} || true
  if [ -e ${shellQuote(`${safeTarget}.update-backup`)} ]; then
    mv ${shellQuote(`${safeTarget}.update-backup`)} ${target} || true
  fi
  exit 1
fi
rm -rf ${shellQuote(`${safeTarget}.update-backup`)} || true
xattr -dr com.apple.quarantine ${target} >/dev/null 2>&1 || true
ADMIN
  if osascript -e "do shell script \\\"/bin/bash $ADMIN_SCRIPT\\\" with administrator privileges"; then
    echo "[update] installed with administrator privileges"
    rm -f "$ADMIN_SCRIPT" >/dev/null 2>&1 || true
  else
    echo "[update] admin install failed"
    rm -f "$ADMIN_SCRIPT" >/dev/null 2>&1 || true
    restore_direct
    open "$DMG" >/dev/null 2>&1 || true
    exit 1
  fi
fi

hdiutil detach "$MOUNT" -quiet -force >/dev/null 2>&1 || true
rmdir "$MOUNT" >/dev/null 2>&1 || true
echo "[update] launching $TARGET"
open "$TARGET" >/dev/null 2>&1 || true
exit 0
`
}

export async function verifyArtifactDigest(filePath, expectedSha256) {
  const expected = String(expectedSha256 || '').trim().toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(expected)) throw new Error('安装包缺少有效的 SHA-256 校验值。')
  const digest = await new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('error', reject)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
  if (digest !== expected) {
    throw new Error('安装包校验失败（SHA-256 不一致），请重新下载更新。')
  }
  return digest
}

function runFile(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: 30_000, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout
        error.stderr = stderr
        reject(error)
        return
      }
      resolve({ stdout, stderr })
    })
  })
}

/** 在退出应用前先确认 DMG 能挂载且里面确实有 .app，避免退出后才发现装不了。 */
export async function preflightMacDmg(artifactPath, exec = runFile) {
  const mount = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-dmg-check-'))
  try {
    await exec('hdiutil', ['attach', '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount, artifactPath])
    const app = fs.readdirSync(mount).find((name) => name.toLowerCase().endsWith('.app'))
    if (!app || !fs.statSync(path.join(mount, app)).isDirectory()) {
      throw new Error('更新镜像里没有找到 Stepframe 应用。')
    }
  } catch (error) {
    throw new Error(`无法挂载更新镜像：${String(error?.message || error).trim()}`)
  } finally {
    try { await exec('hdiutil', ['detach', mount, '-quiet', '-force']) } catch { /* 忽略清理失败 */ }
    try { fs.rmSync(mount, { recursive: true, force: true }) } catch { /* 忽略清理失败 */ }
  }
}

/**
 * 启动安装流程。调用方在拿到成功的返回值后退出当前应用。
 * 依赖可注入，方便在没有真实安装包/系统的环境里做回归测试。
 */
export async function startUpdateInstall({
  platform = process.platform,
  execPath = process.execPath,
  artifact,
  version = '',
  userDataDir = '',
  packaged = true,
  parentPid = process.pid,
  spawnImpl = spawn,
  preflight = preflightMacDmg,
  now = () => new Date(),
} = {}) {
  if (!artifact?.filePath || !fs.existsSync(artifact.filePath)) {
    throw new Error('更新安装包不存在，请重新下载。')
  }
  if (!packaged) throw new Error('开发模式下不支持应用内自动安装，请使用打包后的 Stepframe。')
  const logDir = userDataDir || os.tmpdir()
  const logFile = path.join(logDir, 'update-install.log')
  const stamp = now().toISOString()

  if (platform === 'darwin') {
    const targetApp = findMacAppBundle(execPath)
    if (!targetApp) throw new Error('无法确定当前应用的位置，不能自动替换安装。')
    await preflight(artifact.filePath)
    const installDir = path.join(logDir, 'update-install')
    fs.mkdirSync(installDir, { recursive: true })
    const scriptPath = path.join(installDir, `install-${version || artifact.version || 'update'}-${parentPid}.sh`)
    const script = buildMacInstallScript({
      artifactPath: artifact.filePath,
      targetAppPath: targetApp,
      parentPid,
      logFile,
    })
    fs.writeFileSync(scriptPath, script, { mode: 0o700 })
    const child = spawnImpl('/bin/bash', [scriptPath], {
      detached: true,
      stdio: 'ignore',
    })
    child.unref?.()
    try {
      fs.appendFileSync(logFile, `[update] ${stamp} prepared ${artifact.version || version} -> ${targetApp}\n`)
    } catch { /* 日志失败不影响安装 */ }
    return { ok: true, platform, mode: 'mac-dmg', target: targetApp, scriptPath, pid: child.pid }
  }

  if (platform === 'win32') {
    const installDir = path.dirname(path.resolve(execPath))
    const args = buildWindowsInstallerArgs({ installDir })
    const child = spawnImpl(artifact.filePath, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    child.unref?.()
    try {
      fs.appendFileSync(logFile, `[update] ${stamp} launching NSIS ${artifact.version || version}: ${args.join(' ')}\n`)
    } catch { /* 日志失败不影响安装 */ }
    return { ok: true, platform, mode: 'windows-nsis', installDir, args, pid: child.pid }
  }

  throw new Error('当前系统不支持应用内自动安装，请前往官网下载安装包。')
}
