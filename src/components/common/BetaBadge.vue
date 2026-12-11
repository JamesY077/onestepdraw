<template>
  <span class="beta-badge" :class="{ 'is-solid': solid }" aria-label="当前为测试版">BETA</span>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ solid?: boolean }>(), { solid: false })
</script>

<style scoped>
.beta-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px 6px;
  border: 1px solid rgba(180, 85, 58, 0.28);
  border-radius: 999px;
  background: rgba(180, 85, 58, 0.08);
  color: var(--sf-terra-strong);
  font-family: var(--sf-font-mono);
  font-size: 9px;
  font-weight: 650;
  letter-spacing: 0.08em;
  line-height: 1.5;
  white-space: nowrap;
}

.beta-badge.is-solid {
  border-color: transparent;
  background: var(--sf-terra);
  color: #fffaf4;
}
</style>
