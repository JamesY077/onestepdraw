/**
 * Stepframe 桌面版入口。
 *
 * 思路：把现有的本地服务直接跑在主进程里（同一份 server/local/server.mjs），
 * 窗口加载 http://127.0.0.1:<本地服务端口>。
 * 这样 /api 反代、/local/upload、素材磁盘存储和浏览器版完全一致，
 * 不需要为 App 再写一套协议。
 */
import { app, BrowserWindow, Menu, dialog, screen, shell, ipcMain } from 'electron'
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHistory } from '../server/local/workHistory.mjs'
import { verifyArtifactDigest, startUpdateInstall } from './updateInstaller.mjs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

app.setName('Stepframe')

/**
 * 音频输出走同进程服务。
 * 部分机器（尤其默认输出是 USB / 虚拟声卡时）Chromium 的分进程音频服务连不上设备：
 * AudioContext 的 currentTime 停在 0、<audio> 一直缓冲，剪辑区有音轨却听不见。
 * 改成同进程音频服务可以绕过这条失效路径，对正常机器没有副作用。
 */
const AUDIO_FEATURE = 'AudioServiceOutOfProcess'
const disabledFeatures = app.commandLine.getSwitchValue('disable-features')
if (!disabledFeatures.split(',').map((item) => item.trim()).includes(AUDIO_FEATURE)) {
  app.commandLine.appendSwitch(
    'disable-features',
    disabledFeatures ? `${disabledFeatures},${AUDIO_FEATURE}` : AUDIO_FEATURE,
  )
}

app.setAboutPanelOptions({
  applicationName: 'Stepframe',
  applicationVersion: app.getVersion(),
  copyright: '本地 AI 创作助手',
  credits: '素材与项目只保存在这台设备上',
})

/** 读取当前桌面窗口真实的 bundle id：本机 Agent 的窗口操作权限要按它授权。 */
function resolveBundleIdentifier() {
  const fallback = app.isPackaged ? 'com.stepframe.creative' : 'com.github.Electron'
  if (process.platform !== 'darwin') return fallback
  try {
    const appBundle = path.resolve(path.dirname(process.execPath), '../..')
    const plist = path.join(appBundle, 'Contents', 'Info.plist')
    if (!fs.existsSync(plist)) return fallback
    const raw = execFileSync('plutil', ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', plist], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim()
    return /^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(raw) ? raw : fallback
  } catch {
    return fallback
  }
}

/** 素材落到用户数据目录，不写进 .app 包体（升级不会丢，也不会被签名校验拦下）。 */
process.env.ONESTEP_DATA_DIR = path.join(app.getPath('userData'), 'data')
process.env.ONESTEP_APP_VERSION = app.getVersion()
process.env.ONESTEP_APP_RUNTIME = 'electron'
process.env.ONESTEP_APP_PACKAGED = app.isPackaged ? '1' : '0'
process.env.ONESTEP_APP_BUNDLE_ID = resolveBundleIdentifier()
process.env.ONESTEP_APP_WINDOW_NAME = app.isPackaged ? 'Stepframe' : 'Electron'
process.env.ONESTEP_UPLOAD_LIMIT_BYTES = process.env.ONESTEP_UPLOAD_LIMIT_BYTES || '0'

const historyDir = path.join(process.env.ONESTEP_DATA_DIR, app.isPackaged ? 'history' : 'history-dev')
process.env.STEPFRAME_HISTORY_DIR = historyDir
const history = createHistory(historyDir, () => serverHandle.url)

let mainWindow = null
let serverHandle = null
let quitting = false
let updateInstalling = false

/**
 * 固定端口。
 * 渲染进程的数据（localStorage / sessionStorage / IndexedDB）按 scheme+host+port 隔离，
 * 所以 App 必须每次都用同一个端口，否则每次启动都会像是「数据丢了」。
 * 41739 是随手挑的不常用端口，避开浏览器版默认的 5500。
 */
const APP_PORT = Number(process.env.ONESTEP_APP_PORT || 41739)

/** 记住上次的窗口位置和尺寸，重开 App 回到原来的样子。 */
const windowStateFile = () => path.join(app.getPath('userData'), 'window-state.json')

function readWindowState() {
  try {
    const saved = JSON.parse(fs.readFileSync(windowStateFile(), 'utf8'))
    if (!saved || typeof saved !== 'object') return null
    const { x, y, width, height, maximized } = saved
    if (!Number.isFinite(width) || !Number.isFinite(height)) return null
    // 屏幕被拔掉或分辨率变化时，避免窗口飞到看不见的地方。
    if (Number.isFinite(x) && Number.isFinite(y)) {
      const visible = screen.getAllDisplays().some((display) => {
        const area = display.workArea
        return x < area.x + area.width - 80 && x + width > area.x + 80 &&
          y < area.y + area.height - 40 && y + height > area.y + 40
      })
      if (!visible) return { width, height, maximized }
    }
    return { x, y, width, height, maximized }
  } catch {
    return null
  }
}

function saveWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const bounds = mainWindow.isMaximized() ? mainWindow.getNormalBounds() : mainWindow.getBounds()
  try {
    fs.writeFileSync(
      windowStateFile(),
      JSON.stringify({ ...bounds, maximized: mainWindow.isMaximized() }),
    )
  } catch {
    // 窗口状态只是便利功能，写不进去不影响使用。
  }
}

