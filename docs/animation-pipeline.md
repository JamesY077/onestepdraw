# 动画成片流水线

> 规范版本：`stepframe-pipeline/v2`。任何动画任务都走这七个阶段，逐镜工程只是第 3 步的素材。
> **创作顺序固定为「文案 → 配音 → 动画」**：配音是时间基准，画面跟着旁白走，详见 `docs/creation-flow.md`。

## 为什么需要它

逐镜 动效引擎 只解决「这一镜的画面成立」，整片还会暴露另一类问题：

- 镜头之间没有统一调色，AIGC 素材和代码动画像两支片。
- 字幕时间靠手写，和旁白对不上。
- 每镜都有动效，但整片没有层次：没有景深、光扫、颗粒、转场节奏。
- 单镜渲染成功就被当成整片交付，没有时长/音轨/静止画面检查。

流水线把这四件事拆成可验证的阶段，每阶段只通过产物文件交接。

## 阶段总览

流水线之前还有一步不能省：**0. 需求澄清（grill-me）**。只问会改变整支片方向的前提（用途/受众、时长与画幅、风格或模板取向、必须出现的文案），一次一个、默认最多 2 问；用户说「直接做 / 按推荐」就按推荐值执行。协议原文在 `skills/grill-me/SKILL.md`，动画模式只复用提问方法，平台参数以 动效模板库 / 可编辑动效工程 为准。

### 0.5 文案与配音（默认必做）

先逐镜定稿旁白，再配音，最后才排画面。旁白文本已经存在但片中没有音频时，先问一次要不要直接生成旁白：同意后内置对话调用 `generate_voiceover`（账号语音模型 MiniMax Speech 2.8，按内容自动选音色），本机 Agent 用 `node scripts/onestep-generate.mjs voice --text "..." --tone narration`；生成的音频作为 `audio` 传给流水线。用户不要旁白时只留字幕，不调用语音模型。成片后改稿涉及字幕对时或换旁白，有音频就重新转写、没有就先补旁白再重跑。

| # | 阶段 | 依赖 | 产物 |
| --- | --- | --- | --- |
| 1 | 分镜规划（动效引擎） | 用户确认的分镜、逐镜工程/素材 | `storyboard.json`、`edl.json` |
| 2 | 语音转写与旁白对齐（本地语音模型） | 旁白或素材音轨 | `transcript.json`、`subtitles.srt`、按句读回写的镜头时长 |
| 3 | 按旁白时长准备画面 | 2 | 按最终时长重新出片的动效/素材 |
| 4 | 粗剪与调色（video-use） | 1+2+3 | `clips/`、`rough.mp4` |
| 5 | 字幕与基础动画（Remotion） | 4 + 时间轴 | `remotion-base.mp4` |
| 6 | 动效优化（video-shotcraft） | 5 | `final.mp4`、`report.json` |
| 7 | 成片视觉审查 | 6 | `report.json` 里的 `visual`、必要时自动修正 |

### 阶段增强 Skill（按需加载，不改变阶段顺序）

这些能力放在「Skill 模板库」，只在对应阶段按需启用；同一支片只选一个主导演（内置动效引擎 / cinetic / motionmaxxing），工具型 Skill 不得与主线抢时间轴。

