---
name: animation-pipeline
description: 动画成片五阶段 SOP。任何动画任务（OpenMotion 模板、内置模板、自建 HyperFrames 工程、AIGC 镜头）交付前依次走：grill-me 需求澄清 → HyperFrames 分镜 → 语音转写 → video-use 粗剪与调色 → Remotion 字幕与基础动画 → video-shotcraft 动效优化。描述整片交付流程、产物位置、判定阈值与降级规则。
license: MIT
---

# 动画成片流水线（stepframe-pipeline/v1）

一句话：**逐镜检查通过 ≠ 成片交付。** 整片必须走完五个阶段，前一阶段产物是后一阶段唯一输入；五阶段之前先按 grill-me 把需求问清。

## 0. 需求澄清（grill-me）

- 协议：`skills/grill-me/SKILL.md`（与前端、本机 Agent 共用同一份）。
- 只问会改变整支片方向的前提：用途/受众、时长与画幅、风格或模板取向、必须出现的文案或产品信息；配色、缓动、镜头数、音色这类能自己决定的不问。
- 一次只问一个，3 个具体选项并标推荐项；默认模式最多 2 问，问完必须直接出完整分镜。
- 用户说「直接做 / 按推荐 / 你决定 / 别问了」，或一句需求已经信息足够，就按推荐值直接执行，不停在确认前。
- 协议里的单镜 / MiniMax / 768P 参数属于 AIGC 分镜；动画模式以 OpenMotion / HyperFrames 多镜工程与下面的五阶段为准，只复用提问方法。

## 0.5 旁白生成（用户同意后）

- 旁白文本已经存在（用户上传后转写、模型写的分镜文案、模板自带文案）且片中没有旁白音频时：默认模式先用一张 ask 卡问「要不要直接生成旁白」，完全模式按推荐音色直接生成。
- 内置对话调用 `generate_voiceover`；本机 Agent 运行 `node scripts/onestep-generate.mjs voice --text "旁白全文" --tone narration`。
- 音色按内容选：`narration` / `gentle` 用于纪录片与品牌片，`commercial` 用于广告口播，`bright` 用于儿童或轻快内容，`news` 用于新闻播报。
- 生成的音频作为 `audio` 传给流水线；用户不要旁白时只留字幕，不调用语音模型，也不为字幕强行转写。
- 成片后改稿涉及字幕对时、换旁白或补录：有音频用本机语音模型重新转写对齐，没有音频先生成再重跑流水线，不要凭感觉改时间。

## 何时使用

- 用户要一支完整动画 / 宣传片 / 解说片，而不是单个镜头。
- 逐镜 HyperFrames 工程已经写完，需要合成整片。
- AIGC 生成的图片或视频需要统一字幕、调色、动效。
- 用户抱怨「像几张会加载的图」「字幕和声音对不上」「成片没有层次」。

## 输入

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `title` | 是 | 成片标题，≤40 字 |
| `shots[]` | 是 | 镜号、时长；可选素材路径、起始秒、字幕文案、标签、转场 |
| `audio` | 否 | 整片旁白；不传则按每镜素材音轨拼接 |
| `language` | 否 | 识别语言，默认 auto |
| `grade` | 否 | `auto`（默认，±8% 校正）/ `subtle` / `neutral_punch` / `warm_cinematic` / `none` |
| `polish` | 否 | 第 5 步动效强度：grain / vignette / camera / lightSweep / flashCuts / recipes |

调用方式：`run_animation_pipeline`（模型工具）或 `POST /local/pipeline/start`（本机 Agent / 脚本）。桌面版已内置步帧语音模型、Chromium 与 Remotion bundle，用户不需要额外安装或下载。

## 五个阶段

### 1. 分镜规划（HyperFrames）

- 写全整片：镜号、时长、每镜「首帧状态 / 视觉事件 / 落点」、字幕文案、转场。
- 逐镜 HyperFrames 工程在这一步之后制作，渲染出的 MP4 是第 3 步素材，不是交付物。
- 产物：`storyboard.json`、`edl.json`。
- 判定：镜头数 ≥1、镜号唯一、时长 1–60s、EDL 输出区间连续。

### 2. 语音转写（本机语音模型）

- 16kHz 单声道 WAV → 本机语音模型 `-ojf`，保留 token 级时间戳。
- 没有音轨：按分镜文案生成兜底字幕，阶段状态记 `skipped`。
- 语音模型不可用 / 失败：兜底字幕 + 阶段状态 `degraded`，**必须写进回复**。
- 判定：字幕条数 >0；切点若落在词中间，报告给上游改分镜，不偷偷改时长。

### 3. 自动粗剪与调色（video-use）

- 每镜单独 extract，统一画幅与帧率，`-c copy` 无损拼接。
- 调色只做 ±8% 的亮度 / 对比 / 饱和校正，不做 LUT、偏色、胶片曲线。
- 每段音频首尾 30ms 淡入淡出；素材不足镜头时长补尾帧。
- 图片素材自动补缓推镜头；没有素材的镜头用主题底色补齐。
- 产物：`rough.mp4`、`clips/`、`grades` 记录。

### 4. 字幕与基础动画（Remotion）