function openExternal(url) {
  if (/^https?:/i.test(url)) void shell.openExternal(url)
}

async function createWindow() {
  if (!serverHandle) {
    const { startServer } = await import('../server/local/server.mjs')
    // 端口必须固定：localStorage / IndexedDB 都按 origin 隔离，
    // 端口一变（随机端口）对话记录和项目就会「消失」。
    serverHandle = await startServer({ port: APP_PORT, open: false, quiet: true })
    console.log(`[stepframe] ${serverHandle.url}`)
    if (serverHandle.port !== APP_PORT) {
      console.warn(
        `[stepframe] 端口 ${APP_PORT} 被占用，已改用 ${serverHandle.port}；本次启动看不到历史项目与对话。`,
      )
    }
  }

  const saved = readWindowState()
  const workArea = screen.getPrimaryDisplay().workAreaSize
  mainWindow = new BrowserWindow({
    width: saved?.width ?? Math.min(1440, workArea.width - 80),
    height: saved?.height ?? Math.min(950, workArea.height - 80),
    x: saved?.x,
    y: saved?.y,
    minWidth: 1200,
    minHeight: 680,
    title: 'Stepframe BETA',
    backgroundColor: '#f8fafc',
    // 内容延伸到标题栏下，红绿灯由前端留出的顶栏区域承接。
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 22 },
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // 通过受限 IPC 访问目录选择与本机作品。
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })

  if (saved?.maximized) mainWindow.maximize()

  // 页面自己的 title 会把窗口标题改回中文项目名，这里锁成 App 名。
  mainWindow.on('page-title-updated', (event) => {
    event.preventDefault()
    mainWindow?.setTitle('Stepframe BETA')
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (URL.parse(url)?.origin === serverHandle.url) return { action: 'allow' }
    openExternal(url)
    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (URL.parse(url)?.origin === serverHandle.url) return
    event.preventDefault()
    openExternal(url)
  })

  // macOS 系统复制快捷键是 Command+C；用户习惯的 Ctrl+C 也映射为复制选中文字。
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    if (input.control && !input.meta && !input.alt && !input.shift && input.key.toLowerCase() === 'c') {
      event.preventDefault()
      mainWindow?.webContents.copy()
    }
  })

  // 页面选中文字后右键也能直接复制（对话回复、说明文档等）。
  mainWindow.webContents.on('context-menu', (_event, params) => {
    const items = []
    if (params.isEditable) {
      if (params.editFlags?.canCut) items.push({ label: '剪切', click: () => mainWindow?.webContents.cut() })
      if (params.editFlags?.canCopy) items.push({ label: '复制', click: () => mainWindow?.webContents.copy() })
      if (params.editFlags?.canPaste) items.push({ label: '粘贴', click: () => mainWindow?.webContents.paste() })
      if (items.length) items.push({ type: 'separator' })
      items.push({ label: '全选', click: () => mainWindow?.webContents.selectAll() })
    } else if (params.selectionText && params.selectionText.trim()) {
      items.push({ label: '复制', click: () => mainWindow?.webContents.copy() })
      items.push({ label: '全选', click: () => mainWindow?.webContents.selectAll() })
    } else {
      return
    }
    Menu.buildFromTemplate(items).popup({ window: mainWindow || undefined })
  })

  // 导出视频 / 导出工程走系统「另存为」，避免落到默认下载目录找不到。
  mainWindow.webContents.session.on('will-download', (event, item) => {
    const target = dialog.showSaveDialogSync(mainWindow, {
      title: '保存文件',
      defaultPath: item.getFilename(),
    })
    if (target) item.setSavePath(target)
  })

  // 记住窗口尺寸；关闭时再存一次，避免漏掉最后一次拖动。
  for (const event of ['resize', 'move', 'maximize', 'unmaximize']) {
    mainWindow.on(event, saveWindowState)
  }
  mainWindow.on('close', saveWindowState)
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  await mainWindow.loadURL(serverHandle.url)
}

