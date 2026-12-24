# 创作流程 Skill（平台内置）

这套 Skill 把「一句话 → 成片」拆成 9 个可替换的环节。每个环节都有平台默认 Skill，设置页的「创作流程」时间轴可以逐环换成 Skill 专区或自己上传的 Skill。

| 环节 | 默认 Skill | 解决的问题 |
| --- | --- | --- |
| 1 需求澄清 | `Stepframe-需求澄清` | 用最少的提问拿到可开机的创作简报，并盘点路线 |
| 2 导演构思 | `Stepframe-导演构思` | 命题、五个锚点、情绪曲线、视觉规则、风格路线 |
| 3 剧本与分镜 | `Stepframe-剧本分镜` | beat sheet、分镜卡、覆盖与节奏 |
| 4 视觉设定 | `Stepframe-视觉设定` | 角色/场景/道具/色彩/连戏锁，3D 与字体资产 |
| 5 关键帧预演 | `Stepframe-关键帧` | 首帧、转折帧与最终帧，先静后动 |
| 6 视频生成 | `Stepframe-视频生成` | 单镜运动语法、真实速度，动效与合成路线 |
| 7 声音与旁白 | `Stepframe-声音旁白` | 三层声音、配音、逐词对齐、音乐卡点、音效授权 |
| 8 剪辑与字幕 | `Stepframe-剪辑字幕` | 切点、入出点、字幕、响度与平台导出 |
| 9 成片审查 | `Stepframe-成片审查` | 六项审查、抽帧、动效品控、最小修复、交付 |

这 9 个名字就是设置页里显示的官方 Skill 名（`skills/pipeline/*.md` 的 frontmatter `name`）。

## 关键 Skill 在流程里的位置

Skill 专区里的工具型 Skill 不是独立阶段，而是挂在对应环节按需启用。完整对照如下：

| 环节 | 可调用的 Skill 专区 Skill | 作用 |
| --- | --- | --- |
| 1 需求澄清 | — | 只盘点路线，不调工具 |
| 2 导演构思 | 风格配方与手绘引擎、参考动画复刻、动效语言、发布片导演 | 定风格路线、拆参考动效、定全片运动规则 |
| 3 剧本与分镜 | 发布片导演、低帧动态绘本、vibe 知识图解、合成器分镜 | 节拍结构、图文格式与合成镜头拆分 |
| 4 视觉设定 | Blender 3D 资产、风格配方与手绘引擎、电影片头字设计、动态艺术签名 | 3D 资产、手绘规则、片名字形锚点 |
| 5 关键帧预演 | Blender 3D 资产、公式动画（Manim）、合成器分镜、参考动画复刻 | 3D 渲染首帧、公式首帧、合成首帧 |
| 6 视频生成 | 动效语言、Remotion 工程、Three.js 粒子与后期、合成器分镜、公式动画、Blender 3D 资产、发布片导演 | 动效与合成的素材生产 |
| 7 声音与旁白 | **逐词时间戳（WhisperX）**、音乐卡点（librosa）、开放音效检索（Openverse） | 词级时间、真实拍点、可商用音效 |
| 8 剪辑与字幕 | 逐词时间戳（WhisperX）、Remotion 工程、本地转码与质检（FFmpeg）、音乐卡点、动效语言 | 字幕时间、字幕动画、转码与响度 |
| 9 成片审查 | 动效品控（G0–G5）、本地转码与质检（FFmpeg）、逐词时间戳、发布片导演、风格配方 | 死帧与可读性、成片规格、字幕逐词核对 |

规则：工具型 Skill 只交方法、素材或参数；同一支片只用一个主导演；声画冲突时保人声。

## 引擎路由（全流程统一，默认路径与显式指令优先）

- 默认链路：AIGC 模式优先 AIGC 图片 / 视频生成，动画模式优先动画分镜与可编辑动效工程；默认链路只决定工具排序，不是权限边界。
- 全权限开放：所有模式与引擎共享完整工具集与推荐创作流程，无需切换模式，也不存在只读工具子集。
- 用户本轮明确指定引擎时以用户为准（包括写在选中片段修改意见里的话），优先级高于当前模式和片段类型；点名某镜只覆盖该镜，其余镜头保持默认，允许逐镜混合引擎。
- 选中时间轴片段时按片段真实类型处理，所有模式都可直接处理图片/视频/音频/动效工程/代码动画片段；同一轮可以混选不同类型片段，宿主按类型分别处理，不再拒绝混选或要求用户分开选择。用户明确要求把选中动画片段改用 AIGC 时，无需切换模式，直接走 AIGC 视频模型（默认跟随设置页「视频模型」，初始 HappyWan）原位替换并清除旧工程绑定（`motionId`）。完整规则见第 6 环 `06-video.md`。

## 不再进入流程的 Skill

「疯传」「影响力」「第一性原理」「多元思维模型」「AI 项目评估」「1000 个铁粉」「系统提示词设计」「内容蒸馏」这些方法论 Skill 与成片流程无关，已从 Skill 专区移除；「GIF 工厂创作路由」「文章封面配色」属于旧的路由与配色辅助，也一并移除。

## 来源与融合

- [zenstory-ai/drama-skills](https://github.com/zenstory-ai/drama-skills)：阶段文档、连戏锁、先预览确认再批量生成、成片审查。
- [smixs/visual-skills](https://github.com/smixs/visual-skills)：先戏剧后语法、五个锚点、镜头卡与保留率检查。
- [wuwangzhang1216/DirectorSKILL](https://github.com/wuwangzhang1216/DirectorSKILL)：beats、导演书、调度、镜头覆盖、连续性圣经、QC 修复循环。
- [win4r/video-director](https://github.com/win4r/video-director)：分阶段门禁、用数字计划、成片测量。
- [AustinZ21/cinematic-skills](https://github.com/AustinZ21/cinematic-skills)：镜头起点/运动/落点与“绝不能变”的约束。
- [mattpocock/skills/grill-me](https://github.com/mattpocock/skills/tree/main/grill-me)：一次一问、三选项加推荐。
- [m-bain/whisperX](https://github.com/m-bain/whisperX)：词级强制对齐，字幕与切点的真实时间来源。
- [librosa](https://github.com/librosa/librosa)：BPM 与相位，音乐卡点。
- [kajisho5/ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill)：带契约的本地转码与成片检查。

所有正文都按步帧的平台事实重写：单镜 4–15 秒、多镜多次生成、先分镜确认再付费生成、速度来自真实运动。
