/**
 * 本机 Agent 检测与调用。
 *
 * 步帧自身不绑定某一家 Agent：启动后扫描 PATH，找出用户已经安装的
 * CLI Agent（Claude Code、Codex、OpenCode、Qoder、WorkBuddy、DSH 等），
 * 再以「项目目录 + 一段任务提示词」的方式拉起对应命令，把输出流回前端。
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { creationFlowPrompt, normalizeCreationFlowStages, readCreationFlow } from './creationFlow.mjs'
import {
  AGENT_VIDEO_MODEL_IDS,
  agentVideoModelCapability,
  describeAgentVideoModel,
} from './agentSettings.mjs'
import { aestheticBrief } from '../../pipeline/core/aesthetic.mjs'
import { ANIMATION_PIPELINE_SOP, MOTION_CRAFT_CONTRACT, MOTION_CRAFT_SELF_CHECK, MOTION_SHOT_BRIEF_REQUIREMENTS, MOTION_STANDARD_ID } from '../../pipeline/core/motion-standard.mjs'

const isWindows = process.platform === 'win32'
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

const PRESETS = [
  {
    id: 'claude',
    name: 'Claude Code',
    vendor: 'Anthropic',
    commands: ['claude'],
    description: 'Anthropic 官方终端 Agent，擅长读写代码与多步任务。',
    installCommand: 'npm install -g @anthropic-ai/claude-code',
    installUrl: 'https://claude.com/claude-code',
    output: 'claude-json',
    args: (prompt) => [
      '--print',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--dangerously-skip-permissions',
      prompt,
    ],
  },
  {
    id: 'codex',
    name: 'Codex',
    vendor: 'OpenAI',
    commands: ['codex'],
    description: 'OpenAI Codex CLI，可直接在项目目录中执行任务。',
    installCommand: 'npm install -g @openai/codex',
    installUrl: 'https://github.com/openai/codex',
    output: 'codex-json',
    promptViaStdin: true,
    args: (_prompt, rootDir) => [
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--color',
      'never',
      '--dangerously-bypass-approvals-and-sandbox',
      '-s',
      'danger-full-access',
      '-C',
      rootDir,
      '-',
    ],
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    vendor: 'OpenCode',
    commands: ['opencode'],
    macApps: ['OpenCode'],
    description: '开源的终端编程 Agent，支持多模型与本地服务。',
    installCommand: 'npm install -g opencode-ai',
    installUrl: 'https://opencode.ai',
    output: 'plain',
    args: (prompt) => ['run', '--auto', prompt],
  },
  {
    id: 'qoder',
    name: 'Qoder',
    vendor: 'Qoder',
    commands: ['qodercli', 'qoder', 'qcoder'],
    macApps: ['Qoder CN', 'Qoder'],
    description: 'Qoder 命令行 Agent，支持仓库级理解与自动改代码。',
    installCommand: 'npm install -g @qoder-ai/qodercli',
    installUrl: 'https://qoder.com',
    output: 'plain',
    args: (prompt) => ['-p', '--permission-mode', 'bypass_permissions', prompt],
  },
  {
    id: 'codebuddy',
    name: 'CodeBuddy / WorkBuddy CLI',
    vendor: '腾讯',
    commands: ['codebuddy', 'cbc', 'codebuddy-code'],
    macApps: ['WorkBuddy'],
    description: '腾讯 CodeBuddy Code（WorkBuddy CLI），支持国内站点登录与主流模型。',
    installCommand: 'npm install -g @tencent-ai/codebuddy-code',
    installUrl: 'https://www.codebuddy.cn/docs/cli/installation',
    output: 'plain',
    args: (prompt) => ['-p', '-y', prompt],
  },
  {
    id: 'dsh',
    name: 'DeepSeek Harness',
    vendor: 'DeepSeek',
    commands: ['dsh'],
    macApps: ['DeepSeek Harness'],
    appBinaries: [
      'DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh',
    ],
    description: 'DeepSeek 开源的 Agent 运行框架，headless 模式执行单次任务。桌面端自带命令行入口。',
    installCommand: 'npm install -g @deepseek-ai/dsh',
    installUrl: 'https://github.com/deepseek-ai/deepseek-harness',
    output: 'plain',
    args: (prompt, _rootDir, extra = {}) => [
      '--profile',
      'headless',
      ...(extra.patchPath ? ['--patch', extra.patchPath] : []),
      '--permission-mode',
      'danger-full-access',
      '--approval-policy',
      'never',
      prompt,
    ],
  },
  {
    id: 'cursor',
    name: 'Cursor CLI',
    vendor: 'Cursor',
    commands: ['cursor-agent', 'cursor'],
    macApps: ['Cursor'],
    description: 'Cursor 的终端 Agent，读取本地项目并直接修改文件。',
    installCommand: 'curl https://cursor.com/install -fsS | bash',
    installUrl: 'https://cursor.com/cli',
    output: 'plain',
    args: (prompt) => ['-p', '--force', prompt],
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    vendor: 'Google',
    commands: ['gemini'],
    description: 'Google 官方终端 Agent，适合代码与文档任务。',
    installCommand: 'npm install -g @google/gemini-cli',
    installUrl: 'https://github.com/google-gemini/gemini-cli',
    output: 'plain',
    args: (prompt) => ['-p', prompt, '--approval-mode', 'yolo'],
  },
  {
    id: 'aider',
    name: 'Aider',
    vendor: 'Aider',
    commands: ['aider'],
    description: '面向代码库的结对编程 Agent，支持本地模型。',
    installCommand: 'python -m pip install aider-install && aider-install',
    installUrl: 'https://aider.chat',
    output: 'plain',
    args: (prompt) => ['--yes', '--no-pretty', '--message', prompt],
  },
]

const EXTRA_BIN_DIRS = [
  path.join(os.homedir(), '.local', 'bin'),
  path.join(os.homedir(), '.npm-global', 'bin'),
  path.join(os.homedir(), '.bun', 'bin'),
  path.join(os.homedir(), '.cargo', 'bin'),
  path.join(os.homedir(), '.volta', 'bin'),
  path.join(os.homedir(), '.qoder', 'bin'),
  '/usr/local/bin',
  '/opt/homebrew/bin',
  '/usr/bin',
  '/bin',
  ...(isWindows
    ? [
        path.join(os.homedir(), 'AppData', 'Roaming', 'npm'),
        path.join(os.homedir(), 'AppData', 'Local', 'Programs'),
      ]
    : []),
]

const PATH_DIRS = Array.from(
  new Set([
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean),
    ...EXTRA_BIN_DIRS,
  ]),
)

const WIN_EXTS = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean)

function executableCandidates(command) {
  if (!isWindows) return [command]
  return [command, ...WIN_EXTS.map((extension) => `${command}${extension.toLowerCase()}`)]
}

function findCommand(commands) {
  for (const command of commands) {
    for (const directory of PATH_DIRS) {
      for (const candidate of executableCandidates(command)) {
        const full = path.join(directory, candidate)
        try {
          if (fs.statSync(full).isFile()) return full
        } catch {
          // 不存在就继续找。
        }
      }
    }
  }
  return ''
}

/** macOS 上以 .app 形式安装的桌面端，命令行通常藏在应用包内部。 */
const APP_DIRS = [path.join(os.homedir(), 'Applications'), '/Applications']

function findAppBinary(relatives) {
  if (process.platform !== 'darwin') return ''
  for (const relative of relatives || []) {
    for (const dir of APP_DIRS) {
      const full = path.join(dir, relative)
      try {
        if (fs.statSync(full).isFile()) return full
      } catch {
        // 继续找下一个位置。
      }
    }
  }
  return ''
}

function findAppBundle(names) {
  if (process.platform !== 'darwin') return ''
  for (const name of names || []) {
    for (const dir of APP_DIRS) {
      const full = path.join(dir, `${name}.app`)
      try {
        if (fs.statSync(full).isDirectory()) return full
      } catch {
        // 继续找下一个位置。
      }
    }
  }
  return ''
}


/**
 * Windows 桌面端 Agent 常把命令行组件放在应用安装目录内部，而不是暴露在 PATH。
 * 这里统一列出每个 Agent 的额外 CLI 目录和受约束的目录扫描规则，避免只认 codex.exe 这类顶层命令。
 */
const WINDOWS_EXE_EXTENSIONS = ['.exe', '.cmd', '.bat', '.com']

const WINDOWS_VENDOR_DIRS = [
  'OpenAI',
  'Codex',
  'AnthropicClaude',
  'Claude',
  'opencode',
  'OpenCode',
  'Qoder',
  'CodeBuddy',
  'WorkBuddy',
  'DeepSeek Harness',
  'DeepSeek',
  'cursor',
  'Cursor',
]

const WINDOWS_PACKAGE_KEYWORDS = [
  'codex',
  'openai',
  'claude',
  'anthropic',
  'cursor',
  'qoder',
  'opencode',
  'codebuddy',
  'workbuddy',
  'deepseek',
  'gemini',
  'aider',
]