function historyHandler(action) {
  return (event, ...args) => {
    const frame = event.senderFrame
    const page = frame && URL.parse(frame.url)
    if (!mainWindow || event.sender !== mainWindow.webContents || frame !== event.sender.mainFrame ||
        page?.origin !== serverHandle?.url || !/^\/(chat|edit|settings|image|video|voice|model3d|history|templates|login|skill)(\/|$)/.test(page.pathname)) {
      throw new Error('仅能从步帧工作台访问本机作品')
    }
    return action(...args)
  }
}

/** 解析要打开的本机作品目录：总目录、分类目录、日期目录或单条作品目录。 */
async function resolveHistoryFolder(target) {
  const root = path.resolve(historyDir)
  if (!target) return root
  const request = typeof target === 'string' ? { id: target } : target
  if (!request || typeof request !== 'object') throw new Error('作品目录无效')
  if (request.id !== undefined) {
    const work = (await history.list()).find((item) => item.id === request.id)
    if (!work?.dir) throw new Error('作品目录不存在')
    const folder = path.resolve(root, work.dir)
    if (!folder.startsWith(root + path.sep)) throw new Error('作品目录不存在')
    return folder
  }
  let folder = root
  if (request.source !== undefined) {
    if (typeof request.source !== 'string' || !/^(image|video|voice|model3d|agent)$/.test(request.source)) {
      throw new Error('作品目录无效')
    }
    folder = path.join(folder, request.source)
  }
  if (request.date !== undefined) {
    if (!request.source || typeof request.date !== 'string' || !/^\d{4}(?:-\d{2})?(?:-\d{2})?$/.test(request.date)) {
      throw new Error('作品目录无效')
    }
    folder = path.join(folder, ...request.date.split('-'))
  }
  if (!folder.startsWith(root)) throw new Error('作品目录无效')
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 })
  return folder
}

ipcMain.handle('stepframe:history-save', historyHandler((record) => history.save(record)))
ipcMain.handle('stepframe:history-list', historyHandler(() => history.list()))
ipcMain.handle('stepframe:history-folder', historyHandler(async (target) => {
  await fs.promises.mkdir(historyDir, { recursive: true })
  const folder = await resolveHistoryFolder(target)
  const error = await shell.openPath(folder)
  if (error) throw new Error('无法打开作品文件夹')
}))
ipcMain.handle('stepframe:history-root', historyHandler(() => historyDir))

