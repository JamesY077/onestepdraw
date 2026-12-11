# 步帧 Skill 目录

这里存放会被应用直接加载的 Skill 文件。两类：

- `grill-me/SKILL.md`、`video-script/SKILL.md`：对话 Agent 的创作流程规范，构建时以 `?raw` 注入系统提示词。
- `library/*.md`：模板库「Skill 专区」里的内置蒸馏 Skill，由 `src/features/skill/library/builtin.ts` 读取。

## 来源与许可

| Skill | 来源 | 许可 |
| --- | --- | --- |
| `grill-me` | [mattpocock/skills](https://github.com/mattpocock/skills/tree/main/grill-me)（视频版由本项目改写） | MIT |
| `animation-pipeline` | 五阶段成片流水线（HyperFrames → 语音转写 → video-use → Remotion → video-shotcraft）；运行代码在 `pipeline/` 与 `server/local/pipeline.mjs` | MIT |
| `video-script` | 参考 [win4r/video-director](https://github.com/win4r/video-director) 的结构与时间观、`grill-me` 的提问协议，结合步帧单镜生成能力重写 | MIT |
| `library/cangjie-distill` | 改编自 [cangjie-skill](https://github.com/kangarooking/cangjie-skill) 的 RIA-TV++ 方法 | MIT |
| `library/system-prompt-design` | 参考 cangjie-skill 的 system-prompt-skills 蒸馏成果 | MIT |
| `library/reference-reanimate` | [NiazMorshed2007/reanimate](https://github.com/NiazMorshed2007/reanimate) | MIT |
| `library/motion-language` | [LottieFiles/motion-design-skill](https://github.com/LottieFiles/motion-design-skill) | MIT |
| `library/style-recipes` | [mg-styles-15](https://github.com/Vincentwei1021/mg-styles-15)、[huashu-art-motion](https://github.com/alchaincyf/huashu-art-motion)、[anidoodle](https://github.com/alexgreensh/anidoodle) | MIT（素材与字体按各自许可） |
| `library/blender-3d` | [EL4CTEO/blender-skills](https://github.com/EL4CTEO/blender-skills) | MIT |
| `library/cinetic-director` | [Leonxlnx/cinetic](https://github.com/Leonxlnx/cinetic) | MIT（Remotion 与音效另按各自许可） |
| `library/motion-qa` | [Tejashmakwana/motionmaxxing](https://github.com/Tejashmakwana/motionmaxxing) | Apache-2.0（内嵌 GSAP 为非开源许可） |
| `library/manim-math` | [ManimCommunity/manim](https://github.com/ManimCommunity/manim) | MIT |
| `library/three-effects` | [three.quarks](https://github.com/Alchemist0823/three.quarks)、[react-postprocessing](https://github.com/pmndrs/react-postprocessing) | MIT / Zlib |
| `library/effectcraft` | [storytold/effectcraft](https://github.com/storytold/effectcraft) | Apache-2.0 与 MIT 双许可 |
| `library/ffmpeg-toolkit` | [kajisho5/ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill) | MIT |
| `library/beat-sync` | [librosa](https://github.com/librosa/librosa)，方法已并入 `pipeline/vendor/video-shotcraft/references/music-beat-sync.md` | ISC |
| `library/audio-assets` | [Openverse API](https://api.openverse.org/v1/) | 音频按各自 CC 许可 |
| `library/word-timestamps` | [m-bain/whisperX](https://github.com/m-bain/whisperX) | BSD-2-Clause |
| `library/remotion-engine` | [remotion-dev/skills](https://github.com/remotion-dev/skills) | MIT（Remotion 本体按公司规模商用许可） |
| 其余 `library/*` | 依据公开的方法论框架重写为可执行步骤，不复制原文 | MIT |

## 写作约定

- 一份 Skill 只解决一类问题；结构固定为：何时使用 / 输入 / 步骤 / 输出格式 / 检查清单 / 反例与边界。
- 步骤必须能直接执行，带条件、阈值或判断信号。
- 不写书摘、读后感或作者角色扮演。
- 新增内置 Skill 后，在 `src/features/skill/library/builtin.ts` 的 `BUILTIN_META` 里补一条元数据（来源、类型、适用场景、领域）。