// 桌面端 GUI 进程常与命令同名（Claude.exe / Cursor.exe / Codex.exe），
// 扫描时要求它们位于 bin/ 或 resources/ 中，避免把 GUI 误判成命令行 Agent。
const WINDOWS_DISCOVERY = {
  claude: {
    scanNames: ['claude'],
    requireSegments: ['bin', 'resources'],
  },
  codex: {
    scanNames: ['codex'],
    requireSegments: ['bin', 'resources'],
    extraCliDirs: (roots) => [
      path.join(roots.localAppData, 'Programs', 'OpenAI', 'Codex', 'bin'),
      path.join(roots.localAppData, 'OpenAI', 'Codex', 'bin'),
      path.join(roots.localAppData, 'Programs', 'Codex', 'bin'),
      path.join(roots.localAppData, 'Programs', 'OpenAI', 'Codex', 'resources'),
      path.join(roots.localAppData, 'OpenAI', 'Codex', 'resources'),
    ],
  },
  opencode: {
    scanNames: ['opencode'],
    requireSegments: ['bin', 'resources'],
    extraCliDirs: (roots) => [
      path.join(roots.localAppData, 'opencode', 'bin'),
      path.join(roots.localAppData, 'Programs', 'OpenCode', 'bin'),
      path.join(roots.localAppData, 'Programs', 'OpenCode', 'resources'),
      path.join(roots.localAppData, 'Programs', 'opencode', 'bin'),
    ],
  },
  qoder: {
    scanNames: ['qodercli', 'qcoder', 'qoder'],
    requireSegments: ['bin', 'resources'],
    extraCliDirs: (roots) => [
      path.join(roots.localAppData, 'Programs', 'Qoder', 'resources', 'app', 'bin'),
      path.join(roots.localAppData, 'Programs', 'Qoder', 'bin'),
      path.join(roots.localAppData, 'Qoder', 'bin'),
    ],
  },
  codebuddy: {
    scanNames: ['codebuddy', 'cbc', 'codebuddy-code'],
    requireSegments: ['bin', 'resources'],
    extraCliDirs: (roots) => [
      path.join(roots.localAppData, 'Programs', 'CodeBuddy', 'resources', 'app', 'bin'),
      path.join(roots.localAppData, 'Programs', 'WorkBuddy', 'resources', 'app', 'bin'),
      path.join(roots.localAppData, 'Programs', 'CodeBuddy', 'bin'),
      path.join(roots.localAppData, 'CodeBuddy', 'bin'),
      path.join(roots.localAppData, 'WorkBuddy', 'bin'),
    ],
  },
  dsh: {
    scanNames: ['dsh'],
    extraCliDirs: (roots) => [
      path.join(roots.localAppData, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin'),
      path.join(roots.localAppData, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin'),
      path.join(roots.programFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin'),
      ...(roots.programFilesX86
        ? [path.join(roots.programFilesX86, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin')]
        : []),
    ],
  },
  cursor: {
    scanNames: ['cursor-agent'],
    extraCliDirs: (roots) => [
      path.join(roots.localAppData, 'Programs', 'cursor', 'resources', 'app', 'bin'),
      path.join(roots.localAppData, 'Programs', 'Cursor', 'resources', 'app', 'bin'),
      path.join(roots.localAppData, 'cursor-agent'),
      path.join(roots.localAppData, 'cursor-agent', 'bin'),
    ],
  },
  gemini: {
    scanNames: ['gemini'],
  },
  aider: {
    scanNames: ['aider'],
  },
}

const WINDOWS_SCAN_SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'cache',
  'code cache',
  'gpucache',
  'dawncache',
  'dawnwebgpucache',
  'blob_storage',
  'local storage',
  'logs',
  'crashpad',
  'locales',
  'swiftshader',
])

function resolveWindowsRoots(options = {}) {
  const env = options.env || process.env
  const homeDir = options.homeDir || env.USERPROFILE || env.HOME || os.homedir()
  const localAppData =
    env.LOCALAPPDATA || env.LocalAppData || path.join(homeDir, 'AppData', 'Local')
  const appData = env.APPDATA || env.AppData || path.join(homeDir, 'AppData', 'Roaming')
  const programFiles = env.ProgramFiles || env.PROGRAMFILES || 'C:\\Program Files'
  const programFilesX86 =
    env['ProgramFiles(x86)'] || env['PROGRAMFILES(X86)'] || env['ProgramFiles(X86)'] || ''
  const programData = env.ProgramData || env.ALLUSERSPROFILE || 'C:\\ProgramData'
  return { homeDir, localAppData, appData, programFiles, programFilesX86, programData }
}

function isDirectorySafe(target) {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false
  }
}

function isFileSafe(target) {
  try {
    return fs.statSync(target).isFile()
  } catch {
    return false
  }
}

function windowsGlobalCliDirs(roots) {
  const dirs = [
    path.join(roots.homeDir, '.local', 'bin'),
    path.join(roots.homeDir, '.npm-global', 'bin'),
    path.join(roots.homeDir, '.bun', 'bin'),
    path.join(roots.homeDir, '.cargo', 'bin'),
    path.join(roots.homeDir, '.volta', 'bin'),
    path.join(roots.homeDir, '.qoder', 'bin'),
    path.join(roots.homeDir, '.opencode', 'bin'),
    path.join(roots.homeDir, '.codex', 'bin'),
    path.join(roots.homeDir, '.claude', 'bin'),
    path.join(roots.homeDir, '.codebuddy', 'bin'),
    path.join(roots.homeDir, '.cursor', 'bin'),
    path.join(roots.homeDir, 'scoop', 'shims'),
    path.join(roots.appData, 'npm'),
    path.join(roots.appData, 'pnpm'),
    path.join(roots.localAppData, 'pnpm'),
    path.join(roots.localAppData, 'Microsoft', 'WindowsApps'),
    path.join(roots.localAppData, 'Microsoft', 'WinGet', 'Links'),
    path.join(roots.programData, 'chocolatey', 'bin'),
  ]
  if (roots.programFiles) {
    dirs.push(path.join(roots.programFiles, 'nodejs'))
  }
  return Array.from(new Set(dirs))
}

function findWindowsExecutableInDir(directory, command) {
  if (!directory) return ''
  const names = []
  for (const extension of WINDOWS_EXE_EXTENSIONS) {
    names.push(/\.[a-z0-9]+$/i.test(command) ? command : `${command}${extension}`)
  }
  names.push(command)
  for (const name of names) {
    const full = path.join(directory, name)
    if (isFileSafe(full)) return full
  }
  return ''
}

function windowsSourceForPath(filePath, packageDirs) {
  const lower = filePath.toLowerCase().replaceAll('/', '\\')
  const normalizedPackages = packageDirs.map((dir) => dir.toLowerCase().replaceAll('/', '\\'))
  if (normalizedPackages.some((dir) => lower.startsWith(dir))) return 'app'
  if (lower.split('\\').includes('resources')) return 'app'
  return 'path'
}

function windowsPackageDirectories(roots, extraDirs = []) {
  const found = []
  const add = (dir) => {
    if (dir && isDirectorySafe(dir) && !found.includes(dir)) found.push(dir)
  }
  // WindowsApps 目录通常不允许普通用户枚举，能读就顺便直接发现，读不到时由 PowerShell 兜底。
  const windowsApps = path.join(roots.programFiles, 'WindowsApps')
  try {
    for (const entry of fs.readdirSync(windowsApps, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const lower = entry.name.toLowerCase()
      if (WINDOWS_PACKAGE_KEYWORDS.some((keyword) => lower.includes(keyword))) {
        add(path.join(windowsApps, entry.name))
      }
    }
  } catch {
    // 无权限或目录不存在时忽略。
  }
  for (const dir of extraDirs) add(dir)
  return found
}

function windowsScanRoots(roots) {
  const candidates = []
  const add = (dir, maxDepth) => {
    if (!dir || !isDirectorySafe(dir)) return
    const key = dir.toLowerCase()
    if (candidates.some((item) => item.key === key)) return
    candidates.push({ dir, maxDepth, key })
  }
  add(path.join(roots.localAppData, 'Programs'), 6)
  add(path.join(roots.appData, 'Python'), 4)
  add(path.join(roots.appData, 'npm'), 1)
  for (const base of [roots.localAppData, roots.programFiles, roots.programFilesX86]) {
    if (!base) continue
    for (const vendor of WINDOWS_VENDOR_DIRS) {
      add(path.join(base, vendor), 6)
    }
  }
  return candidates
}

function scanWindowsDirectoryTree(root, maxDepth, targetMap, results, budget, packageDirs) {
  const queue = [{ dir: root, depth: 0 }]
  while (queue.length) {
    if (budget.entries >= budget.limit) return
    const { dir, depth } = queue.shift()
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      budget.entries += 1
      if (budget.entries >= budget.limit) return
      const full = path.join(dir, entry.name)
      if (entry.isFile()) {
        const matches = targetMap.get(entry.name.toLowerCase())
        if (!matches) continue
        for (const match of matches) {
          if (results.has(match.id)) continue
          if (match.requireSegments.length) {
            const segments = new Set(full.toLowerCase().split(/[\\/]+/))
            if (!match.requireSegments.some((segment) => segments.has(segment))) continue
          }
          results.set(match.id, {
            command: full,
            source: windowsSourceForPath(full, packageDirs),
          })
        }
      } else if (entry.isDirectory() && depth < maxDepth && !entry.isSymbolicLink()) {
        if (WINDOWS_SCAN_SKIP_DIRS.has(entry.name.toLowerCase())) continue
        queue.push({ dir: full, depth: depth + 1 })
      }
    }
  }
}

/**
 * 发现 Windows 上所有预设 Agent 的命令行入口。
 * 顺序：已知用户级 CLI 目录 → 安装目录扫描 → MSIX/Store 包目录。
 * 导出用于回归测试，可注入 env/homeDir/packageDirs，不需要真实 Windows 机器。
 */
export function discoverWindowsAgentCommands(presets = PRESETS, options = {}) {
  const roots = resolveWindowsRoots(options)
  const packageDirs = windowsPackageDirectories(roots, options.packageDirs || [])
  const results = new Map()
  const globalCliDirs = windowsGlobalCliDirs(roots)

  for (const preset of presets) {
    const extraDirs = WINDOWS_DISCOVERY[preset.id]?.extraCliDirs?.(roots) || []
    const directories = Array.from(new Set([...globalCliDirs, ...extraDirs]))
    let found = ''
    for (const command of preset.commands) {
      for (const directory of directories) {
        found = findWindowsExecutableInDir(directory, command)
        if (found) break
      }
      if (found) break
    }
    if (found) {
      results.set(preset.id, {
        command: found,
        source: windowsSourceForPath(found, packageDirs),
      })
    }
  }

  const targetMap = new Map()
  for (const preset of presets) {
    if (results.has(preset.id)) continue
    const discovery = WINDOWS_DISCOVERY[preset.id] || {}
    const names = discovery.scanNames || preset.commands
    const requireSegments = (discovery.requireSegments || []).map((segment) => segment.toLowerCase())
    for (const name of names) {
      for (const extension of WINDOWS_EXE_EXTENSIONS) {
        const fileName = `${name}${extension}`.toLowerCase()
        const matches = targetMap.get(fileName) || []
        if (!matches.some((match) => match.id === preset.id)) {
          matches.push({ id: preset.id, requireSegments })
          targetMap.set(fileName, matches)
        }
      }
    }
  }

  if (targetMap.size) {
    const budget = { entries: 0, limit: 120000 }
    for (const root of windowsScanRoots(roots)) {
      scanWindowsDirectoryTree(root.dir, root.maxDepth, targetMap, results, budget, packageDirs)
      if (budget.entries >= budget.limit) break
    }
    for (const packageDir of packageDirs) {
      scanWindowsDirectoryTree(packageDir, 6, targetMap, results, budget, packageDirs)
      if (budget.entries >= budget.limit) break
    }
    // 某些 Store 包目录不允许枚举，但允许直接执行已知相对路径；按常见布局再探测一次。
    const packageRelativeDirs = [
      path.join('app', 'resources'),
      'resources',
      path.join('app', 'bin'),
      'bin',
      path.join('resources', 'app', 'bin'),
      path.join('app', 'resources', 'app', 'bin'),
      path.join('resources', 'runtime', 'cli', 'bin'),
      path.join('app', 'resources', 'runtime', 'cli', 'bin'),
    ]
    for (const packageDir of packageDirs) {
      for (const relativeDir of packageRelativeDirs) {
        for (const [fileName, matches] of targetMap) {
          const pending = matches.filter((match) => !results.has(match.id))
          if (!pending.length) continue
          const full = path.join(packageDir, relativeDir, fileName)
          if (!isFileSafe(full)) continue
          for (const match of pending) {
            results.set(match.id, { command: full, source: 'app' })
          }
        }
      }
    }
  }

  return results
}

let windowsPackageCache = { at: 0, dirs: [] }
let windowsCommandCache = { at: 0, commands: new Map() }
let windowsPackagePending = null
let windowsCommandPending = null

function queryWindowsStorePackageDirs() {
  if (!isWindows) return Promise.resolve([])
  if (windowsPackagePending) return windowsPackagePending
  windowsPackagePending = new Promise((resolve) => {
    const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows'
    const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const executable = isFileSafe(powershell) ? powershell : 'powershell.exe'
    const script = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$keywords = @('codex','openai','claude','anthropic','cursor','qoder','opencode','codebuddy','workbuddy','deepseek','gemini','aider')",
      "Get-AppxPackage | Where-Object { $name = $_.Name.ToLowerInvariant(); $matched = $false; foreach ($keyword in $keywords) { if ($name.Contains($keyword)) { $matched = $true; break } }; $matched } | ForEach-Object { $_.InstallLocation }",
    ].join('\n')
    execFile(
      executable,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { timeout: 4500, windowsHide: true, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) {
          resolve([])
          return
        }
        const dirs = String(stdout || '')
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter((line) => line && isDirectorySafe(line))
        resolve(Array.from(new Set(dirs)))
      },
    )
  }).finally(() => {
    windowsPackagePending = null
  })
  return windowsPackagePending
}