- 用第 1 步时间轴 + 第 2 步逐字稿做：片头标题、逐字字幕、镜号标签、基础推拉、进度条。
- 字幕是最后一个视觉层，任何后续步骤都不能压住它。
- 产物：`remotion-base.mp4`。

### 5. 动效优化（video-shotcraft）

- 在第 4 步成片上叠加层次：多平面位移、低频光扫、颗粒、暗角、闪切/擦除转场。
- 默认克制：grain 0.05、vignette 0.22、camera 0.09；不能盖住主体与字幕。
- 产物：`final.mp4`、`subtitles.srt`、`report.json`。

## 可选增强 Skill（模板库按需加载）

阶段顺序不变；增强 Skill 只在对应阶段被点名或条件命中时加载。同一支片只选一个主导演：内置 HyperFrames / cinetic / motionmaxxing，三者不叠加。

| 阶段 | Skill | 什么时候用 |
| --- | --- | --- |
| 0 之后 | 参考动画复刻（reanimate） | 用户给参考网站/录屏/GIF，要「照着动」 |
| 0.5 之后 | 音乐卡点（librosa） | 有强节奏 BGM，需要切点落拍 |
| 0.5 之后 | 开放音效检索（Openverse） | 缺音效/底乐，需要可商用与署名 |
| 1 之前 | 动效语言（motion-design） | 入场/退场/转场曲线与时长没定 |
| 1 之前 | 风格配方（mg-styles-15 / 绘画 / 手绘） | 需要先定 ground、光、材质、字体 |
| 1 | 发布片导演（cinetic） | 20–60 秒发布片、预告、品牌短片 |
| 2 | 逐词时间戳（WhisperX） | 需要词级字幕，或校对数字、年份、专名 |
| 3 | 公式动画（Manim） | 公式、几何、推导、算法步骤 |
| 3 | Blender 3D 资产 | 真实 3D 产品/角色/场景 |
| 3–4 | 合成器分镜（EffectCraft） | 多层合成、关键帧、Lottie |
| 4 | Remotion 工程 | 目标工程是 React/Remotion |
| 5 | Three.js 粒子与后期 | 粒子、Bloom、景深、暗角 |
| 5 之后 | 动效品控（motionmaxxing） | 交付前查死帧、重点、页面装饰 |
| 6 | 本地转码与质检（ffmpeg-skill） | 平台适配、响度、客观检查 |

启用规则：工具型 Skill 只产出素材或参数，不接管时间轴；方法与审查类 Skill 可以否决交付，但只修最大的一处再复检。

## 交付自检（全部通过才算 done）

- 成片时长与分镜总时长差 ≤0.35s。
- 字幕条数 >0，逐字时间来自真实音频或分镜时长。
- 画面不是静止图：4 帧两两比较，最大帧差 ≥0.006。
- 有音轨时核对音画同步；没有音轨不算不合格，记进 `notes` 先交付画面，后续补旁白/音乐再重渲染。
- 任一阶段 `degraded` / `skipped` 都要在回复里说明原因，不能当 `done`。

用户只给一句需求时也直接按推荐值做完分镜与成片，不要因为缺配音、缺音乐、缺素材细节停在确认前；这些都可以后面补。前提是已经按第 0 步 grill-me 问过（最多 2 问），或用户已说「直接做 / 按推荐」。

## 降级规则

| 情况 | 行为 |
| --- | --- |
| 没有音轨 | 跳过转写，用分镜文案兜底 |
| 语音模型不可用/失败 | 兜底字幕，阶段 `degraded` |
| Remotion 未安装 | 粗剪 + 烧 SRT 作为交付，阶段 `degraded` |
| 第 5 步失败 | 回退到第 4 步成片，阶段 `degraded` |
| 单个素材缺失 | 该镜用主题底色补齐，写入 warnings |

## 反例

- 只渲染单镜 MP4 就宣布整片完成。
- 字幕时间凭感觉写死，和音频对不上。
- 调色加青橙、LUT、胶片曲线，把 AIGC 素材和代码动画调成两种风格。
- 第 5 步加满颗粒/暗角，字幕看不清。
- 把 `degraded` 当 `done`，不告诉用户转写没跑。

## 产物目录

```
generated/pipeline/<id>/
  job.json              # 全量状态、逐阶段 detail、warnings
  storyboard.json       # 第 1 步
  edl.json              # 第 1 步
  transcript.json       # 第 2 步（无音轨时不存在）
  subtitles.srt
  audio/timeline.wav
  clips/                # 第 3 步逐段
  rough.mp4             # 第 3 步
  remotion-base.mp4     # 第 4 步
  final.mp4             # 第 5 步
  report.json           # 自检
```

## 代码位置

- 编排：`server/local/pipeline.mjs`
- 媒体/调色/字幕：`pipeline/core/media.mjs`
- 分镜 / EDL / 转写：`pipeline/core/{storyboard,edl,transcript,film}.mjs`
- Remotion：`pipeline/remotion/`
- 工具：`src/features/agent/pipelineTools.ts`
- 协议常量：`src/features/agent/motionCraft.ts` 的 `ANIMATION_PIPELINE_SOP`
