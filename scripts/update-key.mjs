#!/usr/bin/env node
/**
 * 更新清单签名密钥。
 *
 *   node scripts/update-key.mjs gen     # 生成一对 ed25519 密钥
 *   node scripts/update-key.mjs show    # 打印公钥（贴进 updateConfig.mjs）
 *
 * 私钥只留在发版机：`.runtime/update-keys/private.pem`（已 gitignore）。
 * 请务必备份：私钥丢了，已经发出去的 App 就再也无法信任新清单，
 * 只能让用户重新下载安装包。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const keyDir = path.join(root, '.runtime', 'update-keys')
const privateFile = path.join(keyDir, 'private.pem')
const publicFile = path.join(keyDir, 'public.b64')
const configFile = path.join(root, 'server', 'local', 'updateConfig.mjs')

const action = process.argv[2] || 'show'
const force = process.argv.includes('--force')

function readPublic() {
  try {
    return fs.readFileSync(publicFile, 'utf8').trim()
  } catch {
    try {
      const pem = fs.readFileSync(privateFile, 'utf8')
      const key = crypto.createPrivateKey(pem)
      return crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64')
    } catch {
      return ''
    }
  }
}

if (action === 'gen') {
  if (fs.existsSync(privateFile) && !force) {
    console.log(`已有密钥：${privateFile}\n要重新生成加 --force（旧的 App 将不再信任新清单）。`)
    process.exit(0)
  }
  fs.mkdirSync(keyDir, { recursive: true })
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
  fs.writeFileSync(privateFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 })
  const base64 = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  fs.writeFileSync(publicFile, `${base64}\n`)
  console.log(`私钥：${privateFile}`)
  console.log(`公钥：${base64}`)
  console.log('\n把公钥写进 server/local/updateConfig.mjs：')
  console.log(`  export const UPDATE_PUBLIC_KEY = '${base64}'`)
  process.exit(0)
}

const publicKey = readPublic()
if (!publicKey) {
  console.log('还没有生成密钥，先运行：node scripts/update-key.mjs gen')
  process.exit(1)
}

const source = fs.readFileSync(configFile, 'utf8')
const embedded = source.match(/UPDATE_PUBLIC_KEY\s*=\s*'([^']*)'/)?.[1] || ''
console.log(`公钥：${publicKey}`)
console.log(`配置里的公钥：${embedded || '（空）'}`)
console.log(embedded === publicKey ? '✓ 两边一致' : '✗ 不一致：把上面的公钥贴进 server/local/updateConfig.mjs')
