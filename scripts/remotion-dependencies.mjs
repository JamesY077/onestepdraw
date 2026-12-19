import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const root = path.resolve(import.meta.dirname, '..')
export const remotionDir = path.join(root, 'pipeline', 'remotion')
const readPackage = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))

/** 预编译和运行时必须使用同一版 Remotion，否则元数据和播放器协议可能不兼容。 */
export function ensureRemotion() {
  const { dependencies } = readPackage(remotionDir)
  const renderer = path.join(root, 'node_modules', '@remotion', 'renderer')
  if (dependencies.remotion !== dependencies['@remotion/cli'] ||
      dependencies.remotion !== readPackage(root).dependencies['@remotion/renderer']) {
    throw new Error('请统一根目录 renderer 与 pipeline/remotion 中 remotion、cli 的版本')
  }
  if (!fs.existsSync(renderer) || readPackage(renderer).version !== dependencies.remotion) {
    throw new Error('Remotion 渲染器版本不匹配，请在项目根目录执行 npm ci')
  }
  const modules = path.join(remotionDir, 'node_modules')
  const cli = path.join(modules, '@remotion', 'cli', 'remotion-cli.js')
  const ready = Object.entries(dependencies).every(([name, version]) => {
    const dir = path.join(modules, name)
    return fs.existsSync(path.join(dir, 'package.json')) && readPackage(dir).version === version
  })
  if (!ready || !fs.existsSync(cli)) {
    execFileSync('npm', ['ci', '--no-audit', '--no-fund'], {
      cwd: remotionDir, stdio: 'inherit', shell: process.platform === 'win32',
    })
  }
  return cli
}
