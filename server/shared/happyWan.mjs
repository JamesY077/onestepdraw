// 任务创建接口（相对 /api/v1，与 axios baseURL 拼接）。
export const HAPPYWAN_TASKS_ENDPOINT = '/multimodal/happywan/videos/video-synthesis'
// 单个任务查询接口前缀，完整路径为 `${HAPPYWAN_QUERY_TASKS_ENDPOINT}/{task_id}`。
export const HAPPYWAN_QUERY_TASKS_ENDPOINT = '/multimodal/happywan/videos/tasks'

export const HAPPYWAN_MODEL_IDS = ['HappyWan', 'HappyWan-Prime']
export const HAPPYWAN_RESOLUTIONS = ['1080P', '720P', '480P']
export const HAPPYWAN_RATIOS = ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16']
export const HAPPYWAN_TASK_TYPES = ['auto', 'reference', 'edit', 'extend']
export const HAPPYWAN_OUTPUT_FORMATS = ['mp4', 'mov']

export function normalizeHappyWanResolution(value) {
  const raw = String(value || '').trim().toUpperCase()
  if (raw === '480' || raw === '480P') return '480P'
  if (raw === '720' || raw === '720P') return '720P'
  return '1080P'
}

export function normalizeHappyWanStatusValue(value) {
  const raw = String(value || '').trim().toUpperCase()
  if (['PENDING', 'QUEUED', 'CREATED'].includes(raw)) return 'pending'
  if (['RUNNING', 'PROCESSING'].includes(raw)) return 'running'
  if (['SUCCEEDED', 'SUCCESS', 'COMPLETED'].includes(raw)) return 'succeeded'
  if (['FAILED', 'ERROR'].includes(raw)) return 'failed'
  if (['CANCELED', 'CANCELLED'].includes(raw)) return 'cancelled'
  if (raw === 'UNKNOWN') return 'unknown'
  return raw ? raw.toLowerCase() : 'pending'
}
