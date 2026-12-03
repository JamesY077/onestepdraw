# 成片视觉审查与艺术感：GitHub 开源方案调研

调研目标（2026-12）：在**离线、中国网络环境、不新增云端依赖**的前提下，
给成片加一道自动视觉审查（文字错位、图像扭曲、黑边、空帧），并提升模板出片的艺术感。

结论先说：**先上确定性方案，重模型方案只记录不引入**。
本机已经带 ffmpeg 与 Node，版面规则又能从 Film.tsx 直接推导，所以第一版审查不依赖 OCR / VLM，
零下载、零 GPU、可解释；OCR 与 IQA 作为后续可选增强。

---

## 1. 已落地：不新增依赖的审查

| 检查 | 做法 | 对应问题 |
| --- | --- | --- |
| 字幕版面 | 按 Film.tsx 的左右 8%、胶囊 0.7em、行高 1.34 预估行数与顶部位置；渲染前收紧字号 | 文字错位、字幕顶到画面中部、压住人物 |
| 画幅 / 像素比 | ffprobe 读 `sample_aspect_ratio`、`display_aspect_ratio` | 播放时被单方向拉伸 |
| 黑边 | 抽原始 RGB 帧，算四边行/列亮度与方差，连续暗且平的比例 > 2% 判失败 | 画幅错、素材遮幅、导出后黑边 |
| 空帧 | 亮度均值 < 8 且标准差 < 6 | 黑帧、渲染失败、片尾空白 |
| 倾斜/拉伸 | 横纵梯度比（`edgeV / edgeH`）超出 0.14–7 | 单方向缩放、非等比 cover |
| 字幕时间轴 | 任意 cue.end 超出成片时长 0.15s | 尾部字幕被截断 |

自动修正（最多一次）：黑边按检测比例裁掉并放回目标画幅；字幕仍超两行时字号 ×0.82 重渲一次。

实现：`pipeline/core/visual.mjs`、`pipeline/core/media.mjs`（`runBuffer`、`cropBarsToTarget`、`probeMedia.sar`）、
`server/local/pipeline.mjs`（第 6 阶段 + `/local/pipeline/review`）。

---

## 2. GitHub 候选与取舍

### 2.1 文字 / 版面检测

