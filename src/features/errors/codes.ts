/**
 * Stepframe 报错码总表。
 *
 * 所有面向用户的失败都尽量落到一个稳定报错码上：
 * - 代码里用 slug（如 AUTH_MEDIA_LOCKED）标记；
 * - 界面与设置页展示 `SF-xxxx`；
 * - 每个码都带“原因 + 初步解决方法”，便于用户自查，也便于日志定位。
 *
 * 新增错误时先在这里登记，再在抛错处引用 slug；
 * 未登记的旧错误会由 resolveErrorCode 按状态码与文案归类，至少不会丢到“未知”。
 */

export type ErrorCategoryId =
  | 'auth'
  | 'network'
  | 'upload'
  | 'image'
  | 'video'
  | 'voice'
  | 'model3d'
  | 'project'
  | 'agent'
  | 'motion'
  | 'system'

export interface ErrorCategory {
  id: ErrorCategoryId
  label: string
  description: string
}

export interface ErrorCodeEntry {
  /** 展示用报错码，例如 SF-1005。 */
  code: string
  /** 代码内稳定标识，例如 AUTH_MEDIA_LOCKED。 */
  slug: string
  category: ErrorCategoryId
  title: string
  /** 常见原因，帮助用户判断是不是自己这一种情况。 */
  cause: string
  /** 初步解决方法，尽量是一两步能完成的操作。 */
  solution: string
  /** 重试是否可能自行恢复。 */
  retryable?: boolean
}

export const ERROR_CATEGORIES: ErrorCategory[] = [
  { id: 'auth', label: '登录与账号', description: '账号 API Key、登录有效期与功能门禁。' },
  { id: 'network', label: '网络与服务', description: '连接、超时、限流与上游服务状态。' },
  { id: 'upload', label: '素材上传', description: '参考图片、视频、音频的格式与上传服务。' },
  { id: 'image', label: '图片生成', description: '图片模型、参数与结果读取。' },
  { id: 'video', label: '视频生成', description: '视频模型、时长、分镜确认与成片渲染。' },
  { id: 'voice', label: '配音与音频', description: '旁白合成、音色与音频素材。' },
  { id: 'model3d', label: '3D 与建模', description: '三维生成与模型资产。' },
  { id: 'project', label: '项目与导出', description: '工程读写、时间轴与本地导出。' },
  { id: 'agent', label: 'Agent 与对话', description: 'Stepframe Agent、本机 Agent 与任务流。' },
  { id: 'motion', label: '动效工程', description: '动效模板、工程结构、检查与渲染。' },
  { id: 'system', label: '其他与系统', description: '未归类错误与主动取消。' },
]

