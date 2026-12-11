---
name: Blender 3D 资产
description: 用 Blender 5.2+ 的 Agent Skills 做建模、UV、PBR、绑定、动画、灯光与渲染，输出 glTF/USD/PNG 序列，作为动画镜头里的 3D 素材。适用于产品、角色、场景、机械与手办。
license: MIT
source: https://github.com/EL4CTEO/blender-skills
---

# Blender 3D 资产

## 何时使用

- 镜头需要真实的 3D 产品、角色、场景、机械结构或手办，而不是 2D 插画。
- 需要可编辑的 3D 资产，后续要换角度、换材质、加动画。
- 需要 Cycles/EEVEE 的灯光、材质、景深或透明背景渲染。

不适用：一个简单图标、纯文字排版、2D 手绘就能表达的镜头。

## 前置

- Blender 5.2 LTS 或更高（在 5.3 验证）。
- Blender MCP 可选：有 MCP 时操作已打开的 Blender；没有时后台运行。
- 常用入口：`blender-core`（路由与 5.x API 规则）、`blender-hardsurface-modeling`、`blender-pbr-materials`、`blender-character-rigging`、`blender-animation`、`blender-rendering`、`blender-asset-qa`。

## 工作步骤

1. **写资产 brief**：用途、尺寸/比例、面数预算、材质、是否需要绑定/动画、交付格式、镜头角度。
2. **选技能链**：例如产品硬表面 → 硬表面建模 → UV → PBR 材质 → 灯光 → 渲染 → QA；角色 → 雕刻 → 重拓扑 → UV → 材质 → 绑定 → 动画 → 导出。
3. **先 blockout**：用简单几何定比例和构图，渲染一张低质量预览确认，再进细节。
4. **材质与灯光**：PBR 贴图检查色彩空间（sRGB / Non-Color）；产品用 Khronos PBR Neutral 或 Standard，叙事用 AgX；灯光先少而大。
5. **渲染与导出**：镜头内用 PNG 序列或透明背景；跨软件用 glTF/GLB、USD、FBX；输出前跑 `blender-asset-qa`，检查 Z-fighting、法线、权重、贴图丢失。
6. **导入 Stepframe**：把渲染结果作为该镜的 `source`；图片会自动补缓推，视频按 `sourceStart` 取段。

## 输出格式

```text
**资产**：名称 / 用途 / 面数
**文件**：.blend / .glb / .usd / PNG 序列
**渲染**：引擎 / 分辨率 / 采样 / 透明背景
**镜头**：机位、焦段、灯光、时长
**QA**：法线 / 权重 / 贴图 / Z-fighting / 浮空件
```

## 检查清单

- [ ] 比例和真实尺寸对得上，单位不是随意值。
- [ ] 法线朝外，没有反面和 Z-fighting。
- [ ] 贴图色彩空间正确，没有一片死黑或过曝。
- [ ] 角色权重没有撕裂，道具没有浮空。
- [ ] 渲染采样足够，透明背景边缘没有黑边。
- [ ] 导出的 glTF/USD 能在目标软件重新打开。

## 反例与边界

- ❌ 用 3D 做一个 2D 图标就能表达的镜头，成本和收益不匹配。
- ❌ 不做 blockout 直接堆细节，最后比例全错。
- ❌ 把带版权的角色、品牌模型直接商用。
- ❌ 在 Blender 5.1 上照抄 5.2 的 API。

## Stepframe 里的位置

- 放在「3. 按旁白时长准备画面」的素材准备：3D 渲染是镜头 source。
- 3D 镜头仍走同一条后期链：调色、字幕、动效分层不由 Blender 负责。
- 安装：`npx skills add EL4CTEO/blender-skills -g`；需要本机 Blender 5.2+。
