---
name: 合成器分镜
description: 用 EffectCraft 的 MCP / CLI 以命令方式搭建时间线、图层与关键帧，渲染预览并导出 Lottie/视频。适用于需要精确图层结构与关键帧、又不想手写整套渲染代码的动态图形镜头。
license: Apache-2.0（上游同时提供 MIT 双许可；内嵌第三方素材按各自许可）
source: https://github.com/storytold/effectcraft
---

# 合成器分镜

## 何时使用

- 镜头需要多层合成：文字、形状、图片、视频、粒子层各走各的关键帧。
- 需要像 AE 一样「按属性加关键帧」，但希望用命令/脚本而不是鼠标完成。
- 需要导出 Lottie 交给前端或移动端复用，或离线渲染成视频。

不适用：单层文字动画、纯 CSS/GSAP 网页动效、已有 HyperFrames 工程能直接表达的镜头。

## 前置

- 安装 EffectCraft 桌面版或 `effectcraft-cli`；需要 MCP 时在客户端配置 EffectCraft MCP。
- 连接检查：`scripts/probe.sh` 打印版本与可用命令；不要假设命令存在。

## 工作步骤

1. **读工程**：`get_project`、`get_comp`，记下返回的 item/layer ID。名称可能重复、图层索引会变，后续一律用 ID。
2. **查命令**：`list_commands` 加过滤，`describe_command` 看当前版本的参数 schema 与启用状态；不照抄旧版本文档。
3. **建结构**：新合成用 `comp.new`；图层用 `layer.newText` 等命令；已有图层先 `get_layer` 拿到属性路径。
4. **加关键帧**：先 `get_property` 读叶子值，再 `prop.set` 改；动画用 `prop.addKey`，跨时间改值要带 `time` 与 `timeBase: "comp"`。
5. **看**：在 2–3 个关键时间点 `render_preview`，确认首帧、动作中段、落点都成立。
6. **存与导出**：`save_project` 保留工程；排队导出后逐项检查结果，不要只看第一条。
7. **导入 Stepframe**：视频作为镜头 `source`；Lottie 仅在目标端支持时使用，不作为成片格式。

## 输出格式

```text
**合成**：comp / 尺寸 / 帧率 / 时长
**图层**：ID / 类型 / 属性 / 关键帧时间
**预览**：0.0s / 中段 / 落点 三帧说明
**导出**：格式 / 路径 / 渲染耗时
**未决**：哪些属性还没定
```

## 检查清单

- [ ] 所有引用都用 ID，不用图层名或索引。
- [ ] 每个动画属性都在加关键帧前后读过一次值。
- [ ] 预览至少覆盖首帧、中段与落点。
- [ ] 导出结果逐项确认，没有「队列成功就当完成」。
- [ ] 输出路径与工程、原始素材分开，不覆盖源文件。

## 反例与边界

- ❌ 连接断开后直接重试写入，可能重复加关键帧；先 `get_project` 看现场。
- ❌ 用名称定位图层，重名时改错对象。
- ❌ 把 EffectCraft 的预览当最终成片，不做逐帧检查。
- ❌ 一边用 EffectCraft 关键帧，一边又在代码里做同一段动画，两套时间轴打架。

## Stepframe 里的位置

- 放在「3. 按旁白时长准备画面」到「5. 字幕与基础动画」之间：适合复杂合成镜头，简单镜头仍用现有代码动画链路。
- 与 HyperFrames / Remotion 二选一，不叠加：一个镜头只有一条主时间轴。
- 安装：按上游 README 安装桌面版或 CLI；MCP 配置见 `.mcp.json` 与 `references/workflow.md`。
