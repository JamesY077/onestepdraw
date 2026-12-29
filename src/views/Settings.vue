<template>
  <div class="studio-page settings-page">
    <AppTopNav />

    <div class="settings-shell">
      <header class="settings-header">
        <button class="back-btn" type="button" @click="router.back()">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M14.5 6 8.5 12l6 6" />
          </svg>
          返回
        </button>

        <div class="header-title">
          <TextReveal
            tag="h1"
            text="设置"
            :delay="20"
            :duration="0.38"
            effect="rise"
            trigger="load"
          />
          <p>全部配置只保存在这台设备上，不会上传到任何服务器。</p>
        </div>

        <span :class="['status-pill', apiStore.isConnected ? 'ok' : 'idle']">
          <i aria-hidden="true" />
          {{ apiStore.isConnected ? '已登录' : '未登录' }}
        </span>
      </header>

      <div class="settings-body">
        <aside class="settings-nav" aria-label="设置分区">
          <div v-for="group in navGroups" :key="group.label" class="nav-group">
            <span class="nav-group-label">{{ group.label }}</span>
            <button
              v-for="item in group.items"
              :key="item.id"
              type="button"
              :class="['nav-item', { active: activeSection === item.id }]"
              @click="scrollToSection(item.id)"
            >
              {{ item.label }}
            </button>
          </div>
          <div class="nav-foot">
            <span>步帧</span>
            <span class="nav-foot__version">{{ versionLabel }} <BetaBadge /></span>
          </div>
        </aside>

        <main class="settings-main">
          <!-- 账号与连接 -->
          <section id="account" class="panel">
            <div class="panel-head">
              <h2>账号</h2>
              <p>账号就是 API Key。密钥只存放在{{ SESSION_SCOPE }}，不会写入工程或素材目录。</p>
            </div>

            <div class="detail-list">
              <div class="detail-row">
                <span class="detail-label">账号</span>
                <span class="detail-value mono">{{ maskedKeyText }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">登录状态</span>
                <span :class="['tag', apiStore.isConnected ? 'ok' : 'idle']">
                  {{ apiStore.isConnected ? '已登录' : '未登录' }}
                </span>
              </div>
              <div class="detail-row">
                <span class="detail-label">登录周期</span>
                <span class="detail-value">本自然周内有效，每周一 00:00 重新验证</span>
              </div>
            </div>

            <div class="panel-actions">
              <button class="btn ghost" type="button" @click="openEditConfig">
                {{ apiStore.apiKey ? '更换 API Key' : '登录账号' }}
              </button>
              <button class="btn solid" type="button" :disabled="testing || !apiStore.apiKey" @click="handleTest">
                {{ testing ? '正在测试…' : '测试连接' }}
              </button>
            </div>

            <p v-if="testStatus" :class="['notice', testStatusType]">{{ testStatus }}</p>
          </section>

          <!-- 软件更新 -->
          <section id="updates" class="panel">
            <div class="panel-head panel-head-row">
              <div>
                <h2>软件更新</h2>
                <p>发现新版本后会在后台自动下载并校验安装包，下载完成后提示是否安装；更新公告会在安装前和升级后首次启动时展示。</p>
              </div>
              <button
                class="btn ghost"
                type="button"
                :disabled="updateStore.checking"
                @click="updateStore.check(true)"
              >
                {{ updateStore.checking ? '检查中…' : '检查更新' }}
              </button>
            </div>

            <div class="detail-list">
              <div class="detail-row">
                <span class="detail-label">当前版本</span>
                <span class="detail-value">{{ versionLabel }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">更新状态</span>
                <span :class="['tag', updateTag.tone]">{{ updateTag.text }}</span>
              </div>
              <div v-if="checkedAtText" class="detail-row">
                <span class="detail-label">上次检查</span>
                <span class="detail-value">{{ checkedAtText }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">安装包</span>
                <span class="detail-value">{{ archLabel }}</span>
              </div>
            </div>

            <div v-if="updateStore.latest" class="update-latest">
              <div class="update-latest__head">
                <strong>最新版本 v{{ updateStore.latest.version }}</strong>
                <span v-if="updateStore.available" class="tag ok">可更新</span>
                <span v-else class="tag">已安装为最新</span>
              </div>
              <p class="update-latest__section">更新公告</p>
              <ul v-if="updateStore.latest.notes.length" class="update-latest__notes">
                <li v-for="(note, index) in updateStore.latest.notes" :key="index">{{ note }}</li>
              </ul>
              <p v-else class="update-latest__empty">这个版本主要是稳定性与细节改进。</p>
              <div v-if="updateStore.download && updateStore.available" class="update-download">
                <div class="update-download__row">
                  <span>{{ updateDownloadLabel }}</span>
                  <span v-if="updateStore.download.status === 'downloading'">{{ updateProgress }}%</span>
                </div>
                <div v-if="updateStore.download.status === 'downloading'" class="update-progress">
                  <span :style="{ width: `${updateProgress}%` }" />
                </div>
                <p v-if="updateStore.download.status === 'error'" class="update-download__error">
                  {{ updateStore.download.error || '下载失败' }}
                </p>
              </div>
              <p v-if="updateStore.state?.blocked" class="notice error">
                该版本需要 macOS {{ updateStore.latest.minSystemVersion }} 或更高；这台电脑是 macOS
                {{ updateStore.state?.systemVersion }}。
              </p>
              <p v-if="updateStore.installError" class="notice error">{{ updateStore.installError }}</p>
              <div v-if="updateStore.available" class="panel-actions">
                <button
                  v-if="updateDownloadStatus === 'ready'"
                  class="btn solid"
                  type="button"
                  :disabled="updateStore.installing || !!updateStore.state?.blocked"
                  @click="updateStore.install()"
                >
                  {{ updateStore.installing ? '正在安装并重启…' : '立即安装' }}
                </button>
                <button
                  v-else-if="updateDownloadStatus === 'downloading'"
                  class="btn solid"
                  type="button"
                  disabled
                >
                  下载中 {{ updateProgress }}%
                </button>
                <button
                  v-else-if="updateDownloadStatus === 'error'"
                  class="btn solid"
                  type="button"
                  :disabled="!!updateStore.state?.blocked"
                  @click="updateStore.downloadNow(true)"
                >
                  重试下载
                </button>
                <button
                  v-else
                  class="btn solid"
                  type="button"
                  :disabled="!updateStore.downloadUrl || !!updateStore.state?.blocked"
                  @click="updateStore.downloadNow(false)"
                >
                  下载更新
                </button>
                <button class="btn ghost" type="button" @click="updateStore.skip()">
                  跳过此版本
                </button>
              </div>
            </div>

            <div v-if="updateStore.state?.skipped?.length" class="update-skipped">
              <span class="update-skipped__label">已跳过的版本</span>
              <span v-for="version in updateStore.state.skipped" :key="version" class="update-skipped__item">
                v{{ version }}
                <button class="btn ghost update-skipped__restore" type="button" @click="restoreUpdate(version)">
                  恢复提示
                </button>
              </span>
            </div>

            <p v-if="updateStore.error" class="notice error">{{ updateStore.error }}</p>
            <p v-else-if="!updateStore.feedConfigured" class="notice">
              还没有配置更新地址。发布时把它填成下载站目录即可开始检查。
            </p>
            <p v-else-if="!updateStore.state?.published" class="notice">
              更新目录里还没有发布版本，当前按本地版本使用即可。
            </p>

            <div class="switch-row">
              <div class="switch-copy">
                <strong>启动时自动检查</strong>
                <p>每 6 小时最多检查一次；只读取版本清单，不上传任何使用数据。</p>
              </div>
              <button
                class="toggle-switch"
                :class="{ on: updateStore.state?.autoCheck }"
                type="button"
                role="switch"
                :aria-checked="!!updateStore.state?.autoCheck"
                aria-label="自动检查更新开关"
                @click="toggleAutoCheck"
              >
                <span class="toggle-knob" aria-hidden="true" />
              </button>
            </div>

          </section>

          <!-- 关于 -->
          <section id="about" class="panel">
            <div class="panel-head">
              <h2>关于与数据</h2>
              <p>版本信息，以及清除本机数据的入口。</p>
            </div>

            <div class="detail-list">
              <div class="detail-row">
                <span class="detail-label">版本</span>
                <span class="detail-value version-value">{{ versionLabel }} <BetaBadge /></span>
              </div>
              <div class="detail-row">
                <span class="detail-label">阶段</span>
                <span class="detail-value">测试版（BETA），功能与模型随时调整</span>
              </div>
              <div v-if="desktopHistory()" class="detail-row detail-row--history">
                <span class="detail-label">生成历史</span>
                <div class="history-entry">
                  <p class="history-entry-desc">图片、视频、配音与 3D 作品自动保存在本机，按「类型 / 年 / 月 / 日」分目录归档，刷新或重启后仍可回看。</p>
                  <p v-if="historyRootPath" class="history-entry-path" :title="historyRootPath">{{ historyRootPath }}</p>
                  <div class="history-entry-actions">
                    <RouterLink class="history-entry-link" to="/history">打开生成历史 →</RouterLink>
                    <button class="history-entry-btn" type="button" @click="openHistoryDirectory">打开储存目录</button>
                  </div>
                </div>
              </div>
            </div>

            <div class="danger-block">
              <div>
                <strong>退出登录并清除本地会话</strong>
                <p>会移除{{ STORAGE_SCOPE }}的 API 配置与对话记录，不影响已生成的文件。</p>
              </div>
              <button class="btn danger" type="button" @click="handleClear">清除并退出</button>
            </div>
          </section>

          <!-- Skill 安装 -->
          <section id="agent-skill" class="panel">
            <div class="panel-head panel-head-row">
              <div>
                <h2>Skill 安装</h2>
                <p>
                  把步帧安装成其他 Agent（Claude Code、Codex、Cursor、dsh 等）的 Skill 或 MCP 工具。
                  对方写脚本、做策划或剪辑时，可以直接调用步帧出片、配音、检索模板与动效工程。
                </p>
              </div>
              <button
                class="btn ghost"
                type="button"
                :disabled="agentSkillLoading"
                @click="loadAgentSkill"
              >
                {{ agentSkillLoading ? '读取中…' : '刷新' }}
              </button>
            </div>

            <p v-if="agentSkillError" class="notice error">{{ agentSkillError }}</p>
            <template v-else-if="agentSkill">
              <div class="engine-summary agent-skill-summary">
                <div class="engine-current">
                  <span
                    class="engine-status-dot"
                    :class="{ local: !agentSkill.hasToken }"
                    aria-hidden="true"
                  />
                  <div class="engine-current-copy">
                    <strong>{{ agentSkill.title }} · {{ agentSkill.filename }}</strong>
                    <small>接口 {{ agentSkill.baseUrl }}/local/v1 · Token 文件已就绪</small>
                  </div>
                </div>
                <span :class="['tag', agentSkill.hasToken ? 'ok' : 'idle']">
                  {{ agentSkill.hasToken ? '可调用' : '缺少 Token' }}
                </span>
              </div>

              <div class="agent-skill-actions">
                <button class="btn solid" type="button" @click="copyAgentSkill('skill')">
                  {{ copiedAgentSkill === 'skill' ? '已复制 Skill' : '复制 Skill' }}
                </button>
                <button class="btn ghost" type="button" @click="downloadAgentSkill">
                  下载 SKILL.md
                </button>
                <button class="btn ghost" type="button" @click="copyAgentSkill('install')">
                  {{ copiedAgentSkill === 'install' ? '已复制安装指令' : '复制给 Agent 自行安装' }}
                </button>
                <button class="btn ghost" type="button" @click="copyAgentSkill('mcp')">
                  {{ copiedAgentSkill === 'mcp' ? '已复制 MCP 配置' : '复制 MCP 配置' }}
                </button>
              </div>
              <p
                v-if="agentSkillNotice"
                :class="['notice', agentSkillNoticeError ? 'error' : 'success']"
              >
                {{ agentSkillNotice }}
              </p>

              <div class="agent-skill-steps">
                <div class="agent-skill-step">
                  <span>1</span>
                  <div>
                    <strong>拿到 Skill</strong>
                    <p>
                      点「复制 Skill」或「下载 SKILL.md」；文件内已包含本机服务地址、鉴权方式、CLI 与 MCP 用法。
                    </p>
                  </div>
                </div>
                <div class="agent-skill-step">
                  <span>2</span>
                  <div>
                    <strong>装进其他 Agent</strong>
                    <p>
                      点「复制给 Agent 自行安装」并粘贴到对方对话里，它会把 Skill 写入自己的 Skills 目录；
                      也可以手动放到 <code>skills/stepframe/SKILL.md</code>。
                    </p>
                  </div>
                </div>
                <div class="agent-skill-step">
                  <span>3</span>
                  <div>
                    <strong>直接调用步帧</strong>
                    <p>
                      对方就会按 Skill 调用 <code>/local/v1</code> 出片、查模板与动效工程；支持 MCP 的客户端还可以用下方配置注册工具。
                    </p>
                  </div>
                </div>
              </div>

              <details class="advanced-block">
                <summary>Skill 预览（SKILL.md）</summary>
                <pre class="agent-skill-pre">{{ agentSkill.markdown }}</pre>
              </details>

              <details class="advanced-block">
                <summary>MCP 配置（可选）</summary>
                <pre class="agent-skill-pre">{{ agentSkill.mcpConfigText }}</pre>
                <p class="field-hint agent-skill-hint">
                  把配置加入支持 MCP 的客户端（如 <code>.mcp.json</code>）。需要平台合成旁白时，在
                  <code>env</code> 里补 <code>STEPFRAME_API_KEY</code>。
                </p>
              </details>

              <details class="advanced-block">
                <summary>本机路径与常见安装位置</summary>
                <div class="agent-skill-paths">
                  <div class="agent-skill-path-row">
                    <span>CLI 脚本</span>
                    <code>{{ agentSkill.paths.cliScript }}</code>
                  </div>
                  <div class="agent-skill-path-row">
                    <span>MCP 脚本</span>
                    <code>{{ agentSkill.paths.mcpScript }}</code>
                  </div>
                  <div class="agent-skill-path-row">
                    <span>Token 文件</span>
                    <code>{{ agentSkill.paths.tokenFile }}</code>
                  </div>
                  <div v-for="target in agentSkill.targets" :key="target.id" class="agent-skill-path-row">
                    <span>{{ target.label }}</span>
                    <code>{{ target.path }}</code>
                  </div>
                </div>
              </details>

              <p class="field-hint agent-skill-safety">
                Token 只保存在本机，Skill 文件里不会写入真实 Token；复制或分享 Skill 时不会带出凭据。
                请勿把 Token 文件内容发给外部服务。
              </p>
            </template>
            <p v-else class="notice">正在读取本机 Skill 信息…</p>
          </section>

          <!-- 本机 Agent -->
          <section id="agents" class="panel">
            <div class="panel-head panel-head-row">
              <div>
                <h2>本机 Agent</h2>
                <p>
                  步帧启动后会自动扫描这台电脑上已安装的 CLI Agent。选中后，对话会交给它执行，
                  可以直接读写项目、生成图片和视频。
                </p>
              </div>
              <button
                class="btn ghost"
                type="button"
                :disabled="localAgentStore.isScanning"
                @click="scanAgents"
              >
                {{ localAgentStore.isScanning ? '扫描中…' : '重新扫描' }}
              </button>
            </div>

            <div class="engine-summary">
              <div class="engine-current">
                <span
                  class="engine-status-dot"
                  :class="{ local: localAgentStore.isLocalEngine }"
                  aria-hidden="true"
                />
                <div class="engine-current-copy">
                  <strong>当前：{{ localAgentStore.selectedLabel }}</strong>
                  <small>{{ localAgentStore.selectedHint || '内置模型，无需安装任何 CLI' }}</small>
                </div>
              </div>
              <span class="tag ok">已安装 {{ localAgentStore.installedCount }} 个</span>
            </div>

            <p v-if="localAgentStore.status === 'error'" class="notice error">
              {{ localAgentStore.error }}
            </p>
            <p v-else-if="localAgentStore.isScanning" class="notice">
              正在扫描 PATH、常见安装目录与桌面应用内置命令行…
            </p>

            <div v-if="localAgentStore.installedAgents.length" class="engine-list">
              <div
                v-for="agent in localAgentStore.installedAgents"
                :key="agent.id"
                class="engine-row"
                :class="{ selected: localAgentStore.selectedId === agent.id }"
              >
                <div class="engine-row-main">
                  <strong>
                    {{ agent.name }}
                    <span class="engine-vendor">{{ agent.vendor }}</span>
                    <span v-if="agent.source === 'app'" class="source-tag">桌面应用内置</span>
                  </strong>
                  <span class="engine-meta">{{ agent.version || '版本未知' }}</span>
                  <span v-if="agent.commandPath" class="engine-path mono">{{ agent.commandPath }}</span>
                </div>
                <button
                  class="btn tiny"
                  type="button"
                  :disabled="localAgentStore.selectedId === agent.id"
                  @click="selectEngine(agent.id)"
                >
                  {{ localAgentStore.selectedId === agent.id ? '使用中' : '使用这个' }}
                </button>
              </div>
            </div>
            <p v-else-if="!localAgentStore.isScanning" class="engine-empty-note">
              还没有检测到已安装的 Agent。可以从下方安装一个，或填写自定义命令。
            </p>

            <div class="engine-row builtin-row">
              <div class="engine-row-main">
                <strong>{{ BUILTIN_AGENT_NAME }} <span class="engine-vendor">项目内置</span></strong>
                <span class="engine-meta">使用账号模型，不依赖本机 CLI</span>
              </div>
              <button
                class="btn tiny"
                type="button"
                :disabled="!localAgentStore.isLocalEngine"
                @click="selectEngine('builtin')"
              >
                {{ localAgentStore.isLocalEngine ? '切回内置' : '使用中' }}
              </button>
            </div>

            <details v-if="localAgentStore.missingAgents.length" class="advanced-block">
              <summary>安装更多 Agent（{{ localAgentStore.missingAgents.length }}）</summary>
              <div class="install-list">
                <div v-for="agent in localAgentStore.missingAgents" :key="agent.id" class="install-row">
                  <div class="install-copy">
                    <strong>{{ agent.name }} <span class="engine-vendor">{{ agent.vendor }}</span></strong>
                    <code class="install-command">{{ agent.installCommand }}</code>
                    <p v-if="agent.installHint" class="field-hint">{{ agent.installHint }}</p>
                    <p v-if="agent.appPath" class="field-hint">
                      检测到桌面端 {{ agent.appPath.split('/').pop()?.replace('.app', '') }}，
                      但桌面端没有提供命令行入口，步帧暂时无法调用它。
                    </p>
                  </div>
                  <div class="install-actions">
                    <button class="btn tiny" type="button" @click="copyInstall(agent)">
                      {{ copiedInstallId === agent.id ? '已复制' : '复制命令' }}
                    </button>
                    <a
                      v-if="agent.installUrl"
                      class="text-link"
                      :href="agent.installUrl"
                      target="_blank"
                      rel="noopener"
                    >
                      官网 ↗
                    </a>
                  </div>
                </div>
              </div>
            </details>

            <details class="advanced-block custom-block">
              <summary>其他 Agent（自定义命令，高级）</summary>
              <p class="field-hint">
                如果上面的列表里没有你要的 Agent，而它又提供了命令行工具，可以在这里接入。
                填一条能在终端直接运行的命令即可，不需要写脚本。
              </p>

              <div class="custom-agent-grid">
                <div class="field">
                  <label for="custom-agent-name">显示名称</label>
                  <input
                    id="custom-agent-name"
                    v-model.trim="customName"
                    class="text-input"
                    placeholder="例如：我的 Agent"
                  />
                </div>
                <div class="field">
                  <label for="custom-agent-command">终端命令</label>
                  <input
                    id="custom-agent-command"
                    v-model.trim="customCommand"
                    class="text-input mono"
                    placeholder='例如：my-agent --task "{prompt}"'
                  />
                </div>
              </div>

              <p class="field-hint">
                命令里的 <code>{prompt}</code> 会替换成对话内容；不写时提示词会追加到末尾。
                命令在项目根目录执行，权限与你本机终端一致。
              </p>

              <div class="panel-actions">
                <button class="btn solid" type="button" :disabled="!customCommand.trim()" @click="saveCustomAgent">
                  保存并使用
                </button>
                <button v-if="localAgentStore.custom.command" class="btn ghost" type="button" @click="removeCustomAgent">
                  删除自定义命令
                </button>
              </div>

              <p v-if="customStatus" class="notice success">{{ customStatus }}</p>
            </details>

            <ul class="agent-notes">
              <li>Agent 会在项目目录中运行，权限与你本机终端一致，请只选择自己信任的 Agent。</li>
              <li>扫描由本地服务完成；用静态托管或远程访问打开页面时，本机 Agent 不可用。</li>
              <li>对话仍在步帧里进行，记录只保存在这台设备。</li>
            </ul>
          </section>

          <!-- 对话视频模型 -->
          <section id="video-model" class="panel">
            <div class="panel-head">
              <h2>视频模型</h2>
              <p>
                选择对话模式 AIGC 视频生成默认使用的模型。内置 Agent、本机 CLI Agent 与外部网关 / CLI / MCP
                缺省都会遵循这里的选择；单次生成仍可显式指定其他模型。HappyWan 系列支持「智能时长」：模型按提示词
                自动决定时长（最长 45 秒），按 45 秒预授权扣费，完成后按实际输出时长多退少补。
              </p>
            </div>

            <div class="video-model-options" role="radiogroup" aria-label="对话默认视频模型">
              <button
                v-for="option in agentVideoModelOptions"
                :key="option.model"
                type="button"
                role="radio"
                :aria-checked="settingsStore.agentVideoModel === option.model"
                :class="['video-model-option', { active: settingsStore.agentVideoModel === option.model }]"
                @click="selectAgentVideoModel(option.model)"
              >
                <span class="video-model-option__radio" aria-hidden="true" />
                <span class="video-model-option__copy">
                  <strong>{{ option.label }}</strong>
                  <small>
                    {{ option.resolutions.join(' / ') }} · {{ option.minDuration }}–{{ option.maxDuration }} 秒{{ option.supportsSmartVideoDuration ? ' / 智能时长' : '' }} ·
                    {{ option.aspectRatios.join(' / ') }}
                  </small>
                </span>
                <span v-if="settingsStore.agentVideoModel === option.model" class="video-model-option__tag">默认</span>
              </button>
            </div>

            <div class="detail-list">
              <div class="detail-row">
                <span class="detail-label">当前默认</span>
                <span class="detail-value mono">{{ currentAgentVideoModelCapability.label }}</span>
              </div>
              <div class="detail-row">
                <span class="detail-label">默认画质 / 时长</span>
                <span class="detail-value">
                  {{ currentAgentVideoModelCapability.defaultResolution }} ·
                  {{ currentAgentVideoModelCapability.defaultDuration }} 秒
                  <template v-if="currentAgentVideoModelCapability.supportsSmartVideoDuration">（可选智能时长 -1，最长 45 秒）</template>
                </span>
              </div>
              <div class="detail-row">
                <span class="detail-label">脚本环境变量</span>
                <span class="detail-value mono">ONESTEP_VIDEO_MODEL={{ currentAgentVideoModelCapability.model }}</span>
              </div>
            </div>

            <p class="field-hint">
              切换后立即生效并保存到本机，同时同步给本机 CLI Agent、外部网关与 CLI / MCP。单次生成可用
              <code>--model</code> 显式指定其他模型覆盖默认值。
            </p>
            <p v-if="videoModelStatus" class="notice success">{{ videoModelStatus }}</p>
          </section>

          <!-- 创作流程 -->
          <section id="pipeline" class="panel pipeline-panel">
            <div class="panel-head">
              <h2>创作流程</h2>
              <p>
                从一句话到成片，固定走 9 个环节。每一环默认绑定一份 Stepframe 官方 Skill；
                可以逐环换成 Skill 专区里的 Skill 或自己上传的 Skill，创作对话会按这里的选择执行。
              </p>
            </div>

            <div class="pipeline-overview">
              <div class="pipeline-overview__copy">
                <strong>本次流程已定制 {{ pipelineStore.customizedCount }} 环</strong>
                <p>未替换的环节使用平台官方 Skill；上传自己的 Skill 后点刷新即可选用。替换不影响已有工程。</p>
              </div>
              <div class="pipeline-overview__actions">
                <button
                  class="btn ghost"
                  type="button"
                  :disabled="!apiStore.isConnected"
                  :title="apiStore.isConnected ? '打开 Skill 专区，上传自己的 Skill' : '登录后可用'"
                  @click="goSkillZone"
                >
                  去 Skill 专区上传
                </button>
                <button
                  v-if="pipelineStore.customizedCount"
                  class="btn ghost"
                  type="button"
                  @click="pipelineStore.resetAll()"
                >
                  全部恢复默认
                </button>
              </div>
            </div>

            <p v-if="pipelineRefreshNote" class="pipeline-refresh-note">{{ pipelineRefreshNote }}</p>

            <ol class="pipeline-timeline">
              <li
                v-for="stage in pipelineStages"
                :key="stage.id"
                class="pipeline-step"
                :class="{ 'is-customized': !pipelineStore.isStageDefault(stage.id) }"
              >
                <div class="pipeline-marker" aria-hidden="true">
                  <span>{{ String(stage.order).padStart(2, '0') }}</span>
                </div>

                <div class="pipeline-card">
                  <div class="pipeline-card__head">
                    <div class="pipeline-card__title">
                      <h3>{{ stage.name }}</h3>
                      <span class="pipeline-deliverable">{{ stage.deliverable }}</span>
                    </div>
                    <button
                      v-if="!pipelineStore.isStageDefault(stage.id)"
                      class="pipeline-reset"
                      type="button"
                      @click="pipelineStore.resetStage(stage.id)"
                    >
                      恢复默认
                    </button>
                  </div>

                  <div class="pipeline-select-row">
                    <label class="pipeline-label" :for="`pipeline-skill-${stage.id}`">环节 Skill</label>
                    <div class="pipeline-select-wrap">
                      <select
                        :id="`pipeline-skill-${stage.id}`"
                        class="pipeline-select"
                        :value="pipelineStore.selectionFor(stage.id)"
                        @change="handlePipelineSkillChange(stage.id, $event)"
                      >
                        <optgroup
                          v-for="group in pipelineGroups(stage.id)"
                          :key="group.label"
                          :label="group.label"
                        >
                          <option
                            v-for="choice in group.choices"
                            :key="choice.value"
                            :value="choice.value"
                          >
                            {{ choice.name }}{{ choice.thirdParty ? '（第三方）' : '' }}
                          </option>
                        </optgroup>
                      </select>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                        <path d="m7 10 5 5 5-5" />
                      </svg>
                    </div>
                    <span class="pipeline-option-count">{{ pipelineStore.choicesForStage(stage.id).length }} 个可选</span>
                    <button
                      class="pipeline-refresh"
                      type="button"
                      :aria-label="`刷新${stage.name}的可选 Skill`"
                      title="手动刷新 Skill 列表（上传或删除 Skill 后使用）"
                      @click="refreshPipelineSkills(stage.id)"
                    >
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M19 8.5A7.2 7.2 0 0 0 6 7.4L4.5 9" />
                        <path d="M4.5 4.8V9H8.7" />
                        <path d="M5 15.5A7.2 7.2 0 0 0 18 16.6L19.5 15" />
                        <path d="M19.5 19.2V15h-4.2" />
                      </svg>
                    </button>
                  </div>

                  <p v-if="pipelineStore.stageSkill(stage.id)" class="pipeline-current">
                    <span class="pipeline-current__dot" aria-hidden="true" />
                    {{ pipelineStore.stageSkill(stage.id)?.name }}
                    <span
                      v-if="pipelineStore.stageSkill(stage.id)?.thirdParty"
                      class="pipeline-current__tag is-third-party"
                      title="第三方来源 Skill"
                    >第三方</span>
                    <span v-if="pipelineStore.stageSkill(stage.id)?.isDefault" class="pipeline-current__tag">平台官方</span>
                    <span v-else class="pipeline-current__tag is-custom">已替换</span>
                  </p>
                </div>
              </li>
            </ol>
          </section>

          <!-- 创作偏好 -->
          <section id="creation" class="panel">
            <div class="panel-head">
              <h2>创作偏好</h2>
              <p>控制提示词润色与翻译默认使用的模型。</p>
            </div>

            <div class="switch-row">
              <div class="switch-copy">
                <strong>默认开启 AI 润色</strong>
                <p>图片页与视频页的「AI 润色」可直接使用；已选 Skill 时会按 Skill 规范补齐画面元素。</p>
              </div>
              <button
                class="toggle-switch"
                :class="{ on: settingsStore.promptPolishEnabled }"
                type="button"
                role="switch"
                :aria-checked="settingsStore.promptPolishEnabled"
                aria-label="提示词增强开关"
                @click="togglePromptPolish"
              >
                <span class="toggle-knob" aria-hidden="true" />
              </button>
            </div>

            <div class="detail-list">
              <div class="detail-row">
                <span class="detail-label">润色模型</span>
                <span class="detail-value mono">{{ settingsStore.promptPolishModel || defaultPolishModel }}</span>
              </div>
            </div>

            <details class="advanced-block">
              <summary>高级：自定义润色模型与系统提示词</summary>
              <div class="field">
                <label for="polish-model">润色模型 ID</label>
                <input
                  id="polish-model"
                  v-model.trim="settingsStore.promptPolishModel"
                  class="text-input"
                  :placeholder="defaultPolishModel"
                  @blur="settingsStore.saveToStorage()"
                />
                <p class="field-hint">填写账号已开放的模型 ID；留空时使用默认模型。</p>
              </div>
              <div class="field">
                <label for="polish-system-prompt">系统提示词</label>
                <textarea
                  id="polish-system-prompt"
                  v-model.trim="settingsStore.promptPolishSystemPrompt"
                  class="text-area"
                  :placeholder="defaultPolishSystemPrompt"
                  @blur="settingsStore.saveToStorage()"
                />
                <p class="field-hint">留空时使用默认优化提示词。</p>
              </div>
            </details>

            <div class="panel-actions">
              <button class="btn ghost" type="button" @click="resetPolishPrompt">恢复默认</button>
              <button class="btn solid" type="button" @click="savePolishSettings">保存</button>
            </div>
            <p v-if="polishStatus" class="notice success">{{ polishStatus }}</p>

            <div class="divider" />

            <div class="sub-block">
              <div class="sub-head">
                <h3>翻译模型</h3>
                <p>配音页点击「翻译」时使用，留空回落到 {{ defaultTranslationModel }}。</p>
              </div>
              <div class="field">
                <label for="translation-model">模型 ID</label>
                <input
                  id="translation-model"
                  v-model.trim="settingsStore.translationModel"
                  class="text-input"
                  :placeholder="defaultTranslationModel"
                  @blur="handleTranslationModelBlur"
                />
              </div>
              <div class="panel-actions">
                <button class="btn ghost" type="button" @click="resetTranslationModel">恢复默认</button>
                <button class="btn solid" type="button" @click="saveTranslationSettings">保存</button>
              </div>
              <p v-if="translationStatus" class="notice success">{{ translationStatus }}</p>
            </div>
          </section>

          <!-- 默认 Skill -->
          <section id="skills" class="panel">
            <div class="panel-head">
              <h2>默认 Skill</h2>
              <p>这些内置设计规范默认参与每次图片生成，与生图页选中的风格合并下发。</p>
            </div>

            <div class="skill-list">
              <div v-for="skill in defaultQualitySkills" :key="skill.id" class="skill-row">
                <div class="skill-copy">
                  <strong>{{ skill.name }}</strong>
                  <small>{{ skill.description }}</small>
                  <a
                    v-if="skill.source"
                    class="text-link"
                    :href="skill.source"
                    target="_blank"
                    rel="noopener"
                  >
                    原始 Skill 仓库 ↗
                  </a>
                </div>
                <button
                  class="toggle-switch"
                  :class="{ on: skillStore.isDefaultQualitySkillEnabled(skill.id) }"
                  type="button"
                  role="switch"
                  :aria-checked="skillStore.isDefaultQualitySkillEnabled(skill.id)"
                  :aria-label="`${skillStore.isDefaultQualitySkillEnabled(skill.id) ? '关闭' : '开启'} ${skill.name}`"
                  @click="skillStore.setDefaultQualitySkillEnabled(skill.id, !skillStore.isDefaultQualitySkillEnabled(skill.id))"
                >
                  <span class="toggle-knob" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div class="panel-actions">
              <button class="btn ghost" type="button" @click="skillStore.enableAllDefaultQualitySkills()">
                全部开启
              </button>
            </div>
          </section>

          <!-- 报错码 -->
          <section id="errors" class="panel">
            <div class="panel-head">
              <h2>报错码</h2>
              <p>每个失败都有一个稳定报错码。先按码自查，反馈时一并提供，定位会快很多。</p>
            </div>

            <label class="error-search">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="6.5" />
                <path d="m16 16 3.4 3.4" />
              </svg>
              <input v-model="errorQuery" type="search" placeholder="搜索报错码、关键词或现象" aria-label="搜索报错码" />
              <span>{{ errorTotal }} 条</span>
            </label>

            <div class="error-groups">
              <details
                v-for="(group, index) in errorGroups"
                :key="group.category.id"
                class="error-group"
                :open="index === 0 || !!errorQuery"
              >
                <summary>
                  <span>{{ group.category.label }}</span>
                  <span class="error-group-count">{{ group.entries.length }}</span>
                </summary>
                <p class="error-group-desc">{{ group.category.description }}</p>
                <div class="error-list">
                  <div v-for="entry in group.entries" :key="entry.code" class="error-row">
                    <div class="error-row-head">
                      <span class="error-code">{{ entry.code }}</span>
                      <strong>{{ entry.title }}</strong>
                      <span v-if="entry.retryable" class="error-retry">可重试</span>
                    </div>
                    <p class="error-cause">{{ entry.cause }}</p>
                    <p class="error-solution"><b>初步解决</b>{{ entry.solution }}</p>
                  </div>
                </div>
              </details>
              <p v-if="!errorGroups.length" class="error-empty">没有匹配的报错码，换个关键词试试。</p>
            </div>
          </section>

        </main>
      </div>
    </div>

    <div v-if="showEditConfig" class="modal-overlay" @click.self="showEditConfig = false">
      <div class="modal">
        <h3>更新账号 API Key</h3>
        <p class="modal-lead">验证通过后会替换本机保存的账号，密钥只保存在{{ SESSION_SCOPE }}。</p>
        <ApiKeyInput v-model="newApiKey" />
        <p v-if="editStatus" :class="['notice', editStatusType]">{{ editStatus }}</p>
        <div class="panel-actions">
          <button class="btn ghost" type="button" @click="showEditConfig = false">取消</button>
          <button class="btn solid" type="button" :disabled="!newApiKey || saving" @click="handleSaveConfig">
            {{ saving ? '正在验证…' : '验证并保存' }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { desktopHistory, getHistoryRoot, openHistoryFolder } from '@/features/history/works'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { alertDialog, confirmDialog } from '@/features/ui/dialog'
import ApiKeyInput from '@/components/ApiKeyInput.vue'
import AppTopNav from '@/components/AppTopNav.vue'
import TextReveal from '@/components/ui/TextReveal.vue'
import { useApiStore } from '@/stores/apiStore'
import { useChatStore } from '@/stores/chatStore'
import {
  DEFAULT_PROMPT_POLISH_MODEL,
  DEFAULT_PROMPT_POLISH_SYSTEM_PROMPT,
  DEFAULT_TRANSLATION_MODEL,
  useSettingsStore,
} from '@/stores/settingsStore'
import { useSkillStore } from '@/stores/skillStore'
import { usePipelineStore } from '@/stores/pipelineStore'
import { PIPELINE_STAGES } from '@/features/pipeline/stages'
import { BUILTIN_AGENT_NAME, useLocalAgentStore } from '@/stores/localAgentStore'
import { useUpdateStore } from '@/stores/updateStore'
import { DEFAULT_QUALITY_SKILLS } from '@/features/skill/builtin'
import { maskApiKey } from '@/utils/format'
import { SESSION_SCOPE, STORAGE_SCOPE, formatUpdateTargetLabel } from '@/utils/platform'
import { testConnectionWithDetail } from '@/api/stepframe'
import { fetchAgentSkill, type AgentSkillInfo } from '@/api/agentSkill'
import { getErrorEntriesByCategory } from '@/features/errors/codes'
import { normalizeApiKeyInput } from '@/features/auth/access'
import BetaBadge from '@/components/common/BetaBadge.vue'
import {
  AGENT_VIDEO_MODEL_CAPABILITIES,
  AGENT_VIDEO_MODEL_OPTIONS,
} from '@/features/agent/videoModel'

const router = useRouter()
const apiStore = useApiStore()
const chatStore = useChatStore()
const settingsStore = useSettingsStore()
const skillStore = useSkillStore()
const pipelineStore = usePipelineStore()
const localAgentStore = useLocalAgentStore()
const updateStore = useUpdateStore()
const defaultQualitySkills = DEFAULT_QUALITY_SKILLS
const pipelineStages = PIPELINE_STAGES

const agentVideoModelOptions = AGENT_VIDEO_MODEL_OPTIONS
  .map((id) => AGENT_VIDEO_MODEL_CAPABILITIES[id])
  .filter(Boolean)
const videoModelStatus = ref('')
let videoModelStatusTimer: ReturnType<typeof setTimeout> | null = null
const currentAgentVideoModelCapability = computed(
  () => AGENT_VIDEO_MODEL_CAPABILITIES[settingsStore.agentVideoModel] ||
    AGENT_VIDEO_MODEL_CAPABILITIES.HappyWan,
)

function selectAgentVideoModel(model: string) {
  settingsStore.setAgentVideoModel(model)
  videoModelStatus.value = `已切换为 ${currentAgentVideoModelCapability.value.label}，后续对话生成默认使用该模型。`
  if (videoModelStatusTimer) clearTimeout(videoModelStatusTimer)
  videoModelStatusTimer = setTimeout(() => {
    videoModelStatus.value = ''
  }, 2600)
}

/** 下拉框按来源分组：平台官方 / Skill 专区 / 已启用 Skill。 */
function pipelineGroups(stageId: string) {
  const groups = new Map<string, { label: string; choices: ReturnType<typeof pipelineStore.choicesForStage> }>()
  for (const choice of pipelineStore.choicesForStage(stageId)) {
    if (!groups.has(choice.group)) groups.set(choice.group, { label: choice.group, choices: [] })
    groups.get(choice.group)!.choices.push(choice)
  }
  return [...groups.values()]
}

function handlePipelineSkillChange(stageId: string, event: Event) {
  const target = event.target as HTMLSelectElement | null
  if (!target) return
  pipelineStore.setStageSkill(stageId, target.value)
}

/** 去 Skill 专区上传或蒸馏自己的 Skill；未登录时不可用。 */
function goSkillZone() {
  if (!apiStore.isConnected) return
  void router.push({ path: '/skill' })
}

const pipelineRefreshNote = ref('')
let pipelineRefreshTimer: ReturnType<typeof setTimeout> | null = null

/** 逐环手动刷新：重新读取 Skill 专区与已启用 Skill，下拉框立即更新。 */
function refreshPipelineSkills(stageId: string) {
  pipelineStore.refresh()
  const stage = PIPELINE_STAGES.find((item) => item.id === stageId)
  pipelineRefreshNote.value = `已刷新${stage ? `「${stage.name}」` : ''}的可选 Skill`
  if (pipelineRefreshTimer) clearTimeout(pipelineRefreshTimer)
  pipelineRefreshTimer = setTimeout(() => {
    pipelineRefreshNote.value = ''
  }, 1800)
}

const showEditConfig = ref(false)
const newApiKey = ref('')
const saving = ref(false)
const editStatus = ref('')
const editStatusType = ref<'success' | 'error'>('success')

const testing = ref(false)
const testStatus = ref('')
const testStatusType = ref<'success' | 'error'>('success')
const polishStatus = ref('')
const defaultPolishSystemPrompt = DEFAULT_PROMPT_POLISH_SYSTEM_PROMPT
const defaultPolishModel = DEFAULT_PROMPT_POLISH_MODEL
const translationStatus = ref('')
const defaultTranslationModel = DEFAULT_TRANSLATION_MODEL

const errorQuery = ref('')
const errorGroups = computed(() => {
  const query = errorQuery.value.trim().toLowerCase()
  return getErrorEntriesByCategory()
    .map((group) => ({
      ...group,
      entries: query
        ? group.entries.filter((entry) =>
            [entry.code, entry.title, entry.cause, entry.solution]
              .join(' ')
              .toLowerCase()
              .includes(query),
          )
        : group.entries,
    }))
    .filter((group) => group.entries.length > 0)
})
const errorTotal = computed(() => errorGroups.value.reduce((total, group) => total + group.entries.length, 0))

const customName = ref(localAgentStore.custom.name)
const customCommand = ref(localAgentStore.custom.command)
const customStatus = ref('')
const copiedInstallId = ref('')

function scanAgents() {
  void localAgentStore.scan(true)
}

function selectEngine(id: string) {
  localAgentStore.select(id)
}

async function copyInstall(agent: { id: string; installCommand: string }) {
  if (await copyText(agent.installCommand)) {
    copiedInstallId.value = agent.id
    window.setTimeout(() => {
      if (copiedInstallId.value === agent.id) copiedInstallId.value = ''
    }, 1600)
  }
}

function saveCustomAgent() {
  if (!customCommand.value.trim()) return
  localAgentStore.saveCustomAgent({ name: customName.value, command: customCommand.value })
  customName.value = localAgentStore.custom.name
  customCommand.value = localAgentStore.custom.command
  customStatus.value = `已保存，后续对话将由 ${localAgentStore.selectedLabel} 执行。`
  window.setTimeout(() => {
    customStatus.value = ''
  }, 2600)
}

async function removeCustomAgent() {
  const ok = await confirmDialog({
    title: '删除自定义命令',
    message: '删除后这条自定义命令不会保留，之后会继续使用内置模型。',
    confirmText: '删除',
    danger: true,
  })
  if (!ok) return
  localAgentStore.clearCustomAgent()
  customName.value = ''
  customCommand.value = ''
  customStatus.value = '已删除自定义命令，当前使用内置模型。'
  window.setTimeout(() => {
    customStatus.value = ''
  }, 2200)
}

const maskedKeyText = computed(() => (apiStore.apiKey ? maskApiKey(apiStore.apiKey) : '未设置'))
const historyRootPath = ref('')

/* ---------------------------------- Skill 安装 ---------------------------------- */

const agentSkill = ref<AgentSkillInfo | null>(null)
const agentSkillLoading = ref(false)
const agentSkillError = ref('')
const agentSkillNotice = ref('')
const agentSkillNoticeError = ref(false)
const copiedAgentSkill = ref('')
let copiedAgentSkillTimer: ReturnType<typeof setTimeout> | null = null
let agentSkillNoticeTimer: ReturnType<typeof setTimeout> | null = null

async function loadAgentSkill() {
  if (agentSkillLoading.value) return
  agentSkillLoading.value = true
  agentSkillError.value = ''
  try {
    agentSkill.value = await fetchAgentSkill()
  } catch (error) {
    agentSkillError.value = (error as Error)?.message || '读取 Skill 失败。'
  } finally {
    agentSkillLoading.value = false
  }
}

function flashAgentSkillNotice(message: string, error = false) {
  agentSkillNotice.value = message
  agentSkillNoticeError.value = error
  if (agentSkillNoticeTimer) clearTimeout(agentSkillNoticeTimer)
  agentSkillNoticeTimer = setTimeout(() => {
    agentSkillNotice.value = ''
  }, 2600)
}

async function copyAgentSkill(kind: 'skill' | 'install' | 'mcp') {
  const skill = agentSkill.value
  if (!skill) return
  const text =
    kind === 'skill'
      ? skill.markdown
      : kind === 'install'
        ? skill.installPrompt
        : skill.mcpConfigText
  if (!text) return
  if (!(await copyText(text))) {
    flashAgentSkillNotice('复制失败，请检查剪贴板权限，或使用「下载 SKILL.md」。', true)
    return
  }
  copiedAgentSkill.value = kind
  if (copiedAgentSkillTimer) clearTimeout(copiedAgentSkillTimer)
  copiedAgentSkillTimer = setTimeout(() => {
    if (copiedAgentSkill.value === kind) copiedAgentSkill.value = ''
  }, 2000)
  flashAgentSkillNotice(
    kind === 'skill'
      ? '已复制完整 SKILL.md，可以粘贴到其他 Agent 或保存为 skills/stepframe/SKILL.md。'
      : kind === 'install'
        ? '已复制安装指令，粘贴给其他 Agent 即可让它自行安装。'
        : '已复制 MCP 配置，可以粘贴到支持 MCP 的客户端设置里。',
  )
}

function downloadAgentSkill() {
  const skill = agentSkill.value
  if (!skill) return
  const blob = new Blob([skill.markdown], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = skill.filename || 'SKILL.md'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1500)
  flashAgentSkillNotice('已下载 SKILL.md，可以放到其他 Agent 的 skills/stepframe/ 目录。')
}

async function openHistoryDirectory() {
  try { await openHistoryFolder() }
  catch { await alertDialog({ title: '无法打开目录', message: '请检查本机作品目录是否可访问。' }) }
}

/* ---------------------------------- 软件更新 ---------------------------------- */

const versionLabel = computed(() => {
  const current = updateStore.current || String(import.meta.env.VITE_APP_VERSION || '').trim()
  return current ? `v${current}` : 'v—'
})

const archLabel = computed(() => formatUpdateTargetLabel({
  platform: updateStore.state?.platform,
  arch: updateStore.state?.arch,
  systemVersion: updateStore.state?.systemVersion,
}))

const checkedAtText = computed(() => {
  const value = updateStore.state?.checkedAt
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
})

const updateDownloadStatus = computed(() => updateStore.download?.status || '')

const updateProgress = computed(() => {
  if (!updateStore.download) return 0
  if (updateStore.download.status === 'ready') return 100
  return Math.max(0, Math.min(99, Number(updateStore.download.progress) || 0))
})

const updateDownloadLabel = computed(() => {
  if (updateDownloadStatus.value === 'downloading') return '安装包正在后台下载'
  if (updateDownloadStatus.value === 'ready') return '安装包已下载并校验完成'
  if (updateDownloadStatus.value === 'error') return '安装包下载失败'
  return ''
})

const updateTag = computed<{ text: string; tone: string }>(() => {
  if (updateStore.checking) return { text: '正在检查…', tone: 'idle' }
  if (updateStore.error) return { text: '检查失败', tone: 'idle' }
  if (!updateStore.feedConfigured) return { text: '未配置更新地址', tone: 'idle' }
  if (updateStore.state?.blocked) return { text: '需要更高系统版本', tone: 'idle' }
  if (updateStore.available) {
    if (updateDownloadStatus.value === 'downloading') {
      return { text: `正在下载 v${updateStore.latest?.version}（${updateProgress.value}%）`, tone: 'ok' }
    }
    if (updateDownloadStatus.value === 'ready') {
      return { text: `v${updateStore.latest?.version} 已下载，可安装`, tone: 'ok' }
    }
    if (updateDownloadStatus.value === 'error') {
      return { text: `v${updateStore.latest?.version} 下载失败`, tone: 'idle' }
    }
    return { text: `有新版本 v${updateStore.latest?.version}`, tone: 'ok' }
  }
  if (updateStore.state?.published) return { text: '已是最新版本', tone: 'ok' }
  if (updateStore.state?.checkedAt) return { text: '更新目录里还没有发布版本', tone: 'idle' }
  return { text: '尚未检查', tone: 'idle' }
})

async function toggleAutoCheck() {
  if (!updateStore.state) return
  try {
    await updateStore.saveSettings({ autoCheck: !updateStore.state.autoCheck })
  } catch (reason) {
    updateStore.error = reason instanceof Error ? reason.message : '保存失败'
  }
}

async function restoreUpdate(version: string) {
  try {
    await updateStore.unskip(version)
  } catch (reason) {
    updateStore.error = reason instanceof Error ? reason.message : '恢复失败'
  }
}

/* ---------------------------------- 分区导航 ---------------------------------- */

const navGroups = [
  {
    label: '全局设置',
    items: [
      { id: 'account', label: '账号' },
      { id: 'updates', label: '软件更新' },
      { id: 'about', label: '关于与数据' },
    ],
  },
  {
    label: '图像视频创作',
    items: [
      { id: 'video-model', label: '视频模型' },
      { id: 'pipeline', label: '创作流程' },
      { id: 'creation', label: '创作偏好' },
      { id: 'skills', label: '默认 Skill' },
    ],
  },
  {
    label: '安装与接入',
    items: [
      { id: 'agent-skill', label: 'Skill 安装' },
      { id: 'agents', label: '本机 Agent' },
    ],
  },
  {
    label: '帮助与诊断',
    items: [
      { id: 'errors', label: '报错码' },
    ],
  },
]
const navItems = navGroups.flatMap((group) => group.items)
const activeSection = ref('account')
let observer: IntersectionObserver | null = null

function scrollToSection(id: string) {
  activeSection.value = id
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function setupSectionObserver() {
  if (typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
      if (visible?.target?.id) activeSection.value = visible.target.id
    },
    { rootMargin: '-12% 0px -55% 0px', threshold: [0.05, 0.3, 0.6] },
  )
  navItems.forEach((item) => {
    const element = document.getElementById(item.id)
    if (element) observer?.observe(element)
  })
}

/* ---------------------------------- 复制 ---------------------------------- */

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

onMounted(() => {
  settingsStore.loadFromStorage()
  skillStore.loadFromStorage()
  pipelineStore.loadFromStorage()
  localAgentStore.ensureScanned()
  void loadAgentSkill()
  if (desktopHistory()) void getHistoryRoot().then((path) => { historyRootPath.value = path })
  setupSectionObserver()
  if (window.location.hash === '#agent-skill') {
    window.setTimeout(() => scrollToSection('agent-skill'), 120)
  }
  if (window.location.hash === '#agents') {
    window.setTimeout(() => scrollToSection('agents'), 120)
  }
  if (window.location.hash === '#video-model') {
    window.setTimeout(() => scrollToSection('video-model'), 120)
  }
  if (window.location.hash === '#updates') {
    window.setTimeout(() => scrollToSection('updates'), 120)
  }
})

onUnmounted(() => {
  observer?.disconnect()
  observer = null
  if (pipelineRefreshTimer) clearTimeout(pipelineRefreshTimer)
  if (videoModelStatusTimer) clearTimeout(videoModelStatusTimer)
  if (copiedAgentSkillTimer) clearTimeout(copiedAgentSkillTimer)
  if (agentSkillNoticeTimer) clearTimeout(agentSkillNoticeTimer)
})

/* ---------------------------------- 账号操作 ---------------------------------- */

function openEditConfig() {
  newApiKey.value = apiStore.apiKey || ''
  editStatus.value = ''
  showEditConfig.value = true
}

async function handleTest() {
  testing.value = true
  testStatus.value = ''
  const result = await testConnectionWithDetail()
  testing.value = false
  if (result.ok) {
    testStatus.value = 'API 连接成功。'
    testStatusType.value = 'success'
    apiStore.isConnected = true
  } else {
    testStatus.value = result.message || '连接失败，请检查 API Key 或网络后重试。'
    testStatusType.value = 'error'
    apiStore.isConnected = false
  }
}

async function handleSaveConfig() {
  const key = normalizeApiKeyInput(newApiKey.value)
  if (!key) return

  saving.value = true
  editStatus.value = ''
  const ok = await apiStore.testAndSave(key, apiStore.apiBaseUrl)
  saving.value = false
  if (ok) {
    newApiKey.value = ''
    editStatus.value = '保存成功，账号验证通过。'
    editStatusType.value = 'success'
    setTimeout(() => {
      showEditConfig.value = false
      editStatus.value = ''
    }, 900)
  } else {
    editStatus.value = apiStore.connectionError || '这个 API Key 没有通过验证，请确认复制完整后重试。'
    editStatusType.value = 'error'
  }
}

async function handleClear() {
  const ok = await confirmDialog({
    title: '清除配置',
    message: '清除配置并退出？本机保存的对话也会一起清空。',
    confirmText: '清除并退出',
    danger: true,
  })
  if (!ok) return
  apiStore.clear()
  chatStore.clearMessages()
  router.replace('/login')
}

/* ---------------------------------- 创作偏好 ---------------------------------- */

function savePolishSettings() {
  settingsStore.saveToStorage()
  polishStatus.value = '提示词设置已保存。'
  setTimeout(() => {
    polishStatus.value = ''
  }, 1200)
}

function resetPolishPrompt() {
  settingsStore.promptPolishSystemPrompt = ''
  settingsStore.promptPolishModel = DEFAULT_PROMPT_POLISH_MODEL
  savePolishSettings()
}

function togglePromptPolish() {
  settingsStore.promptPolishEnabled = !settingsStore.promptPolishEnabled
  if (settingsStore.promptPolishEnabled && !settingsStore.promptPolishModel.trim()) {
    settingsStore.promptPolishModel = DEFAULT_PROMPT_POLISH_MODEL
  }
  settingsStore.saveToStorage()
}

function handleTranslationModelBlur() {
  if (!settingsStore.translationModel.trim()) {
    settingsStore.translationModel = DEFAULT_TRANSLATION_MODEL
  }
  settingsStore.saveToStorage()
}

function flashTranslationStatus(message: string) {
  translationStatus.value = message
  window.setTimeout(() => {
    translationStatus.value = ''
  }, 1200)
}

function saveTranslationSettings() {
  if (!settingsStore.translationModel.trim()) {
    settingsStore.translationModel = DEFAULT_TRANSLATION_MODEL
  }
  settingsStore.saveToStorage()
  flashTranslationStatus('翻译设置已保存。')
}

function resetTranslationModel() {
  settingsStore.translationModel = DEFAULT_TRANSLATION_MODEL
  settingsStore.saveToStorage()
  flashTranslationStatus('已恢复默认翻译模型。')
}
</script>

<style scoped>
.studio-page.settings-page {
  /* 内容比视口长时，由页面自己滚动，顶部导航仍固定 */
  height: 100dvh;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 24px 48px;
  color: var(--sf-ink);
  background: #fbfbf9;
}

@media (min-width: 901px) {
  .settings-page {
    padding-right: 104px;
  }
}

.settings-shell {
  width: min(100%, 1180px);
  margin: 0 auto;
  padding-top: 12px;
}

/* ---------------------------------- 顶部 ---------------------------------- */

.settings-header {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 4px 2px 26px;
}

.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 34px;
  padding: 0 12px 0 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 160ms ease, color 160ms ease;
}

.back-btn:hover {
  border-color: var(--sf-line-strong);
  color: var(--sf-ink);
}

.back-btn svg {
  width: 16px;
  height: 16px;
}

.header-title {
  flex: 1;
  min-width: 0;
}

.header-title h1 {
  margin: 0;
  font-size: 24px;
  font-weight: 650;
  letter-spacing: -0.03em;
}

.header-title p {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 12.5px;
  line-height: 1.6;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  flex: 0 0 auto;
  padding: 6px 12px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font-size: 12px;
  font-weight: 600;
}

.status-pill i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #b6b6ae;
}

.status-pill.ok i {
  background: #1f9d63;
}

/* ---------------------------------- 布局 ---------------------------------- */

.settings-body {
  display: grid;
  grid-template-columns: 196px minmax(0, 1fr);
  gap: 36px;
  align-items: start;
}

.settings-nav {
  position: sticky;
  /* 72px 顶部导航 + 24px 间距，滚动时不会钻到导航下面。 */
  top: 96px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-group + .nav-group {
  margin-top: 15px;
}

.nav-group-label {
  padding: 0 10px 6px;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
}

.nav-item {
  padding: 8px 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background 150ms ease, color 150ms ease;
}

.nav-item:hover {
  background: #f1f1ec;
  color: var(--sf-ink);
}

.nav-item.active {
  background: var(--sf-surface-3);
  color: var(--sf-ink);
  font-weight: 600;
}

.nav-foot__version,
.version-value {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.nav-foot {
  display: flex;
  justify-content: space-between;
  margin-top: 18px;
  padding: 14px 10px 0;
  border-top: 1px solid var(--sf-line-soft);
  color: var(--sf-ink-4);
  font-size: 11px;
}

.settings-main {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  padding-bottom: 24px;
}

/* ---------------------------------- 面板 ---------------------------------- */

.video-model-options {
  display: grid;
  gap: 10px;
  margin: 18px 0 16px;
}

.video-model-option {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 13px 14px;
  border: 1px solid var(--line, rgba(148, 163, 184, 0.25));
  border-radius: 12px;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.18s ease, background 0.18s ease;
}

.video-model-option:hover {
  border-color: rgba(148, 163, 184, 0.5);
}

.video-model-option.active {
  border-color: var(--accent, #ff6b35);
  background: rgba(255, 107, 53, 0.08);
}

.video-model-option__radio {
  width: 16px;
  height: 16px;
  flex: none;
  border: 1.5px solid rgba(148, 163, 184, 0.7);
  border-radius: 50%;
}

.video-model-option.active .video-model-option__radio {
  border-color: var(--accent, #ff6b35);
  box-shadow: inset 0 0 0 4px var(--accent, #ff6b35);
}

.video-model-option__copy {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.video-model-option__copy small {
  opacity: 0.68;
  font-size: 12px;
  line-height: 1.5;
}

.video-model-option__tag {
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(255, 107, 53, 0.14);
  color: var(--accent, #ff6b35);
  font-size: 11px;
  white-space: nowrap;
}

.panel {
  scroll-margin-top: 92px;
  padding: 24px 26px;
  border: 1px solid #eaeae3;
  border-radius: 18px;
  background: var(--sf-surface);
}

.panel-head {
  margin-bottom: 18px;
}

.panel-head h2 {
  margin: 0;
  font-size: 16.5px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.panel-head p {
  max-width: 68ch;
  margin: 6px 0 0;
  color: var(--sf-ink-3);
  font-size: 12.5px;
  line-height: 1.7;
}

.detail-list {
  overflow: hidden;
  border: 1px solid var(--sf-paper-3);
  border-radius: 12px;
}

.detail-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  min-height: 46px;
  padding: 10px 14px;
  background: var(--sf-surface);
}

.detail-row + .detail-row {
  border-top: 1px solid var(--sf-surface-3);
}

.update-latest {
  margin-top: 16px;
  padding: 14px 16px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-terra-wash);
}

.update-latest__head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.update-latest__head strong {
  font-size: 13.5px;
  color: var(--sf-ink);
}

.update-latest__section {
  margin: 0 0 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--sf-ink-3);
  letter-spacing: 0.04em;
}

.update-latest__notes {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  color: var(--sf-ink-2);
  font-size: 12.5px;
  line-height: 1.6;
}

.update-latest__empty {
  margin: 0;
  color: var(--sf-ink-3);
  font-size: 12.5px;
}

.update-download {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
  padding: 12px 14px;
  border: 1px solid var(--sf-line-soft);
  border-radius: var(--sf-r-md);
  background: var(--sf-surface);
}

.update-download__row {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  font-size: 12px;
  color: var(--sf-ink-2);
}

.update-download__error {
  margin: 0;
  font-size: 12px;
  color: var(--sf-terra-strong);
}

.update-progress {
  display: block;
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--sf-paper-3);
}

.update-progress > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--sf-terra);
  transition: width 0.3s ease;
}

.update-latest .panel-actions {
  margin-top: 12px;
}

.update-skipped {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 14px;
  font-size: 12.5px;
  color: var(--sf-ink-3);
}

.update-skipped__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 4px 3px 10px;
  border: 1px solid var(--sf-line-soft);
  border-radius: var(--sf-r-pill);
  background: var(--sf-surface);
  color: var(--sf-ink-2);
}

.update-skipped__restore {
  min-height: 24px;
  padding: 0 10px;
  font-size: 11.5px;
}

.detail-row--history {
  align-items: flex-start;
  padding: 14px;
}

.history-entry {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  text-align: right;
}

.history-entry-desc {
  max-width: 520px;
  margin: 0;
  color: var(--sf-ink-2);
  font-size: 12px;
  line-height: 1.65;
}

.history-entry-path {
  max-width: 100%;
  margin: 0;
  padding: 4px 8px;
  overflow: hidden;
  border: 1px solid var(--sf-line-soft);
  border-radius: 7px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-3);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-entry-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 2px;
}

.history-entry-link {
  color: var(--sf-terra);
  font-size: 12.5px;
  font-weight: 650;
  text-decoration: none;
}

.history-entry-link:hover {
  text-decoration: underline;
}

.history-entry-btn {
  padding: 5px 11px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-surface);
  color: var(--sf-ink-2);
  font: inherit;
  font-size: 11.5px;
  font-weight: 620;
  cursor: pointer;
}

.history-entry-btn:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
  color: var(--sf-ink);
}

