---
name: 音乐卡点
description: 用 librosa 把 BGM 拆成真实 BPM、相位与鼓点网格，让转场、关键动效和字幕切点落在拍上，并在渲后回测误差。适用于强节奏宣传片、卡点混剪、产品预告。
license: ISC（librosa）
source: https://github.com/librosa/librosa
---

# 音乐卡点

## 何时使用

- 用户给了 BGM，要求「卡点」「踩鼓」「跟着节奏切」。
- 成片被说「节奏不对」「差半拍」「动效和音乐两张皮」。
- 需要用音乐结构决定分镜长度，而不是先剪完再硬凑。

不适用：无音乐或音乐很弱的叙事片；用户明确要求自由节奏。

## 铁律

1. **音乐先行**：网格没验收，不设计分镜。
2. **浮点秒记录**：全程用秒，换算成帧只发生在进渲染的最后一步。
3. **不删文案**：时长对不上时改时间参数，不改用户字稿。
4. **不许猜 BPM**：`beat_track` 的 tempo 标量可能偏 2% 以上，必须用 beat 序列做最小二乘拟合。

## 工作步骤

1. **取网格**：`librosa.load` → `librosa.beat.beat_track(units="time")` → 对 beat 序列拟合直线 `t_i = t0 + i*T`，得真实 BPM 与相位。
2. **验收残差**：残差 ≤ ±15ms 视为可信；否则分段拟合或先分离鼓 stem。
3. **查半倍/双倍**：0.5x / 1x / 2x 三个候选各算鼓点覆盖率，取最高；不看听感。
4. **标结构**：标出 intro / verse / build / drop / outro，决定哪段留给标题、哪段给功能演示。
5. **排时间线**：每个切点、关键动效、字幕出现都锚到拍号；落点留 0.6–1.4 秒 resolved hold。
6. **渲后回测**：抽切点附近帧，测实际误差；目标 ≤3 帧，实测常见 ≤2.2 帧。

## 命令行

```bash
uv run --with librosa --with scipy --python 3.11 python - <<'PY'
import numpy as np, librosa
y, sr = librosa.load("bgm.mp3", sr=None, mono=True)
_, beats = librosa.beat.beat_track(y=y, sr=sr, tightness=400, units="time")
i = np.arange(len(beats))
A = np.vstack([i, np.ones_like(i)]).T
(T, t0), *_ = np.linalg.lstsq(A, beats, rcond=None)
print(f"BPM={60/T:.2f} t0={t0:.4f} 残差±{np.abs(beats-(t0+i*T)).max()*1000:.0f}ms")
PY
```

本项目已有完整方法论：`pipeline/vendor/video-shotcraft/references/music-beat-sync.md`。

## 输出格式

```text
**BGM**：文件 / 时长 / 采样率
**网格**：BPM / t0 / 残差 / 候选倍数结论
**结构**：intro 0–4s / build 4–8s / drop 8–16s ...
**切点表**：镜号 / 入点 / 出点 / 落在第几拍
**回测**：最大误差 X 帧
```

## 检查清单

- [ ] BPM 来自拟合，不是 `beat_track` 标量。
- [ ] 残差与倍数歧义都写进产物。
- [ ] 每个切点能说出落在第几拍。
- [ ] 标题与关键字幕避开 drop 的第一次重击。
- [ ] 渲后回测误差 ≤3 帧，超出时说明原因。

## 反例与边界

- ❌ 用脚打拍子估 BPM。
- ❌ 先剪完再找音乐，切点全靠拖。
- ❌ 为了卡点删掉用户一句文案。
- ❌ 全程每个镜头都卡点，观众会疲劳；留几拍呼吸。

## Stepframe 里的位置

- 放在「0.5 文案与配音」之后、「1. 分镜规划」之前：先定音乐网格，再定镜头长度。
- 旁白优先：人声句读与鼓点冲突时，保人声，切点让位。
- 依赖：本机 librosa 1.0 已可用；无 librosa 时退化为手动标拍并说明。
