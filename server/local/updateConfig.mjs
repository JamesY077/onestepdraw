/**
 * 更新分发配置。
 *
 * 发版前把 DEFAULT_UPDATE_FEED 改成自己的静态托管地址（目录里放
 * latest.json / latest.json.sig / 两个 DMG）。应用内也可以手动填写，
 * 方便灰度；`ONESTEP_UPDATE_URL` 环境变量优先级最高（调试用）。
 *
 * 私钥只在发版机上：`.runtime/update-keys/private.pem`（已 gitignore）。
 * 公钥内置在 App 里，用来校验清单签名——托管被换掉也指引不到别的安装包。
 */

/** 静态托管根地址，例如 https://updates.stepframe.app/stepframe 。留空表示未配置。 */
export const DEFAULT_UPDATE_FEED = 'https://www.artagent.nextmak.cn/stepframe-updates'

/** ed25519 公钥（SPKI DER，base64）。由 `node scripts/update-key.mjs` 生成。 */
export const UPDATE_PUBLIC_KEY =
  'MCowBQYDK2VwAyEATiYCTNPFDa84BbcTOwo8d4Q7mDPRc5I/9ClIaNJtl94='

/** 通道 → 清单文件名。stable 用 latest.json，灰度用 beta.json。 */
export const UPDATE_CHANNELS = {
  stable: 'latest.json',
  beta: 'beta.json',
}

/** 自动检查间隔：启动时若超过这个时间就检查一次。 */
export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
