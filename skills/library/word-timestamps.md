---
name: 逐词时间戳
description: 用 WhisperX 做词级强制对齐：转写、按词切分、拿到每个词的开口与结束时间，再人工补齐年份、价格、专有名词。适用于字幕逐字时间、口播卡点与多语言字幕。
license: BSD-2-Clause（WhisperX）
source: https://github.com/m-bain/whisperX
---

# 逐词时间戳

## 何时使用

- 需要逐字字幕，而不是整句一条：卡拉 OK 填充、逐词高亮、口播卡点。
- 旁白里有年份、价格、型号、专有名词，ASR 容易写错或时间漂移。
- 需要词级时间做镜头切点，而不是按字数估算。

不适用：没有音轨；只需要整句字幕；已经拿到可信的词级 `words`。

## 前置

- Python 3.9–3.11、ffmpeg；PyTorch。
- `pip install whisperx` 或隔离环境 `uv tool install whisperx`。
- macOS CPU 跑法：`--compute_type int8 --device cpu`；有 CUDA 时再开 `--device cuda`。
- 本项目桌面版已内置语音模型，本 Skill 用于需要词级对齐或校对的场景，不替代内置转写。

## 工作步骤

1. **规范音频**：16kHz 单声道 WAV，去爆音，保留原始开口前的静音（对齐需要）。
2. **转写**：`whisperx audio.wav --model large-v3 --language zh --compute_type int8 --device cpu --output_format json`。
3. **对齐**：加 `--align_model` 与语言参数跑强制对齐，输出词级 `start/end`。
4. **校对**：逐条读数字、年份、价格、专有名词；错字改文本但保留时间，时间明显错位才手动调整。
5. **导出**：转成 `words[]`（词、start、end、置信度）与 SRT；整句边界取首词 start 与末词 end。
6. **回写**：把 `words` 交给字幕与切点逻辑；切点仍落在句读，不切在词中间。

## 输出格式

```text
**音频**：文件 / 采样率 / 时长
**模型**：large-v3 / 对齐模型 / 设备
**词表**：word, start, end, score
**校对**：改了哪些词，为什么
**产物**：transcript.json / subtitles.srt
```

## 检查清单

- [ ] 词级时间单调不减，没有负时长。
- [ ] 数字、年份、价格、专名逐条人工核对。
- [ ] 首词 start 与末词 end 覆盖整句，不留空尾。
- [ ] 语言参数与实际口播一致，没有中英混跑错模型。
- [ ] 词表与音频总长对得上。

## 反例与边界

- ❌ 用 ASR 的整句时间按字数均分，冒充逐词时间。
- ❌ 直接信任数字转写，不核对「2024」与「20204」。
- ❌ 在词中间切镜，观众听到半句话。
- ❌ 把 WhisperX 的原始输出直接当最终字幕，不做标点与断行。

## Stepframe 里的位置

- 放在「2. 语音转写」：与内置语音模型二选一；需要词级精度时用 WhisperX，得到 `words[]` 后再进对齐与字幕。
- 与 `pipeline/core/align.mjs` 配合：逐句 `voiceStart` 仍优先于 ASR 时间。
- 降级：WhisperX 不可用时回退内置转写，并说明词级时间来自整句估算。
