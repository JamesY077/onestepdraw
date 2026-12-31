<template>
  <div class="login-page">
    <!-- 背景：ASCII 渐隐层，鼠标掠过时字符会被打散重排 -->
    <div class="login-ambient" aria-hidden="true">
      <GradientASCII
        :colors="['#3a322a', '#b4553a', '#8a7358', '#d8c3a5']"
        shape="horizon"
        characters=" .:-=+*x#%@"
        :cell-size="14"
        :density="0.92"
        :glyph-opacity="0.7"
        :glow="0.14"
        :flicker="0.08"
        :softness="0.66"
        :flow="0.45"
        :speed="0.7"
        :gradient-opacity="0.85"
        :grain="0.05"
        :variation="0.26"
        :mouse-interaction="!reduced"
        :scramble-radius="0.16"
        click-effect="wave"
        :intro="true"
        font-family="'JetBrains Mono Variable', ui-monospace, SFMono-Regular, Menlo, monospace"
        light-mode
      />
    </div>
    <div class="login-veil" aria-hidden="true" />

    <header class="login-header">
      <BrandLockup class="login-brand" :size="28" beta />
      <span class="local-pill">
        <i class="pill-dot" aria-hidden="true" />
        本地工程 · 按需调用账号模型
      </span>
    </header>

    <main class="login-main">
      <section class="login-story" aria-labelledby="login-story-title">
        <p class="sf-kicker">Local AI Creative Agent</p>
        <TextReveal
          id="login-story-title"
          tag="h1"
          class="login-title"
          text="把一句话，剪成一支片。"
          :delay="20"
          :duration="0.62"
          effect="rise"
          trigger="load"
        />
        <p class="login-lede">
          对话、生成、剪辑，都在同一张桌上完成。Stepframe 在这台电脑上工作，
          素材与对话只留在本地。
        </p>

        <ol class="login-points sf-stagger">
          <li>
            <span class="point-index sf-serif">01</span>
            <span class="point-body">
              <b>对话就是分镜</b>
              <em>把模糊的想法说清楚，镜头、光线与节奏会一起长出来。</em>
            </span>
          </li>
          <li>
            <span class="point-index sf-serif">02</span>
            <span class="point-body">
              <b>生成即入轨</b>
              <em>图片、视频、配音直接落进时间轴，不用来回导素材。</em>
            </span>
          </li>
          <li>
            <span class="point-index sf-serif">03</span>
            <span class="point-body">
              <b>改一句，重剪一段</b>
              <em>选中片段单独交给 AI，整条时间轴不必推倒重来。</em>
            </span>
          </li>
        </ol>
      </section>

      <section class="login-card" aria-labelledby="login-title">
        <div class="card-head">
          <div class="card-mark">
            <BrandMark :size="36" />
          </div>
          <div>
            <p class="card-kicker sf-kicker">Sign in</p>
            <h2 id="login-title">登录 Stepframe <BetaBadge /></h2>
          </div>
        </div>
        <p class="card-copy">填入账号 API Key，验证通过后即可使用 Stepframe Agent、图片、视频与 Skill。</p>
        <p v-if="reasonNote" class="reason-note">{{ reasonNote }}</p>

        <form class="login-form" @submit.prevent="handleSubmit">
          <div class="field">
            <label for="api-key">API Key</label>
            <div class="input-shell" :class="{ 'has-error': !!error }">
              <input
                id="api-key"
                ref="apiKeyInputRef"
                v-model="apiKey"
                :type="showKey ? 'text' : 'password'"
                class="text-input"
                placeholder="粘贴 API Key"
                autocomplete="off"
                spellcheck="false"
                @paste="handleKeyPaste"
              />
              <button
                type="button"
                class="visibility-button"
                :aria-label="showKey ? '隐藏 API Key' : '显示 API Key'"
                @click="showKey = !showKey"
              >
                <svg v-if="!showKey" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M2.5 12S6 5.8 12 5.8 21.5 12 21.5 12 18 18.2 12 18.2 2.5 12 2.5 12z" />
                  <circle cx="12" cy="12" r="2.7" />
                </svg>
                <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M4 4l16 16M9.9 6.2A9.5 9.5 0 0 1 12 5.8c6 0 9.5 6.2 9.5 6.2a16 16 0 0 1-3.2 3.9M6.4 7.6A16 16 0 0 0 2.5 12S6 18.2 12 18.2c1 0 1.9-.2 2.8-.5" />
                </svg>
              </button>
            </div>
          </div>

          <div class="terms-block">
            <label class="terms-agree">
              <input
                v-model="termsAccepted"
                type="checkbox"
                class="terms-checkbox"
                :aria-describedby="'terms-consent-note'"
              />
              <span id="terms-consent-note">{{ STEPFRAME_TERMS_CONSENT_LABEL }}</span>
            </label>
            <button
              type="button"
              class="terms-toggle"
              :aria-expanded="termsOpen"
              aria-controls="login-terms-fulltext"
              @click="termsOpen = !termsOpen"
            >
              {{ termsOpen ? '收起完整条款' : '查看完整条款' }}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
            <div
              v-if="termsOpen"
              id="login-terms-fulltext"
              class="terms-fulltext"
              role="region"
              :aria-label="STEPFRAME_TERMS_TITLE"
              tabindex="0"
            >
              <p class="terms-meta">
                《{{ STEPFRAME_TERMS_TITLE }}》 · 版本 {{ STEPFRAME_TERMS_VERSION }} · 生效日期 {{ STEPFRAME_TERMS_EFFECTIVE_DATE }}
              </p>
              <section v-for="section in STEPFRAME_TERMS_SECTIONS" :key="section.title" class="terms-section">
                <h3>{{ section.title }}</h3>
                <p v-for="(paragraph, index) in section.paragraphs" :key="index">{{ paragraph }}</p>
              </section>
            </div>
          </div>

          <div v-if="error" class="error-banner" role="alert">{{ error }}</div>

          <button type="submit" class="submit-button" :disabled="!apiKey.trim() || !termsAccepted || isLoading">
              <span v-if="!isLoading">验证并登录</span>
              <span v-else>正在验证账号…</span>
              <svg v-if="!isLoading" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
              <span v-else class="loading-dot" aria-hidden="true" />
            </button>
        </form>

        <button type="button" class="cancel-button" :disabled="isLoading" @click="handleCancel">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M19 12H5M11 6l-6 6 6 6" />
          </svg>
          暂不登录，返回
        </button>

        <div class="card-links">
          <p class="privacy-note">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
              <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
            </svg>
            Key 只保存在{{ SESSION_SCOPE }}，不会上传到第三方服务器。
          </p>
        </div>
      </section>
    </main>

    <footer class="login-footer">
      <span class="sf-mono">Stepframe {{ appVersion }}</span>
      <BetaBadge />
      <span class="footer-dot" aria-hidden="true">·</span>
      <span>Local AI Creative Agent</span>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import BrandLockup from '@/components/common/BrandLockup.vue'
