# 创作流程 Skill（平台内置）

这套 Skill 把「一句话 → 成片」拆成 9 个可替换的环节。每个环节都有平台默认 Skill，设置页的「创作流程」时间轴可以逐环换成 Skill 库或自己上传的 Skill。

| 环节 | 默认 Skill | 解决的问题 |
| --- | --- | --- |
| 1 需求澄清 | `Stepframe-需求澄清` | 用最少的提问拿到可开机的创作简报 |
| 2 导演构思 | `Stepframe-导演构思` | 命题、五个锚点、情绪曲线、视觉规则 |
| 3 剧本与分镜 | `Stepframe-剧本分镜` | beat sheet、分镜卡、覆盖与节奏 |
| 4 视觉设定 | `Stepframe-视觉设定` | 角色/场景/道具/色彩/连戏锁 |
| 5 关键帧预演 | `Stepframe-关键帧` | 首帧与转折帧，先静后动 |
| 6 视频生成 | `Stepframe-视频生成` | 单镜运动语法、真实速度、失败排查 |
| 7 声音与旁白 | `Stepframe-声音旁白` | 环境/音效/音乐/旁白与字幕 |
| 8 剪辑与字幕 | `Stepframe-剪辑字幕` | 切点、入出点、节奏、响度 |
| 9 成片审查 | `Stepframe-成片审查` | 六项审查、抽帧、最小修复、交付 |

这 9 个名字就是设置页里显示的官方 Skill 名（`skills/pipeline/*.md` 的 frontmatter `name`）。

## 来源与融合

- [zenstory-ai/drama-skills](https://github.com/zenstory-ai/drama-skills)：阶段文档、连戏锁、先预览确认再批量生成、成片审查。
- [smixs/visual-skills](https://github.com/smixs/visual-skills)：先戏剧后语法、五个锚点、镜头卡与保留率检查。
- [wuwangzhang1216/DirectorSKILL](https://github.com/wuwangzhang1216/DirectorSKILL)：beats、导演书、调度、镜头覆盖、连续性圣经、QC 修复循环。
- [win4r/video-director](https://github.com/win4r/video-director)：分阶段门禁、用数字计划、成片测量。
- [AustinZ21/cinematic-skills](https://github.com/AustinZ21/cinematic-skills)：镜头起点/运动/落点与“绝不能变”的约束。
- [mattpocock/skills/grill-me](https://github.com/mattpocock/skills/tree/main/grill-me)：一次一问、三选项加推荐。

所有正文都按步帧的平台事实重写：单镜 4–15 秒、多镜多次生成、先分镜确认再付费生成、速度来自真实运动。