.detail-label {
  flex: 0 0 auto;
  color: var(--sf-ink-2);
  font-size: 12.5px;
}

.detail-value {
  min-width: 0;
  color: var(--sf-ink);
  font-size: 12.5px;
  text-align: right;
  overflow-wrap: anywhere;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
}

.tag {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
}

.tag.ok {
  background: #edf7f0;
  color: #1f7a4d;
}

.tag.idle {
  background: var(--sf-surface-3);
  color: var(--sf-ink-2);
}

.panel-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 16px;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 34px;
  padding: 0 15px;
  border-radius: 9px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background 150ms ease, border-color 150ms ease, color 150ms ease;
}

.btn.ghost {
  border: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
  color: #3d3d38;
}

.btn.ghost:hover {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface-2);
}

.btn.ghost:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.btn.ghost:disabled:hover {
  border-color: var(--sf-line-soft);
  background: var(--sf-surface);
}

.btn.solid {
  border: 1px solid var(--sf-ink);
  background: var(--sf-ink);
  color: var(--sf-surface);
}

.btn.solid:hover {
  background: var(--sf-ink);
}

.btn.solid:disabled {
  opacity: 0.5;
  cursor: default;
}

.btn.danger {
  border: 1px solid #efd5d2;
  background: var(--sf-terra-wash);
  color: var(--sf-terra-strong);
}

