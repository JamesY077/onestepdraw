<template>
  <div class="edit-page">
    <header class="es-topbar">
      <div class="es-top-left">
        <button type="button" class="es-back" title="返回项目列表" aria-label="返回项目列表" @click="goProjectList">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14.5 6 8.5 12l6 6" />
          </svg>
        </button>
        <BrandMark :size="22" />
        <input
          v-if="project"
          class="project-name"
          :value="project.name"
          aria-label="项目名称"
          @change="renameProject"
          @keydown.enter="blurTarget"
        />
        <span v-if="project" class="save-state" :class="{ error: projectStore.storageError }">
          {{ projectStore.storageError ? '未保存 · 本地存储已满' : '已自动保存' }}
        </span>
      </div>

      <div class="es-top-right">
        <template v-if="project">
          <label class="top-field">
            <span>比例</span>
            <select :value="project.aspectRatio" @change="setAspect">
              <option v-for="ratio in PROJECT_ASPECT_RATIOS" :key="ratio" :value="ratio">{{ ratio }}</option>
            </select>
          </label>
          <label class="top-field">
            <span>分辨率</span>
            <select :value="project.resolution" @change="setResolution">
              <option value="768P">768P</option>
              <option value="1080P">1080P</option>
              <option value="2K">2K</option>
              <option value="4K">4K</option>
            </select>
          </label>
          <label class="top-field">
            <span>帧率</span>
            <select :value="project.fps" @change="setFps">
              <option :value="24">24</option>
              <option :value="25">25</option>
              <option :value="30">30</option>
              <option :value="60">60</option>
            </select>
          </label>
          <button type="button" class="top-action json" @click="versionsOpen = true">版本</button>
          <button type="button" class="top-action json" title="导出工程文件（JSON，可重新导入继续编辑），不是成片" @click="exportProject">工程 JSON</button>
          <label class="top-field export-format" :title="exportFormatInfo(exportFormat).description">
            <span>格式</span>
            <select :value="exportFormat" :disabled="exporting" @change="setExportFormat">
              <option v-for="item in EXPORT_FORMATS" :key="item.id" :value="item.id">{{ item.label }}</option>
            </select>
          </label>
          <button type="button" class="top-action export" :disabled="exporting" :title="exportFormatInfo(exportFormat).description" @click="startExport">
            {{ exporting ? `导出 ${Math.round(exportRatio * 100)}%` : '导出视频' }}
          </button>
        </template>
        <button type="button" class="top-icon" title="模板库" aria-label="模板库" @click="openTemplatePage">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
            <rect x="3.4" y="4.4" width="7.2" height="7.2" rx="2" />
            <rect x="13.4" y="4.4" width="7.2" height="7.2" rx="2" />
            <rect x="3.4" y="14.4" width="7.2" height="5.2" rx="2" />
            <rect x="13.4" y="14.4" width="7.2" height="5.2" rx="2" />
          </svg>
        </button>
        <button type="button" class="top-icon" title="设置" aria-label="设置" @click="router.push('/settings')">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.11a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.11A1.7 1.7 0 0 0 4.67 8.9a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.11A1.7 1.7 0 0 0 15.1 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.11a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.11a1.7 1.7 0 0 0-1.49.86z" />
          </svg>
        </button>
        <button
          type="button"
          class="top-action chat-launch"
          :class="{ active: mobileChatOpen }"
          @click="mobileChatOpen = !mobileChatOpen"
        >
          {{ mobileChatOpen ? '关闭对话' : pendingClipCount ? `创作对话 · ${pendingClipCount}` : '创作对话' }}
        </button>
        <button type="button" class="top-action primary" @click="createNewProject">新建项目</button>
      </div>
    </header>

    <div
      v-if="project"
      class="es-body"
      :class="{ 'chat-open': mobileChatOpen }"
      :style="{
        '--studio-chat-width': `${chatWidth}px`,
        '--studio-timeline-height': `${timelineHeight}px`,
      }"
    >
      <aside class="es-rail">
        <div class="rail-tabs">
          <button type="button" :class="{ active: railTab === 'projects' }" @click="railTab = 'projects'">项目</button>
          <button type="button" :class="{ active: railTab === 'assets' }" @click="railTab = 'assets'">
            素材<span v-if="project.assets.length">{{ project.assets.length }}</span>
          </button>
          <button type="button" :class="{ active: railTab === 'motion' }" @click="motionRail">动效</button>
          <button type="button" :class="{ active: railTab === 'captions' }" @click="railTab = 'captions'">字幕</button>
        </div>

        <CaptionPanel v-if="railTab === 'captions'" :project="project" />

        <div v-if="railTab === 'motion'" class="rail-assets">
          <button type="button" class="rail-upload rail-motion-new" @click="createBlankMotion">
            <span>＋</span> {{ motionCreating ? '正在创建…' : '新建空白动效工程' }}
          </button>
          <button type="button" class="rail-motion-library" @click="goMotionTemplates">
            从 动效模板复刻 →
          </button>
          <p v-if="motionError" class="rail-empty">{{ motionError }}</p>
          <p v-if="!motion.projects.length" class="rail-empty">
            动效工程是 动效工程原生 HTML：可以改文案、配色、镜头和 GSAP 动效，再渲染成 MP4。
          </p>
          <button
            v-for="item in motion.projects"
            :key="item.id"
            type="button"
            class="rail-asset"
            :title="`${item.name} · 点击加入时间轴`"
            @click="addMotionToTimeline(item)"
          >
            <span class="rail-asset-thumb"><span>动效</span></span>
            <span class="rail-asset-copy">
              <strong>{{ item.name }}</strong>
              <small>{{ item.width }}×{{ item.height }} · {{ relativeTime(item.updatedAt) }}</small>
            </span>
          </button>
        </div>

        <div v-if="railTab === 'projects'" class="rail-projects">
          <button type="button" class="rail-back-list" @click="goProjectList">
            ← 返回项目列表
          </button>
          <div
            v-for="item in projectStore.sortedProjects"
            :key="item.id"
            class="rail-project"
            :class="{ active: item.id === project.id }"
            role="button"
            tabindex="0"
            @click="openProject(item.id)"
            @keydown.enter="openProject(item.id)"
            @keydown.space.prevent="openProject(item.id)"
          >
            <span class="rail-project-name">{{ item.name }}</span>
            <span class="rail-project-meta">{{ item.aspectRatio }} · {{ clipCount(item) }} 段</span>
            <span class="rail-project-time">{{ relativeTime(item.updatedAt) }}</span>
            <span
              class="rail-project-del"
              role="button"
              tabindex="0"
              title="删除项目"
              @click.stop="removeProject(item.id)"
              @keydown.enter.stop="removeProject(item.id)"
            >×</span>
          </div>
        </div>

        <div v-else-if="railTab === 'assets'" class="rail-assets">
          <label class="rail-upload">
            <input type="file" accept="image/*,video/*,audio/*,.html,.htm,.jsx,.tsx,text/html" multiple @change="handleUpload" />
            <span>＋</span> 上传素材
          </label>

          <p v-if="!project.assets.length" class="rail-empty">
            还没有素材。对话里生成的图片 / 视频 / 配音会自动出现在这里。
          </p>

          <div
            v-for="asset in project.assets"
            :key="asset.id"
            class="rail-asset"
            :class="{ active: previewAssetId === asset.id }"
            draggable="true"
            role="button"
            tabindex="0"
            :title="`${asset.name} · 点击在主画面预览`"
            @click="openAssetPreview(asset.id)"
            @keydown.enter="openAssetPreview(asset.id)"
            @dragstart="startAssetDrag($event, asset.id)"
          >
            <span class="rail-asset-thumb">
              <img v-if="asset.kind === 'image'" :src="asset.thumbnail || asset.url" alt="" />
              <span v-else>{{ asset.kind === 'video' ? '视频' : asset.kind === 'animation' ? '</>' : asset.kind === 'motion' ? '动效' : '音频' }}</span>
            </span>
            <span class="rail-asset-copy">
              <strong>{{ asset.name }}</strong>
              <small>{{ asset.kind === 'video' ? '视频' : asset.kind === 'image' ? '图片' : asset.kind === 'animation' ? '代码动画' : asset.kind === 'motion' ? '动效工程' : '音频' }}<template v-if="asset.duration"> · {{ asset.duration.toFixed(1) }}s</template></small>
            </span>
            <span class="rail-asset-actions">
              <button
                type="button"
                class="rail-asset-action"
                :title="`把「${asset.name}」加入轨道`"
                @click.stop="addAssetToEnd(asset.id)"
                @keydown.enter.stop="addAssetToEnd(asset.id)"
              >＋</button>
              <button
                type="button"
                class="rail-asset-action rail-asset-action--danger"
                :title="`删除素材「${asset.name}」`"
                @click.stop="deleteAsset(asset.id)"
                @keydown.enter.stop="deleteAsset(asset.id)"
              >×</button>
            </span>
          </div>
        </div>
      </aside>

      <main ref="mainRef" class="es-main">
        <section class="es-preview">
          <div class="preview-view-switch" role="tablist" aria-label="预览视图">
            <button
              type="button"
              role="tab"
              :aria-selected="previewTab === 'main'"
              :class="{ active: previewTab === 'main' }"
              @click="previewTab = 'main'"
            >
              <strong>主画面</strong>
              <span>Player</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="previewTab === 'storyboard'"
              :class="{ active: previewTab === 'storyboard' }"
              @click="previewTab = 'storyboard'"
            >
              <strong>分镜</strong>
              <span>{{ activeConversation?.storyboard ? `${activeConversation.storyboard.shots.length} 镜 · ${activeConversation.storyboard.status === 'draft' ? '待确认' : '已确认'}` : 'Storyboard' }}</span>
            </button>
          </div>
          <div v-show="previewTab === 'main'" class="preview-stage">
            <StudioPreview
              :project="project"
              :playing="playing"
              :selected-motion-elements="selectedMotionElements"
              :motion-selection-clip-id="motionElementScopeClipId"
              @toggle-play="togglePlay"
              @pause="playing = false"
              @seek="seek"
              @select-motion-elements="handleMotionElementSelect"
              @edit-motion-element="handleMotionElementEdit"
            />
            <AssetPreview
              v-if="previewAsset"
              :asset="previewAsset"
              @close="previewAssetId = ''"
              @add="addAssetFromPreview"
            />
          </div>
          <StoryboardPanel
            v-if="previewTab === 'storyboard'"
            :storyboard="activeConversation?.storyboard"
            :production="activeConversation?.production"
            :engine="activeConversation?.creativeEngine || 'aigc'"
            :busy="conversationBusy || storyboardMediaBusy"
            @confirm="confirmCurrentStoryboard"
            @resume="resumeCurrentProduction"
            @update-shot="updateCurrentStoryboardShot"
            @replace-media="replaceCurrentStoryboardMedia"
            @regenerate-shot="regenerateCurrentStoryboardShot"
          />
        </section>
          <ClipInspector
            v-if="inspectorOpen && selectedEntries.length"
            :entries="selectedEntries"
            :project-id="project?.id || ''"
            :selected-motion-elements="selectedMotionElements"
            @close="inspectorOpen = false"
            @ask-ai="askAiForSelection"
            @select-elements="handleMotionElementSelect"
            @update-clip="updateSelectedClip"
            @duplicate="duplicateSelected"
            @split="splitAtPlayhead"
            @remove="removeSelectedClip"
          />
      </main>

      <div ref="timelineRef" class="es-timeline">
        <div
          class="timeline-resizer"
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整时间轴高度"
          title="拖动调整时间轴高度，双击复位"
          @pointerdown="startTimelineResize"
          @dblclick="resetTimelineHeight"
        >
          <span aria-hidden="true" />
        </div>
        <TimelineTracks
          v-model:pxPerSec="pxPerSec"
          v-model:note="clipNote"
          :project="project"
          :selected-clip-id="selectedClipId"
          :selected-clip-ids="selectedClipIds"
          :selected-motion-elements="selectedMotionElements"
          :selected-motion-element-clip-id="motionElementScopeClipId"
          :playing="playing"
          :selected-track-id="selectedTrackId"
          :can-undo="canUndo"
          :can-redo="canRedo"
          @seek="seek"
          @select="handleTimelineSelect"
          @select-track="handleTrackSelect"
          @move-clip="moveClip"
          @move-clips="moveClips"
          @trim-clip="trimClip"
          @toggle-mute="toggleMute"
          @add-track="addTrack"
          @add-asset="handleAddAsset"
          @split="splitAtPlayhead"
          @duplicate="duplicateSelected"
          @remove="removeSelectedClip"
          @ask-ai="askAiForSelection"
          @auto-align="openAutoAlign"
          @inspector="inspectorOpen = true"
          @group="groupSelectedClips"
          @ungroup="ungroupSelectedClips"
          @undo="undo"
          @redo="redo"
          @fit="fitTimeline"
          @shortcuts="shortcutsOpen = true"
        />
      </div>

      <div class="es-chat">
        <StudioChat
          ref="studioChatRef"
          :conversation-id="conversationId"
          :project-id="project.id"
          :selected-clips="selectedAgentClips"
          :pending-batches="pendingClipBatches"
          :clip-note="clipNote"
          @clear-clips="clearTimelineSelection"
          @clear-note="clipNote = ''"
          @remove-batch="removePendingBatch"
          @clear-pending="clearPendingBatches"
          @consume-pending="consumePendingBatches"
          @sent="clearTimelineSelection"
        />
      </div>

      <div
        class="chat-resizer"
        role="separator"
        aria-orientation="vertical"
        title="拖动调整对话栏宽度"
        @pointerdown="startChatResize"
      />
    </div>

    <div v-else-if="!autoOpeningProject" class="es-empty">
      <BrandMark :size="44" />
      <h1>还没有剪辑项目</h1>
      <p>新建一个项目，或在对话里用「创作对话」说一句视频需求，会自动创建项目并进入剪辑台。</p>
      <div class="es-empty-actions">
        <button type="button" class="top-action primary" @click="createNewProject">新建项目</button>
        <button type="button" class="top-action" @click="router.push('/chat')">回到对话</button>
      </div>
      <ul v-if="projectStore.sortedProjects.length" class="es-empty-list">
        <li v-for="item in projectStore.sortedProjects.slice(0, 6)" :key="item.id">
          <button type="button" @click="openProject(item.id)">
            <strong>{{ item.name }}</strong>
            <small>{{ item.aspectRatio }} · {{ clipCount(item) }} 段 · {{ relativeTime(item.updatedAt) }}</small>
          </button>
        </li>
      </ul>
    </div>

    <div v-if="exporting" class="export-panel" role="status">
      <div class="export-head">
        <strong>正在导出 {{ exportFormatInfo(exportFormat).label }}</strong>
        <span>{{ exportNote }}</span>
      </div>
      <div class="export-bar"><i :style="{ width: `${Math.round(exportRatio * 100)}%` }" /></div>
      <div class="export-foot">
        <span>{{ Math.round(exportRatio * 100) }}%</span>
        <button type="button" @click="cancelExport">取消</button>
      </div>
    </div>

    <div v-if="!exporting && exportIssues.length" class="export-issues" role="status">
      <div class="export-issues-head">
        <strong>{{ summarizeIssues(exportIssues) }}</strong>
        <button type="button" aria-label="关闭校验结果" @click="exportIssues = []">✕</button>
      </div>
      <ul>
        <li v-for="issue in exportIssues" :key="issue.code" :class="`is-${issue.level}`">
          {{ issue.message }}
        </li>
      </ul>
    </div>

    <VersionHistory
      v-if="project && versionsOpen"
      :project="project"
      @close="versionsOpen = false"
      @restored="onVersionRestored"
    />

    <div v-if="shortcutsOpen" class="shortcuts-backdrop" @click.self="shortcutsOpen = false">
      <section class="shortcuts-panel" role="dialog" aria-modal="true" aria-label="剪辑快捷键">
        <header>
          <div>
            <strong>剪辑快捷键</strong>
            <p>剪辑台里直接按，输入框内不会触发。</p>
          </div>
          <button type="button" aria-label="关闭快捷键面板" @click="shortcutsOpen = false">✕</button>
        </header>
        <div class="shortcuts-grid">
          <div v-for="group in SHORTCUT_GROUPS" :key="group.title" class="shortcut-group">
            <h4>{{ group.title }}</h4>
            <div v-for="item in group.items" :key="`${group.title}-${item.label}`" class="shortcut-row">
              <span>{{ item.label }}</span>
              <kbd>{{ item.keys }}</kbd>
            </div>
          </div>
        </div>
        <footer>macOS 用 ⌘，Windows / Linux 用 Ctrl；按 <kbd>?</kbd> 随时打开。</footer>
      </section>
    </div>

    <div v-if="autoAlignOpen && project" class="align-backdrop" @click.self="closeAutoAlign">
      <section class="align-panel" role="dialog" aria-modal="true" aria-label="自动逐字对齐">
        <header>
          <div>
            <strong>自动逐字对齐</strong>
            <p>音频旁白和画面素材齐了以后，会把 <code>@逐字对齐</code> 提示词写入右侧对话框，由 Agent 执行逐字对齐。</p>
          </div>
          <button type="button" aria-label="关闭自动逐字对齐" @click="closeAutoAlign">✕</button>
        </header>
        <div class="align-body">
          <div class="align-state" :class="{ ok: autoAlignDialogState.hasAudio }">
            <span class="align-state-dot" aria-hidden="true" />
            <div>
              <strong>音频旁白</strong>
              <p v-if="autoAlignState.hasAudio">已检测到音频轨道：{{ autoAlignAudioSummary }}</p>
              <p v-else-if="autoAlignAudioFile">已选择上传：{{ autoAlignAudioFile.name }}</p>
              <p v-else>还没有可对齐的音频</p>
            </div>
          </div>
          <label v-if="!autoAlignState.hasAudio" class="align-upload" :class="{ picked: !!autoAlignAudioFile }">
            <input type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus" @change="pickAutoAlignAudio" />
            <span class="align-upload-title">{{ autoAlignAudioFile ? autoAlignAudioFile.name : '上传需要对齐的视频的音频' }}</span>
            <small>{{ autoAlignAudioFile ? `${autoAlignFileSize(autoAlignAudioFile)} · 点击更换` : '支持 MP3 / WAV / M4A / AAC 等音频文件' }}</small>
          </label>

          <div class="align-state" :class="{ ok: autoAlignDialogState.hasVisual }">
            <span class="align-state-dot" aria-hidden="true" />
            <div>
              <strong>画面素材</strong>
              <p v-if="autoAlignState.hasVisual">已检测到画面轨道：{{ autoAlignVisualSummary }}</p>
              <p v-else-if="autoAlignVisualFile">已选择上传：{{ autoAlignVisualFile.name }}</p>
              <p v-else>还没有视频 / 动画 / 动效画面</p>
            </div>
          </div>
          <label v-if="!autoAlignState.hasVisual" class="align-upload" :class="{ picked: !!autoAlignVisualFile }">
            <input type="file" accept="video/*,image/*,.mp4,.mov,.webm,.m4v,.png,.jpg,.jpeg,.webp,.gif" @change="pickAutoAlignVisual" />
            <span class="align-upload-title">{{ autoAlignVisualFile ? autoAlignVisualFile.name : '上传需要对齐的画面素材' }}</span>
            <small>{{ autoAlignVisualFile ? `${autoAlignFileSize(autoAlignVisualFile)} · 点击更换` : '支持视频 / 图片（MP4 / MOV / PNG / JPG 等）' }}</small>
          </label>

          <p v-if="autoAlignUploadError" class="align-error">{{ autoAlignUploadError }}</p>
        </div>
        <footer>
          <span class="align-hint">
            {{ autoAlignCanConfirm
              ? '音频与画面已齐，确认后上传所选素材并把提示词写入对话框，不会自动发送。'
              : autoAlignMissingHint }}
          </span>
          <button type="button" @click="closeAutoAlign">取消</button>
          <button
            type="button"
            class="primary"
            :disabled="!autoAlignCanConfirm || autoAlignUploading"
            @click="confirmAutoAlign"
          >
            {{ autoAlignUploading ? '上传中…' : '确认并写入对话框' }}
          </button>
        </footer>
      </section>
    </div>

    <div v-if="toast" class="es-toast" role="status">{{ toast }}</div>

  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BrandMark from '@/components/agent/BrandMark.vue'