import GradientASCII from '@/components/bits/GradientASCII.vue'
import TextReveal from '@/components/ui/TextReveal.vue'
import { useReducedMotion } from '@/composables/useReducedMotion'
import { useApiStore } from '@/stores/apiStore'
import { ACCOUNT_API_BASE_URL } from '@/api/config'
import {
  STEPFRAME_TERMS_CONSENT_LABEL,
  STEPFRAME_TERMS_EFFECTIVE_DATE,
  STEPFRAME_TERMS_SECTIONS,
  STEPFRAME_TERMS_TITLE,
  STEPFRAME_TERMS_VERSION,
} from '@/features/auth/terms'
import { normalizeApiKeyInput } from '@/features/auth/access'
import { resolveLoginCancelTarget } from '@/features/auth/returnTarget'
import { SESSION_SCOPE } from '@/utils/platform'

const router = useRouter()
const route = useRoute()
const apiStore = useApiStore()
const reduced = useReducedMotion()

const apiKey = ref('')
const showKey = ref(false)
const isLoading = ref(false)
const error = ref('')
const termsAccepted = ref(false)
const termsOpen = ref(false)
const apiKeyInputRef = ref<HTMLInputElement | null>(null)
const appVersion = String(import.meta.env.VITE_APP_VERSION || '1.2.10').trim()

