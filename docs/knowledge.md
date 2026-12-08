# 知识库（我的知识库 + ima）

写旁白、事实性文案之前，先查一遍知识库。它解决的是「模型凭印象编事实」：
把客户名、发布时间、参数、机构背景这些容易被写错的点，变成一次可核对、可标注来源的检索。

步帧有两种来源，可以同时引用：

| 来源 | 内容 | 联网 | 写入 |
|---|---|---|---|
| **我的知识库** | 自己上传的 PDF / Word / PPT / Excel / Markdown / TXT 等 | 不需要 | 平台内建库、传文件、分组 |
| **ima 知识库** | ima 账号里的笔记、网页、知识库 | 需要 | 只读，写入请在 ima 客户端做 |

这条链路只服务写作参考：

```
选择知识库 → 自动检索原文 → 写旁白 / 文案 → 配音 → 动画 → 审查
```

知识库内容不能跳过后面的任何一步，也不能用来改分辨率、帧率、模板或交付参数。
检索为空、没网、ima 未连接时，照常按已有信息写，只是要在回复里说明「没有找到依据」。

## 0. 官方 ima Skill（随包安装）

官方 `ima-skills-1.1.10.zip` 已原样安装到 `skills/ima-skill/`，包含 notes 与 knowledge-base
两个模块、接口文档和上传/预检脚本，不裁剪，方便核对与升级。

平台不再维护另一套知识库提示词：对话 Agent 与外部 Agent 都按
`skills/internal/ima-knowledge.md` 执行，它是官方接口决策表在步帧 HTTP 端点上的映射。
这套 Skill 是内置能力，不出现在 Skill 专区，也不需要用户手动启用。

- 完整规范：`skills/ima-skill/SKILL.md`
- 知识库模块：`skills/ima-skill/knowledge-base/SKILL.md`
- 内置适配层：`skills/internal/ima-knowledge.md`（不出现在 Skill 专区，也不给用户展示）

> 官方 notes 写入（新建/追加笔记）与知识库上传尚未在平台开放；当前只做只读引用，
> 避免误改用户资料。需要写入时先让用户在 ima 客户端完成。

## 1. 在对话里引用

输入框底部有一本「书」的图标（模板库右边），点开就是知识库面板：

- **我的知识库**：新建库 → 点「上传」选文件 → 勾选要引用的库。
- **ima 知识库**：填入 Client ID / API Key 连接 → 勾选账号里的库。

勾选后会在输入框上方出现「知识库」标签，可以多选，最多 6 个。选中的库会长期挂在输入框上，
方便连续改稿；不想用时点标签上的 × 或面板里的「清空」。

发送后，服务端会按本轮问题自动检索选中的库，把命中的原文作为「事实依据」交给模型，
并在回复下方标注命中的资料标题。检索只发生一次，重试或重新生成会复用同一份原文。

> 知识库是给「写文案」用的，不会让外部内容绕过「文案 → 配音 → 动画」。

## 2. 我的知识库

### 2.1 存在哪里

全部在本机数据目录下，离线可用：

```
generated/knowledge/local/
  index.json                    知识库清单（名称 / 描述 / 时间）
  <kb_id>/folders.json          文件夹树（parentId 构成层级）
  <kb_id>/docs/<doc_id>.json    解析后的正文 + 检索分块
  <kb_id>/files/<doc_id>/原件   原文件留档，可重新下载
```

桌面版根目录在 `~/Library/Application Support/Stepframe/data/generated/knowledge/local/`；
源码运行在仓库的 `generated/knowledge/local/`。

### 2.2 上传与解析

面板里点某个库的「上传」，可以多选文件。支持：

| 类型 | 处理方式 |
|---|---|
| PDF | 本地解析前 40 页（`pdfjs-dist`） |
| Word / PPT / Excel | 解包后抽取正文，表格保留可读文本 |
| txt / md / csv / json / html / 字幕 | 直接读文本 |

单文件上限 40MB，单个知识库最多 500 份资料。扫描件（没有文字层）会提示改用带文字层的 PDF
或先整理成 TXT / Markdown。

导入时正文会被切成 700 字左右、带重叠的片段，检索用 BM25 + 中文二元切分，
同一份资料最多贡献 3 段结果，避免一本书占满上下文。

### 2.3 目录与维护

- 新建知识库：面板顶部输入名字 → 创建。
- 新建文件夹：通过 `/local/knowledge/local/folders`（界面按库展示资料与分组）。
- 删除文件夹不会连带删资料，里面的文档会回到上一层。
- 删除知识库会同时删除它的正文索引与原件目录，**不可恢复**，删除前请确认。

## 3. ima 知识库

### 3.1 拿凭证（一次性）

1. 打开本机 **ima 客户端**。
2. 进入 <https://ima.qq.com/agent-interface>，点「获取 API Key」。
3. 复制 **Client ID** 与 **API Key**（API Key 只展示一次；丢了要先删除再重新获取）。

