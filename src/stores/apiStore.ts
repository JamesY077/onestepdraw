import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import {
  clearApiBaseUrl,
  clearApiKey,
  getApiBaseUrlInputValue,
  getApiKey,
  hasActiveApiSession,
  markApiSessionReady,
  clearApiSessionReady,
  getStoredTermsConsent,
  saveApiAuth,
  type ApiTermsConsent,
} from '@/api/config'
import { testConnectionWithDetail } from '@/api/stepframe'
import { restartApiSessionGuard, stopApiSessionGuard } from '@/utils/sessionGuard'
import { useSettingsStore } from '@/stores/settingsStore'

export const useApiStore = defineStore('api', () => {
  const apiKey = ref<string | null>(getApiKey())
  const apiBaseUrl = ref(getApiBaseUrlInputValue())
  const isConnected = ref(hasActiveApiSession())
  const isTesting = ref(false)
  const connectionError = ref('')

  const hasApiKey = computed(() => !!apiKey.value)
  const hasApiConfig = computed(() => !!apiKey.value && !!apiBaseUrl.value)

  async function testAndSave(
    key: string,
    baseUrl = apiBaseUrl.value,
    consent?: ApiTermsConsent,
  ): Promise<boolean> {
    isTesting.value = true
    connectionError.value = ''
    const trimmedKey = key.trim()
    const trimmedBaseUrl = baseUrl.trim()
    try {
      const result = await testConnectionWithDetail(trimmedKey, trimmedBaseUrl)
      if (result.ok) {
        // 登录页传入本次勾选结果；设置页更新 Key 时沿用本机已记录的同意状态。
        const stored = getStoredTermsConsent()
        const termsConsent: ApiTermsConsent = consent
          ? {
              termsAccepted: consent.termsAccepted === true,
              termsVersion: consent.termsVersion || stored.termsVersion || undefined,
              termsAcceptedAtEpochMs: consent.termsAcceptedAtEpochMs,
            }
          : stored
        saveApiAuth(trimmedKey, trimmedBaseUrl, termsConsent)
        apiKey.value = trimmedKey
        apiBaseUrl.value = getApiBaseUrlInputValue()
        markApiSessionReady()
        restartApiSessionGuard()
        isConnected.value = true
        useSettingsStore().resetSeedanceVideoModelForNewSession()
        return true
      } else {
        connectionError.value = result.message || '连接验证失败，请检查 API Key 或网络后重试。'
        return false
      }
    } catch (error: any) {
      connectionError.value = error?.message || '连接验证失败，请检查 API Key 或网络后重试。'
      return false
    } finally {
      isTesting.value = false
    }
  }

  async function updateBaseUrl(baseUrl: string): Promise<boolean> {
    if (!apiKey.value) {
      connectionError.value = '请先填写 API Key。'
      return false
    }

    return testAndSave(apiKey.value, baseUrl)
  }

  function clear() {
    clearApiKey()
    clearApiBaseUrl()
    clearApiSessionReady()
    stopApiSessionGuard()
    useSettingsStore().resetSeedanceVideoModelForNewSession()
    apiKey.value = null
    apiBaseUrl.value = getApiBaseUrlInputValue()
    isConnected.value = false
    connectionError.value = ''
  }

  return { apiKey, apiBaseUrl, isConnected, isTesting, connectionError, hasApiKey, hasApiConfig, testAndSave, updateBaseUrl, clear }
})