.btn.danger:hover {
  background: #fbe9e7;
}

.btn.tiny {
  min-height: 28px;
  padding: 0 11px;
  border: 1px solid var(--sf-line-soft);
  background: var(--sf-surface);
  color: #55554f;
  font-size: 11.5px;
}

.btn.tiny:hover {
  border-color: var(--sf-line-strong);
}

.text-link {
  color: var(--sf-ink-2);
  font-size: 12.5px;
  text-decoration: none;
  text-underline-offset: 3px;
}

.text-link:hover {
  color: var(--sf-ink);
  text-decoration: underline;
}

.notice {
  margin: 12px 0 0;
  padding: 10px 12px;
  border-radius: 9px;
  font-size: 12.5px;
  line-height: 1.6;
}

.notice.success {
  background: #edf7f0;
  color: #1f7a4d;
}

.notice.error {
  background: #fdf1ef;
  color: var(--sf-terra-strong);
}

.divider {
  height: 1px;
  margin: 24px 0;
  background: var(--sf-surface-3);
}

/* ---------------------------------- 表单 ---------------------------------- */

.field {
  margin-top: 14px;
}

label {
  display: block;
  margin-bottom: 7px;
  color: var(--sf-ink-2);
  font-size: 11.5px;
  font-weight: 600;
}

