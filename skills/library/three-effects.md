---
name: Three.js 粒子与后期
description: 用 three.quarks 做粒子/烟火/爆炸/彩带，用 react-postprocessing 或 postprocessing 做 Bloom、景深、暗角、色差与调色，用 Tweakpane 实时调参并把最终数值写回代码。
license: MIT（three.quarks、react-postprocessing、Tweakpane）；postprocessing 为 Zlib
source: https://github.com/Alchemist0823/three.quarks · https://github.com/pmndrs/react-postprocessing · https://github.com/cocopon/tweakpane
---

# Three.js 粒子与后期

## 何时使用

- 镜头需要粒子：火花、烟尘、魔法、爆炸、彩带、星光、流体感。
- 需要电影感后期：Bloom、景深、暗角、色差、噪点、LUT、god rays、glitch。
- 需要实时调参，调好后把数值固定进代码。

不适用：纯 2D 动画；后期已经由 Stepframe 的 video-shotcraft 完成且足够。

## 三件工具的分工

| 工具 | 做什么 | 什么时候用 |
| --- | --- | --- |
| three.quarks | 粒子系统、发射器、行为、子发射器、拖尾、网格粒子、软粒子 | 需要真实粒子模拟 |
| react-postprocessing | `@react-three/postprocessing`，R3F 的 EffectComposer 封装 | 项目是 React + R3F |
| postprocessing | 底层库，EffectPass 合并多个效果 | 纯 Three.js，不用 React |
| Tweakpane | 零依赖参数面板 | 调参阶段，不进入最终交付 |

## three.quarks 的确定性写法

three.quarks 是实时库，内部调用 `Math.random`，没有种子；直接按帧 seek 每次结果不同。渲染前必须：

```js
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
Math.random = mulberry32(1234);

const batch = new BatchedRenderer();
scene.add(batch);
// 从第 0 帧开始，用固定 delta 步进，不按墙钟时间
for (let f = 0; f <= frame; f++) batch.update(1 / FPS);
```

需要任意帧可跳转时，缓存每帧状态，或把粒子层单独渲染成 PNG 序列再合成。

## 后期写法

R3F：

```jsx
<EffectComposer multisampling={4}>
  <Bloom intensity={0.8} luminanceThreshold={0.6} mipmapBlur />
  <Vignette darkness={0.35} offset={0.3} />
  <Noise opacity={0.04} />
</EffectComposer>
```

纯 Three.js：

```js
import { EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect } from 'postprocessing'
const composer = new EffectComposer(renderer)
composer.addPass(new RenderPass(scene, camera))
composer.addPass(new EffectPass(camera, new BloomEffect({ intensity: 0.8 }), new VignetteEffect({ darkness: 0.35 })))
composer.render(1 / FPS)
```

规则：一个 EffectPass 合并效果，不要串很多全屏 pass；后期不能盖住字幕和主体。

## Tweakpane 的用法

- 调参阶段挂一个面板：强度、阈值、颜色、速度。
- 调好后把数值写回代码常量，交付里不保留面板。
- v4 起是纯 ESM；旧 CommonJS 工程用 v3.x。

## 输出格式

```text
**特效**：粒子 / Bloom / 景深 / 暗角 / 色差
**实现**：three.quarks / postprocessing / R3F
**确定性**：种子 / 固定 delta / 帧缓存
**参数**：最终写回代码的数值
**性能**：draw calls / 分辨率 / 移动端降级
```

## 检查清单

- [ ] 粒子有种子，固定 delta，可逐帧复现。
- [ ] 后期不压字幕，不把主体糊掉。
- [ ] 颜色空间正确（线性 → sRGB），WebGPU 与 WebGL 亮度一致。
- [ ] 移动端有降级：关 Bloom、降粒子数、降分辨率。
- [ ] Tweakpane 只存在于调参版本，交付版本已移除。

## 反例与边界

- ❌ 用 `Math.random` 直接跑粒子，渲染两次结果不同还说「随机感」。
- ❌ 每个效果一个 pass，帧率掉一半。
- ❌ Bloom 开到全屏发白，字幕看不清。
- ❌ 纯 Three.js 项目硬装 `@react-three/postprocessing`，它只适用于 R3F。

## Stepframe 里的位置

- 放在「5. 字幕与基础动画」或「6. 动效优化」：粒子与后期是视觉层，不改变配音与切点。
- 粒子层可以单独渲染成 PNG 序列，再由 Stepframe 合成，保证可复现。
- 安装（在具体工程里，不装进 App 主包）：`npm install three.quarks @react-three/postprocessing tweakpane`。