const reason = computed(() => (typeof route.query.reason === 'string' ? route.query.reason : ''))

const reasonNote = computed(() => {
  if (reason.value === 'agent') return '使用 Stepframe Agent 需要先登录账号。'
  if (reason.value === 'media') return '生成图片或视频需要先登录账号。'
  if (reason.value === 'locked') return '登录后就会回到刚才的页面。'
  if (reason.value === 'expired' || route.query.expired) return '登录已过期，请重新验证 API Key。'
  return ''
})

onMounted(() => {
  if (reason.value === 'expired' || route.query.expired) {
    error.value = '登录已过期，请重新验证 API Key。'
  }
  apiKeyInputRef.value?.focus()
})

/**
 * 粘贴时清掉换行与首尾空白：
 * 从网页/文档复制 Key 经常带换行，直接提交会验证失败。
 */
function handleKeyPaste(event: ClipboardEvent) {
  const raw = event.clipboardData?.getData('text') ?? ''
  const cleaned = normalizeApiKeyInput(raw)
  if (!cleaned || cleaned === raw) return
  event.preventDefault()
  apiKey.value = cleaned
}

function resolveRedirectTarget(): string {
  const raw = typeof route.query.redirect === 'string' ? route.query.redirect.trim() : ''
  if (!raw || !raw.startsWith('/')) return '/chat'
  if (raw.startsWith('/login') || raw.startsWith('/setup')) return '/chat'
  return raw
}

/** 不想登录时回到未登录也能访问的页面，避免被困在登录页或再次被门禁拦回。 */
function handleCancel() {
  if (isLoading.value) return
  const historyBack = typeof window !== 'undefined' ? (window.history.state as { back?: unknown } | null)?.back : undefined
  const target = resolveLoginCancelTarget({ redirect: route.query.redirect, historyBack })
  void router.replace(target)
}

/**
 * 提交即验证：一定拿这把 Key 去账号服务真实调用一次，
 * 只有服务端确认可用才写进本机并进入应用。
 */
async function handleSubmit() {
  if (!apiKey.value.trim() || isLoading.value) return
  if (!termsAccepted.value) {
    error.value = `请先阅读并勾选同意《${STEPFRAME_TERMS_TITLE}》后再登录。`
    termsOpen.value = true
    return
  }

  error.value = ''
  const normalizedKey = normalizeApiKeyInput(apiKey.value)
  apiKey.value = normalizedKey

  isLoading.value = true
  const ok = await apiStore.testAndSave(normalizedKey, ACCOUNT_API_BASE_URL, {
    termsAccepted: termsAccepted.value,
    termsVersion: STEPFRAME_TERMS_VERSION,
    termsAcceptedAtEpochMs: Date.now(),
  })
  isLoading.value = false

  if (ok) {
    router.replace(resolveRedirectTarget())
    return
  }

  error.value = apiStore.connectionError || '这个 API Key 没有通过验证，请确认复制完整后重试。'
}
</script>

<style scoped>
.login-page {
  position: relative;
  display: flex;
  min-height: 100vh;
  min-height: 100dvh;
  flex-direction: column;
  overflow: hidden;
  background: transparent;
  color: var(--sf-ink);
}

/* ASCII 背景铺满整页，越靠近边缘越淡，保证正文可读 */
.login-ambient {
  position: absolute;
  inset: 0;
  z-index: 0;
  opacity: 1;
  /*
   * 中央留白给正文与表单，ASCII 只在四周成纹：
   * 中间完全透明 → 越靠边越实，形成一圈颗粒边框。
   */
  mask-image: radial-gradient(104% 92% at 44% 30%, transparent 0 20%, rgba(0, 0, 0, 0.5) 44%, rgba(0, 0, 0, 1) 82%);
  pointer-events: none;
}

.login-ambient :deep(.gradient-ascii-container) {
  width: 100%;
  height: 100%;
}