.text-input,
.text-area {
  width: 100%;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: var(--sf-surface);
  color: var(--sf-ink);
  font: inherit;
  font-size: 13px;
  transition: border-color 150ms ease, box-shadow 150ms ease;
}

.text-input {
  min-height: 40px;
  padding: 0 12px;
}

.text-area {
  min-height: 116px;
  padding: 11px 12px;
  line-height: 1.7;
  resize: vertical;
}

.text-input:focus,
.text-area:focus {
  outline: none;
  border-color: #b9b9b0;
  box-shadow: 0 0 0 3px rgba(36, 31, 25, 0.05);
}

.field-hint {
  margin: 6px 0 0;
  color: #9d9d95;
  font-size: 11.5px;
  line-height: 1.6;
}

.field .text-link {
  display: inline-block;
  margin-top: 8px;
}

/* ---------------------------------- 开关 ---------------------------------- */

.switch-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  padding: 14px 16px;
  border: 1px solid var(--sf-paper-3);
  border-radius: 12px;
  background: var(--sf-surface);
}

.switch-copy {
  min-width: 0;
}

.switch-copy strong {
  display: block;
  font-size: 13px;
  font-weight: 600;
}

.switch-copy p {
  max-width: 62ch;
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 12px;
  line-height: 1.65;
}