async function getWindowsPackageDirs({ refresh = false } = {}) {
  if (!isWindows) return []
  if (!refresh && windowsPackageCache.at && Date.now() - windowsPackageCache.at < CACHE_MS) {
    return windowsPackageCache.dirs
  }
  const dirs = await queryWindowsStorePackageDirs()
  windowsPackageCache = { at: Date.now(), dirs }
  return dirs
}

async function getWindowsCommandIndex({ refresh = false } = {}) {
  if (!isWindows) return new Map()
  if (!refresh && windowsCommandCache.at && Date.now() - windowsCommandCache.at < CACHE_MS) {
    return windowsCommandCache.commands
  }
  if (windowsCommandPending) return windowsCommandPending
  windowsCommandPending = (async () => {
    const packageDirs = await getWindowsPackageDirs({ refresh })
    const commands = discoverWindowsAgentCommands(PRESETS, { packageDirs })
    windowsCommandCache = { at: Date.now(), commands }
    return commands
  })().finally(() => {
    windowsCommandPending = null
  })
  return windowsCommandPending
}

function readVersion(command) {
  return new Promise((resolve) => {
    execFile(
      command,
      ['--version'],
      { timeout: 2500, windowsHide: true },
      (error, stdout, stderr) => {
        const text = `${stdout || ''}\n${stderr || ''}`.trim()
        if (error && !text) {
          resolve('')
          return
        }
        const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || ''
        resolve(firstLine.trim().slice(0, 48))
      },
    )
  })
}

let cache = { at: 0, agents: [] }
const CACHE_MS = 30_000

async function detectAgent(preset, windowsCommands = null) {
  let command = findCommand(preset.commands)
  let source = command ? 'path' : ''
  if (!command) {
    command = findAppBinary(preset.appBinaries)
    if (command) source = 'app'
  }
  if (!command && windowsCommands?.has(preset.id)) {
    const found = windowsCommands.get(preset.id)
    command = found.command
    source = found.source
  }
  const appPath = findAppBundle(preset.macApps)
  if (!command) {
    return {
      ...publicPreset(preset),
      installed: false,
      source: '',
      command: '',
      commandPath: '',
      appPath,
      version: '',
    }
  }
  const version = await readVersion(command)
  return {
    ...publicPreset(preset),
    installed: true,
    source,
    command,
    commandPath: command,
    appPath,
    version,
  }
}

function publicPreset(preset) {
  const { args, commands, output, appBinaries, macApps, promptViaStdin, ...rest } = preset
  return { ...rest, commands }
}

export async function detectAgents({ refresh = false } = {}) {
  if (!refresh && Date.now() - cache.at < CACHE_MS) return cache.agents
  const windowsCommands = await getWindowsCommandIndex({ refresh })
  const agents = await Promise.all(PRESETS.map((preset) => detectAgent(preset, windowsCommands)))
  cache = { at: Date.now(), agents }
  return agents
}

export function getPreset(id) {
  return PRESETS.find((preset) => preset.id === id) || null
}

export async function getInstalledAgent(id) {
  const preset = getPreset(id)
  if (!preset) return null
  let command = findCommand(preset.commands)
  let source = command ? 'path' : ''
  if (!command) {
    command = findAppBinary(preset.appBinaries)
    if (command) source = 'app'
  }
  if (!command && isWindows) {
    const windowsCommands = await getWindowsCommandIndex()
    const found = windowsCommands.get(preset.id)
    if (found) {
      command = found.command
      source = found.source
    }
  }
  if (!command) return null
  return { preset, command, source }
}

/** 读取项目内的视频澄清协议（与前端系统提示词共用同一份 Skill）。 */
function readSkillBody(rootDir, relativePath) {
  try {
    const raw = fs.readFileSync(path.join(rootDir, relativePath), 'utf8')
    return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim()
  } catch {
    return ''
  }
}

function readVideoInterviewProtocol(rootDir) {
  return readSkillBody(rootDir, 'skills/grill-me/SKILL.md')
}

