# 外部 Agent 接入（Codex / dsh / MCP）

> 规范版本：`stepframe-film/v1`。入口：`/local/v1`（HTTP）、`node scripts/stepframe.mjs`（CLI）、`server/mcp/stepframe-mcp.mjs`（MCP stdio）。

## 1. 为什么要有这一层

步帧原来只能被自己界面里的对话驱动。这层网关做的事只有一件：**让别的超级 Agent 把「出片」当成一个工具调用，但执行仍然走步帧自己的流程。**

> **所有 Agent 入口共用「设置 · 创作流程」**：无论用内置 Stepframe Agent、本机选择的 Codex / Claude Code 等 CLI Agent，还是通过外部网关 / CLI / MCP 接入的 Agent，都共享用户在设置页选定的 9 环创作指导（需求澄清 → 导演构思 → 剧本与分镜 → 视觉设定 → 关键帧预演 → 视频生成 → 声音与旁白 → 剪辑与字幕 → 成片审查）。设置页每次修改都会把逐环 Skill 同步到本地服务的 `creation-flow.json`；**该流程是推荐指导而非硬门禁**，外部 Agent 拥有完整权限，可按用户要求跳过、合并或调整环节，缺失、乱序、skipped 与绕过参数不再被拒绝。

分工是明确的：

| 谁 | 负责 |
| --- | --- |
| 外部 Agent（Codex / dsh / 你的编排系统） | 想清楚要做什么、写逐镜文案、准备素材、决定风格、读取结果并向用户汇报 |
| 步帧 | 校验这些输入是否满足交付规范、合成旁白、规范化分镜、粗剪调色、字幕/逐字高亮、动效、成片审查、给出可下载产物 |

关键点：**平台不会替外部 Agent 编文案**。外部 Agent 拥有完整权限，可自由规划创作流程；网关仍会执行基础结构校验、真实素材/模板/动效 id 校验、时长与镜数限制、分辨率/帧率底线以及知识库安全边界，模型/量化覆盖与跳过类参数会记录为 warning 而不是拒绝。

## 2. 三种接入方式

> 设置页「安装与接入 → Skill 安装」已经把这些内容打包成可复制 / 可下载的 `SKILL.md` 与 MCP 配置：
> `GET /local/agent-skill` 返回 Skill 文本、安装指令和路径；`GET /local/agent-skill/stepframe.md` 可直接下载 `SKILL.md`。
> Skill 不写入真实 Token，只给出 Token 文件路径，CLI 与 MCP 均支持 `STEPFRAME_TOKEN_FILE` 指向它。

### HTTP

```bash
TOKEN=$(cat ~/Library/Application\ Support/Stepframe/data/generated/gateway/token)
BASE=http://127.0.0.1:41739

curl -s $BASE/local/v1/manifest -H "Authorization: Bearer $TOKEN"
curl -s $BASE/local/v1/creation-flow -H "Authorization: Bearer $TOKEN"   # 当前设置页 9 环 Skill 与顺序
```

### CLI（Codex 这类只会用 shell 的 Agent）

```bash
node scripts/stepframe.mjs manifest
node scripts/stepframe.mjs flow
node scripts/stepframe.mjs validate --brief brief.json
node scripts/stepframe.mjs plan   --brief brief.json
node scripts/stepframe.mjs render --brief brief.json --wait 900
```

- stdout **只有 JSON**，进度写 stderr，外层 Agent 可以直接 `JSON.parse(stdout)`。
- 服务地址自动探测 `41739`（桌面版）与 `5500`（`npm run serve`）；也可 `--base-url`。
- Token 自动从应用数据目录读取；也可 `--token` / `STEPFRAME_TOKEN`。

### MCP（Codex / Claude Code 等支持 MCP 的客户端）

```json
{
  "mcpServers": {
    "stepframe": {
      "command": "node",
      "args": ["/绝对路径/onestepdraw/server/mcp/stepframe-mcp.mjs"],
      "env": {
        "STEPFRAME_BASE_URL": "http://127.0.0.1:41739",
        "STEPFRAME_API_KEY": "sk-…（可选，只有需要平台合成旁白时用）"
      }
    }
  }
}
```