.toggle-switch {
  position: relative;
  flex: 0 0 auto;
  width: 42px;
  height: 24px;
  margin-top: 2px;
  padding: 0;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  background: var(--sf-line-soft);
  cursor: pointer;
  transition: background 200ms ease, border-color 200ms ease;
}

.toggle-switch.on {
  border-color: transparent;
  background: var(--sf-ink);
}

.toggle-knob {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--sf-surface);
  box-shadow: 0 1px 2px rgba(36, 31, 25, 0.18);
  transition: transform 200ms cubic-bezier(0.16, 1, 0.3, 1);
}

.toggle-switch.on .toggle-knob {
  transform: translateX(18px);
}

/* ---------------------------------- 高级 / 翻译 ---------------------------------- */

.advanced-block {
  margin-top: 12px;
  border: 1px solid var(--sf-paper-3);
  border-radius: 12px;
  background: var(--sf-surface);
}

.advanced-block > summary {
  padding: 11px 14px;
  color: var(--sf-ink-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  list-style: none;
}

.advanced-block > summary::-webkit-details-marker {
  display: none;
}

.advanced-block[open] > summary {
  border-bottom: 1px solid var(--sf-paper-3);
}

.advanced-block .field {
  margin: 0;
  padding: 12px 14px;
}

.advanced-block .field + .field {
  border-top: 1px solid var(--sf-surface-3);
}

.sub-head h3 {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
}

.sub-head p {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 12px;
  line-height: 1.6;
}

.sub-block > .field:first-of-type {
  margin-top: 14px;
}

/* ---------------------------------- Skill 安装 ---------------------------------- */

.agent-skill-summary {
  margin-top: 0;
}

.agent-skill-summary .engine-current-copy small {
  overflow: visible;
  white-space: normal;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.agent-skill-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.agent-skill-actions .btn {
  min-height: 32px;
}

.agent-skill-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 14px;
}

.agent-skill-step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px 13px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 11px;
  background: var(--sf-surface);
}