import StudioPreview from '@/components/edit/StudioPreview.vue'
import AssetPreview from '@/components/edit/AssetPreview.vue'
import StoryboardPanel from '@/components/edit/StoryboardPanel.vue'
import TimelineTracks from '@/components/edit/TimelineTracks.vue'
import StudioChat from '@/components/edit/StudioChat.vue'
import ClipInspector from '@/components/edit/ClipInspector.vue'
import CaptionPanel from '@/components/edit/CaptionPanel.vue'
import VersionHistory from '@/components/edit/VersionHistory.vue'
import { useAgentStore } from '@/stores/agentStore'
import { useEditProjectStore, projectDuration } from '@/stores/editProjectStore'
import { useMotionStore } from '@/stores/motionStore'
import { rememberTemplatesReturn } from '@/features/template/navigation'
import { motionFileUrl, type MotionProject } from '@/api/motion'
import { playhead, setPlayhead } from '@/features/edit/playhead'
import { motionElementKey } from '@/features/edit/motionElements'
import {
  elementSnippet,
  locateMotionElement,
  nudgeMotionElement,
  removeMotionElement,
  renameMotionElementText,
} from '@/features/edit/motionSourceEdit'
import {
  EXPORT_FORMATS,
  exportFormatInfo,
  exportProjectVideo,
  inspectExportedVideo,
  type ExportFormat,
} from '@/features/edit/exportVideo'
import { summarizeIssues, verifyExport, type ExportActual, type ExportIssue } from '@/features/edit/exportVerification'
import { confirmDialog } from '@/features/ui/dialog'
import { autoAlignMaterialState, buildAutoAlignPrompt } from '@/features/edit/autoAlign'
import { consumeTemplatesFlash, describeTemplatesFlash } from '@/features/template/navigation'
import type { AgentClipRef, AgentMotionElementRef } from '@/types/agent'
import { uploadAttachment } from '@/features/agent/attachments'
import {
  MAX_PROJECT_SECONDS,
  PROJECT_ASPECT_RATIOS,
  type EditTrackKind,
  type ProjectAsset,
  type ProjectResolution,
  type TimelineClip,
} from '@/types/edit'

const route = useRoute()
const router = useRouter()

function openTemplatePage() {
  router.push({
    path: '/templates',
    query: { from: `/edit/${projectId.value || ''}`.replace(/\/$/, '') },
  })
}

const projectStore = useEditProjectStore()
const agentStore = useAgentStore()

const railTab = ref<'projects' | 'assets' | 'motion' | 'captions'>('projects')
const previewTab = ref<'main' | 'storyboard'>('main')
const mainRef = ref<HTMLElement | null>(null)
const timelineRef = ref<HTMLElement | null>(null)
const CHAT_WIDTH_KEY = 'onestep_studio_chat_width_v1'
const TIMELINE_HEIGHT_KEY = 'onestep_studio_timeline_height_v1'
const EXPORT_FORMAT_KEY = 'onestep_studio_export_format_v1'
const TIMELINE_MIN_HEIGHT = 150
const chatWidth = ref(readChatWidth())
const timelineHeight = ref(readTimelineHeight())
const shortcutsOpen = ref(false)
const autoAlignOpen = ref(false)
const autoAlignAudioFile = ref<File | null>(null)
const autoAlignVisualFile = ref<File | null>(null)
const autoAlignUploadError = ref('')
const autoAlignUploading = ref(false)
const versionsOpen = ref(false)
const pxPerSec = ref(52)
const clock = ref('00:00.0')
const playing = ref(false)
const selectedClipId = ref('')
const selectedClipIds = ref<string[]>([])
/** 时间轴当前选择粒度：片段 / 整条轨道；元素级由主画面点选单独标记。 */
const selectionScope = ref<'clip' | 'track'>('clip')
const selectedTrackId = ref('')
const inspectorOpen = ref(false)
const studioChatRef = ref<InstanceType<typeof StudioChat> | null>(null)
const mobileChatOpen = ref(false)
const toast = ref('')
const clipboard = ref<{ trackId: string; clip: TimelineClip } | null>(null)
const exporting = ref(false)
/** 最近一次导出的规格校验结果，有问题时在导出面板里列出。 */
const exportIssues = ref<ExportIssue[]>([])
const exportRatio = ref(0)
const exportNote = ref('准备素材')
const exportFormat = ref<ExportFormat>(readExportFormat())
let exportAbort: AbortController | null = null
let toastTimer: number | null = null

function readExportFormat(): ExportFormat {
  const saved = localStorage.getItem(EXPORT_FORMAT_KEY)
  return EXPORT_FORMATS.some((item) => item.id === saved) ? (saved as ExportFormat) : 'mp4'
}

function setExportFormat(event: Event) {
  const value = (event.target as HTMLSelectElement).value as ExportFormat
  exportFormat.value = EXPORT_FORMATS.some((item) => item.id === value) ? value : 'mp4'
  localStorage.setItem(EXPORT_FORMAT_KEY, exportFormat.value)
}

