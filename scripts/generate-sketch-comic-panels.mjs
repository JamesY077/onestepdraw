/**
 * 生成「速写美漫」AIGC 分镜图
 * ------------------------------------------------------------------
 * 只做一件事：把 S03/S05/S07/S09 四张漫画页生成出来，落到对应动效工程的
 * assets/panel-sXX.png，供 build-sketch-comic-shots.mjs 写入的页面直接引用。
 *
 * 用法：
 *   STEPFRAME_API_KEY=sk-xxx node scripts/generate-sketch-comic-panels.mjs
 *   # 或复用本机已登录的 key 文件：
 *   STEPFRAME_API_KEY=$(cat /tmp/aiping-key.txt) node scripts/...
 *
 * 可选：STEPFRAME_API_BASE（默认 https://aiping.cn/api/v1）、ONESTEP_DATA_DIR、--force
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const API_BASE = (process.env.STEPFRAME_API_BASE || 'https://aiping.cn/api/v1').replace(/\/+$/, '')
const API_KEY = process.env.STEPFRAME_API_KEY || ''
const MODEL = process.env.STEPFRAME_IMAGE_MODEL || 'MiniMax-H3-Image'
const SIZE = process.env.STEPFRAME_IMAGE_SIZE || '2720x1536'
const force = process.argv.includes('--force')

const dataDir = process.env.ONESTEP_DATA_DIR
  ? path.resolve(process.env.ONESTEP_DATA_DIR)
  : path.join(os.homedir(), 'Library', 'Application Support', 'Stepframe', 'data')

const PROJECTS = {
  S03: 'motion_8ad6e87f00214182',
  S05: 'motion_1a7ffe8f9c234a44',
  S07: 'motion_70559eb870e644d3',
  S09: 'motion_30b8723970544987',
}

const STYLE = [
  '速写美漫风格：手绘铅笔草稿质感，粗糙且不完全闭合的墨线勾边，密集排线与交叉排线做阴影，',
  '报纸半调网点纸底，薄涂水彩（赭黄 #e0a63c、砖红 #bf4a3f、墨蓝 #3f6f9e、灰绿 #7d8f6a、米白 #f7f1e2），',
  '纸张纤维颗粒与轻微铅笔灰，画面像漫画家速写本上的一页；黑色墨线 #1c1a17；复古印刷的轻微错位套色。',
  '16:9 横版漫画页，分格构图，格与格之间留白色手绘墨线分隔。',
  '画面中绝对不要出现任何文字、字母、数字、对话框、水印或签名。',
].join('')

const CHARACTER = [
  '主角阿墨：25 岁男性，圆脸，黑色短发右侧翘起一撮，黑框圆眼镜，',
  '奶白色 T 恤外搭亮黄色连帽衫，黑色长裤。',
  '所有分镜必须是同一个人的同一套外形，不得改变发型、服装和脸型。',
].join('')

const SHOTS = {
  S03: '三格漫画：第一格，阿墨坐在堆满画稿和笔筒的旧木桌前，双手抓头，桌上散落揉皱的纸团，神情焦躁；第二格，特写空白的漫画稿纸与悬在半空的铅笔，纸面只有几条犹豫的铅笔线；第三格，夜里窗边的背影，窗外是暖棕色楼群剪影与灰蓝云气，台灯昏黄。',
  S05: '三格漫画：第一格，阿墨盘腿坐在工作室地板上翻开一本厚速写本；第二格，速写本内页特写，页面是手绘的排行榜图表，柱状、刻度、圈注全部用图形表现，他用铅笔指着其中一行，眼睛发亮；第三格，他抓起草稿笔，身体前倾，神情专注。',
  S07: '三格漫画：第一格，笔尖落在纸上，线条顺畅地画出一条弧线；第二格，漫画格逐渐被完整的角色和场景填满，线条自信；第三格，阿墨举起完成的画稿，笑得露出牙齿，背景是飞散的纸页。',
  S09: '四格漫画：第一格，阿墨拿着放大镜，认真看一张手绘的模型体检报告；第二格，报告上的四项指标用排线柱状图表现，全部打勾；第三格，他拿铅笔在报告上圈出一个绿色的勾；第四格，他竖起大拇指，背景有放射状铅笔线。报告上的图表只用图形，不要写任何文字或数字。',
}

function assertKey() {
  if (!API_KEY) {
    console.error('缺少 STEPFRAME_API_KEY。示例：STEPFRAME_API_KEY=$(cat /tmp/aiping-key.txt) node scripts/generate-sketch-comic-panels.mjs')
    process.exit(1)
  }
}

async function generateOne(shot) {
  const prompt = [STYLE, CHARACTER, SHOTS[shot]].join('\n\n')
  const response = await fetch(`${API_BASE}/images/generations`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${API_KEY}`,
    },
    body: JSON.stringify({
      model: MODEL,
      prompt,
      size: SIZE,
      response_format: 'url',
    }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${shot} 生成失败（${response.status}）：${text.slice(0, 300)}`)
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    throw new Error(`${shot} 返回不是 JSON：${text.slice(0, 200)}`)
  }
  const item = payload?.data?.[0]
  const url = item?.url
  const b64 = item?.b64_json
  if (!url && !b64) throw new Error(`${shot} 没有返回图片：${text.slice(0, 300)}`)

  const buffer = url
    ? Buffer.from(await (await fetch(url)).arrayBuffer())
    : Buffer.from(b64, 'base64')

  const dir = path.join(dataDir, 'motion-projects', PROJECTS[shot], 'assets')
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, `panel-${shot.toLowerCase()}.png`)
  fs.writeFileSync(target, buffer)
  return { shot, target, bytes: buffer.length }
}

function exists(shot) {
  const target = path.join(dataDir, 'motion-projects', PROJECTS[shot], 'assets', `panel-${shot.toLowerCase()}.png`)
  return fs.existsSync(target) && fs.statSync(target).size > 20 * 1024
}

async function runQueue(items, limit, worker) {
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      const item = items[index]
      try {
        const result = await worker(item)
        console.log(`✓ ${item} ${result.target} ${Math.round(result.bytes / 1024)}KB`)
      } catch (error) {
        console.error(`✗ ${item} ${error?.message || error}`)
      }
    }
  })
  await Promise.all(workers)
}

assertKey()
const pending = Object.keys(SHOTS).filter((shot) => force || !exists(shot))
if (!pending.length) {
  console.log('四张分镜图都已存在，跳过；加 --force 可重生成。')
  process.exit(0)
}
console.log(`生成 ${pending.join('、')}，并发 2，尺寸 ${SIZE}`)
await runQueue(pending, 2, generateOne)
