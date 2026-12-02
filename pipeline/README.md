# 动画成片流水线目录

```
pipeline/
  core/       # 分镜 / EDL / Whisper 解析 / ffmpeg 封装（运行时代码）
  remotion/   # 第 4、5 步成片工程（React + Remotion）
  vendor/     # 参考实现与许可，不直接参与打包
```

## vendor 来源

| 目录 | 来源 | 许可 | 使用方式 |
| --- | --- | --- | --- |
| `vendor/video-use` | [browser-use/video-use](https://github.com/browser-use/video-use) | MIT | 规则参考：30ms 音频淡入淡出、逐段 extract + `-c copy` 拼接、字幕最后叠加、±8% 自动调色。运行时代码在 `core/media.mjs` 中按同样规则重写，避免引入 Python 依赖。 |
| `vendor/video-shotcraft` | [Vincentwei1021/video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) | MIT | 镜头卡与成片质感参考：`depth-layer-moves`、`karaoke-fill-sync`、闪切转场、颗粒/暗角/光扫。`remotion/src/Film.tsx` 按这些镜头卡的动效意图实现，未逐文件复制。 |

两个仓库的 `LICENSE` 都保留在原目录，二次分发时一并保留。

Whisper 使用 [ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)（MIT），由 `npm run setup:pipeline` 构建到 `.runtime/tools/whisper`，源码与模型不进入 git。

## 运行

```bash
npm run setup:pipeline   # Whisper + 模型 + Remotion 依赖
npm run serve            # 本地服务，含 /local/pipeline/*
```

详见 [`docs/animation-pipeline.md`](../docs/animation-pipeline.md)。