/* 一层极浅的纸色罩，把 ASCII 压成底纹，正文仍然清楚 */
.login-veil {
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  /* 只在正文与卡片位置铺亮底，其余留给 ASCII 纹理 */
  background:
    radial-gradient(560px 300px at 24% 40%, rgba(252, 248, 241, 0.9), rgba(252, 248, 241, 0) 76%),
    radial-gradient(460px 380px at 78% 44%, rgba(252, 248, 241, 0.86), rgba(252, 248, 241, 0) 78%);
}

.login-header {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  max-width: 1320px;
  margin: 0 auto;
  padding: 26px clamp(20px, 4vw, 44px);
}

.login-brand {
  display: inline-flex;
  align-items: center;
}

.local-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 11px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: rgba(255, 253, 248, 0.72);
  color: var(--sf-ink-2);
  font-size: 10.5px;
  font-weight: 560;
  letter-spacing: 0.04em;
  backdrop-filter: blur(10px);
}

.pill-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--sf-success);
  box-shadow: 0 0 0 3px rgba(63, 122, 86, 0.14);
}

.login-main {
  position: relative;
  z-index: 1;
  display: grid;
  width: 100%;
  max-width: 1240px;
  flex: 1;
  align-items: center;
  gap: clamp(36px, 6vw, 96px);
  margin: 0 auto;
  padding: clamp(18px, 3vw, 44px) clamp(20px, 4vw, 44px) 46px;
  grid-template-columns: minmax(0, 1fr) minmax(360px, 412px);
}

/* ---------- 左侧叙事 ---------- */

.login-story {
  max-width: 620px;
  padding-bottom: 10px;
}

.login-story .sf-kicker {
  margin: 0 0 18px;
  color: var(--sf-terra);
}

.login-title {
  font-size: clamp(38px, 4.4vw, 60px);
  font-weight: 680;
  line-height: 1.08;
  letter-spacing: -0.045em;
  text-wrap: balance;
}

.login-lede {
  max-width: 42ch;
  margin: 20px 0 0;
  color: var(--sf-ink-2);
  font-size: 14.5px;
  line-height: 1.8;
}

.login-points {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 38px 0 0;
  padding: 0;
  border-top: 1px solid var(--sf-line);
  list-style: none;
}

.login-points li {
  display: flex;
  gap: 18px;
  padding: 17px 2px;
  border-bottom: 1px solid var(--sf-line-soft);
}

.point-index {
  width: 30px;
  flex: none;
  color: var(--sf-terra);
  font-size: 20px;
  line-height: 1.2;
}

