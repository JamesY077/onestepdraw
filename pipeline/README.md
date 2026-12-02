# 动画成片流水线目录

```
pipeline/
  core/       # 分镜 / EDL / 语音转写解析 / ffmpeg 封装（运行时代码）
  remotion/   # 第 4、5 步成片工程（React + Remotion）
  vendor/     # 参考实现与许可，不直接参与打包
```

## vendor 来源

| 目录 | 来源 | 许可 | 使用方式 |
| --- | --- | --- | --- |
| `vendor/video-use` | [browser-use/video-use](https://github.com/browser-use/video-use) | MIT | 规则参考：30ms 音频淡入淡出、逐段 extract + `-c copy` 拼接、字幕最后叠加、±8% 自动调色。运行时代码在 `core/media.mjs` 中按同样规则重写，避免引入 Python 依赖。 |
| `vendor/video-shotcraft` | [Vincentwei1021/video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft) | MIT | 镜头卡与成片质感参考：`depth-layer-moves`、`karaoke-fill-sync`、闪切转场、颗粒/暗角/光扫。`remotion/src/Film.tsx` 按这些镜头卡的动效意图实现，未逐文件复制。 |

两个仓库的 `LICENSE` 都保留在原目录，二次分发时一并保留。

本地语音模型使用 whisper.cpp（MIT），由 `npm run setup:pipeline` 构建到 `.runtime/tools/asr`，权重落在 `.runtime/asr/models/stepframe-asr-v1.bin`，源码与权重不进入 git；打包时由 `npm run prepare:pipeline` 连同 Remotion bundle 一起塞进 App。上游来源与许可声明见 `pipeline/asr-notices/THIRD-PARTY-NOTICES.txt`，App 内不再出现上游引擎名。

`remotion/bundle` 是构建产物（已 gitignore）：打包机执行 `npm run prepare:pipeline` 生成，运行时只加载静态 bundle + `@remotion/renderer`，不在 App 里跑 webpack。

## 运行

```bash
npm run setup:pipeline    # 开发机：语音模型运行时 + 权重 + Remotion 编译依赖
npm run bundle:film       # 改了 remotion/src 后重建静态 bundle
npm run prepare:pipeline  # 打包前：校验语音模型并生成压缩后的 bundle
npm run serve             # 本地服务，含 /local/pipeline/*
```

详见 [`docs/animation-pipeline.md`](../docs/animation-pipeline.md)。