.agent-skill-step > span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--sf-surface-3);
  color: var(--sf-ink-2);
  font-size: 10.5px;
  font-weight: 700;
}

.agent-skill-step strong {
  display: block;
  color: var(--sf-ink);
  font-size: 12.5px;
  font-weight: 600;
}

.agent-skill-step p {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.65;
}

.agent-skill-step code,
.agent-skill-hint code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--sf-surface-3);
  color: #66665e;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
}

.agent-skill-pre {
  max-height: 320px;
  margin: 0;
  overflow: auto;
  padding: 12px 14px;
  border-top: 1px solid var(--sf-paper-3);
  background: #f7f7f2;
  color: #4f4f48;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.agent-skill-hint {
  margin: 0;
  padding: 10px 14px 12px;
  border-top: 1px solid var(--sf-surface-3);
}

.agent-skill-paths {
  display: flex;
  flex-direction: column;
  padding: 4px 14px 10px;
}

.agent-skill-path-row {
  display: grid;
  grid-template-columns: 160px minmax(0, 1fr);
  gap: 12px;
  padding: 8px 0;
  border-bottom: 1px solid var(--sf-surface-3);
  font-size: 11.5px;
  line-height: 1.55;
}

.agent-skill-path-row:last-child {
  border-bottom: 0;
}

