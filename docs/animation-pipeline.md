# 动画成片流水线

> 规范版本：`stepframe-pipeline/v1`。任何动画任务都走这五步，逐镜工程只是第 3 步的素材。

## 为什么需要它

逐镜 HyperFrames 只解决「这一镜的画面成立」，整片还会暴露另一类问题：

- 镜头之间没有统一调色，AIGC 素材和代码动画像两支片。
- 字幕时间靠手写，和旁白对不上。
- 每镜都有动效，但整片没有层次：没有景深、光扫、颗粒、转场节奏。
- 单镜渲染成功就被当成整片交付，没有时长/音轨/静止画面检查。

流水线把这四件事拆成可验证的阶段，每阶段只通过产物文件交接。

## 五个阶段

| # | 阶段 | 依赖 | 产物 |
| --- | --- | --- | --- |
| 1 | 分镜规划（HyperFrames） | 用户确认的分镜、逐镜工程/素材 | `storyboard.json`、`edl.json` |
| 2 | 语音转写（Whisper） | 旁白或素材音轨 | `transcript.json`、`subtitles.srt` |
| 3 | 粗剪与调色（video-use） | 1+2 | `clips/`、`rough.mp4` |
| 4 | 字幕与基础动画（Remotion） | 3 + 时间轴 | `remotion-base.mp4` |
| 5 | 动效优化（video-shotcraft） | 4 | `final.mp4`、`report.json` |

### 1. 分镜规划

`normalizeStoryboard` 是唯一入口：镜号唯一、时长 1–60s、按顺序累加；`aspect_ratio` + `resolution` 推导真实画幅（16:9 1080P = 1920×1080，9:16 1080P = 1920×3412 的长边规则）。EDL 记录每镜「从哪个素材取哪段、放到成片哪里」，后续复查只改 EDL，不动视频。

### 2. 语音转写

- 音频床：优先 `audio` 参数；否则逐镜从素材抽音轨，按分镜时长补齐/裁切后拼接。**时间轴由分镜决定，音频跟着时间轴走**，所以字幕天然对齐，不需要二次吸附。
- Whisper：whisper.cpp `whisper-cli -ojf`，读取 token 级 `offsets`，转成逐字 `words`。
- 没有音轨 → 用分镜 `caption` 生成兜底字幕（中文按 2 字切块，只影响高亮节奏，不影响排版）。
- 安装：`npm run setup:pipeline`。

### 3. 粗剪与调色