const SHORTCUT_GROUPS = [
  {
    title: '播放与定位',
    items: [
      { label: '播放 / 暂停', keys: 'Space' },
      { label: '前后 0.1 秒', keys: '← / →' },
      { label: '前后 1 秒', keys: '⇧ ← / →' },
      { label: '跳到片头 / 片尾', keys: 'Home / End' },
    ],
  },
  {
    title: '编辑',
    items: [
      { label: '在播放头分割', keys: '⌘B / ⌘K' },
      { label: '复制片段', keys: '⌘D' },
      { label: '复制 / 剪切', keys: '⌘C / ⌘X' },
      { label: '粘贴到播放头', keys: '⌘V' },
      { label: '删除片段', keys: 'Delete' },
      { label: '全选片段', keys: '⌘A' },
      { label: '把选中片段加入待发送', keys: '⌘ Enter' },
      { label: '撤销 / 重做', keys: '⌘Z / ⇧⌘Z' },
    ],
  },
  {
    title: '视图',
    items: [
      { label: '缩放时间轴', keys: '+ / −' },
      { label: '适配窗口', keys: '\\' },
      { label: '微调选中片段', keys: '⌥ ← / →' },
      { label: '静音所在轨道', keys: 'M' },
      { label: '取消选择 / 关闭面板', keys: 'Esc' },
      { label: '导出 MP4', keys: '⌘S' },
    ],
  },
]

const projectId = computed(() => String(route.params.id || ''))
const project = computed(() => projectStore.getProject(projectId.value))
const autoAlignState = computed(() => autoAlignMaterialState(project.value))
const autoAlignDialogState = computed(() => autoAlignMaterialState(project.value, {
  audioUploaded: !!autoAlignAudioFile.value,
  visualUploaded: !!autoAlignVisualFile.value,
}))
const autoAlignAudioSummary = computed(() => {
  const clips = project.value?.tracks
    .filter((track) => track.kind === 'audio')
    .flatMap((track) => track.clips) || []
  const names = [...new Set(clips.map((clip) => clip.name.trim()).filter(Boolean))]
  if (!names.length) return '暂无'
  const shown = names.slice(0, 3).map((name) => `「${name}」`).join('、')
  return names.length > 3 ? `${shown} 等 ${names.length} 段` : shown
})
const autoAlignVisualSummary = computed(() => {
  const clips = project.value?.tracks
    .filter((track) => track.kind !== 'audio')
    .flatMap((track) => track.clips)
    .filter((clip) => clip.kind !== 'audio') || []
  const names = [...new Set(clips.map((clip) => clip.name.trim()).filter(Boolean))]
  if (!names.length) return '暂无'
  const shown = names.slice(0, 3).map((name) => `「${name}」`).join('、')
  return names.length > 3 ? `${shown} 等 ${names.length} 段` : shown
})
const autoAlignCanConfirm = computed(() =>
  !!project.value && autoAlignDialogState.value.ready,
)
const autoAlignMissingHint = computed(() => {
  const missing: string[] = []
  if (!autoAlignDialogState.value.hasAudio) missing.push('音频旁白')
  if (!autoAlignDialogState.value.hasVisual) missing.push('画面素材')
  return `还需要补充${missing.join('和')}，两侧齐全后才能确认。`
})
/** 素材库点选后先在这里预览，确认后再由用户点「加入轨道」。 */
const previewAssetId = ref('')
const previewAsset = computed(() => project.value?.assets.find((item) => item.id === previewAssetId.value) || null)

function openAssetPreview(assetId: string) {
  if (!project.value?.assets.some((item) => item.id === assetId)) return
  previewAssetId.value = assetId
}

function addAssetFromPreview(assetId: string) {
  addAssetToEnd(assetId)
  previewAssetId.value = ''
}

async function deleteAsset(assetId: string) {
  if (!project.value) return
  const asset = project.value.assets.find((item) => item.id === assetId)
  if (!asset) return
  const usage = projectStore.assetUsageCount(project.value, assetId)
  const confirmed = await confirmDialog({
    title: '删除素材',
    message: usage
      ? `「${asset.name}」还在时间轴上用了 ${usage} 段，删除会一起移除这些片段。原始文件不受影响。`
      : `从素材库移除「${asset.name}」？原始文件不受影响。`,
    confirmText: '删除',
    danger: true,
  })
  if (!confirmed) return
  if (projectStore.removeAsset(project.value.id, assetId)) {
    if (previewAssetId.value === assetId) previewAssetId.value = ''
    const alive = new Set(project.value.tracks.flatMap((track) => track.clips.map((clip) => clip.id)))
    selectedClipIds.value = selectedClipIds.value.filter((id) => alive.has(id))
    if (selectedClipId.value && !alive.has(selectedClipId.value)) selectedClipId.value = ''
    showToast(usage ? `已删除素材和 ${usage} 段片段` : '已从素材库删除')
  }
}
/**
 * 项目是二级页面：/edit 由列表页负责选项目，
 * 直接进来只有带 id 的地址才会打开项目，不再自动跳最近项目。
 */
const autoOpeningProject = ref(false)
const conversationId = computed(() => project.value?.conversationId || '')
const activeConversation = computed(() => agentStore.conversations.find((item) => item.id === conversationId.value) || null)
/** 只看当前项目的会话；其他项目并行运行时不应锁住这条片的分镜操作。 */
const conversationBusy = computed(() =>
  !!conversationId.value && agentStore.isConversationBusy(conversationId.value),
)
const timelineDuration = computed(() => projectDuration(project.value))
const canUndo = computed(() => {
  void projectStore.historyTick
  return !!project.value && projectStore.canUndo(project.value.id)
})
const canRedo = computed(() => {
  void projectStore.historyTick
  return !!project.value && projectStore.canRedo(project.value.id)
})

function clipCount(item: { tracks: Array<{ clips: unknown[] }> }): number {
  return item.tracks.reduce((count, track) => count + track.clips.length, 0)
}

function showToast(message: string) {
  toast.value = message
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toast.value = ''
    toastTimer = null
  }, 2200)
}

const storyboardMediaBusy = ref(false)

function updateCurrentStoryboardShot(payload: { shotId: string; prompt?: string; duration?: number }) {
  try {
    agentStore.updateStoryboardShot(conversationId.value, payload.shotId, payload)
    showToast('分镜已保存；脚本有变化的镜头请重做参考图')
  } catch (error: any) {
    showToast(error?.message || '分镜保存失败')
  }
}

async function replaceCurrentStoryboardMedia(payload: { shotId: string; file: File }) {
  if (storyboardMediaBusy.value) return
  storyboardMediaBusy.value = true
  try {
    await agentStore.replaceStoryboardMedia(conversationId.value, payload.shotId, payload.file)
    showToast(`${payload.shotId} 的参考媒体已替换`)
  } catch (error: any) {
    showToast(error?.message || '参考媒体替换失败')
  } finally {
    storyboardMediaBusy.value = false
  }
}

async function regenerateCurrentStoryboardShot(payload: { shotId: string; instruction: string }) {
  if (storyboardMediaBusy.value) return
  storyboardMediaBusy.value = true
  try {
    await agentStore.regenerateStoryboardShot(conversationId.value, payload.shotId, payload.instruction)
    showToast(`${payload.shotId} 已按修改意见重做`)
  } catch (error: any) {
    showToast(error?.message || '单镜重做失败')
  } finally {
    storyboardMediaBusy.value = false
  }
}

function confirmCurrentStoryboard() {
  const result = agentStore.confirmStoryboard(conversationId.value)
  if (!result) {
    showToast(conversationBusy.value ? '请等当前对话执行结束后再确认分镜' : '当前分镜与创作引擎不一致，暂时无法确认')
    return
  }
  if (result.status === 'error') {
    showToast(result.error || '执行启动失败，请重新确认分镜')
    return
  }
  // 确认后不再停在分镜页：制作单已经在后台启动，直接回主画面看逐镜落轨。
  previewTab.value = 'main'
  const firstStart = activeConversation.value?.production?.shots?.[0]?.timelineStart
  if (Number.isFinite(firstStart)) seek(firstStart!)
  const confirmedShots = activeConversation.value?.storyboard?.shots || []
  const shotEngineOf = (shot: typeof confirmedShots[number]) => shot.engine || result.engine
  const hasAnimationShot = confirmedShots.some((shot) => shotEngineOf(shot) === 'animation')
  const hasAigcShot = confirmedShots.some((shot) => shotEngineOf(shot) === 'aigc')
  showToast(
    hasAnimationShot && hasAigcShot
      ? '分镜已确认，正在按镜号逐镜执行代码动画与 AIGC 视频'
      : result.engine === 'animation'
        ? '分镜已确认，正在逐镜生成 动效引擎 动画'
        : '分镜已确认，正在按镜号生成视频',
  )
}

function resumeCurrentProduction() {
  const result = agentStore.resumeProduction(conversationId.value)
  if (!result) {
    showToast(conversationBusy.value ? '请等当前对话执行结束后再续跑' : '当前制作单不可续跑')
    return
  }
  showToast(`继续执行剩余 ${result.remaining} 镜，已完成镜头不会重建`)
}

function ensureConversation(projectValue: NonNullable<ReturnType<typeof projectStore.getProject>>) {
  let conversation = projectValue.conversationId
    ? agentStore.conversations.find((item) => item.id === projectValue.conversationId)
    : null
  if (!conversation) {
    conversation = agentStore.createConversation(true)
    projectStore.updateProject(projectValue.id, { conversationId: conversation.id })
    conversation.projectId = projectValue.id
    conversation.mode = 'create'
    agentStore.flush()
  }
  agentStore.selectConversation(conversation.id)
  return conversation.id
}

/** 项目之间不允许直接互跳：先退回项目列表，再选择目标项目。 */
function openProject(id: string) {
  if (id === projectId.value) return
  playing.value = false
  showToast('换项目请先回到项目列表')
  void router.push('/edit')
}

function goProjectList() {
  playing.value = false
  void router.push('/edit')
}

function createNewProject() {
  const conversation = agentStore.createConversation(true)
  const created = projectStore.createProject('未命名项目', conversation.id)
  conversation.projectId = created.id
  conversation.mode = 'create'
  agentStore.flush()
  openProject(created.id)
}

async function removeProject(id: string) {
  const ok = await confirmDialog({
    title: '删除项目',
    message: '删除这个项目？项目和关联对话会一起移入回收站，14 天内可在剪辑项目页的回收站还原；已生成的原始文件不受影响。',
    confirmText: '移入回收站',
    danger: true,
  })
  if (!ok) return
  const wasActive = id === projectId.value
  projectStore.deleteProject(id)
  if (wasActive) router.push('/edit')
}

function renameProject(event: Event) {
  const value = (event.target as HTMLInputElement).value
  if (!project.value) return
  projectStore.renameProject(project.value.id, value)
}

function blurTarget(event: KeyboardEvent) {
  ;(event.target as HTMLInputElement | null)?.blur()
}

function setAspect(event: Event) {
  if (!project.value) return
  projectStore.updateProject(project.value.id, { aspectRatio: (event.target as HTMLSelectElement).value })
}

function setResolution(event: Event) {
  if (!project.value) return
  const raw = (event.target as HTMLSelectElement).value
  const value: ProjectResolution =
    raw === '4K' || raw === '2K' || raw === '1080P' ? raw : '768P'
  projectStore.updateProject(project.value.id, { resolution: value })
}

function setFps(event: Event) {
  if (!project.value) return
  const value = Number((event.target as HTMLSelectElement).value) || 30
  projectStore.updateProject(project.value.id, { fps: value })
}

function seek(time: number) {
  // 用户拖动/点击时间轴时立即停在目标帧；否则播放时钟继续前进会盖掉这次定位。
  playing.value = false
  const limit = timelineDuration.value > 0 ? timelineDuration.value : MAX_PROJECT_SECONDS
  setPlayhead(Math.max(0, Math.min(limit, time)))
  syncClock()
}

function syncClock() {
  const value = playhead.value
  const minutes = Math.floor(value / 60)
  const rest = value % 60
  clock.value = `${String(minutes).padStart(2, '0')}:${rest.toFixed(1).padStart(4, '0')}`
}

function togglePlay() {
  if (!project.value) return
  if (playhead.value >= timelineDuration.value - 0.05) seek(0)
  playing.value = !playing.value
}

let raf = 0
let lastTs = 0
let lastClock = 0

function tick(timestamp: number) {
  if (!playing.value) return
  if (!lastTs) lastTs = timestamp
  const delta = (timestamp - lastTs) / 1000
  lastTs = timestamp
  const next = playhead.value + delta
  if (next >= timelineDuration.value) {
    setPlayhead(timelineDuration.value)
    syncClock()
    playing.value = false
    return
  }
  setPlayhead(next)
  if (timestamp - lastClock > 80) {
    lastClock = timestamp
    syncClock()
  }
  raf = requestAnimationFrame(tick)
}