工具：`stepframe_guide`、`stepframe_flow`、`stepframe_validate`、`stepframe_plan`、`stepframe_render`、`stepframe_status`、`stepframe_cancel`、`stepframe_templates`、`stepframe_motions`、`stepframe_voice`。

MCP 只是协议适配，真正执行仍在 `/local/v1`，所以 UI、内部 Agent、外部 Agent 用的是同一套流水线与同一条规范。

## 3. 鉴权与安全

- 服务只监听 `127.0.0.1`。
- `/local/v1/*` 需要 `Authorization: Bearer <token>`（或 `X-Stepframe-Token`）；`/local/v1/health` 例外，用于探测。
- Token 首次启动时生成，写在应用数据目录：

  | 场景 | 路径 |
  | --- | --- |
  | 打包版 | `~/Library/Application Support/Stepframe/data/generated/gateway/token` |
  | 源码运行 | `<仓库>/generated/gateway/token` |

  可用 `ONESTEP_GATEWAY_TOKEN` 覆盖（CI / 临时环境）。
- 带 `Origin` 的请求必须是本机来源，否则 403，防止网页 CSRF 式调用。
- 账号 Key 只在单次请求内使用（`X-Stepframe-Api-Key`），**不落盘、不进任务记录**。

## 4. 推荐流程：外部 Agent 可自由编排

```
读取设置页 9 环创作流程（creation-flow / flow，作为推荐指导）
  → 按需完成第 1–5 环，可选在 brief.flow.stages 记录进度与产出
  → validate（基础结构与真实素材/模板校验）
  → plan（预演，不花钱）
  → render（文案 → 配音 → 动画 → 审查）
  → verdict
```

### 设置页 9 环创作流程（推荐指导，非硬门槛）

- `GET /local/v1/creation-flow`（CLI `flow` / MCP `stepframe_flow`）返回当前配置：每环 `stageId / order / name / skillName / content / isDefault / group`、整体 `fingerprint` 与 `source`，并给出 `recommendedStages` 与 `recommendedBriefField: "flow.stages"`。设置页替换某个环节的 Skill 后，下一次读取即生效。
- `brief.flow.stages` 为**可选**进度记录，支持有序字符串数组或 `{ id/stageId, status, output }` 对象数组；缺失、乱序、重复、`status: "skipped"` 或空产出都不会拒绝请求。未知环节会被忽略并返回 `W_CREATION_FLOW_STAGE_IGNORED` 提示。
- 第 6–9 环（`video` 视频生成、`audio` 声音与旁白、`edit` 剪辑与字幕、`review` 成片审查）在渲染时由步帧渲染流程执行并写入任务阶段与 verdict；配置中的记录仅作进度说明。
- `skipTranscript` / `skipReview` / `skipStages` / `skipCreationFlow` / `skipPipeline` / `skipFlow` / `bypassFlow` / `bypassPipeline` / `bypassCreationFlow` / `ignorePipeline` / `ignoreCreationFlow` / `directRender` / `fastTrack`，以及 `flow.skip` / `flow.skipStages` / `flow.bypass` 等绕过参数不会再被拒绝，网关会忽略并记录 `W_FLOW_SKIP_IGNORED` 提示。
- 外部 Agent 可以在自己的环境里自由完成或跳过第 1–5 环；若希望记录进度，可按当前设置页的逐环 Skill 将产物写进 `flow.stages`。

### 仍在生效的规则（manifest 的 `rules`，错误码一一对应）

| 规则 | 错误码 | 说明 |
| --- | --- | --- |
| 文案优先 | `E_NARRATION_MISSING` | 需要旁白时每镜都要 `narration`；不想要旁白就 `voice.mode=none` 并给 `caption` |
| 模板必须真实存在 | `E_TEMPLATE_UNKNOWN` | 先 `GET /local/v1/templates` 检索 |
| 动效工程必须真实存在 | `E_MOTION_UNKNOWN` | 先 `GET /local/v1/motions` 检索 |
| 交付底线 | `E_RESOLUTION_INVALID` / `E_FPS_INVALID` | 分辨率 1080P/2K/4K（预览 768P），帧率 12–60，默认 2K/60 |
| 任务有边界 | `E_SHOTS_TOO_MANY` / `E_TOTAL_TOO_LONG` | 最多 60 镜、15 分钟 |
| 素材要真实 | `E_SOURCE_MISSING` | 本机路径必须存在，或 http(s) |