在知识库面板的「ima 知识库」页填入两个值 → 连接。面板里的「打开 ima 获取 API Key ↗」
是可点击的超链接，会直接在系统浏览器打开获取页。连接时会先真实请求一次列库接口，
通过后才写入本机，权限收紧为 `600`；Key 只在服务端单次请求内使用，不落项目、不回传前端。

> ima 官方目前没有面向第三方的网页 OAuth 授权，所以多用户场景下每个用户都在自己的机器上
> 用自己的 ima 凭证连接。没有 Key 时，ima 页会直接给出获取入口。

### 3.2 凭证查找顺序

| 优先级 | 位置 | 说明 |
|---|---|---|
| 1 | 环境变量 `IMA_OPENAPI_CLIENTID` / `IMA_OPENAPI_APIKEY` | 临时验证、CI 用 |
| 2 | 面板连接后写入的数据目录 `generated/knowledge/ima.json` | 桌面版在 `~/Library/Application Support/Stepframe/data/generated/knowledge/ima.json` |
| 3 | `~/.config/ima/client_id` + `~/.config/ima/api_key` | 社区通用位置 |
| 4 | `~/.stepframe/knowledge/ima.json` | 备用位置 |

也可以在面板外手工放 `ima.json`：

```json
{
  "clientId": "你的 Client ID",
  "apiKey": "你的 API Key"
}
```

检查连通：

```bash
node scripts/stepframe.mjs knowledge status
```

返回 `"configured": true` 且 `"reachable": true` 就通了。

### 3.3 能读什么

| 类型 | 处理方式 |
|---|---|
| 笔记 | ima 笔记接口直接返回纯文本 |
| 网页 / 公众号文章 | 下载后去掉脚本与标签 |
| PDF | 本地解析前 40 页 |
| Word / PPT / Excel | 解包后抽取正文 |

单条原文上限 12MB、默认返回 6000 字（最多 20000），超出会截断并标注总字数。

## 4. CLI / HTTP / MCP

### 4.1 CLI

> 命令行方式依赖仓库里的 `scripts/stepframe.mjs`，在仓库目录或 `npm run dev` 环境里用。
> 打包版 App 请用 4.2 的 HTTP / MCP，或在对话里让模型直接调工具。

```bash
# ima
node scripts/stepframe.mjs knowledge status
node scripts/stepframe.mjs knowledge bases [--query 品牌]
node scripts/stepframe.mjs knowledge search --query "产品发布时间" [--read 1] [--base kb_xxx]
node scripts/stepframe.mjs knowledge read --media media_xxx [--chars 6000]

# 我的知识库
node scripts/stepframe.mjs knowledge local-bases
node scripts/stepframe.mjs knowledge local-search --query "续航" [--base kb_xxx]
node scripts/stepframe.mjs knowledge local-read --base kb_xxx --doc doc_xxx
```

stdout 只有 JSON，方便外层 Agent 解析；失败时 `ok: false` 且带 `error.fix`。

### 4.2 HTTP

需要网关 Bearer Token，见 [external-agents.md](./external-agents.md)：

```bash
# 状态（含本机库统计）
curl -s http://127.0.0.1:41739/local/v1/knowledge/status \
  -H "Authorization: Bearer $STEPFRAME_TOKEN"

# ima：列库 / 检索 / 读原文
curl -s http://127.0.0.1:41739/local/v1/knowledge/bases \
  -H "Authorization: Bearer $STEPFRAME_TOKEN"
curl -s http://127.0.0.1:41739/local/v1/knowledge/search \
  -H "Authorization: Bearer $STEPFRAME_TOKEN" -H 'Content-Type: application/json' \
  -d '{"query":"产品发布时间","limit":8,"read":1}'
curl -s http://127.0.0.1:41739/local/v1/knowledge/read \
  -H "Authorization: Bearer $STEPFRAME_TOKEN" -H 'Content-Type: application/json' \
  -d '{"mediaId":"media_xxx","maxChars":6000}'

# 我的知识库：列库 / 检索 / 读原文
curl -s http://127.0.0.1:41739/local/v1/knowledge/local/bases \
  -H "Authorization: Bearer $STEPFRAME_TOKEN"
curl -s http://127.0.0.1:41739/local/v1/knowledge/local/search \
  -H "Authorization: Bearer $STEPFRAME_TOKEN" -H 'Content-Type: application/json' \
  -d '{"query":"什么时候发布","baseIds":["kb_xxx"],"limit":8}'
curl -s http://127.0.0.1:41739/local/v1/knowledge/local/read \
  -H "Authorization: Bearer $STEPFRAME_TOKEN" -H 'Content-Type: application/json' \
  -d '{"baseId":"kb_xxx","docId":"doc_xxx"}'

# 一次取证（混用两种来源）
curl -s http://127.0.0.1:41739/local/v1/knowledge/context \
  -H "Authorization: Bearer $STEPFRAME_TOKEN" -H 'Content-Type: application/json' \
  -d '{"query":"产品发布时间","refs":[{"source":"local","baseId":"kb_xxx"},{"source":"ima","baseId":"kb_ima"}]}'
```