watch(previewTab, (tab) => {
  if (tab === 'storyboard') playing.value = false
})

// 切换项目时关掉素材预览，避免白色 iframe 残留。
watch(projectId, () => {
  previewAssetId.value = ''
})

watch(playing, (value) => {
  cancelAnimationFrame(raf)
  if (value) {
    lastTs = 0
    raf = requestAnimationFrame(tick)
  }
})

function moveClip(payload: { clipId: string; start: number; trackId?: string }) {
  if (!project.value) return
  projectStore.moveClip(project.value.id, payload.clipId, payload.start, payload.trackId)
}

function moveClips(payload: { ids: string[]; delta: number }) {
  if (!project.value || !payload.ids.length || !payload.delta) return
  projectStore.moveClips(project.value.id, payload.ids, payload.delta)
}

function trimClip(payload: { clipId: string; start: number; duration: number }) {
  if (!project.value) return
  let trimStart: number | undefined
  for (const track of project.value.tracks) {
    const clip = track.clips.find((item) => item.id === payload.clipId)
    if (!clip) continue
    const delta = payload.start - clip.start
    if (Math.abs(delta) > 0.001 && clip.kind !== 'image') {
      trimStart = Math.max(0, (clip.trimStart ?? 0) + delta)
    }
    break
  }
  projectStore.updateClip(project.value.id, payload.clipId, {
    start: payload.start,
    duration: payload.duration,
    ...(trimStart === undefined ? {} : { trimStart }),
  })
}

function toggleMute(trackId: string) {
  if (!project.value) return
  const track = project.value.tracks.find((item) => item.id === trackId)
  if (!track) return
  projectStore.setTrackMuted(project.value.id, trackId, !track.muted)
}

/** 手动新增轨道：空轨也会保留，直到用户主动放入片段。 */
function addTrack(kind: EditTrackKind) {
  if (!project.value) return
  const track = projectStore.createTrack(project.value.id, kind)
  if (!track) return
  const label = kind === 'audio' ? '音频轨道' : kind === 'overlay' ? '叠加轨道' : '画面轨道'
  showToast(`已新增${label}「${track.name}」`)
}

function handleAddAsset(payload: { assetId: string; at: number; trackId: string }) {
  if (!project.value) return
  const asset = project.value.assets.find((item) => item.id === payload.assetId)
  if (!asset) return
  projectStore.appendAsset(project.value.id, asset, { at: payload.at, trackId: payload.trackId })
}

function addAssetToEnd(assetId: string) {
  if (!project.value) return
  const clip = projectStore.addAssetToTrack(project.value.id, assetId)
  if (clip) showToast(`已加入「${clip.name}」`)
}

const motion = useMotionStore()
const motionCreating = ref(false)
const motionError = ref('')

function motionRail() {
  railTab.value = 'motion'
  motionError.value = ''
  void motion.refreshProjects().catch((error) => {
    motionError.value = `动效服务不可用：${String((error as Error)?.message || error)}`
  })
}

function goMotionTemplates() {
  rememberTemplatesReturn(route.fullPath)
  void router.push('/templates')
}

function addMotionToTimeline(item: MotionProject) {
  if (!project.value) return
  const clip = projectStore.appendAsset(project.value.id, {
    kind: 'motion',
    name: item.name,
    url: motionFileUrl(item.id),
    motionId: item.id,
    duration: item.duration || undefined,
    source: 'library',
  })
  if (clip) showToast(`已加入动效工程「${item.name}」，选中后可改参数与渲染。`)
}

async function createBlankMotion() {
  if (!project.value || motionCreating.value) return
  motionCreating.value = true
  motionError.value = ''
  try {
    const created = await motion.create({ name: `${project.value.name} · 动效` })
    addMotionToTimeline(created)
  } catch (error) {
    motionError.value = `创建失败：${String((error as Error)?.message || error)}`
  } finally {
    motionCreating.value = false
  }
}

function startAssetDrag(event: DragEvent, assetId: string) {
  event.dataTransfer?.setData('application/onestep-asset', assetId)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'
}

function removeSelectedClip() {
  if (!project.value || !selectedClipIds.value.length) return
  const count = projectStore.removeClips(project.value.id, selectedClipIds.value)
  clearTimelineSelection()
  if (count > 1) showToast(`已删除 ${count} 个片段`)
}

/** 多选散片 → 绑定成一个组（时间轴上合并成一块，整组移动）。 */
function groupSelectedClips() {
  if (!project.value || selectedClipIds.value.length < 2) return
  const groupId = projectStore.groupClips(project.value.id, selectedClipIds.value)
  if (groupId) showToast(`已绑定 ${selectedClipIds.value.length} 段动画`)
}

/** 右键组内任意一段 → 解除绑定，回到一段段可单独编辑的状态。 */
function ungroupSelectedClips() {
  if (!project.value || !selectedClipId.value) return
  const count = projectStore.ungroupClips(project.value.id, selectedClipId.value)
  if (count) showToast(`已解除绑定，${count} 段动画恢复独立`)
}

function selectedClipRef(): { trackId: string; clip: TimelineClip } | null {
  if (!project.value || !selectedClipId.value) return null
  for (const track of project.value.tracks) {
    const clip = track.clips.find((item) => item.id === selectedClipId.value)
    if (clip) return { trackId: track.id, clip }
  }
  return null
}

interface SelectedClipEntry {
  clip: TimelineClip
  trackId: string
  trackName: string
  trackKind: EditTrackKind
}

const selectedEntries = computed<SelectedClipEntry[]>(() => {
  const current = project.value
  if (!current || !selectedClipIds.value.length) return []
  const ids = new Set(selectedClipIds.value)
  const entries: SelectedClipEntry[] = []
  for (const track of current.tracks) {
    for (const clip of [...track.clips].sort((a, b) => a.start - b.start)) {
      if (!ids.has(clip.id)) continue
      entries.push({
        clip,
        trackId: track.id,
        trackName: track.name,
        trackKind: track.kind,
      })
    }
  }
  return entries
})

const motionElementScopeClipId = ref('')
const selectedMotionElements = ref<AgentMotionElementRef[]>([])

const selectedAgentClips = computed<AgentClipRef[]>(() =>
  selectedEntries.value.map(({ clip, trackId, trackName, trackKind }) => {
    const asset = clip.assetId
      ? project.value?.assets.find((item) => item.id === clip.assetId)
      : project.value?.assets.find((item) => item.url === clip.url)
    return {
      id: clip.id,
      name: clip.name,
      kind: clip.kind,
      trackId,
      trackName,
      trackKind,
      start: Math.round(clip.start * 1000) / 1000,
      duration: Math.round(clip.duration * 1000) / 1000,
      url: clip.url,
      thumbnail: clip.thumbnail || (clip.kind === 'image' ? clip.url : undefined),
      trimStart: clip.trimStart,
      volume: clip.volume,
      opacity: clip.opacity,
      assetName: asset?.name,
      code: clip.code || asset?.code,
      codeLanguage: clip.codeLanguage || asset?.codeLanguage,
      motionId: clip.motionId || asset?.motionId,
      scope: clip.id === motionElementScopeClipId.value && selectedMotionElements.value.length
        ? 'element'
        : selectionScope.value === 'track' && trackId === selectedTrackId.value
          ? 'track'
          : 'clip',
      motionElements: clip.id === motionElementScopeClipId.value && selectedMotionElements.value.length
        ? selectedMotionElements.value.map((element) => ({ ...element }))
        : undefined,
    }
  }),
)

/** 当前选中片段对应的修改意见，时间轴顶部和待发送区共用。 */
const clipNote = ref('')

interface PendingClipBatch {
  id: string
  note: string
  clips: AgentClipRef[]
}

/** 右侧「待发送区」：可以反复选片段 + 写意见，最后统一发送。 */
const pendingClipBatches = ref<PendingClipBatch[]>([])
const pendingClipCount = computed(() =>
  pendingClipBatches.value.reduce((total, batch) => total + batch.clips.length, 0),
)

function handleMotionElementSelect(payload: {
  clipId: string
  elements: AgentMotionElementRef[]
  mode: 'replace' | 'add' | 'toggle'
}) {
  if (motionElementScopeClipId.value !== payload.clipId) selectedMotionElements.value = []
  motionElementScopeClipId.value = payload.clipId
  selectionScope.value = 'clip'
  selectedTrackId.value = ''
  selectedClipIds.value = [payload.clipId]
  selectedClipId.value = payload.clipId
  previewTab.value = 'main'
  const current = new Map(selectedMotionElements.value.map((element) => [motionElementKey(element), element]))
  if (payload.mode === 'replace') current.clear()
  for (const element of payload.elements) {
    const key = motionElementKey(element)
    if (payload.mode === 'toggle' && current.has(key)) current.delete(key)
    else current.set(key, element)
  }
  selectedMotionElements.value = [...current.values()]
  void attachElementSourceHints(payload.clipId, [...current.values()])
  // 选择只负责选中，不自动生成“修改这个元素”的意见：
  // 用户可能只是想删除 / 改字 / 移动，意见由用户自己写或直接点工具栏。
  const labels = selectedMotionElements.value.map((element) => element.label).filter(Boolean)
  if (labels.length) {
    const place = labels.length === 1 ? motionElementPlace(selectedMotionElements.value[0]) : ''
    showToast(labels.length === 1
      ? `已选中元素「${labels[0]}」${place ? `（${place}）` : ''}`
      : `已选中 ${labels.length} 个元素：${labels.slice(0, 2).join('、')}${labels.length > 2 ? ' 等' : ''}`)
  }
}

/** 元素在成片里的位置说明：镜头 · 模块 · 九宫格位置 · 源码行号。 */
function motionElementPlace(element: AgentMotionElementRef | undefined): string {
  if (!element) return ''
  return [
    element.sectionLabel,
    element.moduleLabel,
    element.region,
    element.sourceLine ? `第 ${element.sourceLine} 行` : '',
  ].filter(Boolean).join(' · ')
}

/**
 * 选中时就把源码行号与原文补到元素上。
 * 检查器和待发送区要能直接回答「改的是哪一处」，模型也能省掉整份重读工程。
 */
async function attachElementSourceHints(clipId: string, elements: AgentMotionElementRef[]) {
  if (!elements.length) return
  const clip = project.value?.tracks.flatMap((track) => track.clips).find((item) => item.id === clipId)
  const motionId = clip?.motionId
  if (!motionId) return
  let source = motion.stateOf(motionId).source || ''
  if (!source) {
    const state = await motion.load(motionId)
    source = state.source || ''
  }
  if (!source) return
  const enriched = new Map<string, AgentMotionElementRef>()
  for (const element of elements) {
    const location = locateMotionElement(source, element)
    if (!location) continue
    enriched.set(motionElementKey(element), {
      ...element,
      sourceLine: location.line,
      sourceExcerpt: elementSnippet(source, location, 600),
    })
  }
  if (!enriched.size) return
  // 只回写仍然选中的元素，用户已经改选时不能被旧请求的结果覆盖。
  selectedMotionElements.value = selectedMotionElements.value.map(
    (element) => enriched.get(motionElementKey(element)) || element,
  )
}

/**
 * 预览框里的直接操作：删除 / 改文字 / 拖动位置。
 * 一律按「元素在源码里的真实位置」做最小替换，不整份重排工程。
 */
