<template>
  <div
    class="mention-input"
    :class="{ 'is-placeholder': isEmpty && !focused, 'is-composing': composing }"
  >
    <div class="mi-stack">
      <!-- 显示层：垫在输入框下面，只画 @ 引用的底色，文字透明 -->
      <div ref="mirrorRef" class="mi-mirror" aria-hidden="true">
        <template v-if="isEmpty && placeholder">
          <span class="mi-placeholder">{{ placeholder }}</span>
        </template>
        <template v-else>
          <span
            v-for="(segment, index) in segments"
            :key="index"
            :class="segment.mention ? 'mi-mention' : ''"
          >{{ segment.text }}</span>
          <!-- 零宽哨兵：末尾换行时让镜像层也多出一个行盒，和 textarea 的高度保持一致。 -->
          <span class="mi-tail">&#8203;</span>
        </template>
      </div>

      <!-- 真正的输入层：在文档流里决定高度，文字与光标都由它显示 -->
      <textarea
        ref="textareaRef"
        v-model="model"
        class="mi-input"
        rows="1"
        spellcheck="false"
        @focus="handleFocus"
        @blur="handleBlur"
        @keydown="$emit('keydown', $event)"
        @input="handleInput"
        @compositionstart="composing = true"
        @compositionend="handleCompositionEnd"
        @scroll="handleScroll"
        @paste="$emit('paste', $event)"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { splitMentionSegments } from '@/composables/useMentionRefs'

const props = withDefaults(
  defineProps<{
    placeholder?: string
    /** 可高亮的引用标记，例如 @模板1、@素材1 */
    tokens?: string[]
    /** 超过多少行后不再长高，改为内部滚动 */
    maxRows?: number
  }>(),
  { placeholder: '', tokens: () => [], maxRows: 8 },
)

const emit = defineEmits<{
  (event: 'keydown', payload: KeyboardEvent): void
  (event: 'paste', payload: ClipboardEvent): void
  (event: 'input'): void
  (event: 'focus'): void
  (event: 'blur'): void
  (event: 'scroll'): void
}>()

const model = defineModel<string>({ default: '' })
const textareaRef = ref<HTMLTextAreaElement | null>(null)
const mirrorRef = ref<HTMLElement | null>(null)
const focused = ref(false)
const composing = ref(false)

const isEmpty = computed(() => !model.value)
const segments = computed(() => splitMentionSegments(model.value, props.tokens))

/**
 * 输入框随内容长高，到 maxRows 行封顶后改为内部滚动。
 * 高亮层绝对定位铺在输入框背后，两者共用同一盒模型，因此永远对齐。
 */
function resize() {
  const el = textareaRef.value
  if (!el) return
  const style = getComputedStyle(el)
  const lineHeight = Number.parseFloat(style.lineHeight) || 22
  const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom)
  const max = lineHeight * props.maxRows + padding

  el.style.height = 'auto'
  const next = Math.min(el.scrollHeight, max)
  el.style.height = `${next}px`
  el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden'
}

function handleInput() {
  resize()
  emit('input')
}

function handleFocus() {
  focused.value = true
  startScrollSync()
  emit('focus')
}

function handleBlur() {
  focused.value = false
  stopScrollSync()
  emit('blur')
}

function handleCompositionEnd() {
  // 等 v-model 把组合结果写进 model 后再切回镜像层，避免中间一帧新文字不可见。
  nextTick(() => {
    composing.value = false
    resize()
  })
}

/** 输入框滚动时让高亮层跟随，避免长文本时两层错位。 */
function handleScroll() {
  syncScroll()
  emit('scroll')
}

function syncScroll() {
  const input = textareaRef.value
  const mirror = mirrorRef.value
  if (!input || !mirror) return
  if (mirror.scrollTop !== input.scrollTop) mirror.scrollTop = input.scrollTop
}

/*
 * 光标移动（方向键、点击、输入法）时 textarea 会自己滚动，但滚动事件在同一帧里
 * 不一定先于绘制到达；长文本下镜像层就慢半拍，看起来像光标错位。
 * 聚焦期间用 rAF 持续对齐，成本只有一次属性比较。
 */
