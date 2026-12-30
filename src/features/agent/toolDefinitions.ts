import type { AgentToolDefinition } from '@/types/agent'
import type { ConversationMode, CreativeEngineMode } from '@/stores/chatModeStore'
import type { AgentToolCall } from './tools'
import {
  AGENT_VIDEO_MODEL_IDS,
  describeAgentVideoModelCapability,
  resolveAgentVideoModel,
} from './videoModel'

const KNOWLEDGE_SEARCH_TOOL: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'search_knowledge',
    description:
      '在知识库里检索事实依据（只读，不花钱）。写旁白、事实性文案、产品/机构/数据描述前先调用。source=ima 查 ima 账号知识库；source=local 查用户上传到本机的「我的知识库」。返回条目标题、片段与标识；引用时写标题，检索为空就明说没有找到依据，不要用模型知识冒充引用。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['query'],
      properties: {
        query: { type: 'string', description: '要查的事实，比如「产品发布时间」「客户名称」；不要塞整段脚本。' },
        source: { type: 'string', enum: ['ima', 'local'], description: '知识库来源，默认 ima。用户上传的资料用 local。' },
        baseId: { type: 'string', description: '（ima）限定某个知识库；不传则自动挑相关库检索。' },
        baseIds: {
          type: 'array',
          maxItems: 6,
          items: { type: 'string' },
          description: '（local）限定要检索的本机知识库 id；不传则查全部。',
        },
        limit: { type: 'number', minimum: 1, maximum: 20, description: '返回条数，默认 8。' },
        read: { type: 'number', minimum: 0, maximum: 3, description: '同时读几条原文，默认 1；读原文更慢但更准。' },
      },
    },
  },
}

const KNOWLEDGE_READ_TOOL: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'read_knowledge',
    description:
      '读取知识库某个条目的原文（笔记 / 网页 / PDF / Office / 文本）。ima 条目用 search_knowledge 返回的 mediaId；本机条目用 baseId + docId。只引用这里真实返回的内容。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: [],
      properties: {
        source: { type: 'string', enum: ['ima', 'local'], description: '知识库来源，默认 ima。' },
        mediaId: { type: 'string', description: '（ima）search_knowledge 返回的 mediaId。' },
        baseId: { type: 'string', description: '（local）知识库 id。' },
        docId: { type: 'string', description: '（local）资料 id。' },
        maxChars: { type: 'number', minimum: 200, maximum: 40000, description: '最多返回多少字，默认 6000。' },
      },
    },
  },
}

const WEB_FETCH_TOOL: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'web_fetch',
    description:
      '抓取公开网页并提取标题、描述、正文与链接（只读、不花钱）。用户给出网址，或需要核对网页信息时先调用；只引用真实返回内容，不要编造页面没有的信息。需要 JavaScript 渲染的页面、或抓取内容为空/不完整时改用 browser_open。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['url'],
      properties: {
        url: { type: 'string', description: '要抓取的完整 http/https 网页地址。' },
        maxChars: { type: 'number', minimum: 200, maximum: 20000, description: '最多返回多少字，默认 8000。' },
      },
    },
  },
}

const BROWSER_OPEN_TOOL: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'browser_open',
    description:
      '用内置无头浏览器打开网址，等待 JavaScript 渲染后读取标题、页面文本与链接（只读、不花钱）。适合动态网页、单页应用，或 web_fetch 内容为空/不完整时；可传 selector 只读取指定元素区域的文本。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['url'],
      properties: {
        url: { type: 'string', description: '要打开的完整 http/https 网页地址。' },
        waitMs: { type: 'number', minimum: 0, maximum: 8000, description: '页面加载后额外等待渲染的毫秒数，默认 800。' },
        selector: { type: 'string', description: '可选 CSS 选择器；只读取匹配元素的文本，适合定位正文、标题或卡片区域。' },
        maxChars: { type: 'number', minimum: 200, maximum: 20000, description: '最多返回多少字，默认 8000。' },
      },
    },
  },
}

const INSPECT_REFERENCE_VIDEO_TOOL: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'inspect_reference_video',
    description:
      '下载并分析参考视频链接或包含视频的公开页面（只读、不花钱）：读取时长、分辨率、帧率与音轨信息，并按时间顺序抽取关键帧图片供你真正查看。用户粘贴视频链接要做同款/复刻/参考分析，或页面里有参考视频时，先调用本工具再开始写 motion.md 与搭建工程；直接视频地址（mp4/webm/mov）和含 og:video / <video> 的公开页面都支持。页面没有可直接下载的视频时，按返回提示改用 web_fetch / browser_open 读取页面信息。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['url'],
      properties: {
        url: { type: 'string', description: '完整 http/https 视频链接，或包含参考视频的公开页面地址。' },
        frames: { type: 'number', minimum: 2, maximum: 12, description: '抽取多少张关键帧，默认 6；长视频可提高到 8-12 看更多镜头。' },
      },
    },
  },
}

