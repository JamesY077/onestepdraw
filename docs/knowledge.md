# ima 知识库（只读检索）

写旁白、事实性文案之前，先在自己的 [ima](https://ima.qq.com/) 知识库里查一遍。
它解决的是「模型凭印象编事实」：把客户名、发布时间、参数、机构背景这些容易被写错的点，
变成一次可核对、可标注来源的检索。

这条链路是**只读**的，而且只管写作参考：

```
检索 ima 知识库 → 写旁白 / 文案 → 配音 → 动画 → 审查
```

知识库内容不能跳过后面的任何一步，也不能用来改分辨率、帧率、模板或交付参数。
没有配置、没网、检索为空时，照常按已有信息写，只是要在回复里说明「没有找到依据」。

## 1. 拿凭证（一次性）

1. 打开本机 **ima 客户端**。
2. 进入 <https://ima.qq.com/agent-interface>，点「获取 API Key」。
3. 复制 **Client ID** 与 **API Key**（API Key 只展示一次；丢了要先删除再重新获取）。

> 凭证属于个人账号，只在请求头里出现；步帧不会把它写进项目目录、日志或 git。

## 2. 放到本机

按下面的顺序查找，找到第一组就用：

| 优先级 | 位置 | 说明 |
|---|---|---|
| 1 | 环境变量 `IMA_OPENAPI_CLIENTID` / `IMA_OPENAPI_APIKEY` | 临时验证、CI 用 |
| 2 | 步帧数据目录 `generated/knowledge/ima.json` | 桌面版在 `~/Library/Application Support/Stepframe/data/generated/knowledge/ima.json` |
| 3 | `~/.config/ima/client_id` + `~/.config/ima/api_key` | 社区通用位置，其他 ima MCP 工具也读这里 |
| 4 | `~/.stepframe/knowledge/ima.json` | 备用位置 |

`ima.json` 的格式：

```json
{
  "clientId": "你的 Client ID",
  "apiKey": "你的 API Key"
}
```

建议权限收紧：

```bash
mkdir -p ~/.config/ima
printf '%s' '你的 Client ID' > ~/.config/ima/client_id
printf '%s' '你的 API Key'   > ~/.config/ima/api_key
chmod 600 ~/.config/ima/client_id ~/.config/ima/api_key
```

改完重启步帧（桌面版直接退出再打开），再检查一次：

```bash
node scripts/stepframe.mjs knowledge status
```

返回 `"configured": true` 且 `"reachable": true` 就通了。`reachable: false` 是网络或凭证问题，
看 `error.message` 和 `error.fix`。

## 3. 三种用法

### 3.1 对话里（推荐）

创作对话和普通对话都能用 `search_knowledge` / `read_knowledge` 两个原生工具：

- 写旁白、产品介绍、机构/人物/数据描述前，模型先检索；
- 需要更准的原文时再读 1–2 条；
- 来源写在回复末尾的「参考来源」，旁白正文不念 URL、编号或库名。

普通对话只交付文字，不会因为查了知识库就变成生成任务。

### 3.2 CLI（外部 Agent / 脚本）

> 命令行方式依赖仓库里的 `scripts/stepframe.mjs`，在仓库目录或 `npm run dev` 环境里用。
> 只装了打包版 App 时，用第 3.3 节的 HTTP / MCP，或在对话里让模型直接调工具。

```bash
# 是否配置、能否连通、可读几个库
node scripts/stepframe.mjs knowledge status

# 列库 / 按名字找库
node scripts/stepframe.mjs knowledge bases
node scripts/stepframe.mjs knowledge bases --query 品牌

# 检索（默认自动挑库；--read 1 顺带读第一条原文）
node scripts/stepframe.mjs knowledge search --query "产品发布时间" --read 1
node scripts/stepframe.mjs knowledge search --query "客户名称" --base kb_xxx --limit 5

# 读某条原文（mediaId 来自上一步）
node scripts/stepframe.mjs knowledge read --media media_xxx --chars 6000
```

stdout 只有 JSON，方便外层 Agent 直接解析；失败时 `ok: false` 且带 `error.fix`。

### 3.3 HTTP / MCP

HTTP（需要网关 Bearer Token，见 [external-agents.md](./external-agents.md)）：

```bash
curl -s http://127.0.0.1:41739/local/v1/knowledge/status \
  -H "Authorization: Bearer $STEPFRAME_TOKEN"

curl -s http://127.0.0.1:41739/local/v1/knowledge/search \
  -H "Authorization: Bearer $STEPFRAME_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"query":"产品发布时间","limit":8,"read":1}'

curl -s http://127.0.0.1:41739/local/v1/knowledge/read \
  -H "Authorization: Bearer $STEPFRAME_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"mediaId":"media_xxx","maxChars":6000}'
```

MCP 工具：`stepframe_knowledge_status`、`stepframe_knowledge_search`、`stepframe_knowledge_read`。

应用内界面走的是同源的 `/local/knowledge/*`（只允许本机 Origin，不占网关队列）。

## 4. 能读什么

| 类型 | 处理方式 |
|---|---|
| 笔记 | ima 笔记接口直接返回纯文本 |
| 网页 / 公众号文章 | 下载后去掉脚本与标签 |
| PDF | 本地解析前 40 页（`pdfjs-dist`） |
| Word / PPT / Excel | 解包后抽取正文，表格只保留可读文本 |
| txt / md / csv / json | 直接读文本 |

单条原文上限 12MB、默认返回 6000 字（最多 20000），超出会截断并标注总字数。
解析失败会返回 `E_KNOWLEDGE_UNSUPPORTED` 和替代做法，不会拿空内容糊弄。

## 5. 硬规则（写进提示词，也写进文档）

- **先检索再写事实**：客户名、数据、时间、机构、产品参数这类内容，有知识库就先查。
- **只用真实返回的内容**：检索为空、报错、未配置时，明确说「没有找到依据」，禁止用模型知识冒充引用。
- **来源可核对**：回复末尾列「参考来源 = 条目标题」；旁白正文不念 URL、mediaId、库名或编号。
- **冲突要摊开**：多个来源矛盾时列出冲突并优先采用日期更新的一条，不自造折中值。
- **不改变流程**：知识库只影响文案与事实，成片仍必须走 `validate → plan → render`；
  动画模式仍必须走「分镜 → 转写 → 粗剪 → 字幕 → 动效」流水线。
- **不写回知识库**：步帧只读，不新建、不导入、不修改条目；要沉淀内容请在 ima 客户端里做。

## 6. 接口与限制

只调用 ima 官方 OpenAPI（`POST https://ima.qq.com/openapi/...`，请求头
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
| `E_KNOWLEDGE_UNCONFIGURED`（HTTP 409） | 按第 2 节放好 Client ID / API Key，重启步帧 |
| `E_KNOWLEDGE_AUTH`（HTTP 401） | Key 失效或复制不全；在 agent-interface 重新生成 |
| `E_KNOWLEDGE_UNREACHABLE` | 网络/代理问题；离线时按已有信息写，不要反复重试 |
| `E_KNOWLEDGE_NO_CONTENT`（HTTP 422） | 可能是文件夹或仍在解析；换一条，或等 ima 解析完成 |
| `E_KNOWLEDGE_UNSUPPORTED`（HTTP 422） | 老式 Office / 特殊 PDF；在 ima 里另存为笔记或 PDF 再试 |
| 搜不到 | 换更具体的词；先 `bases` 确认库名和权限；ima 支持订阅库，注意查的是哪个库 |

## 8. 回归测试

```bash
npm run test:knowledge
```

用本地 mock 的 ima 服务跑完「配置 → 列库 → 检索 → 读笔记/网页 → 超限 → CLI → MCP」，
不访问真实账号、不花钱。