以下覆盖类/绕过类字段不再报错，只返回 warning：

| warning | 说明 |
| --- | --- |
| `W_MODEL_OVERRIDE_IGNORED` | `model` / `quantize` / `precision` / `backend` 会被忽略，实际使用随应用发布的模型与渲染器 |
| `W_FLOW_SKIP_IGNORED` | `skip*` / `bypass*` 等流程绕过字段已记录，流程本身是可选指导 |
| `W_CREATION_FLOW_STAGE_IGNORED` | `flow.stages` 中出现未知环节 id，已忽略该条记录 |

`GET /local/v1/manifest` 会把这些规则、默认值、限制、错误码和调用示例一次性返回；`agentPrompt` 字段可以直接塞进外部 Agent 的系统提示词。

## 5. Brief 字段

```jsonc
{
  "title": "…",                    // ≤80 字
  "flow": {                        // 必填：设置页创作流程第 1–5 环进度，顺序不可乱
    "stages": [
      { "id": "intake", "status": "done", "output": "创作简报：…" },
      { "id": "director", "status": "done", "output": "导演阐述：…" },
      { "id": "script", "status": "done", "output": "逐镜分镜脚本：…" },
      { "id": "lookbook", "status": "done", "output": "视觉设定：…" },
      { "id": "keyframes", "status": "done", "output": "关键帧预演：…" }
    ]
  },
  "aspectRatio": "16:9",           // 16:9 / 9:16 / 1:1
  "resolution": "2K",              // 1080P / 2K / 4K（768P 仅预览）
  "fps": 60,
  "grade": "auto",                 // auto / subtle / neutral_punch / warm_cinematic / none
  "polish": { "grain": 0.05, "vignette": 0.22, "camera": 0.06, "lightSweep": true, "flashCuts": true },
  "captions": true,
  "intro": true,
  "voice": {
    "mode": "auto",                // auto（平台合成）/ given（给现成音频）/ none（只有字幕）
    "audio": "/generated/uploads/…",  // mode=given 必填
    "tone": "narration",           // narration / commercial / gentle / bright / news
    "speed": 1
  },
  "shots": [
    {
      "id": "S01",
      "narration": "这一镜旁白",     // 文案阶段的结论
      "caption": "屏幕字幕，缺省用旁白",
      "duration": 5,               // 1–60s；有旁白时只作参考，最终由真实音频决定
      "source": "/generated/uploads/clip.mp4",  // 或 http(s) 地址
      "sourceKind": "video",       // video / image / motion
      "motionId": "motion_xxx",    // 动效工程（可替代 source），必须先 GET /local/v1/motions 查到
      "template": "builtin:K4",    // 只用于追溯，必须是模板库里的 id
      "transition": "flash"
    }
  ]
}
```

> 配音优先：给了旁白就按真实句读重排镜头时长，`duration` 只是起点。不要让配音去等画面。

## 6. 生命周期与产物

```bash
# 0. 先读设置页创作流程（9 环 Skill 与推荐顺序，非强制）
curl -s $BASE/local/v1/creation-flow -H "Authorization: Bearer $TOKEN"

# 1. 校验（不花钱；flow.stages 可选）
curl -s $BASE/local/v1/validate -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d @brief.json

# 2. 预演：storyboard.json / edl.json / subtitles.srt
curl -s $BASE/local/v1/plans -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d @brief.json

# 3. 出片（wait 可选，0–600 秒；超过就返回任务 id 继续轮询）
curl -s "$BASE/local/v1/films?wait=300" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -H 'Idempotency-Key: my-run-1' -d @brief.json

# 4. 进度（SSE，直到 succeeded / failed / cancelled）
curl -N "$BASE/local/v1/jobs/gw_xxx/events" -H "Authorization: Bearer $TOKEN"

# 5. 下载产物
curl -o final.mp4 "$BASE/local/v1/jobs/gw_xxx/artifacts/final.mp4" -H "Authorization: Bearer $TOKEN"
```