async function handleMotionElementEdit(payload: {
  clipId: string
  element: AgentMotionElementRef
  action: 'delete' | 'text' | 'move'
  text?: string
  dx?: number
  dy?: number
}) {
  const clip = project.value?.tracks.flatMap((track) => track.clips).find((item) => item.id === payload.clipId)
  if (!clip || !project.value) {
    showToast('这个片段已不存在')
    return
  }
  let motionId = clip.motionId || ''
  if (!motionId) {
    showToast('这个片段没有动效工程，无法直接编辑元素')
    return
  }
  if (clip.kind === 'motion') {
    try {
      motionId = await projectStore.ensureMotionClipIndependent(project.value.id, clip.id)
    } catch (error: any) {
      showToast(error?.message || '创建独立动效工程失败')
      return
    }
  }
  const state = await motion.load(motionId, true)
  const source = state.source || ''
  if (!source) {
    showToast(state.error || '读取动效工程失败')
    return
  }
  const location = locateMotionElement(source, payload.element)
  if (!location) {
    showToast('源码里找不到这个元素，可能刚被改过；刷新预览后再试')
    return
  }
  try {
    let next = source
    if (payload.action === 'delete') {
      next = removeMotionElement(source, location)
    } else if (payload.action === 'text') {
      next = renameMotionElementText(
        source,
        location,
        (payload.element.textContent || '').trim(),
        payload.text || '',
      )
    } else {
      next = nudgeMotionElement(source, location, payload.dx || 0, payload.dy || 0)
    }
    if (next === source) {
      showToast('没有产生改动')
      return
    }
    await motion.saveSource(motionId, next)
    const key = motionElementKey(payload.element)
    if (payload.action === 'delete') {
      selectedMotionElements.value = selectedMotionElements.value.filter(
        (element) => motionElementKey(element) !== key,
      )
      if (!selectedMotionElements.value.length) motionElementScopeClipId.value = ''
      showToast('已删除这个元素')
    } else {
      // 同步本轮选择快照，避免下一次发给 AI 的还是改之前的文字/坐标。
      // 源码已经变了，旧的行号与原文片段必须丢弃，发送前会按最新源码重新定位。
      selectedMotionElements.value = selectedMotionElements.value.map((element) => {
        if (motionElementKey(element) !== key) return element
        const stale = { sourceLine: undefined, sourceExcerpt: undefined }
        if (payload.action === 'text') return { ...element, ...stale, textContent: payload.text || '' }
        return {
          ...element,
          ...stale,
          boundingBox: {
            ...element.boundingBox,
            x: Math.round((element.boundingBox.x + (payload.dx || 0)) * 10) / 10,
            y: Math.round((element.boundingBox.y + (payload.dy || 0)) * 10) / 10,
          },
        }
      })
      void attachElementSourceHints(payload.clipId, selectedMotionElements.value)
      showToast(payload.action === 'text' ? '文字已更新' : '位置已更新')
    }
  } catch (error: any) {
    showToast(error?.message || '写入动效工程失败')
  }
}

function handleTimelineSelect(payload: { ids: string[]; primary: string }) {
  const nextIds = [...payload.ids]
  if (nextIds.join('|') !== selectedClipIds.value.join('|')) clipNote.value = ''
  motionElementScopeClipId.value = ''
  selectedMotionElements.value = []
  selectionScope.value = 'clip'
  selectedTrackId.value = ''
  selectedClipIds.value = nextIds
  selectedClipId.value = payload.primary || nextIds[nextIds.length - 1] || ''
  if (!nextIds.length) inspectorOpen.value = false
}

/** 点轨道头 = 选中整条轨道，修改范围比单个片段更大。 */
function handleTrackSelect(trackId: string) {
  const track = project.value?.tracks.find((item) => item.id === trackId)
  if (!track) return
  clipNote.value = ''
  motionElementScopeClipId.value = ''
  selectedMotionElements.value = []
  selectionScope.value = 'track'
  selectedTrackId.value = trackId
  selectedClipIds.value = track.clips.map((clip) => clip.id)
  selectedClipId.value = track.clips[0]?.id || ''
  previewTab.value = 'main'
  showToast(`已选中整条轨道「${track.name}」，本轮修改会作用于这条轨道上的所有片段`)
}

function clearTimelineSelection() {
  selectedClipIds.value = []
  selectedClipId.value = ''
  motionElementScopeClipId.value = ''
  selectedMotionElements.value = []
  selectionScope.value = 'clip'
  selectedTrackId.value = ''
  inspectorOpen.value = false
}