规则来自 [browser-use/video-use](https://github.com/browser-use/video-use)（MIT）：

- 每段独立 extract + 统一 1920 长边/固定帧率，再用 concat demuxer `-c copy` 拼接。
- 每段音频 30ms 淡入淡出，避免爆音。
- 调色 `auto` 用 `signalstats` 采样亮度/对比/饱和，校正硬上限 ±8%，只做「干净化」，不做创作型偏色。
- 素材短于镜头时补尾帧；图片素材先补成缓推镜头；无素材镜头用主题底色补齐。
- 不切断词：切点若落在词中间，写进 warnings 让上游改分镜（不偷偷改时长造成音画漂移）。

### 4. 字幕与基础动画

Remotion 工程在 `pipeline/remotion/`，组件吃 `FilmSpec`：

- 片头标题（第 0 帧就可读）、逐字字幕、镜号标签、基础推拉、进度条。
- 字幕是最后一个视觉层。
- 每次渲染用 `--props` 注入参数，不改仓库源码；`calculateMetadata` 按 props 决定时长/画幅/fps。

### 5. 动效优化

video-shotcraft 的分层默认值（可覆盖）：

```json
{
  "recipes": ["depth-layer-moves", "karaoke-fill-sync", "flash-cut", "grain-vignette"],
  "grain": 0.05,
  "vignette": 0.22,
  "camera": 0.09,
  "lightSweep": true,
  "flashCuts": true
}
```

第 4 步和第 5 步用同一份 FilmSpec，只换 `polish`，所以 A/B 对比只差动效层级。

## AIGC 怎么融入

AIGC 不单独开一条后期链：

- `generate_image` / `generate_video` 的结果就是第 3 步的 `source`。
- 图片自动补缓推镜头（`zoompan`），视频按 `sourceStart` 取段。
- 字幕、调色、转场、动效分层统一由第 2–5 步处理，保证代码动画和 AIGC 素材看起来是同一支片。
- 分镜里混排时，AIGC 镜头和 HyperFrames 镜头共用同一套时长/画幅/字幕规则。

## 调用方式

### 模型工具

`run_animation_pipeline`（仅动画模式可见）。参数见 `src/features/agent/toolDefinitions.ts`；执行器在 `src/features/agent/pipelineTools.ts`，完成后可自动把 `final.mp4` 加到当前剪辑项目。

### HTTP

```
POST /local/pipeline/start      # 创建并排队
GET  /local/pipeline/status?id= # 逐阶段状态
GET  /local/pipeline/file?id=&path=final.mp4
GET  /local/pipeline/trace?id=&time=8.2   # 成片时间 → 原素材时间
GET  /local/pipeline/runtime    # ffmpeg/Whisper/Remotion 是否可用
```

任务在后台串行执行，同一时间只跑一条渲染，避免抢 CPU。

### 本机 Agent

本机 CLI Agent（Codex / Claude 等）没有宿主工具，直接调用上面的 HTTP；`buildLocalMotionRuntimePrompt()` 会把接口和顺序写进上下文。

## 自检与降级

`report.json`：

```json
{
  "duration": 9.3,
  "hasAudio": true,
  "cueCount": 3,
  "wordCount": 42,
  "motion": { "samples": 4, "maxDelta": 0.0505, "static": false },
  "issues": []
}
```

- 时长偏差 >0.35s、无音轨、无字幕、最大帧差 <0.006 → `issues`，不算达标。
- Whisper / Remotion 不可用时阶段记 `degraded` 并保留可交付文件；`skipped` 与 `degraded` 都会写进工具返回，模型必须在回复里说明。

## 安装与打包

```bash
npm run setup:pipeline
```

会做三件事（只写 `.runtime/` 与 `pipeline/remotion/node_modules`）：

1. 安装 CMake（清华镜像）并构建 whisper.cpp 的 `whisper-cli`。
2. 下载 `ggml-small.bin`（hf-mirror → huggingface，支持续传）。
3. 在 `pipeline/remotion` 执行 `npm install`。

打包注意：

- `pipeline/**` 源码会随 App 分发，但 `node_modules` 与 Whisper 模型不进包；首次使用需运行一次 `setup:pipeline`，或在构建机预装后把 `.runtime/tools/whisper`、`.runtime/whisper`、`pipeline/remotion/node_modules` 作为 extraResources 带入。
- Remotion 用 `.runtime/chromium/chrome-headless-shell` 渲染，和 HyperFrames 共用同一个浏览器。

## 测试

```bash
npm run test:pipeline              # 纯函数，18 项
npm run test:pipeline:integration  # 额外用 ffmpeg 生成测试片段
```

## 代码地图

| 文件 | 职责 |
| --- | --- |
| `server/local/pipeline.mjs` | HTTP、任务队列、五阶段编排、自检 |
| `pipeline/core/storyboard.mjs` | 分镜规范化、兜底字幕 |
| `pipeline/core/transcript.mjs` | Whisper JSON → 逐字稿 |
| `pipeline/core/edl.mjs` | EDL、输出→源时间反查 |
| `pipeline/core/media.mjs` | ffmpeg 封装、调色、裁段、拼接、字幕、帧差 |
| `pipeline/core/film.mjs` | FilmSpec 与两档 polish |
| `pipeline/remotion/` | Remotion 成片工程 |
| `pipeline/vendor/` | video-use / video-shotcraft 的参考实现与许可 |
| `src/api/pipeline.ts` | 前端客户端 |
| `src/features/agent/pipelineTools.ts` | 模型工具执行器 |
