import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { enforceApiSessionGuard } from './utils/sessionGuard'
import { publishMotionTemplateCatalog } from './api/motion'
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
app.use(createPinia())
app.use(router)
enforceApiSessionGuard()
app.mount('#app')

// 首屏空出来后再登记模板目录；本机 CLI Agent 换风格时靠它检索模板库。
const publishTemplates = () => { void publishMotionTemplateCatalog() }
if (typeof window !== 'undefined') {
  if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(publishTemplates, { timeout: 8000 })
  else setTimeout(publishTemplates, 3000)
}
