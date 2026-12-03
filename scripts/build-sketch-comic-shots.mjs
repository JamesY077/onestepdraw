/**
 * 速写美漫（sketch comic）分镜生成器
 * ------------------------------------------------------------------
 * 把「阿墨的速写本」这支片的动效工程整体重写成同一种手绘语言：
 * 铅笔草稿纸、粗糙墨线、排线阴影、报纸网点、薄涂水彩。
 *
 * 用法：
 *   node scripts/build-sketch-comic-shots.mjs            # 写入本机 App 数据目录
 *   ONESTEP_DATA_DIR=/path/to/data node scripts/...      # 指到别的数据目录
 *
 * 说明：AIGC 分镜（S03/S05/S07/S09）会引用 assets/panel-sXX.png，
 * 图片由 generate-sketch-comic-panels.mjs 生成；缺图时只显示纸面和外框，不会报错。
 */

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const dataDir = process.env.ONESTEP_DATA_DIR
  ? path.resolve(process.env.ONESTEP_DATA_DIR)
  : path.join(os.homedir(), 'Library', 'Application Support', 'Stepframe', 'data')

const INK = '#1c1a17'
const PAPER = '#f3ecdc'
const CREAM = '#f7f1e2'
const OCHRE = '#e0a63c'
const BRICK = '#bf4a3f'
const BLUE = '#3f6f9e'
const SAGE = '#7d8f6a'
const PENCIL = '#7a7061'

const FONT = "CNSans, 'Hiragino Sans GB', 'Heiti SC', sans-serif"

const PROJECTS = {
  S01: 'motion_e49294ff88b247d6',
  S02: 'motion_d964c5556cea4a4e',
  S03: 'motion_8ad6e87f00214182',
  S04: 'motion_521d09c510b1479a',
  S05: 'motion_1a7ffe8f9c234a44',
  S06: 'motion_e4c90bd2626b4f01',
  S07: 'motion_70559eb870e644d3',
  S08: 'motion_863aead903c046f9',
  S09: 'motion_30b8723970544987',
  S10: 'motion_15bd5820d38942a7',
}

const LOGO = 'assets/uploads/ffbd0b66-1796198995531-jm75kr-AI%20Ping_logo.svg'

const DEFS = `
    <defs>
      <pattern id="ht" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(-26)">
        <path d="M0 0V11" stroke="${INK}" stroke-width="1.1" opacity="0.17"/>
      </pattern>
      <pattern id="htx" width="13" height="13" patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
        <path d="M0 0V13" stroke="${INK}" stroke-width="1" opacity="0.10"/>
      </pattern>
      <pattern id="dots" width="13" height="13" patternUnits="userSpaceOnUse">
        <circle cx="2.8" cy="2.8" r="1.15" fill="${INK}" opacity="0.10"/>
      </pattern>
      <pattern id="dotsCoarse" width="9" height="9" patternUnits="userSpaceOnUse">
        <circle cx="2.6" cy="2.6" r="1.7" fill="${INK}" opacity="0.16"/>
      </pattern>
      <filter id="rough" x="-3%" y="-3%" width="106%" height="106%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="0.013 0.019" numOctaves="2" seed="17" result="noise"/>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.4" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
    </defs>`

const PAPER_GROUP = `
    <g id="paper">
      <rect width="1920" height="1080" fill="${PAPER}"/>
      <rect width="1920" height="1080" fill="url(#dots)" opacity="0.75"/>
      <rect width="1920" height="1080" fill="url(#ht)" opacity="0.55"/>
      <rect width="1920" height="1080" fill="url(#htx)" opacity="0.5"/>
      <path d="M64 54 Q960 46 1858 56 Q1864 540 1856 1024 Q960 1032 66 1022 Q56 540 64 54 Z"
            fill="none" stroke="${PENCIL}" stroke-width="2" opacity="0.32"/>
      <g stroke="${PENCIL}" stroke-width="1.4" opacity="0.13" fill="none" stroke-linecap="round">
        <path d="M-40 880 L1980 620"/>
        <path d="M-40 940 L1980 700"/>
        <path d="M180 1120 L520 -40"/>
        <path d="M1500 1120 L1840 -40"/>
      </g>
      <g fill="url(#ht)" opacity="0.25">
        <ellipse cx="1648" cy="196" rx="86" ry="26" transform="rotate(-14 1648 196)"/>
        <ellipse cx="250" cy="884" rx="96" ry="24" transform="rotate(9 250 884)"/>
      </g>
    </g>`

