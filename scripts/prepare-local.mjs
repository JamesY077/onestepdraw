/** macOS 与 Windows 一键启动共用的依赖、前端增量检查。 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

process.chdir(path.resolve(import.meta.dirname, '..'))
const mtime = (file) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
const npm = (...args) => execFileSync('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' })

if (!fs.existsSync('.env') && fs.existsSync('.env.example')) {
  fs.copyFileSync('.env.example', '.env')
}

const installed = mtime('node_modules/.package-lock.json')
const refresh = !installed || mtime('package-lock.json') > installed || mtime('package.json') > installed
if (refresh) npm(fs.existsSync('package-lock.json') ? 'ci' : 'install', '--no-audit', '--no-fund')

const built = mtime('dist/index.html')
function changed(file) {
  const stat = fs.statSync(file, { throwIfNoEntry: false })
  if (!stat) return false
  if (stat.mtimeMs > built) return true
  return stat.isDirectory() && fs.readdirSync(file).some((name) => changed(path.join(file, name)))
}

const inputs = [
  'src', 'public', 'skills', 'pipeline/core', 'server/shared', 'index.html', 'vite.config.ts',
  'package.json', 'package-lock.json', '.env', '.env.local', '.env.production', '.env.production.local',
]
if (refresh || !built || inputs.some(changed)) npm('run', 'build')
