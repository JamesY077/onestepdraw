---
name: 风格配方与手绘引擎
description: 在三种视觉路线里选一条：mg-styles-15 的 15 种 10 秒 MG 风格、huashu-art-motion 的艺术绘画解说、anidoodle 的确定性手绘。输出风格卡、配色、字体、ground 与动效规则，再交给 HyperFrames / Remotion。
license: MIT（各上游素材与字体按各自许可）
source: https://github.com/Vincentwei1021/mg-styles-15 · https://github.com/alchaincyf/huashu-art-motion · https://github.com/alexgreensh/anidoodle
---

# 风格配方与手绘引擎

## 何时使用

- 用户说「要高级一点」「不要 AI 味」「想要手绘/版画/厚涂/拼贴/复古」。
- 同一支片需要统一视觉世界：ground、光、材质、字体、动效语言。
- 需要在「代码动画」和「手绘插画」之间选一条路线。

不适用：已经有明确品牌规范且不允许改；只需要单个图标或一张静图。

## 三条路线，只选一条

| 路线 | 适合 | 产出 | 代价 |
| --- | --- | --- | --- |
| mg-styles-15 | 10 秒 MG、产品动效、风格探索 | 提示词 + `window.renderAt(t)` 骨架 + headless 渲染脚本 | 每次产出不同，样片经两轮 rubric 修订；不含字体 |
| huashu-art-motion | 艺术绘画、知识解说、反 PPT | 36 种风格 + 9 种解说语法 + 验收脚本 | 中文技能文本；角色示范图不在 MIT 范围 |
| anidoodle | 手绘、版画、插画、互动网页 | 32 种确定性风格 + PNG/MP4/GIF/透明 WebM/单文件 HTML | 需 Playwright Chromium；可选 373MB 音色包 |

一次制作只启用一条主风格路线，其余只在需要特定能力时单点调用。

## 先写风格卡

| 字段 | 写什么 | 示例 |
| --- | --- | --- |
| 三个性格词 | 只能三个 | 冷静 / 精确 / 有一点旧 |
| Ground | 表面不是色块 | 暖灰纸纹，边缘有轻微暗角 |
| 光 | 方向、软硬、色温 | 左上 45° 柔光，6500K |
| 材质 | 至少一个真实材质 | 哑光纸、拉丝铝、玻璃 |
| 字体 | 中文/拉丁各一 | 思源黑体 + Mona Sans |
| 主色 | 一个强调色，一个含义 | 桃色 = 正在生成 |
| 动效 | 进入/退出/转场 | 从 1.04 缩回，退出加速 |
| 禁止 | 具体到能检查 | 不做紫蓝渐变、不做等宽卡片墙 |

风格卡写完再写分镜；分镜里的 `reference_svg` 必须体现 ground、光、字体和主色。

## mg-styles-15 的用法

- 仓库是提示词与算图骨架，不是 Skill。复制 `prompts/` 里的提示词，按 `window.renderAt(t)` 合约写单文件 HTML。
- 默认 10 秒、headless Chrome 渲染、`lib/audio` 含 103 组乐器取样。
- 同一提示词每次产出不同；先跑一版，再按 `rubric.md` 至少审两轮。
- 字体要自备商用授权，仓库不含字体文件。

## huashu-art-motion 的用法

- 适合「艺术绘画 + 解说」：名画厚涂、版画、拼贴、手绘示意。
- 先选 36 种风格之一，再选 9 种解说语法之一；`breakdown.py` 拆解、`qa.py` 验收、`film_gate.py` 反 PPT 门禁。
- 中文技能文本；角色示范图与 Clawd 同人片不得随 MIT 商用。

## anidoodle 的用法

- 纯函数 + 固定随机种子，同一份源码可输出 PNG、MP4、GIF、透明 WebM、单文件离线 HTML。
- 32 种手绘/版画风格，21 种配乐语汇；后端可选 playwright / html-player / remotion / hyperframes。
- 适合需要「确定复现」的手绘镜头：每次渲染同一帧结果一致。

## 输出格式

```text
**路线**：mg-styles-15 / huashu-art-motion / anidoodle
**风格卡**：性格词 / ground / 光 / 材质 / 字体 / 主色 / 动效 / 禁止
**参考图**：每镜一张 reference_svg 或风格样片
**验收**：rubric 两轮 / qa.py / film_gate.py
```

## 检查清单

- [ ] 全片只有一个 ground 逻辑、一个光逻辑、一个字体系统。
- [ ] 强调色只有一个含义，且全片不换含义。
- [ ] 字体有商用授权，且能离线解析。
- [ ] 风格样片不是拿别人的品牌片冒充自己的。
- [ ] 没有把三条路线的规则混在同一支片里。

## 反例与边界

- ❌ 用「电影感、高级感、氛围感」代替 ground、光和材质。
- ❌ 每镜换一种风格，最后像风格合集而不是一支片。
- ❌ 直接把参考片的字体、插画、角色打包交付。
- ❌ 把 mg-styles-15 当 Skill 安装；它没有 `SKILL.md`，只能复制提示词和骨架。

## Stepframe 里的位置

- 放在「0.5 风格配方」：先定风格卡，再写分镜与 `reference_svg`。
- 与 `src/features/skill/builtin/*.md` 的视觉风格 Skill 二选一：已有内置风格优先用内置，缺的再从这三条路线补。
- 安装：`npx skills add alchaincyf/huashu-art-motion -g`、`npx skills add alexgreensh/anidoodle -g`；mg-styles-15 复制仓库使用。