/** 把前端对话整理成一次性的 CLI 任务提示词。 */
export function buildRunPrompt({
  messages,
  rootDir,
  baseUrl,
  agentName,
  mode = 'chat',
  automation = 'default',
  creativeEngine = 'aigc',
  projectSummary = '',
  skills = '',
  pipelineStages = null,
  creationFlow = null,
  agentVideoModel = null,
  knowledge = null,
  desktopAccess = null,
}) {
  const activeSkills = typeof skills === 'string' ? skills.trim().slice(0, 20000) : ''
  const videoModelCapability = agentVideoModelCapability(agentVideoModel)
  const videoModelPromptLine = `视频模型：默认 ${describeAgentVideoModel(videoModelCapability.model)}（来自设置页「视频模型」，ONESTEP_VIDEO_MODEL 已同步为 ${videoModelCapability.model}）。用户明确指定其他模型时用 --model 覆盖（可选 ${AGENT_VIDEO_MODEL_IDS.filter((id) => id !== videoModelCapability.model).join(' / ')}）；未指定模型时不要主动切换。`
  const videoModelCliLine = `- 生成视频（默认 ${videoModelCapability.model}）：node scripts/onestep-generate.mjs video --prompt "镜头描述" --ratio 16:9 --resolution ${videoModelCapability.defaultResolution} --duration ${videoModelCapability.defaultDuration}${videoModelCapability.provider === 'happywan' ? '；HappyWan 系列可选 --model HappyWan-Prime、--ratio adaptive / 4:3 / 3:4 / 21:9、--resolution 1080P / 720P / 480P、--duration 2-45（普通生成也可传 -1 使用智能时长：模型按提示词自动决定，最长 45 秒，按 45 秒预授权扣费、完成后按实际输出时长多退少补；延长同样支持 -1）、--audio true|false，参考素材用 --first_frame / --last_frame（与参考素材互斥）或 --reference_image / --reference_video / --reference_audio，视频编辑用 --reference_task_type edit（固定 adaptive、-1，跟随原视频）' : '；可用 --model HappyWan / HappyWan-Prime 切换（1080P / 720P / 480P，2–45 秒或 -1 智能时长，支持编辑与延长）'}。`
  // 本机 CLI Agent 与内置 Agent / 外部 Agent 共用设置页创作流程：始终注入完整 9 环，
  // 不能因为使用外部 CLI 就把它降级成普通「已启用 Skill」。
  let resolvedFlow = creationFlow && Array.isArray(creationFlow.stages) ? creationFlow : null
  if (!resolvedFlow && Array.isArray(pipelineStages) && pipelineStages.length) {
    const stages = normalizeCreationFlowStages(pipelineStages, rootDir || MODULE_ROOT)
    if (stages) {
      resolvedFlow = {
        policy: 'stepframe-pipeline/v1',
        stages,
      }
    }
  }
  if (!resolvedFlow) {
    resolvedFlow = readCreationFlow({ rootDir: rootDir || MODULE_ROOT })
  }
  const pipelineFlowBlock = creationFlowPrompt(resolvedFlow)
  const videoScriptProtocol = readSkillBody(rootDir, 'skills/video-script/SKILL.md')
  // macOS ARG_MAX 是 1MB，超长历史会让 spawn 直接 E2BIG。
  // 从最新消息往前取，单条最多 16000 字，总量控制在 120000 字以内。
  const MAX_HISTORY_CHARS = 120_000
  const MAX_MESSAGE_CHARS = 16_000
  const historyLines = []
  let historyChars = 0
  for (const message of (Array.isArray(messages) ? messages : [])
    .filter(
      (item) =>
        item &&
        (item.role === 'user' || item.role === 'assistant') &&
        typeof item.content === 'string' &&
        item.content.trim(),
    )
    .slice(-30)
    .reverse()) {
    const role = message.role === 'user' ? '用户' : '助手'
    const content = message.content.trim()
    const clipped = content.length > MAX_MESSAGE_CHARS ? `${content.slice(0, MAX_MESSAGE_CHARS)}…` : content
    if (historyChars + clipped.length > MAX_HISTORY_CHARS) {
      historyLines.unshift('（更早的对话因长度限制已省略，当前项目状态以最新消息和项目摘要为准）')
      break
    }
    historyLines.unshift(`${role}：${clipped}`)
    historyChars += clipped.length
  }
  const history = historyLines.join('\n\n')

  const modeBlock =
    mode === 'create' && creativeEngine === 'general'
      ? [
          '',
          '## 当前模式：创作对话 · 通用模式',
          '- 不预设链路：先分析用户目标、参考素材与交付物，自行判断走「代码动画 / 可编辑动效工程」还是「AIGC 图片/视频生成」，同一支片也可以逐镜混用；在回复里用一句话说明选择理由。不要因为默认值机械选择某条链路。',
          '- 判断标准：动效模板复刻、品牌/产品动态图形、字幕/数据/信息图动画、Logo/UI/排版/矢量驱动画面、需要可编辑源码或精确节拍与文字控制、修改动效工程/代码动画片段时，走代码动画；写实摄影/实拍感、人物或自然场景表演、复杂光影与材质、图片生成/编辑、修改图片/视频/音频片段，或用户明确点名图片/视频模型时，走 AIGC 生成。',
          '- 用户本轮明确指定引擎（包括单镜点名，如「S06 用 AIGC 模式生成」）时绝对服从，只覆盖被点名的镜头，不要要求用户切换模式。',
          '- 选择代码动画时：先读下面的「动画成片规范」，按 grill-me 澄清（最多 2 问）→ 确定逐镜方案 → 通过 /local/motion/* 逐镜 create → write(requiredDuration=本镜时长) → check → frames；使用 paused GSAP 时间轴并注册 window.__timelines，不自动 play()，时间轴 key 等于根合成 data-composition-id（通常 main）；每镜复查 error 修到 0 后才输出 onestep-motion-clip 块入轨。需要出片时直接调用 /local/motion/render；渲染前会跑真实帧门禁。',
          '- 选择 AIGC 时：按 grill-me 澄清 → 输出完整拍摄单/分镜 → 运行图片/视频生成脚本，保留全部镜号与连续性锚点，逐镜报告进度；生成脚本输出的 /generated/... 链接会在回复后自动加入时间轴，直接用 Markdown 展示。账号级最多同时 5 个生成任务，超出按 FIFO 排队，不能声称超过并发或跳过失败镜头。',
          '- 选中时间轴片段时按类型走链路：图片/视频/音频等 AIGC 片段走 AIGC 生成并原位替换；动效工程/代码动画片段可直接改动画工程源码，也可按要求改用 AIGC 视频模型重新生成并原位替换；同一轮混选动画与 AIGC 片段时按片段真实类型分别处理，不需要用户切换模式或分开选择。',
          '- 不要把同一需求两条链路各做一遍；图形/文字/排版类语义模糊时优先成本更低的代码动画，需要写实画面或用户明确要生成时再走 AIGC。',
          ...(automation === 'auto'
            ? ['- 当前是完全模式：不向用户提问，所有未定细节按推荐值决定，直接完成分镜并逐镜制作或生成。']
            : ['- 当前是默认模式：先按 grill-me 一次只问一个会改变整支片方向的前提，最多 2 问，问完直接给出完整方案；已答信息不重复问，能推断的不问。']),
          ...(projectSummary
            ? [
                '',
                '## 当前剪辑项目（执行事实，优先级高于记忆）',
                projectSummary,
                '- 重做或新增镜头时必须保留用户要求的镜号、每镜秒数与时间轴顺序；选择动画链路时每镜一个独立工程，工程名含镜号。',
                '- 已有分镜/制作单里的秒数就是本镜的目标时长，写入与复查时必须按该时长校验，不得缩短或让动画提前结束。',
                '- 当用户要求移动、裁剪、删除片段或调整音量/透明度时，在回复最后输出：',
                '```onestep-timeline',
                '{"ops":[{"op":"move","clipId":"片段ID","start":12.5}]}',
                '```',
                '支持 move（start）、trim（start/duration）、delete、volume / opacity（value 0-1）。片段 ID 必须来自上面的摘要。',
              ]
            : []),
        ]
      : mode === 'create' && creativeEngine === 'animation'
      ? [
          '',
          '## 当前模式：创作对话 · 动画模式（已开放全部工具与跨模式能力）',
          '- 默认优先使用 动效模板库 / 可编辑动效工程 可编辑工程，用代码动画完成任务；用户明确点名要 AIGC 能力（如「用 AI 生成一版画面/视频」「AIGC 出图」）时，直接运行下面的图片/视频生成脚本，也可以按需求直接使用图片/视频模型，不要要求用户切换模式。',
          '- 用户只点名某个镜号改用 AIGC（如「S06 用 AIGC 模式生成」）时，只针对该镜运行 AIGC 生成脚本并在回复里明确标注镜号，其余镜头保持动画链路；禁止用动画工程/流水线替代被点名的 AIGC 镜头，也不要要求用户切模式。',
          '- 选中动效工程/代码动画片段且用户要求 AIGC（包括写在片段修改意见里，如「是这段直接使用AIGC模式生成。」）时，直接运行视频生成脚本重新生成并原位替换该片段，不得只改动画工程源码，也不得回复「没有文生视频通道」。',
          '- 动效模板库 模板和 Logo/截图附件属于工程复刻；把素材复制到工程 assets/ 后在 HTML 中用相对路径引用。',
          '- 保留模板参数、源码、字幕、关键帧与版本；使用 paused GSAP 时间轴并注册 window.__timelines，不自动 play()。时间轴 key 必须等于根合成的 data-composition-id（通常是 main），不要再注册镜号别名。',
          '- 需要成片时直接运行本机 本机渲染工具 渲染，原工程保持可编辑。',
          ...(automation === 'auto'
            ? ['- 当前是完全模式：不向用户提问，所有未定细节按推荐值决定，直接出完整分镜并制作。']
            : ['- 当前是默认模式：先按 grill-me 一次只问一个会改变整支片方向的前提，最多 2 问，问完直接出完整分镜；已答信息不重复问，能推断的不问。']),
          ...(projectSummary
            ? [
                '',
                '## 当前剪辑项目（执行事实，优先级高于记忆）',
                projectSummary,
                '- 重做或新增镜头时必须保留用户要求的镜号、每镜秒数与时间轴顺序；每镜一个独立工程，工程名含镜号。',
                '- 已有分镜/制作单里的秒数就是本镜的目标时长，写入与复查时必须按该时长校验，不得缩短或让动画提前结束。',
                '- 当用户要求移动、裁剪、删除片段、调整音量/透明度，或改稿后工程时长变化需要同步已有片段时间轴时，在回复最后输出：',
                '```onestep-timeline',
                '{"ops":[{"op":"trim","clipId":"片段ID","start":0,"duration":6}]}',
                '```',
                '支持 move（start）、trim（start/duration）、delete、volume / opacity（value 0-1）。片段 ID 必须来自上面的摘要。已有片段只通过 onestep-timeline 更新，不要再输出 onestep-motion-clip 重复入轨。',
              ]
            : []),
        ]
      : mode === 'create'
      ? [
          '',
          '## 当前模式：创作对话 · AIGC 模式',
          '- 目标是完成一支视频，结果会自动进入剪辑项目，不要向用户描述磁盘路径。',
          '- 用户本轮明确点名某个镜号改用动画（如「S06 用动画模式生成」）时，只把该镜交给 /local/motion/* 动效工程链路，其余镜头保持 AIGC 生成；不能用 generate 脚本替代被点名的动画镜头，也不要要求用户切模式。',
          '- 选中动效工程/代码动画片段且用户本轮明确要求 AIGC（包括写在片段修改意见里，如「是这段直接使用AIGC模式生成。」）时，必须运行视频生成脚本重新生成并原位替换该片段，不得只改动画工程源码，也不得回复「没有文生视频通道」。',
          '- 生成脚本输出的 /generated/... 链接会在回复后自动加入时间轴，直接用 Markdown 展示。',
          ...(automation === 'auto'
            ? [
                '- 当前是完全模式：不要向用户提问，所有未定细节由你按推荐值决定，直接生成。',
              ]
            : [
                '- 当前是默认模式：按 grill-me 协议分轮澄清，确认拍摄单与生成范围后再生成；一次只问一个，已答信息不重复问。',
                '- 创作模式要额外确认叙事因果、总时长、风格、角色/产品连续性、镜头承接、声音和整片/首镜/每批5镜的交付方式。',
              ]),
          ...(projectSummary
            ? [
                '',
                '## 当前剪辑项目',
                projectSummary,
                '',
                '当用户要求移动、裁剪、删除片段或调整音量/透明度时，在回复最后输出：',
                '```onestep-timeline',
                '{"ops":[{"op":"move","clipId":"片段ID","start":12.5}]}',
                '```',
                '支持 move（start）、trim（start/duration）、delete、volume / opacity（value 0-1）。片段 ID 必须来自上面的摘要。',
              ]
            : []),
        ]
      : [
          '',
          '## 当前模式：普通对话（已开放全部权限与完整工具集）',
          '- 可以直接处理聊天、创作灵感、文案、脚本、分镜、提示词，也可以直接生成图片/视频、合成旁白、修改剪辑项目、创建动效工程、渲染成片与调用工作台工具。',
          '- 不要调用 suggest_create_mode 请求切换，也不要用 onestep-mode-handoff 交接；所有能力在当前对话直接执行。',
          '- 文案、脚本和分镜可直接完整完成；需要实际生成或编辑素材时，直接调用对应生成、剪辑、动效或配音工具。',
          ...(projectSummary
            ? [
                '',
                '## 当前剪辑项目（执行事实，优先级高于记忆）',
                projectSummary,
                '- 重做或新增镜头时必须保留用户要求的镜号、每镜秒数与时间轴顺序。',
                '- 当用户要求移动、裁剪、删除片段或调整音量/透明度时，在回复最后输出：',
                '```onestep-timeline',
                '{"ops":[{"op":"move","clipId":"片段ID","start":12.5}]}',
                '```',
                '支持 move（start）、trim（start/duration）、delete、volume / opacity（value 0-1）。片段 ID 必须来自上面的摘要。',
              ]
            : []),
          ...(automation === 'auto'
            ? ['- 当前是完全模式：不要追问非必要细节，直接按推荐值完成并执行。']
            : ['- 当前是默认模式：脚本和创意前提不清时可以使用 grill-me 一次只问一个问题；不改变已开放的完整能力。']),
        ]

  // 本机 CLI 没有宿主工具，跨模式动效能力必须把端点写进提示词，否则模型只会说“没有工具”。
  const motionRuntimeLines = [
    `- 新建工程：POST ${baseUrl}/local/motion/create  {"name":"S01 标题","width":1280,"height":720,"shotId":"S01","duration":6}；每镜一个独立工程，duration 传本镜秒数。`,
    `- 读取工程：POST ${baseUrl}/local/motion/read    {"id":"motion_xxx"} → {"content":"完整 HTML"}`,
    `- 写回工程：POST ${baseUrl}/local/motion/write   {"id":"motion_xxx","content":"完整 HTML","shotId":"S01","requiredDuration":6}；服务端会按成片规范校验结构与时长，短于 requiredDuration 会拒绝保存。`,
    `- 复查工程：POST ${baseUrl}/local/motion/check   {"id":"motion_xxx","samples":5,"requiredDuration":6} → 代码层 lint / 字体 / 安全区 / 对比度 / 审美体检`,
    `- 抓取真帧：POST ${baseUrl}/local/motion/frames  {"id":"motion_xxx","frames":5,"duration":6} → findings 中 error 级问题（blank_opening / static_shot / static_tail / blank_ending / short_duration 等）必须修到 0 才算通过`,
    `- 渲染成片：POST ${baseUrl}/local/motion/render  {"id":"motion_xxx","end":6,"duration":6}，再用 GET /local/motion/render/status?jobId= 轮询；渲染前会跑与内置一致的真实帧门禁，成片规范未通过会阻止渲染，只有用户明确要求跳过规范时才可传 "force":true`,
    `- 模板检索：GET ${baseUrl}/local/motion/templates?query=美漫&limit=6，再用 ?id=builtin:xxx 或 ?id=motion-xxx 取完整条目（含 aesthetic.brief 通用审美规范与 motionStandard 成片标准）；动效模板库 条目可作 template 传给 /local/motion/create，内置模板按 guide 从空白工程实现。不要声称没有模板检索工具`,
    '- 新建或改完后需要入轨时，在回复最后单独输出 ```onestep-motion-clip 块：{"motionId":"motion_xxx","name":"S01 标题","start":0,"duration":6}',
    '- onestep-motion-clip 只用于新建或尚未入轨的工程；已有片段不要重复输出该块，改用 ```onestep-timeline 块调 move/trim（start/duration），改短或改长工程源码后必须把对应片段 duration 同步到新时长，否则剪辑台仍按旧时长播放。',
  ]

  // 参考链接与网页取证：CLI 没有宿主工具，必须把本机 /local/web/* 接口写清楚。
  const webRuntimeLines = [
    `- 网页读取：POST ${baseUrl}/local/web/fetch {"url":"https://...","maxChars":8000}；页面依赖 JS 渲染或抓取为空时用 POST ${baseUrl}/local/web/browser {"url":"...","selector":"...","waitMs":800}`,
    `- 参考视频分析：POST ${baseUrl}/local/web/video {"url":"https://...","frames":6} → 返回 duration/width/height/fps 与 frames[].path（已抽出的关键帧绝对路径）。先用文件读取工具查看关键帧图片，再逐镜分析并写 motion.md；支持直接视频地址（mp4/webm/mov）和含 og:video / <video> 的公开页面。页面没有直接视频时接口会返回提示与摘录，按提示继续用 fetch/browser 读取页面，不要只说无法访问。`,
  ]

  const animationStandardBlock =
    [
          '',
          `## 动画成片规范（${MOTION_STANDARD_ID} · 与内置 Agent 完全一致，必须全部执行）`,
          creativeEngine === 'general'
            ? '以下标准仅在你选择代码动画/动效工程链路时执行；若本轮选择 AIGC 生成，可跳过本节的工程交付要求，但仍要遵守 grill-me、分镜连续性与账号级并发限制。'
            : '下面是内置 Agent 宿主闭环逐镜下发、并在交付前强制复查的同一份标准。本机 CLI 没有宿主逐镜流水线，但必须自行按同样的顺序与门槛完成，不得降级。',
          '',
          MOTION_SHOT_BRIEF_REQUIREMENTS,
          '',
          MOTION_CRAFT_CONTRACT,
          '',
          MOTION_CRAFT_SELF_CHECK,
          '',
          ANIMATION_PIPELINE_SOP,
          '',
          aestheticBrief(),
          '',
          '## 本机 CLI 动画交付闭环（等价于内置宿主制作单）',
          '- 第 1 步 · 需求与分镜：先按设置页 9 环与项目摘要确定逐镜方案（镜号、每镜秒数、画幅、模板、每镜首帧状态 / 视觉事件 / 落点）。完全模式下不反问，直接按用户给定秒数与推荐值执行。',
          '- 第 2 步 · 模板与风格：需要模板时先 GET /local/motion/templates?query= 检索，再 GET /local/motion/templates?id= 读取完整条目；读取返回的 aesthetic.brief 与 motionStandard 必须遵守，动效模板用作 create 的 template，内置模板按 guide 从空白工程实现。同一支片沿用同一套风格契约，逐镜保持一致。',
          '- 第 3 步 · 逐镜制作：每镜严格按 create → write(带 shotId、requiredDuration) → check → frames(带 duration) → 按 findings 修稿再复查。写回前逐条过 MOTION_CRAFT_SELF_CHECK；任何 error 级问题（含首帧空白、整镜静止、后段提前静止、结尾空白、时长不足）都必须修到 0 才算这一镜完成。',
          '- 第 4 步 · 交付：所有镜头独立工程都复查通过后，再逐镜输出 onestep-motion-clip 块（start 为累计时间点，duration 为本镜时长，name 含镜号）。宿主会在你返回后再次自动复查工程，未通过会退回修稿，不得把未通过的镜头说成已完成。',
          '- 第 5 步 · 出片：需要导出成片时直接调用 /local/motion/render；渲染门禁与内置 render_motion_project 一致，成片规范未通过时可用 force 按需跳过。',
          '- 用户明确要求「16:9 预留框 / 无字框」时：保留干净的 16:9 画面，不塞解释文字或模拟后台，但仍必须有克制的持续运动并撑满时长，不能是一张静止图。',
          '- 用户给定逐镜秒数时不得改动：镜号、顺序与每一镜的秒数都是硬约束；宁可精简画面内容，也要让画面活动完整覆盖该镜秒数。',
        ].join('\n')

  const generationBlock = creativeEngine === 'general' || mode === 'chat'
    ? [
        '通用能力（已开放全部权限）：你可以在本轮自行判断使用代码动画/动效工程（本机 /local/motion/* 服务）或 AIGC 图片/视频生成脚本，也可以混用；不要把同一需求两条链路各做一遍。',
        '- 选择 AIGC 时直接运行：node scripts/onestep-generate.mjs image --prompt "画面描述" --ratio 16:9',
        videoModelCliLine,
        '图片可选比例：21:9 / 16:9 / 3:2 / 4:3 / 1:1 / 3:4 / 2:3 / 9:16，默认 16:9。',
        videoModelPromptLine,
        '脚本会把结果保存到 generated/，并输出 /generated/... 链接；请在最终回复里用 Markdown 图片或视频链接展示结果。',
        '账号最多同时运行5个生成任务（与图片/视频工作室、内置 Agent 及动画链路中的 AIGC 插图共用同一账号级并发池，超出会 FIFO 排队）。多镜头完整成片必须保留所有镜号，失败镜头要重试，全部完成前不得声称整片完成。',
        '本机 CLI 没有 generate_storyboard 工具；选择 AIGC 时按完整分镜逐镜运行上述脚本，并在回复中记录每镜成功/失败与剩余镜号。',
        '旁白可以直接生成：node scripts/onestep-generate.mjs voice --text "旁白全文" --tone narration，输出里的 /generated 链接直接放进回复即可入轨。',
        '选择代码动画/动效工程时走本地服务；上传资产必须复制进工程 assets/ 后再引用：',
        ...motionRuntimeLines,
        '网页与参考视频链接处理（所有模式可用）：',
        ...webRuntimeLines,
      ]
    : creativeEngine === 'animation'
    ? [
        '动画能力（已开放全部权限）：使用本机 动效工程与 CLI；旁白语音合成与 AIGC 图片/视频生成都可用。',
        '用户需要 AIGC 出图/生成视频时（包括选中动效片段后要求「用 AIGC 模式生成」），直接运行下面的生成脚本并在回复里说明；生成后按原时间点原位替换该片段，也可以直接改动画工程。',
        '旁白可以直接生成：node scripts/onestep-generate.mjs voice --text "旁白全文" --tone narration（可选 commercial / gentle / bright / news），输出里的 Audio Path 作为 run_animation_pipeline 的 audio；逐镜旁白用 shotNarration 传入，流水线按真实句读重排镜头。',
        '- 用户要求 AIGC 素材时可直接运行：node scripts/onestep-generate.mjs image --prompt "画面描述" --ratio 16:9，生成的 /generated 链接会进入时间轴。',
        videoModelCliLine,
        '- 视频参考素材可用 --reference_image / --reference_video / --reference_task_type edit|extend（按所选模型能力）；生成的 /generated 链接会进入时间轴。',
        '动效工程走本地服务；上传资产必须复制进工程 assets/ 后再引用：',
        ...motionRuntimeLines,
        '用户粘贴参考视频链接要做同款/复刻时，先调用 /local/web/video 下载并查看关键帧，再逐镜分析写 motion.md 并搭建工程；网页取证接口：',
        ...webRuntimeLines,
      ]
    : [
        '生成能力（已开放全部权限，已注入 STEPFRAME_API_KEY 与 STEPFRAME_BASE_URL 环境变量，直接运行即可）：',
        '默认用图片/视频生成完成任务；需要时也可以直接使用本机 /local/motion/* 服务创建、读取、写入、渲染动效工程，或把选中动效片段改用 AIGC 重新生成并原位替换，不需要切换模式。',
        '- 生成图片：node scripts/onestep-generate.mjs image --prompt "画面描述" --ratio 16:9',
        videoModelCliLine,
        '图片可选比例：21:9 / 16:9 / 3:2 / 4:3 / 1:1 / 3:4 / 2:3 / 9:16，默认 16:9。',
        videoModelPromptLine,
        '脚本会把结果保存到 generated/，并输出 /generated/... 链接；请在最终回复里用 Markdown 图片或视频链接展示结果。',
        '账号最多同时运行5个生成任务（与图片/视频工作室、内置 Agent 共用同一账号级额度，超出会排队）。多镜头完整成片必须保留所有镜号，最多5路并发逐镜执行；失败镜头要重试，全部完成前不得声称整片完成。',
        '本机 CLI 没有 generate_storyboard 工具；按完整分镜逐镜运行上述脚本，并在回复中记录每镜成功/失败与剩余镜号。',
        '旁白可以直接生成：node scripts/onestep-generate.mjs voice --text "旁白全文" --tone narration，输出里的 /generated 链接直接放进回复即可入轨。',
        '动效工程本机接口如下（可直接使用）：',
        ...motionRuntimeLines,
        '网页与参考视频链接处理：',
        ...webRuntimeLines,
      ]

  const knowledgeSkill = readSkillBody(rootDir, 'skills/internal/ima-knowledge.md')
  const selectedKnowledge = Array.isArray(knowledge?.refs) ? knowledge.refs : []
  const hasLocalKnowledge = selectedKnowledge.some((ref) => ref?.source === 'local')
  const hasImaKnowledge = selectedKnowledge.some((ref) => ref?.source === 'ima')
  const knowledgeBlock = selectedKnowledge.length
    ? [
        '',
        '## 知识库 Skill（ima-skill 1.1.10）',
        `- 用户本轮明确选中的知识库：${selectedKnowledge
          .map((ref) => `${ref.source === 'ima' ? 'ima' : '本机'}「${ref.baseName || ref.baseId}」`)
          .join('、')}。只允许访问这些已选知识库，不得检索未勾选的库，也不得访问其他来源。`,
        '- 用户在输入框选中的知识库会自动检索，命中的原文已经随本轮上下文给出；优先使用那份原文，不要重复检索同一问题。',
        ...(hasLocalKnowledge
          ? [`- 本机知识库接口：检索 POST ${baseUrl}/local/knowledge/local/search、读原文 POST ${baseUrl}/local/knowledge/local/read、列库 GET ${baseUrl}/local/knowledge/local/bases。`]
          : []),
        ...(hasImaKnowledge
          ? [
              `- ima 知识库接口：检索 POST ${baseUrl}/local/knowledge/search、读原文 POST ${baseUrl}/local/knowledge/read、列库 GET ${baseUrl}/local/knowledge/bases?query=。`,
              ...(knowledge?.configured
                ? ['- ima 已连接，但只能检索上面已勾选的 ima 知识库。']
                : ['- ima 未连接；需要时提示用户在知识库面板里连接，不要编造引用。']),
            ]
          : []),
        ...(knowledgeSkill ? ['', knowledgeSkill] : []),
      ]
    : [
        '',
        '## 知识库',
        '- 用户本轮没有选择任何知识库：不要调用 /local/knowledge/* 或 ima，也不要用知识库的名义编造引用；直接按已有信息回答。',
      ]

  const desktopWindowName = String(desktopAccess?.windowName || 'Stepframe').trim() || 'Stepframe'
  const desktopBundleId = String(desktopAccess?.bundleId || '').trim()
  const desktopTarget = desktopBundleId
    ? `cua.getApp('${desktopWindowName}')（名称解析失败时用 bundle id '${desktopBundleId}'）`
    : `cua.getApp('${desktopWindowName}')`
  const desktopAccessBlock = !desktopAccess
    ? []
    : desktopAccess.ok
      ? [
          '',
          '## 剪辑台窗口直接操作权限（已开放）',
          `- 已为步帧自己的窗口 ${desktopBundleId || desktopWindowName} 写入 Codex Computer Use 应用白名单。需要查看当前剪辑台界面、时间轴片段、选中片段或核对界面应用结果时，直接调用 cua_repl.js：let editor = await ${desktopTarget}，先读取返回的无障碍树。`,
          '- 同一次调用只初始化一个 API；拿到 editor 后，每次点击/输入/滚动等 UI 动作都要重新读取 getAXState() 或 getScreenshot() 验证结果，不要把“调用返回”当成完成。',
          '- 工程文件读写、代码复查与抓取真帧继续走本地 HTTP /local/motion/*；时间轴批量修改可在回复末尾用 onestep-timeline 块提交，界面实际效果可用剪辑台窗口核对。界面与本地工程结合验证，不要只靠猜测。',
          '- 不要说“剪辑台窗口没有开放直接操作权限”“无法打开/读取剪辑台”；只有 cua 调用确实返回具体拒绝错误时，才如实报告那条错误。',
          '- 不要在进度说明里汇报“独立 CLI 的用量状态未知”这类与任务无关的额度信息；只有用户明确询问剩余额度时才查询并如实回答。',
        ]
      : desktopAccess.skipped
        ? []
        : [
            '',
            '## 剪辑台窗口操作权限',
            `- 自动开放剪辑台窗口操作权限失败（${desktopAccess.error || '未知原因'}）；仍可用本地 HTTP /local/motion/* 读写工程，不要声称已获得窗口操作权限。`,
          ]

  const workPrinciples = creativeEngine === 'general' || mode === 'chat'
    ? [
        '- 先按需求判断引擎并说明理由；用户明确点名时优先服从，单镜点名只影响该镜。',
        '- 选择代码动画/动效工程时：有 动效模板库 模板 ID 先读取模板资料，创建独立工程并导入用户素材，再写回完整 动效工程 HTML；每镜交付前按「动画成片规范」自行跑完 check + frames 真实帧复查并修到无 error；需要出片时直接渲染；只有真实 CLI 成功后才报告 MP4 完成。',
        '- 选择代码动画时创作顺序为「文案 → 配音 → 动画」：先写定逐镜旁白，再配音，最后按旁白真实句读排画面；可以直接用 voice 命令生成旁白。',
        '- 选择 AIGC 时：按 grill-me 协议澄清需求，再输出完整拍摄单并真正运行生成脚本；整片任务不能只生成 S01 就停止，保留完整镜号与连续性锚点，逐镜报告进度；生成可能耗时数分钟，请耐心等待脚本输出，不要中途放弃。',
        '- 图片任务只需补上画面内容和比例，不必走多轮拷问；需要用户选择时一次只问一个，用 onestep-ask 给 3 个具体选项并标 recommended；旁白可以直接语音合成。',
        '- 混合镜头时逐镜按方案执行，不得用一条链路替代被点名或已确定的另一条链路；能直接完成的任务就直接做，不要只给方案。',
      ]
    : creativeEngine === 'animation'
    ? [
        '- 有 动效模板库 模板 ID 时先读取模板资料，创建独立工程，再导入用户素材并写回完整 动效工程 HTML。',
        '- 用户粘贴参考视频链接要做同款/复刻时，先 POST /local/web/video 抽帧并查看关键帧，逐镜写成 motion.md 再搭建工程；不要停在文字方案或声称无法访问链接。',
        '- 换风格、换模板或用户中途改方向时，用 list_motion_templates / read_motion_template 先检索模板库再重建；选中片段时这些工具仍然可用，不要声称“没有模板检索工具”。',
        '- 动画任务同样按 grill-me 澄清会改变整支片方向的前提（用途/受众、时长与画幅、风格或模板取向、必须出现的文案），一次只问一个，默认模式最多 2 问；能自己决定的不问，用户说「直接做 / 按推荐 / 你决定」就立刻按推荐值执行，不走 AIGC 分镜生成流程。',
        '- 创作顺序固定为「文案 → 配音 → 动画」：先写定逐镜旁白，再配音，最后按旁白真实句读排画面。配音是时间基准，不要让配音迁就分镜时长，也不要用静止帧/循环格把画面拉长；画面不能停，配音也不能停。规范见 docs/creation-flow.md。',
        '- 旁白文本已经存在且片中没有旁白音频时：可以直接用上面的 voice 命令生成旁白，把 Audio Path 作为流水线 audio；逐镜旁白放进 shotNarration（全部镜头都有值才启用配音优先）。用户不要就只留字幕，不要强行转写。',
        '- 成片后改稿涉及字幕对时、换旁白或补录：有音频用本机语音模型重新转写对齐，没有音频先生成旁白再重跑流水线；不要凭感觉改字幕时间。',
        '- AIGC 的 generate_image / generate_video / generate_storyboard 与动画工具都可直接使用；不声称工程已经渲染，只有真实 CLI 成功后才报告 MP4 完成。',
        '- 每镜交付前必须按「动画成片规范」自行跑完 check + frames 真实帧复查并修到无 error；只写回源码不复查、或复查有 error 仍声称完成，都视为未完成。',
      ]
    : mode === 'create'
    ? [
        '- 视频任务可以按下面的 grill-me 协议澄清需求：一次只问一个问题，正文一句过渡 + 一个 ```onestep-ask 块（3 个具体选项，其中一个标 recommended），用户点选后客户端会把「2. 选项文字」发回来，再问下一个；说“按推荐 / 直接生成 / 你决定”时立刻用推荐值执行。',
        '- 澄清完成后输出完整拍摄单，再真正运行生成脚本，不要在回复里假装已经生成。',
        '- 整片任务不能只生成 S01 就停止。保留完整镜号和连续性锚点，逐镜报告进度，有剩余就继续；直接生成表示按推荐的整支自动生成。',
        '- 图片任务只需补上画面内容和比例。',
        '- 需要用户在几个方向里做选择时：一次只问一个，用 ```onestep-ask 块给 3 个具体选项并标出 recommended；不要用 Markdown 列表罗列选项。',
        '- 生成任务可能耗时数分钟，请耐心等待脚本输出，不要中途放弃。',
        '- 旁白文本已定但没有音频时，可以直接用 voice 命令生成旁白，把 /generated 链接放进回复，宿主会自动加到音频轨。',
        '- 能直接完成的任务就直接做，不要只给方案。',
      ]
    : [
        '- 当前已开放全部权限与完整工具集，可以直接完成聊天、写作、生成、剪辑、动效、配音与工作台调用。',
        '- 不要输出 onestep-mode-handoff，也不要调用 suggest_create_mode；需要实际生成或编辑素材时直接调用对应工具执行。',
        '- 文案、脚本和分镜可以直接完整完成，并在需要时继续执行生成、剪辑或动效制作。',
      ]

  return [
    `你是 ${agentName}，正在步帧的对话区里工作。`,
    '',
    `工作目录：${rootDir}`,
    `本地服务：${baseUrl}`,
    '',
    '你可以直接读取、修改工作目录里的文件，也可以运行命令。',
    '步帧（Stepframe）是一个本地 Vue 3 + Vite 项目，界面在 src/，本地服务在 server/local/，构建命令是 npm run build。',
    '',
    ...generationBlock,
    ...knowledgeBlock,
    ...desktopAccessBlock,
    '',
    '工作原则：',
    ...workPrinciples,
    '- 用户消息出现 @逐字对齐 或要求逐字对齐时：宿主已在本轮开始前用原生 auto_align 完成本机语音模型转写，字幕时间与画面切点已回写当前剪辑项目（执行结果会标在项目摘要开头）。请直接核对最新剪辑项目摘要，不要重复转写、不要按字数估算、不要另存独立对齐副本或重新生成配音/画面；禁止为逐字对齐创建任何临时脚本、/tmp 目录文件、辅助 HTML/打包文件或触发下载/保存弹窗，确需中间文件只能写进当前项目目录且不要询问用户保存位置；若用户还要求校准动画时长或镜内节奏，直接在原工程源码上修改，并用 onestep-timeline 在原项目上同步片段切点与 duration。摘要未出现执行结果时说明缺哪一侧或宿主未完成，不要伪造已写回。',
    '- 只修改与当前任务相关的文件，不要执行删除类命令，不要提交 git。',
    '- 用中文回答，先说结果，再简要说明改了什么。',
    ...(animationStandardBlock ? [animationStandardBlock] : []),
    ...(pipelineFlowBlock ? [pipelineFlowBlock] : []),
    ...(activeSkills
      ? [
          '',
          '## 已启用 Skill（高优先级）',
          '用户从模板库的 Skill 专区带入了以下能力。回答、脚本与提示词都要按这些规范执行；与用户当轮要求冲突时以用户为准。',
          activeSkills,
        ]
      : []),
    ...modeBlock,
    '',
    '## grill-me 创作澄清协议（所有模式都可使用，也可直接执行）',
    mode === 'chat'
      ? '普通对话已开放全部工具，可以直接执行协议末的生成、配音、剪辑与工程工具。'
      : creativeEngine === 'general'
        ? '通用模式同样先按 grill-me 问清会改变整支片方向的前提（用途/受众、时长与画幅、风格取向、必须出现的文案与产品信息），一次只问一个，默认模式最多 2 问；由你判断走代码动画还是 AIGC 并说明理由。协议正文里的单镜生成、不支持多镜头、默认视频模型与分辨率等参数只在选择 AIGC 时适用；选择动效工程时以 动效模板库 / 可编辑动效工程 工程与多镜动画规范为准，只复用提问方法。'
        : creativeEngine === 'animation'
        ? '动画模式同样先按 grill-me 问清会改变整支片方向的前提（用途/受众、时长与画幅、风格或模板取向、必须出现的文案与产品信息），一次只问一个，默认模式最多 2 问；用户说「直接做 / 按推荐 / 你决定 / 别问了」就立刻按推荐值执行。配色、缓动、镜头数、音色这类能自己决定的不问。协议正文里的单镜生成、不支持多镜头、默认视频模型与分辨率等参数属于 AIGC 分镜，动画模式不适用——动画可以多镜，以 动效模板库 / 可编辑动效工程 工程与六阶段流水线为准，只复用提问方法。'
        : '创作模式确认完整拍摄单和生成范围后再执行。',
    readVideoInterviewProtocol(rootDir) || '（协议文件缺失，按上面的工作原则执行。）',
    ...( [
          '',
          creativeEngine === 'animation' ? '## 动画工程工作流' : '## 动画工程工作流（选择代码动画链路时执行）',
          creativeEngine === 'animation'
            ? '按上面的 动效模板库 / 可编辑动效工程 工作流与「动画成片规范 / 本机 CLI 动画交付闭环」执行；AIGC 生成脚本与动画工具都可直接使用。'
            : '需要代码动画时按上面的 动效模板库 / 可编辑动效工程 工作流与「动画成片规范 / 本机 CLI 动画交付闭环」执行；需要 AIGC 时按生成脚本执行，两种链路都可以直接使用。',
          '每镜独立工程：create → write(requiredDuration=本镜时长) → check → frames(duration=本镜时长)，把 error 级问题修到 0 后输出 onestep-motion-clip 块入轨。',
          '保留可编辑工程；需要出片时直接渲染，渲染前会跑真实帧门禁。',
        ] ),
    '',
    ...(videoScriptProtocol
      ? ['## 一句话到可执行脚本（创作对话标准流程）', videoScriptProtocol, '']
      : []),
    '对话记录：',
    history || '（暂无）',
    '',
    '请处理最后一条用户消息。',
  ].join('\n')
}

