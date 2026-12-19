import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { desktopHistory, historyRevision, type StoredWork, type WorkSource } from './works'

/**
 * 读取某一类本机作品历史。
 * 页面内生成完成后 archiveWork 会递增 historyRevision，从而自动刷新列表。
 */
export function useLocalHistory(source: WorkSource) {
  const works = ref<StoredWork[]>([])
  const loading = ref(false)
  const error = ref('')
  let request = 0
  let active = true

  async function refresh() {
    const desktop = desktopHistory()
    if (!desktop) {
      works.value = []
      loading.value = false
      error.value = ''
      return
    }
    const current = ++request
    loading.value = true
    try {
      const list = await desktop.listHistory()
      if (!active || current !== request) return
      works.value = list.filter((item) => item.source === source)
      error.value = ''
    } catch {
      if (active && current === request) error.value = '读取本机历史失败。'
    } finally {
      if (active && current === request) loading.value = false
    }
  }

  watch(historyRevision, () => { void refresh() })
  onMounted(() => { void refresh() })
  onBeforeUnmount(() => {
    active = false
    request++
  })

  return { works, loading, error, refresh }
}