/** 把当前选中片段和这段修改意见放进右侧待发送区，不立刻发送。 */
function askAiForSelection() {
  if (!selectedAgentClips.value.length) {
    showToast('先在时间轴上选中要修改的片段')
    return
  }
  if (!project.value) return
  const note = clipNote.value.trim()
  const clips = selectedAgentClips.value
  // 同一段动画允许连续提出多条元素级修改：每次都保留为独立批次，
  // 不能在待发送区里用最新一条覆盖上一条，否则多元素修改会互相丢失。
  pendingClipBatches.value = [
    ...pendingClipBatches.value,
    {
      id: `batch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      note,
      clips: clips.map((clip) => ({ ...clip, note: note || undefined })),
    },
  ]
  clipNote.value = ''
  clearTimelineSelection()
  void nextTick(() => studioChatRef.value?.focusComposer())
  showToast(`已加入待发送 · ${clips.length} 段，可继续选下一段`)
}

function removePendingBatch(id: string) {
  pendingClipBatches.value = pendingClipBatches.value.filter((batch) => batch.id !== id)
}

function clearPendingBatches() {
  pendingClipBatches.value = []
}

/** 发送成功后清空队列；发送前不改动，失败时还能继续编辑。 */
function consumePendingBatches() {
  pendingClipBatches.value = []
}

function updateSelectedClip(payload: {
  ids?: string[]
  patch: Partial<Pick<TimelineClip, 'start' | 'duration' | 'volume' | 'opacity' | 'name'>>
}) {
  if (!project.value) return
  const ids = payload.ids?.length ? payload.ids : selectedClipIds.value
  if (!ids.length) return
  const { name, ...rest } = payload.patch
  if (name !== undefined && ids.length === 1) {
    projectStore.updateClip(project.value.id, ids[0], { name })
  }
  // 多选时「起点」只有一个值，统一写会把片段叠到一起，这里只允许单段改起点。
  if (ids.length > 1) delete rest.start
  if (Object.keys(rest).length) {
    projectStore.updateClips(project.value.id, ids, rest)
  }
}

function copySelected() {
  const found = selectedClipRef()
  if (!found) return
  clipboard.value = { trackId: found.trackId, clip: { ...found.clip } }
  showToast('已复制片段，⌘V 粘贴到播放头')
}

function cutSelected() {
  const found = selectedClipRef()
  if (!found) return
  clipboard.value = { trackId: found.trackId, clip: { ...found.clip } }
  removeSelectedClip()
  showToast('已剪切片段，⌘V 粘贴到播放头')
}

function pasteClipboard() {
  if (!project.value || !clipboard.value) {
    showToast('剪贴板里还没有片段')
    return
  }
  const projectId = project.value.id
  const { clip, trackId } = clipboard.value
  const fits = (kind: string, trackKind: string) =>
    kind === 'audio' ? trackKind === 'audio' : trackKind !== 'audio'
  const target =
    project.value.tracks.find((track) => track.id === trackId && fits(clip.kind, track.kind)) ||
    project.value.tracks.find((track) => fits(clip.kind, track.kind))
  if (!target) {
    showToast('没有能放下这个片段的轨道')
    return
  }
  let start = playhead.value
  const overlapped = target.clips.some(
    (item) => start < item.start + item.duration && start + clip.duration > item.start,
  )
  if (overlapped) {
    // 播放头后面被占住时，顺延到最近的空位，避免粘出互相压住的片段。
    const ordered = [...target.clips].sort((a, b) => a.start - b.start)
    let moved = true
    while (moved) {
      moved = false
      for (const item of ordered) {
        if (start < item.start + item.duration && start + clip.duration > item.start) {
          start = item.start + item.duration
          moved = true
        }
      }
    }
  }
  if (start + clip.duration > MAX_PROJECT_SECONDS) {
    showToast('播放头后面没有足够的空位')
    return
  }
  const id = projectStore.insertClip(projectId, target.id, clip, start)
  if (!id) {
    showToast('这个位置放不下片段')
    return
  }
  selectedClipId.value = id
  selectedClipIds.value = [id]
  void (async () => {
    const inserted = project.value?.tracks.flatMap((track) => track.clips).find((item) => item.id === id)
    if (inserted?.kind === 'motion') {
      try {
        await projectStore.ensureMotionClipIndependent(projectId, id)
      } catch (error: any) {
        projectStore.removeClips(projectId, [id])
        clearTimelineSelection()
        showToast(error?.message || '粘贴失败：无法创建独立动效工程')
        return
      }
    }
    showToast(overlapped ? `已粘贴到 ${start.toFixed(1)}s（避开已有片段）` : `已粘贴到 ${start.toFixed(1)}s`)
  })()
}

function zoomBy(factor: number) {
  pxPerSec.value = Math.max(14, Math.min(140, Math.round(pxPerSec.value * factor)))
}

function muteSelectedTrack() {
  const found = selectedClipRef()
  if (!found || !project.value) return
  const track = project.value.tracks.find((item) => item.id === found.trackId)
  if (!track) return
  projectStore.setTrackMuted(project.value.id, track.id, !track.muted)
  showToast(track.muted ? '已恢复声音' : '已静音这条轨道')
}

function clipAtPlayhead(): string {
  if (!project.value) return ''
  const time = playhead.value
  if (selectedClipId.value) {
    for (const track of project.value.tracks) {
      const clip = track.clips.find((item) => item.id === selectedClipId.value)
      if (clip && time > clip.start + 0.2 && time < clip.start + clip.duration - 0.2) {
        return clip.id
      }
    }
  }
  for (const track of project.value.tracks) {
    for (const clip of track.clips) {
      if (time > clip.start + 0.2 && time < clip.start + clip.duration - 0.2) return clip.id
    }
  }
  return ''
}

function splitAtPlayhead() {
  if (!project.value) return
  const projectId = project.value.id
  const target = clipAtPlayhead()
  if (!target) {
    showToast('把播放头放到片段中间再分割')
    return
  }
  const rightId = projectStore.splitClip(projectId, target, playhead.value)
  if (!rightId) {
    showToast('这个位置没法分割')
    return
  }
  selectedClipId.value = rightId
  selectedClipIds.value = [rightId]
  const right = project.value?.tracks.flatMap((track) => track.clips).find((clip) => clip.id === rightId)
  if (right?.kind === 'motion') {
    void projectStore.ensureMotionClipIndependent(projectId, rightId).then(() => {
      if (project.value?.tracks.some((track) => track.clips.some((clip) => clip.id === rightId))) {
        showToast('已在播放头处分割，两段动效已独立')
      }
    }).catch((error: any) => {
      projectStore.undo(projectId)
      clearTimelineSelection()
      showToast(error?.message || '分割失败：无法创建独立动效工程')
    })
    return
  }
  showToast('已在播放头处分割')
}

function duplicateSelected() {
  if (!project.value || !selectedClipIds.value.length) return
  const projectId = project.value.id
  const ids: string[] = []
  for (const clipId of selectedClipIds.value) {
    const id = projectStore.duplicateClip(projectId, clipId)
    if (id) ids.push(id)
  }
  if (!ids.length) return
  selectedClipIds.value = ids
  selectedClipId.value = ids[ids.length - 1]
  void (async () => {
    let failed = false
    for (const id of ids) {
      const copy = project.value?.tracks.flatMap((track) => track.clips).find((clip) => clip.id === id)
      if (copy?.kind !== 'motion') continue
      try {
        await projectStore.ensureMotionClipIndependent(projectId, id)
      } catch (error: any) {
        projectStore.removeClips(projectId, [id])
        failed = true
        showToast(error?.message || '复制失败：无法创建独立动效工程')
      }
    }
    const remaining = ids.filter((id) => project.value?.tracks.some((track) => track.clips.some((clip) => clip.id === id)))
    selectedClipIds.value = remaining
    selectedClipId.value = remaining[remaining.length - 1] || ''
    if (!failed) showToast(remaining.length > 1 ? `已复制 ${remaining.length} 个片段` : '已复制片段')
  })()
}

function nudgeSelected(delta: number) {
  if (!project.value || !selectedClipIds.value.length) return
  projectStore.nudgeClips(project.value.id, selectedClipIds.value, delta)
}

function undo() {
  if (!project.value) return
  if (projectStore.undo(project.value.id)) showToast('已撤销')
}

function redo() {
  if (!project.value) return
  if (projectStore.redo(project.value.id)) showToast('已重做')
}

function onVersionRestored() {
  versionsOpen.value = false
  selectedClipId.value = ''
  selectedClipIds.value = []
  inspectorOpen.value = false
  seek(0)
  showToast('已恢复所选版本；如需返回，可执行撤销')
}

async function startExport() {
  if (!project.value || exporting.value) return
  if (!project.value.tracks.some((track) => track.clips.length > 0)) {
    showToast('时间轴还是空的，先加几个片段再导出')
    return
  }
  playing.value = false
  // 导出使用「点击导出那一刻」的项目快照：导出过程中再改时间轴，
  // 不会混进这一版文件；结果始终对应一个确定的版本。
  // 注意：项目对象里混着 Vue 的响应式 Proxy，structuredClone 会抛
  // DataCloneError（点击后毫无反应）。项目本身可 JSON 序列化（落地也走 JSON），
  // 所以用 JSON 深拷贝拿一份纯数据。
  const projectValue = JSON.parse(JSON.stringify(project.value)) as typeof project.value
  const format = exportFormatInfo(exportFormat.value)
  const revision = projectStore.revisionOf(projectValue.id)
  const controller = new AbortController()
  exportAbort = controller
  exporting.value = true
  exportRatio.value = 0
  exportNote.value = `读取素材 · ${format.label}`
  exportIssues.value = []
  const flatClips = projectValue.tracks.flatMap((track) => track.clips)
  const motionCount = new Set(
    flatClips.filter((clip) => clip.kind === 'motion').map((clip) => clip.motionId),
  ).size
  const animationCount = flatClips.filter((clip) => clip.kind === 'animation').length
  const renderParts = [
    motionCount ? `${motionCount} 个动效` : '',
    animationCount ? `${animationCount} 个代码动画` : '',
  ].filter(Boolean)
  showToast(
    renderParts.length
      ? `开始导出 ${format.label} · 先渲染 ${renderParts.join('与 ')}，可能需要几分钟`
      : `开始导出 ${format.label}`,
  )
  try {
    const result = await exportProjectVideo(projectValue, {
      signal: controller.signal,
      format: exportFormat.value,
      onProgress: (ratio, note) => {
        exportRatio.value = ratio
        exportNote.value = note
      },
    })
    // 独立解析最终 Blob，核对分辨率、时长、音轨，不把编码器自述当成实测结果。
    let actual: ExportActual = {}
    let inspectionError = false
    try {
      actual = await inspectExportedVideo(result.blob)
    } catch {
      inspectionError = true
    }
    const issues = verifyExport(
      projectValue,
      {
        width: result.width,
        height: result.height,
        duration: result.duration,
        hasAudio: result.hasAudio,
        bytes: result.blob.size,
      },
      actual,
    )
    if (inspectionError) {
      issues.push({ level: 'warn', code: 'inspection-failed', message: '最终 MP4 已生成，但浏览器无法重新解析它进行规格校验' })
    }
    exportIssues.value = issues
    const link = document.createElement('a')
    link.href = URL.createObjectURL(result.blob)
    link.download = `${projectValue.name || 'onestep'}.${result.extension}`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(link.href), 4000)
    const size = result.blob.size < 1024 * 1024
      ? `${Math.round(result.blob.size / 1024)}KB`
      : `${(result.blob.size / 1024 / 1024).toFixed(1)}MB`
    showToast(
      `已导出 ${result.width}×${result.height} · ${size} · ${format.label}${result.hasAudio ? '' : ' · 无音轨'} · v${revision} · ${summarizeIssues(issues)}`,
    )
  } catch (error) {
    if ((error as DOMException)?.name === 'AbortError') showToast('已取消导出')
    else showToast((error as Error)?.message || '导出失败')
  } finally {
    exporting.value = false
    exportAbort = null
  }
}

function cancelExport() {
  exportAbort?.abort()
}

function fitTimeline() {
  const width = (timelineRef.value?.clientWidth || mainRef.value?.clientWidth || window.innerWidth) - 116 - 28
  pxPerSec.value = Math.max(14, Math.min(140, Math.round(width / Math.max(10, timelineDuration.value))))
}

function maxTimelineHeight(): number {
  return Math.max(TIMELINE_MIN_HEIGHT, Math.min(720, window.innerHeight - 260))
}

function readTimelineHeight(): number {
  const saved = Number(localStorage.getItem(TIMELINE_HEIGHT_KEY))
  const fallback = Math.round(window.innerHeight * 0.23)
  if (Number.isFinite(saved) && saved >= TIMELINE_MIN_HEIGHT) {
    return Math.min(maxTimelineHeight(), Math.round(saved))
  }
  return Math.max(TIMELINE_MIN_HEIGHT, Math.min(maxTimelineHeight(), fallback))
}

function startTimelineResize(event: PointerEvent) {
  event.preventDefault()
  const startY = event.clientY
  const startHeight = timelineHeight.value
  const move = (moveEvent: PointerEvent) => {
    const next = startHeight - (moveEvent.clientY - startY)
    timelineHeight.value = Math.max(
      TIMELINE_MIN_HEIGHT,
      Math.min(maxTimelineHeight(), Math.round(next)),
    )
  }
  const stop = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    localStorage.setItem(TIMELINE_HEIGHT_KEY, String(timelineHeight.value))
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
}

function resetTimelineHeight() {
  timelineHeight.value = Math.max(
    TIMELINE_MIN_HEIGHT,
    Math.min(maxTimelineHeight(), Math.round(window.innerHeight * 0.23)),
  )
  localStorage.setItem(TIMELINE_HEIGHT_KEY, String(timelineHeight.value))
  showToast('时间轴高度已复位')
}

function maxChatWidth(): number {
  return Math.max(360, Math.min(600, window.innerWidth - 760))
}

function readChatWidth(): number {
  const saved = Number(localStorage.getItem(CHAT_WIDTH_KEY))
  if (Number.isFinite(saved) && saved >= 340) return Math.min(maxChatWidth(), saved)
  return Math.round(Math.min(maxChatWidth(), Math.max(400, window.innerWidth * 0.27)))
}

let resizing = false

function startChatResize(event: PointerEvent) {
  if (window.innerWidth < 1181) return
  event.preventDefault()
  resizing = true
  const move = (moveEvent: PointerEvent) => {
    if (!resizing) return
    const next = window.innerWidth - moveEvent.clientX
    chatWidth.value = Math.max(360, Math.min(maxChatWidth(), Math.round(next)))
  }
  const stop = () => {
    resizing = false
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', stop)
    localStorage.setItem(CHAT_WIDTH_KEY, String(chatWidth.value))
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', stop)
}

async function handleUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  if (!project.value || !files.length) return

  let skipped = 0
  let needsLocalServer = 0
  for (const file of files) {
    const extension = file.name.split('.').pop()?.toLowerCase() || ''
    const codeLanguage = extension === 'html' || extension === 'htm' || file.type === 'text/html'
      ? 'html' as const
      : extension === 'jsx'
        ? 'jsx' as const
        : extension === 'tsx'
          ? 'tsx' as const
          : undefined
    if (codeLanguage) {
      if (file.size > DATA_URL_FALLBACK_MAX) {
        skipped += 1
        continue
      }
      try {
        const code = await file.text()
        const mime = codeLanguage === 'html' ? 'text/html' : 'text/plain'
        projectStore.appendAsset(project.value.id, {
          name: file.name.replace(/\.[^.]+$/, '').slice(0, 40),
          kind: 'animation',
          url: `data:${mime};charset=utf-8,${encodeURIComponent(code)}`,
          duration: 5,
          source: 'upload',
          code,
          codeLanguage,
        })
      } catch {
        skipped += 1
      }
      continue
    }
    const mediaResult = await appendUploadedMediaFile(file, project.value.id)
    if (mediaResult === 'needs-local-server') needsLocalServer += 1
    else if (mediaResult === 'skipped') skipped += 1
  }
  if (needsLocalServer) {
    showToast(`${needsLocalServer} 个大文件需要 App 或本地服务才能导入`)
  } else if (skipped) {
    showToast(`${skipped} 个文件读取失败，请重试或换一个文件`)
  }
  railTab.value = 'assets'
}

type UploadMediaKind = 'video' | 'audio' | 'image'

function mediaKindOfUpload(file: File): UploadMediaKind | '' {
  const type = (file.type || '').toLowerCase()
  if (type.startsWith('video/')) return 'video'
  if (type.startsWith('audio/')) return 'audio'
  if (type.startsWith('image/')) return 'image'
  const extension = file.name.split('.').pop()?.toLowerCase() || ''
  if (['mp4', 'mov', 'webm', 'm4v', 'avi', 'mkv'].includes(extension)) return 'video'
  if (['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'].includes(extension)) return 'audio'
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'heic', 'bmp'].includes(extension)) return 'image'
  return ''
}

/** 把上传文件写入素材库并追加到对应轨道；普通上传与自动逐字对齐弹窗共用。 */
async function appendUploadedMediaFile(
  file: File,
  targetProjectId: string,
): Promise<'ok' | 'needs-local-server' | 'skipped' | 'unsupported'> {
  const kind = mediaKindOfUpload(file)
  if (!kind) return 'unsupported'
  // 有本地服务时把原文件写到磁盘，项目里只存地址，大素材不再受浏览器存储限制。
  const uploaded = await uploadAttachment(file)
  if (!uploaded && file.size > DATA_URL_FALLBACK_MAX) return 'needs-local-server'
  const url = uploaded?.url || (await readFileAsDataUrl(file))
  if (!url) return 'skipped'
  const duration = kind === 'image' ? undefined : await probeDuration(url, kind)
  const asset: ProjectAsset = {
    id: `ast_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: file.name.replace(/\.[^.]+$/, '').slice(0, 40),
    kind,
    url,
    duration,
    path: uploaded?.path,
    source: 'upload',
    createdAt: Date.now(),
  }
  return projectStore.appendAsset(targetProjectId, asset) ? 'ok' : 'skipped'
}

function autoAlignFileSize(file: File): string {
  const mb = file.size / 1024 / 1024
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(file.size / 1024))} KB`
}

function resetAutoAlignDialog() {
  autoAlignAudioFile.value = null
  autoAlignVisualFile.value = null
  autoAlignUploadError.value = ''
}

function closeAutoAlign() {
  if (autoAlignUploading.value) return
  autoAlignOpen.value = false
  resetAutoAlignDialog()
}

function injectAutoAlignPrompt() {
  if (!project.value) return false
  const state = autoAlignMaterialState(project.value)
  const prompt = buildAutoAlignPrompt(project.value, { visualMissing: !state.hasVisual })
  const inserted = !!studioChatRef.value?.insertAutoAlignPrompt(prompt)
  if (inserted) {
    mobileChatOpen.value = true
    showToast('已把 @逐字对齐 提示词写入对话框')
  } else {
    showToast('对话框还没准备好，请再点一次')
  }
  return inserted
}

/** 时间轴工具栏「自动逐字对齐」：素材齐了直接写提示词；缺素材先弹窗引导上传。 */
function openAutoAlign() {
  if (!project.value) return
  if (autoAlignState.value.ready) {
    injectAutoAlignPrompt()
    return
  }
  resetAutoAlignDialog()
  autoAlignOpen.value = true
}

function pickAutoAlignAudio(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] || null
  input.value = ''
  if (!file) return
  if (mediaKindOfUpload(file) !== 'audio') {
    autoAlignUploadError.value = '请选择音频文件（MP3 / WAV / M4A 等）。'
    return
  }
  autoAlignAudioFile.value = file
  autoAlignUploadError.value = ''
}

function pickAutoAlignVisual(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] || null
  input.value = ''
  if (!file) return
  const kind = mediaKindOfUpload(file)
  if (kind !== 'video' && kind !== 'image') {
    autoAlignUploadError.value = '画面素材请选择视频或图片。'
    return
  }
  autoAlignVisualFile.value = file
  autoAlignUploadError.value = ''
}

async function confirmAutoAlign() {
  if (!project.value || !autoAlignCanConfirm.value || autoAlignUploading.value) return
  const targetProjectId = project.value.id
  autoAlignUploading.value = true
  autoAlignUploadError.value = ''
  try {
    const pending: Array<{ file: File; slot: 'audio' | 'visual' }> = []
    if (!autoAlignState.value.hasAudio && autoAlignAudioFile.value) {
      pending.push({ file: autoAlignAudioFile.value, slot: 'audio' })
    }
    if (!autoAlignState.value.hasVisual && autoAlignVisualFile.value) {
      pending.push({ file: autoAlignVisualFile.value, slot: 'visual' })
    }
    for (const item of pending) {
      const uploaded = await appendUploadedMediaFile(item.file, targetProjectId)
      if (uploaded === 'needs-local-server') {
        autoAlignUploadError.value = `「${item.file.name}」超过 2MB，需要 App 或本地服务才能导入。`
        return
      }
      if (uploaded !== 'ok') {
        autoAlignUploadError.value = `「${item.file.name}」读取失败，请重试或换一个文件。`
        return
      }
    }
    autoAlignOpen.value = false
    resetAutoAlignDialog()
    railTab.value = 'assets'
    injectAutoAlignPrompt()
  } finally {
    autoAlignUploading.value = false
  }
}

/**
 * 本地服务不可用时退回 data URL。
 * 只接受浏览器存储扛得住的小文件，避免把项目存档撑爆。
 */
const DATA_URL_FALLBACK_MAX = 2 * 1024 * 1024

function readFileAsDataUrl(file: File): Promise<string | null> {
  if (file.size > DATA_URL_FALLBACK_MAX) return Promise.resolve(null)
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null)
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

function probeDuration(url: string, kind: 'video' | 'audio'): Promise<number | undefined> {
  return new Promise((resolve) => {
    const element = document.createElement(kind === 'video' ? 'video' : 'audio')
    element.preload = 'metadata'
    element.onloadedmetadata = () => {
      const value = Number.isFinite(element.duration) ? element.duration : undefined
      resolve(value)
      element.remove()
    }
    element.onerror = () => resolve(undefined)
    element.src = url
  })
}

function exportProject() {
  if (!project.value) return
  const payload = JSON.stringify(project.value, null, 2)
  const blob = new Blob([payload], { type: 'application/json' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = `${project.value.name || 'onestep-project'}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  showToast('工程已导出为 JSON')
}