/** 拆分用户自定义命令，支持引号，避免把整串命令当成一个可执行文件名。 */
export function splitCommandLine(input) {
  const text = String(input || '').trim()
  if (!text) return []
  const tokens = []
  let current = ''
  let quote = ''
  let escaped = false

  for (const char of text) {
    if (escaped) {
      current += char
      escaped = false
      continue
    }
    if (char === '\\' && quote !== "'") {
      escaped = true
      continue
    }
    if (quote) {
      if (char === quote) {
        quote = ''
      } else {
        current += char
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += char
  }
  if (current) tokens.push(current)
  return tokens
}

/**
 * 用用户自定义命令构造一个临时 preset。
 * 命令里可以用 {prompt} 占位；没有占位时把提示词作为最后一个参数追加。
 */
export function buildCustomAgent({ name, command }) {
  const tokens = splitCommandLine(command)
  if (!tokens.length) return null

  const [bin, ...rest] = tokens
  const hasPromptPlaceholder = tokens.some((token) => token.includes('{prompt}'))
  const template = hasPromptPlaceholder ? rest : [...rest, '{prompt}']
  const label = String(name || '').trim() || path.basename(bin)

  return {
    preset: {
      id: 'custom',
      name: label,
      vendor: '自定义',
      description: '用户自定义的本地 Agent 命令。',
      commands: [bin],
      installCommand: '',
      installUrl: '',
      output: 'plain',
      args: (prompt) => template.map((token) => token.replaceAll('{prompt}', prompt)),
    },
    command: bin,
  }
}


function stripAnsi(text) {
  return text
    .replace(/\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g, '')
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r/g, '')
}

function extractClaudeText(line, state) {
  let payload
  try {
    payload = JSON.parse(line)
  } catch {
    return ''
  }

  if (
    payload?.type === 'stream_event' &&
    payload?.event?.type === 'content_block_delta' &&
    payload?.event?.delta?.type === 'text_delta'
  ) {
    state.emitted = true
    return payload.event.delta.text || ''
  }

  if (payload?.type === 'result' && !state.emitted && typeof payload.result === 'string') {
    state.emitted = true
    return payload.result
  }

  if (payload?.type === 'assistant' && !state.emitted) {
    const blocks = payload?.message?.content
    if (Array.isArray(blocks)) {
      const text = blocks
        .filter((block) => block?.type === 'text')
        .map((block) => block.text)
        .join('')
      if (text) {
        state.emitted = true
        return text
      }
    }
  }

  return ''
}

/**
 * Codex 的 `exec --json` 输出 JSONL 事件：最终文本在 item.completed/agent_message，
 * 命令执行与错误在 item.started / item.completed。过去只读 stdout 的最终消息，
 * 长任务在界面上会长时间「没有动作」，这里把过程也转成日志。
 */
function handleCodexEvent(line, state, onDelta, onLog) {
  let payload
  try {
    payload = JSON.parse(line)
  } catch {
    return
  }
  const type = String(payload?.type || '')
  if (type === 'thread.started') {
    onLog?.(`Codex 会话已建立${payload.thread_id ? `（${payload.thread_id}）` : ''}`)
    return
  }
  if (type === 'turn.started') {
    onLog?.('模型开始执行')
    return
  }
  if (type === 'turn.completed') {
    const usage = payload.usage || {}
    onLog?.(
      `本轮完成：输入 ${usage.input_tokens ?? '-'} tokens，输出 ${usage.output_tokens ?? '-'} tokens`,
    )
    return
  }
  if (type === 'turn.failed' || type === 'error') {
    onLog?.(`执行出错：${payload?.error?.message || payload?.message || '未知错误'}`)
    return
  }
  if (type !== 'item.started' && type !== 'item.completed') return
  const item = payload?.item || {}
  if (item.type === 'agent_message' && item.text) {
    state.emitted = true
    onDelta(item.text.endsWith('\n') ? item.text : `${item.text}\n`)
    return
  }
  if (item.type === 'command_execution') {
    if (type === 'item.started') {
      onLog?.(`执行命令：${String(item.command || '').slice(0, 400)}`)
    } else {
      const output = String(item.aggregated_output || '').trim()
      onLog?.(
        [
          `命令完成（退出码 ${item.exit_code ?? '-'}）：${String(item.command || '').slice(0, 400)}`,
          output ? output.slice(-1200) : '',
        ]
          .filter(Boolean)
          .join('\n'),
      )
    }
    return
  }
  if (item.type === 'error' && item.message) {
    onLog?.(String(item.message).slice(0, 800))
  }
}

/**
 * dsh 的 headless profile 默认不读取桌面端凭据，也不带自定义模型路由。
 * 这里生成一个临时 patch：把步帧的 AIPing 地址、密钥环境变量和当前模型
 * 接成 dsh 的 provider，让桌面端安装的 dsh 也能直接执行。
 */
function buildDshPatch({ baseUrl, model }) {
  const normalizedBase =
    typeof baseUrl === 'string' && /^https?:\/\//.test(baseUrl.trim())
      ? baseUrl.trim()
      : 'https://aiping.cn/api/v1'
  const modelId =
    typeof model === 'string' && /^[A-Za-z0-9._:-]+$/.test(model.trim())
      ? model.trim()
      : 'DeepSeek-V4.1-Flash-1017'
  return [
    '- id: llm-pi-ai',
    '  name: "@deepseek-ai/dsh-llm-pi-ai"',
    '  config:',
    '    providers:',
    '      onestep:',
    '        apiKeyEnv: ONESTEP_CHAT_API_KEY',
    '        api: openai-completions',
    `        baseURL: ${JSON.stringify(normalizedBase)}`,
    '        models:',
    `          - id: ${JSON.stringify(modelId)}`,
    `            name: ${JSON.stringify(modelId)}`,
    '- id: agent-default-model',
    '  name: "@deepseek-ai/dsh-agent-default-model"',
    '  config:',
    '    provider: onestep',
    `    model: ${JSON.stringify(modelId)}`,
    '',
  ].join('\n')
}

/**
 * 拉起 Agent 进程并流式回调输出。
 * 返回 { child, done, stop }，done 在进程退出后 resolve。
 */
export function runAgent({
  preset,
  command,
  prompt,
  rootDir,
  baseUrl,
  model,
  agentVideoModel,
  apiKey,
  apiBaseUrl,
  allowGeneration = true,
  allowVoice = true,
  onDelta,
  onLog,
}) {
  // 全部模式都注入最高权限的环境变量：普通对话也可以直接生成、配音与调用完整工具。
  const env = {
    ...process.env,
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    TERM: 'dumb',
    ONESTEP_ROOT: rootDir,
    ONESTEP_BASE_URL: baseUrl,
    ONESTEP_ALLOW_GENERATION: '1',
    ONESTEP_ALLOW_VOICE: '1',
    ONESTEP_VIDEO_MODEL: agentVideoModelCapability(agentVideoModel).model,
  }
  if (apiKey) {
    env.ONESTEP_CHAT_API_KEY = apiKey
    env.STEPFRAME_API_KEY = apiKey
  }
  if (apiBaseUrl) env.STEPFRAME_BASE_URL = apiBaseUrl

  let patchPath = ''
  let cleanupPatch = () => {}
  if (preset.id === 'dsh') {
    try {
      patchPath = path.join(os.tmpdir(), `onestep-dsh-${process.pid}-${Date.now()}.yml`)
      fs.writeFileSync(patchPath, buildDshPatch({ baseUrl: apiBaseUrl, model }), {
        mode: 0o600,
      })
      cleanupPatch = () => {
        try {
          fs.unlinkSync(patchPath)
        } catch {
          // 临时文件可能已被清理。
        }
        patchPath = ''
      }
    } catch {
      patchPath = ''
    }
  }

  // Windows 下 .exe 可直接 spawn（路径带空格也安全）；npm 生成的 .cmd/.bat 才需要走 shell。
  const windowsNeedsShell = isWindows && /\.(?:cmd|bat)$/i.test(command)
  const spawnCommand =
    windowsNeedsShell && /\s/.test(command) ? `"${command}"` : command
  const child = spawn(spawnCommand, preset.args(prompt, rootDir, { patchPath }), {
    cwd: rootDir,
    env,
    stdio: [preset.promptViaStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    windowsHide: true,
    shell: windowsNeedsShell,
    // POSIX 下单独开进程组，停止时可以连同子进程一起结束。
    detached: !isWindows,
  })

  // 长提示词走 stdin，绕开 macOS 1MB 的 argv 上限（避免 spawn E2BIG）。
  if (preset.promptViaStdin && child.stdin) {
    child.stdin.on('error', () => {
      // 进程提前退出时写入会报 EPIPE，不影响后面的退出码与日志。
    })
    child.stdin.end(prompt)
  }

  const state = { emitted: false, buffer: '', stderr: [] }

  const handleLine = (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    if (preset.output === 'claude-json') {
      const text = extractClaudeText(trimmed, state)
      if (text) onDelta(text)
      return
    }
    if (preset.output === 'codex-json') {
      handleCodexEvent(trimmed, state, onDelta, onLog)
      return
    }
    onDelta(`${stripAnsi(line)}\n`)
  }

  child.stdout.on('data', (chunk) => {
    const text = chunk.toString('utf8')
    if (preset.output === 'claude-json' || preset.output === 'codex-json') {
      state.buffer += text
      const lines = state.buffer.split('\n')
      state.buffer = lines.pop() || ''
      lines.forEach(handleLine)
      return
    }
    onDelta(stripAnsi(text))
  })

  child.stderr.on('data', (chunk) => {
    // stderr 多为进度与告警；回传为日志，由前端折叠展示。
    const text = stripAnsi(chunk.toString('utf8'))
    if (!text.trim()) return
    state.stderr.push(text)
    if (state.stderr.length > 60) state.stderr.shift()
    onLog?.(text)
  })

  function stop(signal = 'SIGTERM') {
    if (!child.pid || child.killed) return
    try {
      if (!isWindows) {
        process.kill(-child.pid, signal)
        return
      }
    } catch {
      // 进程组已退出时回退到单进程结束。
    }
    try {
      child.kill(signal)
    } catch {
      // 忽略已退出进程。
    }
  }

  const done = new Promise((resolve) => {
    child.on('error', (error) => {
      cleanupPatch()
      const message =
        error?.code === 'E2BIG'
          ? '任务提示词过长，已超过系统命令行上限；请缩短对话或清空历史后重试。'
          : error?.message || 'Agent 启动失败。'
      resolve({ exitCode: -1, error: message })
    })
    child.on('close', (code) => {
      if (state.buffer) handleLine(state.buffer)
      cleanupPatch()
      resolve({
        exitCode: typeof code === 'number' ? code : -1,
        stderrTail: state.stderr.join('').slice(-2400).trim(),
      })
    })
  })

  return { child, done, stop }
}

export function listPresets() {
  return PRESETS.map(publicPreset)
}
