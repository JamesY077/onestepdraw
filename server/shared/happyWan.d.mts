export const HAPPYWAN_TASKS_ENDPOINT: string
export const HAPPYWAN_QUERY_TASKS_ENDPOINT: string
export const HAPPYWAN_MODEL_IDS: readonly ['HappyWan', 'HappyWan-Prime']
export const HAPPYWAN_RESOLUTIONS: readonly ['1080P', '720P', '480P']
export const HAPPYWAN_RATIOS: readonly ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16']
export const HAPPYWAN_TASK_TYPES: readonly ['auto', 'reference', 'edit', 'extend']
export const HAPPYWAN_OUTPUT_FORMATS: readonly ['mp4', 'mov']
export function normalizeHappyWanResolution(value: unknown): (typeof HAPPYWAN_RESOLUTIONS)[number]
export function normalizeHappyWanStatusValue(value: unknown): string