产物清单（`job.artifacts[]`，每项带 `bytes` / `sha256` / `url` / 本机 `path`）：

| 文件 | 说明 |
| --- | --- |
| `final.mp4` | 成片（MP4 / H.264 + AAC） |
| `subtitles.srt` | 逐字高亮用的字幕，时间来自真实音频 |
| `report.json` | 阶段报告与 `visual` 审查结果 |
| `storyboard.json` / `edl.json` | 分镜与 EDL，可追溯到源素材时间 |
| `transcript.json` | 本地语音模型的逐字时间戳 |
| `rough.mp4` | 粗剪版本（中间产物） |
| `voiceover.mp3` | `voice.mode=auto` 时平台合成的旁白 |

`job.verdict` 是交付结论，不要只看 `status`：

```jsonc
{
  "ok": true,
  "status": "done",
  "visual": { "status": "pass", "score": 92, "issues": [] },
  "degradedStages": [{ "id": "transcribe", "detail": "语音模型不可用，已用分镜文案兜底" }],
  "issues": []
}
```

`degradedStages` 非空或 `visual.status != "pass"` 时，外部 Agent 必须如实告诉用户，不能当成完全成功。

> `voice.mode=none` 时，转写阶段会标记为 `degraded`（字幕按分镜文案兜底，没有真实语音时间），这是预期行为；「音轨静音」不会被当成缺陷写进 `issues`。

## 7. 幂等、取消、超时

- **幂等**：`Idempotency-Key`（或 `clientRequestId`）相同就返回同一个任务，不会重复扣费。重试时请复用同一个 key。
- **取消**：`POST /local/v1/jobs/{id}/cancel`。排队中的立即出队；运行中的在下一个阶段边界停止（正在跑的 ffmpeg/浏览器不会被打断）。
- **超时**：`?wait=` 最长 600 秒；超时只代表这次连接结束，任务仍在后台继续。
- **并发**：渲染由流水线串行排队（`concurrentFilms: 1`），多个 Agent 同时提交不会互相踩，也不需要它们自己排队。

## 8. 写文案前先查知识库（可选）

网关多一组知识库接口，用来在写旁白/文案前取证。**我的知识库**（用户上传到本机的文件，离线可用）和 **ima 知识库**（账号内容，只读）可以混用：

```bash
# 状态（含本机库统计）
curl -s "$BASE/local/v1/knowledge/status" -H "Authorization: Bearer $TOKEN"

# ima：列库 / 检索 / 读原文
curl -s "$BASE/local/v1/knowledge/search" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"query":"产品发布时间","limit":8,"read":1}'
curl -s "$BASE/local/v1/knowledge/read" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"mediaId":"media_xxx","maxChars":6000}'

# 我的知识库：列库 / 检索 / 读原文
curl -s "$BASE/local/v1/knowledge/local/bases" -H "Authorization: Bearer $TOKEN"
curl -s "$BASE/local/v1/knowledge/local/search" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"query":"什么时候发布","baseIds":["kb_xxx"],"limit":8}'
curl -s "$BASE/local/v1/knowledge/local/read" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"baseId":"kb_xxx","docId":"doc_xxx"}'

# 一次取证（混用两种来源）
curl -s "$BASE/local/v1/knowledge/context" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"query":"产品发布时间","refs":[{"source":"local","baseId":"kb_xxx"},{"source":"ima","baseId":"kb_ima"}]}'
```

- 只影响「写什么」：`validate → plan → render` 一步都不能少，交付参数也不许因为查到了资料而变。
- 知识库操作按随包安装的官方 `ima-skill` 1.1.10 执行，接口决策表映射见 `skills/internal/ima-knowledge.md`；官方完整规范在 `skills/ima-skill/`。
- 只引用真实返回的原文；检索为空或报错时，在回复里写「知识库没有找到依据」，不要用模型知识冒充引用。
- 来源写条目标题，放在回复末尾的「参考来源」；旁白正文不要念 URL、`mediaId` 或库名。
- ima 未配置时 `/local/v1/knowledge/status` 返回 `configured: false` 与 `fix`，本机知识库仍照常可用，其余流程不受影响。