const CSS = `
  @font-face { font-family: 'CNSans'; src: local('Hiragino Sans GB'), local('Heiti SC'), local('Microsoft YaHei'); }
  @font-face { font-family: 'HandLat'; src: local('Marker Felt'), local('Comic Sans MS'), local('Chalkboard SE'); }
  html, body { margin: 0; background: ${PAPER}; }
  * { box-sizing: border-box; }
  #root { position: relative; width: 1920px; height: 1080px; overflow: hidden; background: ${PAPER}; }
  #root > svg { position: absolute; left: 0; top: 0; width: 1920px; height: 1080px; }
  /* 手绘感：用极轻的湍流位移把直线墨边变成铅笔线的微颤，不影响可读性。 */
  #art > g:not(#paper) { filter: url(#rough); }
  #paperGrain {
    position: absolute; inset: 0; pointer-events: none; z-index: 4; opacity: 0.55;
    background-image:
      radial-gradient(circle at 16% 20%, rgba(255,255,255,0.55), transparent 46%),
      radial-gradient(circle at 84% 80%, rgba(120,100,70,0.16), transparent 54%),
      repeating-linear-gradient(-33deg, rgba(28,26,23,0.05) 0 1px, transparent 1px 8px),
      repeating-linear-gradient(21deg, rgba(28,26,23,0.03) 0 1px, transparent 1px 11px);
  }
  .label { position: absolute; z-index: 6; font-family: 'CNSans', 'HandLat', sans-serif; font-weight: 700; color: ${INK}; opacity: 0.6; }
  #pageTag { left: 98px; top: 26px; font-size: 22px; letter-spacing: 0.26em; transform: rotate(-1.4deg); }
  #logo { position: absolute; z-index: 6; left: 1678px; top: 20px; width: 164px; height: auto; opacity: 0.9; }`

function page({ title, duration, art, script, pageTag, logo = true }) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${title}</title>
<style>${CSS}
</style>
</head>
<body>
<div id="root" data-composition-id="main" data-start="0" data-duration="${duration}" data-width="1920" data-height="1080">
  <section class="clip" id="shot-clip" data-start="0" data-duration="${duration}" data-track-index="1" style="position:absolute;inset:0"></section>
  <svg id="art" viewBox="0 0 1920 1080" xmlns="http://www.w3.org/2000/svg">${DEFS}${PAPER_GROUP}
${art}
  </svg>
  <div id="paperGrain"></div>
  ${logo ? `<img id="logo" src="${LOGO}" alt="AI Ping" />` : ''}
  ${pageTag ? `<div class="label" id="pageTag">${pageTag}</div>` : ''}
