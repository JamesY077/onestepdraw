<template>
  <span class="brand-lockup" :style="{ '--brand-mark-size': `${size}px` }">
    <BrandMark :size="size" :inverted="inverted" />
    <span class="brand-wordmark">{{ BRAND_NAME_EN }}</span>
    <BetaBadge v-if="beta" />
  </span>
</template>

<script setup lang="ts">
import BrandMark from '@/components/agent/BrandMark.vue'
import BetaBadge from '@/components/common/BetaBadge.vue'
import { BRAND_NAME_EN } from '@/features/brand'

/**
 * 统一的品牌字标：图标 + Stepframe 文字 + 可选 BETA。
 * 所有页面都从这里取，字号、字重、字距与垂直居中只有一处定义。
 */
withDefaults(
  defineProps<{
    size?: number
    beta?: boolean
    inverted?: boolean
  }>(),
  { size: 26, beta: false, inverted: false },
)
</script>

<style scoped>
.brand-lockup {
  display: inline-flex;
  align-items: center;
  gap: calc(var(--brand-mark-size) * 0.36);
  min-height: var(--brand-mark-size);
  line-height: 1;
}

.brand-wordmark {
  margin-top: -0.04em;
  color: var(--sf-ink);
  font-family: var(--sf-font-brand);
  font-size: calc(var(--brand-mark-size) * 0.78);
  font-weight: 600;
  letter-spacing: -0.032em;
  line-height: 1;
  white-space: nowrap;
}
</style>