| 项目 | 许可 | 能力 | 结论 |
| --- | --- | --- | --- |
| [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) / PP-StructureV3 | Apache-2.0 | 文本检测、识别、版面/表格解析 | **暂不引入**：需要 Python + 模型权重（数百 MB），与当前「安装即用、不联网下载」冲突；可做后续可选包 |
| [Tesseract](https://github.com/tesseract-ocr/tesseract) | Apache-2.0 | 经典 OCR | 同上；中文包体积与识别率都不如自带规则稳 |
| [CRAFT-pytorch](https://github.com/clovaai/CRAFT-pytorch) | MIT | 字符级文本框检测 | 只做检测也要 PyTorch；对「我们自己的字幕层」是过度设计 |
| [layout-parser](https://github.com/Layout-Parser/layout-parser) | Apache-2.0 | 文档版面分析 | 面向扫描件，不适用视频抽帧 |

关键判断：我们审查的是**自己渲染的字幕**，排版参数是已知的。
用 OCR 反推行数会把「OCR 误差」引入审查，反而不如直接按 CSS 盒子算。
如果将来要审查用户上传的成片（字幕不是我们烧的），再按可选依赖接 PaddleOCR。

### 2.2 图像质量 / 畸变

| 项目 | 许可 | 能力 | 结论 |
| --- | --- | --- | --- |
| ffmpeg `cropdetect` / `blackdetect` / `freezedetect` / `signalstats` | 随 ffmpeg（本机构建 LGPL/GPL，需按实际分发合规） | 黑边、黑帧、静止、亮度统计 | **已用同等阈值在 Node 里实现**，少起一次解码进程 |
| [VMAF](https://github.com/Netflix/vmaf) | BSD-2-Clause + 专利声明 | 全参考/无参考质量分 | 需要参考片与额外二进制；当前没有可靠参考，暂不引入 |
| NR-IQA 系列（MANIQA / LIQE / ARNIQA 等） | 多为 MIT/Apache，权重另计 | 无参考质量分 | 需要 PyTorch 与权重，且分数不直接对应「文字错位」，暂不引入 |

结论：**黑边 + SAR + 横纵梯度比**已经覆盖我们流水线里绝大多数「图像扭曲」来源
（非等比缩放、遮幅、错误画幅）。真正的内容级畸变（人脸拉宽、logo 变形）
需要分割/关键点模型，成本远高于收益，放进后续可选增强。

---

## 3. 艺术感增强：可商用的开源配方

模板的艺术感问题不是「模板不够多」，而是**只有母题提示词、没有可执行的视觉约束**。
调研到的可商用来源：

| 来源 | 许可 | 可复用的部分 |
| --- | --- | --- |
| [Adobe Spectrum](https://github.com/adobe/spectrum-css) | Apache-2.0 | 语义色角色、对比度规则、字号阶梯 |
| [GitHub Primer](https://github.com/primer/primitives) | MIT | 中性色阶、前景/背景配对 |
| [Material Design 3](https://github.com/material-components/material-web) | Apache-2.0 | tonal palette、层级与状态 |
| [OpenMotion](https://github.com/nexu-io/openmotion) | Apache-2.0 | 动效节奏、镜头契约（已作为模板目录来源） |
| [code-animation-prompts](https://github.com/XiaoyeCodes/code-animation-prompts) | 免费分享，禁止付费转售 | 356 条母题提示词（已内置，保留声明） |
| [HyperFrames](https://github.com/heygen-com/hyperframes) / Remotion / GSAP | 各自许可 | 已在用的渲染与动效栈 |

落地方式：**一份规范，两处消费**，文件是 `pipeline/core/aesthetic-spec.json`：

- `src/features/template/aestheticSpec.ts` 把它拼进 `read_motion_template` 的提示词，
  告诉模型「层级 / 安全区 / 字体 / 对比度 / 动效克制 / 一致性」这些通用规则；
- `pipeline/core/aesthetic.mjs` 用同一份 `limits` 做确定性体检，接进收尾复查：
  `/local/motion/check` 查源码层（字体族、字号档位、正文下限、颜色角色、缓动条数、远程资源），
  `/local/motion/frames` 查画面层（色簇数量、高饱和像素面积）。

规范只提高完成度，不定义画风、不替换模板的配色与字体；文件里写明
「模板已经指定的，以模板为准」。用户点名风格（如「做成美漫」）时按需求描述实现，
**不再预置 12 套色板**，因此 356 条模板不会因为随机挂上一套方向而变味。

阈值只卡「明显失控」而不是「不合我的口味」：
- 字体族 2、字号档位 6、正文 ≥ 画面高度 2.1%；
- 颜色按「色相 + 明度」归成角色，主色角色 ≤ 12（同色相的透明度渐变算一个）；
- 画面色簇 ≤ 24（3 bit/通道，占比 ≥1% 才计），强调色 ≤ 35%；
- 缓动 ≤ 4 条；远程字体/脚本直接判 error（离线环境会静默失败）。

---

## 4. 合规备注

- 内置 356 条模板来自 code-animation-prompts，来源声明保留在 `src/features/template/builtin.ts` 顶部。
- 新增代码不引入上述项目的源码或权重，只借鉴公开的设计方法与阈值。
- 若后续引入 PaddleOCR / Tesseract / IQA 权重，需在 `THIRD-PARTY-NOTICES.txt`
  补许可与版权声明，并保证权重可离线随包分发。
- ffmpeg 当前构建的许可证需在对外分发前确认；`ffmpeg-static` 为 GPL 构建这一点仍未结案。