| 阶段 | Skill | 触发条件 |
| --- | --- | --- |
| 0 需求澄清后 | `reference-reanimate` | 用户给了参考网站、录屏、GIF、Lottie，要求复刻动效 |
| 0.5 文案与配音后 | `beat-sync` | 有强节奏 BGM，需要卡点 |
| 0.5 音频准备 | `audio-assets` | 缺音效或底乐，需要可商用且可追溯 |
| 1 分镜规划前 | `motion-language` | 动效节奏没定，或多镜风格不统一 |
| 1 分镜规划前 | `style-recipes` | 需要定视觉世界（MG / 绘画 / 手绘） |
| 1 分镜规划 | `cinetic-director` | 20–60 秒发布片、功能预告、品牌短片 |
| 2 语音转写 | `word-timestamps` | 需要词级字幕或数字/专名校对 |
| 3 准备画面 | `manim-math` | 公式、几何、推导、算法步骤 |
| 3 准备画面 | `blender-3d` | 需要真实 3D 产品、角色、场景 |
| 3–5 合成镜头 | `effectcraft` | 多层合成、按属性关键帧、导出 Lottie |
| 5 字幕与基础动画 | `three-effects` | 粒子、Bloom、景深、暗角等后期 |
| 5 字幕与基础动画 | `remotion-engine` | 工程本身就是 React / Remotion |
| 6 动效优化 | `motion-qa` | 交付前的死帧、重点、页面装饰检查 |
| 7 审查与导出 | `ffmpeg-toolkit` | 平台适配、响度、成片客观质检 |

### 1. 分镜规划

`normalizeStoryboard` 是唯一入口：镜号唯一、时长 1–60s、按顺序累加；`aspect_ratio` + `resolution` 推导真实画幅。`resolution` 按长边计，默认 **2K**，最高 **4K**：16:9 的 2K = 2560×1440、4K = 3840×2160；9:16 的 2K = 1440×2560、4K = 2160×3840。剪辑台导出、动效工程与流水线共用这套尺寸。EDL 记录每镜「从哪个素材取哪段、放到成片哪里」，后续复查只改 EDL，不动视频。

### 2. 语音转写

- 音频床：优先 `audio` 参数；否则逐镜从素材抽音轨。**配音优先：有逐镜旁白时按旁白的自然长度使用音轨，不再裁到分镜总长；镜头时长随后由对齐结果决定。**
- 旁白对齐：逐镜文案 + ASR 逐字时间戳做编辑距离对齐（`pipeline/core/align.mjs`），切点落在「下一句开口前 0.06s」，且不早于上一句最后一个字。逐句音频带回的 `voiceStart` 优先于 ASR。相似度低于 55% 时不改时长，只写 warning。
- 语音转写：本地语音模型 `-ojf`，读取 token 级 `offsets`，转成逐字 `words`。
- 没有音轨 → 用分镜 `caption` 生成兜底字幕（中文按 2 字切块，只影响高亮节奏，不影响排版）。
- 安装：`npm run setup:pipeline`。

### 3. 粗剪与调色

