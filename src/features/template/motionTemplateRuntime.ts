import { ref } from 'vue'
import { MOTION_TEMPLATES } from './motionTemplateCatalog'
import type { MotionTemplate } from './motionTemplateTypes'
import { getTemplateLibraryCatalog } from '@/api/templateLibrary'

/**
 * 运行时动效模板目录。
 *
 * 安装包内置的 MOTION_TEMPLATES 只是基线；本地模板库服务手动/自动更新后
 * 会把官网最新目录写到用户数据目录，这里在启动/打开模板库时拉取覆盖，
 * 不需要重新安装客户端就能看到新模板与最新元数据。
 */
export const motionTemplates = ref<MotionTemplate[]>(MOTION_TEMPLATES)

let inflight: Promise<MotionTemplate[]> | null = null
let lastLoadedAt = 0
let loadedHash = ''

function normalizeTemplates(input: unknown): MotionTemplate[] {
  if (!Array.isArray(input)) return []
  return input.filter((item): item is MotionTemplate =>
    !!item &&
    typeof item === 'object' &&
    typeof (item as MotionTemplate).id === 'string' &&
    typeof (item as MotionTemplate).name === 'string',
  )
}

export function currentMotionTemplates(): MotionTemplate[] {
  return motionTemplates.value
}

export function applyMotionTemplateCatalog(input: unknown, hash = ''): MotionTemplate[] {
  const next = normalizeTemplates(input)
  if (!next.length) return motionTemplates.value
  motionTemplates.value = next
  if (hash) loadedHash = hash
  lastLoadedAt = Date.now()
  return motionTemplates.value
}

/** 拉取本地服务的最新模板目录；服务未启动时保留静态基线，不阻塞界面。 */
export async function refreshMotionTemplateCatalog(options: { force?: boolean } = {}): Promise<MotionTemplate[]> {
  if (!options.force && lastLoadedAt && Date.now() - lastLoadedAt < 3000) {
    return motionTemplates.value
  }
  if (inflight) return inflight
  inflight = getTemplateLibraryCatalog()
    .then((payload) => {
      if (payload?.officialHash && payload.officialHash !== loadedHash) loadedHash = payload.officialHash
      return applyMotionTemplateCatalog(payload?.templates, payload?.officialHash || '')
    })
    .catch(() => motionTemplates.value)
    .finally(() => {
      inflight = null
      lastLoadedAt = Date.now()
    })
  return inflight
}