// 应用内更新安装：只接受来自工作台页面的请求，安装包必须已通过清单签名与 SHA-256 校验。
ipcMain.handle('stepframe:update-install', async (event) => {
  const frame = event.senderFrame
  const page = frame && URL.parse(frame.url)
  if (!mainWindow || event.sender !== mainWindow.webContents || frame !== event.sender.mainFrame ||
      page?.origin !== serverHandle?.url) {
    throw new Error('仅能从步帧工作台安装更新')
  }
  if (!serverHandle?.updateService) throw new Error('更新服务尚未就绪')
  if (updateInstalling) return { ok: true, mode: 'already-started' }
  const artifact = serverHandle.updateService.downloadArtifact()
  await verifyArtifactDigest(artifact.filePath, artifact.sha256)
  const result = await startUpdateInstall({
    platform: process.platform,
    execPath: process.execPath,
    artifact,
    version: artifact.version,
    userDataDir: app.getPath('userData'),
    packaged: app.isPackaged,
  })
  if (result?.ok) {
    updateInstalling = true
    // 先让 IPC 返回给界面显示「正在安装」，再退出当前进程交给辅助安装流程。
    setTimeout(() => app.quit(), 450)
  }
  return result
})

// 工作区目录：交给系统原生面板，取消返回 null。
ipcMain.handle('stepframe:choose-directory', async (_event, options = {}) => {
  const parent = BrowserWindow.getFocusedWindow() || mainWindow
  const result = await dialog.showOpenDialog(parent || undefined, {
    title: options.title || '选择工作区目录',
    defaultPath: typeof options.defaultPath === 'string' ? options.defaultPath : undefined,
    buttonLabel: '使用此目录',
    properties: ['openDirectory', 'createDirectory'],
  })
  if (result.canceled || !result.filePaths.length) return null
  return result.filePaths[0]
})

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) {
      void createWindow()
      return
    }
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    if (process.platform === 'darwin') {
      // 开发态（electron .）默认显示 Electron 图标，这里换成步帧自己的图标。
      const dockIcon = path.join(__dirname, '../build/icon.png')
      if (app.dock && fs.existsSync(dockIcon)) {
        try {
          app.dock.setIcon(dockIcon)
        } catch {
          // 图标只是外观，写不进去不影响使用。
        }
      }
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          {
            label: 'Stepframe',
            submenu: [
              { role: 'about', label: '关于 Stepframe' },
              { type: 'separator' },
              { role: 'hide', label: '隐藏 Stepframe' },
              { role: 'hideOthers', label: '隐藏其他' },
              { role: 'unhide', label: '全部显示' },
              { type: 'separator' },
              { role: 'quit', label: '退出 Stepframe' },
            ],
          },
          {
            label: '编辑',
            submenu: [
              { role: 'undo', label: '撤销' },
              { role: 'redo', label: '重做' },
              { type: 'separator' },
              { role: 'cut', label: '剪切' },
              { role: 'copy', label: '复制' },
              { role: 'paste', label: '粘贴' },
              { role: 'selectAll', label: '全选' },
            ],
          },
          {
            label: '视图',
            submenu: [
              { role: 'reload', label: '重新载入' },
              { role: 'toggleDevTools', label: '开发者工具' },
              { type: 'separator' },
              { role: 'resetZoom', label: '实际大小' },
              { role: 'zoomIn', label: '放大' },
              { role: 'zoomOut', label: '缩小' },
              { type: 'separator' },
              { role: 'togglefullscreen', label: '全屏' },
            ],
          },
          {
            label: '窗口',
            submenu: [
              { role: 'minimize', label: '最小化' },
              { role: 'zoom', label: '缩放' },
              { role: 'close', label: '关闭窗口' },
            ],
          },
        ]),
      )
    }

    try {
      await createWindow()
    } catch (error) {
      dialog.showErrorBox('Stepframe 启动失败', String(error?.message || error))
      app.quit()
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', (event) => {
    if (history.busy) {
      event.preventDefault()
      void history.drain().then(() => app.quit())
      return
    }
    if (quitting) return
    quitting = true
    void serverHandle?.close?.()
  })
}
