---
name: animation-pipeline
description: 动画成片五阶段 SOP。任何动画任务（OpenMotion 模板、内置模板、自建 HyperFrames 工程、AIGC 镜头）交付前依次走：HyperFrames 分镜 → Whisper 转写 → video-use 粗剪与调色 → Remotion 字幕与基础动画 → video-shotcraft 动效优化。描述整片交付流程、产物位置、判定阈值与降级规则。
license: MIT
---

# 动画成片流水线（stepframe-pipeline/v1）

一句话：**逐镜检查通过 ≠ 成片交付。** 整片必须走完五个阶段，前一阶段产物是后一阶段唯一输入。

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
| `language` | 否 | Whisper 语言，默认 auto |
| `grade` | 否 | `auto`（默认，±8% 校正）/ `subtle` / `neutral_punch` / `warm_cinematic` / `none` |
| `polish` | 否 | 第 5 步动效强度：grain / vignette / camera / lightSweep / flashCuts / recipes |

调用方式：`run_animation_pipeline`（模型工具）或 `POST /local/pipeline/start`（本机 Agent / 脚本）。桌面版已内置 Whisper、模型、Chromium 与 Remotion bundle，用户不需要额外安装或下载。

## 五个阶段

### 1. 分镜规划（HyperFrames）

- 写全整片：镜号、时长、每镜「首帧状态 / 视觉事件 / 落点」、字幕文案、转场。
- 逐镜 HyperFrames 工程在这一步之后制作，渲染出的 MP4 是第 3 步素材，不是交付物。
- 产物：`storyboard.json`、`edl.json`。
- 判定：镜头数 ≥1、镜号唯一、时长 1–60s、EDL 输出区间连续。

### 2. 语音转写（Whisper）

- 16kHz 单声道 WAV → whisper.cpp `-ojf`，保留 token 级时间戳。
- 没有音轨：按分镜文案生成兜底字幕，阶段状态记 `skipped`。
- Whisper 未安装 / 失败：兜底字幕 + 阶段状态 `degraded`，**必须写进回复**。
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

## 交付自检（全部通过才算 done）

- 成片时长与分镜总时长差 ≤0.35s。
- 字幕条数 >0，逐字时间来自真实音频或分镜时长。
- 画面不是静止图：4 帧两两比较，最大帧差 ≥0.006。
- 有音轨时核对音画同步；没有音轨不算不合格，记进 `notes` 先交付画面，后续补旁白/音乐再重渲染。
- 任一阶段 `degraded` / `skipped` 都要在回复里说明原因，不能当 `done`。

用户只给一句需求时也直接按推荐值做完分镜与成片，不要因为缺配音、缺音乐、缺素材细节停在确认前；这些都可以后面补。

## 降级规则

| 情况 | 行为 |
| --- | --- |
| 没有音轨 | 跳过 Whisper，用分镜文案兜底 |
| Whisper 未安装/失败 | 兜底字幕，阶段 `degraded` |
| Remotion 未安装 | 粗剪 + 烧 SRT 作为交付，阶段 `degraded` |
| 第 5 步失败 | 回退到第 4 步成片，阶段 `degraded` |
| 单个素材缺失 | 该镜用主题底色补齐，写入 warnings |

## 反例

- 只渲染单镜 MP4 就宣布整片完成。
- 字幕时间凭感觉写死，和音频对不上。
- 调色加青橙、LUT、胶片曲线，把 AIGC 素材和代码动画调成两种风格。
- 第 5 步加满颗粒/暗角，字幕看不清。
- 把 `degraded` 当 `done`，不告诉用户 Whisper 没跑。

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