.point-body {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.point-body b {
  color: var(--sf-ink);
  font-size: 13.5px;
  font-weight: 620;
  letter-spacing: -0.01em;
}

.point-body em {
  color: var(--sf-ink-3);
  font-size: 12.5px;
  font-style: normal;
  line-height: 1.65;
}

/* ---------- 右侧登录卡 ---------- */

.login-card {
  position: relative;
  z-index: 3;
  animation: login-card-in 520ms cubic-bezier(0.22, 1, 0.36, 1) both;
  width: 100%;
  padding: 28px 28px 22px;
  border: 1px solid var(--sf-line);
  border-radius: 24px;
  /* 实底卡片：ASCII 底纹不穿透，表单始终清楚 */
  background: rgba(255, 253, 249, 0.96);
  backdrop-filter: blur(18px) saturate(1.1);
  box-shadow:
    0 30px 70px -40px rgba(50, 38, 25, 0.45),
    0 2px 10px rgba(50, 38, 25, 0.05);
}

@keyframes login-card-in {
  from {
    opacity: 0;
    transform: translateY(14px) scale(0.99);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .login-card {
    animation: none;
  }
}

.card-head {
  display: flex;
  align-items: center;
  gap: 13px;
}

.card-mark {
  display: grid;
  width: 46px;
  height: 46px;
  flex: none;
  place-items: center;
  border: 1px solid var(--sf-line-soft);
  border-radius: 14px;
  background: var(--sf-surface-2);
}

.card-kicker {
  margin: 0 0 2px;
  font-size: 9.5px;
  color: var(--sf-terra);
}

.login-card h2 {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 20px;
  font-weight: 660;
  letter-spacing: -0.03em;
}

.card-copy {
  margin: 14px 0 20px;
  color: var(--sf-ink-3);
  font-size: 12.5px;
  line-height: 1.65;
}

.reason-note {
  margin: -6px 0 14px;
  padding: 8px 10px;
  border: 1px solid rgba(180, 85, 58, 0.18);
  border-radius: 9px;
  background: rgba(180, 85, 58, 0.06);
  color: var(--sf-terra-strong);
  font-size: 11px;
  line-height: 1.6;
}

.login-form {
  display: flex;
  flex-direction: column;
}

.field label,
.advanced-panel label {
  display: block;
  margin-bottom: 7px;
  color: var(--sf-ink-2);
  font-size: 11.5px;
  font-weight: 620;
  letter-spacing: 0.01em;
}

.input-shell {
  display: flex;
  align-items: center;
  border: 1px solid var(--sf-field-border, var(--sf-line));
  border-radius: 12px;
  background: var(--sf-surface-2);
  transition:
    border-color var(--sf-dur-1) var(--sf-ease-out),
    box-shadow var(--sf-dur-1) var(--sf-ease-out),
    background var(--sf-dur-1) var(--sf-ease-out);
}

.input-shell:focus-within {
  border-color: rgba(180, 85, 58, 0.55);
  background: var(--sf-surface);
  box-shadow: 0 0 0 3px rgba(180, 85, 58, 0.09);
}

.input-shell.has-error {
  border-color: var(--sf-danger);
}

.text-input {
  width: 100%;
  min-width: 0;
  min-height: 46px;
  padding: 0 12px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sf-ink);
  font-family: var(--sf-font-mono);
  font-size: 12.5px;
  letter-spacing: 0.01em;
}

.text-input::placeholder {
  color: var(--sf-ink-4);
}

.visibility-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  margin-right: 4px;
  flex: none;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--sf-ink-3);
  cursor: pointer;
  transition: background var(--sf-dur-1) var(--sf-ease-out);
}

.visibility-button svg {
  width: 16px;
  height: 16px;
}

.visibility-button:hover {
  background: var(--sf-surface-3);
  color: var(--sf-ink);
}

.advanced-toggle {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 10px;
  padding: 5px 1px;
  border: 0;
  background: transparent;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  cursor: pointer;
}

.advanced-toggle:hover {
  color: var(--sf-ink);
}

.advanced-chevron {
  width: 13px;
  height: 13px;
  transition: transform var(--sf-dur-2) var(--sf-ease-out);
}

.advanced-chevron.open {
  transform: rotate(180deg);
}

.advanced-panel {
  margin-top: 6px;
  padding: 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface-2);
}

.plain-input {
  width: 100%;
  min-height: 40px;
  padding: 0 11px;
  border: 1px solid var(--sf-line);
  border-radius: 9px;
  outline: none;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font-family: var(--sf-font-mono);
  font-size: 12px;
}

.plain-input:focus {
  border-color: rgba(180, 85, 58, 0.55);
}

.field-hint {
  margin-top: 7px;
  color: var(--sf-ink-3);
  font-size: 11px;
  line-height: 1.5;
}

.terms-block {
  margin-top: 14px;
  padding: 11px 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface-2);
}

.terms-agree {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  color: var(--sf-ink-2);
  font-size: 11px;
  line-height: 1.65;
  cursor: pointer;
}

.terms-checkbox {
  width: 14px;
  height: 14px;
  margin: 2px 0 0;
  flex: none;
  accent-color: var(--sf-terra);
  cursor: pointer;
}

.terms-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin: 6px 0 0 22px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--sf-terra);
  font-family: var(--sf-font-ui);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
}

.terms-toggle:hover {
  color: var(--sf-terra-strong);
  text-decoration: underline;
}

.terms-toggle svg {
  width: 12px;
  height: 12px;
}

.terms-fulltext {
  max-height: 210px;
  margin-top: 9px;
  padding: 10px 11px;
  overflow-y: auto;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: rgba(255, 253, 248, 0.82);
  color: var(--sf-ink-2);
  font-size: 10.5px;
  line-height: 1.72;
  overscroll-behavior: contain;
}

