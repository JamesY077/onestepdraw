<template>
  <svg
    class="brand-mark"
    :width="size"
    :height="size"
    viewBox="0 0 1024 1024"
    fill="none"
    role="img"
    :aria-label="`${BRAND_NAME_EN}${BRAND_NAME_CN ? ' ' + BRAND_NAME_CN : ''}`"
  >
    <!-- 与 design/app-icon 同一套分层：石墨底、帧、步、下一步的蓝点 -->
    <defs>
      <linearGradient :id="gradientId" x1="0.15" y1="0" x2="0.85" y2="1">
        <stop offset="0" :stop-color="inverted ? '#FFFFFF' : '#2F3742'" />
        <stop offset="0.55" :stop-color="inverted ? '#F3F5F8' : '#1C222A'" />
        <stop offset="1" :stop-color="inverted ? '#E6EAF0' : '#11151A'" />
      </linearGradient>
    </defs>
    <rect x="102" y="102" width="820" height="820" rx="196" :fill="`url(#${gradientId})`" />
    <rect
      x="103.5"
      y="103.5"
      width="817"
      height="817"
      rx="194.5"
      fill="none"
      :stroke="inverted ? '#14181E' : '#FFFFFF'"
      :stroke-opacity="inverted ? 0.1 : 0.12"
      stroke-width="3"
    />
    <rect
      x="256"
      y="256"
      width="512"
      height="512"
      rx="116"
      fill="none"
      :stroke="inverted ? '#14181E' : '#FFFFFF'"
      :stroke-opacity="inverted ? 0.26 : 0.36"
      stroke-width="32"
    />
    <path
      d="M338 636H446V520H554V404H596"
      fill="none"
      :stroke="inverted ? '#14181E' : '#FFFFFF'"
      stroke-width="50"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <circle cx="662" cy="404" r="32" fill="#4C8DFF" />
  </svg>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import { BRAND_NAME_CN, BRAND_NAME_EN } from '@/features/brand'

withDefaults(defineProps<{ size?: number; inverted?: boolean }>(), {
  size: 28,
  inverted: false,
})

// 每个实例独立的渐变 id，避免多个图标互相覆盖。
const gradientId = `brand-mark-${useId()}`
</script>

<style scoped>
.brand-mark {
  display: block;
  flex: none;
}
</style>
