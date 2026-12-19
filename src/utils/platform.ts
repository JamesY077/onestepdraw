/**
 * 运行环境判断。
 *
 * 桌面版由 Electron 打开，index.html 会在首屏渲染前给 <html> 打上
 * `is-desktop-app` / `mac-app`，所以这里在模块加载时读一次就够了。
 */

export const IS_DESKTOP_APP =
  typeof document !== 'undefined' &&
  document.documentElement.classList.contains('is-desktop-app')

export const IS_MAC_APP = IS_DESKTOP_APP && document.documentElement.classList.contains('mac-app')

/** 「当前浏览器会话中」 / 「这台设备的应用会话中」 */
export const SESSION_SCOPE = IS_DESKTOP_APP ? '这台设备的应用会话中' : '当前浏览器会话中'

/** 「当前浏览器中」 / 「这台设备上」 */
export const STORAGE_SCOPE = IS_DESKTOP_APP ? '这台设备上' : '当前浏览器中'


/**
 * 「软件更新 → 安装包」一栏的平台/架构描述。
 * Windows 的 x64 是 64 位 Windows 安装包，不能沿用 macOS 的 Intel 文案。
 */
export function formatUpdateTargetLabel(input: {
  platform?: string
  arch?: string
  systemVersion?: string
}): string {
  const platform = String(input.platform || '')
  const arch = String(input.arch || '')
  const system = String(input.systemVersion || '').trim()
  if (platform === 'win32') {
    const target = arch === 'x64'
      ? 'Windows 64 位（x64）'
      : arch === 'arm64'
        ? 'Windows ARM64'
        : 'Windows'
    return target
  }
  if (platform === 'darwin') {
    const chip = arch === 'arm64' ? 'Apple Silicon' : arch === 'x64' ? 'Intel' : '未知架构'
    return system ? `${chip} · macOS ${system}` : chip
  }
  const chip = arch === 'arm64'
    ? 'ARM64'
    : arch === 'x64'
      ? 'x64'
      : arch || '未知架构'
  const name = platform === 'linux' ? 'Linux' : platform || '未知平台'
  return system ? `${chip} · ${name} ${system}` : `${chip} · ${name}`
}