</div>
<script src="assets/gsap.min.js"></script>
<script>
${script}
</script>
</body>
</html>
`
}

/* ---------------------------------------------------------------- S01 封面 */
const s01 = page({
  title: 'S01 阿墨的速写本 · 封面',
  duration: 6,
  pageTag: 'SKETCHBOOK · 01',
  art: `
    <g id="cover" transform="rotate(-1.1 928 500)">
      <rect x="522" y="252" width="896" height="556" fill="${INK}" opacity="0.13"/>
      <rect x="500" y="232" width="896" height="556" fill="${CREAM}" stroke="${INK}" stroke-width="3" opacity="0.5"/>
      <rect x="489" y="221" width="896" height="556" fill="${CREAM}" stroke="${INK}" stroke-width="4" opacity="0.75"/>
      <rect x="478" y="210" width="896" height="556" fill="${CREAM}" stroke="${INK}" stroke-width="7"/>
      <rect x="485" y="217" width="882" height="542" fill="none" stroke="${INK}" stroke-width="2" opacity="0.22"/>
      <path d="M478 212 Q700 208 926 210 Q1160 212 1374 208 L1372 338 Q1180 332 946 336 Q700 340 480 336 Z"
            fill="${OCHRE}" stroke="${INK}" stroke-width="7"/>
      <path d="M486 330 Q720 324 950 328 Q1180 332 1368 326" stroke="${INK}" stroke-width="2.5" opacity="0.3" fill="none"/>
      <text x="926" y="306" text-anchor="middle" font-family="${FONT}" font-size="86" font-weight="700" fill="${INK}" transform="rotate(-0.6 926 306)">阿墨的速写本</text>
      <text x="926" y="424" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="700" fill="${INK}" opacity="0.86">第一话 · 灵感枯竭</text>
      <g id="rules" fill="none" stroke="${INK}" stroke-width="4.5" stroke-linecap="round" opacity="0.5">
        <path d="M624 512 Q820 505 1082 514"/>
        <path d="M624 586 Q800 581 1046 590"/>
      </g>
      <rect x="492" y="344" width="866" height="410" fill="url(#ht)" opacity="0.28"/>
      <rect x="492" y="344" width="866" height="410" fill="url(#dots)" opacity="0.5"/>
      <g id="avatar" fill="none" stroke="${INK}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="1182" cy="606" r="68"/>
        <path d="M1126 562 q22 -26 54 -12 q30 -20 58 10"/>
        <path d="M1156 534 l14 -26 l10 22"/>
        <circle cx="1159" cy="600" r="17"/>
        <circle cx="1207" cy="600" r="17"/>
        <path d="M1176 600 h14"/>
        <path d="M1162 642 q20 14 42 0"/>
        <path d="M1120 676 q62 22 124 0"/>
        <path d="M1136 690 q46 38 92 0" opacity="0.45"/>
      </g>
      <path d="M640 664 Q760 654 862 664 Q760 682 640 664 Z" fill="url(#ht)" stroke="${INK}" stroke-width="2.5" opacity="0.65"/>
      <text x="624" y="742" font-family="${FONT}" font-size="24" font-weight="700" letter-spacing="3" fill="${PENCIL}" opacity="0.8">PAGE 01 / DRAFT</text>
      <path d="M1360 210 L1374 210 L1374 262 Z" fill="${PAPER}" stroke="${INK}" stroke-width="3"/>
    </g>
    <g id="doodles">
      <path d="M1524 320 l13 27 30 3 -22 21 6 30 -27 -15 -27 15 6 -30 -22 -21 30 -3 Z"
            fill="none" stroke="${BRICK}" stroke-width="5" stroke-linejoin="round"/>
      <circle cx="1566" cy="806" r="62" fill="none" stroke="${PENCIL}" stroke-width="5" opacity="0.34"/>
      <circle cx="1566" cy="806" r="52" fill="none" stroke="${PENCIL}" stroke-width="3" opacity="0.18"/>
      <path d="M1462 906 q46 -18 96 0" fill="none" stroke="${PENCIL}" stroke-width="3" opacity="0.3"/>
    </g>
    <g id="rings" fill="${CREAM}" stroke="${INK}" stroke-width="5">
      <circle cx="478" cy="268" r="15"/><circle cx="478" cy="348" r="15"/>
      <circle cx="478" cy="428" r="15"/><circle cx="478" cy="508" r="15"/>
      <circle cx="478" cy="588" r="15"/><circle cx="478" cy="668" r="15"/>
    </g>
    <text x="960" y="884" text-anchor="middle" font-family="${FONT}" font-size="38" fill="${INK}" opacity="0.66">翻开第一页，故事从一张白纸开始</text>`,
  script: `  gsap.set('#cover', { scale: 1.045, transformOrigin: '928px 500px' });
  gsap.set('#rings circle', { scale: 0, transformOrigin: 'center center' });
  gsap.set('#rules path', { strokeDasharray: 660, strokeDashoffset: 660 });
  gsap.set('#doodles', { opacity: 0 });
  gsap.set('#avatar', { opacity: 0, y: 10 });
  gsap.set('#avatar path, #avatar circle', { strokeDasharray: 460, strokeDashoffset: 460 });

  const tl = gsap.timeline({ paused: true });
  tl.to('#cover', { scale: 1, duration: 0.42, ease: 'power2.out' }, 0.05);
  tl.to('#rings circle', { scale: 1, duration: 0.26, ease: 'power2.out', stagger: 0.07 }, 0.34);
  tl.to('#rules path', { strokeDashoffset: 0, duration: 0.4, ease: 'power2.out', stagger: 0.09 }, 0.72);
  tl.to('#avatar', { opacity: 1, y: 0, duration: 0.25, ease: 'power1.out' }, 1.0)
    .to('#avatar path, #avatar circle', { strokeDashoffset: 0, duration: 0.55, ease: 'power1.inOut', stagger: 0.05 }, 1.02);
  tl.to('#doodles', { opacity: 1, duration: 0.45, ease: 'power1.out' }, 1.15);
  tl.to('#logo', { opacity: 0.92, duration: 0.35, ease: 'power2.out' }, 1.35);

  window.__timelines = { main: tl };`,
})

/* ------------------------------------------------------------ S02 三个问题 */
const s02 = page({
  title: 'S02 速写本第一页 · 三个问题',
  duration: 5,
  pageTag: 'SKETCHBOOK · 02',
  art: `
    <g id="spread">
      <path d="M250 148 Q600 138 946 150 L950 926 Q600 936 246 924 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M974 150 Q1310 138 1674 148 L1678 924 Q1310 936 970 926 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M950 150 L970 150 L974 926 L950 926 Z" fill="${INK}" opacity="0.16"/>
      <path d="M262 160 Q600 152 934 162 M980 162 Q1310 152 1662 160" stroke="${PENCIL}" stroke-width="2" opacity="0.35" fill="none"/>
      <text x="318" y="256" font-family="${FONT}" font-size="56" font-weight="700" fill="${INK}">先问三个问题</text>
      <path d="M318 278 Q470 272 620 280" stroke="${BRICK}" stroke-width="6" stroke-linecap="round" fill="none"/>
    </g>
    <g id="card1" transform="rotate(-0.8 580 404)">
      <path d="M312 326 L852 320 L856 480 L306 486 Z" fill="${OCHRE}" stroke="${INK}" stroke-width="6"/>
      <path d="M386 436 L452 352 L424 402 L462 402 L398 486 L416 438 Z" fill="${INK}"/>
      <text x="500" y="424" font-family="${FONT}" font-size="50" font-weight="700" fill="${INK}">哪个快？</text>
    </g>
    <g id="card2" transform="rotate(0.7 580 596)">
      <path d="M306 516 L856 510 L852 668 L312 674 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <circle cx="426" cy="588" r="42" fill="none" stroke="${INK}" stroke-width="5"/>
      <text x="426" y="606" text-anchor="middle" font-family="${FONT}" font-size="50" font-weight="700" fill="${INK}">¥</text>
      <text x="500" y="612" font-family="${FONT}" font-size="50" font-weight="700" fill="${INK}">哪个便宜？</text>
    </g>
    <g id="card3" transform="rotate(-0.6 580 778)">
      <path d="M312 704 L852 698 L856 852 L306 858 Z" fill="${BLUE}" stroke="${INK}" stroke-width="6"/>
      <path d="M430 728 L470 744 V786 C470 818 450 834 430 846 C410 834 390 818 390 786 V744 Z" fill="${CREAM}" stroke="${INK}" stroke-width="5"/>
      <text x="500" y="800" font-family="${FONT}" font-size="50" font-weight="700" fill="${CREAM}">哪个稳？</text>
    </g>
    <g id="question">
      <circle cx="1322" cy="406" r="132" fill="${CREAM}" stroke="${INK}" stroke-width="5" stroke-dasharray="14 12"/>
      <circle cx="1322" cy="406" r="112" fill="url(#dotsCoarse)" opacity="0.5"/>
      <text x="1322" y="460" text-anchor="middle" font-family="${FONT}" font-size="168" font-weight="700" fill="${BRICK}">?</text>
    </g>
    <g id="tags" font-family="${FONT}" font-size="34" font-weight="700" text-anchor="middle">
      <path d="M1090 620 L1270 612 L1276 686 L1084 694 Z" fill="${CREAM}" stroke="${INK}" stroke-width="5"/>
      <text x="1178" y="668" fill="${INK}">延迟</text>
      <path d="M1300 620 L1478 626 L1482 700 L1294 694 Z" fill="${OCHRE}" stroke="${INK}" stroke-width="5"/>
      <text x="1388" y="676" fill="${INK}">价格</text>
      <path d="M1512 626 L1666 634 L1660 706 L1506 700 Z" fill="${SAGE}" stroke="${INK}" stroke-width="5"/>
      <text x="1586" y="682" fill="${CREAM}">稳定性</text>
    </g>
    <path id="arrow" d="M1322 552 C1320 590 1240 592 1180 606" fill="none" stroke="${PENCIL}" stroke-width="4" stroke-linecap="round" stroke-dasharray="10 9"/>
    <text x="960" y="1006" text-anchor="middle" font-family="${FONT}" font-size="38" fill="${INK}" opacity="0.66">延迟、价格、稳定性，到底怎么挑</text>`,
  script: `  gsap.set(['#card1', '#card2', '#card3'], { y: 26, opacity: 0 });
  gsap.set('#question', { scale: 0.9, opacity: 0, transformOrigin: '1322px 406px' });
  gsap.set('#tags', { opacity: 0 });
  gsap.set('#arrow', { opacity: 0 });

  const tl = gsap.timeline({ paused: true });
  tl.to('#card1', { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out' }, 0.1)
    .to('#card2', { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out' }, 0.28)
    .to('#card3', { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out' }, 0.46)
    .to('#question', { scale: 1, opacity: 1, duration: 0.46, ease: 'power2.out' }, 0.7)
    .to('#tags', { opacity: 1, duration: 0.36, ease: 'power1.out' }, 1.05)
    .to('#arrow', { opacity: 1, duration: 0.3, ease: 'power1.out' }, 1.2)
    .to('#logo', { opacity: 0.92, duration: 0.3, ease: 'power2.out' }, 1.35);

  window.__timelines = { main: tl };`,
})

/* ---------------------------------------------------------- AIGC 分镜模板 */
function aigcPage({ id, title, duration, panel, caption, pageTag, accent = BRICK }) {
  return page({
    title,
    duration,
    pageTag,
    logo: false,
    art: `
    <clipPath id="frameClip">
      <path d="M232 112 L1688 106 L1692 932 L228 938 Z"/>
    </clipPath>
    <g id="mat">
      <path d="M210 90 L1712 84 L1718 958 L204 964 Z" fill="${CREAM}" stroke="${INK}" stroke-width="3" opacity="0.8"/>
      <g clip-path="url(#frameClip)">
        <image id="panel" href="assets/${panel}" x="232" y="112" width="1456" height="820" preserveAspectRatio="xMidYMid meet"/>
      </g>
      <path id="frame" d="M232 112 L1688 106 L1692 932 L228 938 Z" fill="none" stroke="${INK}" stroke-width="8"/>
      <path d="M240 122 L1680 116 L1684 924 L236 930 Z" fill="none" stroke="${INK}" stroke-width="2.5" opacity="0.28"/>
    </g>
    <g id="caption">
      <path d="M556 944 L1364 936 L1370 1022 L550 1030 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M562 950 L1358 942" stroke="${INK}" stroke-width="2" opacity="0.25"/>
      <text x="960" y="998" text-anchor="middle" font-family="${FONT}" font-size="46" font-weight="700" fill="${INK}">${caption}</text>
      <path d="M604 1010 Q960 1018 1320 1010" stroke="${accent}" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.75"/>
    </g>`,
    script: `  gsap.set('#panel', { scale: 1.045, opacity: 0, transformOrigin: '960px 508px' });
  gsap.set('#frame', { strokeDasharray: 5200, strokeDashoffset: 5200 });
  gsap.set('#caption', { y: 16, opacity: 0 });

  const tl = gsap.timeline({ paused: true });
  tl.to('#panel', { opacity: 1, scale: 1, duration: 0.9, ease: 'power2.out' }, 0.05)
    .to('#frame', { strokeDashoffset: 0, duration: 0.75, ease: 'power2.inOut' }, 0.2)
    .to('#caption', { y: 0, opacity: 1, duration: 0.42, ease: 'power2.out' }, 0.7)
    .to('#logo', { opacity: 0.92, duration: 0.3, ease: 'power2.out' }, 1.1);

  window.__timelines = { main: tl };`,
  })
}

const s03 = aigcPage({
  id: 'S03', title: 'S03 漫画格 · 灵感枯竭', duration: 5,
  panel: 'panel-s03.png', pageTag: 'SKETCHBOOK · 03',
  caption: '灵感枯竭，第三话画不出来了',
})

const s05 = aigcPage({
  id: 'S05', title: 'S05 漫画格 · 看到榜单', duration: 6,
  panel: 'panel-s05.png', pageTag: 'SKETCHBOOK · 05',
  caption: '原来选模型，有榜单可查', accent: OCHRE,
})

const s07 = aigcPage({
  id: 'S07', title: 'S07 漫画格 · 续画顺利', duration: 5,
  panel: 'panel-s07.png', pageTag: 'SKETCHBOOK · 07',
  caption: '接上接口，笔又动起来了', accent: SAGE,
})

const s09 = aigcPage({
  id: 'S09', title: 'S09 漫画格 · Token 体检', duration: 6,
  panel: 'panel-s09.png', pageTag: 'SKETCHBOOK · 09',
  caption: 'Token 体检，四项全绿', accent: BLUE,
})

/* -------------------------------------------------------------- S04 榜单 */
const s04 = page({
  title: 'S04 榜单页 · 7×24 小时',
  duration: 5,
  pageTag: 'SKETCHBOOK · 04',
  art: `
    <g id="board">
      <rect x="306" y="126" width="1316" height="846" fill="${INK}" opacity="0.12"/>
      <path d="M296 116 L1630 108 L1636 966 L290 972 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M326 152 L1600 146 L1604 902 L322 908 Z" fill="${PAPER}" stroke="${INK}" stroke-width="3" opacity="0.8"/>
      <rect x="900" y="86" width="150" height="52" fill="${OCHRE}" stroke="${INK}" stroke-width="5"/>
      <circle cx="975" cy="112" r="12" fill="${CREAM}" stroke="${INK}" stroke-width="4"/>
      <text x="382" y="252" font-family="${FONT}" font-size="60" font-weight="700" fill="${INK}">7×24 小时，一直在测</text>
      <path id="uline" d="M382 276 Q660 268 968 278" stroke="${BRICK}" stroke-width="7" stroke-linecap="round" fill="none"/>
    </g>
    <g id="chart">
      <path d="M418 812 L1148 812" stroke="${INK}" stroke-width="8" stroke-linecap="round"/>
      <g stroke="${INK}" stroke-width="3" opacity="0.5">
        <path d="M418 742 H452"/><path d="M418 672 H452"/><path d="M418 602 H452"/><path d="M418 532 H452"/>
      </g>
      <g id="bar1shape">
        <path d="M488 810 L608 810 L604 628 L492 632 Z" fill="${BLUE}" stroke="${INK}" stroke-width="6"/>
        <path d="M492 636 L604 632 L602 806 L494 806 Z" fill="url(#ht)" opacity="0.9"/>
      </g>
      <text x="548" y="866" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="700" fill="${INK}">延迟</text>
      <g id="bar2shape">
        <path d="M716 810 L836 810 L832 528 L720 532 Z" fill="${OCHRE}" stroke="${INK}" stroke-width="6"/>
        <path d="M720 536 L832 532 L830 806 L722 806 Z" fill="url(#ht)" opacity="0.9"/>
      </g>
      <text x="776" y="866" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="700" fill="${INK}">吞吐</text>
      <g id="bar3shape">
        <path d="M944 810 L1064 810 L1060 686 L948 690 Z" fill="${BRICK}" stroke="${INK}" stroke-width="6"/>
        <path d="M948 694 L1060 690 L1058 806 L950 806 Z" fill="url(#ht)" opacity="0.9"/>
      </g>
      <text x="1004" y="866" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="700" fill="${INK}">可靠性</text>
    </g>
    <g id="numbers">
      <text x="1330" y="540" text-anchor="middle" font-family="${FONT}" font-size="88" font-weight="700" fill="${BRICK}">数十家</text>
      <text x="1330" y="590" text-anchor="middle" font-family="${FONT}" font-size="32" fill="${INK}" opacity="0.7">服务商</text>
      <path d="M1218 612 Q1330 606 1442 614" stroke="${PENCIL}" stroke-width="4" fill="none" opacity="0.5"/>
      <text id="numModels" x="1330" y="704" text-anchor="middle" font-family="${FONT}" font-size="88" font-weight="700" fill="${BLUE}">数百个</text>
      <text x="1330" y="754" text-anchor="middle" font-family="${FONT}" font-size="32" fill="${INK}" opacity="0.7">模型服务</text>
      <path d="M1218 776 Q1330 770 1442 778" stroke="${PENCIL}" stroke-width="4" fill="none" opacity="0.5"/>
      <text x="1330" y="834" text-anchor="middle" font-family="${FONT}" font-size="30" fill="${INK}" opacity="0.55">跨厂商横向对比</text>
    </g>
    <text x="960" y="1028" text-anchor="middle" font-family="${FONT}" font-size="34" fill="${INK}" opacity="0.62">每小时刷新，谁快谁稳一眼看出</text>`,
  script: `  gsap.set('#bar1shape', { scaleY: 0.5, transformOrigin: '548px 810px' });
  gsap.set('#bar2shape', { scaleY: 0.5, transformOrigin: '776px 810px' });
  gsap.set('#bar3shape', { scaleY: 0.5, transformOrigin: '1004px 810px' });
  gsap.set('#uline', { strokeDasharray: 520, strokeDashoffset: 520 });
  gsap.set('#numbers', { opacity: 0 });

  const tl = gsap.timeline({ paused: true });
  tl.to('#uline', { strokeDashoffset: 0, duration: 0.4, ease: 'power2.out' }, 0.08)
    .to('#bar1shape', { scaleY: 1, duration: 0.4, ease: 'power2.out' }, 0.35)
    .to('#bar2shape', { scaleY: 1, duration: 0.4, ease: 'power2.out' }, 0.55)
    .to('#bar3shape', { scaleY: 1, duration: 0.4, ease: 'power2.out' }, 0.75)
    .to('#numbers', { opacity: 1, duration: 0.4, ease: 'power1.out' }, 1.0)
    .to('#logo', { opacity: 0.92, duration: 0.3, ease: 'power2.out' }, 1.4);

  window.__timelines = { main: tl };`,
})

/* ------------------------------------------------------------ S06 一个接口 */
const s06 = page({
  title: 'S06 接口页 · 一个接口',
  duration: 6,
  pageTag: 'SKETCHBOOK · 06',
  art: `
    <path d="M286 118 L1638 110 L1644 962 L280 968 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
    <path d="M316 152 L1608 146 L1612 906 L312 912 Z" fill="none" stroke="${PENCIL}" stroke-width="2" opacity="0.4"/>
    <text x="344" y="250" font-family="${FONT}" font-size="60" font-weight="700" fill="${INK}">一个接口，直连数百个模型</text>
    <path id="uline" d="M344 274 Q760 266 1160 276" stroke="${BRICK}" stroke-width="7" stroke-linecap="round" fill="none"/>

    <g id="node">
      <circle cx="700" cy="608" r="112" fill="${OCHRE}" stroke="${INK}" stroke-width="8"/>
      <circle cx="700" cy="608" r="96" fill="url(#ht)" opacity="0.8"/>
      <text x="700" y="596" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="700" fill="${INK}">统一</text>
      <text x="700" y="644" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="700" fill="${INK}">API</text>
      <path d="M700 508 q-26 -34 4 -62 q34 -22 54 8 q30 -6 30 24" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity="0.5"/>
    </g>

    <g id="wires" fill="none" stroke="${INK}" stroke-width="7" stroke-linecap="round">
      <path id="wireA" d="M806 570 C1010 500 1080 470 1268 462"/>
      <path id="wireB" d="M812 600 C1020 596 1090 580 1268 576"/>
      <path id="wireC" d="M806 642 C1010 700 1090 682 1268 690"/>
      <path id="wireD" d="M792 676 C980 790 1080 790 1268 800"/>
    </g>

    <g id="svcA">
      <path d="M1268 418 L1568 414 L1572 504 L1264 508 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M1268 418 L1288 418 L1284 508 L1264 508 Z" fill="${OCHRE}" stroke="${INK}" stroke-width="5"/>
      <text x="1424" y="476" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="700" fill="${INK}">服务商 A</text>
    </g>
    <g id="svcB">
      <path d="M1268 532 L1568 528 L1572 618 L1264 622 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M1268 532 L1288 532 L1284 622 L1264 622 Z" fill="${BRICK}" stroke="${INK}" stroke-width="5"/>
      <text x="1424" y="590" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="700" fill="${INK}">服务商 B</text>
    </g>
    <g id="svcC">
      <path d="M1268 646 L1568 642 L1572 732 L1264 736 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M1268 646 L1288 646 L1284 736 L1264 736 Z" fill="${BLUE}" stroke="${INK}" stroke-width="5"/>
      <text x="1424" y="704" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="700" fill="${INK}">服务商 C</text>
    </g>
    <g id="svcD">
      <path d="M1268 756 L1568 752 L1572 842 L1264 846 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <path d="M1268 756 L1288 756 L1284 846 L1264 846 Z" fill="${SAGE}" stroke="${INK}" stroke-width="5"/>
      <text x="1424" y="814" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="700" fill="${INK}">服务商 D</text>
    </g>
    <text x="960" y="1022" text-anchor="middle" font-family="${FONT}" font-size="34" fill="${INK}" opacity="0.62">接入一次，不必在多个平台之间来回切换</text>`,
  script: `  gsap.set('#node', { scale: 0.86, opacity: 0, transformOrigin: '700px 608px' });
  gsap.set(['#wireA', '#wireB', '#wireC', '#wireD'], { strokeDasharray: 520, strokeDashoffset: 520 });
  gsap.set(['#svcA', '#svcB', '#svcC', '#svcD'], { x: -18, opacity: 0 });
  gsap.set('#uline', { strokeDasharray: 700, strokeDashoffset: 700 });

  const tl = gsap.timeline({ paused: true });
  tl.to('#uline', { strokeDashoffset: 0, duration: 0.4, ease: 'power2.out' }, 0.05)
    .to('#node', { scale: 1, opacity: 1, duration: 0.42, ease: 'power2.out' }, 0.25);
  const wires = ['#wireA', '#wireB', '#wireC', '#wireD'];
  const cards = ['#svcA', '#svcB', '#svcC', '#svcD'];
  wires.forEach((wire, index) => {
    const at = 0.62 + index * 0.26;
    tl.to(wire, { strokeDashoffset: 0, duration: 0.36, ease: 'power1.out' }, at);
    tl.to(cards[index], { x: 0, opacity: 1, duration: 0.3, ease: 'power2.out' }, at + 0.22);
  });
  tl.to('#logo', { opacity: 0.92, duration: 0.3, ease: 'power2.out' }, 1.7);

  window.__timelines = { main: tl };`,
})

/* -------------------------------------------------------------- S08 路由 */
const s08 = page({
  title: 'S08 路由页 · 智能路由',
  duration: 6,
  pageTag: 'SKETCHBOOK · 08',
  art: `
    <path d="M286 118 L1638 110 L1644 962 L280 968 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
    <path d="M316 152 L1608 146 L1612 906 L312 912 Z" fill="none" stroke="${PENCIL}" stroke-width="2" opacity="0.4"/>
    <text x="344" y="250" font-family="${FONT}" font-size="60" font-weight="700" fill="${INK}">智能路由：按你的需求挑最优</text>
    <path id="uline" d="M344 274 Q740 266 1108 276" stroke="${BRICK}" stroke-width="7" stroke-linecap="round" fill="none"/>

    <g id="need" transform="rotate(-2 500 596)">
      <path d="M368 520 L630 514 L636 668 L362 674 Z" fill="${OCHRE}" stroke="${INK}" stroke-width="6"/>
      <path d="M500 514 L506 500 L520 512" fill="none" stroke="${INK}" stroke-width="4"/>
      <text x="498" y="596" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="700" fill="${INK}">需求</text>
      <text x="498" y="638" text-anchor="middle" font-family="HandLat, ${FONT}" font-size="24" fill="${INK}" opacity="0.7">你说了算</text>
    </g>

    <g fill="none" stroke-linecap="round">
      <path id="pathFast" d="M636 566 C790 500 900 452 1174 438" stroke="${INK}" stroke-width="7"/>
      <path id="pathFastHl" d="M636 566 C790 500 900 452 1174 438" stroke="${OCHRE}" stroke-width="13"/>
      <path id="pathCheap" d="M636 596 C800 596 940 590 1174 590" stroke="${INK}" stroke-width="5" stroke-dasharray="18 16"/>
      <path id="pathStable" d="M636 626 C790 694 940 738 1174 750" stroke="${INK}" stroke-width="7"/>
    </g>

    <g id="labFast">
      <path d="M812 386 L1032 380 L1036 452 L808 458 Z" fill="${OCHRE}" stroke="${INK}" stroke-width="6"/>
      <text x="922" y="434" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="700" fill="${INK}">响应优先</text>
    </g>
    <g id="labCheap">
      <path d="M812 546 L1032 540 L1036 612 L808 618 Z" fill="${CREAM}" stroke="${INK}" stroke-width="6"/>
      <text x="922" y="594" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="700" fill="${INK}">成本优先</text>
    </g>
    <g id="labStable">
      <path d="M812 706 L1032 700 L1036 772 L808 778 Z" fill="${SAGE}" stroke="${INK}" stroke-width="6"/>
      <text x="922" y="754" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="700" fill="${CREAM}">可靠性优先</text>
    </g>

    <g id="resultCard">
      <path d="M1180 508 L1566 502 L1572 700 L1176 706 Z" fill="${BLUE}" stroke="${INK}" stroke-width="7"/>
      <path d="M1190 518 L1558 512 L1562 690 L1186 696 Z" fill="none" stroke="${CREAM}" stroke-width="2" opacity="0.4"/>
      <text x="1374" y="590" text-anchor="middle" font-family="${FONT}" font-size="42" font-weight="700" fill="${CREAM}">最优服务商</text>
      <text x="1374" y="644" text-anchor="middle" font-family="${FONT}" font-size="30" fill="${CREAM}" opacity="0.85">自动匹配完成</text>
    </g>
    <g id="spark" fill="none" stroke="${OCHRE}" stroke-width="6" stroke-linecap="round">
      <path d="M1374 470 v-34"/><path d="M1462 484 l24 -24"/><path d="M1286 484 l-24 -24"/>
    </g>
    <text x="960" y="1022" text-anchor="middle" font-family="${FONT}" font-size="34" fill="${INK}" opacity="0.62">说出你的偏好，它帮你挑最合适的那一家</text>`,
  script: `  gsap.set('#uline', { strokeDasharray: 780, strokeDashoffset: 780 });
  gsap.set(['#labFast', '#labCheap', '#labStable'], { scale: 0.9, opacity: 0, transformOrigin: 'center center' });
  gsap.set('#pathFastHl', { strokeDasharray: 760, strokeDashoffset: 760, opacity: 1 });
  gsap.set('#resultCard', { scale: 0.92, opacity: 0, transformOrigin: '1374px 604px' });
  gsap.set('#spark', { opacity: 0 });

  const tl = gsap.timeline({ paused: true });
  tl.to('#uline', { strokeDashoffset: 0, duration: 0.4, ease: 'power2.out' }, 0.05)
    .to('#labFast', { scale: 1, opacity: 1, duration: 0.32, ease: 'power2.out' }, 0.25)
    .to('#labCheap', { scale: 1, opacity: 1, duration: 0.32, ease: 'power2.out' }, 0.45)
    .to('#labStable', { scale: 1, opacity: 1, duration: 0.32, ease: 'power2.out' }, 0.65)
    .to('#pathFastHl', { strokeDashoffset: 0, duration: 0.7, ease: 'power1.inOut' }, 0.95)
    .to('#resultCard', { scale: 1, opacity: 1, duration: 0.4, ease: 'power2.out' }, 1.55)
    .to('#spark', { opacity: 1, duration: 0.3, ease: 'power1.out' }, 1.75)
    .to('#logo', { opacity: 0.92, duration: 0.3, ease: 'power2.out' }, 1.9);

  window.__timelines = { main: tl };`,
})

/* -------------------------------------------------------------- S10 定版 */
const s10 = page({
  title: 'S10 合上本子 · 定版',
  duration: 6,
  pageTag: 'THE END · 10',
  art: `
    <g id="rays" stroke="${OCHRE}" stroke-width="6" stroke-linecap="round" opacity="0.8">
      <path d="M960 132 V86"/><path d="M1214 196 L1252 158"/><path d="M1352 402 H1398"/>
      <path d="M1214 616 L1252 654"/><path d="M960 690 V736"/><path d="M706 616 L668 654"/>
      <path d="M568 402 H522"/><path d="M706 196 L668 158"/>
    </g>
    <g id="cover" transform="rotate(-0.6 960 400)">
      <rect x="560" y="268" width="812" height="300" fill="${INK}" opacity="0.12"/>
      <rect x="544" y="252" width="812" height="300" fill="${CREAM}" stroke="${INK}" stroke-width="5" opacity="0.6"/>
      <rect x="532" y="240" width="812" height="300" fill="${CREAM}" stroke="${INK}" stroke-width="7"/>
      <path d="M532 240 H1344 V298 L532 306 Z" fill="${OCHRE}" stroke="${INK}" stroke-width="7"/>
      <text x="938" y="284" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="700" fill="${INK}">阿墨的速写本</text>
      <text x="700" y="404" font-family="${FONT}" font-size="38" font-weight="700" fill="${INK}" opacity="0.82">第一话 · 灵感枯竭</text>
      <g id="coverDoodle" fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="1156" cy="408" r="54"/>
        <path d="M1112 372 q20 -24 48 -12 q26 -18 50 8"/>
        <path d="M1136 348 l12 -22 l8 18"/>
        <circle cx="1138" cy="402" r="14"/>
        <circle cx="1178" cy="402" r="14"/>
        <path d="M1152 402 h12"/>
        <path d="M1140 436 q16 12 34 0"/>
        <path d="M1112 462 q44 18 90 0"/>
      </g>
      <g fill="none" stroke="${INK}" stroke-width="4" stroke-linecap="round" opacity="0.42">
        <path d="M700 462 Q830 456 966 464"/>
        <path d="M700 506 Q810 500 930 508"/>
      </g>
    </g>
    <text id="slogan" x="960" y="874" text-anchor="middle" font-family="${FONT}" font-size="82" font-weight="700" fill="${INK}">洞察表现，从容选择</text>
    <path id="sloganLine" d="M632 906 Q960 898 1290 908" stroke="${BRICK}" stroke-width="6" stroke-linecap="round" fill="none"/>
    <text x="960" y="962" text-anchor="middle" font-family="${FONT}" font-size="32" fill="${INK}" opacity="0.62">大模型 API 服务评测 + 一站式调用</text>`,
  script: `  gsap.set('#cover', { scale: 1.04, transformOrigin: '938px 400px' });
  gsap.set('#rays', { scale: 1.3, opacity: 0, transformOrigin: '960px 420px' });
  gsap.set('#coverDoodle', { opacity: 0, y: 12 });
  gsap.set('#slogan', { y: 14, opacity: 0 });
  gsap.set('#sloganLine', { strokeDasharray: 700, strokeDashoffset: 700 });

  const tl = gsap.timeline({ paused: true });
  tl.to('#cover', { scale: 1, duration: 0.4, ease: 'power2.out' }, 0.05)
    .to('#rays', { opacity: 0.8, scale: 1, duration: 0.5, ease: 'power2.out' }, 0.2)
    .to('#coverDoodle', { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out' }, 0.5)
    .to('#slogan', { y: 0, opacity: 1, duration: 0.4, ease: 'power2.out' }, 0.85)
    .to('#sloganLine', { strokeDashoffset: 0, duration: 0.4, ease: 'power2.out' }, 1.15);

  window.__timelines = { main: tl };`,
})

const SHOTS = { S01: s01, S02: s02, S03: s03, S04: s04, S05: s05, S06: s06, S07: s07, S08: s08, S09: s09, S10: s10 }

let written = 0
for (const [shot, html] of Object.entries(SHOTS)) {
  const id = PROJECTS[shot]
  const dir = path.join(dataDir, 'motion-projects', id)
  if (!fs.existsSync(dir)) {
    console.warn(`skip ${shot}: ${dir} 不存在`)
    continue
  }
  fs.writeFileSync(path.join(dir, 'index.html'), html)
  const metaPath = path.join(dir, 'project.json')
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
      meta.updatedAt = Date.now()
      fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2))
    } catch {
      // project.json 损坏时不动它，让动效服务自己重建。
    }
  }
  written += 1
  console.log(`✓ ${shot} ${id} ${html.length} bytes`)
}

console.log(`速写美漫分镜已写入 ${written} 个工程：${dataDir}`)
