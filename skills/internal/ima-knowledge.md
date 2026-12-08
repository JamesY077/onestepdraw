---
name: 知识库取证
description: 写旁白、事实性文案或需要引用资料时，先查用户选中的「我的知识库」或 ima 知识库，只引用真实返回的原文；上传、整理、检索与冲突处理按 ima-skill 1.1.10 的决策表执行。
license: 官方 ima Skill 1.1.10（随包安装，见 skills/ima-skill/）
source: https://app-dl.ima.qq.com/skills/ima-skills-1.1.10.zip
---

# 知识库取证

## 何时使用

- 用户在输入框选中了知识库，或明确说「查一下知识库 / 按资料写 / 别编」。
- 要写旁白、产品介绍、机构与人物背景、数据、时间线等事实性文案。
- 要列出有哪些库、读某份资料的原文，或判断两份资料是否冲突。

不适用：纯创意命名、主观风格描述、与事实无关的聊天。知识库只影响文案与事实，不改变「文案 → 配音 → 动画」流程，也不改分辨率、帧率、模板或交付参数。

## 两个来源

| 来源 | 内容 | 取用方式 |
| --- | --- | --- |
| 我的知识库 | 用户上传到本机的 PDF / Office / Markdown / TXT 等，离线可用 | 本机 `generated/knowledge/local/`，BM25 检索 |
| ima 知识库 | 用户自己 ima 账号里的知识库与文件，只读 | 官方 OpenAPI，凭证只发往 `ima.qq.com` |

用户没有选中库时，不要自己猜一个库；先问或先列库。选中库的原文会随本轮上下文给出，优先使用，不要重复检索同一问题。

## 接口决策表（步帧 HTTP 封装）

平台的 HTTP 端点是官方 ima-skill 的封装，调用时按同一套决策规则选择：

| 意图 | 平台端点 | 对应官方接口 |
| --- | --- | --- |
| 看有哪些 ima 库 / 按名字找库 | `GET /local/knowledge/bases?query=` | `search_knowledge_base` |
| 在 ima 里检索事实 | `POST /local/knowledge/search` `{query, baseId?, limit, read}` | `search_knowledge` + `get_media_info` |
| 读 ima 条目原文 | `POST /local/knowledge/read` `{mediaId, maxChars}` | `get_media_info` |
| 看有哪些本机库 | `GET /local/knowledge/local/bases` | 本机自有 |
| 在本机资料里检索 | `POST /local/knowledge/local/search` `{query, baseIds?, limit}` | 本机自有（BM25） |
| 读本机资料原文 | `POST /local/knowledge/local/read` `{baseId, docId, maxChars}` | 本机自有 |
| 看连接状态与统计 | `GET /local/knowledge/status` | — |

- 限定检索范围：ima 传 `baseId`，本机传 `baseIds`；不传则查全部已选/可用库。
- 检索词写要查的事实（「发布时间」「客户名称」「票价」），不要塞整段脚本。
- 需要更完整的原文再读，不要一上来把整个库读完。
- 官方 skill 的 notes 写入（`import_doc` / `append_doc`）与知识库上传（`create_media` → COS → `add_knowledge`）目前未在平台开放；用户要求写入时说明当前只能只读引用，不要假装已写入。
- 完整官方规范见 `skills/ima-skill/SKILL.md` 与 `skills/ima-skill/knowledge-base/SKILL.md`；脚本在 `skills/ima-skill/knowledge-base/scripts/`。

## 工作步骤

1. 确认范围：用户选中了哪些库；问题属于事实核查还是纯创作。
2. 选来源：用户资料优先本机；需要 ima 账号内容时再查 ima。
3. 检索：一次查清关键事实，命中不足再换关键词，最多补查两次。
4. 读原文：只对将要引用的条目读全文，记录标题与关键句。
5. 写文案：先给结论与事实，再写旁白；引用放回复末尾的「参考来源」，正文不念 URL、mediaId、库名或编号。
6. 冲突处理：列出冲突，优先日期更新的一条；不要自己折中编数。
7. 失败处理：未连接、报错或没有命中，明确写「知识库里没有找到依据」，按已有信息写，不阻塞出片。

## 输出格式

```text
（正文与旁白）

参考来源
- 《资料标题》· 我的知识库 / ima 知识库
```

检索为空时：

```text
知识库里没有找到「XXX」的依据，以下按已有信息写，未引用资料。
```

## 检查清单

- [ ] 引用只来自真实返回的原文，没有用模型知识冒充？
- [ ] 来源放在末尾，旁白正文没有 URL、ID、库名？
- [ ] 选中库已自动取证，没有重复检索同一问题？
- [ ] 没有因为查资料跳过文案 → 配音 → 动画，或改动交付参数？
- [ ] 冲突已列出并说明取舍，没有编造折中值？
- [ ] 未连接 / 空结果已明确说明，任务仍继续？

## 反例与边界

- ❌ 检索为空却写「根据知识库……」——这是编造引用。
- ❌ 把 `mediaId`、`docId`、库名念进旁白——观众听不懂。
- ❌ 为了「更准确」自动改写用户原文里的数字或结论——先指出冲突，再让用户决定。
- ❌ 用户没选库时随便挑一个库检索并当成用户资料——先问或先列库。
- ❌ 把知识库当成生成工具，直接跳过配音和动画——知识库只提供事实依据。