.agent-skill-path-row span {
  color: var(--sf-ink-3);
}

.agent-skill-path-row code {
  color: #55554d;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  overflow-wrap: anywhere;
}

.agent-skill-safety {
  margin-top: 12px;
}

@media (max-width: 760px) {
  .agent-skill-steps {
    grid-template-columns: 1fr;
  }

  .agent-skill-path-row {
    grid-template-columns: 1fr;
    gap: 3px;
  }
}

/* ---------------------------------- Skill ---------------------------------- */

.skill-list {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--sf-paper-3);
  border-radius: 12px;
}

.skill-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 14px 16px;
  background: var(--sf-surface);
}

.skill-row + .skill-row {
  border-top: 1px solid var(--sf-surface-3);
}

.skill-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.skill-copy strong {
  font-size: 13px;
  font-weight: 600;
}

.skill-copy small {
  color: var(--sf-ink-3);
  font-size: 11.5px;
  line-height: 1.55;
}

.skill-copy .text-link {
  align-self: flex-start;
  margin-top: 2px;
  font-size: 11px;
}

/* ---------------------------------- Agent ---------------------------------- */

.agent-notes {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 16px 0 0;
  padding: 14px 0 0;
  border-top: 1px solid var(--sf-surface-3);
  list-style: none;
}

.agent-notes li {
  position: relative;
  padding-left: 14px;
  color: var(--sf-ink-3);
  font-size: 12px;
  line-height: 1.65;
}

.agent-notes li::before {
  position: absolute;
  top: 8px;
  left: 0;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--sf-line-strong);
  content: '';
}

/* ---------------------------------- 危险操作 ---------------------------------- */

.danger-block {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-top: 16px;
  padding: 14px 16px;
  border: 1px solid #f2e3e1;
  border-radius: 12px;
  background: var(--sf-terra-wash);
}

.danger-block strong {
  font-size: 13px;
  font-weight: 600;
}

.danger-block p {
  margin: 4px 0 0;
  color: #9a8b88;
  font-size: 11.5px;
  line-height: 1.6;
}

/* ---------------------------------- 弹窗 ---------------------------------- */

.modal-overlay {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(36, 31, 25, 0.26);
  backdrop-filter: blur(6px);
}

.modal {
  width: min(100%, 520px);
  padding: 26px;
  border: 1px solid #eaeae3;
  border-radius: 20px;
  background: var(--sf-surface);
  box-shadow: 0 24px 80px rgba(36, 31, 25, 0.14);
}

.modal h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  letter-spacing: -0.02em;
}

.modal-lead {
  margin: 6px 0 4px;
  color: var(--sf-ink-3);
  font-size: 12.5px;
}

/* ---------------------------------- 响应式 ---------------------------------- */

@media (max-width: 1023px) {
  .settings-body {
    grid-template-columns: 1fr;
    gap: 18px;
  }

  .settings-nav {
    position: static;
    flex-direction: row;
    flex-wrap: wrap;
    gap: 6px;
    overflow: visible;
    padding-bottom: 4px;
  }

  .nav-label,
  .nav-foot {
    display: none;
  }

  .nav-group {
    display: contents;
  }

  .nav-group-label {
    display: none;
  }

  .nav-item {
    flex: 0 0 auto;
    padding: 7px 12px;
    border: 1px solid var(--sf-line-soft);
    border-radius: 999px;
    background: var(--sf-surface);
    white-space: nowrap;
  }

  .nav-item.active {
    border-color: var(--sf-ink);
    background: var(--sf-ink);
    color: var(--sf-surface);
  }
}

@media (max-width: 767px) {
  .settings-page {
    padding: 16px 64px 36px 14px;
  }

  .settings-header {
    flex-wrap: wrap;
    gap: 10px 12px;
    padding-bottom: 18px;
  }

  .header-title {
    order: 3;
    flex-basis: 100%;
  }

  .header-title h1 {
    font-size: 21px;
  }

  .status-pill {
    margin-left: auto;
  }

  .panel {
    padding: 20px 18px;
    border-radius: 16px;
  }

  .detail-row {
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    padding: 11px 12px;
  }

  .detail-value {
    text-align: left;
  }

  .panel-actions .btn {
    flex: 0 0 auto;
    white-space: nowrap;
  }

  .switch-row,
  .skill-row,
  .danger-block {
    align-items: flex-start;
  }

  .switch-row,
  .danger-block {
    flex-direction: column;
    gap: 12px;
  }

  .skill-row {
    gap: 14px;
  }

  .danger-block .btn {
    width: 100%;
  }

  .modal-overlay {
    padding: 12px;
    align-items: flex-end;
  }

  .modal {
    max-height: min(88dvh, 720px);
    overflow-y: auto;
    padding: 22px 18px;
  }
}
/* ------------------------------ 本机 Agent ------------------------------ */

.panel-head-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
}

.panel-head-row > div {
  min-width: 0;
}

.panel-head-row .btn {
  flex: none;
  margin-top: 2px;
}

.engine-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 16px 0 12px;
  padding: 13px 14px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 11px;
  background: var(--sf-surface);
}

.engine-current {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.engine-status-dot {
  width: 7px;
  height: 7px;
  flex: none;
  border-radius: 50%;
  background: #58a274;
  box-shadow: 0 0 0 3px rgba(88, 162, 116, 0.12);
}

.engine-status-dot.local {
  background: #4f86c6;
  box-shadow: 0 0 0 3px rgba(79, 134, 198, 0.13);
}

.engine-current-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}

.engine-current-copy strong {
  color: var(--sf-ink);
  font-size: 12.8px;
  font-weight: 600;
}

.engine-current-copy small {
  overflow: hidden;
  color: #99998f;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.engine-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.engine-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 11px 13px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 10px;
  background: var(--sf-surface);
}

.engine-row.selected {
  border-color: #d7d7cd;
  background: #fbfbf7;
}

.builtin-row {
  margin-top: 10px;
  border-style: dashed;
  background: var(--sf-surface);
}

.engine-row-main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.engine-row-main strong {
  display: flex;
  align-items: center;
  gap: 7px;
  color: #262622;
  font-size: 12.8px;
  font-weight: 600;
}

.engine-vendor {
  padding: 1px 6px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  color: #96968c;
  font-size: 9.5px;
  font-weight: 500;
}

