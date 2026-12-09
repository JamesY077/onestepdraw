#!/usr/bin/env node
/**
 * 把 release/updates/ 里的清单和 DMG 上传到更新目录。
 *
 *   npm run release            # 先打包 + 生成清单
 *   npm run release:publish    # 再上传（默认走 ~/.ssh/config 里的 stepframe-server）
 *
 * 也可以显式指定：
 *   STEPFRAME_DEPLOY_HOST=ubuntu@1.2.3.4 \
 *   STEPFRAME_DEPLOY_PATH=/data/www/stepframe-updates \
 *   npm run release:publish
 *
 * 用构建机上的 SSH 密钥登录，不保存密码；服务器上只需要一个普通用户对目标目录有写权限。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const version = pkg.version
const outDir = path.resolve(root, process.env.STEPFRAME_RELEASE_DIR || 'release/updates')
const releaseDir = path.join(root, 'release')

const host = process.env.STEPFRAME_DEPLOY_HOST || 'stepframe-server'
const remotePath = (process.env.STEPFRAME_DEPLOY_PATH || '/data/www/stepframe-updates').replace(/\/+$/, '')
const dryRun = process.argv.includes('--dry-run')

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

if (!fs.existsSync(outDir)) {
  fail(`找不到 ${path.relative(root, outDir)}，先运行 npm run release 生成清单。`)
}

const files = []
for (const name of fs.readdirSync(outDir)) {
  if (['README.txt'].includes(name)) continue
  files.push(path.join(outDir, name))
}
for (const arch of ['arm64', 'x64']) {
  const dmg = path.join(releaseDir, `Stepframe-${version}-${arch}.dmg`)
  if (!fs.existsSync(dmg)) fail(`缺少 ${path.relative(root, dmg)}，先运行 npm run app:dmg。`)
  files.push(dmg)
}

const args = ['-avh', '--progress', ...files, `${host}:${remotePath}/`]
console.log(`▶ 上传 ${files.length} 个文件到 ${host}:${remotePath}`)
for (const file of files) console.log(`  · ${path.basename(file)}`)
if (dryRun) {
  console.log('（--dry-run：只列出文件，没有真的上传）')
  process.exit(0)
}

const result = spawnSync('rsync', args, { stdio: 'inherit' })
if (result.status !== 0) fail('rsync 上传失败，检查 SSH 登录与目录权限。')

console.log('\n✓ 上传完成。用户下次打开 App（或点「检查更新」）就会看到新版本。')