规则来自 [browser-use/video-use](https://github.com/browser-use/video-use)（MIT）：

- 每段独立 extract + 统一 1920 长边/固定帧率，再用 concat demuxer `-c copy` 拼接。
- 每段音频 30ms 淡入淡出，避免爆音。
- 调色 `auto` 用 `signalstats` 采样亮度/对比/饱和，校正硬上限 ±8%，只做「干净化」，不做创作型偏色。
- 素材短于镜头时整段慢放铺满（不补尾帧、不定格）；超过 2.4s 的镜头叠加 6% 极慢横移；图片素材先补成缓推镜头；无素材镜头用主题底色补齐，但这类镜头不允许出现在旁白句读中间。
- 画面与配音不同步时，宁可牺牲一点画面完整度：裁到句读边界或慢放，不允许停下画面等旁白，也不允许停下旁白等画面。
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
  "camera": 0.06,
  "lightSweep": true,
  "flashCuts": true
}
```

第 4 步和第 5 步用同一份 FilmSpec，只换 `polish`，所以 A/B 对比只差动效层级。

`camera` 是「镜头内推拉」的幅度：实现为 0→峰值→0 的正弦呼吸，横向只做几像素漂移。不要改成单向推轨——镜头末尾会把贴边标题/卡片顶出画幅。

### 6. 成片视觉审查

渲染完成后独立跑一遍，结论写进 `report.json` 的 `visual`，不再靠人眼抽帧碰运气：

- **字幕版面（确定性）**：按 `Film.tsx` 的盒子参数预估每条字幕几行、顶部到画面多高。规则是「最多 2 行、顶部不高于 72%」；不满足时在**渲染前**逐条收紧字号（46→42→38→34→30→27），并记进 `layoutAdjustments`。
- **画幅与像素比**：`ffprobe` 读 `sample_aspect_ratio`，SAR ≠ 1 说明播放时会被单方向拉伸，直接判失败。
- **黑边 / 空帧 / 扭曲**：抽 4–12 帧 + 每条字幕中点，用 ffmpeg 输出原始 RGB，在 Node 里算行/列亮度与方差（黑边）、亮度均值/标准差（纯黑/纯色帧）、横纵梯度比（单方向拉伸）。
- **字幕时间轴**：任何字幕结束时间超出成片时长即失败。
- **版面边界（源码层）**：`pipeline/core/bounds.mjs` 直接量动效工程里的 SVG——文字超出画幅判 error，文字超出自己的底色卡片判 warning。成片抽帧只能看到整体指标，这种局部被卡片裁掉的问题必须回到源码量。
- **自动修正（只做一次）**：黑边 → 按检测比例裁掉再放回目标画幅；字幕版面仍不合格 → 字号再乘 0.82 重渲一次。修正结果写进 `report.autoFix`。

复审不重渲：`POST /local/pipeline/review {"id":"pipe_xxx"}`。

## AIGC 怎么融入

AIGC 不单独开一条后期链：

- `generate_image` / `generate_video` 的结果就是第 3 步的 `source`。
- 图片自动补缓推镜头（`zoompan`），视频按 `sourceStart` 取段。
- 字幕、调色、转场、动效分层统一由第 2–5 步处理，保证代码动画和 AIGC 素材看起来是同一支片。
- 分镜里混排时，AIGC 镜头和 动效引擎 镜头共用同一套时长/画幅/字幕规则。

## 调用方式

### 模型工具

`run_animation_pipeline`（仅动画模式可见）。参数见 `src/features/agent/toolDefinitions.ts`；执行器在 `src/features/agent/pipelineTools.ts`。

三个容易踩的开关：

- `shots[].motionId`：镜头来自动效工程时传工程 id，流水线会按**当前源码**实时渲染这一镜。不要同时传历史成片路径——旧 mp4 会把上一版的排版问题原样带回来。
- `captions: false`：不渲染逐字字幕（转写与切点仍照常跑）。
- `intro: false`：不加片头标题带，成片直接从第一镜开始。

`attach` 只在时间轴没有这条流水线的分镜时才追加整片；已经有分镜片段时跳过，避免整片和分镜完全重叠、同时出声。

### 时间轴分组

剪辑台里多选散片段右键「绑定为组」会写入同一个 `groupId`：时间轴上合并成一整块、整组选中与移动；右键组内任意一段「解除绑定」拆回独立片段。分割/复制不会继承 `groupId`，组内段数不会被意外改掉。

### HTTP

```
POST /local/pipeline/start      # 创建并排队
GET  /local/pipeline/status?id= # 逐阶段状态
GET  /local/pipeline/file?id=&path=final.mp4
GET  /local/pipeline/trace?id=&time=8.2   # 成片时间 → 原素材时间
GET  /local/pipeline/runtime    # ffmpeg/语音模型/Remotion 是否可用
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
- 语音模型 / Remotion 不可用时阶段记 `degraded` 并保留可交付文件；`skipped` 与 `degraded` 都会写进工具返回，模型必须在回复里说明。

## 安装与打包

开发机第一次准备（只写 `.runtime/` 与 `pipeline/remotion/node_modules`）：

```bash
npm run setup:pipeline
```

会装 CMake（清华镜像）、构建语音模型运行时、下载权重（约 190MB，落地为 `stepframe-asr-v1.bin`）、安装 Remotion 编译依赖。

### App 里是完整的，不需要用户再下载

`npm run app:pack` / `npm run app:dmg` 会先跑 `prepare:runtime`（Chromium + ffmpeg）和 `prepare:pipeline`（语音模型 + Remotion bundle），再由 electron-builder 一起打进安装包：

