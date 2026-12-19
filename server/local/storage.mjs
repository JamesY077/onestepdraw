/**
 * 统一储存目录布局。
 *
 * 所有生成物都落在同一个数据根目录下，只按类型分类，不再按工作区拆分：
 *   generated/images   图片
 *   generated/videos   视频 / 动效渲染成片
 *   generated/audio    音频 / 旁白
 *   generated/uploads  用户上传的参考素材
 *   generated/pipeline 成片流水线任务
 *   motion-projects    可编辑动效工程
 *   motion-cache       模板与远程资源缓存
 *   projects           项目文件
 *   history            本机生成历史
 *
 * ONESTEP_STORAGE_DIR 可显式指定统一储存根目录；未设置时沿用数据目录
 * （ONESTEP_DATA_DIR，浏览器开发模式回落到仓库根目录），保持旧版本路径兼容。
 */
import fs from 'node:fs'
import path from 'node:path'

export const STORAGE_CATEGORY_NAMES = [
  'images',
  'videos',
  'audio',
  'uploads',
  'pipeline',
  'motion-projects',
  'projects',
  'history',
]

export function createStorageLayout(dataDir, { env = process.env } = {}) {
  const override = typeof env.ONESTEP_STORAGE_DIR === 'string' ? env.ONESTEP_STORAGE_DIR.trim() : ''
  const root = path.resolve(override || dataDir)
  const generated = path.join(root, 'generated')
  const historyOverride = typeof env.STEPFRAME_HISTORY_DIR === 'string'
    ? env.STEPFRAME_HISTORY_DIR.trim()
    : ''
  return {
    root,
    generated,
    images: path.join(generated, 'images'),
    videos: path.join(generated, 'videos'),
    audio: path.join(generated, 'audio'),
    uploads: path.join(generated, 'uploads'),
    pipeline: path.join(generated, 'pipeline'),
    motionProjects: path.join(root, 'motion-projects'),
    motionCache: path.join(root, 'motion-cache'),
    projects: path.join(root, 'projects'),
    history: historyOverride ? path.resolve(historyOverride) : path.join(root, 'history'),
  }
}

export function ensureStorageLayout(dataDir, options) {
  const layout = createStorageLayout(dataDir, options)
  for (const dir of [
    layout.generated,
    layout.images,
    layout.videos,
    layout.audio,
    layout.uploads,
    layout.pipeline,
    layout.motionProjects,
    layout.motionCache,
    layout.projects,
    layout.history,
  ]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  return layout
}

/** 生成物在本地服务上的访问地址：/generated/<相对路径>。 */
export function generatedFileUrl(generatedRoot, filePath) {
  const root = path.resolve(generatedRoot)
  const relative = path.relative(root, path.resolve(filePath))
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    return `/generated/${relative.split(path.sep).map(encodeURIComponent).join('/')}`
  }
  return `/generated/${encodeURIComponent(path.basename(filePath))}`
}

/** 按类型取生成物落盘目录；未知类型回落到 generated 根目录。 */
export function storageOutputDir(dataDir, category, options) {
  const layout = createStorageLayout(dataDir, options)
  const categories = {
    images: layout.images,
    videos: layout.videos,
    audio: layout.audio,
    uploads: layout.uploads,
    pipeline: layout.pipeline,
  }
  return categories[category] || layout.generated
}
