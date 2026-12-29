import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { enforceApiSessionGuard } from './utils/sessionGuard'
import { publishMotionTemplateCatalog } from './api/motion'
import { refreshMotionTemplateCatalog } from './features/template/motionTemplateRuntime'
import { usePipelineStore } from './stores/pipelineStore'
import { useSettingsStore } from './stores/settingsStore'
import '@fontsource-variable/inter'
import '@fontsource/instrument-serif/latin-400.css'
import '@fontsource/instrument-serif/latin-400-italic.css'
import '@fontsource-variable/jetbrains-mono'
import './assets/styles/tokens.css'
import './assets/styles/global.css'
import './assets/styles/studio.css'
import './assets/styles/redesign.css'
import './assets/styles/desktop.css'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)
// 创作流程的逐环 Skill 选择要在任何创作对话发送前就绪，并同步给外部 Agent 入口。
const pipelineStore = usePipelineStore(pinia)
pipelineStore.loadFromStorage()
void pipelineStore.syncToServer()
// 对话默认视频模型：先恢复本机设置，再同步给本机 CLI / 外部 Agent 入口。
const settingsStore = useSettingsStore(pinia)
settingsStore.loadFromStorage()
void settingsStore.syncAgentVideoModelToServer()
enforceApiSessionGuard()
app.mount('#app')

// 首屏空出来后再登记模板目录；本机 CLI Agent 换风格时靠它检索模板库。
const publishTemplates = () => { void refreshMotionTemplateCatalog({ force: true }).then(() => publishMotionTemplateCatalog()) }
if (typeof window !== 'undefined') {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(publishTemplates, { timeout: 8000 })
  else setTimeout(publishTemplates, 3000)
}