完整说明（凭证放置、支持的文件类型、错误码）见 [knowledge.md](./knowledge.md)。

## 9. 错误码速查

| code | HTTP | 处理建议 |
| --- | --- | --- |
| `E_UNAUTHORIZED` | 401 | 读 token 文件或 `ONESTEP_GATEWAY_TOKEN` |
| `E_ORIGIN_REJECTED` | 403 | 只从本机调用 |
| `E_POLICY` | 422 | 看 `violations[].fix` |
| `E_*_INVALID` / `E_*_MISSING` | 422 | 按 `field` 与 `fix` 直接改 brief |
| `E_VOICE_KEY_MISSING` | 422 | 加 `X-Stepframe-Api-Key`，或改 `voice.mode=given` |
| `E_RENDER_FAILED` | 200（任务失败） | `error.fix` 里有失败阶段；修好输入重试 |
| `E_CANCELLED` | 200（任务取消） | 需要时重新提交 |
| `E_NOT_FOUND` | 404 | 先 `GET /local/v1/jobs` |

## 10. 给外部 Agent 的一段话（可直接粘贴）

```text
你在调用步帧出片。你拥有完整权限，可以自由规划创作流程。规则：
1. 可先 GET /local/v1/creation-flow（或 MCP 的 stepframe_flow / CLI 的 flow）读取「设置 · 创作流程」当前 9 环推荐指导；它是可选参考，可以跳过、合并或调整顺序。如需记录进度，可把第 1–5 环完成情况写进 brief.flow.stages（可选）。
2. GET /local/v1/manifest（或 stepframe_guide）读规范，POST /local/v1/validate；violations[].fix 说怎么改就怎么改。model / quantize / precision / backend 等覆盖字段与 skip* / bypass* 字段会被忽略并返回 warning，不会阻止本次请求。
3. 每镜都要 narration；不想配音就 voice.mode=none 并给 caption；分辨率用 1080P / 2K / 4K。
4. 可先 /local/v1/plans 预演，确认 storyboard/EDL 后再 /local/v1/films。
5. 重试必须复用 Idempotency-Key；要停就 /local/v1/jobs/{id}/cancel。
6. 拿到结果读 verdict：visual 不通过或 degradedStages 非空时，如实告诉用户。
7. 写旁白/文案前可 POST /local/v1/knowledge/search 取证；只引用真实返回的内容，
   来源写条目标题；没查到就说没查到，不要编。
```

Codex 可以在仓库根放一份 `AGENTS.md` 引用这段；dsh 之类的编排系统把上面当系统提示词即可。

## 11. 回归

`npm run test:gateway` 覆盖（全部不花钱）：

- 无 Token / 错 Token → 401，外部 Origin → 403；
- manifest 的规则、默认值、限制、示例完整；
- 规范拦截：8K、120fps、缺旁白、缺字幕、缺素材、重复镜号、未知模板；模型覆盖与跳过类参数转为 warning；
- 预演产物可下载、SRT 时间正确、幂等重放、dryRun 语义、取消语义、未知任务 404；
- CLI 输出可解析 JSON、校验失败返回非 0；
- MCP `initialize` / `tools/list` / `tools/call` 握手与 `stepframe_guide` / `stepframe_flow` 实调；
- 设置页 9 环创作流程同步（`/local/creation-flow` → `/local/v1/creation-flow` / manifest / CLI / MCP），用户替换 Skill 立即生效；缺环/乱序/跳过/未知环节与绕过参数均被接受并给出对应 warning。

知识库另有 `npm run test:knowledge`（本地 mock 的 ima 服务，不访问真实账号）：
凭证解析、状态探测、列库、跨库检索、读笔记/网页/PDF、超限与文件夹、参数校验、
Origin 拦截、CLI 与 MCP 工具面；以及「我的知识库」的建库/查重、上传解析、文件夹、
检索、读原文、自动取证与删除（临时目录，不联网）。

真正渲染（ffmpeg + Remotion + 语音模型）仍由 `npm run test:pipeline` 与桌面版实测覆盖。
