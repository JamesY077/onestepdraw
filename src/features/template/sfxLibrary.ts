/**
 * 自建音效库（由 scripts/build-sfx-library.mjs 生成，请勿手改）。
 *
 * 全部音频为 Stepframe 原创程序化合成，CC0-1.0，可商用、可再分发。
 * 没有复制或引用任何第三方音效包 / 脚本；生成过程可审计、可重跑。
 * 动画模式按代码位置加音效：把音频起点放在动作时间点之前 peakAtSec 秒（start = anchor - peakAtSec），
 * 以 <audio id="sfx-xxx" src="/sfx/xxx.wav" data-start="..." data-duration="..." data-track-index="..." data-volume="..."> 写入工程。
 */

export interface SfxCategory {
  id: string
  label: string
  labelEn: string
}

export interface SfxTemplate {
  id: string
  name: string
  nameEn: string
  category: string
  categoryLabel: string
  description: string
  actions: string[]
  tags: string[]
  durationSec: number
  peakAtSec: number
  align: 'peak'
  loop: boolean
  volume: number
  path: string
  license: string
  source: string
}

export interface SfxActionPreset {
  action: string
  label: string
  primary: string
  alternates: string[]
}

export const SFX_CATEGORIES: SfxCategory[] = [
  {
    "id": "ui",
    "label": "界面交互",
    "labelEn": "UI Feedback"
  },
  {
    "id": "typing",
    "label": "文字与输入",
    "labelEn": "Typing & Text"
  },
  {
    "id": "motion",
    "label": "转场与动效",
    "labelEn": "Transition & Motion"
  },
  {
    "id": "feedback",
    "label": "提示与状态",
    "labelEn": "Notification & State"
  },
  {
    "id": "texture",
    "label": "氛围与质感",
    "labelEn": "Atmosphere & Texture"
  }
]