function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return `${Math.floor(diff / 86_400_000)} 天前`
}

function selectAllClips() {
  if (!project.value) return
  const ids = project.value.tracks.flatMap((track) =>
    [...track.clips].sort((a, b) => a.start - b.start).map((clip) => clip.id),
  )
  selectedClipIds.value = ids
  selectedClipId.value = ids[ids.length - 1] || ''
}

function handleKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  const editing =
    target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)
  if (editing) return
  if (versionsOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      versionsOpen.value = false
    }
    return
  }
  if (shortcutsOpen.value) {
    if (event.key === 'Escape' || event.key === '?') {
      event.preventDefault()
      shortcutsOpen.value = false
    }
    return
  }
  if (event.metaKey || event.ctrlKey) {
    const key = event.key.toLowerCase()
    if (key === 'z') {
      event.preventDefault()
      if (event.shiftKey) redo()
      else undo()
      return
    }
    if (key === 'a') {
      event.preventDefault()
      selectAllClips()
      return
    }
    if (key === 'enter') {
      event.preventDefault()
      askAiForSelection()
      return
    }
    if (key === 'b' || key === 'k') {
      event.preventDefault()
      splitAtPlayhead()
      return
    }
    if (key === 'd') {
      event.preventDefault()
      duplicateSelected()
      return
    }
    if (key === 'c') {
      event.preventDefault()
      copySelected()
      return
    }
    if (key === 'x') {
      event.preventDefault()
      cutSelected()
      return
    }
    if (key === 'v') {
      event.preventDefault()
      pasteClipboard()
      return
    }
    if (key === 's') {
      event.preventDefault()
      void startExport()
      return
    }
    if (key === '=' || key === '+') {
      event.preventDefault()
      zoomBy(1.25)
      return
    }
    if (key === '-' || key === '_') {
      event.preventDefault()
      zoomBy(0.8)
      return
    }
    if (key === '0') {
      event.preventDefault()
      fitTimeline()
      return
    }
    return
  }
  if (event.key === '?') {
    event.preventDefault()
    shortcutsOpen.value = !shortcutsOpen.value
    return
  }
  if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    zoomBy(1.25)
    return
  }
  if (event.key === '-') {
    event.preventDefault()
    zoomBy(0.8)
    return
  }
  if (event.key === '\\') {
    event.preventDefault()
    fitTimeline()
    return
  }
  if (event.key === 'Escape') {
    shortcutsOpen.value = false
    versionsOpen.value = false
    clearTimelineSelection()
    return
  }
  if (event.key === 'Home') {
    event.preventDefault()
    seek(0)
    return
  }
  if (event.key === 'End') {
    event.preventDefault()
    seek(timelineDuration.value)
    return
  }
  if (event.key === 'm' || event.key === 'M') {
    event.preventDefault()
    muteSelectedTrack()
    return
  }
  if (event.code === 'Space') {
    event.preventDefault()
    togglePlay()
  } else if (event.key === 'Delete' || event.key === 'Backspace') {
    if (!selectedClipIds.value.length) return
    event.preventDefault()
    removeSelectedClip()
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault()
    if (event.altKey && selectedClipIds.value.length) nudgeSelected(-(event.shiftKey ? 1 : 0.1))
    else seek(playhead.value - (event.shiftKey ? 1 : 0.1))
  } else if (event.key === 'ArrowRight') {
    event.preventDefault()
    if (event.altKey && selectedClipIds.value.length) nudgeSelected(event.shiftKey ? 1 : 0.1)
    else seek(playhead.value + (event.shiftKey ? 1 : 0.1))
  }
}

watch(
  () => route.params.id,
  (id, previous) => {
    if (previous !== undefined) {
      playing.value = false
      setPlayhead(0)
      syncClock()
      clearTimelineSelection()
      // 换项目后上一支片的待发送内容不再适用。
      pendingClipBatches.value = []
      clipNote.value = ''
    }
    if (id && project.value) {
      autoOpeningProject.value = false
      const conversation = ensureConversation(project.value)
      if (!agentStore.activeId || agentStore.activeId !== conversation) {
        agentStore.selectConversation(conversation)
      }
    }
  },
  { immediate: true },
)

watch(
  () => activeConversation.value?.storyboard?.id,
  (id) => {
    if (id) previewTab.value = 'storyboard'
  },
)

watch(
  () => projectStore.storageError,
  (failed) => {
    if (failed) showToast('本地存储已满，最近的改动可能没有写入，建议导出工程或清理旧项目')
  },
)

/** 撤销/删除后选中的片段可能已经不存在，顺手清理。 */
watch(
  () => projectStore.historyTick,
  () => {
    if (!project.value || !selectedClipIds.value.length) return
    const alive = new Set(
      project.value.tracks.flatMap((track) => track.clips.map((clip) => clip.id)),
    )
    const kept = selectedClipIds.value.filter((id) => alive.has(id))
    if (kept.length !== selectedClipIds.value.length) {
      selectedClipIds.value = kept
      if (!kept.includes(selectedClipId.value)) {
        selectedClipId.value = kept[kept.length - 1] || ''
      }
      if (!kept.length) inspectorOpen.value = false
    }
  },
)

/** 片段被删掉后，待发送区里对应的条目也要同步移除。 */
watch(
  () => project.value?.tracks.flatMap((track) => track.clips.map((clip) => clip.id)).join('|') || '',
  () => {
    if (!pendingClipBatches.value.length) return
    const alive = new Set(
      project.value?.tracks.flatMap((track) => track.clips.map((clip) => clip.id)) || [],
    )
    pendingClipBatches.value = pendingClipBatches.value
      .map((batch) => ({ ...batch, clips: batch.clips.filter((clip) => alive.has(clip.id)) }))
      .filter((batch) => batch.clips.length > 0)
  },
)

function clampChatWidth() {
  if (window.innerWidth > 1180 && chatWidth.value > maxChatWidth()) {
    chatWidth.value = maxChatWidth()
  }
  if (timelineHeight.value > maxTimelineHeight()) {
    timelineHeight.value = maxTimelineHeight()
  }
}

onMounted(() => {
  if (project.value) ensureConversation(project.value)
  syncClock()
  nextTick(fitTimeline)
  announceTemplates()
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('resize', clampChatWidth)
})

/** 从模板库回来：把模板挂进这一轮对话，并聚焦输入框。 */
function announceTemplates() {
  const flash = consumeTemplatesFlash()
  if (!flash) return
  showToast(`${describeTemplatesFlash(flash)}，说一下想怎么改`)
  if (window.innerWidth <= 1180) mobileChatOpen.value = true
  void nextTick(() => studioChatRef.value?.focusComposer())
}

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  exportAbort?.abort()
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('resize', clampChatWidth)
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  playing.value = false
})
</script>

<style scoped>
.edit-page {
  --es-topbar-height: 52px;
  display: flex;
  flex-direction: column;
  height: 100vh;
  height: 100dvh;
  background: var(--sf-surface);
  color: var(--sf-ink);
  overflow: hidden;
}

.es-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  height: var(--es-topbar-height);
  flex: none;
  padding: 0 12px;
  border-bottom: 1px solid var(--sf-line-soft);
}

.es-top-left,
.es-top-right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.rail-back-list {
  width: 100%;
  margin-bottom: 8px;
  padding: 7px 10px;
  border: 1px dashed var(--sf-line-strong);
  border-radius: 10px;
  background: transparent;
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.rail-back-list:hover {
  border-color: var(--sf-terra);
  color: var(--sf-terra);
}

.es-back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--sf-ink-3);
  cursor: pointer;
}

.es-back svg {
  width: 15px;
  height: 15px;
}

.es-back:hover {
  border-color: var(--sf-line-soft);
  color: var(--sf-ink);
}

.project-name {
  width: 170px;
  min-width: 60px;
  padding: 3px 6px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 650;
  letter-spacing: -0.01em;
  outline: none;
}

.project-name:hover,
.project-name:focus {
  border-color: var(--sf-line-soft);
  background: var(--sf-surface-2);
}

.save-state {
  flex: none;
  color: var(--sf-ink-4);
  font-size: 9.5px;
}

.save-state.error {
  color: #c0503f;
}

.top-field {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--sf-ink-3);
  font-size: 10px;
}

.top-field select {
  padding: 2px 4px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 5px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10.5px;
  outline: none;
}

.top-field.export-format select {
  min-width: 56px;
  font-weight: 600;
}

.top-action {
  padding: 5px 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: #5c5c55;
  font-family: inherit;
  font-size: 11px;
  font-weight: 550;
  white-space: nowrap;
  cursor: pointer;
}

.top-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--sf-ink-3);
  cursor: pointer;
}

.top-icon svg {
  width: 14px;
  height: 14px;
}

.top-icon:hover {
  border-color: var(--sf-line-soft);
  color: var(--sf-ink);
}

.top-action:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.top-action.primary {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.es-body {
  position: relative;
  display: grid;
  grid-template-columns: 232px minmax(0, 1fr) var(--studio-chat-width, 400px);
  grid-template-rows: minmax(0, 1fr) var(--studio-timeline-height, 220px);
  grid-template-areas:
    'rail main chat'
    'timeline timeline chat';
  flex: 1;
  min-height: 0;
}

.es-rail {
  grid-area: rail;
}

.es-main {
  grid-area: main;
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.es-timeline {
  position: relative;
  grid-area: timeline;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.es-timeline > * {
  flex: 1 1 auto;
  min-height: 0;
}

.es-chat {
  grid-area: chat;
  display: flex;
  min-width: 0;
  min-height: 0;
}

.es-rail {
  display: flex;
  flex-direction: column;
  width: 232px;
  flex: none;
  border-right: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
}

.rail-tabs {
  display: flex;
  gap: 2px;
  padding: 8px;
  border-bottom: 1px solid var(--sf-surface-3);
}

.rail-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  justify-content: center;
  padding: 5px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--sf-ink-3);
  font-family: inherit;
  font-size: 11px;
  font-weight: 550;
  cursor: pointer;
}

.rail-tabs button span {
  color: var(--sf-ink-4);
  font-size: 9.5px;
}

.rail-tabs button.active {
  background: var(--sf-surface);
  color: var(--sf-ink);
  box-shadow: 0 1px 2px rgba(36, 31, 25, 0.06);
}

.rail-projects,
.rail-assets {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 8px;
  scrollbar-width: thin;
}

.rail-project {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 8px 24px 8px 9px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.rail-project:hover {
  border-color: var(--sf-line-soft);
  background: var(--sf-surface);
}

.rail-project.active {
  border-color: var(--sf-line);
  background: var(--sf-surface);
  box-shadow: 0 1px 2px rgba(36, 31, 25, 0.04);
}

.rail-project-name {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rail-project-meta,
.rail-project-time {
  color: var(--sf-ink-3);
  font-size: 9.5px;
}

.rail-project-del {
  position: absolute;
  top: 6px;
  right: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  border-radius: 5px;
  color: var(--sf-line-strong);
  font-size: 13px;
  line-height: 1;
  opacity: 0;
}

.rail-project:hover .rail-project-del {
  opacity: 1;
}

.rail-project-del:hover {
  background: #f6f1ef;
  color: #c0503f;
}

.rail-upload {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  margin-bottom: 8px;
  padding: 7px;
  border: 1px dashed var(--sf-line);
  border-radius: 8px;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  cursor: pointer;
}

.rail-upload:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.rail-motion-new {
  width: 100%;
  background: transparent;
}

.rail-motion-library {
  width: 100%;
  margin-bottom: 10px;
  padding: 7px;
  border: 1px solid var(--sf-line);
  border-radius: 8px;
  background: #fdf6f1;
  color: #9c4f31;
  font-size: 10.5px;
  cursor: pointer;
}

.rail-motion-library:hover {
  border-color: #dcb6a2;
}

.rail-upload input {
  display: none;
}

.rail-empty {
  margin: 10px 4px;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.7;
}

.rail-asset {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 6px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  text-align: left;
  cursor: grab;
}

.rail-asset:hover {
  border-color: var(--sf-line-soft);
  background: var(--sf-surface);
}

.rail-asset.active {
  border-color: color-mix(in srgb, var(--sf-terra) 45%, transparent);
  background: var(--sf-surface);
}

.rail-asset-actions {
  display: flex;
  flex: none;
  gap: 2px;
  margin-left: auto;
  opacity: 0;
  transition: opacity 120ms ease;
}

.rail-asset:hover .rail-asset-actions,
.rail-asset.active .rail-asset-actions,
.rail-asset:focus-within .rail-asset-actions {
  opacity: 1;
}

.rail-asset-action {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--sf-line-soft);
  border-radius: 5px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.rail-asset-action:hover {
  border-color: color-mix(in srgb, var(--sf-terra) 50%, transparent);
  color: var(--sf-terra-strong);
}

.rail-asset-action--danger:hover {
  border-color: #d05353;
  color: #c33;
}

.rail-asset-thumb {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 26px;
  flex: none;
  border-radius: 5px;
  background: #f0f0e9;
  overflow: hidden;
}

.rail-asset-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.rail-asset-thumb span {
  color: var(--sf-ink-3);
  font-size: 9px;
}

.rail-asset-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.rail-asset-copy strong {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 10.5px;
  font-weight: 550;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.rail-asset-copy small {
  color: var(--sf-ink-3);
  font-size: 9px;
}

.es-preview {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  min-height: 0;
  padding: 10px 14px 8px;
  background: #f7f7f3;
}

.preview-view-switch {
  display: flex;
  flex: none;
  gap: 6px;
  margin-bottom: 9px;
}

.preview-view-switch button {
  display: flex;
  align-items: baseline;
  gap: 7px;
  padding: 7px 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 8px;
  background: var(--sf-surface);
  color: var(--sf-ink-3);
  font-family: inherit;
  cursor: pointer;
}

.preview-view-switch button strong {
  font-size: 11px;
  font-weight: 600;
}

.preview-view-switch button span {
  font-size: 9px;
}

.preview-view-switch button.active {
  border-color: var(--sf-terra);
  background: var(--sf-surface);
  color: var(--sf-terra-strong);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--sf-terra) 12%, transparent);
}

.preview-stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
}

.preview-stage > * {
  flex: 1;
  min-width: 0;
  min-height: 0;
}

.preview-stage :deep(.stage-frame) {
  margin: 0 auto;
}

.es-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 30px 20px;
  text-align: center;
}