const UPDATE_PLAN_TOOL: AgentToolDefinition = {
  type: 'function',
  function: {
    name: 'update_plan',
    description: '接到需求后先判断是否需要拆解：需要两个以上阶段、多个素材/镜头或整支片时，先调用本工具建立 2-12 步计划；每完成一步立即更新状态并继续下一步。简单聊天或一次生成能完成的任务不要调用。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          maxItems: 12,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['content', 'status'],
            properties: {
              content: { type: 'string', description: '一个可验证的阶段，不超过 40 个字。' },
              status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
            },
          },
        },
      },
    },
  },
}

/**
 * 模型可见的能力白名单。这里只声明 JSON Schema，执行函数与项目对象留在宿主侧。
 * 多工具由 Harness 顺序执行，避免时间轴写入与付费生成出现并发竞态。
 */
export const AGENT_NATIVE_TOOLS: AgentToolDefinition[] = [
  KNOWLEDGE_SEARCH_TOOL,
  KNOWLEDGE_READ_TOOL,
  WEB_FETCH_TOOL,
  BROWSER_OPEN_TOOL,
  INSPECT_REFERENCE_VIDEO_TOOL,
  UPDATE_PLAN_TOOL,
  {
    type: 'function',
    function: {
      name: 'read_project',
      description: '读取当前剪辑项目的最新轨道、片段 ID、起止时间与画幅。修改前需要刷新项目状态，或用户询问当前项目时调用。',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'edit_timeline',
      description: '直接修改当前项目时间轴，不重新生成素材。只操作用户要求的片段；移动、裁剪、删除、音量或透明度修改使用此工具。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['ops'],
        properties: {
          ops: {
            type: 'array',
            minItems: 1,
            maxItems: 30,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['op', 'clipId'],
              properties: {
                op: { type: 'string', enum: ['move', 'trim', 'delete', 'volume', 'opacity'] },
                clipId: { type: 'string', description: '必须来自项目摘要或 read_project 结果。' },
                start: { type: 'number', minimum: 0, description: 'move/trim 使用，单位为秒。' },
                duration: { type: 'number', exclusiveMinimum: 0, description: 'trim 使用，单位为秒。' },
                value: { type: 'number', minimum: 0, maximum: 1, description: 'volume/opacity 使用。' },
              },
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'auto_align',
      description:
        '对当前剪辑项目执行内置自动逐字对齐：用本机语音模型转写时间轴上的音频旁白，取得逐字/逐词真实起止时间，把字幕时间回写为真实语音时间，并把连续画面片段的切点吸附到口播句读/换气处。用户发送 @逐字对齐 或明确要求逐字对齐时调用；不按字数估算，不重新生成配音或画面。缺少音频时直接报错；没有画面时只完成字幕对齐。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          align_visual: {
            type: 'boolean',
            description: '是否同时把画面片段切点对齐到口播停顿，默认 true。只做字幕时传 false。',
          },
          language: {
            type: 'string',
            description: '音频语言代码，如 zh / en；不传时自动识别。',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_image',
      description: '生成一张图片。修改选中视频/图片时必须传 target_clip_id，宿主会等待完成后原位替换图片片段；修改选中视频时生成的图片只作为下一步视频的参考图（不替换原视频），成功后需继续调用 generate_video 并传 reference_generation_id。未传 target_clip_id 时是后台任务，结果与进度显示在对话卡片中。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['prompt'],
        properties: {
          prompt: { type: 'string', description: '经过需求分析后整理的完整、具体的中文画面提示词，不能直接照抄用户原话。' },
          aspect_ratio: { type: 'string', enum: ['16:9', '4:3', '3:4', '1:1', '9:16'] },
          scene_id: {
            type: 'string',
            description: '故事顺序镜号，如 S01、S02。批量生成多张时必填，宿主按它排序入轨并写入制作单。',
          },
          target_clip_id: {
            type: 'string',
            description: '要原位修改已有片段时传片段 id：优先取用户消息「选中片段」清单；右侧对话框正文点名其他片段时，也可用项目摘要里的片段 id。不传则生成新素材。',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_video',
      description: '生成一段视频。修改选中视频/动效片段时必须传 target_clip_id，宿主会等待完成后原位替换目标片段并保留原时间点与时长。若用户要求先生成图片再生成视频：先调用 generate_image，成功后在下一步调用本工具并传 reference_generation_id=上一步返回的 generationId；直接重做视频时不传 reference_generation_id，宿主使用原视频作参考。未传 target_clip_id 时是后台任务。model 可选 HappyWan（默认，1080P/720P/480P，2-45 秒或 -1 智能时长，16:9/9:16/1:1/4:3/3:4/21:9/adaptive，支持视频编辑与延长）、MiniMax-H3（768P/1080P/2K，4-15 秒，不支持 -1，16:9/9:16/1:1）、HappyWan-Prime（同 HappyWan，更高画质）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['prompt'],
        properties: {
          prompt: { type: 'string', description: '经过需求分析后整理的完整、具体的镜头与运动提示词，不能直接照抄用户原话。' },
          model: {
            type: 'string',
            enum: ['MiniMax-H3', 'HappyWan', 'HappyWan-Prime'],
            description: '视频模型。缺省使用设置页当前默认（初始 HappyWan）；用户明确指定其他模型时必须传入。',
          },
          aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'] },
          resolution: { type: 'string', enum: ['480P', '720P', '768P', '1080P', '2K'], description: 'MiniMax-H3 支持 768P/1080P/2K；HappyWan 支持 480P/720P/1080P。' },
          duration: { type: 'integer', minimum: -1, maximum: 45, description: 'HappyWan / HappyWan-Prime 支持 2-45 秒整数，或传 -1 使用智能时长（模型按提示词自动决定时长，最长 45 秒，按 45 秒预授权、完成后按实际时长多退少补；用户说「智能时长 / 自动时长 / 时长让模型定」时传 -1）；MiniMax-H3 为 4-15 秒且不支持 -1。' },
          scene_id: {
            type: 'string',
            description: '故事顺序镜号，如 S01、S02。批量生成多条时必填，宿主按它排序入轨并写入制作单。',
          },
          target_clip_id: {
            type: 'string',
            description: '要原位修改已有片段时传片段 id：优先取用户消息「选中片段」清单；右侧对话框正文点名其他片段时，也可用项目摘要里的片段 id。不传则生成新素材。',
          },
          reference_generation_id: {
            type: 'string',
            description: '先生成图片再生成视频时，填写上一步 generate_image（带 target_clip_id）成功返回的 generationId；直接重做视频时不要传。',
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'prepare_storyboard',
      description: '制作完整分镜脚本并准备逐镜参考图。动画由宿主本地代码绘图，AIGC 由宿主复用用户媒体或调用图片模型；不生成正式视频，也不创建动效工程。宿主会按用户本轮明确指定的引擎记录逐镜引擎（支持单镜覆盖当前模式），确认后按逐镜引擎分别执行。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'brief', 'continuity', 'aspect_ratio', 'resolution', 'delivery', 'shots'],
        properties: {
          title: { type: 'string', description: '短片名称。' },
          brief: { type: 'string', description: '完整创作需求：用途、受众、叙事、风格、总时长、声音与交付目标，不得只写当前一镜。' },
          continuity: { type: 'string', description: '跨镜统一的角色/产品外观、场景、光线、色彩、镜头语言与首尾状态锚点。' },
          storyboard_text: { type: 'string', description: '完整原始分镜文本，包含全部镜号，不能用“同上”省略。' },
          aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'] },
          resolution: { type: 'string', enum: ['480P', '720P', '768P', '1080P', '2K', '4K'], description: 'HappyWan 支持 480P、720P、1080P。更高的项目分辨率会按所选视频模型的上限生成。' },
          model: {
            type: 'string',
            enum: ['MiniMax-H3', 'HappyWan', 'HappyWan-Prime'],
            description: '整片 AIGC 视频模型，缺省使用设置页当前默认（初始 HappyWan）；用户明确指定其他模型时传入，分辨率/时长会按模型能力归一化。',
          },
          delivery: { type: 'string', enum: ['full', 'preview', 'batch'], description: '用户确认后希望的执行范围。' },
          shots: {
            type: 'array',
            minItems: 1,
            maxItems: 32,
            description: '完整分镜；单镜重做时只需要返回被重做的那个镜头，宿主会自动沿用其余镜头的脚本、时长与参考图。',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'prompt', 'duration'],
              properties: {
                id: { type: 'string', description: '唯一镜号，如 S01、S02。' },
                engine: { type: 'string', enum: ['animation', 'aigc'], description: '本镜引擎。通用模式必须逐镜填写：animation=代码动画/可编辑动效工程（需同时传 reference_svg）；aigc=图片/视频生成（不传 reference_svg）。动画/AIGC 模式通常跟随当前模式，只有用户明确点名单镜换引擎时才需要填写。' },
                prompt: { type: 'string', description: '该镜完整画面、动效或生成提示词，并写明与前后镜的承接。动画模式必须写清「首帧状态 / 视觉事件与持续时长 / 落点」：第 0 秒观众看到什么、这一镜唯一要表演的变化发生在哪个主体上并如何持续到片尾、变化推进到哪里结束；根合成与时间线总长必须覆盖本镜完整时长。' },
                reference_svg: { type: 'string', description: '动画镜头：本次画面有改动的镜头必传该镜代表帧的完整自包含 SVG 源码，直接表现主体、构图与字幕；画的就是首帧应有的样子（主体与主标题已在位），不要画「即将淡入的空画面」。禁止脚本、外链和位图。单镜重做只返回目标镜时，不要重发其他镜头的 SVG。AIGC 镜头不传。' },
                duration: { type: 'integer', minimum: 2, maximum: 45, description: 'HappyWan 系列支持 2–45 秒整数，默认模型支持 4–15 秒；这里填时间轴上的实际秒数，不支持 -1（智能时长 -1 仅用于 generate_video 单次生成）。' },
              },
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_storyboard',
      description: '兼容旧调用的分镜草案入口：记录完整脚本并准备逐镜参考图，等待用户编辑与总确认，不启动正式视频或动效工程。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'brief', 'continuity', 'aspect_ratio', 'resolution', 'delivery', 'shots'],
        properties: {
          title: { type: 'string', description: '短片名称。' },
          brief: { type: 'string', description: '完整创作需求：用途、受众、叙事、风格、总时长、声音与交付目标，不得只写当前一镜。' },
          continuity: { type: 'string', description: '跨镜统一的角色/产品外观、场景、光线、色彩、镜头语言与首尾状态锚点。' },
          storyboard_text: { type: 'string', description: '用户确认的完整原始分镜文本，包含全部镜号，不能用“同上”省略。' },
          aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', 'adaptive'] },
          resolution: { type: 'string', enum: ['480P', '720P', '768P', '1080P', '2K', '4K'] },
          model: {
            type: 'string',
            enum: ['MiniMax-H3', 'HappyWan', 'HappyWan-Prime'],
            description: '整片 AIGC 视频模型，缺省使用设置页当前默认（初始 HappyWan）。',
          },
          delivery: {
            type: 'string',
            enum: ['full', 'preview', 'batch'],
            description: 'full=自动生成全部镜头；preview=只生成下一镜等待确认；batch=每批最多5镜，批后等待确认。',
          },
          shots: {
            type: 'array',
            minItems: 1,
            maxItems: 32,
            description: '完整分镜；单镜重做时只需要返回被重做的那个镜头，宿主会自动沿用其余镜头。',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'prompt', 'duration'],
              properties: {
                id: { type: 'string', description: '唯一镜号，如 S01、S02。' },
                engine: { type: 'string', enum: ['animation', 'aigc'], description: '本镜引擎。通用模式必须逐镜填写：animation=代码动画/动效工程；aigc=图片/视频生成。其他模式通常跟随当前模式。' },
                prompt: { type: 'string', description: '该镜完整提示词，重复必要的外观/场景/风格锚点，并写明与前后镜的承接。动画模式必须写清「首帧状态 / 视觉事件与持续时长 / 落点」，并保证根合成与时间线覆盖本镜完整时长。' },
                reference_svg: { type: 'string', description: '动画镜头：本次画面有改动的镜头必传该镜代表帧的完整自包含 SVG 源码；画首帧应有的样子，不要画「即将淡入的空画面」。禁止脚本、外链和位图。单镜重做只返回目标镜时不要重发其他镜头。AIGC 镜头不传。' },
                duration: { type: 'integer', minimum: 2, maximum: 45, description: 'HappyWan 系列支持 2–45 秒整数，默认模型支持 4–15 秒；这里填时间轴上的实际秒数，不支持 -1（智能时长 -1 仅用于 generate_video 单次生成）。' },
              },
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_motion_templates',
      description: '检索动效模板：动效模板库（可编辑工程）加内置 356 条风格模板（卡通/美漫/中国风/动态风格等）。用户换风格、说「做成美漫/水彩/赛博」时先用它检索，不要凭空编模板名，也不要声称没有模板检索工具。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: '关键词，匹配名称、品牌、风格与复刻要点。' },
          tag: { type: 'string', description: '标签，例如 产品发布 / 界面动效 / 文字动效。' },
          editableOnly: { type: 'boolean', description: '只看带可编辑工程的模板。' },
          limit: { type: 'number', minimum: 1, maximum: 12 },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_motion_template',
      description: '读取指定模板的完整资料：风格、复刻重点、参考视频地址、motion.md 动效说明与可编辑工程文件清单。复刻前必须先读。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['templateId'],
        properties: {
          templateId: { type: 'string', description: '来自 list_motion_templates（动效模板库 用原 id，内置模板用 builtin: 前缀）或用户给出的 motion- 开头 ID。' },
          includeDocument: { type: 'boolean', description: '是否拉取 motion.md 正文，默认 true。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_motion_project',
      description: '创建可编辑动效工程并放入当前时间轴。可基于 动效模板创建副本，也可从空白工程开始。产物是 HTML 工程，不是视频文件。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['name'],
        properties: {
          name: { type: 'string', description: '工程名称。' },
          templateId: { type: 'string', description: '可选，基于这条 动效模板创建副本。' },
          source: { type: 'string', description: '可选，空白工程时直接给出完整 index.html（动效工程原生格式）。' },
          at: { type: 'number', minimum: 0, description: '入轨起点秒数；逐镜执行时必须使用宿主给出的固定位置。' },
          duration: { type: 'number', exclusiveMinimum: 0, description: '时间轴片段时长（秒），必须与当前镜号一致。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'import_motion_asset',
      description: '把用户本轮上传的 Logo、截图或音视频，或模板库里的音效复制进动效工程。source 使用附件清单里的 /generated/uploads/... 地址，或模板库的 sfx:<id>；返回的 path 可直接写进 HTML。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['motionId', 'source'],
        properties: {
          motionId: { type: 'string', description: 'create_motion_project 返回的工程 ID。' },
          source: { type: 'string', description: '上传附件的 /generated/uploads/... 地址，或模板库资源 sfx:<音效ID>。' },
          fileName: { type: 'string', description: '可选的工程内文件名，保留原扩展名。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_motion_project',
      description: '读取动效工程源码与参数契约。修改前必须先读；大工程不要一次要全量，用 offset/limit 分页，或用 query 按关键字定位要改的那几行。motionId 可从当前项目摘要里的片段元数据读取（不必先手动选中片段）。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['motionId'],
        properties: {
          motionId: { type: 'string', description: '动效工程 ID，来自项目摘要里的 motionId、片段或 create_motion_project。' },
          path: { type: 'string', description: '工程内相对路径，默认 index.html。' },
          offset: { type: 'number', description: '从第几个字符开始读，默认 0。' },
          limit: { type: 'number', description: '本次最多读取多少字符，默认 8000，上限 12000。' },
          query: { type: 'string', description: '按关键字查找，返回命中的行号与原文；适合只改某段文案、某个元素时定位。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_motion_project',
      description: '写回动效工程源码。小改动优先用 mode=patch（按原文替换），不用整份重写；新建或大改用 mode=replace 写最小骨架，再用 mode=append 分块追加，最后一块传 final=true。禁止一次塞入超大源码。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['motionId'],
        properties: {
          motionId: { type: 'string' },
          source: { type: 'string', description: 'replace / append 时本次写入的源码或源码片段。' },
          path: { type: 'string', description: '默认 index.html。' },
          mode: { type: 'string', enum: ['patch', 'replace', 'append'], description: 'patch 局部替换；replace 覆盖整个文件；append 追加到末尾。默认 replace。' },
          edits: {
            type: 'array',
            description: 'patch 模式的修改列表，每项把工程里唯一的原文 find 替换成 replace。',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['find', 'replace'],
              properties: {
                find: { type: 'string', description: '要替换的原文，必须能在源码里唯一定位。' },
                replace: { type: 'string', description: '替换后的文本；删除内容时传空字符串。' },
                all: { type: 'boolean', description: '原文出现多次时是否全部替换，默认 false。' },
              },
            },
          },
          final: { type: 'boolean', description: 'append 的最后一块传 true，宿主会校验完整源码。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'review_motion_project',
      description: '复查动效工程：官方 动效检查 查字体缺失、元素重叠/过近、安全区、对比度与运行时错误；同时跑通用审美体检（字体族/字号档位/正文下限、颜色角色、缓动条数、远程资源、画面色簇与强调色面积），并抓取真实画面帧检查首帧空白、开场太晚、整镜静止、结尾空白。返回可修复的问题清单与帧链接；发现问题后继续修改源码再复查，不要重做整份工程。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['motionId'],
        properties: {
          motionId: { type: 'string' },
          samples: { type: 'number', description: '抽样时间点数量，默认 5，范围 1-12。' },
          frames: { type: 'number', description: '抓取真实画面帧的数量，默认 5，范围 2-8。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'render_motion_project',
      description: '用本机 本机渲染工具 把动效工程渲染成 MP4 导出产物；不改变时间轴上的实时工程片段。渲染前会先抓真实帧做成片规范门禁：首帧空白、整镜静止、结尾空白会被拦下，必须先修源码再渲染；只有用户明确要求跳过规范才传 force=true。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['motionId'],
        properties: {
          motionId: { type: 'string' },
          clipId: { type: 'string', description: '可选，指定要导出的时间轴片段。' },
          force: { type: 'boolean', description: '用户明确要求跳过成片规范门禁时传 true；默认 false。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_animation_pipeline',
      description: '把已确认分镜送进动画成片流水线。创作顺序固定为「文案 → 配音 → 动画」：先有逐镜旁白，再配音，最后画面跟着旁白走。流水线阶段：分镜规划（动效引擎）→ 语音转写与旁白对齐（本机语音模型，按句读回写镜头时长）→ 按旁白时长准备画面 → 自动粗剪与调色（video-use）→ 字幕与基础动画（Remotion）→ 动效优化（video-shotcraft）→ 成片视觉审查。逐镜旁白用 shotNarration 传入（全部镜头都有值时才启用配音优先）；逐镜若来自动效工程，传 motionId 让流水线按当前源码重新渲染，别引用旧成片；captions:false 关闭字幕，intro:false 去掉片头标题带。一次提交全部镜头，宿主顺序执行并返回 final.mp4、逐字稿、EDL、自检与视觉审查报告；不要再用单镜渲染冒充整片交付。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'shots'],
        properties: {
          title: { type: 'string', description: '成片标题，不超过 40 字。' },
          subtitle: { type: 'string', description: '副标题或一句话说明；没有就留空。' },
          shots: {
            type: 'array',
            minItems: 1,
            maxItems: 32,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'duration'],
              properties: {
                id: { type: 'string', description: '镜号，如 S01。' },
                duration: { type: 'number', description: '该镜在成片里的时长（秒），1-60。' },
                source: { type: 'string', description: '该镜素材：本地绝对路径、http(s) 地址或应用内 /local/... 地址；图片和视频都行。没有素材时留空，流水线会用主题底色补这一段。' },
                sourceStart: { type: 'number', description: '从素材第几秒开始取，默认 0。' },
                sourceKind: { type: 'string', enum: ['video', 'image', 'motion'] },
                caption: { type: 'string', description: '该镜字幕文案；没有音轨时作为兜底字幕。' },
                label: { type: 'string', description: '镜头标签，显示在左上角，如「开场」「落点」。' },
                transition: { type: 'string', enum: ['flash', 'wipe', 'none'], description: '与上一镜的转场，默认 flash。' },
                motionId: {
                  type: 'string',
                  description: '该镜来自哪个动效工程（如 motion_abc123）。传了它，流水线会按当前源码实时渲染这一镜；不要同时传旧的成片 mp4 路径。',
                },
                narration: { type: 'string', description: '这一镜的旁白；也可以用顶层 shotNarration 传。' },
                voiceStart: { type: 'number', description: '逐句配音里这一镜的真实开口时间（秒）。有值时优先于 ASR 对齐。' },
              },
            },
          },
          audio: { type: 'string', description: '整片旁白音频路径或地址；不传则按每镜素材的音轨拼接。' },
          narration: { type: 'string', description: '旁白全文（或本片必须出现的专有名词/术语）。作为本地转写初始提示，纠正同音字（洞察/动差、榜单/绑单），不参与音频合成。有旁白文本时尽量传。' },
          shotNarration: {
            type: 'object',
            description: '逐镜旁白（shotId → 文本）。全部镜头都有值时才启用「配音优先」：镜头时长按旁白句读重排，画面跟着旁白走。',
          },
          language: { type: 'string', description: '语音识别语言代码，如 zh、en；默认 auto。' },
          grade: { type: 'string', enum: ['auto', 'subtle', 'neutral_punch', 'warm_cinematic', 'none'], description: '调色预设，默认 auto（±8% 校正）。' },
          aspect_ratio: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
          resolution: { type: 'string', enum: ['768P', '1080P', '2K', '4K'] },
          fps: { type: 'number', description: '帧率，默认 30。' },
          asr: { type: 'boolean', description: '是否转写；没有旁白或明确不要字幕时传 false。' },
          captions: { type: 'boolean', description: '成片是否渲染逐字字幕，默认 true；用户说「关掉字幕」时传 false（时间轴仍保留）。' },
          intro: { type: 'boolean', description: '成片是否加片头标题带，默认 true；成片已有自己的开场时传 false。' },
          review: {
            type: 'object',
            additionalProperties: false,
            description: '第 6 步成片视觉审查；默认开启且自动修正。',
            properties: {
              autoFix: { type: 'boolean', description: '发现问题时自动裁黑边 / 收紧字幕字号重渲一次，默认 true。' },
              samples: { type: 'number', description: '额外均匀抽帧数（4-12），默认 6。' },
            },
          },
          polish: {
            type: 'object',
            additionalProperties: false,
            description: '第 5 步动效分层；不传用克制默认值。',
            properties: {
              recipes: { type: 'array', maxItems: 12, items: { type: 'string' }, description: '选中的 video-shotcraft 镜头卡 id，如 depth-layer-moves、karaoke-fill-sync。' },
              grain: { type: 'number', description: '颗粒 0-0.2。' },
              vignette: { type: 'number', description: '暗角 0-0.5。' },
              camera: { type: 'number', description: '镜头推拉强度 0-0.2。' },
              lightSweep: { type: 'boolean', description: '低频扫光。' },
              flashCuts: { type: 'boolean', description: '镜头切换时的闪切/擦除。' },
            },
          },
          attach: { type: 'boolean', description: '是否把成片自动加到当前剪辑项目，默认 true。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'generate_voiceover',
      description: '用账号内的语音模型把旁白文本合成为音频并保存到本地，自动加入时间轴音频轨。run_animation_pipeline 可省略 audio（宿主会沿用最近一次旁白），也可以显式传返回的路径。必须先在对话里问过用户并得到明确同意；用户不要旁白时不得调用。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: {
          text: { type: 'string', description: '要朗读的完整旁白文本，保持分镜里的原句与标点。' },
          voice_id: { type: 'string', description: '可选音色 ID；不确定时留空，宿主按文本语言与 tone 自动选合适音色。' },
          tone: { type: 'string', enum: ['narration', 'commercial', 'gentle', 'bright', 'news'], description: '音色取向，默认 narration（纪录片/品牌旁白）。' },
          speed: { type: 'number', description: '语速 0.5-2，默认 1。' },
          emotion: { type: 'string', enum: ['happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised', 'calm'], description: '可选情绪；普通旁白不要指定。' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_voice',
      description: '把用户确认的配音文本带到配音工作台并预填，不直接发起付费生成。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: { text: { type: 'string', description: '需要朗读的完整文本。' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'open_3d',
      description: '把用户确认的建模需求带到 3D 工作台并预填，不直接发起付费生成。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['prompt'],
        properties: { prompt: { type: 'string', description: '需要创建的物体及外观描述。' } },
      },
    },
  },
]

/**
 * 普通对话现在与创作对话共享全部工具权限，不再使用只读工具子集。
 * 保留该导出名兼容旧调用；suggest_create_mode 只作为历史对话兜底解析，
 * 不再出现在普通对话的工具 schema 中。
 */
export const AGENT_CHAT_NATIVE_TOOLS: AgentToolDefinition[] = AGENT_NATIVE_TOOLS

const MOTION_TOOL_NAMES = new Set([
  'run_animation_pipeline',
  'list_motion_templates',
  'read_motion_template',
  'create_motion_project',
  'import_motion_asset',
  'read_motion_project',
  'write_motion_project',
  'review_motion_project',
  'render_motion_project',
])
const AIGC_TOOL_NAMES = new Set(['generate_image', 'generate_video', 'generate_storyboard'])

/**
 * 所有对话模式与引擎都返回完整工具集，不再按模式/选中片段缩减权限。
 * 模式只作为默认路径：本模式的原生工具排在前面，降低误用概率；
 * 用户明确点名另一条路径或混选片段时，宿主不再拦截。
 */
function withCurrentVideoModelTool(tool: AgentToolDefinition): AgentToolDefinition {
  const name = tool.function.name
  if (name !== 'generate_video' && name !== 'prepare_storyboard' && name !== 'generate_storyboard') {
    return tool
  }
  const capability = resolveAgentVideoModel(undefined)
  const otherModels = AGENT_VIDEO_MODEL_IDS.filter((id) => id !== capability.model)
  const params = tool.function.parameters as Record<string, any>
  const properties = params?.properties && typeof params.properties === 'object' ? params.properties : null
  if (!properties) return tool
  const modelSchema = properties.model || properties.video_model
  const nextTool: AgentToolDefinition = {
    ...tool,
    function: {
      ...tool.function,
      ...(name === 'generate_video'
        ? {
            description: `生成一段视频。修改选中视频/动效片段时必须传 target_clip_id，宿主会等待完成后原位替换目标片段并保留原时间点与时长。若用户要求先生成图片再生成视频：先调用 generate_image，成功后在下一步调用本工具并传 reference_generation_id=上一步返回的 generationId；直接重做视频时不传 reference_generation_id，宿主使用原视频作参考。未传 target_clip_id 时是后台任务。model 缺省为 ${capability.model}（设置页当前默认，${describeAgentVideoModelCapability(capability)}）；用户明确指定时可传 ${otherModels.join(' / ')}。`,
          }
        : {}),
      parameters: {
        ...params,
        properties: {
          ...properties,
          ...(modelSchema
            ? {
                [properties.model ? 'model' : 'video_model']: {
                  ...modelSchema,
                  description: `视频模型。缺省使用设置页当前默认 ${capability.model}；用户明确指定 ${otherModels.join(' / ')} 时必须传入。`,
                },
              }
            : {}),
          ...(properties.resolution
            ? {
                resolution: {
                  ...properties.resolution,
                  description: `${describeAgentVideoModelCapability(capability)}。更高项目分辨率会按当前默认模型的上限生成。`,
                },
              }
            : {}),
          ...(properties.duration && name === 'generate_video'
            ? {
                duration: {
                  ...properties.duration,
                  description: `${describeAgentVideoModelCapability(capability)}。当前默认模型${capability.supportsSmartVideoDuration ? '支持 duration=-1 智能时长（按提示词自动决定，最长 45 秒）' : '不支持 -1 智能时长'}。`,
                },
              }
            : {}),
        },
      },
    },
  }
  return nextTool
}

export function agentToolsForMode(
  mode: ConversationMode,
  creativeEngine: CreativeEngineMode = 'aigc',
  preferredEngine?: CreativeEngineMode,
): AgentToolDefinition[] {
  // 普通对话与创作对话权限一致：普通对话也暴露完整工具集。
  if (mode === 'chat') return [...AGENT_NATIVE_TOOLS].map(withCurrentVideoModelTool)
  // 通用模式没有预设链路：不强行把任何一类工具排前，保持自然顺序；
  // 只有用户本轮明确指定引擎（preferredEngine）时才按指定链路优先排序。
  if (creativeEngine === 'general' && !preferredEngine) {
    return [...AGENT_NATIVE_TOOLS].map(withCurrentVideoModelTool)
  }
  const effectiveEngine = preferredEngine || creativeEngine
  const preferred = effectiveEngine === 'animation'
    ? (name: string) => !AIGC_TOOL_NAMES.has(name) && name !== 'open_3d'
    : (name: string) => !MOTION_TOOL_NAMES.has(name)
  return [...AGENT_NATIVE_TOOLS]
    .sort((a, b) => {
      const left = preferred(a.function.name) ? 0 : 1
      const right = preferred(b.function.name) ? 0 : 1
      return left - right
    })
    .map(withCurrentVideoModelTool)
}

/**
 * 用户点选动效片段时的工具集。
 * 权限已全部开放：仍返回完整工具集，不再按选中类型裁剪；
 * 宿主只对具体生成目标做 target_clip_id 绑定校验。
 */
export function motionSelectionTools(): AgentToolDefinition[] {
  return agentToolsForMode('create', 'animation')
}

/**
 * 用户点选图片/视频片段时的工具集。
 * 与 motionSelectionTools 一样保留完整工具集，选中范围只用于约束具体生成目标。
 */
export function mediaSelectionTools(): AgentToolDefinition[] {
  return agentToolsForMode('create', 'aigc')
}

function short(value: unknown, max = 72): string {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** 与 DSH presentCall 类似的纯 UI 投影：只从参数推导，不依赖宿主状态。 */
export function presentAgentToolCall(call: AgentToolCall): { title: string; detail?: string } {
  switch (call.name) {
    case 'suggest_create_mode':
      return { title: '建议切换创作模式', detail: short(call.args.reason) }
    case 'update_plan':
      return { title: '更新创作计划' }
    case 'search_knowledge':
      return { title: call.args.source === 'local' ? '检索我的知识库' : '检索 ima 知识库', detail: short(call.args.query) }
    case 'read_knowledge':
      return { title: '读取知识库原文', detail: short(call.args.mediaId || call.args.docId) }
    case 'web_fetch':
      return { title: '抓取网页内容', detail: short(call.args.url) }
    case 'browser_open':
      return { title: '用浏览器打开网页', detail: short(call.args.url) }
    case 'inspect_reference_video':
      return { title: '分析参考视频关键帧', detail: short(call.args.url) }
    case 'read_project':
      return { title: '读取剪辑项目', detail: '获取最新轨道与片段状态' }
    case 'edit_timeline': {
      const count = Array.isArray(call.args.ops) ? call.args.ops.length : 0
      return { title: '更新时间轴', detail: `${count} 项操作` }
    }
    case 'auto_align':
      return {
        title: '自动逐字对齐',
        detail: call.args.align_visual === false ? '本机语音转写 → 回写字幕时间' : '本机语音转写 → 字幕与画面切点',
      }
    case 'generate_image':
      return {
        title: call.args.target_clip_id ? '生成选中片段图片' : '提交图片生成',
        detail: short(call.args.prompt),
      }
    case 'generate_video':
      return {
        title: call.args.target_clip_id ? '生成选中片段视频' : '提交视频生成',
        detail: short(call.args.prompt),
      }
    case 'prepare_storyboard':
    case 'generate_storyboard': {
      const count = Array.isArray(call.args.shots) ? call.args.shots.length : 0
      return { title: '制作分镜草案', detail: `${count} 个镜头 · 等待用户确认` }
    }
    case 'list_motion_templates':
      return { title: '检索动效模板', detail: short(call.args.query || call.args.tag || '动效模板库') }
    case 'read_motion_template':
      return { title: '读取模板与 motion.md', detail: short(call.args.templateId) }
    case 'create_motion_project':
      return { title: '创建动效工程', detail: short(call.args.name) }
    case 'import_motion_asset':
      return { title: '导入动效素材', detail: short(call.args.fileName || call.args.source) }
    case 'read_motion_project':
      return { title: '读取动效工程源码', detail: short(call.args.motionId) }
    case 'write_motion_project':
      return { title: '写回动效工程源码', detail: short(call.args.motionId) }
    case 'review_motion_project':
      return { title: '复查动效工程', detail: short(call.args.motionId) }
    case 'run_animation_pipeline': {
      const count = Array.isArray(call.args.shots) ? call.args.shots.length : 0
      return { title: '运行动画成片流水线', detail: `${count} 个镜头 · 分镜→转写→粗剪→字幕→动效` }
    }
    case 'render_motion_project':
      return { title: '渲染动效 MP4', detail: short(call.args.motionId) }
    case 'generate_voiceover':
      return { title: '生成旁白配音', detail: short(call.args.text) }
    case 'open_voice':
      return { title: '打开配音工作台', detail: short(call.args.text) }
    case 'open_3d':
      return { title: '打开 3D 工作台', detail: short(call.args.prompt) }
    default:
      return { title: call.name ? `未知工具：${short(call.name, 32)}` : '未知工具', detail: '未执行' }
  }
}
