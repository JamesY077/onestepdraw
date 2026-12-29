/**
 * 外部 Agent Skill（设置 · Skill 安装）。
 *
 * 把「如何让别的 Agent 调用步帧」收敛成一份可复制、可下载的 SKILL.md：
 * - 内容全部来自本机当前运行配置（服务地址、Token 文件、CLI / MCP 脚本绝对路径）；
 * - 不包含真实 Token，只告诉对方去哪里读，避免复制 Skill 时泄漏凭据；
 * - 同时给出可直接粘贴给其他 Agent 的安装指令与 MCP 配置。
 */

import path from 'node:path'

export const AGENT_SKILL_ID = 'stepframe'
export const AGENT_SKILL_FILENAME = 'SKILL.md'

function fence(text, language = '') {
  const value = String(text || '')
  // 内容里出现 ``` 时使用更长的围栏，保证 Markdown 不被截断。
  const runs = value.match(/`{3,}/g) || []
  const max = runs.reduce((longest, run) => Math.max(longest, run.length), 2)
  const marker = '`'.repeat(Math.max(3, max + 1))
  return `${marker}${language}\n${value}\n${marker}`
}

export function buildMcpConfig({ baseUrl, mcpScript, tokenFile }) {
  return {
    mcpServers: {
      stepframe: {
        command: 'node',
        args: [mcpScript],
        env: {
          STEPFRAME_BASE_URL: baseUrl,
          STEPFRAME_TOKEN_FILE: tokenFile,
        },
      },
    },
  }
}

export function buildSkillMarkdown({
  baseUrl,
  tokenFile,
  cliScript,
  mcpScript,
  mcpConfig,
  version = '',
}) {
  const base = String(baseUrl || 'http://127.0.0.1:41739').replace(/\/+$/, '')
  const mcpJson = JSON.stringify(mcpConfig, null, 2)
  const description =
    '调用本机 Stepframe（步帧）把逐镜文案与素材制作成视频成片，并检索模板库、动效工程与创作流程。用户要把文案/脚本变成视频、需要配音字幕、套用模板或把步帧作为创作链的一环时使用。'

  return `---
name: ${AGENT_SKILL_ID}
description: "${description}"
---

# Stepframe（步帧）视频出片工具

把本机正在运行的 Stepframe（步帧）当作一个工具或创作链的一环：你负责意图、逐镜文案与素材，步帧负责规范校验、配音、分镜、粗剪、字幕、动效与成片审查，并返回可下载产物与 verdict。

- 适用场景：把文案 / 脚本做成成片、生成或复用模板与动效工程、需要旁白与字幕、需要统一交付规范的视频任务。
- 分工原则：你可以自由规划创作流程；步帧不会替你编文案，也不会绕过基础校验。

## 连接信息

- 服务地址：\`${base}\`
- 网关入口：\`${base}/local/v1\`
- Token 文件：\`${tokenFile}\`
- 鉴权：除 \`GET /local/v1/health\` 外，所有 \`/local/v1/*\` 请求都要带 \`Authorization: Bearer <token>\`（或 \`X-Stepframe-Token: <token>\`）。Token 从上面的文件读取，或用环境变量 \`STEPFRAME_TOKEN\` / \`ONESTEP_GATEWAY_TOKEN\` 提供。
- 安全边界：服务只监听本机 \`127.0.0.1\`。不要把 Token 写进公开仓库、提交到代码库或发给外部服务；不要伪造任务结果。
- 服务未启动时，先提醒用户打开 Stepframe 桌面版（或运行 \`npm run serve\`），再调用下面的入口。

快速自检（不需要 Token）：

\`\`\`bash
curl -s "${base}/local/v1/health"
\`\`\`

返回 \`ok: true\` 后再带 Token 读取能力清单：

\`\`\`bash
curl -s "${base}/local/v1/manifest" -H "Authorization: Bearer $(cat "${tokenFile}")"
\`\`\`

## 三种调用方式（任选其一）

### 1. CLI（推荐，stdout 只有 JSON）

\`\`\`bash
export STEPFRAME_BASE_URL="${base}"
export STEPFRAME_TOKEN_FILE="${tokenFile}"

node "${cliScript}" manifest
node "${cliScript}" flow
node "${cliScript}" settings
node "${cliScript}" templates --query 美漫
node "${cliScript}" motions
node "${cliScript}" validate --brief brief.json
node "${cliScript}" plan --brief brief.json
node "${cliScript}" render --brief brief.json --wait 900
node "${cliScript}" status gw_xxx
node "${cliScript}" fetch gw_xxx final.mp4 --out ./final.mp4
\`\`\`

- stdout 只输出 JSON，进度和日志写 stderr，可直接 \`JSON.parse(stdout)\`。
- CLI 会自动探测桌面版端口 \`41739\` 与开发服务端口 \`5500\`；也可传 \`--base-url\`。
- CLI 会自动读取 Token 文件；也可用 \`--token\` 或 \`STEPFRAME_TOKEN_FILE\` / \`STEPFRAME_TOKEN\` 指定。
- 只调用单次旁白合成或 \`voice.mode=auto\` 出片时，需要平台 API Key：\`--api-key\` 或 \`STEPFRAME_API_KEY\`。
- Windows 可用 PowerShell 设置 \`$env:STEPFRAME_BASE_URL\` / \`$env:STEPFRAME_TOKEN_FILE\`，或直接传 \`--base-url\` / \`--token\`（Token 从上面的 Token 文件读取）。

### 2. MCP（支持 MCP 的客户端）

把下面配置加入当前 Agent 的 MCP 配置（如 \`.mcp.json\` 或客户端的 MCP 设置）：

${fence(mcpJson, 'json')}

- MCP 工具名：\`stepframe_guide\`、\`stepframe_flow\`、\`stepframe_settings\`、\`stepframe_validate\`、\`stepframe_plan\`、\`stepframe_render\`、\`stepframe_status\`、\`stepframe_cancel\`、\`stepframe_templates\`、\`stepframe_motions\`、\`stepframe_knowledge_*\`、\`stepframe_voice\`。
- 启动后先调用 \`stepframe_guide\` 读取规范；需要旁白合成时在 MCP 的 \`env\` 里补 \`STEPFRAME_API_KEY\`。
- MCP 只是协议适配，真正执行仍在 \`${base}/local/v1\`。

### 3. HTTP（任意语言 / 编排系统）

\`\`\`bash
BASE="${base}"
TOKEN=$(cat "${tokenFile}")

curl -s "$BASE/local/v1/manifest" -H "Authorization: Bearer $TOKEN"
curl -s "$BASE/local/v1/creation-flow" -H "Authorization: Bearer $TOKEN"
curl -s "$BASE/local/v1/templates?query=美漫&limit=6" -H "Authorization: Bearer $TOKEN"
curl -s "$BASE/local/v1/motions?limit=20" -H "Authorization: Bearer $TOKEN"
curl -s "$BASE/local/v1/validate" -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' -d @brief.json
curl -s "$BASE/local/v1/plans" -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' -d @brief.json
curl -s "$BASE/local/v1/films?wait=300" -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' -H 'Idempotency-Key: my-run-1' -d @brief.json
\`\`\`

## 标准工作流

1. 读取 \`GET /local/v1/manifest\`（或 \`stepframe_guide\`）了解规范、默认值、限制与错误码。
2. 可选：读取 \`GET /local/v1/creation-flow\`（或 \`stepframe_flow\`）了解设置页 9 环推荐流程（需求澄清 → 导演构思 → 剧本与分镜 → 视觉设定 → 关键帧预演 → 视频生成 → 声音与旁白 → 剪辑与字幕 → 成片审查）。这是推荐指导，不是硬门禁，可按需跳过、合并或调整；需要记录进度时把第 1–5 环产物写进 \`brief.flow.stages\`。
3. 可选：读取 \`GET /local/v1/agent-settings\`（或 \`stepframe_settings\`）了解默认视频模型。
4. 需要套用风格或动效时，先用 \`templates\` / \`motions\` 检索真实 id；禁止编造模板 id 或动效工程 id。
5. 写 brief 并校验：\`POST /local/v1/validate\`，按 \`violations[].fix\` 修改。
6. 预演：\`POST /local/v1/plans\`（不渲染、不扣费），检查 \`storyboard.json\` / \`edl.json\` / \`subtitles.srt\`。
7. 出片：\`POST /local/v1/films?wait=300\`（\`wait\` 最长 600 秒；超时只结束本次连接，任务继续后台执行）。重试必须复用同一个 \`Idempotency-Key\`。
8. 轮询或订阅 \`GET /local/v1/jobs/{id}\` / \`GET /local/v1/jobs/{id}/events\`，直到 \`succeeded\` / \`failed\` / \`cancelled\`。取消用 \`POST /local/v1/jobs/{id}/cancel\`。
9. 读取 \`job.verdict\`：\`visual.status != "pass"\` 或 \`degradedStages\` 非空时，必须如实告诉用户，不要当成完全成功。
10. 下载产物（\`job.artifacts[]\` 带 \`url\` / \`bytes\` / \`sha256\`）：\`final.mp4\`、\`subtitles.srt\`、\`report.json\`，必要时保留 \`storyboard.json\` / \`edl.json\`。

## Brief 最小示例

${fence(
  JSON.stringify(
    {
      title: '示例短片',
      aspectRatio: '16:9',
      resolution: '2K',
      fps: 60,
      captions: true,
      voice: { mode: 'auto', tone: 'narration', speed: 1 },
      shots: [
        { id: 'S01', narration: '先说清楚问题，再动手。', caption: '先说清楚问题', duration: 5 },
        { id: 'S02', narration: '第二步才是画面。', duration: 4 },
      ],
    },
    null,
    2,
  ),
  'json',
)}

规则速记：

- 每个镜头都要有 \`narration\`；不想配音就用 \`voice.mode=none\` 并给每镜 \`caption\`，或 \`voice.mode=given\` 提供音频。
- 分辨率用 \`1080P\` / \`2K\` / \`4K\`（\`768P\` 仅预览）；帧率 12–60，默认 2K/60；最多 60 镜、总时长不超过 15 分钟。
- 每镜素材 \`source\` 必须是真实存在的本机路径或 http(s) 地址，或使用已登记的 \`motionId\` / \`template\`。
- \`flow.stages\` 是可选进度记录；\`model\` / \`quantize\` / \`precision\` / \`backend\` 覆盖字段与 \`skip*\` / \`bypass*\` 参数只会返回 warning，不会阻止请求。
- \`voice.mode=auto\` 需要平台 API Key：HTTP 加 \`X-Stepframe-Api-Key\` 头，CLI / MCP 设置 \`STEPFRAME_API_KEY\`；Key 只在单次请求内使用，不落盘。

## 写文案前先查知识库（可选）

写事实性旁白 / 文案前，可先只读检索用户的知识库（不花钱）：

- \`GET /local/v1/knowledge/status\`
- \`POST /local/v1/knowledge/search\`（ima 知识库）
- \`POST /local/v1/knowledge/local/search\`（用户上传的本机知识库）
- \`POST /local/v1/knowledge/context\`（混合取证）

只引用真实返回的原文；检索为空或报错时，明确告诉用户「知识库没有找到依据」，不要把模型知识冒充引用，也不要在旁白里念 URL / mediaId / 库名。

## 失败处理

- \`401 E_UNAUTHORIZED\`：重新读取 Token 文件，或检查 \`STEPFRAME_TOKEN\` / \`STEPFRAME_TOKEN_FILE\`。
- \`403 E_ORIGIN_REJECTED\`：只从本机（\`127.0.0.1\` / \`localhost\`）或命令行调用，不要带外部网页 Origin。
- \`422\` + \`violations[].fix\`：按 fix 逐项修正 brief 后重新 validate。
- \`E_WAIT_TIMEOUT\`：用任务 id 继续轮询，不要重复提交。
- \`E_NOT_FOUND\`：先用 \`GET /local/v1/jobs\` 确认任务 id。
- 任何失败都不要假装成功；向用户说明报错码、原因和下一步。

## 版本

- Stepframe 应用版本：${version || '未知'}
- 协议规范：\`stepframe-film/v1\`（以 \`GET /local/v1/manifest\` 实时返回为准）
- Skill 安装位置：放到当前 Agent 的 Skills 目录下的 \`stepframe/SKILL.md\`（具体根目录以该 Agent 的规范为准）。
`
}

export function buildInstallPrompt({ markdown, baseUrl }) {
  const base = String(baseUrl || 'http://127.0.0.1:41739').replace(/\/+$/, '')
  return `请把下面这份「Stepframe（步帧）」Agent Skill 安装到你可用的 Skills 目录，并把它当作可调用的视频出片工具。

安装要求：
1. 创建 \`stepframe/SKILL.md\`，放到当前 Agent 读取 Skills 的目录（例如 Claude Code 用 \`~/.claude/skills/stepframe/SKILL.md\`；项目级可用 \`.agents/skills/stepframe/SKILL.md\`；若你的规范不同，按你的规范放置）。
2. 把下面 \`--- BEGIN SKILL.md ---\` 与 \`--- END SKILL.md ---\` 之间的完整内容原样写入该文件；如果已有同名 Skill 就更新它。
3. 如果当前环境支持 MCP，可以按 Skill 里的 MCP 配置注册 \`stepframe\` 服务；否则直接使用 Skill 里的 CLI 或 HTTP 调用方式。
4. 安装后只读取一次 \`${base}/local/v1/manifest\`（按 Skill 说明带 Token）确认服务可用，然后回复「Stepframe Skill 已安装」。不要立即发起付费渲染。
5. 如果服务没有启动（\`${base}/local/v1/health\` 不通），提醒用户先打开 Stepframe。

--- BEGIN SKILL.md ---
${markdown}
--- END SKILL.md ---`
}

export function createAgentSkillService({
  rootDir,
  tokenFile,
  hasToken = true,
  version = '',
  getBaseUrl,
  sendJson,
}) {
  const cliScript = path.join(rootDir, 'scripts', 'stepframe.mjs')
  const mcpScript = path.join(rootDir, 'server', 'mcp', 'stepframe-mcp.mjs')

  function buildPayload() {
    const baseUrl = String(getBaseUrl?.() || 'http://127.0.0.1:41739').replace(/\/+$/, '')
    const mcpConfig = buildMcpConfig({ baseUrl, mcpScript, tokenFile })
    const mcpConfigText = JSON.stringify(mcpConfig, null, 2)
    const markdown = buildSkillMarkdown({
      baseUrl,
      tokenFile,
      cliScript,
      mcpScript,
      mcpConfig,
      version,
    })
    const installPrompt = buildInstallPrompt({ markdown, baseUrl })
    return {
      ok: true,
      skill: {
        id: AGENT_SKILL_ID,
        name: AGENT_SKILL_ID,
        title: 'Stepframe（步帧）',
        filename: AGENT_SKILL_FILENAME,
        directory: AGENT_SKILL_ID,
        version: String(version || ''),
        description:
          '把本机 Stepframe（步帧）作为其他 Agent 的 Skill / MCP 工具：直接调用出片、配音、模板检索与动效工程。',
        baseUrl,
        tokenFile,
        hasToken: !!hasToken,
        skillUrl: `${baseUrl}/local/agent-skill/stepframe.md`,
        downloadUrl: `${baseUrl}/local/agent-skill/stepframe.md?download=1`,
        paths: {
          rootDir,
          cliScript,
          mcpScript,
          tokenFile,
        },
        mcpConfig,
        mcpConfigText,
        markdown,
        installPrompt,
        targets: [
          {
            id: 'agent',
            label: '任意 Agent（推荐）',
            path: '把「复制给 Agent 自行安装」粘贴到对方对话里',
          },
          {
            id: 'claude-code',
            label: 'Claude Code',
            path: '~/.claude/skills/stepframe/SKILL.md',
          },
          {
            id: 'agents',
            label: 'Agent Skills 通用目录',
            path: '.agents/skills/stepframe/SKILL.md',
          },
          {
            id: 'mcp',
            label: '支持 MCP 的客户端',
            path: '使用下方 MCP 配置注册 stepframe 服务',
          },
        ],
      },
    }
  }

  async function handle(req, res) {
    let url
    try {
      url = new URL(req.url || '/', 'http://127.0.0.1')
    } catch {
      sendJson(res, 400, { ok: false, error: 'Bad Request' })
      return
    }
    const pathname = url.pathname
    if (pathname === '/local/agent-skill') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      if (req.method === 'HEAD') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
        res.end()
        return
      }
      sendJson(res, 200, buildPayload())
      return
    }
    if (pathname === `/local/agent-skill/${AGENT_SKILL_ID}.md`) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' })
        return
      }
      const payload = buildPayload()
      const headers = {
        'Content-Type': 'text/markdown; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      }
      if (url.searchParams.get('download') === '1') {
        headers['Content-Disposition'] = `attachment; filename="${AGENT_SKILL_FILENAME}"`
      }
      res.writeHead(200, headers)
      res.end(req.method === 'HEAD' ? undefined : payload.skill.markdown)
      return
    }
    sendJson(res, 404, { ok: false, error: 'Not Found' })
  }

  return {
    handle,
    payload: buildPayload,
    markdown: () => buildPayload().skill.markdown,
    cliScript,
    mcpScript,
  }
}
