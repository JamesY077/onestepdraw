---
name: Remotion 工程
description: 用 Remotion 的官方 Agent Skills 写可逐帧渲染的 React 视频：组件结构、动画标记、字幕、音频、地图、渲染与升级。适用于已有 React/Remotion 工程，或需要 React 生态做数据驱动视频的镜头。
license: MIT（Remotion 本体对公司规模有商业许可要求，4 人以上需购买）
source: https://github.com/remotion-dev/skills
---

# Remotion 工程

## 何时使用

- 目标工程本来就是 React / Remotion，或需要复用现有组件与设计系统。
- 需要数据驱动视频：同一套组件喂不同数据出多条片子。
- 需要 Remotion 的 Studio 预览、`renderMedia` 批量渲染、字幕与音频能力。

不适用：单文件 HTML 动画、纯 CSS/GSAP 网页动效、需要 HyperFrames 的 paused timeline 与 `renderAt(t)` 合约时。

## 已装技能怎么用

| 技能 | 什么时候读 |
| --- | --- |
| `remotion-best-practices` | 入口路由，先读它再决定读哪个 |
| `remotion-create` | 新建视频工程与 Composition |
| `remotion-markup` | 组件结构、动画、特效写法 |
| `remotion-render` | 导出、批量渲染、编码参数 |
| `remotion-captions` | 转写、字幕显示与动画 |
| `remotion-multimedia` | 音视频素材与 Mediabunny |
| `remotion-maps` | 地图动画 |
| `remotion-studio` | 预览与调试 |
| `remotion-interactivity` | 交互式视频结构 |
| `remotion-saas` | 把 Remotion 嵌进应用 |
| `remotion-upgrade` | 版本升级 |

## 逐帧确定性规则

1. 画面只由 `useCurrentFrame()` 决定，不用 `Date.now()`、`setTimeout`、CSS `animation`。
2. 用 `interpolate` + `Easing` 写缓动，不在组件里写 `transition`。
3. 素材用 `<Img>` / `<Video>` / `<Audio>` 并 `delayRender` 等加载完成；不要用原生标签绕过。
4. 随机值用 `random(seed)`，同一帧必须得到同一结果。
5. 渲染前 `npx remotion studio` 逐段看；导出用 `npx remotion render`，不要录屏。

## 与 Stepframe 的硬规范对齐

- 默认 2K / 60fps，最高 4K；Composition 的 `width/height/fps` 必须与项目一致。
- 逐字时间来自真实音频：字幕用转写结果，不按字数估算。
- 离线可运行：字体、图片、音频全部本地化，不引用远程 CDN。
- 导出后交回 Stepframe 的统一后期链，不单独另开一套审查。

## 输出格式

```text
**工程**：路径 / Composition ID / 尺寸 / fps / 时长
**组件**：场景 / 图层 / 动画函数
**素材**：本地路径 + 许可
**渲染**：命令 / 编码 / 产物路径
**验收**：抽帧结论 / 与旁白对齐情况
```

## 检查清单

- [ ] 没有墙钟时间与 CSS 动画参与画面。
- [ ] 所有素材本地化，离线可渲染。
- [ ] Composition 尺寸、帧率与项目一致。
- [ ] 字幕时间来自真实音频转写。
- [ ] 渲染命令与产物路径写进交付说明。

## 反例与边界

- ❌ 用 `requestAnimationFrame` 驱动画面，渲染结果与预览不一致。
- ❌ 在 Remotion 里再装一套 GSAP 时间轴，和帧驱动打架。
- ❌ 4 人以上公司直接用 Remotion 商用而不买许可。
- ❌ 同时启用 HyperFrames 与 Remotion 两套主时间轴做同一支片。

## Stepframe 里的位置

- 与 HyperFrames 并列，二选一：已有 React 工程或需要数据驱动时选 Remotion，其余默认 HyperFrames。
- 放在「5. 字幕与基础动画」与「6. 动效优化」：写组件与动画；导出后仍走统一审查与转码。
- 安装：本机已装 13 个 `remotion-*` skill（`~/.agents/skills/remotion-*`）；新工程内可 `npx remotion skills add`。
