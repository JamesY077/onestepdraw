<template>
  <div class="asset-preview">
    <div class="asset-preview-bar">
      <span class="asset-preview-kind">{{ kindLabel }}</span>
      <strong class="asset-preview-name" :title="asset.name">{{ asset.name }}</strong>
      <span v-if="asset.duration" class="asset-preview-meta">{{ asset.duration.toFixed(1) }}s</span>
      <span class="asset-preview-spacer" />
      <button type="button" class="asset-preview-add" @click="emit('add', asset.id)">
        加入轨道
      </button>
      <button type="button" class="asset-preview-close" title="关闭预览" @click="emit('close')">×</button>
    </div>

    <div class="asset-preview-stage">
      <video
        v-if="asset.kind === 'video'"
        :key="asset.id"
        class="asset-preview-media"
        :src="asset.url"
        :poster="asset.thumbnail || undefined"
        controls
        autoplay
        loop
        playsinline
      />
      <img
        v-else-if="asset.kind === 'image'"
        :key="asset.id"
        class="asset-preview-media"
        :src="asset.url"
        alt=""
      />
      <div v-else-if="asset.kind === 'audio'" class="asset-preview-audio">
        <span class="asset-preview-wave" aria-hidden="true">
          <i v-for="n in 32" :key="n" :style="{ height: `${18 + ((n * 37) % 62)}%` }" />
        </span>
        <audio :key="asset.id" :src="asset.url" controls autoplay />
      </div>
      <iframe
        v-else-if="asset.kind === 'motion' || asset.kind === 'animation'"
        :key="asset.id"
        class="asset-preview-media asset-preview-frame"
        :src="asset.url"
        :title="asset.name"
        sandbox="allow-scripts"
      />
    </div>

    <p class="asset-preview-hint">
      {{ asset.kind === 'audio' ? '试听确认后再加入轨道' : '预览确认后再加入轨道' }} · 也可以直接拖到下方时间轴
    </p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { ProjectAsset } from '@/types/edit'

const props = defineProps<{ asset: ProjectAsset }>()
const emit = defineEmits<{
  (event: 'close'): void
  (event: 'add', assetId: string): void
}>()

const kindLabel = computed(() => ({
  video: '视频',
  image: '图片',
  audio: '音频',
  motion: '动效工程',
  animation: '代码动画',
} as Record<string, string>)[props.asset.kind] || '素材')

void props
</script>

<style scoped>
.asset-preview {
  position: absolute;
  inset: 0;
  z-index: 6;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  background: rgba(9, 11, 16, 0.94);
  backdrop-filter: blur(6px);
}

.asset-preview-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
  color: var(--text-strong, #eef2f8);
}

.asset-preview-kind {
  flex: none;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(120, 170, 255, 0.16);
  color: #9cc2ff;
  font-size: 11px;
}

.asset-preview-name {
  overflow: hidden;
  max-width: 46%;
  font-size: 13px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.asset-preview-meta {
  color: var(--text-muted, #8b93a3);
  font-size: 12px;
}

.asset-preview-spacer {
  flex: 1;
}

.asset-preview-add,
.asset-preview-close {
  flex: none;
  height: 28px;
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
  color: inherit;
  font-size: 12px;
  cursor: pointer;
}

.asset-preview-add {
  padding: 0 14px;
  border-color: rgba(120, 170, 255, 0.5);
  background: rgba(90, 140, 255, 0.2);
  color: #cfe0ff;
}

.asset-preview-add:hover {
  background: rgba(90, 140, 255, 0.34);
}

.asset-preview-close {
  width: 28px;
  font-size: 18px;
  line-height: 1;
}

.asset-preview-stage {
  position: relative;
  flex: 1;
  display: grid;
  place-items: center;
  min-height: 0;
  overflow: hidden;
  border-radius: 12px;
  background: #05070b;
}

.asset-preview-media {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
}

.asset-preview-frame {
  width: 100%;
  height: 100%;
  border: 0;
  background: #fff;
}

.asset-preview-audio {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
  width: min(520px, 86%);
}

.asset-preview-wave {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  height: 96px;
}

.asset-preview-wave i {
  flex: 1;
  min-width: 2px;
  border-radius: 2px;
  background: linear-gradient(180deg, #7fb0ff, #3f6bd8);
}

.asset-preview-hint {
  margin: 0;
  color: var(--text-muted, #8b93a3);
  font-size: 12px;
  text-align: center;
}
</style>