.source-tag {
  padding: 1px 6px;
  border: 1px solid #dcebdf;
  border-radius: 999px;
  background: #f6fbf7;
  color: #3f7d58;
  font-size: 9.5px;
  font-weight: 500;
}

.custom-block {
  padding-bottom: 4px;
}

.custom-block > summary {
  border-bottom: 0;
}

.custom-block[open] > summary {
  border-bottom: 1px solid var(--sf-paper-3);
}

.custom-block .field-hint {
  padding: 0 14px;
}

.custom-block .custom-agent-grid {
  padding: 2px 14px 0;
}

.custom-block .panel-actions {
  padding: 0 14px;
}

.custom-block .notice {
  margin: 10px 14px 6px;
}

.engine-meta {
  color: #8f8f86;
  font-size: 11px;
}

.engine-path {
  overflow: hidden;
  max-width: 420px;
  color: #aaaaa1;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.engine-empty-note {
  margin: 0 0 4px;
  padding: 12px 13px;
  border: 1px dashed var(--sf-line-soft);
  border-radius: 10px;
  color: #9c9c92;
  font-size: 11.5px;
  line-height: 1.7;
}

.install-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 10px;
}

.install-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid var(--sf-surface-3);
  border-radius: 9px;
  background: var(--sf-surface);
}

.install-copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}

.install-copy strong {
  color: var(--sf-ink);
  font-size: 12.2px;
  font-weight: 600;
}

.install-command {
  overflow-x: auto;
  padding: 5px 8px;
  border: 1px solid #ecece5;
  border-radius: 6px;
  background: #f7f7f2;
  color: #55554d;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  white-space: pre;
}

.install-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.panel-subhead {
  margin: 22px 0 10px;
  padding-top: 16px;
  border-top: 1px solid var(--sf-surface-3);
}

.panel-subhead strong {
  color: var(--sf-ink);
  font-size: 12.8px;
  font-weight: 600;
}

.panel-subhead p {
  margin: 4px 0 0;
  color: #94948b;
  font-size: 11.5px;
  line-height: 1.65;
}

.panel-subhead code,
.field-hint code {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--sf-surface-3);
  color: #66665e;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
}

.custom-agent-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.7fr) minmax(0, 1.3fr);
  gap: 12px;
}

@media (max-width: 640px) {
  .panel-head-row {
    flex-direction: column;
  }

  .engine-row,
  .install-row {
    flex-direction: column;
    align-items: stretch;
  }

  .engine-row .btn,
  .install-actions {
    align-self: flex-start;
  }

  .custom-agent-grid {
    grid-template-columns: 1fr;
  }

  .engine-path {
    max-width: 100%;
  }
}

/* ------------------------------ 报错码 ------------------------------ */

.error-search {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 18px 0 14px;
  padding: 0 12px;
  border: 1px solid var(--sf-line);
  border-radius: 10px;
  background: var(--sf-surface-2);
}

.error-search svg {
  width: 15px;
  height: 15px;
  flex: none;
  color: var(--sf-ink-3);
}

.error-search input {
  width: 100%;
  min-height: 40px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--sf-ink);
  font-family: inherit;
  font-size: 12.5px;
}

.error-search > span {
  flex: none;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.error-groups {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.error-group {
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface-2);
  overflow: hidden;
}

.error-group summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 13px;
  color: var(--sf-ink);
  font-size: 12.5px;
  font-weight: 620;
  cursor: pointer;
  list-style: none;
}

.error-group summary::-webkit-details-marker {
  display: none;
}

.error-group-count {
  color: var(--sf-ink-3);
  font-family: var(--sf-font-mono);
  font-size: 10px;
  font-weight: 500;
}

.error-group-desc {
  margin: 0;
  padding: 0 13px 10px;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.6;
}

.error-list {
  border-top: 1px solid var(--sf-line-soft);
}

.error-row {
  padding: 11px 13px;
  border-bottom: 1px solid var(--sf-line-soft);
}

.error-row:last-child {
  border-bottom: 0;
}

.error-row-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.error-row-head strong {
  color: var(--sf-ink);
  font-size: 12px;
  font-weight: 600;
}

.error-code {
  color: var(--sf-terra-strong);
  font-family: var(--sf-font-mono);
  font-size: 10px;
  font-weight: 650;
  letter-spacing: 0.03em;
}

.error-retry {
  padding: 1px 6px;
  border: 1px solid var(--sf-line);
  border-radius: 999px;
  color: var(--sf-ink-3);
  font-size: 9.5px;
}

.error-cause {
  margin: 5px 0 0;
  color: var(--sf-ink-3);
  font-size: 11px;
  line-height: 1.65;
}

.error-solution {
  margin: 4px 0 0;
  color: var(--sf-ink-2);
  font-size: 11px;
  line-height: 1.65;
}

.error-solution b {
  margin-right: 6px;
  color: var(--sf-terra-strong);
  font-size: 10px;
  font-weight: 620;
}

.error-empty {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  font-size: 11.5px;
}

/* ---------------------------------- 创作流程时间轴 ---------------------------------- */

.pipeline-overview {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 18px;
  padding: 14px 16px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 12px;
  background: var(--sf-surface-2);
}

.pipeline-overview__copy {
  flex: 1;
  min-width: 0;
}

.pipeline-overview__copy strong {
  display: block;
  color: var(--sf-ink);
  font-size: 13px;
  font-weight: 650;
  letter-spacing: -0.01em;
}

.pipeline-overview__copy p {
  margin: 4px 0 0;
  color: var(--sf-ink-3);
  text-wrap: pretty;
  font-size: 11.5px;
  line-height: 1.6;
}

.pipeline-overview__actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
}

.pipeline-refresh-note {
  margin: -8px 0 14px;
  color: var(--sf-success);
  font-size: 11px;
  font-weight: 600;
}

.pipeline-timeline {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin: 0;
  padding: 2px 0 0;
  list-style: none;
}

/* 贯穿 9 个环节的竖线，落在编号圆点的中轴上。 */
.pipeline-timeline::before {
  content: '';
  position: absolute;
  top: 18px;
  bottom: 18px;
  left: 19px;
  width: 1px;
  background: linear-gradient(
    to bottom,
    var(--sf-line) 0%,
    var(--sf-line) calc(100% - 24px),
    transparent 100%
  );
}

.pipeline-step {
  position: relative;
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr);
  gap: 12px;
  align-items: start;
}

.pipeline-marker {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  border: 1px solid var(--sf-line);
  border-radius: 50%;
  background: var(--sf-surface);
  color: var(--sf-ink-3);
  font-family: var(--sf-font-mono);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  transition: border-color 160ms ease, color 160ms ease, background 160ms ease;
}

.pipeline-step.is-customized .pipeline-marker {
  border-color: var(--sf-terra);
  background: var(--sf-terra-wash, #fbf1ed);
  color: var(--sf-terra-strong);
}

.pipeline-card {
  padding: 14px 16px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 13px;
  background: var(--sf-surface);
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.pipeline-card:hover {
  border-color: var(--sf-line-strong);
  box-shadow: 0 2px 10px rgba(36, 31, 25, 0.04);
}

.pipeline-step.is-customized .pipeline-card {
  border-color: color-mix(in srgb, var(--sf-terra) 28%, var(--sf-line-soft));
}

.pipeline-card__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.pipeline-card__title {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.pipeline-card__title h3 {
  margin: 0;
  color: var(--sf-ink);
  font-size: 14px;
  font-weight: 650;
  letter-spacing: -0.015em;
}

.pipeline-deliverable {
  padding: 2px 7px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  color: var(--sf-ink-3);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
}

.pipeline-reset {
  flex: none;
  padding: 3px 8px;
  border: 1px solid var(--sf-line-soft);
  border-radius: 999px;
  background: transparent;
  color: var(--sf-terra-strong);
  font: inherit;
  font-size: 10.5px;
  font-weight: 600;
  cursor: pointer;
}

.pipeline-reset:hover {
  border-color: var(--sf-terra);
  background: var(--sf-terra-wash, #fbf1ed);
}

.pipeline-select-row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 10px;
}

.pipeline-label {
  flex: none;
  color: var(--sf-ink-2);
  font-size: 11px;
  font-weight: 600;
}

.pipeline-option-count {
  flex: none;
  color: var(--sf-ink-3);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}

.pipeline-refresh {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 1px solid var(--sf-line);
  border-radius: 8px;
  background: var(--sf-surface-2);
  color: var(--sf-ink-3);
  cursor: pointer;
  transition: border-color 150ms ease, color 150ms ease, background 150ms ease, transform 150ms ease;
}

.pipeline-refresh svg {
  width: 14px;
  height: 14px;
}

.pipeline-refresh:hover {
  border-color: var(--sf-terra);
  background: var(--sf-surface);
  color: var(--sf-terra-strong);
  transform: rotate(18deg);
}

.pipeline-refresh:active {
  transform: rotate(-12deg) scale(0.96);
}

.pipeline-select-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
}

.pipeline-select {
  width: 100%;
  appearance: none;
  padding: 8px 32px 8px 11px;
  border: 1px solid var(--sf-line);
  border-radius: 9px;
  background: var(--sf-surface-2);
  color: var(--sf-ink);
  font: inherit;
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease;
}

.pipeline-select:hover,
.pipeline-select:focus-visible {
  border-color: var(--sf-line-strong);
  background: var(--sf-surface);
  outline: none;
}

.pipeline-select-wrap svg {
  position: absolute;
  top: 50%;
  right: 10px;
  width: 15px;
  height: 15px;
  color: var(--sf-ink-3);
  pointer-events: none;
  transform: translateY(-50%);
}

.pipeline-current {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin: 9px 0 0;
  color: var(--sf-ink-3);
  font-size: 10.5px;
  line-height: 1.5;
}

.pipeline-current__dot {
  width: 5px;
  height: 5px;
  flex: none;
  border-radius: 50%;
  background: var(--sf-success);
}

.pipeline-current__tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--sf-surface-3);
  color: var(--sf-ink-3);
  font-size: 9.5px;
  font-weight: 600;
}

.pipeline-current__tag.is-custom {
  background: var(--sf-terra-wash, #fbf1ed);
  color: var(--sf-terra-strong);
}

.pipeline-current__tag.is-third-party {
  border: 1px solid #e9dcc5;
  background: #f8f1e4;
  color: #84612c;
}

@media (max-width: 720px) {
  .pipeline-overview {
    flex-direction: column;
    align-items: flex-start;
  }

  .pipeline-step {
    grid-template-columns: 32px minmax(0, 1fr);
    gap: 9px;
  }

  .pipeline-timeline::before {
    left: 15px;
  }

  .pipeline-marker {
    width: 30px;
    height: 30px;
    font-size: 9px;
  }

  .pipeline-card {
    padding: 12px;
  }

  .pipeline-select-row {
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
  }
}

</style>