let scrollRaf = 0
function startScrollSync() {
  if (scrollRaf) return
  const tick = () => {
    if (!focused.value) {
      scrollRaf = 0
      return
    }
    syncScroll()
    scrollRaf = requestAnimationFrame(tick)
  }
  scrollRaf = requestAnimationFrame(tick)
}
function stopScrollSync() {
  if (scrollRaf) cancelAnimationFrame(scrollRaf)
  scrollRaf = 0
}

watch(model, () => nextTick(() => {
  resize()
  syncScroll()
}))
watch(
  () => props.maxRows,
  () => nextTick(resize),
)
onMounted(resize)
onBeforeUnmount(stopScrollSync)

function focus() {
  textareaRef.value?.focus()
}

function getTextarea(): HTMLTextAreaElement | null {
  return textareaRef.value
}

/** 把光标放到指定位置，供 @ 插入后使用。 */
function setCaret(position: number) {
  const el = textareaRef.value
  if (!el) return
  el.focus()
  el.setSelectionRange(position, position)
}

defineExpose({ focus, resize, getTextarea, setCaret })
</script>

<style scoped>
.mention-input {
  display: block;
  width: 100%;
  min-width: 0;
}

/* 输入框与高亮层共用这一个盒子 */
.mi-stack {
  position: relative;
  width: 100%;
  min-width: 0;
}

.mi-mirror,
.mi-input {
  display: block;
  width: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  font: inherit;
  font-size: inherit;
  line-height: 1.65;
  letter-spacing: inherit;
  text-align: left;
  white-space: pre-wrap;
  /*
   * textarea 对 overflow-wrap:anywhere 的支持和普通块不一致，长串英文/代码会在
   * 两层里换到不同位置，字数一多光标就整体偏移。统一用 break-word + normal，
   * 让浏览器对两层的断行算法完全一致。
   */
  overflow-wrap: break-word;
  word-break: normal;
}

/*
 * 高亮层：垫在输入框下方，只负责画 @ 引用的底色。
 * 文字本身完全透明——真正可见的文字和光标都来自上面的 textarea，
 * 这样即使两层断行有细微差异，光标也永远和用户看到的文字对齐。
 */
.mi-mirror {
  position: absolute;
  inset: 0;
  overflow: hidden;
  color: transparent;
  -webkit-text-fill-color: transparent;
  pointer-events: none;
}

.mi-placeholder {
  color: var(--sf-ink-3);
  -webkit-text-fill-color: var(--sf-ink-3);
}

/* @引用与普通文字区分：只改变颜色和底色，绝不改变字宽与行盒， */
/* 否则镜像层会比 textarea 里的透明文字多出 padding，光标就会错位。 */
.mi-mention {
  display: inline;
  margin: 0;
  padding: 0;
  border-radius: 3px;
  background: var(--sf-terra-wash);
  color: transparent;
  -webkit-text-fill-color: transparent;
  font-weight: inherit;
  -webkit-box-decoration-break: clone;
  box-decoration-break: clone;
}

/*
 * 输入层在文档流里，负责决定高度；
 * 文字完全透明，只保留可见光标，避免与高亮层重影。
 */
.mi-input {
  position: relative;
  z-index: 1;
  min-height: 1.65em;
  resize: none;
  outline: none;
  background: transparent;
  /* 文字由输入层自己显示：光标与文字永远同源，长文本也不会错位。 */
  color: inherit !important;
  -webkit-text-fill-color: currentColor !important;
  text-shadow: none;
  caret-color: var(--sf-ink);
  /*
   * 滚动条会占用内容宽度（约 15px），而且 clientWidth 是取整的，
   * 镜像层再怎么同步都会差零点几像素，长文本换行点一错，光标就跳到下一行。
   * 直接隐藏滚动条，两层宽度都是父容器的 100%，几何完全一致。
   */
  scrollbar-width: none;
}

.mi-input::-webkit-scrollbar {
  width: 0;
  height: 0;
}

/*
 * 输入法组合文字只存在于原生输入层，尚未同步到镜像层。
 * 组合期间直接显示原生深色文字并隐藏旧镜像，避免英文拼音透明或两层重影。
 */
.mention-input.is-composing .mi-input {
  color: #20242a !important;
  -webkit-text-fill-color: #20242a !important;
}

.mention-input.is-composing .mi-mirror {
  visibility: hidden;
}

.mi-input::selection {
  background: rgba(47, 111, 237, 0.2);
}
</style>