### 4.3 MCP

工具：`stepframe_knowledge_status`、`stepframe_knowledge_search`、`stepframe_knowledge_read`。
MCP 走的是 ima 检索；本机库用上面的 HTTP 或界面。

应用内界面走同源的 `/local/knowledge/*`（只允许本机 Origin，不占网关队列）。

## 5. 硬规则（写进提示词，也写进文档）

- **先检索再写事实**：客户名、数据、时间、机构、产品参数这类内容，有知识库就先查。
- **只用真实返回的内容**：检索为空、报错、未连接时，明确说「没有找到依据」，禁止用模型知识冒充引用。
- **来源可核对**：回复末尾列「参考来源 = 条目标题」；旁白正文不念 URL、mediaId、库名或编号。
- **冲突要摊开**：多个来源矛盾时列出冲突并优先采用日期更新的一条，不自造折中值。
- **不改变流程**：知识库只影响文案与事实，成片仍必须走 `validate → plan → render`；
  动画模式仍必须走「分镜 → 转写 → 粗剪 → 字幕 → 动效」流水线。
- **ima 只读**：步帧不新建、不导入、不修改 ima 条目；要沉淀内容请在 ima 客户端里做。

## 6. 接口与限制

### 我的知识库

| 用途 | 接口 |
|---|---|
| 列库 / 建库 / 改库 / 删库 | `GET/POST /local/knowledge/local/bases`、`/bases/update`、`/bases/delete` |
| 目录与文档 | `GET /local/knowledge/local/items?baseId=…` |
| 文件夹 | `POST /local/knowledge/local/folders`（create / rename / delete） |
| 导入 | `POST /local/knowledge/local/import`（先用 `/local/upload` 上传原件） |
| 移动 / 删除文档 | `POST /local/knowledge/local/documents`（move / delete） |
| 检索 / 读原文 | `POST /local/knowledge/local/search`、`/local/read` |

### ima

只调用官方 OpenAPI（`POST https://ima.qq.com/openapi/...`，请求头
`ima-openapi-clientid` / `ima-openapi-apikey`）：

| 用途 | 接口 |
|---|---|
| 列库 / 搜库 | `wiki/v1/search_knowledge_base`（`limit` 1–20） |
| 库详情 | `wiki/v1/get_knowledge_base`（1–20 个 id） |
| 库内检索 | `wiki/v1/search_knowledge`（单库、游标分页，本机最多翻 2 页） |
| 取原文信息 | `wiki/v1/get_media_info` |
| 读笔记正文 | `note/v1/get_doc_content` |

- 检索一次默认最多查 5 个库，命中就停；结果缓存 5 分钟。
- 上游超时 15 秒，下载超时 20 秒。
- `IMA_BASE_URL` 可指向自建/镜像地址，默认 `https://ima.qq.com`。

## 7. 排错

| 现象 | 处理 |
|---|---|
| `E_KNOWLEDGE_UNCONFIGURED`（HTTP 409） | 在面板里连接 ima，或按第 3 节放好凭证 |
| `E_KNOWLEDGE_AUTH`（HTTP 401） | Key 失效或复制不全；在 agent-interface 重新生成 |
| `E_KNOWLEDGE_UNREACHABLE` | 网络/代理问题；离线时按已有信息写，不要反复重试 |
| `E_KNOWLEDGE_NO_CONTENT`（HTTP 422） | 可能是文件夹或仍在解析；换一条，或等 ima 解析完成 |
| `E_KNOWLEDGE_UNSUPPORTED`（HTTP 422） | 老式 Office / 特殊 PDF；另存为 PDF 或 TXT 再试 |
| `E_KB_NO_TEXT`（HTTP 422） | 扫描件没有文字层；换带文字层的 PDF 或整理成 Markdown |
| `E_KB_TOO_LARGE`（HTTP 413） | 单文件超过 40MB；拆分或导出成压缩后的 PDF |
| `E_KB_DUPLICATE`（HTTP 409） | 同名知识库已存在；换名字或直接用它 |
| 搜不到 | 换更具体的词；本地库确认资料已解析成功；ima 先 `bases` 确认库名和权限 |

## 8. 回归测试

```bash
npm run test:knowledge
```

用本地 mock 的 ima 服务跑完「配置 → 列库 → 检索 → 读笔记/网页 → 超限 → CLI → MCP」，
再用临时目录跑完「我的知识库：建库 / 查重 / 上传解析 / 文件夹 / 检索 / 读原文 / 自动取证 / 删除」。
全程不访问真实账号、不花钱。