export const ERROR_CODE_ENTRIES: ErrorCodeEntry[] = [
  // 登录与账号
  {
    code: 'SF-1001',
    slug: 'AUTH_REQUIRED',
    category: 'auth',
    title: '需要登录',
    cause: '当前操作需要账号 API Key，但本机还没有完成登录。',
    solution: '打开登录页，填写并验证 API Key 后再继续。',
  },
  {
    code: 'SF-1002',
    slug: 'AUTH_KEY_INVALID',
    category: 'auth',
    title: 'API Key 无效',
    cause: 'Key 格式可能正确，但服务端拒绝了这次验证，常见于复制不完整、已失效或权限不足。',
    solution: '重新复制完整 Key；仍失败时在账号后台确认 Key 是否可用，再重新登录。',
  },
  {
    code: 'SF-1003',
    slug: 'AUTH_KEY_FORMAT',
    category: 'auth',
    title: 'API Key 格式不正确',
    cause: '账号 Key 应为 QC- 开头，后接两段 32 位十六进制字符。',
    solution: '检查是否漏掉前缀或中间横线，重新从账号后台复制完整 Key。',
  },
  {
    code: 'SF-1004',
    slug: 'AUTH_EXPIRED',
    category: 'auth',
    title: '登录已过期',
    cause: '登录态按自然周轮换，进入新的周一后需要重新验证。',
    solution: '在登录页重新验证 API Key；工程与本地素材不会丢失。',
  },
  {
    code: 'SF-1005',
    slug: 'AUTH_MEDIA_LOCKED',
    category: 'auth',
    title: '未登录不能生成图片或视频',
    cause: '图片、视频生成会调用账号模型与额度，未登录时一律拦截。',
    solution: '先登录账号，再重新发送这条需求；普通对话与剪辑不受影响。',
  },
  {
    code: 'SF-1006',
    slug: 'AUTH_SKILL_LOCKED',
    category: 'auth',
    title: 'Skill 功能需要登录',
    cause: 'Skill 专区与 Skill 调用依赖账号能力，未登录时保持锁定。',
    solution: '登录后再进入 Skill 专区，或先在对话/剪辑里继续工作。',
  },
  {
    code: 'SF-1007',
    slug: 'AUTH_CONNECT_FAILED',
    category: 'auth',
    title: '登录验证失败',
    cause: '网络不可达、服务地址异常，或验证接口暂时不可用。',
    solution: '检查网络与代理后重试；仍失败时更换 Key 或稍后再试。',
    retryable: true,
  },
  {
    code: 'SF-1008',
    slug: 'AUTH_AGENT_LOCKED',
    category: 'auth',
    title: 'Stepframe Agent 需要登录',
    cause: '当前选中的是项目内置 Stepframe Agent，它通过账号模型执行任务。',
    solution: '登录账号，或在输入框左下角切换到一个本机 Agent。',
  },

  // 网络与服务
  {
    code: 'SF-2001',
    slug: 'NETWORK_OFFLINE',
    category: 'network',
    title: '网络连接失败',
    cause: '设备断网、代理拦截，或服务地址无法解析。',
    solution: '确认网络可用、代理放行后重试。',
    retryable: true,
  },
  {
    code: 'SF-2002',
    slug: 'NETWORK_TIMEOUT',
    category: 'network',
    title: '请求超时',
    cause: '模型排队、视频任务受理较慢，或网络链路不稳定。',
    solution: '稍等后重试；视频任务可先查询任务状态，避免重复提交。',
    retryable: true,
  },
  {
    code: 'SF-2003',
    slug: 'API_UNAUTHORIZED',
    category: 'network',
    title: '服务拒绝访问',
    cause: 'API Key 无效、权限不足，或当前模型未对账号开放。',
    solution: '重新验证 Key；确认账号已开通对应模型。',
  },
  {
    code: 'SF-2004',
    slug: 'API_NOT_FOUND',
    category: 'network',
    title: '接口不存在',
    cause: '服务地址不正确，或该模型接口尚未在当前环境开放。',
    solution: '在设置里检查服务地址，必要时更新到最新版本。',
  },
  {
    code: 'SF-2005',
    slug: 'API_RATE_LIMITED',
    category: 'network',
    title: '请求过于频繁',
    cause: '触发了账号或上游服务的每分钟请求限制。',
    solution: '等待一分钟再试；批量任务请减少并发。',
    retryable: true,
  },
  {
    code: 'SF-2006',
    slug: 'API_QUOTA_EXCEEDED',
    category: 'network',
    title: '账号额度不足',
    cause: '账号余额、并发或模型配额已经用尽。',
    solution: '在账号后台充值或调整配额；也可以先切换到其他可用模型。',
  },
  {
    code: 'SF-2007',
    slug: 'API_PROVIDER_UNAVAILABLE',
    category: 'network',
    title: '上游供应商暂不可用',
    cause: '模型供应商暂时没有可用通道，平台已自动重试仍失败。',
    solution: '稍后重试，或先切换到其他模型。',
    retryable: true,
  },
  {
    code: 'SF-2008',
    slug: 'API_BAD_REQUEST',
    category: 'network',
    title: '请求参数不被接受',
    cause: '当前模型不接受这组尺寸、比例、时长或参考素材组合。',
    solution: '按提示调整参数，或切换到支持该参数的模型。',
  },
  {
    code: 'SF-2010',
    slug: 'TEXT_GENERATE_FAILED',
    category: 'network',
    title: '文本模型生成失败',
    cause: '文本模型没有返回有效内容，或请求被上游拒绝。',
    solution: '稍后重试；持续失败时在设置里换一个可用的润色模型。',
    retryable: true,
  },
  {
    code: 'SF-2009',
    slug: 'API_SERVER_ERROR',
    category: 'network',
    title: '服务内部错误',
    cause: '上游服务在本次请求中报错，通常与本次内容无关。',
    solution: '稍后重试；连续失败时换模型并把报错码反馈给我们。',
    retryable: true,
  },

  // 素材上传
  {
    code: 'SF-3001',
    slug: 'UPLOAD_FORMAT',
    category: 'upload',
    title: '素材格式不支持',
    cause: '文件不是当前模型支持的图片、视频或音频格式。',
    solution: '转换为 PNG/JPG、MP4 或常用音频格式后重新上传。',
  },
  {
    code: 'SF-3002',
    slug: 'UPLOAD_TOO_LARGE',
    category: 'upload',
    title: '素材文件过大',
    cause: '图片、视频或音频超过当前模型的上传上限。',
    solution: '压缩体积或缩短时长后重试；不同模型的限制见上传提示。',
  },
  {
    code: 'SF-3003',
    slug: 'UPLOAD_SERVICE_UNAVAILABLE',
    category: 'upload',
    title: '上传服务不可用',
    cause: '本地上传服务未启动，或网络无法访问上传服务。',
    solution: '确认应用完整启动；仍失败时重启应用或稍后重试。',
    retryable: true,
  },
  {
    code: 'SF-3004',
    slug: 'UPLOAD_AUTH',
    category: 'upload',
    title: '上传服务鉴权失败',
    cause: '上传服务的 token 配置缺失或已失效。',
    solution: '检查本地服务配置后重启应用。',
  },
  {
    code: 'SF-3005',
    slug: 'UPLOAD_RATE_LIMITED',
    category: 'upload',
    title: '上传过于频繁',
    cause: '触发了上传服务的每分钟次数限制。',
    solution: '等待一分钟后继续上传。',
    retryable: true,
  },
  {
    code: 'SF-3006',
    slug: 'UPLOAD_FAILED',
    category: 'upload',
    title: '素材上传失败',
    cause: '上传链路中断，或上传服务返回了未识别的错误。',
    solution: '重新选择文件上传；反复失败时检查网络与磁盘空间。',
    retryable: true,
  },

  // 图片
  {
    code: 'SF-4001',
    slug: 'IMAGE_GENERATE_FAILED',
    category: 'image',
    title: '图片生成失败',
    cause: '模型返回失败、内容被拦截，或生成任务中断。',
    solution: '调整提示词后重试；若持续失败，切换图片模型。',
    retryable: true,
  },
  {
    code: 'SF-4002',
    slug: 'IMAGE_PARAM_INVALID',
    category: 'image',
    title: '图片参数不被接受',
    cause: '当前模型不支持所选比例、尺寸或参考图组合。',
    solution: '切换比例/尺寸或更换支持该参数的模型。',
  },
  {
    code: 'SF-4003',
    slug: 'IMAGE_MODEL_UNAVAILABLE',
    category: 'image',
    title: '图片模型不可用',
    cause: '模型未开通、上游暂无可用通道，或账号额度不足。',
    solution: '切换其他图片模型，或确认账号已开通该模型。',
    retryable: true,
  },
  {
    code: 'SF-4004',
    slug: 'IMAGE_READ_FAILED',
    category: 'image',
    title: '图片读取失败',
    cause: '文件损坏、格式伪装，或浏览器无法解析图片尺寸。',
    solution: '用系统预览确认图片可打开，另存为 PNG/JPG 后重新上传。',
  },

  // 视频
  {
    code: 'SF-5001',
    slug: 'VIDEO_GENERATE_FAILED',
    category: 'video',
    title: '视频生成失败',
    cause: '创建任务失败、生成中断，或参考素材不符合要求。',
    solution: '按提示修改提示词或参考素材后重试；不要连续重复提交同一任务。',
    retryable: true,
  },
  {
    code: 'SF-5002',
    slug: 'VIDEO_CREATE_TIMEOUT',
    category: 'video',
    title: '视频任务受理超时',
    cause: '复杂多模态任务在受理阶段耗时较长，或网络链路不稳定。',
    solution: '先查询任务状态；确认没有创建成功后再重试，避免重复计费。',
    retryable: true,
  },
  {
    code: 'SF-5003',
    slug: 'VIDEO_MODEL_PERMISSION',
    category: 'video',
    title: '视频模型未开通',
    cause: '当前 API Key 没有该视频模型的白名单或调用权限。',
    solution: '在账号后台开通对应模型，或切换到已开放的视频模型。',
  },
  {
    code: 'SF-5004',
    slug: 'VIDEO_DURATION_INVALID',
    category: 'video',
    title: '视频时长不在允许范围',
    cause: '所选模型对时长或参考视频长度有单独限制。',
    solution: '按提示缩短时长；编辑视频可改用支持 4–30 秒的模型。',
  },
  {
    code: 'SF-5005',
    slug: 'VIDEO_STORYBOARD_REQUIRED',
    category: 'video',
    title: '需要先确认分镜',
    cause: '新视频任务必须先规划并确认分镜，不能直接逐镜生成。',
    solution: '先在对话里生成分镜，确认后再执行成片。',
  },
  {
    code: 'SF-5006',
    slug: 'VIDEO_RENDER_FAILED',
    category: 'video',
    title: '成片渲染失败',
    cause: '渲染工具缺失、素材路径失效，或编码过程报错。',
    solution: '检查素材是否仍在本地，重新导出；持续失败时查看渲染日志。',
  },

  // 配音
  {
    code: 'SF-6001',
    slug: 'VOICE_GENERATE_FAILED',
    category: 'voice',
    title: '配音生成失败',
    cause: '语音模型返回失败，或文本包含无法合成的字符。',
    solution: '精简文本后重试；仍失败时更换音色或模型。',
    retryable: true,
  },
  {
    code: 'SF-6002',
    slug: 'VOICE_TEXT_REQUIRED',
    category: 'voice',
    title: '缺少配音文本',
    cause: '没有提供旁白或需要合成的内容。',
    solution: '在配音页填写文本，或先让 Agent 生成逐镜旁白。',
  },
  {
    code: 'SF-6003',
    slug: 'VOICE_MODEL_UNAVAILABLE',
    category: 'voice',
    title: '语音模型不可用',
    cause: '音色未开通、模型下线，或账号额度不足。',
    solution: '切换可用音色，或确认账号已开通语音模型。',
    retryable: true,
  },

  // 3D
  {
    code: 'SF-7001',
    slug: 'MODEL3D_GENERATE_FAILED',
    category: 'model3d',
    title: '3D 生成失败',
    cause: '三维模型服务返回失败，或参考图不满足建模要求。',
    solution: '更换清晰的单主体参考图后重试。',
    retryable: true,
  },
  {
    code: 'SF-7002',
    slug: 'MODEL3D_ASSET_MISSING',
    category: 'model3d',
    title: '3D 资产缺失',
    cause: '模型文件已被移动、删除，或本地缓存不完整。',
    solution: '重新生成或重新导入模型文件。',
  },

  // 项目与导出
  {
    code: 'SF-8001',
    slug: 'PROJECT_NOT_FOUND',
    category: 'project',
    title: '项目不存在',
    cause: '项目已被删除、移动，或本地索引尚未加载。',
    solution: '回到项目列表重新打开；必要时重新创建工程。',
  },
  {
    code: 'SF-8002',
    slug: 'PROJECT_SAVE_FAILED',
    category: 'project',
    title: '项目保存失败',
    cause: '磁盘空间不足、文件被占用，或项目目录没有写权限。',
    solution: '释放磁盘空间并关闭占用文件的程序后重试。',
    retryable: true,
  },
  {
    code: 'SF-8003',
    slug: 'EXPORT_FAILED',
    category: 'project',
    title: '导出失败',
    cause: '编码中断、素材缺失，或输出目录不可写。',
    solution: '确认素材完整、输出目录可写后重新导出。',
    retryable: true,
  },
  {
    code: 'SF-8004',
    slug: 'EXPORT_RUNTIME_MISSING',
    category: 'project',
    title: '导出组件缺失',
    cause: '安装包缺少 ffmpeg 或渲染运行时。',
    solution: '重新安装完整版本；开发环境可执行 npm run prepare:runtime。',
  },

  // Agent
  {
    code: 'SF-8101',
    slug: 'AGENT_BUSY',
    category: 'agent',
    title: 'Agent 正在处理上一轮',
    cause: '同一会话还有任务未结束，新的消息没有受理。',
    solution: '等待当前任务完成，或先停止再发送。',
    retryable: true,
  },
  {
    code: 'SF-8102',
    slug: 'AGENT_LOCAL_UNAVAILABLE',
    category: 'agent',
    title: '本机 Agent 不可用',
    cause: '没有检测到 CLI、命令路径失效，或本地扫描服务未启动。',
    solution: '在设置里重新扫描，或安装对应 CLI 后切换引擎。',
  },
  {
    code: 'SF-8103',
    slug: 'AGENT_TOOL_FAILED',
    category: 'agent',
    title: 'Agent 工具执行失败',
    cause: '工具参数不完整、外部服务报错，或权限不足。',
    solution: '查看对话里的工具错误，补充信息后重试。',
    retryable: true,
  },
  {
    code: 'SF-8104',
    slug: 'AGENT_STREAM_INTERRUPTED',
    category: 'agent',
    title: '对话流中断',
    cause: '网络断开、应用休眠，或上游连接被关闭。',
    solution: '点击重试；长任务中断后先确认是否已产生部分结果。',
    retryable: true,
  },

  // 动效工程
  {
    code: 'SF-9001',
    slug: 'MOTION_ENGINE_MISSING',
    category: 'motion',
    title: '动效渲染组件缺失',
    cause: '安装包或 node_modules 中缺少渲染工具。',
    solution: '重新安装完整版本；开发环境执行 `npm install`。',
  },
  {
    code: 'SF-9002',
    slug: 'MOTION_STRUCTURE_INVALID',
    category: 'motion',
    title: '动效工程结构不完整',
    cause: 'HTML 缺少单一合成根、轨道片段或必需的时间轴字段。',
    solution: '补全合成根与片段后再写回；不要只保存半份工程。',
  },
  {
    code: 'SF-9003',
    slug: 'MOTION_CHECK_FAILED',
    category: 'motion',
    title: '动效检查未通过',
    cause: '字体缺失、元素重叠、对比度不足，或运行时错误。',
    solution: '按检查清单逐条修复源码，再重新检查。',
  },
  {
    code: 'SF-9004',
    slug: 'MOTION_RENDER_FAILED',
    category: 'motion',
    title: '动效渲染失败',
    cause: '渲染进程报错、素材路径失效，或输出目录不可写。',
    solution: '检查素材与输出目录后重试；必要时先跳过规范门禁再定位。',
    retryable: true,
  },
  {
    code: 'SF-9005',
    slug: 'MOTION_TIMEOUT',
    category: 'motion',
    title: '动效任务超时',
    cause: '工程过重、渲染排队，或浏览器进程没有响应。',
    solution: '关闭其他占用资源的程序后重试，或拆分镜头。',
    retryable: true,
  },
  {
    code: 'SF-9006',
    slug: 'MOTION_TEMPLATE_NOT_FOUND',
    category: 'motion',
    title: '动效模板不存在',
    cause: '模板 ID 写错、目录尚未加载，或模板已被移除。',
    solution: '重新检索模板，使用返回的真实 ID；不要手写模板名。',
  },

  // 系统
  {
    code: 'SF-9901',
    slug: 'UNKNOWN',
    category: 'system',
    title: '未归类错误',
    cause: '错误没有匹配到更具体的分类。',
    solution: '重试一次；若持续出现，记录报错码与操作步骤后反馈。',
    retryable: true,
  },
  {
    code: 'SF-9902',
    slug: 'CANCELLED',
    category: 'system',
    title: '操作已取消',
    cause: '用户或系统主动中断了本次任务。',
    solution: '需要时重新发起即可，通常不会影响已有结果。',
  },
]