.terms-fulltext:focus-visible {
  outline: none;
  box-shadow: var(--sf-focus-ring);
}

.terms-meta {
  margin: 0 0 8px;
  color: var(--sf-ink-3);
  font-size: 10px;
}

.terms-section + .terms-section {
  margin-top: 9px;
}

.terms-section h3 {
  margin: 0 0 3px;
  color: var(--sf-ink);
  font-size: 11px;
  font-weight: 650;
}

.terms-section p {
  margin: 0 0 4px;
  text-align: justify;
}

.terms-section p:last-child {
  margin-bottom: 0;
}

.error-banner {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 12px;
  padding: 9px 11px;
  border: 1px solid var(--sf-danger-soft);
  border-radius: 10px;
  background: var(--sf-danger-soft);
  color: var(--sf-danger);
  font-size: 12px;
  line-height: 1.55;
}

.submit-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 46px;
  margin-top: 18px;
  border: 0;
  border-radius: 12px;
  background: var(--sf-ink);
  color: var(--sf-surface);
  font-family: var(--sf-font-ui);
  font-size: 13px;
  font-weight: 620;
  letter-spacing: 0.01em;
  cursor: pointer;
  box-shadow: var(--sf-shadow-sm);
  transition:
    background var(--sf-dur-1) var(--sf-ease-out),
    transform var(--sf-dur-1) var(--sf-ease-out),
    box-shadow var(--sf-dur-1) var(--sf-ease-out);
}

.submit-button svg {
  width: 17px;
  height: 17px;
}

.submit-button:hover:not(:disabled) {
  background: #37322b;
  box-shadow: var(--sf-shadow-md);
}

.submit-button:active:not(:disabled) {
  transform: translateY(1px);
}

.submit-button:disabled {
  background: var(--sf-line-strong);
  color: var(--sf-surface-2);
  box-shadow: none;
  cursor: not-allowed;
}

.loading-dot {
  width: 14px;
  height: 14px;
  border: 1.6px solid rgba(255, 253, 248, 0.35);
  border-top-color: var(--sf-surface);
  border-radius: 50%;
  animation: spin 720ms linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.cancel-button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  min-height: 42px;
  margin-top: 10px;
  border: 1px solid var(--sf-line);
  border-radius: 12px;
  background: transparent;
  color: var(--sf-ink-2);
  font-family: var(--sf-font-ui);
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: 0.01em;
  cursor: pointer;
  transition:
    background var(--sf-dur-1) var(--sf-ease-out),
    border-color var(--sf-dur-1) var(--sf-ease-out),
    color var(--sf-dur-1) var(--sf-ease-out);
}

.cancel-button svg {
  width: 15px;
  height: 15px;
}

.cancel-button:hover:not(:disabled) {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.cancel-button:focus-visible {
  outline: none;
  box-shadow: var(--sf-focus-ring);
}

.cancel-button:disabled {
  opacity: 0.55;
  cursor: default;
}

.card-links {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid var(--sf-line-soft);
}

.privacy-note {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.6;
}

.privacy-note svg {
  width: 12px;
  height: 12px;
  margin-top: 1px;
  flex: none;
}

.login-footer {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 18px 24px 22px;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  letter-spacing: 0.03em;
}

.login-footer .sf-mono {
  letter-spacing: 0;
}

.footer-dot {
  opacity: 0.55;
}

@media (max-width: 980px) {
  .login-main {
    grid-template-columns: minmax(0, 1fr);
    gap: 34px;
    max-width: 540px;
    align-content: center;
  }

  .login-points {
    display: none;
  }

  .login-lede {
    margin-top: 14px;
    font-size: 13.5px;
  }

  .login-title {
    font-size: clamp(32px, 7vw, 42px);
  }
}

@media (max-height: 760px) and (min-width: 981px) {
  .login-points {
    margin-top: 24px;
  }

  .login-points li {
    padding: 12px 2px;
  }

  .login-title {
    font-size: clamp(34px, 3.8vw, 50px);
  }
}
</style>
