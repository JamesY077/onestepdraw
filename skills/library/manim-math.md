---
name: 公式动画
description: 用 Manim Community Edition 把公式、几何、坐标系与推导过程做成精确的程序化动画。适用于数学科普、物理/算法讲解、数据与几何变换。
license: MIT
source: https://github.com/ManimCommunity/manim
---

# 公式动画

## 何时使用

- 镜头要讲公式推导、几何变换、坐标系、函数曲线、算法步骤。
- 需要「公式逐项出现、变形、代入、消去」的精确动画。
- 需要可控的 LaTeX 排版与数学字体。

不适用：产品发布片、UI 动效、手绘插画、真人/实拍镜头。

## 前置

- Python ≥3.11。
- 系统依赖：Cairo、Pango、ffmpeg；公式需要 LaTeX（可选）。
- 安装（隔离环境，不污染系统 Python）：

```bash
brew install cairo pango pkg-config ffmpeg
uv tool install manim
manim --version
```

## 工作步骤

1. **写镜头 brief**：要讲清哪条公式、从哪一步到哪一步、观众看完要相信什么。
2. **拆成对象**：公式、坐标轴、点、线、面、标注，每个对象一个变量。
3. **写 Scene**：`construct()` 里用 `Create` / `Write` / `Transform` / `ReplacementTransform` / `FadeIn`；先 `self.camera.frame` 定构图。
4. **控制节奏**：`run_time` 默认 1 秒；推导步骤之间留 0.3–0.6 秒；重点用 `Indicate` 或颜色，不靠抖动。
5. **渲染**：`manim -qh scene.py SceneName` 出 1080p60；需要透明背景用 `-t`。
6. **导入**：MP4 作为该镜 `source`；Stepframe 的配音优先流水线会按旁白时长裁剪/慢放。

## 最小示例

```python
from manim import *

class Derive(Scene):
    def construct(self):
        eq = MathTex(r"a^2 + b^2 = c^2").scale(1.4)
        self.play(Write(eq), run_time=1.2)
        self.wait(0.4)
        box = SurroundingRectangle(eq, color=YELLOW, buff=0.25)
        self.play(Create(box), run_time=0.5)
        self.wait(0.6)
```

## 输出格式

```text
**镜头**：S0x / 时长
**要讲清**：...
**对象**：公式 / 坐标轴 / 标注
**步骤**：1... 2... 3...
**渲染**：manim -qh / -t / 分辨率 / 帧率
**产物**：media/videos/.../Scene.mp4
```

## 检查清单

- [ ] 公式符号、上下标、单位没有写错。
- [ ] 每一步只改变一个数学对象，观众跟得上。
- [ ] 颜色有含义，且不超过三个角色。
- [ ] 字号在 1080p 下可读；复杂公式拆行，不硬塞。
- [ ] 渲染帧率与成片一致；透明背景边缘没有黑边。

## 反例与边界

- ❌ 用 Manim 做产品 UI 或手绘插画，工具不对。
- ❌ 一屏塞五个公式，没有推导节奏。
- ❌ 把 `3b1b/manim`（ManimGL）和 `ManimCommunity/manim` 的安装方式混用。
- ❌ 公式依赖远程字体或未安装的 LaTeX 包，离线渲染失败。

## Stepframe 里的位置

- 放在「3. 按旁白时长准备画面」：Manim 渲染的 MP4 是镜头 source。
- 旁白先定稿，再按句读决定每一段推导的时长；不要让 Manim 自己定节奏。
- 成片仍走统一调色、字幕与动效分层，不因为公式镜头单独开一条后期链。