const BY_SLUG = new Map(ERROR_CODE_ENTRIES.map((entry) => [entry.slug, entry]))
const BY_CODE = new Map(ERROR_CODE_ENTRIES.map((entry) => [entry.code, entry]))

/** 旧代码里已有的短码，统一折到新报错码。 */
const LEGACY_ALIASES: Record<string, string> = {
  IMAGE_INVALID: 'SF-3001',
  VIDEO_INVALID: 'SF-3001',
  AUDIO_INVALID: 'SF-3001',
  VIDEO_TOO_LARGE: 'SF-3002',
  AUDIO_TOO_LARGE: 'SF-3002',
  UPLOAD_SERVICE_TOO_LARGE: 'SF-3002',
  UPLOAD_SERVICE_UNAVAILABLE: 'SF-3003',
  UPLOAD_SERVICE_AUTH: 'SF-3004',
  UPLOAD_SERVICE_RATE_LIMITED: 'SF-3005',
  UPLOAD_SERVICE_FAILED: 'SF-3006',
  EMPTY_PROMPT: 'SF-2008',
}

export function findErrorCode(value?: string | null): ErrorCodeEntry | null {
  if (!value) return null
  const key = value.trim()
  if (!key) return null
  const direct = BY_CODE.get(key.toUpperCase()) || BY_SLUG.get(key.toUpperCase())
  if (direct) return direct
  const alias = LEGACY_ALIASES[key.toUpperCase()]
  return alias ? BY_CODE.get(alias) || null : null
}