export const SFX_TEMPLATES: SfxTemplate[] = [
  {
    "id": "ui-click-soft",
    "name": "轻点击",
    "nameEn": "Soft Click",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "短促柔软的按钮点击声，适合常规确认与切换。",
    "actions": [
      "click",
      "tap"
    ],
    "tags": [
      "按钮",
      "通用"
    ],
    "durationSec": 0.062,
    "peakAtSec": 0.001,
    "align": "peak",
    "loop": false,
    "volume": 0.55,
    "path": "/sfx/ui-click-soft.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-click-hard",
    "name": "硬点击",
    "nameEn": "Hard Click",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "更脆更亮的点击声，适合高频操作与键盘确认。",
    "actions": [
      "click",
      "tap"
    ],
    "tags": [
      "按钮",
      "清脆"
    ],
    "durationSec": 0.072,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.5,
    "path": "/sfx/ui-click-hard.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-tap-glass",
    "name": "玻璃轻敲",
    "nameEn": "Tap Glass",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "带清亮泛音的玻璃敲击，适合精致界面与卡片触碰。",
    "actions": [
      "tap",
      "select"
    ],
    "tags": [
      "玻璃",
      "精致"
    ],
    "durationSec": 0.195,
    "peakAtSec": 0.001,
    "align": "peak",
    "loop": false,
    "volume": 0.45,
    "path": "/sfx/ui-tap-glass.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-tap-wood",
    "name": "木质敲击",
    "nameEn": "Tap Wood",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "温暖的木质敲击声，适合手工、纸张与自然主题。",
    "actions": [
      "tap",
      "click"
    ],
    "tags": [
      "温暖",
      "自然"
    ],
    "durationSec": 0.131,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.5,
    "path": "/sfx/ui-tap-wood.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-hover-tick",
    "name": "悬停轻响",
    "nameEn": "Hover Tick",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "极轻的悬停提示音，不打扰内容阅读。",
    "actions": [
      "hover",
      "focus"
    ],
    "tags": [
      "悬停",
      "轻"
    ],
    "durationSec": 0.052,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.28,
    "path": "/sfx/ui-hover-tick.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-toggle-on",
    "name": "开关打开",
    "nameEn": "Toggle On",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "上滑点亮式开关音，适合设置项与功能开启。",
    "actions": [
      "toggle",
      "on"
    ],
    "tags": [
      "开关",
      "开启"
    ],
    "durationSec": 0.187,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.45,
    "path": "/sfx/ui-toggle-on.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-toggle-off",
    "name": "开关关闭",
    "nameEn": "Toggle Off",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "下滑收束的开关音，与打开声成对使用。",
    "actions": [
      "toggle",
      "off"
    ],
    "tags": [
      "开关",
      "关闭"
    ],
    "durationSec": 0.157,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/ui-toggle-off.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-select-chip",
    "name": "选中标签",
    "nameEn": "Select Chip",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "双音确认的轻快选中音，适合标签与筛选项。",
    "actions": [
      "select",
      "choose"
    ],
    "tags": [
      "选中",
      "双音"
    ],
    "durationSec": 0.207,
    "peakAtSec": 0.059,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/ui-select-chip.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-pop-open",
    "name": "弹出",
    "nameEn": "Pop Open",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "带气泡感的上扬弹出音，适合菜单与卡片出现。",
    "actions": [
      "open",
      "popup"
    ],
    "tags": [
      "弹出",
      "气泡"
    ],
    "durationSec": 0.142,
    "peakAtSec": 0.005,
    "align": "peak",
    "loop": false,
    "volume": 0.45,
    "path": "/sfx/ui-pop-open.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-pop-close",
    "name": "收起",
    "nameEn": "Pop Close",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "短促回落的气泡收起音，适合菜单关闭。",
    "actions": [
      "close",
      "popup"
    ],
    "tags": [
      "收起",
      "气泡"
    ],
    "durationSec": 0.132,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.4,
    "path": "/sfx/ui-pop-close.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-checkbox-check",
    "name": "勾选确认",
    "nameEn": "Check Confirm",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "清脆双音勾选声，适合待办与清单完成。",
    "actions": [
      "check",
      "select"
    ],
    "tags": [
      "清单",
      "勾选"
    ],
    "durationSec": 0.192,
    "peakAtSec": 0.062,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/ui-checkbox-check.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-slider-tick",
    "name": "滑块刻度",
    "nameEn": "Slider Tick",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "细微的刻度嗒声，适合滑块、进度条与数值调整。",
    "actions": [
      "adjust",
      "hover"
    ],
    "tags": [
      "滑块",
      "刻度"
    ],
    "durationSec": 0.042,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.3,
    "path": "/sfx/ui-slider-tick.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-menu-open",
    "name": "菜单展开",
    "nameEn": "Menu Open",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "轻柔上行的菜单展开音，带一点空气感。",
    "actions": [
      "open",
      "menu"
    ],
    "tags": [
      "菜单",
      "展开"
    ],
    "durationSec": 0.192,
    "peakAtSec": 0.008,
    "align": "peak",
    "loop": false,
    "volume": 0.38,
    "path": "/sfx/ui-menu-open.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-menu-close",
    "name": "菜单收起",
    "nameEn": "Menu Close",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "柔和下行的菜单收起音。",
    "actions": [
      "close",
      "menu"
    ],
    "tags": [
      "菜单",
      "收起"
    ],
    "durationSec": 0.182,
    "peakAtSec": 0.004,
    "align": "peak",
    "loop": false,
    "volume": 0.36,
    "path": "/sfx/ui-menu-close.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "ui-copy-confirm",
    "name": "复制成功",
    "nameEn": "Copy Confirm",
    "category": "ui",
    "categoryLabel": "界面交互",
    "description": "干净的两声确认音，适合复制、保存与轻量成功反馈。",
    "actions": [
      "success",
      "copy"
    ],
    "tags": [
      "确认",
      "轻量"
    ],
    "durationSec": 0.242,
    "peakAtSec": 0.073,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/ui-copy-confirm.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-key-1",
    "name": "键盘敲击 1",
    "nameEn": "Key Type 1",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "机械键盘单键敲击，适合打字机与代码输入画面。",
    "actions": [
      "type",
      "keypress"
    ],
    "tags": [
      "键盘",
      "打字"
    ],
    "durationSec": 0.057,
    "peakAtSec": 0.001,
    "align": "peak",
    "loop": false,
    "volume": 0.32,
    "path": "/sfx/typing-key-1.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-key-2",
    "name": "键盘敲击 2",
    "nameEn": "Key Type 2",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "略高的键盘敲击声，和 1 号交替可避免机械重复。",
    "actions": [
      "type",
      "keypress"
    ],
    "tags": [
      "键盘",
      "打字"
    ],
    "durationSec": 0.052,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.3,
    "path": "/sfx/typing-key-2.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-key-3",
    "name": "键盘敲击 3",
    "nameEn": "Key Type 3",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "更闷的键盘敲击声，适合空格或重音键位。",
    "actions": [
      "type",
      "keypress"
    ],
    "tags": [
      "键盘",
      "重音"
    ],
    "durationSec": 0.067,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.34,
    "path": "/sfx/typing-key-3.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-backspace",
    "name": "删除键",
    "nameEn": "Backspace",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "短促下行的删除键音，适合删字与撤回。",
    "actions": [
      "delete",
      "backspace"
    ],
    "tags": [
      "删除",
      "撤回"
    ],
    "durationSec": 0.082,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.32,
    "path": "/sfx/typing-backspace.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-send",
    "name": "发送消息",
    "nameEn": "Send Message",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "轻快的上行发送音，适合聊天消息发出。",
    "actions": [
      "send",
      "submit"
    ],
    "tags": [
      "发送",
      "消息"
    ],
    "durationSec": 0.192,
    "peakAtSec": 0.005,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/typing-send.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-text-reveal",
    "name": "文字揭示",
    "nameEn": "Text Reveal",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "柔和扫过的文字出现音，适合关键词与标题揭示。",
    "actions": [
      "reveal",
      "appear"
    ],
    "tags": [
      "标题",
      "揭示"
    ],
    "durationSec": 0.252,
    "peakAtSec": 0.031,
    "align": "peak",
    "loop": false,
    "volume": 0.36,
    "path": "/sfx/typing-text-reveal.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-stroke-write",
    "name": "手写笔触",
    "nameEn": "Stroke Write",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "短促纸面摩擦声，适合手写文字与签名动画。",
    "actions": [
      "write",
      "typing"
    ],
    "tags": [
      "手写",
      "纸张"
    ],
    "durationSec": 0.292,
    "peakAtSec": 0.066,
    "align": "peak",
    "loop": false,
    "volume": 0.3,
    "path": "/sfx/typing-stroke-write.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "typing-message-pop",
    "name": "消息弹出",
    "nameEn": "Message Pop",
    "category": "typing",
    "categoryLabel": "文字与输入",
    "description": "带双音的气泡消息音，适合聊天气泡与新消息提示。",
    "actions": [
      "message",
      "notify"
    ],
    "tags": [
      "消息",
      "气泡"
    ],
    "durationSec": 0.222,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/typing-message-pop.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-whoosh-soft",
    "name": "柔风转场",
    "nameEn": "Whoosh Soft",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "柔和扫风，适合页面切换与图层移动。",
    "actions": [
      "transition",
      "whoosh"
    ],
    "tags": [
      "转场",
      "柔和"
    ],
    "durationSec": 0.512,
    "peakAtSec": 0.142,
    "align": "peak",
    "loop": false,
    "volume": 0.4,
    "path": "/sfx/motion-whoosh-soft.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-whoosh-fast",
    "name": "疾风掠过",
    "nameEn": "Whoosh Fast",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "更快更亮的扫风，适合快速转场与卡点。",
    "actions": [
      "transition",
      "whoosh"
    ],
    "tags": [
      "转场",
      "快速"
    ],
    "durationSec": 0.292,
    "peakAtSec": 0.04,
    "align": "peak",
    "loop": false,
    "volume": 0.44,
    "path": "/sfx/motion-whoosh-fast.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-swoosh-reverse",
    "name": "反向回扫",
    "nameEn": "Swoosh Reverse",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "由亮到暗的反向扫风，适合返回与撤销。",
    "actions": [
      "transition",
      "back"
    ],
    "tags": [
      "转场",
      "返回"
    ],
    "durationSec": 0.372,
    "peakAtSec": 0.044,
    "align": "peak",
    "loop": false,
    "volume": 0.4,
    "path": "/sfx/motion-swoosh-reverse.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-rise-air",
    "name": "上扬气流",
    "nameEn": "Rise Air",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "逐渐上升的气流，适合元素登场与字幕上浮。",
    "actions": [
      "appear",
      "rise"
    ],
    "tags": [
      "上扬",
      "登场"
    ],
    "durationSec": 0.562,
    "peakAtSec": 0.252,
    "align": "peak",
    "loop": false,
    "volume": 0.36,
    "path": "/sfx/motion-rise-air.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-sub-drop",
    "name": "低频下潜",
    "nameEn": "Sub Drop",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "低频下潜冲击，适合大字砸落与段落开启。",
    "actions": [
      "impact",
      "drop"
    ],
    "tags": [
      "低频",
      "冲击"
    ],
    "durationSec": 0.449,
    "peakAtSec": 0.007,
    "align": "peak",
    "loop": false,
    "volume": 0.5,
    "path": "/sfx/motion-sub-drop.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-impact-deep",
    "name": "深沉撞击",
    "nameEn": "Impact Deep",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "带短尾的深沉撞击，适合画面重击与标题出现。",
    "actions": [
      "impact",
      "hit"
    ],
    "tags": [
      "撞击",
      "重音"
    ],
    "durationSec": 0.289,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.55,
    "path": "/sfx/motion-impact-deep.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-impact-soft",
    "name": "轻柔落点",
    "nameEn": "Impact Soft",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "不刺耳的轻落点，适合卡片落位与小元素入场。",
    "actions": [
      "impact",
      "drop"
    ],
    "tags": [
      "落位",
      "轻"
    ],
    "durationSec": 0.189,
    "peakAtSec": 0.004,
    "align": "peak",
    "loop": false,
    "volume": 0.38,
    "path": "/sfx/motion-impact-soft.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-glitch-burst",
    "name": "故障爆发",
    "nameEn": "Glitch Burst",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "短促数字故障噪点，适合赛博与卡点切换。",
    "actions": [
      "glitch",
      "transition"
    ],
    "tags": [
      "故障",
      "数字"
    ],
    "durationSec": 0.172,
    "peakAtSec": 0.008,
    "align": "peak",
    "loop": false,
    "volume": 0.36,
    "path": "/sfx/motion-glitch-burst.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-swipe-left",
    "name": "左滑切换",
    "nameEn": "Swipe Left",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "向左滑动的短风声，适合轮播与卡片左滑。",
    "actions": [
      "swipe",
      "transition"
    ],
    "tags": [
      "滑动",
      "左"
    ],
    "durationSec": 0.252,
    "peakAtSec": 0.059,
    "align": "peak",
    "loop": false,
    "volume": 0.38,
    "path": "/sfx/motion-swipe-left.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-swipe-right",
    "name": "右滑切换",
    "nameEn": "Swipe Right",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "向右滑动的短风声，与左滑成对。",
    "actions": [
      "swipe",
      "transition"
    ],
    "tags": [
      "滑动",
      "右"
    ],
    "durationSec": 0.252,
    "peakAtSec": 0.049,
    "align": "peak",
    "loop": false,
    "volume": 0.38,
    "path": "/sfx/motion-swipe-right.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-shutter-click",
    "name": "快门咔嚓",
    "nameEn": "Shutter Click",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "两段式相机快门声，适合照片切换与定格画面。",
    "actions": [
      "shutter",
      "click"
    ],
    "tags": [
      "快门",
      "定格"
    ],
    "durationSec": 0.167,
    "peakAtSec": 0.076,
    "align": "peak",
    "loop": false,
    "volume": 0.44,
    "path": "/sfx/motion-shutter-click.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-sparkle-shimmer",
    "name": "闪耀粒子",
    "nameEn": "Sparkle Shimmer",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "一串细碎高音闪光，适合奖励、魔法与高光时刻。",
    "actions": [
      "sparkle",
      "reward"
    ],
    "tags": [
      "闪耀",
      "高音"
    ],
    "durationSec": 0.412,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.34,
    "path": "/sfx/motion-sparkle-shimmer.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-wind-gust",
    "name": "一阵风",
    "nameEn": "Wind Gust",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "稍长的自然风感，适合场景转换与留白。",
    "actions": [
      "transition",
      "wind"
    ],
    "tags": [
      "自然",
      "转场"
    ],
    "durationSec": 0.812,
    "peakAtSec": 0.297,
    "align": "peak",
    "loop": false,
    "volume": 0.36,
    "path": "/sfx/motion-wind-gust.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "motion-riser-short",
    "name": "短促上升",
    "nameEn": "Riser Short",
    "category": "motion",
    "categoryLabel": "转场与动效",
    "description": "短促上升音，适合进入下一段前的蓄力。",
    "actions": [
      "transition",
      "build"
    ],
    "tags": [
      "蓄力",
      "上升"
    ],
    "durationSec": 0.612,
    "peakAtSec": 0.316,
    "align": "peak",
    "loop": false,
    "volume": 0.4,
    "path": "/sfx/motion-riser-short.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-success-chime",
    "name": "成功铃音",
    "nameEn": "Success Chime",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "明亮三音上行，适合任务完成与提交成功。",
    "actions": [
      "success",
      "complete"
    ],
    "tags": [
      "成功",
      "上行"
    ],
    "durationSec": 0.388,
    "peakAtSec": 0.174,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/feedback-success-chime.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-success-pop",
    "name": "成功气泡",
    "nameEn": "Success Pop",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "轻巧的成功气泡音，适合紧凑界面反馈。",
    "actions": [
      "success",
      "complete"
    ],
    "tags": [
      "成功",
      "轻巧"
    ],
    "durationSec": 0.23,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.4,
    "path": "/sfx/feedback-success-pop.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-error-buzz",
    "name": "错误蜂鸣",
    "nameEn": "Error Buzz",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "低沉的错误双蜂鸣，适合校验失败与禁止操作。",
    "actions": [
      "error",
      "fail"
    ],
    "tags": [
      "错误",
      "提示"
    ],
    "durationSec": 0.342,
    "peakAtSec": 0.015,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/feedback-error-buzz.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-error-double",
    "name": "错误双音",
    "nameEn": "Error Double",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "较柔和的双降调提示，适合表单校验失败。",
    "actions": [
      "error",
      "fail"
    ],
    "tags": [
      "错误",
      "柔和"
    ],
    "durationSec": 0.382,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.4,
    "path": "/sfx/feedback-error-double.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-warning-beep",
    "name": "警告提示",
    "nameEn": "Warning Beep",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "两声中频警告音，适合提醒与潜在风险。",
    "actions": [
      "warning",
      "alert"
    ],
    "tags": [
      "警告",
      "提醒"
    ],
    "durationSec": 0.252,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/feedback-warning-beep.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-notify-ping",
    "name": "通知叮",
    "nameEn": "Notify Ping",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "清亮单声通知音，适合新消息与系统通知。",
    "actions": [
      "notify",
      "notification"
    ],
    "tags": [
      "通知",
      "清亮"
    ],
    "durationSec": 0.227,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/feedback-notify-ping.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-coin-collect",
    "name": "金币入袋",
    "nameEn": "Coin Collect",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "经典双音金币声，适合积分、抽奖与游戏化反馈。",
    "actions": [
      "reward",
      "collect"
    ],
    "tags": [
      "金币",
      "游戏"
    ],
    "durationSec": 0.272,
    "peakAtSec": 0.072,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/feedback-coin-collect.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-reward-unlock",
    "name": "解锁礼花",
    "nameEn": "Reward Unlock",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "上行琶音加闪光，适合解锁与奖励揭晓。",
    "actions": [
      "reward",
      "unlock"
    ],
    "tags": [
      "解锁",
      "奖励"
    ],
    "durationSec": 0.597,
    "peakAtSec": 0.063,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/feedback-reward-unlock.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-level-up",
    "name": "升级号角",
    "nameEn": "Level Up",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "有推进感的升级音，适合成长与里程碑。",
    "actions": [
      "reward",
      "levelup"
    ],
    "tags": [
      "升级",
      "里程碑"
    ],
    "durationSec": 0.551,
    "peakAtSec": 0.29,
    "align": "peak",
    "loop": false,
    "volume": 0.44,
    "path": "/sfx/feedback-level-up.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-countdown-tick",
    "name": "倒计时滴答",
    "nameEn": "Countdown Tick",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "干脆的倒计时滴答声，适合倒数与限时提示。",
    "actions": [
      "countdown",
      "tick"
    ],
    "tags": [
      "倒计时",
      "节拍"
    ],
    "durationSec": 0.057,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/feedback-countdown-tick.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-countdown-end",
    "name": "倒计时结束",
    "nameEn": "Countdown End",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "三连音收束的倒计时结束提示。",
    "actions": [
      "countdown",
      "end"
    ],
    "tags": [
      "倒计时",
      "结束"
    ],
    "durationSec": 0.453,
    "peakAtSec": 0.223,
    "align": "peak",
    "loop": false,
    "volume": 0.44,
    "path": "/sfx/feedback-countdown-end.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "feedback-loading-pulse",
    "name": "加载脉冲",
    "nameEn": "Loading Pulse",
    "category": "feedback",
    "categoryLabel": "提示与状态",
    "description": "柔和循环脉冲，适合加载与等待状态。",
    "actions": [
      "loading",
      "loop"
    ],
    "tags": [
      "加载",
      "循环"
    ],
    "durationSec": 0.912,
    "peakAtSec": 0.141,
    "align": "peak",
    "loop": true,
    "volume": 0.3,
    "path": "/sfx/feedback-loading-pulse.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-bell-soft",
    "name": "柔钟",
    "nameEn": "Bell Soft",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "温暖柔和的钟声，适合章节开始与情感落点。",
    "actions": [
      "bell",
      "chapter"
    ],
    "tags": [
      "钟声",
      "温暖"
    ],
    "durationSec": 0.434,
    "peakAtSec": 0.004,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/texture-bell-soft.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-marimba-note",
    "name": "木琴单音",
    "nameEn": "Marimba Note",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "圆润木琴音，适合信息图卡片出现与轻松旁白。",
    "actions": [
      "note",
      "popup"
    ],
    "tags": [
      "木琴",
      "圆润"
    ],
    "durationSec": 0.227,
    "peakAtSec": 0.005,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/texture-marimba-note.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-synth-blip",
    "name": "合成器点音",
    "nameEn": "Synth Blip",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "复古合成器 blip，适合科技界面与数据跳动。",
    "actions": [
      "blip",
      "data"
    ],
    "tags": [
      "合成器",
      "科技"
    ],
    "durationSec": 0.132,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.36,
    "path": "/sfx/texture-synth-blip.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-bass-thump",
    "name": "贝斯心跳",
    "nameEn": "Bass Thump",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "厚实低频脉冲，适合节奏铺垫与字幕强调。",
    "actions": [
      "beat",
      "impact"
    ],
    "tags": [
      "低频",
      "节奏"
    ],
    "durationSec": 0.306,
    "peakAtSec": 0.009,
    "align": "peak",
    "loop": false,
    "volume": 0.5,
    "path": "/sfx/texture-bass-thump.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-glass-tap",
    "name": "水晶碰杯",
    "nameEn": "Glass Chime",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "高亮水晶音，适合精致转场与品牌高光。",
    "actions": [
      "sparkle",
      "select"
    ],
    "tags": [
      "水晶",
      "高光"
    ],
    "durationSec": 0.248,
    "peakAtSec": 0.002,
    "align": "peak",
    "loop": false,
    "volume": 0.4,
    "path": "/sfx/texture-glass-tap.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-paper-swipe",
    "name": "翻纸",
    "nameEn": "Paper Swipe",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "纸张翻动摩擦声，适合书页与手账主题。",
    "actions": [
      "swipe",
      "transition"
    ],
    "tags": [
      "纸张",
      "翻页"
    ],
    "durationSec": 0.332,
    "peakAtSec": 0.063,
    "align": "peak",
    "loop": false,
    "volume": 0.36,
    "path": "/sfx/texture-paper-swipe.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-camera-shutter",
    "name": "胶片快门",
    "nameEn": "Film Shutter",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "带机械余韵的胶片快门，适合照片叙事与复古。",
    "actions": [
      "shutter",
      "click"
    ],
    "tags": [
      "胶片",
      "复古"
    ],
    "durationSec": 0.183,
    "peakAtSec": 0.001,
    "align": "peak",
    "loop": false,
    "volume": 0.42,
    "path": "/sfx/texture-camera-shutter.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-vinyl-crackle",
    "name": "黑胶底噪",
    "nameEn": "Vinyl Crackle",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "短片段黑胶爆豆声，适合怀旧与复古氛围。",
    "actions": [
      "ambience",
      "loop"
    ],
    "tags": [
      "黑胶",
      "底噪"
    ],
    "durationSec": 1.211,
    "peakAtSec": 0.247,
    "align": "peak",
    "loop": true,
    "volume": 0.24,
    "path": "/sfx/texture-vinyl-crackle.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-heartbeat",
    "name": "心跳",
    "nameEn": "Heartbeat",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "两拍心跳，适合紧张、情感与倒计时氛围。",
    "actions": [
      "beat",
      "ambience"
    ],
    "tags": [
      "心跳",
      "紧张"
    ],
    "durationSec": 0.47,
    "peakAtSec": 0.009,
    "align": "peak",
    "loop": false,
    "volume": 0.46,
    "path": "/sfx/texture-heartbeat.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-drone-swell",
    "name": "氛围铺底",
    "nameEn": "Drone Swell",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "缓慢起伏的氛围长音，适合开场铺垫与转场。",
    "actions": [
      "ambience",
      "open"
    ],
    "tags": [
      "氛围",
      "铺底"
    ],
    "durationSec": 1.612,
    "peakAtSec": 0.599,
    "align": "peak",
    "loop": false,
    "volume": 0.3,
    "path": "/sfx/texture-drone-swell.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-chime-arpeggio",
    "name": "风铃琶音",
    "nameEn": "Chime Arpeggio",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "一串轻柔风铃，适合结尾、成功与品牌收束。",
    "actions": [
      "reward",
      "success"
    ],
    "tags": [
      "风铃",
      "收束"
    ],
    "durationSec": 0.478,
    "peakAtSec": 0.003,
    "align": "peak",
    "loop": false,
    "volume": 0.38,
    "path": "/sfx/texture-chime-arpeggio.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  },
  {
    "id": "texture-digital-scan",
    "name": "数字扫描",
    "nameEn": "Digital Scan",
    "category": "texture",
    "categoryLabel": "氛围与质感",
    "description": "快速扫频的科技感数字音，适合加载与扫描动画。",
    "actions": [
      "scan",
      "loading"
    ],
    "tags": [
      "扫描",
      "科技"
    ],
    "durationSec": 0.372,
    "peakAtSec": 0.077,
    "align": "peak",
    "loop": false,
    "volume": 0.34,
    "path": "/sfx/texture-digital-scan.wav",
    "license": "CC0-1.0",
    "source": "Stepframe 原创程序化合成（scripts/build-sfx-library.mjs）"
  }
]

export const SFX_ACTION_PRESETS: SfxActionPreset[] = [
  {
    "action": "click",
    "label": "点击 / 按钮",
    "primary": "ui-click-soft",
    "alternates": [
      "ui-click-hard",
      "ui-tap-wood"
    ]
  },
  {
    "action": "tap",
    "label": "轻触 / 卡片",
    "primary": "ui-tap-glass",
    "alternates": [
      "ui-tap-wood",
      "ui-click-soft"
    ]
  },
  {
    "action": "hover",
    "label": "悬停 / 聚焦",
    "primary": "ui-hover-tick",
    "alternates": [
      "ui-slider-tick"
    ]
  },
  {
    "action": "toggle",
    "label": "开关切换",
    "primary": "ui-toggle-on",
    "alternates": [
      "ui-toggle-off",
      "ui-select-chip"
    ]
  },
  {
    "action": "select",
    "label": "选中 / 勾选",
    "primary": "ui-select-chip",
    "alternates": [
      "ui-checkbox-check",
      "ui-tap-glass"
    ]
  },
  {
    "action": "open",
    "label": "弹出 / 展开",
    "primary": "ui-pop-open",
    "alternates": [
      "ui-menu-open",
      "motion-rise-air"
    ]
  },
  {
    "action": "close",
    "label": "收起 / 关闭",
    "primary": "ui-pop-close",
    "alternates": [
      "ui-menu-close"
    ]
  },
  {
    "action": "type",
    "label": "打字 / 键盘",
    "primary": "typing-key-1",
    "alternates": [
      "typing-key-2",
      "typing-key-3"
    ]
  },
  {
    "action": "delete",
    "label": "删除 / 撤回",
    "primary": "typing-backspace",
    "alternates": []
  },
  {
    "action": "send",
    "label": "发送消息",
    "primary": "typing-send",
    "alternates": [
      "typing-message-pop"
    ]
  },
  {
    "action": "reveal",
    "label": "文字揭示",
    "primary": "typing-text-reveal",
    "alternates": [
      "motion-rise-air",
      "typing-stroke-write"
    ]
  },
  {
    "action": "transition",
    "label": "转场 / 换场",
    "primary": "motion-whoosh-soft",
    "alternates": [
      "motion-whoosh-fast",
      "motion-wind-gust",
      "motion-whoosh-soft"
    ]
  },
  {
    "action": "swipe",
    "label": "滑动切换",
    "primary": "motion-swipe-left",
    "alternates": [
      "motion-swipe-right",
      "texture-paper-swipe"
    ]
  },
  {
    "action": "impact",
    "label": "重击 / 落点",
    "primary": "motion-impact-deep",
    "alternates": [
      "motion-sub-drop",
      "motion-impact-soft"
    ]
  },
  {
    "action": "appear",
    "label": "元素登场",
    "primary": "motion-rise-air",
    "alternates": [
      "ui-pop-open",
      "texture-marimba-note"
    ]
  },
  {
    "action": "success",
    "label": "成功 / 完成",
    "primary": "feedback-success-chime",
    "alternates": [
      "feedback-success-pop",
      "ui-copy-confirm",
      "texture-chime-arpeggio"
    ]
  },
  {
    "action": "error",
    "label": "错误 / 失败",
    "primary": "feedback-error-buzz",
    "alternates": [
      "feedback-error-double"
    ]
  },
  {
    "action": "warning",
    "label": "警告 / 提醒",
    "primary": "feedback-warning-beep",
    "alternates": [
      "feedback-notify-ping"
    ]
  },
  {
    "action": "notify",
    "label": "通知 / 消息",
    "primary": "feedback-notify-ping",
    "alternates": [
      "typing-message-pop"
    ]
  },
  {
    "action": "reward",
    "label": "奖励 / 解锁",
    "primary": "feedback-reward-unlock",
    "alternates": [
      "feedback-coin-collect",
      "motion-sparkle-shimmer",
      "feedback-level-up"
    ]
  },
  {
    "action": "countdown",
    "label": "倒计时",
    "primary": "feedback-countdown-tick",
    "alternates": [
      "feedback-countdown-end"
    ]
  },
  {
    "action": "loading",
    "label": "加载 / 循环",
    "primary": "feedback-loading-pulse",
    "alternates": [
      "texture-digital-scan"
    ]
  },
  {
    "action": "sparkle",
    "label": "闪光 / 高光",
    "primary": "motion-sparkle-shimmer",
    "alternates": [
      "texture-glass-tap",
      "texture-bell-soft"
    ]
  },
  {
    "action": "ambience",
    "label": "氛围铺底",
    "primary": "texture-drone-swell",
    "alternates": [
      "texture-vinyl-crackle",
      "texture-heartbeat"
    ]
  }
]

export const SFX_LIBRARY_META = {
  version: '1.0.0',
  generatedAt: "2026-12-24T03:10:21.403Z",
  license: 'CC0-1.0',
  origin: 'Stepframe original procedural synthesis',
  generator: 'scripts/build-sfx-library.mjs',
}

export function sfxById(id: string): SfxTemplate | undefined {
  return SFX_TEMPLATES.find((item) => item.id === id)
}

export function sfxTags(template: SfxTemplate): string[] {
  return [template.categoryLabel, ...template.tags]
}

/** 动作点 → 推荐音效（供模板库面板与动画模式提示词共用）。 */
export function sfxForAction(action: string): SfxTemplate[] {
  const preset = SFX_ACTION_PRESETS.find((item) => item.action === action)
  if (!preset) return []
  return [preset.primary, ...preset.alternates].map((id) => sfxById(id)).filter(Boolean) as SfxTemplate[]
}

/** 把动作锚点时间对齐到音频峰值：返回音频应开始的秒数（不早于 0 时可标记 preRoll）。 */
export function sfxCueStart(template: SfxTemplate, anchorSec: number): number {
  return Math.max(0, Number((anchorSec - template.peakAtSec).toFixed(3)))
}

export interface SfxAudioTagOptions {
  anchorSec: number
  trackIndex?: number
  volume?: number
  srcPrefix?: string
  idPrefix?: string
}

/** 生成可写入动效工程的 <audio> 标签，峰值与动作锚点对齐。 */
export function buildSfxAudioTag(template: SfxTemplate, options: SfxAudioTagOptions): string {
  const start = sfxCueStart(template, Number(options.anchorSec) || 0)
  const track = Number.isFinite(Number(options.trackIndex)) ? Number(options.trackIndex) : 8
  const volume = options.volume ?? template.volume
  const prefix = options.srcPrefix ?? ''
  const idPrefix = options.idPrefix ?? 'sfx'
  const fileName = template.path.split('/').pop() || `${template.id}.wav`
  const src = prefix ? `${prefix.replace(/\/?$/, '/')}${fileName}` : template.path
  return `<audio id="${idPrefix}-${template.id}" src="${src}" data-start="${start.toFixed(3)}" data-duration="${template.durationSec.toFixed(3)}" data-track-index="${track}" data-volume="${Number(volume).toFixed(2)}"></audio>`
}

export function buildSfxPrompt(template: SfxTemplate): string {
  const preset = SFX_ACTION_PRESETS.find((item) => item.primary === template.id || item.alternates.includes(template.id))
  return [
    `请使用音效库音效「${template.name}」（${template.id}）配合动画。`,
    `- 用途：${template.description}`,
    `- 文件：${template.path}；时长 ${template.durationSec}s；峰值在 ${template.peakAtSec}s；建议音量 ${template.volume}`,
    `- 动作标签：${template.actions.join('、')}；分类：${template.categoryLabel}${preset ? `；典型动作：${preset.label}` : ''}`,
    `- 按代码位置加音效：找到 GSAP 时间轴里动作发生的秒数 anchorSec，本音效峰值时间 peakAtSec = ${template.peakAtSec}s，把音频 <audio> 的 data-start 设为 anchorSec - peakAtSec = anchorSec - ${template.peakAtSec}（不早于 0），让峰值落在动作上；通过宿主 import_motion_asset（source 用 sfx:${template.id}）或本地接口 /local/motion/import-sfx 把音频复制进工程后再写相对路径。`,
    `- 示例标签（锚点 0s）：${buildSfxAudioTag(template, { anchorSec: template.peakAtSec, srcPrefix: './assets/sfx/' })}`,
    `- 许可证：${template.license}（${template.source}）`,
  ].join('\n')
}