| 构建产物 | 进包位置 | 运行时解析 |
| --- | --- | --- |
| `stepframe-asr` | `Resources/asr/bin/stepframe-asr` | `process.resourcesPath/asr/bin` |
| `stepframe-asr-v1.bin`（约 190MB） | `Resources/asr/models/` | 同上，带文件头与体积校验 |
| `THIRD-PARTY-NOTICES.txt` | `Resources/asr/` | MIT 许可声明（商用分发必须保留） |
| Remotion 预编译 bundle（约 19MB） | `Resources/app/pipeline/remotion/bundle` | 只读加载，不写包体 |
| `@remotion/renderer` + compositor | `Resources/app/node_modules/@remotion/renderer` | `require.resolve` |
| `chrome-headless-shell` | `Resources/chromium` | 与 动效引擎 共用 |
| `ffmpeg` / `ffprobe` | `Resources/ffmpeg` | `bundledToolPath` |

要点：

- 第 4/5 步不再在运行时用 webpack 编译 TSX：打包时 `prepare:pipeline` 调 `remotion bundle` 生成静态 bundle，运行时走 `@remotion/renderer` 的 `selectComposition + renderMedia`，App 的 `node_modules` 只需要约 20MB 的 renderer。
- 粗剪片不再复制到 `Resources/app/pipeline/remotion/public`（包体只读会失败）：渲染时通过本地服务的 `/local/pipeline/file` 以 http 地址喂给 `OffthreadVideo`。
- 打包机需要先跑过一次 `setup:pipeline`（构建语音运行时就位和下载权重）；CI 缓存 `.runtime/` 可以跳过重复下载。
- `npm run prepare:pipeline` 在打包前校验 Remotion 版本并重建 bundle，自动剔除 sourcemap。仅编译渲染层可用 `npm run bundle:film`。
- 模型用 **small 的 q5_1 量化版**（190MB，fp16 的 39%）：同一段中文实测与 fp16 输出一致，token 级时间戳完整保留，逐字高亮与镜头切点检查不受影响。base q5_1 只有 57MB，但实测会把「第一幕」听成「第一目」、「打着转」听成「打这转」，还会输出繁体，所以只作为可选项。
- 运行时不联网：语音模型、Chromium、ffmpeg、Remotion bundle 都在安装包里；只有对话与 AIGC 生成需要访问账号服务。

## 导出预设

剪辑台顶栏的分辨率/帧率就是导出设置，默认 **2K · 60fps**，可切 768P / 1080P / 2K / 4K 与 24 / 25 / 30 / 60fps：

- 2K 16:9 = 2560×1440；4K 16:9 = 3840×2160，竖屏按同一条长边规则换算。
- 4K 60fps 的码率上限 64 Mbps；1080P/2K 仍按画面面积自动计算，不会无条件拉满。
- 老项目保留自己保存的分辨率与帧率，新建项目才使用新的 2K/60 默认值。

## 测试

```bash
npm run test:pipeline              # 本地流水线回归
npm run test:pipeline:integration  # 用 FFmpeg 拼接测试素材并验证 Remotion 渲染结果
```

## 代码地图

| 文件 | 职责 |
| --- | --- |
| `server/local/pipeline.mjs` | HTTP、任务队列、六阶段编排、自检 |
| `pipeline/core/storyboard.mjs` | 分镜规范化、兜底字幕 |
| `pipeline/core/transcript.mjs` | 语音模型 JSON → 逐字稿 |
| `pipeline/core/edl.mjs` | EDL、输出→源时间反查 |
| `pipeline/core/media.mjs` | ffmpeg 封装、调色、裁段、拼接、字幕、帧差 |
| `pipeline/core/film.mjs` | FilmSpec 与两档 polish |
| `pipeline/remotion/` | Remotion 成片工程 |
| `pipeline/vendor/` | video-use / video-shotcraft 的参考实现与许可 |
| `src/api/pipeline.ts` | 前端客户端 |
| `src/features/agent/pipelineTools.ts` | 模型工具执行器 |