.es-empty h1 {
  margin: 6px 0 0;
  color: var(--sf-ink);
  font-size: 18px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.es-empty p {
  max-width: 420px;
  margin: 0;
  color: var(--sf-ink-3);
  font-size: 12px;
  line-height: 1.8;
}

.es-empty-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

.es-empty-list {
  display: grid;
  gap: 4px;
  width: min(420px, 100%);
  margin: 18px 0 0;
  padding: 0;
  list-style: none;
}

.es-empty-list button {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 9px 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 9px;
  background: var(--sf-surface);
  text-align: left;
  cursor: pointer;
}

.es-empty-list strong {
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 600;
}

.es-empty-list small {
  color: var(--sf-ink-3);
  font-size: 10px;
}


.es-toast {
  position: fixed;
  left: 50%;
  bottom: 26px;
  z-index: 950;
  transform: translateX(-50%);
  padding: 7px 14px;
  border-radius: 999px;
  background: var(--sf-ink);
  color: var(--sf-surface);
  font-size: 11.5px;
  box-shadow: 0 8px 24px rgba(36, 31, 25, 0.2);
}

.shortcuts-backdrop {
  position: fixed;
  inset: 0;
  z-index: 940;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(36, 31, 25, 0.28);
  backdrop-filter: blur(2px);
}

.shortcuts-panel {
  width: min(560px, 100%);
  max-height: min(640px, calc(100dvh - 40px));
  overflow-y: auto;
  padding: 14px 16px 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 14px;
  background: var(--sf-surface);
  box-shadow: 0 24px 60px -24px rgba(36, 31, 25, 0.45);
}

.shortcuts-panel header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--sf-surface-3);
}

.shortcuts-panel header strong {
  color: var(--sf-ink);
  font-size: 13px;
  font-weight: 650;
}

.shortcuts-panel header p {
  margin: 3px 0 0;
  color: var(--sf-ink-3);
  font-size: 10px;
}

.shortcuts-panel header button {
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--sf-ink-3);
  font-size: 12px;
  cursor: pointer;
}

.shortcuts-panel header button:hover {
  border-color: var(--sf-line-soft);
  color: var(--sf-ink);
}

.shortcuts-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
  padding: 12px 0 6px;
}

.shortcut-group h4 {
  margin: 0 0 5px;
  color: var(--sf-ink-4);
  font-size: 9px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 0;
  color: var(--sf-ink-2);
  font-size: 10.5px;
}

.shortcut-row kbd,
.shortcuts-panel footer kbd {
  flex: none;
  padding: 1px 5px;
  border: 1px solid var(--sf-line-soft);
  border-bottom-color: var(--sf-line);
  border-radius: 5px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 9.5px;
  line-height: 1.5;
  white-space: nowrap;
}

.shortcuts-panel footer {
  padding-top: 8px;
  border-top: 1px solid var(--sf-surface-3);
  color: var(--sf-ink-4);
  font-size: 9.5px;
}

@media (max-width: 640px) {
  .shortcuts-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

.align-backdrop {
  position: fixed;
  inset: 0;
  z-index: 950;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(36, 31, 25, 0.28);
  backdrop-filter: blur(2px);
}

.align-panel {
  width: min(460px, 100%);
  max-height: min(640px, calc(100dvh - 40px));
  overflow-y: auto;
  padding: 14px 16px 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 14px;
  background: var(--sf-surface);
  box-shadow: 0 24px 60px -24px rgba(36, 31, 25, 0.45);
}

.align-panel header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--sf-surface-3);
}

.align-panel header strong {
  color: var(--sf-ink);
  font-size: 13px;
  font-weight: 650;
}

.align-panel header p {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.65;
}

.align-panel header code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--sf-terra-wash);
  color: var(--sf-terra-strong);
  font-size: 10px;
}

.align-panel header button {
  flex: none;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--sf-ink-3);
  font-size: 12px;
  cursor: pointer;
}

.align-panel header button:hover {
  border-color: var(--sf-line-soft);
  color: var(--sf-ink);
}

.align-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 0 10px;
}

.align-state {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: var(--sf-surface-2);
}

.align-state.ok {
  border-color: #dce8dc;
  background: #f6faf6;
}

.align-state-dot {
  width: 7px;
  height: 7px;
  flex: none;
  margin-top: 5px;
  border-radius: 50%;
  background: #d0875f;
}

.align-state.ok .align-state-dot {
  background: #5c9a68;
}

.align-state strong {
  display: block;
  color: var(--sf-ink);
  font-size: 11px;
  font-weight: 620;
}

.align-state p {
  margin: 2px 0 0;
  overflow-wrap: anywhere;
  color: var(--sf-ink-3);
  font-size: 10px;
  line-height: 1.55;
}

.align-upload {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px;
  border: 1px dashed var(--sf-line);
  border-radius: 10px;
  background: var(--sf-surface);
  cursor: pointer;
}

.align-upload:hover {
  border-color: var(--sf-line-strong);
}

.align-upload.picked {
  border-color: #d8ad97;
  border-style: solid;
  background: #fdf6f2;
}

.align-upload input {
  display: none;
}

.align-upload-title {
  overflow: hidden;
  color: var(--sf-ink);
  font-size: 11px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.align-upload small {
  color: var(--sf-ink-3);
  font-size: 9.5px;
}

.align-error {
  margin: 0;
  color: var(--sf-danger);
  font-size: 10px;
  line-height: 1.55;
}

.align-panel footer {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding-top: 10px;
  border-top: 1px solid var(--sf-surface-3);
}

.align-hint {
  flex: 1;
  color: var(--sf-ink-3);
  font-size: 9.5px;
  line-height: 1.5;
}

.align-panel footer button {
  flex: none;
  height: 28px;
  padding: 0 11px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10.5px;
  font-weight: 580;
  cursor: pointer;
}

.align-panel footer button:hover:not(:disabled) {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.align-panel footer button.primary {
  border-color: var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.align-panel footer button:disabled {
  opacity: 0.42;
  cursor: default;
}

.export-panel {
  position: fixed;
  left: 50%;
  bottom: 26px;
  z-index: 960;
  width: min(360px, calc(100vw - 32px));
  transform: translateX(-50%);
  padding: 12px 14px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface);
  box-shadow: 0 18px 40px -18px rgba(36, 31, 25, 0.35);
}

.export-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
}

.export-head strong {
  color: var(--sf-ink);
  font-size: 11.5px;
  font-weight: 650;
}

.export-head span {
  overflow: hidden;
  color: var(--sf-ink-3);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.export-issues {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 60;
  width: min(380px, calc(100vw - 40px));
  padding: 12px 14px;
  border: 1px solid var(--sf-line-strong);
  border-radius: 12px;
  background: var(--sf-surface);
  box-shadow: var(--sf-shadow-md);
  font-size: 12px;
}

.export-issues-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.export-issues-head button {
  border: 0;
  background: transparent;
  color: var(--sf-ink-3);
  cursor: pointer;
}

.export-issues ul {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin: 0;
  padding-left: 16px;
  color: var(--sf-ink-2);
  line-height: 1.6;
}

.export-issues li.is-error {
  color: var(--sf-danger);
}

.export-bar {
  height: 3px;
  border-radius: 999px;
  background: var(--sf-surface-3);
  overflow: hidden;
}

.export-bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--sf-terra);
  transition: width 160ms linear;
}

.export-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 7px;
  color: var(--sf-ink-3);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.export-foot button {
  padding: 2px 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 6px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-family: inherit;
  font-size: 10px;
  cursor: pointer;
}

.export-foot button:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.top-action:disabled {
  opacity: 0.55;
  cursor: default;
}

/* 时间轴上沿可上下拖动，调高后轨道区自己滚动 */
.timeline-resizer {
  position: absolute;
  top: -5px;
  right: 0;
  left: 0;
  z-index: 24;
  display: flex;
  height: 10px;
  align-items: center;
  justify-content: center;
  cursor: row-resize;
  touch-action: none;
}

.timeline-resizer > span {
  width: 44px;
  height: 3px;
  border-radius: 999px;
  background: #e2e0d8;
  transition: width 140ms ease, background 140ms ease;
}

.timeline-resizer:hover > span,
.timeline-resizer:active > span {
  width: 68px;
  background: #b9b3a6;
}

/* 对话栏可拖拽改宽，边界只画一条细线 */
.chat-resizer {
  position: absolute;
  top: 0;
  bottom: 0;
  right: var(--studio-chat-width, 400px);
  z-index: 30;
  width: 7px;
  transform: translateX(3px);
  cursor: col-resize;
  touch-action: none;
}

.chat-resizer::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: 3px;
  width: 1px;
  background: transparent;
  transition: background 140ms ease;
}

.chat-resizer:hover::after {
  background: #b9b3a6;
}

.chat-launch {
  display: none;
}

@media (max-width: 1180px) {
  .es-body {
    grid-template-columns: minmax(0, 1fr) 340px;
    grid-template-areas:
      'main chat'
      'timeline chat';
  }
  .es-rail,
  .chat-resizer {
    display: none;
  }
  .save-state,
  .top-field span {
    display: none;
  }
  .top-action.json {
    display: none;
  }
}

@media (max-width: 980px) {
  .es-body {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr) auto;
    grid-template-areas:
      'main'
      'timeline';
  }
  .es-timeline {
    height: min(34vh, 240px);
    max-height: none;
  }
  .timeline-resizer {
    display: none;
  }
  .es-chat {
    position: fixed;
    top: var(--es-topbar-height);
    right: 0;
    bottom: 0;
    z-index: 70;
    width: min(420px, 94vw);
    border-left: 1px solid #e6e4dc;
    background: var(--sf-surface);
    box-shadow: -18px 0 44px -30px rgba(36, 31, 25, 0.55);
    transform: translateX(102%);
    transition: transform 220ms cubic-bezier(0.16, 1, 0.3, 1);
  }
  .es-body.chat-open .es-chat {
    transform: none;
  }
  .chat-launch {
    display: inline-flex;
  }
  .chat-launch.active {
    border-color: var(--sf-ink);
    background: var(--sf-ink);
    color: var(--sf-surface);
  }
}

@media (max-width: 820px) {
  .project-name {
    width: 110px;
  }
  .top-field {
    display: none;
  }
}

@media (max-width: 640px) {
  .project-name {
    width: auto;
    min-width: 0;
    max-width: 96px;
    flex: 1 1 auto;
  }
  .es-top-left {
    flex: 1;
    min-width: 0;
  }
  .es-top-right {
    flex: none;
  }
  .save-state,
  .top-action.json,
  .top-icon {
    display: none;
  }
  .top-action {
    padding: 5px 8px;
  }
  .es-preview {
    padding: 8px 10px 6px;
  }
}
</style>