/** 把任意错误归类到一个报错码；优先看显式 code，再看 HTTP 状态与文案。 */
export function resolveErrorCode(error: unknown): ErrorCodeEntry {
  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : ''
  const explicit = findErrorCode(rawCode)
  if (explicit) return explicit
  if (rawCode === 'network') return bySlug('NETWORK_OFFLINE')

  const statusFromCode = /^http_(\d{3})$/.exec(rawCode)?.[1]
  const statusFromResponse =
    typeof error === 'object' && error !== null && 'response' in error
      ? Number((error as { response?: { status?: number } }).response?.status) || 0
      : 0
  const status = Number(statusFromCode) || statusFromResponse
  if (status === 401 || status === 403) return bySlug('API_UNAUTHORIZED')
  if (status === 404) return bySlug('API_NOT_FOUND')
  if (status === 429) return bySlug('API_RATE_LIMITED')
  if (status === 400 || status === 422) return bySlug('API_BAD_REQUEST')
  if (status >= 500) return bySlug('API_SERVER_ERROR')

  const text = [
    typeof error === 'string' ? error : '',
    error instanceof Error ? error.message : '',
    typeof error === 'object' && error !== null && 'response' in error
      ? JSON.stringify((error as { response?: unknown }).response || '')
      : '',
  ]
    .join(' ')
    .toLowerCase()

  if (!text.trim()) return bySlug('UNKNOWN')
  if (/econnaborted|timeout|超时|timed out/.test(text)) return bySlug('NETWORK_TIMEOUT')
  if (/network error|failed to fetch|enotfound|econnrefused|网络连接失败|断网/.test(text)) {
    return bySlug('NETWORK_OFFLINE')
  }
  if (/未登录|需要登录|登录已过期|not logged in|unauthorized/.test(text)) return bySlug('AUTH_REQUIRED')
  if (/api key.*(格式|format)|qc-/.test(text)) return bySlug('AUTH_KEY_FORMAT')
  if (/限流|rate limit|too many requests|rpm|并发已满/.test(text)) return bySlug('API_RATE_LIMITED')
  if (/额度|quota|balance|余额|欠费/.test(text)) return bySlug('API_QUOTA_EXCEEDED')
  if (/供应商|provider.*unavailable|暂无可用服务商/.test(text)) return bySlug('API_PROVIDER_UNAVAILABLE')
  if (/上传|upload/.test(text)) {
    if (/过大|too large|体积/.test(text)) return bySlug('UPLOAD_TOO_LARGE')
    if (/格式|format|invalid/.test(text)) return bySlug('UPLOAD_FORMAT')
    return bySlug('UPLOAD_FAILED')
  }
  if (/图片|image|出图|生图/.test(text)) return bySlug('IMAGE_GENERATE_FAILED')
  if (/视频|video|成片/.test(text)) return bySlug('VIDEO_GENERATE_FAILED')
  if (/配音|语音|voice|audio|旁白/.test(text)) return bySlug('VOICE_GENERATE_FAILED')
  if (/3d|建模|模型文件/.test(text)) return bySlug('MODEL3D_GENERATE_FAILED')
  if (/引擎|渲染组件|cli/.test(text)) return bySlug('MOTION_ENGINE_MISSING')
  if (/工程|project/.test(text)) return bySlug('PROJECT_SAVE_FAILED')
  return bySlug('UNKNOWN')
}

function bySlug(slug: string): ErrorCodeEntry {
  const entry = BY_SLUG.get(slug)
  if (!entry) throw new Error(`未登记的报错码：${slug}`)
  return entry
}

export function getErrorEntriesByCategory(): Array<{ category: ErrorCategory; entries: ErrorCodeEntry[] }> {
  return ERROR_CATEGORIES.map((category) => ({
    category,
    entries: ERROR_CODE_ENTRIES.filter((entry) => entry.category === category.id),
  })).filter((group) => group.entries.length > 0)
}
