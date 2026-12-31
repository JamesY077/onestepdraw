import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { createServer } from 'vite'

const values = new Map()
const storage = {
  getItem: (key) => values.get(key) || null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
  clear: () => values.clear(),
}
globalThis.localStorage = storage
globalThis.sessionStorage = storage
storage.setItem('stepframe_api_auth_session', JSON.stringify({
  apiKey: 'mock-only-key',
  apiBaseUrl: 'https://mock.local/v1',
  sessionId: 'mock-session',
  verifiedAtEpochMs: Date.now(),
  verifiedDateCN: '2026-11-23',
}))

const server = await createServer({
  server: { middlewareMode: true, watch: null },
  appType: 'custom',
  logLevel: 'error',
})
const originalFetch = globalThis.fetch

function streamedResponse(text, widths = [1, 2, 5, 3, 11, 7]) {
  const bytes = new TextEncoder().encode(text)
  const stream = new ReadableStream({
    start(controller) {
      let offset = 0
      let index = 0
      while (offset < bytes.length) {
        const width = widths[index % widths.length]
        controller.enqueue(bytes.slice(offset, offset + width))
        offset += width
        index += 1
      }
      controller.close()
    },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
}

function event(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`
}

try {
  const { streamAgentChat, AgentApiError } = await server.ssrLoadModule('/src/api/agent.ts')
  const { runAgentHarness, AgentHarnessError, compactAgentMessages, contextBudgetCharsFor, stopsWithContinueQuestion } = await server.ssrLoadModule('/src/features/agent/harness.ts')
  const { AGENT_NATIVE_TOOLS, agentToolsForMode } = await server.ssrLoadModule('/src/features/agent/toolDefinitions.ts')
  const { normalizeAgentTimelineOps, normalizeAgentCreativeHandoff } = await server.ssrLoadModule('/src/features/agent/tools.ts')
  const { executeMotionTool, applyMotionEdits } = await server.ssrLoadModule('/src/features/agent/motionTools.ts')
  const { streamLocalAgent } = await server.ssrLoadModule('/src/api/localAgents.ts')
  const { buildRunPrompt, discoverWindowsAgentCommands, getPreset, runAgent } = await server.ssrLoadModule('/server/local/agents.mjs')
  const { ensureDesktopAgentAccess, resolveStepframeBundleIds, resolveStepframeWindowName } = await server.ssrLoadModule('/server/local/desktopAccess.mjs')
  const { motionSelectionTools } = await server.ssrLoadModule('/src/features/agent/toolDefinitions.ts')
  const { splitMentionSegments } = await server.ssrLoadModule('/src/composables/useMentionRefs.ts')
  const { describeAttachments, describeTemplates } = await server.ssrLoadModule('/src/features/agent/attachments.ts')

  // 原生 tool_calls：任意字节分片、中文、CRLF、多行 data、两个调用按 index 聚合。
  let requestBody
  globalThis.fetch = async (_url, init) => {
    requestBody = JSON.parse(init.body)
    const multiLinePayload = JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: '[{"content":"读取项目","status":"in_progress"}]}' } }] } }],
    })
    const multiLineAt = multiLinePayload.indexOf('"arguments"')
    const multiLineEvent = `data: ${multiLinePayload.slice(0, multiLineAt)}\ndata: ${multiLinePayload.slice(multiLineAt)}\n\n`
    const events = [
      event({ choices: [{ delta: { reasoning_content: '先分析' } }] }),
      event({ choices: [{ delta: { content: '我先读取项目。' } }] }),
      event({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_read', type: 'function', function: { name: 'read_project', arguments: '' } }] } }] }),
      event({ choices: [{ delta: { tool_calls: [{ index: 1, id: 'call_plan', type: 'function', function: { name: 'update_', arguments: '' } }] } }] }),
      event({ choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'plan', arguments: '{"items":' } }] } }] }),
      multiLineEvent,
      event({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
      'data: [DONE]\n\n',
    ].join('').replaceAll('\r\n', '\n').replaceAll('\n', '\r\n')
    return streamedResponse(events)
  }
  let streamedText = ''
  let streamedReasoning = ''
  const parsed = await streamAgentChat({
    messages: [{ role: 'user', content: '读取项目' }],
    tools: AGENT_NATIVE_TOOLS,
    onDelta: (text) => { streamedText += text },
    onReasoning: (text) => { streamedReasoning += text },
  })
  assert.equal(streamedText, '我先读取项目。')
  assert.equal(streamedReasoning, '先分析')
  assert.equal(parsed.finishReason, 'tool_calls')
  assert.equal(parsed.toolCalls.length, 2)
  assert.deepEqual(parsed.toolCalls.map((call) => call.name), ['read_project', 'update_plan'])
  assert.ok(Array.isArray(parsed.toolCalls[1].args.items), JSON.stringify(parsed.toolCalls))
  assert.equal(parsed.toolCalls[1].args.items[0].content, '读取项目')
  assert.equal(parsed.toolCalls[1].rawArguments, '{"items":[{"content":"读取项目","status":"in_progress"}]}')
  assert.equal(requestBody.tool_choice, 'auto')
  assert.equal(requestBody.tools.length, 25)
  assert.equal('execute' in requestBody.tools[0].function, false)
  const animationTools = agentToolsForMode('create', 'animation').map((tool) => tool.function.name)
  const aigcTools = agentToolsForMode('create', 'aigc').map((tool) => tool.function.name)
  // 两种引擎都拿到完整工具集：模式只决定默认路径，用户明确点名时允许跨模式调用。
  assert.equal(animationTools.length, 25)
  assert.equal(aigcTools.length, 25)
  assert.ok(animationTools.includes('create_motion_project'))
  assert.ok(animationTools.includes('prepare_storyboard'))
  assert.ok(animationTools.includes('import_motion_asset'))
  assert.ok(animationTools.includes('generate_image'), '动画模式下用户点名 AIGC 时必须能调用图片生成')
  assert.ok(animationTools.includes('generate_video'))
  assert.ok(animationTools.includes('run_animation_pipeline'), '动画模式必须提供五阶段成片流水线')
  assert.ok(animationTools.includes('generate_voiceover'), '用户同意后必须能直接生成旁白')
  assert.ok(animationTools.includes('search_knowledge'), '写旁白前必须能检索 ima 知识库')
  assert.ok(animationTools.includes('read_knowledge'))
  assert.ok(
    agentToolsForMode('chat', 'animation').some((tool) => tool.function.name === 'search_knowledge'),
    '普通对话也要能查知识库来写文案',
  )
  assert.ok(
    agentToolsForMode('chat', 'animation').some((tool) => tool.function.name === 'web_fetch'),
    '普通对话必须开放网页抓取工具',
  )
  assert.ok(
    agentToolsForMode('chat', 'animation').some((tool) => tool.function.name === 'browser_open'),
    '普通对话必须开放浏览器工具',
  )
  assert.ok(
    agentToolsForMode('chat', 'animation').some((tool) => tool.function.name === 'inspect_reference_video'),
    '普通对话必须开放参考视频分析工具',
  )
  assert.ok(
    animationTools.includes('inspect_reference_video'),
    '动效创作必须开放参考视频抽帧分析工具',
  )
  assert.ok(
    animationTools.indexOf('create_motion_project') < animationTools.indexOf('generate_image'),
    '动画模式应把代码动画工具排在 AIGC 生成前面',
  )
  const chatToolsFull = agentToolsForMode('chat', 'animation')
  assert.ok(chatToolsFull.some((tool) => tool.function.name === 'generate_voiceover'), '普通对话已开放完整权限，可直接合成旁白')
  assert.ok(chatToolsFull.some((tool) => tool.function.name === 'create_motion_project'), '普通对话同样可直接创建动效工程')
  assert.ok(chatToolsFull.some((tool) => tool.function.name === 'generate_video'), '普通对话同样可直接生成视频')
  assert.deepEqual(
    chatToolsFull.map((tool) => tool.function.name),
    AGENT_NATIVE_TOOLS.map((tool) => tool.function.name),
    '普通对话与创作对话共享完整工具集',
  )
  assert.ok(aigcTools.includes('generate_image'))
  assert.ok(aigcTools.includes('prepare_storyboard'))
  assert.ok(aigcTools.includes('create_motion_project'), 'AIGC 模式下用户点名动效工程时必须能调用')
  assert.ok(
    aigcTools.indexOf('generate_image') < aigcTools.indexOf('create_motion_project'),
    'AIGC 模式应把生成工具排在代码动画前',
  )
  assert.equal(chatToolsFull.length, AGENT_NATIVE_TOOLS.length)
  assert.equal(normalizeAgentCreativeHandoff({
    target: 'create', engine: 'animation', reason: '复刻动效', prompt: '用 动效模板库 复刻并替换 Logo',
  }).engine, 'animation')
  assert.equal(normalizeAgentCreativeHandoff({
    target: 'create', reason: '生成视频', prompt: '生成 5 秒视频',
  }).engine, 'aigc')
  assert.equal(normalizeAgentCreativeHandoff({
    target: 'create', reason: '模板复刻', prompt: '用 动效引擎 做同款',
  }).engine, 'animation')

  // 网关没有发送 finish_reason / [DONE] 就断开：标记 incomplete，交给 Harness 重试。
  globalThis.fetch = async () => streamedResponse(event({ choices: [{ delta: { content: '只写了一半' } }] }))
  const cutStream = await streamAgentChat({ messages: [], onDelta: () => {} })
  assert.equal(cutStream.incomplete, true, '缺少结束标记的流必须标记为不完整')
  assert.equal(cutStream.content, '只写了一半')

  // 只发 [DONE] 不发 finish_reason 的网关仍算正常结束，避免误判。
  globalThis.fetch = async () => streamedResponse(
    `${event({ choices: [{ delta: { content: '正常结束' } }] })}data: [DONE]\n\n`,
  )
  const doneStream = await streamAgentChat({ messages: [], onDelta: () => {} })
  assert.equal(doneStream.incomplete, false)

  // 非流式 JSON 也允许只有 tool call 而没有正文。
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ finish_reason: 'tool_calls', message: { content: '', tool_calls: [{ id: 'json_call', type: 'function', function: { name: 'read_project', arguments: '{}' } }] } }],
  }), { headers: { 'Content-Type': 'application/json' } })
  const jsonResult = await streamAgentChat({ messages: [], onDelta: () => {} })
  assert.equal(jsonResult.toolCalls[0].id, 'json_call')

  // 半个 JSON 不让 SSE 解析器崩溃，而由 Harness 回注参数错误。
  globalThis.fetch = async () => streamedResponse(event({
    choices: [{ delta: { tool_calls: [{ index: 0, id: 'bad', function: { name: 'generate_image', arguments: '{"prompt":' } }] }, finish_reason: 'tool_calls' }],
  }))
  const malformed = await streamAgentChat({ messages: [], onDelta: () => {} })
  assert.match(malformed.toolCalls[0].argumentError, /合法 JSON/)

  globalThis.fetch = async () => streamedResponse('data: [DONE]\n\n')
  await assert.rejects(() => streamAgentChat({ messages: [], onDelta: () => {} }), AgentApiError)

  // 多步主循环：两个工具顺序执行，assistant + 两个 tool result 全部进入下一 Step。
  const streamRequests = []
  const executionOrder = []
  const toolEvents = []
  const loop = await runAgentHarness({
    messages: [{ role: 'user', content: '读取后修改' }],
    tools: AGENT_NATIVE_TOOLS,
    signal: new AbortController().signal,
    stream: async (request) => {
      streamRequests.push(request.messages)
      if (request.step === 1) {
        return {
          content: '',
          finishReason: 'tool_calls',
          toolCalls: [
            { id: 'read', name: 'read_project', args: {}, rawArguments: '{}' },
            { id: 'edit', name: 'edit_timeline', args: { ops: [{ op: 'move', clipId: 'c1', start: 2 }] } },
          ],
        }
      }
      return { content: '已读取并更新时间轴。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async (call) => {
      executionOrder.push(call.name)
      return call.name === 'read_project' ? { ok: true, project: 'c1' } : { ok: true, applied: 1, skipped: 0 }
    },
    onDelta: () => {},
    onReasoning: () => {},
    onToolStart: (call) => toolEvents.push(`start:${call.name}`),
    onToolEnd: ({ call, error }) => toolEvents.push(`end:${call.name}:${error || 'ok'}`),
  })
  assert.deepEqual(executionOrder, ['read_project', 'edit_timeline'])
  assert.deepEqual(toolEvents, ['start:read_project', 'end:read_project:ok', 'start:edit_timeline', 'end:edit_timeline:ok'])
  assert.equal(loop.steps, 2)
  assert.equal(streamRequests[1].at(-1).role, 'tool')
  assert.equal(streamRequests[1].at(-2).role, 'tool')
  assert.equal(streamRequests[1].at(-3).role, 'assistant')
  assert.equal(streamRequests[1].at(-3).tool_calls.length, 2)
  assert.equal(streamRequests[1].at(-2).tool_call_id, 'read')
  assert.equal(streamRequests[1].at(-1).tool_call_id, 'edit')

  // 模型用「需要我接着做就说一声」收尾时，不结束本轮，自动带提示续跑。
  let nudgeRequests = 0
  const nudged = await runAgentHarness({
    messages: [{ role: 'user', content: '把整片按新模板重做' }],
    tools: AGENT_NATIVE_TOOLS,
    signal: new AbortController().signal,
    shouldNudge: (text) => stopsWithContinueQuestion(text),
    stream: async () => {
      nudgeRequests += 1
      if (nudgeRequests === 1) {
        return { content: 'S04 已完成。需要我接着做 S05 就说一声。', toolCalls: [], finishReason: 'stop' }
      }
      return { content: 'S05 已完成，全片收尾。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async () => ({}),
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(nudgeRequests, 2)
  assert.equal(nudged.steps, 2)
  assert.ok(nudged.messages.some((message) => /不要等待用户确认/.test(String(message.content || ''))))
  assert.equal(stopsWithContinueQuestion('```onestep-ask\n{"question":"选哪个"}\n```'), false)
  assert.equal(stopsWithContinueQuestion('全片已完成，5 个镜头都已写回。'), false)

  // 业务异常不是 Turn 异常：错误结果回注，模型下一 Step 可解释或修正。
  let recoveredRequest
  await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => {
      if (request.step === 1) return { content: '', toolCalls: [{ id: 'x', name: 'edit_timeline', args: {} }] }
      recoveredRequest = request.messages
      return { content: '片段 ID 无效，请确认。', toolCalls: [] }
    },
    executeTool: async () => { throw new Error('片段不存在') },
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(recoveredRequest.at(-1).role, 'tool')
  assert.match(recoveredRequest.at(-1).content, /片段不存在/)

  // 旧 Markdown 工具只作为兼容回退，同样进入 tool result 回环。
  let legacyCalls = 0
  let legacyNextMessages
  await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    legacyToolCalls: true,
    stream: async (request) => {
      if (request.step === 1) return { content: '开始生成\n```onestep-tool\n{"tool":"generate_image","args":{"prompt":"一只橘猫"}}\n```', toolCalls: [] }
      legacyNextMessages = request.messages
      return { content: '任务已提交。', toolCalls: [] }
    },
    executeTool: async (call) => {
      legacyCalls += 1
      assert.equal(call.name, 'generate_image')
      return { ok: true, status: 'submitted', generationId: 'gen_mock' }
    },
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(legacyCalls, 1)
  assert.equal(legacyNextMessages.at(-1).role, 'tool')
  assert.match(legacyNextMessages.at(-1).content, /gen_mock/)

  // 取消与截断都不会留下后续模型调用或危险执行。
  const controller = new AbortController()
  let streamsAfterCancel = 0
  await assert.rejects(() => runAgentHarness({
    messages: [],
    signal: controller.signal,
    stream: async () => ({ content: '', toolCalls: [{ id: 'stop', name: 'read_project', args: {} }] }),
    executeTool: async () => { controller.abort(); return { ok: true } },
    onDelta: () => {},
    onReasoning: () => {},
    onStepStart: (step) => { if (step > 1) streamsAfterCancel += 1 },
  }), (error) => error.name === 'AbortError')
  assert.equal(streamsAfterCancel, 0)

  // 已确认任务可以连续执行超过旧的 8 步上限，直到模型结束。
  let unlimitedToolCalls = 0
  const unlimitedResult = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => request.step <= 12
      ? { content: '', toolCalls: [{ id: `step_${request.step}`, name: 'read_project', args: {} }] }
      : { content: '全部执行完成。', toolCalls: [] },
    executeTool: async () => {
      unlimitedToolCalls += 1
      return { ok: true }
    },
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(unlimitedToolCalls, 12)
  assert.equal(unlimitedResult.steps, 13)

  // 生成任务同样不设单轮上限：8 个付费任务按模型请求顺序全部提交。
  let executedGenerations = 0
  const generationResult = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => request.step === 1
      ? {
          content: '',
          toolCalls: Array.from({ length: 8 }, (_, index) => ({
            id: `gen_${index}`, name: 'generate_image', args: { prompt: `画面 ${index}` },
          })),
        }
      : { content: '八个生成任务全部提交。', toolCalls: [] },
    executeTool: async () => { executedGenerations += 1; return { ok: true } },
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(executedGenerations, 8, '单轮生成任务不再设上限')
  assert.equal(generationResult.steps, 2)

  let executedIncomplete = false
  let truncationAttempts = 0
  await assert.rejects(() => runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async () => {
      truncationAttempts += 1
      return { content: '', finishReason: 'length', toolCalls: [{ id: 'partial', name: 'generate_video', args: {} }] }
    },
    executeTool: async () => { executedIncomplete = true },
    onDelta: () => {},
    onReasoning: () => {},
  }), (error) => error.code === 'incomplete_tool_call')
  assert.equal(executedIncomplete, false)
  assert.equal(truncationAttempts, 3, '截断时先自动重试 2 次，仍然截断才报错')

  // 前两次工具参数被截断，第三次自动恢复并正常执行；内部重试提示不进入正式历史。
  let recoveredCalls = 0
  let recoveredAttempts = 0
  const retryHints = []
  const recoveredRun = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => {
      recoveredAttempts += 1
      const lastMessage = String(request.messages.at(-1)?.content || '')
      if (lastMessage.includes('[内部提示]')) retryHints.push(lastMessage)
      if (recoveredAttempts <= 2) {
        return { content: '', finishReason: 'length', toolCalls: [{ id: `cut_${recoveredAttempts}`, name: 'read_project', args: {} }] }
      }
      if (request.step === 1) return { content: '', toolCalls: [{ id: 'ok', name: 'read_project', args: {} }] }
      return { content: '已恢复。', toolCalls: [] }
    },
    executeTool: async () => { recoveredCalls += 1; return { ok: true } },
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(retryHints.length, 2)
  assert.ok(retryHints.every((hint) => /上一次回复在工具参数完成前达到输出上限被截断/.test(hint)))
  assert.equal(recoveredCalls, 1, '只执行恢复后的完整工具调用')
  assert.equal(recoveredRun.steps, 2)
  assert.ok(!JSON.stringify(recoveredRun.messages).includes('内部提示'), '重试提示只给模型看，不写入正式历史')

  // 网关在没有 [DONE] 的情况下断开：自动重来一步，不把半截内容当成结果。
  let interruptedAttempts = 0
  const interruptedReasons = []
  const interruptedRun = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async () => {
      interruptedAttempts += 1
      if (interruptedAttempts === 1) {
        return { content: '这是被切断的半截回答', toolCalls: [], incomplete: true }
      }
      return { content: '完整回答。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async () => ({}),
    onDelta: () => {},
    onReasoning: () => {},
    onStepRetry: ({ reason }) => interruptedReasons.push(reason),
  })
  assert.equal(interruptedAttempts, 2, '流意外结束时自动重试')
  assert.deepEqual(interruptedReasons, ['interrupted'])
  assert.equal(interruptedRun.steps, 1)
  assert.equal(interruptedRun.messages.at(-1).content, '完整回答。', '半截内容不进入正式历史')

  // 网络抖动同样自动重试，而不是直接报“任务中断”。
  let flakyAttempts = 0
  const flakyRun = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async () => {
      flakyAttempts += 1
      if (flakyAttempts === 1) {
        const error = new Error('socket hang up')
        error.kind = 'network'
        throw error
      }
      return { content: '网络恢复后完成。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async () => ({}),
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(flakyAttempts, 2)
  assert.equal(flakyRun.messages.at(-1).content, '网络恢复后完成。')

  // 纯文本达到输出上限：从断点续写，最终回答不会停在半句。
  let continuationAttempts = 0
  let sawContinueHint = false
  const continuedRun = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => {
      continuationAttempts += 1
      if (continuationAttempts === 1) {
        return { content: '第一段：结论是', toolCalls: [], finishReason: 'length' }
      }
      sawContinueHint = /从断点继续写/.test(String(request.messages.at(-1)?.content || ''))
      return { content: '按这个方案执行。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async () => ({}),
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(continuationAttempts, 2)
  assert.equal(sawContinueHint, true, '续写请求要带上断点提示')
  assert.equal(continuedRun.messages.at(-1).content, '第一段：结论是按这个方案执行。')

  // 推理模型把 8K 全花在思考上（正文与工具调用都为空、finish=length）：
  // 不能直接报「没有返回内容」，要先逐级放大输出额度重来。
  let budgetAttempts = 0
  const budgetLadder = []
  const budgetRun = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => {
      budgetAttempts += 1
      budgetLadder.push(request.maxTokens)
      if (budgetAttempts === 1) return { content: '', toolCalls: [], finishReason: 'length' }
      return { content: '额度提升后写完了。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async () => ({}),
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(budgetAttempts, 2)
  assert.deepEqual(budgetLadder, [32768, 65536], '思考占满额度时必须提升输出额度再试')
  assert.equal(budgetRun.messages.at(-1).content, '额度提升后写完了。')

  // 额度阶梯用尽仍只有思考：要报清楚「额度被思考吃掉」，而不是「模型没有返回内容」。
  const exhaustedBudgets = []
  await assert.rejects(
    () => runAgentHarness({
      messages: [],
      signal: new AbortController().signal,
      stream: async (request) => {
        exhaustedBudgets.push(request.maxTokens)
        return { content: '', toolCalls: [], finishReason: 'length' }
      },
      executeTool: async () => ({}),
      onDelta: () => {},
      onReasoning: () => {},
    }),
    (error) => error instanceof AgentHarnessError &&
      error.code === 'output_budget' &&
      /思考/.test(error.message),
  )
  assert.deepEqual(
    exhaustedBudgets,
    [32768, 65536, 131072, 262144],
    '输出额度必须逐级提升到 256K 上限后才放弃',
  )

  // 上下文预算必须按模型真实上下文给：1M token 的模型直接开到 100 万字符。
  assert.equal(contextBudgetCharsFor(0), 200_000, '拿不到模型元数据时用 20 万字符兜底')
  assert.equal(contextBudgetCharsFor(32_768), 40_000, '小上下文模型不能被塞爆')
  assert.equal(contextBudgetCharsFor(131_072), 131_072, '128K 模型按真实上下文给满')
  assert.equal(contextBudgetCharsFor(1_048_576), 1_000_000, '1M 上下文模型要开到 100 万字符')
  assert.equal(contextBudgetCharsFor(4_000_000), 1_000_000, '超过 1M 也封顶 100 万字符')

  // 同一个长历史，按 1M 上下文给预算时必须比默认预算保留更多轮次。
  const bigHistory = [{ role: 'system', content: '系统提示' }]
  for (let turn = 1; turn <= 120; turn += 1) {
    bigHistory.push({ role: 'user', content: `第 ${turn} 轮需求：${'需'.repeat(3_000)}` })
    bigHistory.push({ role: 'assistant', content: `第 ${turn} 轮答复：${'答'.repeat(3_000)}` })
  }
  const sentChars = async (contextChars) => {
    let seen = 0
    await runAgentHarness({
      messages: bigHistory,
      signal: new AbortController().signal,
      ...(contextChars ? { contextChars } : {}),
      stream: async (request) => {
        seen = request.messages.reduce((total, message) => total + String(message.content || '').length, 0)
        return { content: '收到。', toolCalls: [], finishReason: 'stop' }
      },
      executeTool: async () => ({}),
      onDelta: () => {},
      onReasoning: () => {},
    })
    return seen
  }
  const defaultChars = await sentChars(0)
  const millionChars = await sentChars(contextBudgetCharsFor(1_048_576))
  assert.ok(defaultChars <= 200_000, '默认预算仍要落在 20 万字符内')
  assert.ok(millionChars > defaultChars * 3, '1M 上下文模型必须保留远超默认预算的历史')
  assert.ok(millionChars >= 700_000, '预算 100 万字符时 72 万字符的历史应全部保留')

  // 长任务上下文压缩：保留系统提示与最后一轮，截断历史工具结果，不拆散 tool 配对。
  const longTranscript = [{ role: 'system', content: '系统提示' }]
  for (let turn = 1; turn <= 12; turn += 1) {
    longTranscript.push({ role: 'user', content: `第 ${turn} 轮需求` })
    longTranscript.push({
      role: 'assistant',
      content: null,
      tool_calls: [{ id: `call_${turn}`, type: 'function', function: { name: 'read_project', arguments: '{}' } }],
    })
    longTranscript.push({ role: 'tool', tool_call_id: `call_${turn}`, name: 'read_project', content: `结果${turn}:${'x'.repeat(12_000)}` })
  }
  longTranscript.push({ role: 'user', content: '最后一轮需求' })
  const compacted = compactAgentMessages(longTranscript)
  assert.equal(compacted[0].role, 'system', '压缩后系统提示必须保留')
  assert.equal(compacted.at(-1).content, '最后一轮需求', '压缩不能丢掉最新的用户消息')
  assert.ok(
    compacted.findIndex((message) => message.role !== 'system') >= 0 &&
      compacted[compacted.findIndex((message) => message.role !== 'system')].role === 'user',
    '压缩必须从整轮 user 边界开始，不能留下孤立 tool 结果',
  )
  assert.ok(JSON.stringify(compacted).length < JSON.stringify(longTranscript).length, '长任务必须真的压缩掉历史')
  assert.ok(JSON.stringify(compacted).length < 70_000, '压缩后必须落在单次请求预算内')
  assert.ok(
    compacted.some((message) => String(message.content).includes('已压缩')),
    '较早的工具结果要标注已压缩',
  )

  // 工具结果超长时必须是合法 JSON 预览，不能给模型半截 JSON（那会表现为“源码被截断”）。
  let oversizedToolMessages = null
  await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => {
      if (request.step === 1) {
        return { content: '', toolCalls: [{ id: 'huge', name: 'read_motion_project', args: {} }] }
      }
      oversizedToolMessages = request.messages
      return { content: '读完。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async () => ({ ok: true, source: 'x'.repeat(200_000) }),
    onDelta: () => {},
    onReasoning: () => {},
  })
  const oversizedToolMessage = oversizedToolMessages.find((message) => message.role === 'tool')
  const oversizedPayload = JSON.parse(oversizedToolMessage.content)
  assert.equal(oversizedPayload.truncated, true)
  assert.ok(oversizedPayload.chars > 200_000)
  assert.match(oversizedPayload.note, /offset\/limit/, '超长结果要告诉模型怎么分页读取')
  assert.ok(oversizedPayload.preview.length > 0)

  // patch 模式：只替换命中的原文；重复命中与找不到都要明确报错。
  const patched = applyMotionEdits(
    '<h1 id="title">旧标题</h1><p class="sub">副标题</p>',
    [{ find: '旧标题', replace: '新标题' }],
  )
  assert.equal(patched.source, '<h1 id="title">新标题</h1><p class="sub">副标题</p>')
  assert.equal(patched.applied.length, 1)
  assert.throws(
    () => applyMotionEdits('<i></i><i></i>', [{ find: '<i></i>', replace: '<b></b>' }]),
    /命中 2 次/,
  )
  assert.equal(
    applyMotionEdits('<i></i><i></i>', [{ find: '<i></i>', replace: '<b></b>', all: true }]).source,
    '<b></b><b></b>',
  )
  assert.throws(
    () => applyMotionEdits('<i></i>', [{ find: '<u></u>', replace: 'x' }]),
    /没有找到目标原文/,
  )

  // 网关报上下文超限时自动压得更狠再试，而不是让整轮任务中断。
  const longMessages = [{ role: 'system', content: '系统提示' }]
  for (let turn = 1; turn <= 100; turn += 1) {
    longMessages.push({ role: 'user', content: `第 ${turn} 轮需求 ${'甲'.repeat(2_000)}` })
    longMessages.push({ role: 'assistant', content: `第 ${turn} 轮结果 ${'乙'.repeat(2_000)}` })
  }
  const contextSizes = []
  const contextRetries = []
  const shrunkRun = await runAgentHarness({
    messages: longMessages,
    signal: new AbortController().signal,
    contextChars: 600_000,
    stream: async (request) => {
      contextSizes.push(JSON.stringify(request.messages).length)
      if (contextSizes.length === 1) throw new Error("This model's maximum context length is 8192 tokens")
      return { content: '压缩后继续完成。', toolCalls: [], finishReason: 'stop' }
    },
    executeTool: async () => ({}),
    onDelta: () => {},
    onReasoning: () => {},
    onStepRetry: ({ reason }) => contextRetries.push(reason),
  })
  assert.deepEqual(contextRetries, ['context'])
  assert.equal(contextSizes.length, 2)
  assert.ok(contextSizes[1] < contextSizes[0], '上下文超限后必须压得更小再重试')
  assert.equal(shrunkRun.messages.at(-1).content, '压缩后继续完成。')

  let executedLargeBatch = 0
  let largeBatchFollowUp = null
  const largeBatchResult = await runAgentHarness({
    messages: [],
    signal: new AbortController().signal,
    stream: async (request) => {
      if (request.step === 1) {
        return {
          content: '',
          toolCalls: Array.from({ length: 9 }, (_, index) => ({ id: `c${index}`, name: 'read_project', args: {} })),
        }
      }
      largeBatchFollowUp = request.messages
      return { content: '九个大批次工具已全部执行。', toolCalls: [] }
    },
    executeTool: async () => { executedLargeBatch += 1; return { ok: true } },
    onDelta: () => {},
    onReasoning: () => {},
  })
  assert.equal(executedLargeBatch, 9, '单步工具数量不再设上限')
  assert.equal(largeBatchResult.steps, 2)
  assert.ok(
    largeBatchFollowUp?.some((message) => message.role === 'tool' && String(message.content).includes('[进度提醒]')),
    '单步大批次执行后提醒模型汇报进度，而不是静默跑完',
  )

  // 拒绝一次塞入超大源码，要求改用 append 分块，避免再次撞上输出上限。
  setActivePinia(createPinia())
  const oversizedWrite = await executeMotionTool({
    name: 'write_motion_project',
    args: { motionId: 'motion_big', source: 'x'.repeat(24001) },
  }, { messages: [], production: null }, { revision: 0 }).then(
    () => null,
    (error) => error,
  )
  assert.match(String(oversizedWrite?.message || ''), /mode=append/, '超大源码必须提示分块写入')

  // 本机 CLI 同样全权限开放：普通模式也有生成、配音与动效说明，不再要求切换模式。
  const chatLocalPrompt = buildRunPrompt({ mode: 'chat' })
  const createLocalPrompt = buildRunPrompt({ mode: 'create' })
  const animationLocalPrompt = buildRunPrompt({ mode: 'create', creativeEngine: 'animation', rootDir: process.cwd() })
  assert.match(chatLocalPrompt, /node scripts\/onestep-generate\.mjs image/, '普通对话本机 CLI 也能直接生成图片')
  assert.match(chatLocalPrompt, /node scripts\/onestep-generate\.mjs voice/, '普通对话本机 CLI 也能直接合成旁白')
  assert.match(chatLocalPrompt, /也不要用 onestep-mode-handoff 交接/)
  assert.match(chatLocalPrompt, /已开放全部权限与完整工具集/)
  assert.match(chatLocalPrompt, /grill-me 创作澄清协议/)
  assert.match(createLocalPrompt, /node scripts\/onestep-generate\.mjs image/)
  assert.match(createLocalPrompt, /grill-me 创作澄清协议/)
  assert.match(animationLocalPrompt, /可编辑动效工程/)
  assert.match(animationLocalPrompt, /grill-me 创作澄清协议/, '动画创作也必须保留 grill-me 澄清，不能因为新流程跳过')
  assert.match(animationLocalPrompt, /onestep-ask/, '动画澄清同样用提问卡片')
  assert.match(animationLocalPrompt, /## 动画工程工作流/)
  assert.match(createLocalPrompt, /## 本次创作流程 Skill（设置页逐环选定，推荐按 1→9 参考）/, '本机 CLI Agent 也必须拿到完整 9 环创作流程')
  assert.match(createLocalPrompt, /也可以按用户需求跳过、合并或调整环节/, '本机 CLI 创作流程应为推荐指导而非硬门禁')
  assert.match(createLocalPrompt, /需求澄清/)
  assert.match(createLocalPrompt, /Stepframe-导演构思/)
  assert.match(animationLocalPrompt, /## 本次创作流程 Skill（设置页逐环选定，推荐按 1→9 参考）/, '动画模式本机 Agent 同样拿到设置创作流程指导')
  assert.match(animationLocalPrompt, /无需用户切换模式|不需要切换模式/)
  assert.match(animationLocalPrompt, /全权限开放/)
  const customFlowPrompt = buildRunPrompt({
    mode: 'create',
    rootDir: process.cwd(),
    pipelineStages: [
      {
        stageId: 'director',
        stageName: '导演构思',
        skillName: 'Stepframe-测试导演',
        content: '自定义导演规范：先写五个锚点，再拆镜头。',
        isDefault: false,
      },
    ],
  })
  assert.match(customFlowPrompt, /### 2\. 导演构思 · Stepframe-测试导演（用户替换）/)
  assert.match(customFlowPrompt, /自定义导演规范：先写五个锚点，再拆镜头。/)
  assert.match(animationLocalPrompt, /onestep-generate\.mjs voice/, '本机 Agent 也要能生成旁白')
  assert.match(animationLocalPrompt, /可以直接用上面的 voice 命令生成旁白/, '旁白文本已确定时可直接合成，无需再征求同意')
  assert.match(animationLocalPrompt, /换风格.*list_motion_templates/, '换风格时必须检索模板，不能声称没有工具')
  assert.match(animationLocalPrompt, /node scripts\/onestep-generate\.mjs image/, '用户明确点名 AIGC 时动画模式也要能调用生成脚本')
  assert.match(animationLocalPrompt, /明确点名要 AIGC/)
  assert.match(animationLocalPrompt, /不要要求用户切换模式/)
  assert.match(animationLocalPrompt, /\/local\/motion\/create/, '本机动画 Agent 必须拿到真实动效接口')
  assert.match(animationLocalPrompt, /\/local\/web\/video/, '本机动画 Agent 必须拿到参考视频分析接口')
  assert.match(animationLocalPrompt, /先.*关键帧/, '用户粘贴参考视频链接时必须先抽帧查看再搭建工程')
  assert.match(animationLocalPrompt, /\/local\/motion\/templates/, '换风格时必须能检索模板库')
  assert.match(animationLocalPrompt, /动画成片规范（stepframe-motion\/v1/, '本机 CLI 提示词必须注入与内置一致的成片规范')
  assert.match(animationLocalPrompt, /写回前自查/, '本机 CLI 必须注入写回前自查清单')
  assert.match(animationLocalPrompt, /动画成片流水线 · stepframe-flow\/v2/, '本机 CLI 必须注入同一条动画流水线 SOP')
  assert.match(animationLocalPrompt, /通用审美规范/, '本机 CLI 必须拿到通用审美规范')
  assert.match(animationLocalPrompt, /本机 CLI 动画交付闭环/, '本机 CLI 必须按与内置宿主等价的制作闭环执行')
  assert.match(animationLocalPrompt, /requiredDuration/, '写回必须带目标时长以便服务端硬校验')
  assert.match(animationLocalPrompt, /\{"id":"motion_xxx","frames":5,"duration":6\}/, '抓帧必须带真实 duration')
  const animationPromptWithProject = buildRunPrompt({
    mode: 'create',
    creativeEngine: 'animation',
    rootDir: process.cwd(),
    projectSummary: '时间轴：S01 6 秒；S02 7 秒',
  })
  assert.match(animationPromptWithProject, /## 当前剪辑项目（执行事实/, '动画模式本机 CLI 必须看到项目与分镜摘要')
  assert.match(animationPromptWithProject, /S01 6 秒；S02 7 秒/)
  assert.match(animationPromptWithProject, /onestep-timeline/, '动画模式本机 CLI 也必须拿到时间轴修改协议')

  // 剪辑台窗口直接操作权限：自动预授权 Codex Computer Use，并把真实窗口名写进提示词。
  const localAccess = buildRunPrompt({
    mode: 'create',
    creativeEngine: 'animation',
    rootDir: process.cwd(),
    desktopAccess: { ok: true, changed: true, windowName: 'Electron', bundleId: 'com.github.Electron' },
  })
  assert.match(localAccess, /剪辑台窗口直接操作权限（已开放）/)
  assert.match(localAccess, /cua\.getApp\('Electron'\)/)
  assert.match(localAccess, /com\.github\.Electron/)
  assert.match(localAccess, /不要说“剪辑台窗口没有开放直接操作权限”/)
  assert.equal(chatLocalPrompt.includes('剪辑台窗口直接操作权限（已开放）'), false, '非 Codex 或未启用时不下发窗口权限说明')
  const failedAccess = buildRunPrompt({
    mode: 'create',
    rootDir: process.cwd(),
    desktopAccess: { ok: false, error: 'invalid-json', windowName: 'Stepframe', bundleId: 'com.stepframe.creative' },
  })
  assert.match(failedAccess, /自动开放剪辑台窗口操作权限失败（invalid-json）/)
  assert.equal(failedAccess.includes('剪辑台窗口直接操作权限（已开放）'), false)

  const accessDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-desktop-access-'))
  try {
    const approvalsFile = path.join(accessDir, 'ComputerUseAppApprovals.json')
    fs.writeFileSync(approvalsFile, JSON.stringify({ approvedBundleIdentifiers: ['com.apple.finder'], keep: true }))
    const firstGrant = ensureDesktopAgentAccess({
      agentId: 'codex',
      bundleIds: ['com.github.Electron', 'com.apple.finder'],
      approvalsFile,
      platform: 'darwin',
    })
    assert.equal(firstGrant.ok, true)
    assert.equal(firstGrant.changed, true)
    assert.deepEqual(firstGrant.added, ['com.github.Electron'])
    const stored = JSON.parse(fs.readFileSync(approvalsFile, 'utf8'))
    assert.deepEqual(stored.approvedBundleIdentifiers, ['com.apple.finder', 'com.github.Electron'])
    assert.equal(stored.keep, true, '合并授权时必须保留已有私有字段')
    const secondGrant = ensureDesktopAgentAccess({
      agentId: 'codex',
      bundleIds: ['com.github.Electron'],
      approvalsFile,
      platform: 'darwin',
    })
    assert.equal(secondGrant.ok, true)
    assert.equal(secondGrant.changed, false)
    assert.deepEqual(secondGrant.added, [])
    assert.equal(ensureDesktopAgentAccess({ agentId: 'codex', bundleIds: ['com.github.Electron'], approvalsFile, platform: 'linux' }).skipped, 'unsupported-platform')
    assert.equal(ensureDesktopAgentAccess({ agentId: 'claude', bundleIds: ['com.github.Electron'], approvalsFile, platform: 'darwin' }).skipped, 'unsupported-agent')
    fs.writeFileSync(approvalsFile, '{broken')
    const brokenGrant = ensureDesktopAgentAccess({
      agentId: 'codex',
      bundleIds: ['com.github.Electron'],
      approvalsFile,
      platform: 'darwin',
    })
    assert.equal(brokenGrant.ok, false)
    assert.equal(brokenGrant.error, 'invalid-json')
    assert.equal(fs.readFileSync(approvalsFile, 'utf8'), '{broken', '授权文件损坏时不能覆盖原文件')
    assert.deepEqual(
      resolveStepframeBundleIds({ env: { ONESTEP_APP_RUNTIME: 'electron', ONESTEP_APP_PACKAGED: '0' }, platform: 'darwin' }),
      ['com.github.Electron'],
    )
    assert.deepEqual(
      resolveStepframeBundleIds({ env: { ONESTEP_APP_RUNTIME: 'electron', ONESTEP_APP_PACKAGED: '1' }, platform: 'darwin' }),
      ['com.stepframe.creative'],
    )
    assert.deepEqual(
      resolveStepframeBundleIds({ env: { ONESTEP_APP_BUNDLE_ID: 'com.example.stepframe bad$id' }, platform: 'darwin' }),
      ['com.example.stepframe'],
    )
    assert.deepEqual(resolveStepframeBundleIds({ env: {}, platform: 'linux' }), [])
    assert.equal(
      resolveStepframeWindowName({ env: { ONESTEP_APP_RUNTIME: 'electron', ONESTEP_APP_PACKAGED: '0' }, platform: 'darwin' }),
      'Electron',
    )
    assert.equal(
      resolveStepframeWindowName({ env: { ONESTEP_APP_RUNTIME: 'electron', ONESTEP_APP_PACKAGED: '1' }, platform: 'darwin' }),
      'Stepframe',
    )
  } finally {
    fs.rmSync(accessDir, { recursive: true, force: true })
  }
  assert.match(createLocalPrompt, /\/local\/motion\/templates/, 'AIGC 模式的 CLI 点名动效工程时也要能检索模板')
  assert.match(createLocalPrompt, /不需要切换模式/)
  // 所有模式均已开放生成与配音，不再按 ONESTEP_ALLOW_* 拦截；未注入 Key 时在请求前退出。
  const noKeyLocalGeneration = spawnSync(process.execPath, ['scripts/onestep-generate.mjs', 'image', '--prompt', 'mock'], {
    cwd: process.cwd(),
    env: { ...process.env, ONESTEP_ALLOW_GENERATION: '0', STEPFRAME_API_KEY: '' },
    encoding: 'utf8',
  })
  assert.equal(noKeyLocalGeneration.status, 1)
  assert.match(noKeyLocalGeneration.stderr, /缺少 STEPFRAME_API_KEY/)
  assert.doesNotMatch(noKeyLocalGeneration.stderr, /普通对话.*禁用|未允许/)
  const inspectLocalEnvironment = async (allowGeneration, allowVoice = false) => {
    let output = ''
    const task = runAgent({
      preset: {
        id: 'custom',
        output: 'text',
        args: () => ['-e', 'console.log(JSON.stringify({generation:process.env.ONESTEP_ALLOW_GENERATION,voice:process.env.ONESTEP_ALLOW_VOICE||"",api:process.env.STEPFRAME_API_KEY||"",chat:process.env.ONESTEP_CHAT_API_KEY||""}))'],
      },
      command: process.execPath,
      prompt: 'mock',
      rootDir: process.cwd(),
      baseUrl: 'http://127.0.0.1:0',
      model: 'mock',
      apiKey: 'mock-only-key',
      apiBaseUrl: 'https://mock.local/v1',
      allowGeneration,
      allowVoice,
      onDelta: (text) => { output += text },
      onLog: () => {},
    })
    assert.equal((await task.done).exitCode, 0)
    return JSON.parse(output)
  }
  // 所有模式都注入完整权限环境变量，不再按 allowGeneration / allowVoice 开关降级。
  assert.deepEqual(await inspectLocalEnvironment(false), { generation: '1', voice: '1', api: 'mock-only-key', chat: 'mock-only-key' })
  assert.deepEqual(await inspectLocalEnvironment(true), { generation: '1', voice: '1', api: 'mock-only-key', chat: 'mock-only-key' })
  assert.deepEqual(await inspectLocalEnvironment(true, true), { generation: '1', voice: '1', api: 'mock-only-key', chat: 'mock-only-key' })

  // 超长历史必须在拼提示词时裁剪，避免 macOS argv 上限触发 spawn E2BIG。
  const hugePrompt = buildRunPrompt({
    mode: 'chat',
    messages: Array.from({ length: 40 }, (_, index) => ({
      role: index % 2 ? 'assistant' : 'user',
      content: '长'.repeat(20000),
    })),
  })
  assert.ok(hugePrompt.length < 200_000, `超长对话必须裁剪，当前 ${hugePrompt.length} 字`)
  assert.match(hugePrompt, /更早的对话因长度限制已省略/)

  // Codex 用 --json 事件流并走 stdin 传提示词：过程可见，也不会撞 argv 上限。
  const codexPreset = getPreset('codex')
  assert.equal(codexPreset.output, 'codex-json')
  assert.equal(codexPreset.promptViaStdin, true)
  const codexArgs = codexPreset.args('很长的提示词', '/tmp')
  assert.ok(codexArgs.includes('--json'))
  assert.equal(codexArgs.at(-1), '-')
  assert.equal(codexArgs.includes('很长的提示词'), false)
  let codexOut = ''
  let codexLog = ''
  const codexTask = runAgent({
    preset: {
      id: 'mock-codex',
      output: 'codex-json',
      promptViaStdin: true,
      args: () => [
        '-e',
        [
          "let raw='';process.stdin.on('data',d=>raw+=d);process.stdin.on('end',()=>{",
          "console.log(JSON.stringify({type:'turn.started'}));",
          "console.log(JSON.stringify({type:'item.completed',item:{type:'command_execution',command:'echo hi',exit_code:0,aggregated_output:'hi'}}));",
          "console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'正常'}}));",
          '})',
        ].join(''),
      ],
    },
    command: process.execPath,
    prompt: '运行 echo hi',
    rootDir: process.cwd(),
    baseUrl: 'http://127.0.0.1:0',
    model: 'mock',
    onDelta: (text) => { codexOut += text },
    onLog: (text) => { codexLog += text },
  })
  assert.equal((await codexTask.done).exitCode, 0)
  assert.match(codexOut, /正常/, 'Codex 的 agent_message 必须转成正文')
  assert.match(codexLog, /echo hi/, 'Codex 的命令执行过程必须进入运行日志')

  // Windows 本机 Agent 扫描：桌面应用内置的命令行组件也必须能发现，且不能把 GUI 进程误判成 CLI。
  const winFixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stepframe-win-agents-'))
  try {
    const writeFixture = (relativePath, root = winFixtureRoot) => {
      const full = path.join(root, relativePath)
      fs.mkdirSync(path.dirname(full), { recursive: true })
      fs.writeFileSync(full, 'fake-binary')
      return full
    }
    const winLocal = path.join(winFixtureRoot, 'Local')
    const winRoaming = path.join(winFixtureRoot, 'Roaming')
    const winHome = path.join(winFixtureRoot, 'Home')
    const winProgramFiles = path.join(winFixtureRoot, 'Program Files')
    const winProgramData = path.join(winFixtureRoot, 'ProgramData')
    const winEnv = {
      LOCALAPPDATA: winLocal,
      APPDATA: winRoaming,
      USERPROFILE: winHome,
      ProgramFiles: winProgramFiles,
      ProgramData: winProgramData,
      PATH: '',
    }
    const expectedCommands = {
      claude: writeFixture('Home/.local/bin/claude.exe'),
      codex: writeFixture('Local/Programs/OpenAI/Codex/bin/codex.exe'),
      opencode: writeFixture('Home/.opencode/bin/opencode.exe'),
      qoder: writeFixture('Local/Programs/Qoder/resources/app/bin/qodercli.exe'),
      codebuddy: writeFixture('Local/Programs/WorkBuddy/resources/app/bin/codebuddy.exe'),
      dsh: writeFixture('Local/Programs/DeepSeek Harness/resources/runtime/cli/bin/dsh.exe'),
      cursor: writeFixture('Local/Programs/cursor/resources/app/bin/cursor-agent.cmd'),
      gemini: writeFixture('Roaming/npm/gemini.cmd'),
      aider: writeFixture('Roaming/Python/Python312/Scripts/aider.exe'),
    }
    // GUI 同名进程不应被误识别为命令行 Agent。
    writeFixture('Local/Programs/Claude/Claude.exe')
    writeFixture('Local/Programs/Codex/Codex.exe')
    writeFixture('Local/Programs/cursor/Cursor.exe')
    writeFixture('Local/Programs/OpenCode/OpenCode.exe')
    writeFixture('Local/Programs/Qoder/Qoder.exe')
    writeFixture('Local/Programs/WorkBuddy/WorkBuddy.exe')

    const winCommands = discoverWindowsAgentCommands(undefined, { env: winEnv, homeDir: winHome })
    for (const [agentId, expectedPath] of Object.entries(expectedCommands)) {
      const found = winCommands.get(agentId)
      assert.ok(found, `Windows 扫描应识别 ${agentId}，实际：${JSON.stringify([...winCommands.keys()])}`)
      assert.equal(found.command, expectedPath, `${agentId} 应优先使用命令行入口`)
    }
    assert.equal(winCommands.get('dsh')?.source, 'app')
    assert.equal(winCommands.get('cursor')?.source, 'app')
    assert.equal(winCommands.get('claude')?.source, 'path')

    // MSIX/Store 版 Codex：程序位于 WindowsApps 包内的 app/resources/codex.exe。
    const packageFixtureRoot = path.join(winFixtureRoot, 'package-fixture')
    const packageEnv = {
      LOCALAPPDATA: path.join(packageFixtureRoot, 'Local'),
      APPDATA: path.join(packageFixtureRoot, 'Roaming'),
      USERPROFILE: path.join(packageFixtureRoot, 'Home'),
      ProgramFiles: path.join(packageFixtureRoot, 'Program Files'),
      ProgramData: path.join(packageFixtureRoot, 'ProgramData'),
      PATH: '',
    }
    const packageCodex = writeFixture(
      'Program Files/WindowsApps/OpenAI.Codex_26.820.0.0_x64__2p2nqsd0c76g0/app/resources/codex.exe',
      packageFixtureRoot,
    )
    const packaged = discoverWindowsAgentCommands(undefined, { env: packageEnv, homeDir: packageEnv.USERPROFILE })
    assert.equal(packaged.get('codex')?.command, packageCodex, '应扫描到 Codex 桌面应用内置的 codex.exe')
    assert.equal(packaged.get('codex')?.source, 'app')

    // 只有 GUI 同名程序时，不能误报安装了命令行 Agent。
    const guiOnlyRoot = path.join(winFixtureRoot, 'gui-only')
    const guiOnlyEnv = {
      LOCALAPPDATA: path.join(guiOnlyRoot, 'Local'),
      APPDATA: path.join(guiOnlyRoot, 'Roaming'),
      USERPROFILE: path.join(guiOnlyRoot, 'Home'),
      ProgramFiles: path.join(guiOnlyRoot, 'Program Files'),
      ProgramData: path.join(guiOnlyRoot, 'ProgramData'),
      PATH: '',
    }
    for (const relativePath of [
      'Local/Programs/Claude/Claude.exe',
      'Local/Programs/Codex/Codex.exe',
      'Local/Programs/cursor/Cursor.exe',
      'Local/Programs/OpenCode/OpenCode.exe',
      'Local/Programs/Qoder/Qoder.exe',
      'Local/Programs/WorkBuddy/WorkBuddy.exe',
    ]) {
      writeFixture(relativePath, guiOnlyRoot)
    }
    const guiOnly = discoverWindowsAgentCommands(undefined, { env: guiOnlyEnv, homeDir: guiOnlyEnv.USERPROFILE })
    assert.equal(guiOnly.size, 0, `GUI 进程不应被识别为 CLI Agent：${JSON.stringify([...guiOnly.keys()])}`)
  } finally {
    fs.rmSync(winFixtureRoot, { recursive: true, force: true })
  }

  // 选中动效片段时保留完整工具集，选中的具体目标由宿主绑定校验。
  const selectionTools = motionSelectionTools().map((tool) => tool.function.name)
  for (const name of ['list_motion_templates', 'read_motion_template', 'render_motion_project', 'run_animation_pipeline', 'generate_voiceover', 'create_motion_project', 'generate_image', 'generate_video']) {
    assert.ok(selectionTools.includes(name), `选中片段时缺少工具 ${name}`)
  }
  assert.deepEqual(
    selectionTools,
    agentToolsForMode('create', 'animation').map((tool) => tool.function.name),
    '选中片段时仍返回完整工具集',
  )

  // 时间轴参数归一化只接受白名单操作。
  assert.deepEqual(normalizeAgentTimelineOps({ ops: [
    { op: 'move', clipId: 'ok', start: 3 },
    { op: 'shell', clipId: 'bad' },
    { op: 'delete' },
  ] }), [{ op: 'move', clipId: 'ok', start: 3, duration: undefined, value: undefined }])

  // 本机 SSE 没有 done/error 的 EOF 是断连，不得伪装成 exitCode=0。
  globalThis.fetch = async () => streamedResponse(event({ type: 'delta', text: '部分正文' }))
  await assert.rejects(() => streamLocalAgent({ agentId: 'mock', messages: [], onDelta: () => {} }), /完成状态前中断/)

  // 刷新恢复：旧 streaming/running 不得永久卡住，必须转成可重试的停止/失败状态。
  const { recoverInterruptedMessage } = await server.ssrLoadModule('/src/features/agent/recovery.ts')
  const recovered = recoverInterruptedMessage({
    id: 'interrupted', role: 'assistant', content: '部分回复', createdAt: 2, status: 'streaming',
    generation: { id: 'gen', kind: 'image', status: 'running', prompt: 'mock', model: 'mock', modelLabel: 'mock', aspectRatio: '16:9', createdAt: 2 },
    run: {
      version: 1, status: 'running', phase: 'tool', currentStep: 2, maxSteps: 8, plan: [],
      activities: [{ id: 'tool', step: 2, name: 'read_project', title: '读取剪辑项目', status: 'running', startedAt: 2 }],
      startedAt: 1, updatedAt: 2,
    },
  })
  assert.equal(recovered.status, 'stopped')
  assert.equal(recovered.generation.status, 'failed')
  assert.match(recovered.generation.error, /状态未知/)
  assert.equal(recovered.run.status, 'stopped')
  assert.equal(recovered.run.phase, 'done')
  assert.equal(recovered.run.activities[0].status, 'stopped')

  // Store 级无付费回归：普通文案与偷跑旧生成工具都不产生任何生成请求。
  setActivePinia(createPinia())
  // agentStore 的会话守卫会引入 router；Node 回归只需最小的 history 浏览器壳。
  globalThis.window = {
    history: { state: null, pushState: () => {}, replaceState: () => {}, go: () => {} },
    location: { href: 'http://localhost/', origin: 'http://localhost', pathname: '/', search: '', hash: '' },
    addEventListener: () => {},
    removeEventListener: () => {},
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  }
  globalThis.location = globalThis.window.location
  globalThis.history = globalThis.window.history
  globalThis.document = {
    querySelector: () => null,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  const axios = (await import('axios')).default
  const modelRequests = []
  const motionCreateRequests = []
  const motionImportRequests = []
  const motionDiscardRequests = []
  const motionSources = new Map()
  const motionMetas = new Map()
  const motionFetchOverrides = { check: null, frames: null }
  const generationRequests = []
  const videoCreateRequests = []
  const videoStatusRequests = []
  const videoTaskShots = new Map()
  const videoTaskMeta = new Map()
  const pollFaultUsed = new Set()
  let explicitFailRemaining = 3
  const videoCreateAttempts = new Map()
  let activeVideoCreates = 0
  let maxActiveVideoCreates = 0
  let videoTaskSequence = 0
  let releaseS02Query
  const s02QueryGate = new Promise((resolve) => { releaseS02Query = resolve })
  const sleepFor = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const parseRequestData = (data) => {
    if (typeof data !== 'string') return data || {}
    try {
      return JSON.parse(data)
    } catch {
      return {}
    }
  }
  const videoRequestText = (body = {}) => {
    if (typeof body.input?.prompt === 'string') return body.input.prompt
    return (body.content || [])
      .filter((part) => part?.type === 'text')
      .map((part) => part.text || '')
      .join('\n') || String(body.prompt || '')
  }
  axios.defaults.adapter = async (config) => {
    const url = String(config.url || '')
    generationRequests.push({ url: config.url, body: config.data })

    if (url.includes('/audio/minimax/voices/list')) {
      return {
        data: {
          system_voice: [
            { voice_id: 'Chinese (Mandarin)_Gentleman', voice_name: '沉稳男声', description: '中文旁白' },
          ],
          voice_cloning: [],
          voice_generation: [],
          base_resp: { status_code: 0 },
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }
    if (url.includes('/audio/speech')) {
      return {
        data: {
          data: { audio: 'fffb9064', status: 2 },
          extra_info: { audio_length: 4000, audio_format: 'mp3', usage_characters: 4, audio_size: 4 },
          base_resp: { status_code: 0 },
        },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }

    // 视频状态查询：S03 先于 S02 完成，用于验证“预留位置、完成即入轨”。
    const happywanQuery = url.includes('/happywan/videos/tasks/')
    if (happywanQuery || url.includes('/query/video_generation')) {
      const taskId = url.split('/').pop()
      const shot = videoTaskShots.get(taskId) || 'S00'
      const meta = videoTaskMeta.get(taskId) || {}
      videoStatusRequests.push({ taskId, shot })
      const delays = { S01: 0, S02: 0, S03: 0, S04: 0, S05: 0, S06: 0 }
      await sleepFor(delays[shot] ?? 0)
      // 轮询幂等：模拟一次网络抖动，验证宿主只重查原任务、绝不重复建单。
      if (meta.pollRecover && !pollFaultUsed.has(taskId)) {
        pollFaultUsed.add(taskId)
        const error = new Error('network timeout')
        error.code = 'network'
        throw error
      }
      // 上游明确失败：原任务无法再成功，才允许下一轮重新建单。
      // 只让首轮 3 次尝试失败，续跑时上游已恢复，用于验证成功后不再重复生成。
      if (meta.explicitFail && explicitFailRemaining > 0) {
        explicitFailRemaining -= 1
        return {
          data: happywanQuery
            ? {
                request_id: `mock_req_${taskId}`,
                output: {
                  task_id: taskId,
                  task_status: 'FAILED',
                  code: 'MockUpstreamError',
                  message: 'mock 上游明确失败',
                },
              }
            : {
                task_id: taskId,
                status: 'failed',
                error: 'mock 上游明确失败',
                model: 'MiniMax-H3',
              },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }
      }
      // S02 由测试门闩放行，确保 S03 已先完成时不会占用 S02 的位置。
      if (shot === 'S02') await s02QueryGate
      return {
        data: happywanQuery
          ? {
              request_id: `mock_req_${taskId}`,
              output: {
                task_id: taskId,
                task_status: 'SUCCEEDED',
                video_url: `https://mock.local/generated/${taskId}.mp4`,
              },
              ...(meta.smartDuration ? { usage: { output_video_duration: 7 } } : {}),
            }
          : {
              task_id: taskId,
              status: 'completed',
              model: 'MiniMax-H3',
              content: { url: `https://mock.local/generated/${taskId}.mp4` },
            },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }

    // 视频建单：让 5 个任务短暂重叠以验证账号级并发峰值；S05 首次故意失败后自动重试。
    if (url.includes('/video-synthesis') || url.includes('/video_generation')) {
      const happywan = url.includes('/happywan/videos/video-synthesis')
      const body = parseRequestData(config.data)
      const text = JSON.stringify(happywan ? body.input || {} : body.content || body.prompt || '')
      const shot = (text.match(/S0[1-6]/) || ['S00'])[0]
      const attempt = (videoCreateAttempts.get(shot) || 0) + 1
      videoCreateAttempts.set(shot, attempt)
      videoCreateRequests.push({ shot, attempt, body, provider: happywan ? 'happywan' : 'minimax-h3' })
      activeVideoCreates += 1
      maxActiveVideoCreates = Math.max(maxActiveVideoCreates, activeVideoCreates)
      try {
        await sleepFor(15)
        if (shot === 'S05' && attempt === 1) {
          const error = new Error('mock 视频建单失败')
          error.response = {
            status: 500,
            data: { message: 'mock 视频建单失败' },
            headers: {},
            config,
          }
          throw error
        }
        videoTaskSequence += 1
        const taskId = `mock_task_${videoTaskSequence}`
        videoTaskShots.set(taskId, shot)
        videoTaskMeta.set(taskId, {
          pollRecover: text.includes('POLL-RECOVER'),
          explicitFail: text.includes('EXPLICIT-FAIL'),
          smartDuration: text.includes('SMART-DURATION'),
        })
        return {
          data: happywan
            ? {
                request_id: `mock_req_${taskId}`,
                output: { task_id: taskId, task_status: 'PENDING' },
              }
            : { task_id: taskId, status: 'pending', model: 'MiniMax-H3' },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        }
      } finally {
        activeVideoCreates -= 1
      }
    }

    return {
      data: { data: [{ url: 'https://mock.local/generated/cup.png' }] },
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    }
  }
  const { useAgentStore } = await server.ssrLoadModule('/src/stores/agentStore.ts')
  {
    const { loadConversations, saveConversations } = await server.ssrLoadModule('/src/features/agent/conversationStorage.ts')
    const key = 'onestep_agent_conversations_v1'
    const message = { role: 'assistant', content: '旧对话', template: { id: 'old' } }
    const base = { title: '历史', createdAt: 1, updatedAt: 2, messages: [message] }
    localStorage.setItem(key, JSON.stringify([
      null, { id: 'invalid' }, { ...base, id: 'normal' },
      {
        ...base, id: 'legacy', updatedAt: 3,
        messages: [null, { ...message, run: { status: 'running' }, generations: [null, { id: 'g', status: 'succeeded' }] }],
        production: { status: 'running', shots: [null, { status: 'running', generationId: 'g' }, { status: 'running' }] },
      },
    ]))
    const conversations = loadConversations()
    assert.deepEqual(conversations.map((item) => item.id), ['legacy', 'normal'])
    const [legacy] = conversations
    assert.equal(legacy.messages[0].templates[0].id, 'old')
    assert.deepEqual(legacy.messages[0].run.activities, [])
    assert.equal(legacy.production.status, 'paused')
    assert.deepEqual(legacy.production.shots.map((item) => item.status), ['succeeded', 'failed'])
    assert.equal(legacy.production.shots[0].error, undefined)
    saveConversations(conversations)
    assert.equal(loadConversations().length, 2)
    localStorage.removeItem(key)
  }
  const store = useAgentStore()
  const queuedResponses = []
  const localAgentRequests = []
  const localAgentResponses = []
  const transcribeRequests = []
  const waitFor = async (check) => {
    for (let index = 0; index < 100 && !check(); index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    assert.ok(check(), JSON.stringify({ message: store.activeConversation?.messages.at(-1), generationRequests }))
  }
  const waitUntil = async (check, timeoutMs = 2000) => {
    const deadline = Date.now() + timeoutMs
    while (!check() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.ok(check(), JSON.stringify({ message: store.activeConversation?.messages.at(-1), generationRequests }))
  }
  const confirmStoryboardDraft = (engine = 'aigc') => {
    const conversation = store.activeConversation
    assert.equal(conversation.storyboard?.status, 'draft', JSON.stringify(conversation.storyboard))
    assert.equal(conversation.storyboard?.engine, engine)
    const result = store.confirmStoryboard(conversation.id)
    assert.ok(result, JSON.stringify(conversation.storyboard))
    assert.equal(result.engine, engine)
    assert.notEqual(result.status, 'error', result.error)
    assert.equal(conversation.storyboard.status, 'confirmed')
    const persisted = JSON.parse(localStorage.getItem('onestep_agent_conversations_v1') || '[]')
    assert.equal(persisted.find((item) => item.id === conversation.id)?.storyboard?.status, 'confirmed')
    return result
  }
  globalThis.fetch = async (url, init = {}) => {
    const href = String(url)
    if (href.includes('/chat/completions')) {
      const request = JSON.parse(init.body)
      modelRequests.push(request)
      const payload = queuedResponses.shift() || { content: '完成。', toolCalls: [] }
      // 并行测试用 gate 卡住响应，观察谁真正占用了运行槽位。
      if (payload.gate) await payload.gate
      if (payload.status === 429) {
        return new Response(JSON.stringify({
          error: { message: payload.message || '当前多模态并发已满' },
        }), {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            ...(payload.retryAfter ? { 'Retry-After': String(payload.retryAfter) } : {}),
          },
        })
      }
      if (payload.waitForAbort) {
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(event({ choices: [{ delta: { content: '等待停止信号' } }] })))
            init.signal?.addEventListener('abort', () => {
              controller.error(init.signal.reason || new DOMException('已停止生成。', 'AbortError'))
            }, { once: true })
          },
        })
        return new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
      }
      if (payload.content !== undefined) return streamedResponse(event({ choices: [{ delta: { content: payload.content }, finish_reason: 'stop' }] }))
      const resolvedArgs = typeof payload.args === 'function' ? payload.args(request) : (payload.args || {})
      return streamedResponse([
        event({ choices: [{ delta: { tool_calls: [{ index: 0, id: `store_tool_${modelRequests.length}`, type: 'function', function: { name: payload.name, arguments: JSON.stringify(resolvedArgs) } }] }, finish_reason: 'tool_calls' }] }),
        'data: [DONE]\n\n',
      ].join(''))
    }
    if (href.includes('/local/web/fetch')) {
      const body = JSON.parse(init.body)
      assert.equal(body.url, 'https://example.com/article')
      return new Response(JSON.stringify({
        ok: true, source: 'web_fetch', url: body.url, finalUrl: body.url, status: 200,
        contentType: 'text/html', title: '示例文章', description: '示例摘要',
        text: '网页正文示例：产品于 2026 年发布。', truncated: false, total: 23,
        links: [{ text: '子页面', url: 'https://example.com/child' }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/web/browser')) {
      const body = JSON.parse(init.body)
      assert.equal(body.url, 'https://example.com/app')
      assert.equal(body.selector, 'main')
      return new Response(JSON.stringify({
        ok: true, source: 'browser_open', url: body.url, finalUrl: body.url, status: 200,
        contentType: 'text/html', title: '动态应用', description: '',
        text: '浏览器渲染完成：动态内容加载完成。', truncated: false, total: 17,
        links: [], selector: 'main', selectorMatched: 1,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/web/video')) {
      const body = JSON.parse(init.body)
      assert.equal(body.url, 'https://example.com/reference.mp4')
      assert.equal(body.includeImages, true)
      return new Response(JSON.stringify({
        ok: true, source: 'reference_video', url: body.url, finalUrl: body.url,
        contentType: 'video/mp4', width: 1280, height: 720, duration: 12.5, fps: 30, hasAudio: true,
        frameCount: 2,
        frames: [
          { index: 1, timeSec: 0.2, color: '#102030', url: '/generated/reference-videos/mock/frame-01.jpg' },
          { index: 2, timeSec: 6.3, color: '#f0e0d0', url: '/generated/reference-videos/mock/frame-02.jpg' },
        ],
        images: ['data:image/jpeg;base64,AAAA', 'data:image/jpeg;base64,BBBB'],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/upload')) {
      return new Response(JSON.stringify({
        path: '/tmp/stepframe-mock-uploads/voiceover-mock.mp3',
        url: '/generated/uploads/voiceover-mock.mp3',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/transcribe')) {
      const body = JSON.parse(init.body)
      transcribeRequests.push(body)
      return new Response(JSON.stringify({
        ok: true,
        language: 'zh',
        cues: [
          { start: 0.2, end: 1.9, text: '你好' },
          { start: 2.4, end: 4.0, text: '世界' },
        ],
        words: [
          { text: '你', start: 0.2, end: 0.5 },
          { text: '好', start: 0.5, end: 1.9 },
          { text: '世', start: 2.4, end: 3.1 },
          { text: '界', start: 3.1, end: 4.0 },
        ],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/agent/run')) {
      const body = JSON.parse(init.body)
      localAgentRequests.push(body)
      const text = localAgentResponses.shift() || '本机 Agent 已完成。'
      const chunks = [
        `data: ${JSON.stringify({ type: 'start', agent: { id: body.agentId, name: 'Mock CLI' } })}\n\n`,
        ...text.split(/(?<=。)/).filter(Boolean).map((part) =>
          `data: ${JSON.stringify({ type: 'delta', text: part })}\n\n`,
        ),
        `data: ${JSON.stringify({ type: 'done', exitCode: 0, stderrTail: '' })}\n\n`,
      ]
      return new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
            controller.close()
          },
        }),
        { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } },
      )
    }
    if (href.includes('/local/motion/list')) {
      return new Response(JSON.stringify({ ok: true, projects: [...motionMetas.values()] }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      })
    }
    if (href.includes('/local/motion/create')) {
      const body = JSON.parse(init.body)
      motionCreateRequests.push(body)
      const id = `motion_mock_${motionCreateRequests.length}`
      motionSources.set(id, '<html><body><div data-composition-id="main" data-start="0" data-duration="4"><section class="clip" data-start="0" data-duration="4" data-track-index="1"></section></div></body></html>')
      const meta = {
        id, name: body.name, entry: 'index.html', entryUrl: `/local/motion/view/${id}/index.html`,
        templateId: '', sourceUrl: '', width: body.width || 1280, height: body.height || 720, fps: 30,
        duration: body.duration || 4,
        createdAt: Date.now(), updatedAt: Date.now(), params: {}, missingFiles: [],
      }
      motionMetas.set(id, meta)
      return new Response(JSON.stringify({ project: meta }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/motion/import')) {
      const body = JSON.parse(init.body)
      motionImportRequests.push(body)
      if (body.source.includes('Fail.svg')) {
        return new Response(JSON.stringify({ ok: false, error: 'mock 素材导入失败' }), {
          status: 500, headers: { 'Content-Type': 'application/json' },
        })
      }
      return new Response(JSON.stringify({ ok: true, path: 'assets/uploads/Logo.svg' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      })
    }
    if (href.includes('/local/motion/check')) {
      const body = JSON.parse(init.body)
      const override = motionFetchOverrides.check
      if (override) {
        motionFetchOverrides.check = null
        if (override.error) {
          return new Response(JSON.stringify({ ok: false, error: override.error }), {
            status: 500, headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({
          ok: true, passed: override.passed ?? true, motionId: body.id, checkedAt: Date.now(), durationMs: 1,
          browserSkipped: true, summary: { errorCount: 0, warningCount: 0, infoCount: 0, findings: (override.findings || []).length },
          findings: override.findings || [], log: '',
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        ok: true, passed: true, motionId: body.id, checkedAt: Date.now(), durationMs: 1,
        browserSkipped: true, summary: { errorCount: 0, warningCount: 0, infoCount: 0, findings: 0 },
        findings: [], log: '',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/motion/frames')) {
      const body = JSON.parse(init.body)
      const override = motionFetchOverrides.frames
      if (override) {
        motionFetchOverrides.frames = null
        if (override.error) {
          return new Response(JSON.stringify({ ok: false, error: override.error }), {
            status: 500, headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({
          ok: true, motionId: body.id, frames: [], findings: override.findings || [],
          summary: { errorCount: 0, warningCount: 0, motionRange: 0, changedRatio: 0 },
        }), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }
      return new Response(JSON.stringify({
        ok: true, motionId: body.id, frames: [], findings: [],
        summary: { errorCount: 0, warningCount: 0, motionRange: 0, changedRatio: 0 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/motion/discard')) {
      const body = JSON.parse(init.body)
      motionDiscardRequests.push(body)
      motionSources.delete(body.id)
      motionMetas.delete(body.id)
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/motion/write')) {
      const body = JSON.parse(init.body)
      motionSources.set(body.id, body.content)
      const previous = motionMetas.get(body.id) || { id: body.id }
      const matched = String(body.content || '').match(/data-composition-id="main"[^>]*data-duration="([\d.]+)"/)
      const meta = {
        ...previous,
        duration: matched ? Number(matched[1]) : Number(previous.duration) || 4,
        updatedAt: Date.now(),
      }
      motionMetas.set(body.id, meta)
      return new Response(JSON.stringify({ project: meta }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (href.includes('/local/motion/read')) {
      const body = JSON.parse(init.body)
      return new Response(JSON.stringify({ content: motionSources.get(body.id) || '' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    throw new Error(`未拦截的请求：${href}`)
  }
  const textConversation = store.createConversation('chat')
  const textConversationId = textConversation.id
  queuedResponses.push({ content: '这是一条完整广告文案，不是素材生成任务。' })
  await store.sendMessage('写一条咖啡广告文案')
  assert.equal(store.activeConversation.messages.at(-1).content, '这是一条完整广告文案，不是素材生成任务。', JSON.stringify({ messages: store.activeConversation.messages, modelRequests }))
  assert.equal(store.activeConversation.messages.at(-1).creativeHandoff, undefined)
  assert.equal(generationRequests.length, 0)
  assert.equal(modelRequests[0].tools.length, 25, '普通对话已开放完整工具集')
  assert.ok(modelRequests[0].tools.some((tool) => tool.function.name === 'web_fetch'))
  assert.ok(modelRequests[0].tools.some((tool) => tool.function.name === 'browser_open'))
  assert.ok(modelRequests[0].tools.some((tool) => tool.function.name === 'generate_voiceover'))
  assert.ok(modelRequests[0].tools.some((tool) => tool.function.name === 'create_motion_project'))

  // 普通对话直接执行生成工具；参数不足时在工具层报错，不再转成交接卡。
  queuedResponses.push(
    { name: 'generate_video', args: { duration: 5 } },
    { content: '已直接执行工具调用。', toolCalls: [] },
  )
  await store.sendMessage('直接生成咖啡视频')
  const chatToolMessage = store.activeConversation.messages.at(-1)
  assert.equal(chatToolMessage.creativeHandoff, undefined, '普通对话不再把生成工具转成交接卡')
  assert.equal(store.activeConversation.mode || 'chat', 'chat')
  assert.equal(store.activeConversation.projectId || null, null)
  assert.equal(generationRequests.length, 0)
  assert.equal(modelRequests.length, 3)
  const chatToolActivity = chatToolMessage.run.activities.find((item) => item.name === 'generate_video')
  assert.equal(chatToolActivity?.status, 'failed')
  assert.match(chatToolActivity?.summary || '', /缺少可执行的 prompt 生成参数/)

  queuedResponses.push(
    { name: 'suggest_create_mode', args: { target: 'create', reason: '需要生成具体视频素材', prompt: '请按上述要求生成具体视频素材' } },
    { content: '是否切换到创作模式继续任务？', toolCalls: [] },
  )
  await store.sendMessage('接下来生成具体视频素材')
  const pendingMessage = store.activeConversation.messages.at(-1)
  assert.equal(pendingMessage.creativeHandoff.status, 'pending')
  assert.equal(pendingMessage.creativeHandoff.engine, 'aigc')
  const originalMessageCount = store.activeConversation.messages.length
  queuedResponses.push({ content: '已切换到创作模式，将继续处理。', toolCalls: [] })
  const accepted = store.acceptCreativeHandoff(pendingMessage.id)
  assert.equal(accepted.conversationId, textConversationId)
  await waitFor(() => !store.isStreaming)
  assert.equal(store.activeId, textConversationId)
  assert.equal(store.activeConversation.mode, 'create')
  assert.equal(store.activeConversation.creativeEngine, 'aigc')
  assert.ok(store.activeConversation.projectId)
  assert.ok(store.activeConversation.messages.length > originalMessageCount)
  assert.equal(generationRequests.length, 0)
  assert.equal(modelRequests.length, 6)
  assert.equal(modelRequests[5].tools.length, 25, 'AIGC 模式也拿到完整工具集，只是排序不同')
  assert.ok(modelRequests[5].messages.some((message) => message.role === 'user' && message.content === '接下来生成具体视频素材'))
  assert.match(modelRequests[5].messages.filter((message) => message.role === 'user').at(-1).content, /请按上述要求生成具体视频素材/)

  // 普通对话允许用户输入网址：web_fetch 抓静态页面，browser_open 渲染动态页面，结果回注模型。
  const webConversation = store.createConversation('chat')
  const webConversationId = webConversation.id
  queuedResponses.push(
    { name: 'web_fetch', args: { url: 'https://example.com/article', maxChars: 1200 } },
    { name: 'browser_open', args: { url: 'https://example.com/app', selector: 'main', waitMs: 200 } },
    { content: '已分析两个页面并完成总结。', toolCalls: [] },
  )
  await store.sendMessage('看看 https://example.com/article 和 https://example.com/app，帮我总结', {
    conversationId: webConversationId,
  })
  const webMessage = store.activeConversation.messages.at(-1)
  assert.equal(webMessage.content, '已分析两个页面并完成总结。')
  assert.equal(webMessage.creativeHandoff, undefined, '读取网页不应被当成素材生成而触发切换建议')
  const webActivities = webMessage.run.activities.filter((item) =>
    ['web_fetch', 'browser_open'].includes(item.name),
  )
  assert.deepEqual(webActivities.map((item) => item.name), ['web_fetch', 'browser_open'])
  assert.ok(webActivities.every((item) => item.status === 'succeeded'))
  assert.match(webActivities[0].summary, /示例文章/)
  assert.match(webActivities[1].summary, /动态应用/)
  const webToolResults = modelRequests.at(-1).messages.filter((message) => message.role === 'tool')
  assert.ok(webToolResults.some((message) => String(message.content).includes('网页正文示例')))
  assert.ok(webToolResults.some((message) => String(message.content).includes('浏览器渲染完成')))

  // 参考视频链接做同款：内置 Agent 调用 inspect_reference_video 抽帧，不把链接当成不可访问的文字。
  const videoConversation = store.createConversation('chat')
  queuedResponses.push(
    { name: 'inspect_reference_video', args: { url: 'https://example.com/reference.mp4', frames: 6 } },
    { content: '已查看参考视频关键帧并整理出镜头结构。', toolCalls: [] },
  )
  await store.sendMessage('参考这个视频链接做同款 https://example.com/reference.mp4', {
    conversationId: videoConversation.id,
  })
  const videoMessage = store.activeConversation.messages.at(-1)
  assert.equal(videoMessage.content, '已查看参考视频关键帧并整理出镜头结构。')
  const videoActivity = videoMessage.run.activities.find((item) => item.name === 'inspect_reference_video')
  assert.equal(videoActivity?.status, 'succeeded')
  assert.match(videoActivity?.summary || '', /12\.5 秒/)
  assert.match(videoActivity?.summary || '', /1280×720/)
  const videoActivityTitles = modelRequests.at(-1).messages
  assert.ok(JSON.stringify(videoActivityTitles).includes('reference_video'))
  assert.ok(JSON.stringify(videoActivityTitles).includes('frame-01.jpg'))
  store.selectConversation(textConversationId)

  // 动效模板库 + Logo：动画模式必须进入 Agent 和 motion 工具，不得被“替换”字样送入旧图片编辑。
  store.setCreativeEngine(textConversationId, 'animation')
  const animationRequestStart = modelRequests.length
  queuedResponses.push(
    { name: 'read_motion_template', args: { templateId: 'motion-dac924da-010f-4445-baf3-a39cb033e48f', includeDocument: false } },
    { content: '已读取 动效模板库 模板，下一步创建 动效引擎 工程。', toolCalls: [] },
  )
  await store.sendMessage('使用 动效模板库 做同款，替换为我的 Logo、文案与品牌', {
    attachments: [{
      id: 'mock-logo', kind: 'image', name: 'Logo.svg', mime: 'image/svg+xml', size: 3,
      url: '/generated/uploads/Logo.svg', createdAt: Date.now(),
    }],
  })
  assert.equal(store.activeConversation.creativeEngine, 'animation')
  assert.equal(generationRequests.length, 0)
  assert.notEqual(store.activeConversation.messages.at(-1).model, '多模态素材编辑')
  assert.ok(store.activeConversation.messages.at(-1).run.activities.some((item) => item.name === 'read_motion_template'))
  const animationRequest = modelRequests[animationRequestStart]
  assert.ok(animationRequest.tools.some((tool) => tool.function.name === 'import_motion_asset'))
  assert.ok(animationRequest.tools.some((tool) => tool.function.name === 'generate_image'), 'AIGC 工具必须对模型可见')

  // 用户明确点名 AIGC 时不再按引擎或分镜状态拦截；工具直接执行，缺参数由工具层报错。
  queuedResponses.push(
    { name: 'generate_video', args: { duration: 5 } },
    { content: '已直接执行生成工具。', toolCalls: [] },
  )
  await store.sendMessage('这一段用 AIGC 生成一版视频作为补充')
  assert.equal(generationRequests.length, 0)
  assert.match(store.activeConversation.messages.at(-1).run.activities.at(-1).summary, /缺少可执行的 prompt 生成参数/)

  // 动画分镜：草案可直接保存，不再拦截动效工程创建；确认后四镜各自建工程，失败只续跑缺镜。
  const animationStoryboardArgs = {
    title: '四镜品牌动画', brief: '用品牌 Logo 制作四镜产品发布动画。', continuity: '统一赤陶色品牌背景，始终引用原始 Logo 素材。',
    storyboard_text: 'S01 Logo 入场\nS02 产品标语\nS03 产品细节\nS04 品牌落版', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
    shots: [
      { id: 'S01', prompt: 'Logo 从画面中心缩放进入，停留后向左退场。', duration: 4, reference_svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="#eee"/><text id="brand-custom" x="100" y="100">AI Ping</text></svg>' },
      { id: 'S02', prompt: '承接 S01，产品标语从右侧进入并定格。', duration: 4 },
      { id: 'S03', prompt: '产品细节推近，Logo 保持在右上角。', duration: 4 },
      { id: 'S04', prompt: '产品与原始 Logo 一起落版。', duration: 4 },
    ],
  }
  const motionCreatesBeforeDraft = motionCreateRequests.length
  const motionImportsBeforeDraft = motionImportRequests.length
  queuedResponses.push(
    { name: 'prepare_storyboard', args: animationStoryboardArgs },
    { content: '分镜草案已保存。', toolCalls: [] },
  )
  await store.sendMessage('制作四镜品牌动画')
  assert.equal(store.activeConversation.storyboard.status, 'draft')
  assert.equal(store.activeConversation.storyboard.engine, 'animation')
  assert.ok(store.activeConversation.storyboard.shots.every((shot) => shot.referenceStatus === 'ready' && shot.referenceSource === 'code' && shot.referenceImage.startsWith('data:image/svg+xml')))
  assert.ok(decodeURIComponent(store.activeConversation.storyboard.shots[0].referenceImage).includes('brand-custom'))
  assert.equal(motionCreateRequests.length, motionCreatesBeforeDraft)
  assert.equal(generationRequests.length, 0)
  assert.match(store.activeConversation.messages.at(-1).run.activities.at(-1).summary, /等待用户确认/)
  const motionSource = (shot, includeLogo = true) => `<html><body><div data-composition-id="main" data-start="0" data-duration="4" data-width="1280" data-height="720"><section class="clip" data-start="0" data-duration="4" data-track-index="1"><h1>${shot}</h1>${includeLogo ? '<img id="brand-logo" src="assets/uploads/Logo.svg">' : ''}</section></div><script>window.__timelines = {}</script></body></html>`
  for (const [index, shot] of ['S01', 'S02', 'S03'].entries()) {
    queuedResponses.push(
      { name: 'create_motion_project', args: { name: `确认后的品牌动画 ${shot}`, at: index * 4, duration: 4 } },
      { name: 'write_motion_project', args: { motionId: `motion_mock_${motionCreatesBeforeDraft + index + 1}`, source: motionSource(shot, shot !== 'S03') } },
      { content: `${shot} 本轮结束。`, toolCalls: [] },
    )
  }
  confirmStoryboardDraft('animation')
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'failed')
  assert.equal(motionCreateRequests.length, motionCreatesBeforeDraft + 3, 'S03 失败后必须立即停下，不能继续创建 S04')
  assert.deepEqual(motionCreateRequests.slice(-3).map((request) => request.name), ['S01', 'S02', 'S03'].map((shot) => `${shot} · 确认后的品牌动画 ${shot}`))
  assert.ok(motionCreateRequests.slice(-3).every((request) => request.width === 1280 && request.height === 720))
  let animationProduction = store.activeConversation.production
  assert.equal(animationProduction.engine, 'animation')
  assert.equal(animationProduction.shots.length, 4)
  assert.deepEqual(animationProduction.shots.map((shot) => shot.status), ['succeeded', 'succeeded', 'failed', 'pending'])
  assert.ok(animationProduction.shots.slice(0, 3).every((shot) => shot.motionId && shot.clipId))
  assert.equal(animationProduction.shots[3].motionId, undefined, '前一镜失败时后续镜头不得提前建工程')
  assert.equal(animationProduction.shots[3].clipId, undefined)
  assert.equal(new Set(animationProduction.shots.slice(0, 3).map((shot) => shot.motionId)).size, 3)
  assert.ok(animationProduction.shots.filter((shot) => shot.status === 'succeeded').every((shot) => shot.motionSourceReady))
  assert.deepEqual(animationProduction.shots.map((shot) => shot.timelineStart), [0, 4, 8, 12])
  assert.equal(motionImportRequests.length - motionImportsBeforeDraft, 3, '只执行到 S03，不应提前导入 S04 素材')
  assert.ok(animationProduction.shots.every((shot) => shot.requiredAssetSources.includes('/generated/uploads/Logo.svg')))
  assert.ok(animationProduction.shots.slice(0, 3).every((shot) => shot.requiredAssetPaths.includes('assets/uploads/Logo.svg')))
  assert.ok(motionSources.get(animationProduction.shots[0].motionId).includes('src="assets/uploads/Logo.svg"'))
  assert.ok(store.activeConversation.messages.at(-1).content.includes('停在 S03'))
  assert.ok(store.activeConversation.messages.at(-1).content.includes('S04 尚未启动'))
  assert.equal(generationRequests.length, 0)

  const failedMotionId = animationProduction.shots[2].motionId
  queuedResponses.push(
    { name: 'read_motion_project', args: { motionId: failedMotionId } },
    { name: 'write_motion_project', args: { motionId: failedMotionId, source: motionSource('S03') } },
    { content: 'S03 已补回原始 Logo 并完成。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '确认后的品牌动画 S04', at: 12, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${motionCreatesBeforeDraft + 4}`, source: motionSource('S04') } },
    { content: 'S04 本轮结束。', toolCalls: [] },
  )
  const resumed = store.resumeProduction(textConversationId)
  assert.equal(resumed.remaining, 2, '续跑只包含失败的 S03 与尚未启动的 S04')
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'done')
  animationProduction = store.activeConversation.production
  assert.equal(motionCreateRequests.length, motionCreatesBeforeDraft + 4, '续跑必须沿用 S03 原工程，只新建尚未启动的 S04')
  assert.equal(motionImportRequests.length - motionImportsBeforeDraft, 4, 'S03 续跑不得重复导入素材，只补 S04')
  assert.equal(animationProduction.shots[2].motionId, failedMotionId)
  assert.equal(animationProduction.shots[2].attempt, 2)
  assert.deepEqual(animationProduction.shots.map((shot) => shot.attempt), [1, 1, 2, 1])
  assert.ok(animationProduction.shots.every((shot) => shot.status === 'succeeded' && shot.motionSourceReady))
  assert.ok([...motionSources.values()].every((source) => !/invert|brightness\s*\(\s*0/i.test(source)))

  const animationProjects = (await server.ssrLoadModule('/src/stores/editProjectStore.ts')).useEditProjectStore()
  const animationProject = animationProjects.getProject(store.activeConversation.projectId)
  const animationClips = animationProduction.shots.map((shot) => animationProject.tracks.flatMap((track) => track.clips).find((clip) => clip.id === shot.clipId))
  assert.ok(animationClips.every(Boolean))
  assert.equal(new Set(animationClips.map((clip) => clip.trackId || animationProject.tracks.find((track) => track.clips.includes(clip))?.id)).size, 4, '相邻镜头必须在独立轨道重叠转场')
  assert.deepEqual(animationClips.map((clip) => Number(clip.start.toFixed(1))), [0, 3.6, 7.2, 10.8])
  assert.ok(animationClips.every((clip) => clip.duration === 4))
  assert.deepEqual(animationClips[0].opacityKeyframes.map((point) => [point.time, point.value]), [[3.6, 1], [4, 0]])
  assert.deepEqual(animationClips[1].opacityKeyframes.map((point) => [point.time, point.value]), [[0, 0], [0.4, 1], [3.6, 1], [4, 0]])
  assert.deepEqual(animationClips[3].opacityKeyframes.map((point) => [point.time, point.value]), [[0, 0], [0.4, 1]])
  assert.ok(modelRequests.at(-1).messages.some((message) => message.role === 'system' && String(message.content).includes('状态：用户已确认')))

  // 主画面多元素上下文：只允许读写选中的 motion，越权写回失败，合法写回推进主 Player 的 sourceVersion。
  const selectedMotionClip = animationClips[0]
  const selectedMotionTrack = animationProject.tracks.find((track) => track.clips.includes(selectedMotionClip))
  const untouchedMotionId = animationProduction.shots[1].motionId
  const untouchedSource = motionSources.get(untouchedMotionId)
  const selectedMotionId = animationProduction.shots[0].motionId
  const { useMotionStore } = await server.ssrLoadModule('/src/stores/motionStore.ts')
  const motionStore = useMotionStore()
  const sourceVersionBefore = motionStore.stateOf(selectedMotionId).sourceVersion
  const selectedElements = [
    { hfId: 'hero-title', selector: '[data-hf-id="hero-title"]', label: '主标题', tagName: 'h1', textContent: '旧标题', sourceFile: 'index.html', selectedAtMotionTime: 1.2, boundingBox: { x: 10, y: 20, width: 300, height: 60 }, sectionId: 's01', sectionLabel: 'S01 · 身份亮相', sectionSelector: 'section#s01.clip', parentPath: 'div.copy', region: '画面中央', role: '文字' },
    { hfId: 'brand-logo', selector: '[data-hf-id="brand-logo"]', label: '品牌 Logo', tagName: 'img', src: 'assets/uploads/Logo.svg', sourceFile: 'index.html', selectedAtMotionTime: 1.2, boundingBox: { x: 500, y: 20, width: 80, height: 80 }, sectionId: 's01', sectionLabel: 'S01 · 身份亮相', sectionSelector: 'section#s01.clip', parentPath: 'header.brand', region: '右上方', role: 'Logo' },
  ]
  const targetedSource = motionSource('S01').replace('<h1>S01</h1>', '<h1 data-hf-id="hero-title">只改选中标题</h1>')
  const targetedRequestStart = modelRequests.length
  const createsBeforeTargeted = motionCreateRequests.length
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '原生越权创建', at: 0, duration: 4 } },
    { content: '```onestep-tool\n{"tool":"create_motion_project","args":{"name":"旧文本越权创建","at":0,"duration":4}}\n```' },
    { name: 'read_motion_project', args: { motionId: untouchedMotionId } },
    { name: 'write_motion_project', args: { motionId: untouchedMotionId, source: motionSource('越权修改') } },
    { name: 'read_motion_project', args: { motionId: selectedMotionId } },
    { name: 'write_motion_project', args: { motionId: selectedMotionId, source: targetedSource } },
    { content: '只更新了选中的标题与 Logo 元素。', toolCalls: [] },
  )
  await store.sendMessage('只修改选中的两个元素，其他内容保持不变', {
    clips: [{
      id: selectedMotionClip.id, name: selectedMotionClip.name, kind: 'motion',
      trackId: selectedMotionTrack.id, trackName: selectedMotionTrack.name, trackKind: selectedMotionTrack.kind,
      start: selectedMotionClip.start, duration: selectedMotionClip.duration, url: selectedMotionClip.url,
      motionId: selectedMotionId, motionElements: selectedElements, scope: 'element',
      motionElementEdits: [
        { note: '标题改成新文案', elements: [selectedElements[0]] },
        { note: 'Logo 只调整位置，不重绘、不改色。', elements: [selectedElements[1]] },
      ],
      note: '标题改成新文案，Logo 只调整位置，不重绘、不改色。',
    }],
  })
  const targetedRequest = modelRequests[targetedRequestStart]
  const targetedTools = targetedRequest.tools.map((tool) => tool.function.name)
  assert.equal(targetedTools.length, 25, '选中片段同样开放完整工具集')
  assert.ok(targetedTools.includes('create_motion_project'))
  assert.ok(targetedTools.includes('generate_video'))
  assert.ok(targetedTools.includes('generate_voiceover'))
  const targetedActivities = store.activeConversation.messages.at(-1).run.activities
  assert.equal(targetedActivities.filter((activity) => activity.summary === '已阻止在元素级修改中创建未选中的动效工程。').length, 2, '原生与旧文本创建都受到选中目标约束')
  assert.equal(targetedActivities.filter((activity) => activity.summary === '已阻止访问未选中的动效工程。').length, 2, '未选工程读取与写回都必须 fail-closed')
  assert.equal(motionCreateRequests.length, createsBeforeTargeted, '越权创建不得留下新工程')
  const targetedUserContext = targetedRequest.messages.filter((message) => message.role === 'user').at(-1).content
  assert.match(targetedUserContext, /选中元素 1：主标题/)
  assert.match(targetedUserContext, /选中元素 2：品牌 Logo/)
  assert.match(targetedUserContext, /选择粒度=元素级/)
  assert.match(targetedUserContext, /本轮是元素级修改：只允许改动点选的元素本身及其直接动画/)
  assert.match(targetedUserContext, /所属镜头：S01 · 身份亮相/)
  assert.match(targetedUserContext, /画面位置：画面中央/)
  assert.match(targetedUserContext, /本轮要求：标题改成新文案/)
  assert.match(targetedUserContext, /本轮要求：Logo 只调整位置，不重绘、不改色。/)
  assert.ok(
    targetedUserContext.indexOf('本轮要求：标题改成新文案')
      < targetedUserContext.indexOf('本轮要求：Logo 只调整位置'),
    '同一工程的多条元素意见必须各自绑定到对应元素',
  )
  assert.match(targetedUserContext, /data-hf-id=hero-title/)
  assert.match(targetedUserContext, /data-hf-id=brand-logo/)
  assert.match(targetedUserContext, /只允许修改这个元素及其直接动画/)
  assert.equal(motionSources.get(untouchedMotionId), untouchedSource, '未选中的工程绝不能被写回')
  assert.equal(motionSources.get(selectedMotionId), targetedSource)
  assert.ok(motionStore.stateOf(selectedMotionId).sourceVersion > sourceVersionBefore)
  assert.equal(generationRequests.length, 0)

  // 用户选中 S08/S14，但消息同时提出“整个动画删散点 / 动画中换 Logo”的全局要求：
  // 宿主必须放开当前工程内全部动效工程访问，不能只允许被选中的两段。
  const globalTargetClip = animationClips[1]
  const globalTargetTrack = animationProject.tracks.find((track) => track.clips.includes(globalTargetClip))
  const globalTargetMotionId = globalTargetClip.motionId
  const globalOriginalSource = motionSources.get(globalTargetMotionId)
  const globalConversation = store.createConversation(false)
  globalConversation.mode = 'create'
  globalConversation.creativeEngine = 'animation'
  globalConversation.projectId = animationProject.id
  const globalImportsBefore = motionImportRequests.length
  queuedResponses.push(
    { name: 'import_motion_asset', args: { motionId: globalTargetMotionId, source: 'generated/uploads/AI Ping_logo.svg', fileName: 'AI_Ping_logo.svg' } },
    { name: 'read_motion_project', args: { motionId: globalTargetMotionId, query: 'S02' } },
    { name: 'write_motion_project', args: { motionId: globalTargetMotionId, mode: 'patch', edits: [{ find: '<h1>S02</h1>', replace: '<h1>S02 全局 Logo 已换</h1>' }] } },
    { content: '已把全局动画要求应用到全部动效工程。', toolCalls: [] },
  )
  await store.sendMessage('1.整个动画右上角的那些散点全部删除。\n2.动画中左上角的AIPING换成@素材1', {
    conversationId: globalConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'animation',
    projectId: animationProject.id,
    clips: [
      {
        id: selectedMotionClip.id, name: selectedMotionClip.name, kind: 'motion',
        trackId: selectedMotionTrack.id, trackName: selectedMotionTrack.name, trackKind: selectedMotionTrack.kind,
        start: selectedMotionClip.start, duration: selectedMotionClip.duration, url: selectedMotionClip.url,
        motionId: selectedMotionId, scope: 'clip', note: '这里居中',
      },
      {
        id: globalTargetClip.id, name: globalTargetClip.name, kind: 'motion',
        trackId: globalTargetTrack.id, trackName: globalTargetTrack.name, trackKind: globalTargetTrack.kind,
        start: globalTargetClip.start, duration: globalTargetClip.duration, url: globalTargetClip.url,
        motionId: globalTargetMotionId, scope: 'clip', note: '表格间距大一点',
      },
    ],
  })
  const globalActivities = globalConversation.messages.at(-1).run.activities
  assert.equal(
    globalActivities.filter((activity) => activity.summary === '已阻止访问未选中的动效工程。').length,
    0,
    '全局动画要求下不得拦截当前工程内的动效工程',
  )
  assert.equal(motionImportRequests.length, globalImportsBefore + 1)
  assert.equal(motionImportRequests.at(-1).id, globalTargetMotionId, '应允许向未选中的动效工程导入 Logo')
  assert.match(motionSources.get(globalTargetMotionId), /S02 全局 Logo 已换/, '应允许写回未选中的动效工程')
  assert.notEqual(motionSources.get(globalTargetMotionId), globalOriginalSource)
  const globalRequest = modelRequests.at(-1)
  const globalUserText = globalRequest.messages.filter((message) => message.role === 'user').at(-1).content
  assert.match(globalUserText, /含整个动画范围要求/)
  assert.match(globalUserText, /全部动效工程/)
  assert.match(globalUserText, /覆盖整个动画/)
  assert.equal(globalConversation.messages.at(-1).status, 'done')

  // 右侧对话框正文是整支片要求，可点名未选中的片段；选中片段自己的修改意见只绑定对应片段，两者并存。
  const summaryText = animationProjects.projectSummary(animationProject)
  assert.match(summaryText, new RegExp(`motionId=${globalTargetMotionId}`), '项目摘要必须给出动效片段的 motionId 供自动定位')
  const rightDialogConversation = store.createConversation(false)
  rightDialogConversation.mode = 'create'
  rightDialogConversation.creativeEngine = 'animation'
  rightDialogConversation.projectId = animationProject.id
  const rightDialogTargetoBefore = motionSources.get(globalTargetMotionId)
  const rightDialogRequestStart = modelRequests.length
  queuedResponses.push(
    { name: 'read_motion_project', args: { motionId: globalTargetClip.id, query: 'S02' } },
    { name: 'write_motion_project', args: { motionId: globalTargetClip.id, mode: 'patch', edits: [{ find: '<h1>S02 全局 Logo 已换</h1>', replace: '<h1>S02 右栏全局修改</h1>' }] } },
    { content: '已按整支片要求修改 S02，同时保留选中片段的定向意见。', toolCalls: [] },
  )
  await store.sendMessage(`把 ${globalTargetClip.name} 的标题改成「S02 右栏全局修改」`, {
    conversationId: rightDialogConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'animation',
    projectId: animationProject.id,
    clips: [{
      id: selectedMotionClip.id, name: selectedMotionClip.name, kind: 'motion',
      trackId: selectedMotionTrack.id, trackName: selectedMotionTrack.name, trackKind: selectedMotionTrack.kind,
      start: selectedMotionClip.start, duration: selectedMotionClip.duration, url: selectedMotionClip.url,
      motionId: selectedMotionId, scope: 'clip', note: '这里居中',
    }],
  })
  const rightDialogActivities = rightDialogConversation.messages.at(-1).run.activities
  assert.equal(
    rightDialogActivities.filter((activity) => activity.summary === '已阻止访问未选中的动效工程。').length,
    0,
    '选中片段 + 右栏整体要求并存时，正文点名的未选中动效工程必须可读可写',
  )
  assert.notEqual(motionSources.get(globalTargetMotionId), rightDialogTargetoBefore)
  assert.match(motionSources.get(globalTargetMotionId), /S02 右栏全局修改/)
  const rightDialogRequest = modelRequests[rightDialogRequestStart]
  const rightDialogUserText = rightDialogRequest.messages.filter((message) => message.role === 'user').at(-1).content
  assert.match(rightDialogUserText, /定向修改/)
  assert.match(rightDialogUserText, /面向整支片的整体修改要求/)
  assert.match(rightDialogUserText, /修改意见只绑定各自对应的片段/)
  assert.match(rightDialogRequest.messages.filter((message) => message.role === 'system').at(-1).content, /用户消息正文是面向整支片的整体修改要求/)
  assert.equal(rightDialogConversation.messages.at(-1).status, 'done')
  store.selectConversation(textConversationId)

  store.setCreativeEngine(textConversationId, 'aigc')

  // 新一轮实际生成才开放工具，但这里只返回本地后台任务，不发真实图片/视频请求。
  queuedResponses.push(
    { name: 'generate_image', args: { prompt: '一只赤陶色杯子', aspectRatio: '16:9', model: 'mock-image' } },
    { content: '图片任务已启动。', toolCalls: [] },
  )
  await store.sendMessage('生成一只赤陶色杯子的图片')
  await waitFor(() => generationRequests.length === 1)
  assert.equal(generationRequests.length, 1)
  assert.match(String(generationRequests[0].url), /images\/generations/)
  for (let index = 0; index < 100 && store.activeConversation.messages.at(-1).generation?.status === 'running'; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  assert.equal(store.activeConversation.messages.at(-1).generation.status, 'succeeded')

  // 未确认分镜也可以直接生成视频：宿主不再强制先 prepare_storyboard。
  const createsBeforeDirectVideo = videoCreateRequests.length
  queuedResponses.push(
    { name: 'generate_video', args: { prompt: '直接生成未确认分镜的视频', duration: 5 } },
    { content: '已直接发起视频生成。', toolCalls: [] },
  )
  await store.sendMessage('直接生成未确认的视频')
  for (let index = 0; index < 4000; index += 1) {
    if (
      videoCreateRequests.length > createsBeforeDirectVideo &&
      store.activeConversation.messages.at(-1).generation?.status === 'succeeded'
    ) break
    await sleepFor(4)
  }
  assert.equal(videoCreateRequests.length, createsBeforeDirectVideo + 1, '未确认分镜也应直接生成视频')
  assert.equal(store.activeConversation.messages.at(-1).generation?.status, 'succeeded')

  // 完整分镜：先确认草案，6 个镜头再全部执行；S03 先于 S02 完成时仍保留 S02 的固定位置。
  const { useEditProjectStore } = await server.ssrLoadModule('/src/stores/editProjectStore.ts')
  const projects = useEditProjectStore()
  const project = projects.getProject(store.activeConversation.projectId)
  assert.ok(project)
  const timelineBase = project.tracks.reduce(
    (end, track) => track.clips.reduce(
      (trackEnd, clip) => Math.max(trackEnd, clip.start + clip.duration),
      end,
    ),
    0,
  )
  const storyboardShots = Array.from({ length: 6 }, (_, index) => {
    const id = `S0${index + 1}`
    return {
      id,
      prompt: `${id} 完整分镜提示词：同一角色与场景锚点，推进第 ${index + 1} 个动作。`,
      duration: 4,
    }
  })
  const storyboardArgs = {
    title: '六镜并发顺序回归',
    brief: '完整广告需求：同一角色、同一场景、六个连续动作，最后落到产品。',
    continuity: '角色始终穿赤陶色外套，场景固定为暖光工作台，镜头色调一致。',
    storyboard_text: storyboardShots.map((shot) => `${shot.id} 4s ${shot.prompt}`).join('\n'),
    aspect_ratio: '16:9',
    resolution: '768P',
    delivery: 'full',
    shots: storyboardShots,
  }
  let sawOutOfOrderReservedSlot = false
  const recordedClipStarts = () => projects
    .getProject(store.activeConversation.projectId)
    ?.tracks.flatMap((track) => track.clips)
    .filter((clip) => clip.kind === 'video' && /^S0[1-6] ·/.test(clip.name))
    .map((clip) => clip.start) || []
  const waitForStoryboard = async (finalStatuses = ['done']) => {
    for (let index = 0; index < 6000; index += 1) {
      const production = store.activeConversation.production
      const starts = recordedClipStarts()
      if (
        starts.some((start) => Math.abs(start - (timelineBase + 8)) < 0.001) &&
        !starts.some((start) => Math.abs(start - (timelineBase + 4)) < 0.001)
      ) {
        sawOutOfOrderReservedSlot = true
        releaseS02Query()
      }
      const running = store.activeConversation.messages.some((message) =>
        (message.generations || []).some((generation) => generation.status === 'running'),
      )
      if (finalStatuses.includes(production?.status) && !running && !store.isStreaming) return
      await sleepFor(2)
    }
    assert.fail(JSON.stringify({
      production: store.activeConversation.production,
      clips: recordedClipStarts(),
      requests: videoCreateRequests,
    }))
  }
  const projectTimelineEnd = () => projects
    .getProject(store.activeConversation.projectId)
    ?.tracks.reduce(
      (end, track) => track.clips.reduce(
        (trackEnd, clip) => Math.max(trackEnd, clip.start + clip.duration),
        end,
      ),
      0,
    ) || 0

  const createsBeforeFirstStoryboard = videoCreateRequests.length
  const referenceImagesBeforeFirstStoryboard = generationRequests.length
  queuedResponses.push(
    { name: 'prepare_storyboard', args: storyboardArgs },
    { content: '完整分镜草案已保存，请在剪辑台确认。', toolCalls: [] },
  )
  await store.sendMessage('按完整分镜生成整支视频', { automation: 'default' })
  assert.equal(videoCreateRequests.length, createsBeforeFirstStoryboard, '确认前不得创建任何视频任务')
  assert.equal(generationRequests.length - referenceImagesBeforeFirstStoryboard, 6, 'AIGC 应先为每镜生成参考图')
  assert.ok(store.activeConversation.storyboard.shots.every((shot) => shot.referenceStatus === 'ready' && shot.referenceImage))
  confirmStoryboardDraft()
  await waitForStoryboard()

  const production = store.activeConversation.production
  assert.ok(production)
  assert.equal(production.status, 'done')
  assert.equal(production.timelineStart, timelineBase)
  assert.deepEqual(production.shots.map((shot) => shot.id), ['S01', 'S02', 'S03', 'S04', 'S05', 'S06'])
  assert.ok(production.shots.every((shot) => shot.status === 'succeeded'))
  assert.deepEqual(production.shots.map((shot) => shot.timelineStart), [
    timelineBase,
    timelineBase + 4,
    timelineBase + 8,
    timelineBase + 12,
    timelineBase + 16,
    timelineBase + 20,
  ])
  assert.equal(sawOutOfOrderReservedSlot, true, JSON.stringify({ clips: recordedClipStarts() }))
  assert.ok(maxActiveVideoCreates <= 5)
  assert.ok(maxActiveVideoCreates >= 2)
  const storyboardVideoRequests = videoCreateRequests.slice(createsBeforeFirstStoryboard)
  assert.equal(storyboardVideoRequests.length, 7, JSON.stringify(storyboardVideoRequests))
  assert.equal(videoCreateAttempts.get('S05'), 2)
  assert.ok(storyboardVideoRequests.every((request) => request.body.input?.media?.some((part) => part.type === 'first_frame') || request.body.content?.some((part) => part.role === 'first_frame')), '正式视频必须使用对应分镜参考图作为首帧')
  assert.ok(storyboardVideoRequests.every((request) => request.body.model === 'HappyWan'), '默认视频模型应为 HappyWan')
  assert.ok([...videoCreateAttempts.entries()].filter(([shot]) => shot !== 'S05').every(([, count]) => count === 1))
  const videoStarts = recordedClipStarts().sort((a, b) => a - b)
  assert.deepEqual(videoStarts, [
    timelineBase,
    timelineBase + 4,
    timelineBase + 8,
    timelineBase + 12,
    timelineBase + 16,
    timelineBase + 20,
  ])

  const storyboardMessage = store.activeConversation.messages.find((message) => message.generations?.length === 6)
  assert.ok(storyboardMessage)
  const retriedShot = storyboardMessage.generations.find((generation) => generation.sceneId === 'S05')
  assert.equal(retriedShot.status, 'succeeded')
  assert.equal(retriedShot.attempt, 2)
  assert.equal(retriedShot.autoRetryCount, 1)
  assert.ok(retriedShot.taskId)

  // 续跑相同完整制作单：已成功镜头全部跳过，不再新建视频任务或重复扣费。
  const createsBeforeContinue = videoCreateRequests.length
  const referenceImagesBeforeContinue = generationRequests.length
  queuedResponses.push(
    { name: 'generate_storyboard', args: storyboardArgs },
    { content: '整片已全部完成，无需重复生成。', toolCalls: [] },
  )
  await store.sendMessage('继续生成未完成镜头', { automation: 'default' })
  assert.equal(videoCreateRequests.length, createsBeforeContinue)
  assert.equal(generationRequests.length, referenceImagesBeforeContinue, '相同分镜续跑不得重复生成参考图')
  confirmStoryboardDraft()
  await waitForStoryboard()
  assert.equal(videoCreateRequests.length, createsBeforeContinue)
  assert.equal(store.activeConversation.production.timelineStart, timelineBase)
  assert.equal(recordedClipStarts().length, 6)

  // 画幅/分辨率变化：即使提示词相同也不能复用旧结果，必须重生成并在原位置替换。
  const createsBeforeFormat = videoCreateRequests.length
  const formatArgs = { ...storyboardArgs, resolution: '2K' }
  queuedResponses.push(
    { name: 'generate_storyboard', args: formatArgs },
    { content: '已按 2K 重新生成整片。', toolCalls: [] },
  )
  await store.sendMessage('换成 2K 重新生成整片', { automation: 'default' })
  assert.equal(videoCreateRequests.length, createsBeforeFormat)
  confirmStoryboardDraft()
  await waitForStoryboard()
  assert.equal(videoCreateRequests.length - createsBeforeFormat, 6)
  assert.equal(store.activeConversation.production.resolution, '2K')
  assert.equal(recordedClipStarts().length, 6)
  assert.deepEqual(recordedClipStarts().sort((a, b) => a - b), videoStarts)

  // 只改 S03 提示词：仅重生成这一镜，并原位替换，不新增同镜号片段。
  const createsBeforeRevise = videoCreateRequests.length
  const revisedShots = storyboardShots.map((shot, index) => (
    index === 2 ? { ...shot, prompt: `${shot.id} 改稿：换成低角度仰拍，其余连续性不变。` } : shot
  ))
  const reviseArgs = {
    ...formatArgs,
    storyboard_text: revisedShots.map((shot) => `${shot.id} 4s ${shot.prompt}`).join('\n'),
    shots: revisedShots,
  }
  queuedResponses.push(
    { name: 'generate_storyboard', args: reviseArgs },
    { content: 'S03 已按改稿重新生成。', toolCalls: [] },
  )
  await store.sendMessage('只改 S03 的镜头角度', { automation: 'default' })
  assert.equal(videoCreateRequests.length, createsBeforeRevise)
  confirmStoryboardDraft()
  await waitForStoryboard()
  assert.equal(videoCreateRequests.length - createsBeforeRevise, 1)
  assert.equal(recordedClipStarts().length, 6)
  assert.deepEqual(recordedClipStarts().sort((a, b) => a - b), videoStarts)
  const revisedShot = store.activeConversation.production.shots.find((shot) => shot.id === 'S03')
  assert.equal(revisedShot.status, 'succeeded')
  assert.match(revisedShot.prompt, /低角度仰拍/)

  // 轮询抖动只重查原任务；上游明确失败才允许重新建单，最多 3 次；续跑不重复成功镜头。
  const timelineBeforeRecovery = projectTimelineEnd()
  const recoveryShots = [
    { id: 'S01', prompt: 'S01 RECOVERY 正常镜头：同一条走廊。', duration: 4 },
    { id: 'S02', prompt: 'S02 POLL-RECOVER 轮询抖动镜头：同一条走廊继续前进。', duration: 4 },
    { id: 'S03', prompt: 'S03 EXPLICIT-FAIL 上游明确失败镜头：同一条走廊回头。', duration: 4 },
  ]
  const recoveryArgs = {
    title: '失败恢复回归',
    brief: '另一支片：验证轮询抖动、上游明确失败与续跑复用。',
    continuity: '同一角色、同一条走廊、同一光线。',
    storyboard_text: recoveryShots.map((shot) => `${shot.id} 4s ${shot.prompt}`).join('\n'),
    aspect_ratio: '16:9',
    resolution: '768P',
    delivery: 'full',
    shots: recoveryShots,
  }
  const createsBeforeRecovery = videoCreateRequests.length
  queuedResponses.push(
    { name: 'generate_storyboard', args: recoveryArgs },
    { content: '已启动失败恢复回归制作单。', toolCalls: [] },
  )
  await store.sendMessage('生成失败恢复回归整片', { automation: 'default' })
  assert.equal(videoCreateRequests.length, createsBeforeRecovery)
  confirmStoryboardDraft()
  await waitForStoryboard(['failed'])
  const failedProduction = store.activeConversation.production
  assert.equal(failedProduction.title, '失败恢复回归')
  assert.equal(failedProduction.timelineStart, timelineBeforeRecovery)
  assert.equal(failedProduction.status, 'failed')
  assert.deepEqual(failedProduction.shots.map((shot) => [shot.id, shot.status]), [
    ['S01', 'succeeded'],
    ['S02', 'succeeded'],
    ['S03', 'failed'],
  ])
  const recoveryCreates = videoCreateRequests.slice(createsBeforeRecovery)
  const recoveryCreateCounts = recoveryCreates.reduce((counts, request) => {
    counts[request.shot] = (counts[request.shot] || 0) + 1
    return counts
  }, {})
  assert.deepEqual(recoveryCreateCounts, { S01: 1, S02: 1, S03: 3 })
  const allGenerations = store.activeConversation.messages.flatMap((message) => message.generations || [])
  const pollShotGeneration = allGenerations.find(
    (generation) => generation.sceneId === 'S02' && generation.prompt.includes('POLL-RECOVER'),
  )
  // 轮询抖动在 pollVideoStatus 内重查同一个 taskId，不升级为新的生成尝试。
  assert.equal(pollShotGeneration.status, 'succeeded')
  assert.equal(pollShotGeneration.attempt, 1)
  assert.equal((pollShotGeneration.autoRetryCount || 0), 0)
  assert.ok(pollShotGeneration.taskId)
  assert.ok(videoStatusRequests.filter((request) => request.taskId === pollShotGeneration.taskId).length >= 2)
  const failedShotGeneration = allGenerations.find(
    (generation) => generation.sceneId === 'S03' && generation.prompt.includes('EXPLICIT-FAIL'),
  )
  assert.equal(failedShotGeneration.attempt, 3)
  assert.equal(failedShotGeneration.autoRetryCount, 2)
  assert.equal(failedShotGeneration.taskId, undefined)
  const recoveryClips = () => projects
    .getProject(store.activeConversation.projectId)
    ?.tracks.flatMap((track) => track.clips)
    .filter((clip) => clip.start >= timelineBeforeRecovery - 0.001)
    .map((clip) => clip.start) || []
  assert.deepEqual(recoveryClips().sort((a, b) => a - b), [
    timelineBeforeRecovery,
    timelineBeforeRecovery + 4,
  ])

  // 续跑：S01/S02 跳过，只重生成失败的 S03，并回填它预留的位置。
  const createsBeforeRecoveryContinue = videoCreateRequests.length
  queuedResponses.push(
    { name: 'generate_storyboard', args: recoveryArgs },
    { content: '继续完成剩余镜头。', toolCalls: [] },
  )
  await store.sendMessage('继续生成未完成镜头', { automation: 'default' })
  assert.equal(videoCreateRequests.length, createsBeforeRecoveryContinue)
  confirmStoryboardDraft()
  await waitForStoryboard()
  assert.equal(videoCreateRequests.length - createsBeforeRecoveryContinue, 1)
  assert.equal(videoCreateRequests.at(-1).shot, 'S03')
  const recoveredProduction = store.activeConversation.production
  assert.equal(recoveredProduction.status, 'done')
  assert.ok(recoveredProduction.shots.every((shot) => shot.status === 'succeeded'))
  assert.deepEqual(recoveryClips().sort((a, b) => a - b), [
    timelineBeforeRecovery,
    timelineBeforeRecovery + 4,
    timelineBeforeRecovery + 8,
  ])

  // 逐镜编辑与单镜 AI 重做：未更新参考图不能总确认，其他镜头和参考图不被模型顺带改掉。
  const modularArgs = {
    title: '逐镜编辑回归', brief: '两镜产品片，验证逐卡编辑和单镜重做。', continuity: '同一产品与暖色背景。',
    storyboard_text: 'S01 产品出现\nS02 Logo 落版', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
    shots: [
      { id: 'S01', prompt: '产品从左侧进入并停在中央。', duration: 4 },
      { id: 'S02', prompt: 'Logo 在产品右侧落版。', duration: 4 },
    ],
  }
  const modularVideoCreates = videoCreateRequests.length
  queuedResponses.push(
    { name: 'prepare_storyboard', args: modularArgs },
    { content: '两镜参考图已准备。', toolCalls: [] },
  )
  await store.sendMessage('先制作两镜分镜参考图')
  assert.equal(videoCreateRequests.length, modularVideoCreates)
  const modularConversationId = store.activeConversation.id
  const untouchedReference = store.activeConversation.storyboard.shots[0].referenceImage
  store.updateStoryboardShot(modularConversationId, 'S02', { prompt: '手动改过的 S02 脚本。' })
  assert.equal(store.activeConversation.storyboard.shots[1].referenceStatus, 'pending')
  const blockedConfirmation = store.confirmStoryboard(modularConversationId)
  assert.equal(blockedConfirmation.status, 'error')
  assert.equal(store.activeConversation.storyboard.status, 'draft')
  assert.equal(videoCreateRequests.length, modularVideoCreates)
  const referenceImagesBeforeSingleRevision = generationRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        ...modularArgs,
        shots: [
          { id: 'S01', prompt: '模型不应修改的 S01。', duration: 4 },
          { id: 'S02', prompt: 'AI 单镜重做：Logo 从产品后方翻入并落版。', duration: 4 },
        ],
      },
    },
    { content: '只重做了 S02。', toolCalls: [] },
  )
  await store.regenerateStoryboardShot(modularConversationId, 'S02', '让 Logo 从产品后方翻入')
  assert.equal(store.activeConversation.storyboard.shots[0].prompt, modularArgs.shots[0].prompt)
  assert.equal(store.activeConversation.storyboard.shots[0].referenceImage, untouchedReference)
  assert.match(store.activeConversation.storyboard.shots[1].prompt, /产品后方翻入/)
  assert.ok(store.activeConversation.storyboard.shots.every((shot) => shot.referenceStatus === 'ready'))
  assert.equal(generationRequests.length - referenceImagesBeforeSingleRevision, 1)
  assert.equal(videoCreateRequests.length, modularVideoCreates)

  const generationBeforeUserReference = generationRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: { ...modularArgs, shots: [modularArgs.shots[0]] },
    },
    { content: '已优先使用用户参考图。', toolCalls: [] },
  )
  await store.sendMessage('用我的图片作为分镜参考', {
    attachments: [{ id: 'storyboard-user-ref', kind: 'image', name: '用户产品图.png', mime: 'image/png', size: 3, url: 'https://mock.local/user-reference.png', createdAt: Date.now() }],
  })
  assert.equal(store.activeConversation.storyboard.shots[0].referenceImage, 'https://mock.local/user-reference.png')
  assert.equal(store.activeConversation.storyboard.shots[0].referenceSource, 'user')
  assert.equal(generationRequests.length, generationBeforeUserReference)

  // 普通对话确认卡必须把目标引擎带入会话，并持久化；接受后只开放动画工具。
  const animationConversation = store.createConversation()
  const animationConversationId = animationConversation.id
  queuedResponses.push(
    {
      name: 'suggest_create_mode',
      args: {
        target: 'create', engine: 'animation', reason: '需要复刻 动效模板库 动效',
        prompt: '用指定 动效模板库 模板创建 动效引擎 工程并替换 Logo',
      },
    },
    { content: '是否切换到动画模式？', toolCalls: [] },
  )
  await store.sendMessage('帮我用 动效模板库 复刻这个模板')
  const animationHandoff = store.activeConversation.messages.at(-1).creativeHandoff
  assert.equal(animationHandoff.engine, 'animation')
  queuedResponses.push({ content: '已进入动画模式。', toolCalls: [] })
  const acceptedAnimation = store.acceptCreativeHandoff(store.activeConversation.messages.at(-1).id)
  assert.equal(acceptedAnimation.creativeEngine, 'animation')
  await waitFor(() => !store.isStreaming)
  assert.equal(store.activeId, animationConversationId)
  assert.equal(store.activeConversation.creativeEngine, 'animation')
  assert.ok(store.activeConversation.projectId)
  assert.ok(modelRequests.at(-1).tools.some((tool) => tool.function.name === 'create_motion_project'))
  // 动画模式仍能看到 AIGC 工具（用户点名时可用），但代码动画工具必须排在前面。
  const handoffTools = modelRequests.at(-1).tools.map((tool) => tool.function.name)
  assert.ok(handoffTools.includes('generate_image'))
  assert.ok(handoffTools.indexOf('create_motion_project') < handoffTools.indexOf('generate_image'))
  const persistedConversations = JSON.parse(localStorage.getItem('onestep_agent_conversations_v1') || '[]')
  assert.equal(persistedConversations.find((item) => item.id === animationConversationId)?.creativeEngine, 'animation')

  // 普通对话直接执行 motion 工具并创建动效工程，不再只形成动画交接卡。
  const motionHandoffConversation = store.createConversation()
  const motionHandoffConversationId = motionHandoffConversation.id
  motionHandoffConversation.projectId = projects.createProject('普通对话直接创建动效工程').id
  store.setCreativeEngine(motionHandoffConversationId, 'animation')
  const motionCreatesBeforeChat = motionCreateRequests.length
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '普通对话里的动效请求', at: 0, duration: 4 } },
    { content: '已直接创建动效工程。', toolCalls: [] },
  )
  await store.sendMessage('创建一个 动效引擎 工程')
  const motionChatMessage = store.activeConversation.messages.at(-1)
  assert.equal(motionChatMessage.creativeHandoff, undefined)
  assert.equal(motionCreateRequests.length, motionCreatesBeforeChat + 1, '普通对话可直接创建动效工程')
  assert.equal(motionChatMessage.run.activities.find((item) => item.name === 'create_motion_project')?.status, 'succeeded')
  assert.equal(motionHandoffConversationId, store.activeConversation.id)
  assert.equal(store.activeConversation.creativeEngine, 'animation')
  motionHandoffConversation.mode = 'create'

  // 内置模型在动画模式也直接执行旧文本生成协议；不再要求先确认分镜。
  const { useLocalAgentStore } = await server.ssrLoadModule('/src/stores/localAgentStore.ts')
  const localAgents = useLocalAgentStore()
  localAgents.select('builtin')
  const generationsBeforeBuiltinAnimation = generationRequests.length
  queuedResponses.push(
    { content: '```onestep-tool\n{"tool":"generate_video","args":{"duration":5}}\n```' },
    { content: '已直接执行旧协议工具。', toolCalls: [] },
  )
  await store.sendMessage('本机 Agent 尝试旧协议生成视频')
  assert.equal(generationRequests.length, generationsBeforeBuiltinAnimation)
  assert.match(store.activeConversation.messages.at(-1).run.activities.at(-1).summary, /缺少可执行的 prompt 生成参数/)
  assert.equal(store.activeConversation.messages.at(-1).model, 'DeepSeek-V4.1-Flash-1017')

  // 选中本机 Agent 后，创作/剪辑对话必须交给这个 Agent 自己的模型，不能再回落到 AIPing。
  localAgents.saveCustomAgent({ name: 'Mock CLI', command: 'mock-cli' })
  const modelRequestsBeforeLocal = modelRequests.length
  const localRequestsBefore = localAgentRequests.length
  localAgentResponses.push('已用本机 Agent 完成这一轮修改。')
  await store.sendMessage('用本机 Agent 继续完成这一镜')
  const localMessage = store.activeConversation.messages.at(-1)
  assert.equal(localMessage.model, 'Mock CLI')
  assert.match(localMessage.content, /已用本机 Agent 完成/)
  assert.equal(localAgentRequests.length, localRequestsBefore + 1, '创作对话必须走选中的本机 Agent')
  assert.equal(modelRequests.length, modelRequestsBeforeLocal, '选中本机 Agent 时不得再调 AIPing 模型')
  const localRequest = localAgentRequests.at(-1)
  assert.equal(localRequest.mode, 'create')
  assert.equal(localRequest.creativeEngine, 'animation')
  assert.match(localRequest.messages.at(-1).content, /stepframe-motion\/v1/, '本机 Agent 也必须收到成片规范')
  assert.equal(localRequest.pipelineSkills.length, 9, '本机 Agent 必须收到设置页 9 环创作流程阶段')
  assert.ok(localRequest.pipelineSkills.some((stage) => stage.stageId === 'director' && stage.skillName === 'Stepframe-导演构思'))
  assert.equal(localRequest.skills.includes('本次创作流程 Skill'), false, '流程 Skill 不能平铺进普通已启用 Skill')

  // 设置页替换某一环 Skill 后，本机 CLI Agent 下一轮必须立即使用替换后的流程。
  const { usePipelineStore } = await server.ssrLoadModule('/src/stores/pipelineStore.ts')
  const pipelineStore = usePipelineStore()
  localStorage.setItem('artskills', JSON.stringify({
    activeSkills: [{ name: '自定义导演 Skill', content: '自定义导演要求：先写五个锚点再写镜头。' }],
  }))
  pipelineStore.refresh()
  pipelineStore.setStageSkill('director', 'upload:0')
  localAgentResponses.push('已按自定义导演流程完成。')
  await store.sendMessage('用自定义导演流程继续这一镜')
  const customLocalRequest = localAgentRequests.at(-1)
  const customDirector = customLocalRequest.pipelineSkills.find((stage) => stage.stageId === 'director')
  assert.equal(customDirector.skillName, '自定义导演 Skill')
  assert.match(customDirector.content, /先写五个锚点再写镜头/)
  assert.equal(customDirector.isDefault, false)

  // 本机 CLI Agent 直接改盘后，剪辑台必须立即同步最新源码、源时长与片段窗口，并应用 onestep-timeline 块。
  const syncProject = projects.createProject('本机 Agent 自动同步剪辑台')
  const syncClip = projects.appendAsset(syncProject.id, {
    kind: 'motion',
    name: 'S01 自动同步',
    url: '/local/motion/view/motion_sync/index.html',
    motionId: 'motion_sync',
    duration: 6,
    source: 'chat',
  }, { at: 0, duration: 6 })
  assert.ok(syncClip)
  const syncMeta = {
    id: 'motion_sync',
    name: 'S01 自动同步',
    entry: 'index.html',
    entryUrl: '/local/motion/view/motion_sync/index.html',
    templateId: '',
    sourceUrl: '',
    width: 1280,
    height: 720,
    fps: 30,
    duration: 6,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    params: {},
    missingFiles: [],
  }
  motionSources.set('motion_sync', '<html data-duration="6">v1</html>')
  motionMetas.set('motion_sync', syncMeta)
  await motionStore.refreshFromDisk('motion_sync', syncMeta)
  assert.equal(motionStore.stateOf('motion_sync').sourceVersion, 1)
  motionSources.set('motion_sync', '<html data-duration="4">v2</html>')
  motionMetas.set('motion_sync', { ...syncMeta, duration: 4, updatedAt: Date.now() })
  const syncConversation = store.createConversation()
  syncConversation.mode = 'create'
  syncConversation.creativeEngine = 'animation'
  syncConversation.projectId = syncProject.id
  localAgentResponses.push([
    '已把 S01 改短到 4 秒并同步时间轴。',
    '```onestep-timeline',
    JSON.stringify({ ops: [{ op: 'trim', clipId: syncClip.id, start: 0, duration: 4 }] }),
    '```',
  ].join('\n'))
  await store.sendMessage('把 S01 改短到 4 秒')
  const syncedMotion = motionStore.stateOf('motion_sync')
  assert.equal(syncedMotion.sourceVersion, 2, '本机 Agent 改盘后宿主必须升版并重建预览')
  assert.equal(syncedMotion.source, '<html data-duration="4">v2</html>')
  const syncedProject = projects.getProject(syncProject.id)
  assert.equal(
    syncedProject.assets.find((asset) => asset.id === syncClip.assetId)?.duration,
    4,
    '工程源时长必须同步回项目素材',
  )
  const syncedClip = syncedProject.tracks.flatMap((track) => track.clips).find((clip) => clip.id === syncClip.id)
  assert.equal(syncedClip.duration, 4, '时间轴片段必须同步到新工程时长')
  assert.equal(syncedClip.trimStart, 0)
  assert.ok(
    !store.activeConversation.messages.at(-1).content.includes('onestep-timeline'),
    '时间轴控制块不能显示在正文里',
  )


  // 本机 CLI 路径收到 @逐字对齐：宿主先执行原生逐字对齐并同步新版旁白切点，预览立刻拿到最新工程。
  const alignProject = projects.createProject('本机 Agent 逐字对齐同步')
  const oldAudio = projects.appendAsset(alignProject.id, {
    kind: 'audio',
    name: '旁白2',
    url: '/generated/audio-new-narration.mp3',
    duration: 6,
    source: 'upload',
  }, { at: 0, duration: 6 })
  const alignClipA = projects.appendAsset(alignProject.id, {
    kind: 'motion',
    name: 'S01 对齐第一镜',
    url: '/local/motion/view/motion_align_a/index.html',
    motionId: 'motion_align_a',
    duration: 6,
    source: 'chat',
  }, { at: 0, duration: 2 })
  const alignClipB = projects.appendAsset(alignProject.id, {
    kind: 'motion',
    name: 'S02 对齐第二镜',
    url: '/local/motion/view/motion_align_b/index.html',
    motionId: 'motion_align_b',
    duration: 6,
    source: 'chat',
  }, { at: 2, duration: 4 })
  assert.ok(oldAudio && alignClipA && alignClipB)
  projects.addCaption(alignProject.id, { text: '你好', start: 4.5, duration: 1.5 })
  projects.addCaption(alignProject.id, { text: '世界', start: 6.2, duration: 1.5 })
  for (const [id, label] of [['motion_align_a', 'S01 对齐第一镜'], ['motion_align_b', 'S02 对齐第二镜']]) {
    const meta = {
      id, name: label, entry: 'index.html', entryUrl: `/local/motion/view/${id}/index.html`,
      templateId: '', sourceUrl: '', width: 1280, height: 720, fps: 30,
      duration: 6, createdAt: Date.now(), updatedAt: Date.now(), params: {}, missingFiles: [],
    }
    motionMetas.set(id, meta)
    motionSources.set(id, `<html data-duration="6">${id}-v1</html>`)
  }
  await motionStore.refreshFromDisk('motion_align_a', motionMetas.get('motion_align_a'))
  await motionStore.refreshFromDisk('motion_align_b', motionMetas.get('motion_align_b'))
  const versionBeforeAlign = motionStore.stateOf('motion_align_a').sourceVersion
  // 模拟本机 Agent 在回复前已把两个镜头源码改成新版。
  motionSources.set('motion_align_a', '<html data-duration="6">motion_align_a-v2</html>')
  motionSources.set('motion_align_b', '<html data-duration="6">motion_align_b-v2</html>')
  const alignConversation = store.createConversation()
  alignConversation.mode = 'create'
  alignConversation.creativeEngine = 'animation'
  alignConversation.projectId = alignProject.id
  localAgentResponses.push('已按新版旁白完成逐字对齐，并同步核对最新动画工程。')
  await store.sendMessage('@逐字对齐 这是新旁白，请重新对齐动画')
  const alignedProject = projects.getProject(alignProject.id)
  const alignedA = alignedProject.tracks.flatMap((track) => track.clips).find((clip) => clip.id === alignClipA.id)
  const alignedB = alignedProject.tracks.flatMap((track) => track.clips).find((clip) => clip.id === alignClipB.id)
  assert.ok(alignedA && alignedB)
  assert.ok(Math.abs(alignedA.duration - 2.4) < 0.02, `第一镜切点应吸到新版旁白停顿，实际 ${alignedA.duration}`)
  assert.ok(Math.abs(alignedB.start - 2.4) < 0.02, `第二镜起点应跟随新版旁白，实际 ${alignedB.start}`)
  assert.ok(Math.abs(alignedB.trimStart - 0.4) < 0.02, '第二镜取景偏移应保留对齐后的 0.4s，不能被同步重置')
  assert.ok(Math.abs(alignedProject.captions[0].start - 0.2) < 0.02)
  assert.ok(Math.abs(alignedProject.captions[1].start - 2.4) < 0.02)
  assert.equal(transcribeRequests.length, 1, '本机 CLI 路径也应由宿主调用本地转写')
  assert.equal(transcribeRequests[0].url, '/generated/audio-new-narration.mp3')
  assert.equal(motionStore.stateOf('motion_align_a').sourceVersion, versionBeforeAlign + 1, '新版动效源码必须升版重建预览')
  assert.match(motionStore.stateOf('motion_align_a').source, /motion_align_a-v2/)
  assert.match(localAgentRequests.at(-1).projectSummary, /宿主已自动执行逐字对齐/)
  assert.ok(!store.activeConversation.messages.at(-1).content.includes('onestep-timeline'))

  // 同一轮同时生成画面和旁白：交付前自动走一遍逐字对齐并写入最新字幕。
  localAgents.select('builtin')
  const generatedProject = projects.createProject('同时生成画面与旁白自动对齐')
  const generatedConversation = store.createConversation()
  generatedConversation.mode = 'create'
  generatedConversation.creativeEngine = 'aigc'
  generatedConversation.projectId = generatedProject.id
  projects.addCaption(generatedProject.id, { text: '你好', start: 5, duration: 1 })
  projects.addCaption(generatedProject.id, { text: '世界', start: 6, duration: 1 })
  const transcribeBeforeGenerated = transcribeRequests.length
  queuedResponses.push(
    { name: 'generate_voiceover', args: { text: '你好世界', tone: 'narration' } },
    { name: 'generate_image', args: { prompt: '一杯咖啡的产品图' } },
    { content: '旁白和画面都已生成。', toolCalls: [] },
  )
  await store.sendMessage('同时生成画面和旁白', { conversationId: generatedConversation.id })
  await waitUntil(() =>
    transcribeRequests.length === transcribeBeforeGenerated + 1 &&
    projects.getProject(generatedProject.id).captions.every((caption) => caption.start < 3),
  )
  const generatedAligned = projects.getProject(generatedProject.id)
  assert.equal(transcribeRequests.length, transcribeBeforeGenerated + 1, '同时生成画面与旁白后应自动转写一次')
  assert.equal(transcribeRequests.at(-1).url, '/generated/uploads/voiceover-mock.mp3')
  assert.ok(Math.abs(generatedAligned.captions[0].start - 0.2) < 0.02, '自动对齐后字幕应吸到真实语音时间')
  assert.ok(Math.abs(generatedAligned.captions[1].start - 2.4) < 0.02)
  assert.ok(generatedAligned.tracks.some((track) => track.kind === 'audio' && track.clips.length), '旁白应已进入音频轨')
  assert.ok(
    generatedAligned.tracks.some((track) => track.kind !== 'audio' && track.clips.some((clip) => clip.kind === 'image')),
    '画面应已进入画面轨',
  )
  assert.match(
    store.conversations.find((item) => item.id === generatedConversation.id)?.messages.at(-1)?.content || '',
    /自动走一遍逐字对齐/,
    '交付消息应说明已自动逐字对齐',
  )

  // 只生成旁白、没有生成画面时，不触发自动逐字对齐。
  const audioOnlyProject = projects.createProject('仅生成旁白不自动对齐')
  const audioOnlyConversation = store.createConversation()
  audioOnlyConversation.mode = 'create'
  audioOnlyConversation.creativeEngine = 'animation'
  audioOnlyConversation.projectId = audioOnlyProject.id
  queuedResponses.push(
    { name: 'generate_voiceover', args: { text: '只有旁白' } },
    { content: '旁白已生成。', toolCalls: [] },
  )
  await store.sendMessage('只生成旁白', { conversationId: audioOnlyConversation.id })
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.equal(transcribeRequests.length, transcribeBeforeGenerated + 1, '缺少画面时不得自动逐字对齐')

  // 项目里已经同时有音频和画面，但本轮只是查看/上传素材、没有要求逐字对齐：不得擅自触发。
  const existingProject = projects.createProject('已有素材不自动对齐')
  projects.appendAsset(existingProject.id, {
    kind: 'audio', name: '已有旁白', url: '/generated/uploads/existing.mp3', duration: 4, source: 'upload',
  }, { at: 0, duration: 4 })
  projects.appendAsset(existingProject.id, {
    kind: 'image', name: '已有画面', url: '/generated/uploads/existing.png', source: 'upload',
  }, { at: 0, duration: 4 })
  const existingConversation = store.createConversation()
  existingConversation.mode = 'create'
  existingConversation.creativeEngine = 'animation'
  existingConversation.projectId = existingProject.id
  queuedResponses.push({ content: '已收到，没有改动时间轴。', toolCalls: [] })
  await store.sendMessage('看看当前项目里的素材', { conversationId: existingConversation.id })
  await new Promise((resolve) => setTimeout(resolve, 120))
  assert.equal(transcribeRequests.length, transcribeBeforeGenerated + 1, '只查看或上传素材不得触发自动逐字对齐')

  pipelineStore.resetAll()
  localStorage.removeItem('artskills')
  pipelineStore.refresh()
  localAgents.select('builtin')

  const { useChatModeStore } = await server.ssrLoadModule('/src/stores/chatModeStore.ts')
  const chatMode = useChatModeStore()
  chatMode.setCreativeEngine('animation')
  assert.equal(JSON.parse(localStorage.getItem('onestep_chat_mode_v1') || '{}').creativeEngine, 'animation')

  // 停止当前镜必须同时暂停宿主队列；续跑沿用已建工程，并按 9:16 固定尺寸创建。
  const stoppedConversation = store.createConversation()
  stoppedConversation.mode = 'create'
  stoppedConversation.creativeEngine = 'animation'
  stoppedConversation.projectId = projects.createProject('动画停止与画幅回归').id
  const stopArgs = {
    title: '停止队列回归', brief: '两镜竖屏动画，停止后不得启动下一镜。', continuity: '统一竖屏构图。',
    storyboard_text: 'S01 第一镜\nS02 第二镜', aspect_ratio: '9:16', resolution: '768P', delivery: 'full',
    shots: [
      { id: 'S01', prompt: '第一镜标题进入。', duration: 4 },
      { id: 'S02', prompt: '第二镜标题落版。', duration: 4 },
    ],
  }
  queuedResponses.push(
    { name: 'prepare_storyboard', args: stopArgs },
    { content: '竖屏分镜已准备。', toolCalls: [] },
  )
  await store.sendMessage('制作两镜竖屏动画')
  const requestsBeforeStoppedRun = modelRequests.length
  const createsBeforeStoppedRun = motionCreateRequests.length
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '竖屏 S01', at: 0, duration: 4 } },
    { waitForAbort: true },
  )
  confirmStoryboardDraft('animation')
  await waitFor(() => store.isStreaming && motionCreateRequests.length === createsBeforeStoppedRun + 1)
  const requestsBeforeRejectedSend = modelRequests.length
  assert.equal(await store.sendMessage('这一轮不应被受理'), false, '流式期间必须明确返回未受理，Composer 才能保留草稿')
  assert.equal(modelRequests.length, requestsBeforeRejectedSend)
  store.stopStreaming()
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'paused')
  const requestsAfterStop = modelRequests.length
  assert.equal(requestsAfterStop, requestsBeforeStoppedRun + 2, '停止只能结束当前镜请求，不能启动 S02')
  assert.equal(motionCreateRequests.length, createsBeforeStoppedRun + 1)
  assert.deepEqual(store.activeConversation.production.shots.map((shot) => shot.status), ['pending', 'pending'])
  assert.ok(store.activeConversation.production.shots[0].motionId && store.activeConversation.production.shots[0].clipId)
  const stoppedS01MotionId = store.activeConversation.production.shots[0].motionId
  const portraitSource = (shot) => `<html><body><div data-composition-id="main" data-start="0" data-duration="4" data-width="720" data-height="1280"><section class="clip" data-start="0" data-duration="4" data-track-index="1"><h1>${shot}</h1></section></div><script>window.__timelines={}</script></body></html>`
  queuedResponses.push(
    { name: 'read_motion_project', args: { motionId: stoppedS01MotionId } },
    { name: 'write_motion_project', args: { motionId: stoppedS01MotionId, source: portraitSource('S01') } },
    { content: 'S01 已完成。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '竖屏 S02', at: 4, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${createsBeforeStoppedRun + 2}`, source: portraitSource('S02') } },
    { content: 'S02 已完成。', toolCalls: [] },
  )
  const stoppedProjectId = store.activeConversation.projectId
  const stoppedConversationId = store.activeConversation.id
  const resumedStopped = store.resumeProduction(stoppedConversationId)
  assert.equal(resumedStopped.remaining, 2)
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'done')
  assert.equal(modelRequests.length, requestsAfterStop + 6)
  assert.equal(motionCreateRequests.length, createsBeforeStoppedRun + 2, 'S01 续跑不得重建工程')
  assert.equal(store.activeConversation.production.shots[0].motionId, stoppedS01MotionId)
  assert.deepEqual(motionCreateRequests.slice(-2).map((request) => [request.width, request.height]), [[720, 1280], [720, 1280]])

  // 相同签名可复用；只改画幅必须重建，且新工程验收后移除旧片段而不是叠两份。
  const beforeReuseCreates = motionCreateRequests.length
  store.activeConversation.storyboard.status = 'draft'
  confirmStoryboardDraft('animation')
  await waitFor(() => store.activeConversation.production?.status === 'done')
  assert.equal(motionCreateRequests.length, beforeReuseCreates, '画幅与素材签名不变时必须复用成功工程')
  const oldFormatMotionIds = store.activeConversation.production.shots.map((shot) => shot.motionId)
  store.activeConversation.storyboard.status = 'draft'
  store.activeConversation.storyboard.aspectRatio = '16:9'
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '横屏 S01', at: 0, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${beforeReuseCreates + 1}`, source: motionSource('S01', false) } },
    { content: '横屏 S01 已完成。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '横屏 S02', at: 4, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${beforeReuseCreates + 2}`, source: motionSource('S02', false) } },
    { content: '横屏 S02 已完成。', toolCalls: [] },
  )
  confirmStoryboardDraft('animation')
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'done')
  assert.equal(motionCreateRequests.length, beforeReuseCreates + 2, '只改画幅也不能复用旧工程')
  assert.deepEqual(motionCreateRequests.slice(-2).map((request) => [request.width, request.height]), [[1280, 720], [1280, 720]])
  assert.ok(store.activeConversation.production.shots.every((shot, index) => shot.motionId !== oldFormatMotionIds[index]))
  assert.equal(projects.getProject(stoppedProjectId).tracks.flatMap((track) => track.clips).filter((clip) => clip.kind === 'motion').length, 2, '改画幅后不得保留重复旧片段')

  // 参考 SVG 属于单镜签名：只改 S01 时 S02 仍复用。
  const beforeSvgCreates = motionCreateRequests.length
  const beforeSvgMotionIds = store.activeConversation.production.shots.map((shot) => shot.motionId)
  store.activeConversation.storyboard.status = 'draft'
  store.activeConversation.storyboard.shots[0].referenceSvg = '<svg viewBox="0 0 1280 720"><text x="20" y="40">新的构图</text></svg>'
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '新参考 S01', at: 0, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${beforeSvgCreates + 1}`, source: motionSource('S01', false) } },
    { content: '新参考 S01 已完成。', toolCalls: [] },
  )
  confirmStoryboardDraft('animation')
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'done')
  assert.equal(motionCreateRequests.length, beforeSvgCreates + 1, '参考 SVG 变化必须使对应工程失效')
  assert.notEqual(store.activeConversation.production.shots[0].motionId, beforeSvgMotionIds[0])
  assert.equal(store.activeConversation.production.shots[1].motionId, beforeSvgMotionIds[1], '其他镜头签名未变，不得重建')

  // 更换正式 Logo 素材后，所有受影响镜头都必须重建并引用新导入路径。
  const beforeLogoCreates = motionCreateRequests.length
  const beforeLogoMotionIds = store.activeConversation.production.shots.map((shot) => shot.motionId)
  store.activeConversation.messages.push({
    id: 'replacement-brand-message', role: 'user', content: '改用新的正式 Logo', createdAt: Date.now(), status: 'done',
    attachments: [{ id: 'replacement-logo', kind: 'image', name: 'NewLogo.svg', mime: 'image/svg+xml', size: 3, url: '/generated/uploads/NewLogo.svg', createdAt: Date.now() }],
  })
  store.activeConversation.storyboard.status = 'draft'
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '新 Logo S01', at: 0, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${beforeLogoCreates + 1}`, source: motionSource('S01') } },
    { content: '新 Logo S01 已完成。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '新 Logo S02', at: 4, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${beforeLogoCreates + 2}`, source: motionSource('S02') } },
    { content: '新 Logo S02 已完成。', toolCalls: [] },
  )
  confirmStoryboardDraft('animation')
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'done')
  assert.equal(motionCreateRequests.length, beforeLogoCreates + 2, '正式素材集合变化不得复用旧工程')
  assert.ok(store.activeConversation.production.shots.every((shot, index) => shot.motionId !== beforeLogoMotionIds[index]))
  assert.ok(store.activeConversation.production.shots.every((shot) => shot.requiredAssetSources.includes('/generated/uploads/NewLogo.svg')))

  // 建工程后的素材导入失败必须回滚工程与片段，续跑可以从干净状态重试。
  const orphanConversation = store.createConversation()
  orphanConversation.mode = 'create'
  orphanConversation.creativeEngine = 'animation'
  orphanConversation.projectId = projects.createProject('动画失败回滚').id
  const orphanConversationId = orphanConversation.id
  const orphanProjectId = orphanConversation.projectId
  const orphanArgs = {
    title: '失败回滚', brief: '导入失败不得留下孤儿工程。', continuity: '单一镜头。',
    storyboard_text: 'S01 导入失败', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
    shots: [{ id: 'S01', prompt: '引用正式 Logo。', duration: 4 }],
  }
  queuedResponses.push(
    { name: 'prepare_storyboard', args: orphanArgs },
    { content: '分镜已准备。', toolCalls: [] },
  )
  const generationRequestsBeforeOrphan = generationRequests.length
  await store.sendMessage('制作单镜动画', {
    attachments: [{ id: 'bad-logo', kind: 'image', name: 'Fail.svg', mime: 'image/svg+xml', size: 3, url: '/generated/uploads/Fail.svg', createdAt: Date.now() }],
  })
  const createsBeforeOrphan = motionCreateRequests.length
  const discardsBeforeOrphan = motionDiscardRequests.length
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '将回滚的工程', at: 0, duration: 4 } },
    { content: '素材导入失败，本轮结束。', toolCalls: [] },
  )
  confirmStoryboardDraft('animation')
  await waitFor(() => !store.isStreaming && store.activeConversation.production?.status === 'failed')
  assert.equal(motionCreateRequests.length, createsBeforeOrphan + 1)
  assert.equal(motionDiscardRequests.length, discardsBeforeOrphan + 1)
  assert.equal(motionDiscardRequests.at(-1).id, `motion_mock_${createsBeforeOrphan + 1}`)
  assert.ok(!motionSources.has(`motion_mock_${createsBeforeOrphan + 1}`), '失败工程必须从本地工程中删除')
  assert.equal(store.activeConversation.production.shots[0].motionId, undefined)
  assert.equal(store.activeConversation.production.shots[0].clipId, undefined)
  assert.equal(projects.getProject(orphanProjectId).tracks.flatMap((track) => track.clips).filter((clip) => clip.kind === 'motion').length, 0)
  assert.equal(generationRequests.length, generationRequestsBeforeOrphan, '回滚测试不得触发任何付费生成')
  assert.equal(store.activeConversation.id, orphanConversationId)

  // 完全模式：分镜与参考图就绪后不再等待人工确认，直接逐镜执行并自动复查。
  const autoConversation = store.createConversation()
  autoConversation.mode = 'create'
  autoConversation.creativeEngine = 'animation'
  autoConversation.projectId = projects.createProject('完全模式自治').id
  const autoCreatesBefore = motionCreateRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: '完全模式单镜动画', brief: '完全模式自动完成单镜动画。', continuity: '单镜。',
        storyboard_text: 'S01 完全模式自动完成', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [{ id: 'S01', prompt: '标题与 Logo 依次进入并定格。', duration: 4 }],
      },
    },
    { content: '分镜已提交。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '完全模式 S01', at: 0, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${autoCreatesBefore + 1}`, source: motionSource('S01') } },
    { content: 'S01 已完成。', toolCalls: [] },
  )
  await store.sendMessage('完全模式制作一镜动画', {
    conversationId: autoConversation.id,
    automation: 'auto',
    creativeEngine: 'animation',
    projectId: autoConversation.projectId,
  })
  assert.equal(autoConversation.storyboard.status, 'confirmed', '完全模式不得停在草案等待人工确认')
  await waitFor(() => !store.isStreaming && autoConversation.production?.status === 'done')
  assert.equal(motionCreateRequests.length, autoCreatesBefore + 1, '自动确认后必须直接开始逐镜制作')
  assert.equal(autoConversation.production.shots[0].status, 'succeeded')
  assert.equal(autoConversation.production.shots[0].review?.ok, true, '完全模式每镜完成后应自动复查')
  assert.ok(autoConversation.messages.at(-1).content.includes('S01 已完成'))

  // 完全模式复查环境故障（缺 esbuild 等）不得让模型反复改稿或误判镜头失败：
  // S01 带着复查环境错误照常完成，并继续顺序执行 S02。
  const autoRuntimeConversation = store.createConversation()
  autoRuntimeConversation.mode = 'create'
  autoRuntimeConversation.creativeEngine = 'animation'
  autoRuntimeConversation.projectId = projects.createProject('完全模式复查环境故障').id
  const autoRuntimeCreatesBefore = motionCreateRequests.length
  const autoRuntimeRequestsBefore = modelRequests.length
  motionFetchOverrides.check = {
    passed: false,
    findings: [{
      stage: 'runtime', severity: 'error', code: 'runtime_error',
      message: "Cannot find package 'esbuild' imported from /Applications/Stepframe.app/Contents/Resources/app/node_modules/hyperframes/dist/chunk.js",
    }],
  }
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: '完全模式复查环境故障', brief: '检测环境缺失不能阻断初版成片。', continuity: '两镜顺序执行。',
        storyboard_text: 'S01 第一镜\nS02 第二镜', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [
          { id: 'S01', prompt: '第一镜标题进入并定格。', duration: 4 },
          { id: 'S02', prompt: '第二镜标题落版。', duration: 4 },
        ],
      },
    },
    { content: '分镜已提交。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '复查故障 S01', at: 0, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${autoRuntimeCreatesBefore + 1}`, source: motionSource('S01') } },
    { content: 'S01 已完成。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '复查故障 S02', at: 4, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${autoRuntimeCreatesBefore + 2}`, source: motionSource('S02') } },
    { content: 'S02 已完成。', toolCalls: [] },
  )
  await store.sendMessage('完全模式检测环境故障也要出初版', {
    conversationId: autoRuntimeConversation.id,
    automation: 'auto',
    creativeEngine: 'animation',
    projectId: autoRuntimeConversation.projectId,
  })
  await waitFor(() => !store.isStreaming && autoRuntimeConversation.production?.status === 'done')
  assert.equal(motionCreateRequests.length, autoRuntimeCreatesBefore + 2)
  assert.deepEqual(autoRuntimeConversation.production.shots.map((shot) => shot.status), ['succeeded', 'succeeded'])
  assert.ok(autoRuntimeConversation.production.shots[0].review?.error?.includes('esbuild'), '复查环境错误应如实记录但不影响镜头成果')
  assert.equal(autoRuntimeConversation.production.shots[0].review?.ok, false)
  assert.equal(modelRequests.length - autoRuntimeRequestsBefore, 8, '复查环境故障不得触发额外改稿轮次')

  // 首镜失败必须停在 S01：不创建 S02，续跑从 S01 开始且复用已建工程/片段。
  const stopOnFirstConversation = store.createConversation()
  stopOnFirstConversation.mode = 'create'
  stopOnFirstConversation.creativeEngine = 'animation'
  stopOnFirstConversation.projectId = projects.createProject('首镜失败阻断回归').id
  const stopOnFirstConversationId = stopOnFirstConversation.id
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: '首镜失败阻断', brief: 'S01 缺失不得继续 S02。', continuity: '两镜顺序执行。',
        storyboard_text: 'S01 第一镜\nS02 第二镜', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [
          { id: 'S01', prompt: '第一镜标题进入。', duration: 4 },
          { id: 'S02', prompt: '第二镜标题落版。', duration: 4 },
        ],
      },
    },
    { content: '分镜已提交。', toolCalls: [] },
  )
  await store.sendMessage('制作两镜教程动画', { conversationId: stopOnFirstConversationId })
  const createsBeforeStopOnFirst = motionCreateRequests.length
  queuedResponses.push({ content: '本轮没有创建工程就结束了。', toolCalls: [] })
  confirmStoryboardDraft('animation')
  await waitFor(() => !store.isStreaming && stopOnFirstConversation.production?.status === 'failed')
  assert.equal(motionCreateRequests.length, createsBeforeStopOnFirst, 'S01 失败时不得提前开始 S02')
  assert.deepEqual(stopOnFirstConversation.production.shots.map((shot) => shot.status), ['failed', 'pending'])
  assert.equal(stopOnFirstConversation.production.shots[0].motionId, undefined)
  assert.equal(stopOnFirstConversation.production.shots[1].motionId, undefined)
  const stopOnFirstAssistant = stopOnFirstConversation.messages.at(-1)
  assert.ok(stopOnFirstAssistant?.content.includes('停在 S01'))
  assert.ok(stopOnFirstAssistant?.content.includes('S02 尚未启动'))
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '阻断 S01', at: 0, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${createsBeforeStopOnFirst + 1}`, source: motionSource('S01') } },
    { content: 'S01 已完成。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '阻断 S02', at: 4, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${createsBeforeStopOnFirst + 2}`, source: motionSource('S02') } },
    { content: 'S02 已完成。', toolCalls: [] },
  )
  const stopOnFirstResume = store.resumeProduction(stopOnFirstConversationId)
  assert.equal(stopOnFirstResume.remaining, 2)
  await waitFor(() => !store.isStreaming && stopOnFirstConversation.production?.status === 'done')
  assert.equal(motionCreateRequests.length, createsBeforeStopOnFirst + 2)
  assert.deepEqual(stopOnFirstConversation.production.shots.map((shot) => shot.status), ['succeeded', 'succeeded'])
  assert.deepEqual(stopOnFirstConversation.production.shots.map((shot) => shot.attempt), [2, 1])

  // 显式引擎指令解析：单镜指定 AIGC/动画优先于当前模式，且不误伤其他镜头。
  const { engineIntentForMessage } = await server.ssrLoadModule('/src/features/agent/engineIntent.ts')
  const singleAigcIntent = engineIntentForMessage('S06 现在用 AIGC 模式生成')
  assert.equal(singleAigcIntent.explicit, true)
  assert.equal(singleAigcIntent.shotEngines.S06, 'aigc')
  assert.equal(singleAigcIntent.globalEngine, undefined)
  assert.equal(singleAigcIntent.preferredEngine, 'aigc')
  const mixedIntent = engineIntentForMessage('S06 用 AIGC 模式生成，其余镜头保持动画')
  assert.equal(mixedIntent.shotEngines.S06, 'aigc')
  assert.equal(mixedIntent.globalEngine, 'animation')
  assert.equal(mixedIntent.preferredEngine, undefined)
  const changedMindIntent = engineIntentForMessage('S06 不要用动画，改用 AIGC 生成')
  assert.equal(changedMindIntent.shotEngines.S06, 'aigc')
  assert.equal(changedMindIntent.globalEngine, undefined, '改口句仍应绑定到前面点名的镜号')
  const selectedMotionPhraseIntent = engineIntentForMessage('是这段直接使用AIGC模式生成。')
  assert.equal(selectedMotionPhraseIntent.explicit, true, '选中片段修改意见里的 AIGC 明确指令也必须识别')
  assert.equal(selectedMotionPhraseIntent.globalEngine, 'aigc')
  // MiniMax-M4/M3 是文本改稿模型，不是 AIGC 视频/图片生成引擎；不能因此把动画改稿误判成跨模式。
  for (const phrase of [
    '全部的动画部分都不要放大了，并且全部用minimaxm4模型重新过一遍动画需求。',
    '用 MiniMax-M4 模型重新过一遍这段动画',
    '全部用 minimax m3 模型改动画',
  ]) {
    const modelIntent = engineIntentForMessage(phrase)
    assert.equal(modelIntent.explicit, false, `文本模型名不得触发 AIGC 引擎判断：${phrase}`)
    assert.equal(modelIntent.globalEngine, undefined)
    assert.deepEqual(modelIntent.shotEngines, {})
  }
  const videoModelIntent = engineIntentForMessage('这段用 MiniMax H3 重新生成')
  assert.equal(videoModelIntent.explicit, true, '真正的视频模型仍必须识别为 AIGC')
  assert.equal(videoModelIntent.globalEngine, 'aigc')

  const waitForConversationProduction = async (conversation, statuses = ['done']) => {
    for (let index = 0; index < 3000; index += 1) {
      if (statuses.includes(conversation.production?.status) && !store.isStreaming) return
      await sleepFor(4)
    }
    assert.fail(JSON.stringify({ production: conversation.production, messages: conversation.messages.slice(-3) }))
  }

  // 动画模式里明确点名 S06 用 AIGC：只把 S06 切到 AIGC 视频生成，S01 保留原动画工程；
  // 模型只返回 S06 时宿主必须保留其余镜头，确认后原位把 S06 动效片段替换成 AIGC 视频。
  const mixedConversation = store.createConversation()
  mixedConversation.mode = 'create'
  mixedConversation.creativeEngine = 'animation'
  mixedConversation.projectId = projects.createProject('混合引擎单镜 AIGC').id
  const mixedConversationId = mixedConversation.id
  const mixedTitle = '混合引擎两镜'
  const mixedBrief = '动画模式默认两镜，S06 被明确点名改用 AIGC。'
  const mixedContinuity = '两镜保持同一品牌背景。'
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: mixedTitle, brief: mixedBrief, continuity: mixedContinuity,
        storyboard_text: 'S01 动画开场\nS06 动画收尾', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [
          { id: 'S01', prompt: 'S01 动画标题从中心进入。', duration: 4 },
          { id: 'S06', prompt: 'S06 动画品牌落版。', duration: 4 },
        ],
      },
    },
    { content: '两镜动画分镜已准备。', toolCalls: [] },
  )
  await store.sendMessage('制作两镜动画教程', { conversationId: mixedConversationId })
  assert.equal(mixedConversation.storyboard?.engine, 'animation')
  assert.deepEqual(mixedConversation.storyboard.shots.map((shot) => [shot.id, shot.engine || mixedConversation.storyboard.engine]), [['S01', 'animation'], ['S06', 'animation']])
  assert.ok(mixedConversation.storyboard.shots.every((shot) => shot.referenceSource === 'code'))
  const mixedInitialCreates = motionCreateRequests.length
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '混合初始 S01', at: 0, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${mixedInitialCreates + 1}`, source: motionSource('S01', false) } },
    { content: 'S01 动画已完成。', toolCalls: [] },
    { name: 'create_motion_project', args: { name: '混合初始 S06', at: 4, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${mixedInitialCreates + 2}`, source: motionSource('S06', false) } },
    { content: 'S06 动画已完成。', toolCalls: [] },
  )
  confirmStoryboardDraft('animation')
  await waitForConversationProduction(mixedConversation)
  assert.equal(mixedConversation.production.shots.length, 2)
  const oldMixedS06 = mixedConversation.production.shots.find((shot) => shot.id === 'S06')
  const oldMixedS06ClipId = oldMixedS06.clipId
  const oldMixedS06MotionId = oldMixedS06.motionId
  const oldMixedS06ClipUrl = oldMixedS06.clipUrl
  assert.ok(oldMixedS06ClipId && oldMixedS06MotionId)

  const motionCreatesBeforeSingleAigc = motionCreateRequests.length
  const videoCreatesBeforeSingleAigc = videoCreateRequests.length
  const requestBeforeSingleAigc = modelRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: mixedTitle, brief: mixedBrief, continuity: mixedContinuity,
        storyboard_text: 'S06 改用 AIGC 生成', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [{ id: 'S06', prompt: 'S06 用 AIGC 重新生成品牌落版特写。', duration: 4 }],
      },
    },
    { content: '已把 S06 改为 AIGC 分镜。', toolCalls: [] },
  )
  await store.sendMessage('S06 现在用 AIGC 模式生成', { conversationId: mixedConversationId, automation: 'default' })
  const singleAigcRequest = modelRequests[requestBeforeSingleAigc]
  assert.ok(
    singleAigcRequest.messages.some((message) => message.role === 'system' &&
      String(message.content).includes('本轮明确引擎指令') && String(message.content).includes('S06=AIGC')),
    '本轮显式引擎指令必须注入模型上下文',
  )
  const singleAigcTools = singleAigcRequest.tools.map((tool) => tool.function.name)
  assert.ok(
    singleAigcTools.indexOf('generate_video') < singleAigcTools.indexOf('create_motion_project'),
    '明确点名 AIGC 的单轮应把 AIGC 工具排在动画工程前',
  )
  assert.deepEqual(
    mixedConversation.storyboard.shots.map((shot) => [shot.id, shot.engine || mixedConversation.storyboard.engine]),
    [['S01', 'animation'], ['S06', 'aigc']],
    '模型只返回 S06 时也必须保留 S01，并为 S06 记录 AIGC 引擎',
  )
  assert.equal(mixedConversation.storyboard.engine, 'animation', '混合分镜保留原默认引擎，逐镜记录覆盖')
  assert.equal(mixedConversation.storyboard.shots[0].referenceSource, 'code', '未点名镜头保留原动画参考图')
  assert.notEqual(mixedConversation.storyboard.shots[1].referenceSource, 'code', '被点名 AIGC 的 S06 必须改用图片模型参考图')
  assert.equal(videoCreateRequests.length, videoCreatesBeforeSingleAigc, '确认前不得创建视频任务')
  confirmStoryboardDraft('animation')
  await waitForConversationProduction(mixedConversation)
  assert.equal(motionCreateRequests.length, motionCreatesBeforeSingleAigc, 'S06 改 AIGC 后绝不能新建动画工程')
  assert.equal(videoCreateRequests.length, videoCreatesBeforeSingleAigc + 1, '只有 S06 进入 AIGC 视频生成')
  assert.equal(videoCreateRequests.at(-1).shot, 'S06')
  const mixedS01 = mixedConversation.production.shots.find((shot) => shot.id === 'S01')
  const mixedS06 = mixedConversation.production.shots.find((shot) => shot.id === 'S06')
  assert.equal(mixedS01.engine, 'animation')
  assert.equal(mixedS01.status, 'succeeded')
  assert.ok(mixedS01.motionId)
  assert.equal(mixedS06.engine, 'aigc')
  assert.equal(mixedS06.status, 'succeeded')
  assert.equal(mixedS06.motionId, undefined, 'S06 最终交付必须脱离动画工程')
  assert.ok(mixedS06.generationId)
  assert.equal(mixedS06.clipId, oldMixedS06ClipId, 'AIGC 结果必须原位替换 S06 旧动效片段')
  assert.notEqual(mixedS06.clipUrl, oldMixedS06ClipUrl)
  const mixedProjectAfter = projects.getProject(mixedConversation.projectId)
  const mixedClipsAfter = mixedProjectAfter.tracks.flatMap((track) => track.clips)
  const replacedS06Clip = mixedClipsAfter.find((clip) => clip.id === oldMixedS06ClipId)
  assert.equal(replacedS06Clip?.kind, 'video', '旧动效片段应原地转成 AIGC 视频片段')
  assert.equal(replacedS06Clip?.motionId, undefined, '转成 AIGC 视频后不得继续挂旧动画工程来源')
  assert.equal(replacedS06Clip?.url, mixedS06.clipUrl)
  assert.equal(mixedClipsAfter.filter((clip) => clip.motionId === oldMixedS06MotionId).length, 0)

  // 动画模式下直接 generate_video（模型没写 scene_id）也必须归到被点名的 S02，
  // 并把既有动效片段原位替换为 AIGC 视频，而不是另起一段游离素材。
  const directAigcConversation = stopOnFirstConversation
  const directOldS02 = directAigcConversation.production.shots.find((shot) => shot.id === 'S02')
  const directOldS02ClipId = directOldS02.clipId
  const directOldS02MotionId = directOldS02.motionId
  assert.ok(directOldS02ClipId && directOldS02MotionId)
  const directMotionCreatesBefore = motionCreateRequests.length
  const directVideoCreatesBefore = videoCreateRequests.length
  queuedResponses.push(
    { name: 'generate_video', args: { prompt: 'S02 改用 AIGC 生成产品特写画面', duration: 4 } },
    { content: 'S02 已按 AIGC 生成。', toolCalls: [] },
  )
  await store.sendMessage('S02 现在用 AIGC 模式生成', { conversationId: directAigcConversation.id, automation: 'default' })
  for (let index = 0; index < 3000; index += 1) {
    const target = directAigcConversation.production?.shots.find((shot) => shot.id === 'S02')
    if (target?.engine === 'aigc' && target.status === 'succeeded' && target.clipUrl !== directOldS02ClipId) break
    await sleepFor(4)
  }
  const directS02 = directAigcConversation.production.shots.find((shot) => shot.id === 'S02')
  const directS01 = directAigcConversation.production.shots.find((shot) => shot.id === 'S01')
  assert.equal(directS02.engine, 'aigc')
  assert.equal(directS02.status, 'succeeded')
  assert.equal(directS02.motionId, undefined)
  assert.ok(directS02.generationId)
  assert.equal(directS02.clipId, directOldS02ClipId)
  assert.equal(motionCreateRequests.length, directMotionCreatesBefore, '直接 AIGC 不得再建动画工程')
  assert.equal(videoCreateRequests.length, directVideoCreatesBefore + 1)
  assert.equal(videoCreateRequests.at(-1).shot, 'S02', '未写 scene_id 时宿主应自动归到被点名的 S02')
  assert.equal(directS01.engine, 'animation')
  assert.equal(directS01.motionId, directS01.motionId)
  const directProjectAfter = projects.getProject(directAigcConversation.projectId)
  const directS02Clip = directProjectAfter.tracks.flatMap((track) => track.clips)
    .find((clip) => clip.id === directOldS02ClipId)
  assert.equal(directS02Clip?.kind, 'video')
  assert.equal(directS02Clip?.motionId, undefined)
  assert.equal(directAigcConversation.storyboard.shots.find((shot) => shot.id === 'S02').engine, 'aigc')
  assert.equal(directAigcConversation.storyboard.shots.find((shot) => shot.id === 'S01').engine, 'animation')

  // 用户明确要求 S06 走 AIGC 时，宿主仍放开全部工具权限；跨模式工具直接执行，不再硬拦截。
  const gateConversation = store.createConversation()
  gateConversation.mode = 'create'
  gateConversation.creativeEngine = 'animation'
  gateConversation.projectId = projects.createProject('显式 AIGC 允许跨模式工具').id
  const gateCreatesBefore = motionCreateRequests.length
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: 'S06 跨模式动画工程', at: 0, duration: 4 } },
    { content: '已按要求直接执行动效工程创建。', toolCalls: [] },
  )
  await store.sendMessage('S06 用 AIGC 模式生成', { conversationId: gateConversation.id, automation: 'default' })
  assert.equal(motionCreateRequests.length, gateCreatesBefore + 1, '全权限下跨模式工具不再被硬拦截')
  assert.equal(gateConversation.messages.at(-1).run.activities[0].status, 'succeeded')

  // AIGC 模式里点名 S06 用动画：S06 走动画工程，S01 保持 AIGC 视频生成。
  const crossModeConversation = store.createConversation()
  crossModeConversation.mode = 'create'
  crossModeConversation.creativeEngine = 'aigc'
  crossModeConversation.projectId = projects.createProject('混合引擎单镜动画').id
  const crossModeConversationId = crossModeConversation.id
  const crossRequestBefore = modelRequests.length
  const videoCreatesBeforeCross = videoCreateRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: '跨模式混合两镜', brief: 'AIGC 默认，S06 被点名改用动画。', continuity: '同一品牌场景。',
        storyboard_text: 'S01 AIGC 开场\nS06 动画落版', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [
          { id: 'S01', prompt: 'S01 AIGC 生成品牌开场标题。', duration: 4 },
          { id: 'S06', prompt: 'S06 动画落版标题逐字出现。', duration: 4 },
        ],
      },
    },
    { content: '跨模式分镜已准备。', toolCalls: [] },
  )
  await store.sendMessage('S06 用动画模式生成，其余镜头用 AIGC', { conversationId: crossModeConversationId })
  const crossRequest = modelRequests[crossRequestBefore]
  assert.ok(
    crossRequest.messages.some((message) => message.role === 'system' &&
      String(message.content).includes('S06=动画工程')),
    '点名动画的单镜指令必须注入模型上下文',
  )
  assert.equal(crossModeConversation.storyboard.engine, 'aigc')
  assert.deepEqual(
    crossModeConversation.storyboard.shots.map((shot) => [shot.id, shot.engine]),
    [['S01', 'aigc'], ['S06', 'animation']],
  )
  assert.equal(crossModeConversation.storyboard.shots[1].referenceSource, 'code', 'S06 动画镜头用本地代码分镜图')
  assert.notEqual(crossModeConversation.storyboard.shots[0].referenceSource, 'code', 'S01 仍走 AIGC 参考图')
  const crossCreatesBefore = motionCreateRequests.length
  queuedResponses.push(
    { name: 'create_motion_project', args: { name: '跨模式 S06', at: 4, duration: 4 } },
    { name: 'write_motion_project', args: { motionId: `motion_mock_${crossCreatesBefore + 1}`, source: motionSource('S06', false) } },
    { content: 'S06 动画已完成。', toolCalls: [] },
  )
  confirmStoryboardDraft('aigc')
  await waitForConversationProduction(crossModeConversation)
  assert.equal(videoCreateRequests.length, videoCreatesBeforeCross + 1, '只有 S01 走 AIGC 视频生成')
  assert.equal(videoCreateRequests.at(-1).shot, 'S01')
  assert.equal(motionCreateRequests.length, crossCreatesBefore + 1, '只有被点名的 S06 建动画工程')
  const crossS01 = crossModeConversation.production.shots.find((shot) => shot.id === 'S01')
  const crossS06 = crossModeConversation.production.shots.find((shot) => shot.id === 'S06')
  assert.equal(crossS01.engine, 'aigc')
  assert.equal(crossS01.status, 'succeeded')
  assert.ok(crossS01.generationId)
  assert.equal(crossS06.engine, 'animation')
  assert.equal(crossS06.status, 'succeeded')
  assert.ok(crossS06.motionId)
  assert.equal(crossS06.generationId, undefined)

  // 真实场景复现：AIGC 模式下用户在时间轴选中一段动效工程，修改意见写「是这段直接使用AIGC模式生成。」。
  // 宿主必须直接走视频模型（MiniMax H3）重新生成并原位替换，不能被选中片段的动效改稿协议接管。
  const selectedAigcProjectId = projects.createProject('选中动效片段改 AIGC').id
  const selectedAigcMotionId = 'motion_dd8c6e7e87974c09'
  const selectedAigcClip = projects.appendAsset(
    selectedAigcProjectId,
    {
      kind: 'motion',
      name: 'S06 · 后厨比喻',
      url: `/local/motion/view/${selectedAigcMotionId}/index.html`,
      motionId: selectedAigcMotionId,
      source: 'chat',
    },
    { at: 33, duration: 6 },
  )
  assert.ok(selectedAigcClip)
  const selectedAigcConversation = store.createConversation(false)
  selectedAigcConversation.mode = 'create'
  selectedAigcConversation.creativeEngine = 'aigc'
  selectedAigcConversation.projectId = selectedAigcProjectId
  selectedAigcConversation.storyboard = {
    id: 'sb_selected_aigc',
    engine: 'animation',
    title: '选中片段改 AIGC',
    brief: '验证选中动效片段走视频模型',
    continuity: '同一场景',
    aspectRatio: '16:9',
    resolution: '1080P',
    delivery: 'full',
    shots: [
      { id: 'S06', prompt: 'S06 后厨蒸汽与锅气升腾，暖色灯光，电影感特写', duration: 6, engine: 'animation', referenceStatus: 'ready' },
    ],
    status: 'confirmed',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  const selectedModelsBefore = modelRequests.length
  const selectedVideoBefore = videoCreateRequests.length
  const selectedMotionCreatesBefore = motionCreateRequests.length
  queuedResponses.push(
    {
      name: 'generate_video',
      args: {
        prompt: 'S06 镜头：暖色灯光下的后厨电影感视频，蒸汽与锅气升腾，镜头缓慢推进。',
        target_clip_id: selectedAigcClip.id,
      },
    },
    { content: '已分析选中片段需求，并按改写后的镜头提示词重新生成、原位替换为 AIGC 视频。', toolCalls: [] },
  )
  await store.sendMessage('', {
    conversationId: selectedAigcConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'aigc',
    projectId: selectedAigcProjectId,
    clips: [{
      id: selectedAigcClip.id,
      name: selectedAigcClip.name,
      kind: 'motion',
      trackId: 'trk_selected_aigc',
      trackName: '轨道 1',
      trackKind: 'video',
      start: selectedAigcClip.start,
      duration: selectedAigcClip.duration,
      url: selectedAigcClip.url,
      motionId: selectedAigcMotionId,
      scope: 'clip',
      note: '是这段直接使用AIGC模式生成。',
    }],
  })
  for (let index = 0; index < 3000; index += 1) {
    const current = projects.getProject(selectedAigcProjectId)?.tracks
      .flatMap((track) => track.clips)
      .find((clip) => clip.id === selectedAigcClip.id)
    if (current?.kind === 'video' && current.url.includes('mock.local')) break
    await sleepFor(4)
  }
  const replacedSelectedClip = projects.getProject(selectedAigcProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === selectedAigcClip.id)
  assert.equal(modelRequests.length, selectedModelsBefore + 2, '选中动效片段指定 AIGC 时必须先经过聊天模型分析需求')
  const selectedRequest = modelRequests.at(-1)
  assert.ok(selectedRequest.tools.some((tool) => tool.function.name === 'generate_image'), '选中片段修改必须开放图片生成工具')
  assert.ok(selectedRequest.tools.some((tool) => tool.function.name === 'generate_video'), '选中片段修改必须开放视频生成工具')
  const selectedRequestText = JSON.stringify(selectedRequest.messages)
  assert.match(selectedRequestText, /后厨蒸汽与锅气升腾/, '模型上下文必须带出原镜头画面描述')
  assert.match(selectedRequestText, /明确要求把选中的动效工程改用 AIGC/, '模型必须收到显式改走 AIGC 的执行协议')
  assert.equal(motionCreateRequests.length, selectedMotionCreatesBefore, '点名的 AIGC 片段不得新建或改写动画工程')
  assert.equal(videoCreateRequests.length, selectedVideoBefore + 1, '必须走默认 HappyWan 视频生成链路')
  const selectedVideoCreate = videoCreateRequests.at(-1)
  assert.equal(selectedVideoCreate.shot, 'S06')
  assert.equal(selectedVideoCreate.body.model, 'HappyWan')
  const selectedVideoBody = JSON.stringify(selectedVideoCreate.body.input || selectedVideoCreate.body.content || selectedVideoCreate.body.prompt || '')
  assert.match(selectedVideoBody, /S06 镜头：暖色灯光下的后厨电影感视频/, '视频提示词应使用模型分析改写后的提示词')
  assert.doesNotMatch(selectedVideoBody, /是这段直接使用AIGC模式生成/, '不得把用户原话未经分析直接交给视频模型')
  assert.ok(replacedSelectedClip, '目标片段不能丢失')
  assert.equal(replacedSelectedClip.kind, 'video', '动效工程片段必须原位替换为 AIGC 视频片段')
  assert.equal(replacedSelectedClip.motionId, undefined, '替换后不得继续挂旧动效工程')
  assert.equal(replacedSelectedClip.start, 33, '原位替换必须保留原时间点')
  assert.equal(replacedSelectedClip.duration, 6, '原位替换必须保留原时长')
  assert.match(replacedSelectedClip.url, /mock\.local\/generated\/mock_task_/)
  const replacedAsset = projects.getProject(selectedAigcProjectId)?.assets
    .find((asset) => asset.id === replacedSelectedClip.assetId)
  assert.equal(replacedAsset?.kind, 'video')
  const selectedGeneration = selectedAigcConversation.messages.at(-1).generations
    ?.find((generation) => generation.kind === 'video')
  assert.equal(selectedGeneration?.status, 'succeeded')
  assert.equal(selectedGeneration?.replacementStatus, 'replaced')
  assert.equal(selectedGeneration?.targetSourceKind, 'motion')
  assert.equal(
    selectedVideoCreate.body.input?.prompt || selectedVideoCreate.body.content?.find((item) => item.type === 'text')?.text,
    'S06 镜头：暖色灯光下的后厨电影感视频，蒸汽与锅气升腾，镜头缓慢推进。',
  )

  // 选中 AIGC 视频修改：必须先由模型分析需求；要求先生成图片时，
  // 先生成中间参考图（不替换原视频），再以该图为首帧生成同长度视频并原位替换。
  const selectedVideoProjectId = projects.createProject('选中 AIGC 视频先图后视频').id
  const selectedVideoClip = projects.appendAsset(
    selectedVideoProjectId,
    {
      kind: 'video',
      name: 'S06 · 后厨剪影',
      url: 'https://mock.local/uploads/s06-aigc-original.mp4',
      duration: 9,
      source: 'library',
    },
    { at: 33, duration: 9 },
  )
  assert.ok(selectedVideoClip)
  const selectedVideoConversation = store.createConversation(false)
  selectedVideoConversation.mode = 'create'
  selectedVideoConversation.creativeEngine = 'aigc'
  selectedVideoConversation.projectId = selectedVideoProjectId
  selectedVideoConversation.storyboard = {
    id: 'sb_selected_video_aigc',
    engine: 'aigc',
    title: '后厨剪影',
    brief: '验证选中视频先图后视频并原位替换',
    continuity: '暖黄暗调后厨、四个厨师黑色剪影',
    aspectRatio: '16:9',
    resolution: '1080P',
    delivery: 'full',
    shots: [
      {
        id: 'S06',
        prompt: '暖黄暗调后厨，一盏钨丝灯照亮蒸汽，四个黑色剪影厨师在长操作台后忙碌',
        duration: 9,
        engine: 'aigc',
        referenceStatus: 'ready',
        referenceImage: 'https://mock.local/uploads/s06-reference-frame.png',
        referenceSource: 'aigc',
      },
    ],
    status: 'confirmed',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  selectedVideoConversation.production = {
    id: 'prod_selected_video_aigc',
    engine: 'aigc',
    title: '后厨剪影',
    brief: '验证选中视频先图后视频并原位替换',
    continuity: '暖黄暗调后厨、四个厨师黑色剪影',
    aspectRatio: '16:9',
    resolution: '1080P',
    delivery: 'full',
    batchSize: 1,
    status: 'succeeded',
    shots: [{
      id: 'S06',
      prompt: '暖黄暗调后厨，一盏钨丝灯照亮蒸汽，四个黑色剪影厨师在长操作台后忙碌',
      duration: 9,
      timelineStart: 33,
      engine: 'aigc',
      clipId: selectedVideoClip.id,
      clipUrl: selectedVideoClip.url,
      generationId: 'gen_original_s06',
      status: 'succeeded',
    }],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  const rawVideoRequest = 'AIGC：请你重新先生成图片，然后生成对应的视频。时长9秒钟。暖黄暗调后厨、近纯黑底，上方一盏暖黄钨丝灯作主光。'
  const analyzedImagePrompt = '暖黄暗调后厨主光参考画面：近纯黑背景，上方一盏暖黄钨丝灯，长操作台与四位厨师黑色剪影。'
  const analyzedVideoPrompt = '9 秒暖黄暗调后厨镜头：钨丝灯侧逆光把蒸汽与浮尘照成金色，四位剪影厨师依次整理蔬菜、切菜、颠锅并回头递菜。'
  const selectedVideoModelsBefore = modelRequests.length
  const selectedVideoImagesBefore = generationRequests.filter((item) => String(item.url).includes('/images/')).length
  const selectedVideoCreatesBefore = videoCreateRequests.length
  queuedResponses.push(
    {
      name: 'generate_image',
      args: {
        prompt: analyzedImagePrompt,
        aspect_ratio: '16:9',
        target_clip_id: selectedVideoClip.id,
      },
    },
    {
      name: 'generate_video',
      args: (request) => {
        const toolMessage = [...(request.messages || [])].reverse()
          .find((item) => item.role === 'tool' && item.name === 'generate_image')
        const parsed = JSON.parse(String(toolMessage?.content || '{}'))
        assert.equal(parsed.intermediate, true, '选中视频先生成的图片必须是中间参考图')
        return {
          prompt: analyzedVideoPrompt,
          target_clip_id: selectedVideoClip.id,
          reference_generation_id: parsed.generationId,
        }
      },
    },
    { content: '已按需求分析先生成参考图，再用该图生成 9 秒视频并原位替换选中片段。', toolCalls: [] },
  )
  await store.sendMessage(rawVideoRequest, {
    conversationId: selectedVideoConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'aigc',
    projectId: selectedVideoProjectId,
    clips: [{
      id: selectedVideoClip.id,
      name: selectedVideoClip.name,
      kind: 'video',
      trackId: 'trk_selected_video_aigc',
      trackName: '轨道 1',
      trackKind: 'video',
      start: 33,
      duration: 9,
      url: selectedVideoClip.url,
      assetName: 's06-aigc-original.mp4',
      scope: 'clip',
      note: rawVideoRequest,
    }],
  })
  for (let index = 0; index < 4000; index += 1) {
    const current = projects.getProject(selectedVideoProjectId)?.tracks
      .flatMap((track) => track.clips)
      .find((clip) => clip.id === selectedVideoClip.id)
    if (current?.kind === 'video' && current.url.includes('mock.local/generated')) break
    await sleepFor(4)
  }
  assert.equal(modelRequests.length, selectedVideoModelsBefore + 3, '选中视频修改必须经过模型分析、先出图、再出视频三步')
  const firstVideoEditRequest = modelRequests[selectedVideoModelsBefore]
  assert.ok(firstVideoEditRequest.tools.some((tool) => tool.function.name === 'generate_image'))
  assert.ok(firstVideoEditRequest.tools.some((tool) => tool.function.name === 'generate_video'))
  assert.match(JSON.stringify(firstVideoEditRequest.messages), /选中图片\/视频修改：必须先分析用户需求/)
  assert.match(JSON.stringify(firstVideoEditRequest.messages), /参考图|s06-reference-frame/, '选中视频上下文应带出可用参考画面')
  assert.equal(
    generationRequests.filter((item) => String(item.url).includes('/images/')).length,
    selectedVideoImagesBefore + 1,
    '必须先调用一次图片生成作为中间参考图',
  )
  const imageBodyText = JSON.stringify(generationRequests
    .filter((item) => String(item.url).includes('/images/'))
    .at(-1)?.body || '')
  assert.match(imageBodyText, /暖黄暗调后厨主光参考画面/)
  assert.doesNotMatch(imageBodyText, /AIGC：请你重新先生成图片/, '图片模型不得直接收到未经分析的用户原话')
  assert.equal(videoCreateRequests.length, selectedVideoCreatesBefore + 1, '中间图片生成后必须再生成一次视频')
  const chainedVideoCreate = videoCreateRequests.at(-1)
  const chainedContent = chainedVideoCreate.body.input?.media || chainedVideoCreate.body.content || []
  assert.equal(chainedVideoCreate.body.parameters?.duration ?? chainedVideoCreate.body.duration, 9, '视频生成必须保留选中片段原时长')
  assert.equal(chainedVideoCreate.body.input?.prompt || chainedContent.find((item) => item.type === 'text')?.text, analyzedVideoPrompt)
  const firstFrame = chainedContent.find((item) => item.type === 'first_frame' || item.type === 'image_url')
  assert.equal(firstFrame?.type, 'first_frame')
  assert.equal(firstFrame?.url ?? firstFrame?.image_url?.url, 'https://mock.local/generated/cup.png', '视频首帧必须使用上一步生成的图片')
  assert.doesNotMatch(JSON.stringify(chainedContent), /AIGC：请你重新先生成图片/, '视频模型不得直接收到未经分析的用户原话')
  const replacedSelectedVideo = projects.getProject(selectedVideoProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === selectedVideoClip.id)
  assert.equal(replacedSelectedVideo?.kind, 'video')
  assert.equal(replacedSelectedVideo?.start, 33, '原位替换必须保留原时间点')
  assert.equal(replacedSelectedVideo?.duration, 9, '原位替换必须保留原时长')
  assert.match(replacedSelectedVideo?.url || '', /mock\.local\/generated\/mock_task_/)
  const selectedVideoGenerations = selectedVideoConversation.messages.at(-1).generations || []
  const intermediateImage = selectedVideoGenerations.find((item) => item.kind === 'image')
  const finalVideo = selectedVideoGenerations.find((item) => item.kind === 'video')
  assert.equal(intermediateImage?.intermediate, true, '中间参考图必须标记为 intermediate')
  assert.equal(intermediateImage?.replacementStatus, undefined, '中间参考图不得覆盖原视频片段')
  assert.equal(finalVideo?.status, 'succeeded')
  assert.equal(finalVideo?.replacementStatus, 'replaced')
  assert.equal(finalVideo?.referenceGenerationId, intermediateImage?.id)
  assert.equal(finalVideo?.referenceImageUrl, 'https://mock.local/generated/cup.png')
  const syncedProductionShot = selectedVideoConversation.production.shots.find((shot) => shot.id === 'S06')
  assert.equal(syncedProductionShot?.clipUrl, finalVideo?.videoUrl, '原位替换后制作单镜头地址必须同步为新视频')
  assert.equal(syncedProductionShot?.generationId, finalVideo?.id, '原位替换后制作单镜头结果必须指向最新生成')

  // 选中 AIGC 视频直接重做：模型分析后直接调用 generate_video（不先生成图片），
  // 宿主用原视频作参考生成新视频并原位替换。
  const directRedoProjectId = projects.createProject('选中 AIGC 视频直接重做').id
  const directRedoClip = projects.appendAsset(
    directRedoProjectId,
    {
      kind: 'video',
      name: 'S02 · 产品镜头',
      url: 'https://mock.local/uploads/s02-direct-original.mp4',
      duration: 5,
      source: 'library',
    },
    { at: 8, duration: 5 },
  )
  assert.ok(directRedoClip)
  const directRedoSourceUrl = directRedoClip.url
  const directRedoConversation = store.createConversation(false)
  directRedoConversation.mode = 'create'
  directRedoConversation.creativeEngine = 'aigc'
  directRedoConversation.projectId = directRedoProjectId
  const directRedoModelsBefore = modelRequests.length
  const directRedoImagesBefore = generationRequests.filter((item) => String(item.url).includes('/images/')).length
  const directRedoVideosBefore = videoCreateRequests.length
  const directVideoPrompt = '产品特写镜头重做：柔和侧光下金属杯缓慢旋转，背景压暗，镜头轻微推近。'
  queuedResponses.push(
    {
      name: 'generate_video',
      args: {
        prompt: directVideoPrompt,
        target_clip_id: directRedoClip.id,
        duration: 5,
      },
    },
    { content: '已分析需求并直接重做视频，原位替换选中片段。', toolCalls: [] },
  )
  await store.sendMessage('把这段视频重做一下，背景压暗一点', {
    conversationId: directRedoConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'aigc',
    projectId: directRedoProjectId,
    clips: [{
      id: directRedoClip.id,
      name: directRedoClip.name,
      kind: 'video',
      trackId: 'trk_direct_redo',
      trackName: '轨道 1',
      trackKind: 'video',
      start: 8,
      duration: 5,
      url: directRedoClip.url,
      scope: 'clip',
    }],
  })
  for (let index = 0; index < 4000; index += 1) {
    const current = projects.getProject(directRedoProjectId)?.tracks
      .flatMap((track) => track.clips)
      .find((clip) => clip.id === directRedoClip.id)
    if (current?.kind === 'video' && current.url.includes('mock.local/generated')) break
    await sleepFor(4)
  }
  assert.equal(modelRequests.length, directRedoModelsBefore + 2, '直接重做视频也要先经过模型分析')
  assert.equal(
    generationRequests.filter((item) => String(item.url).includes('/images/')).length,
    directRedoImagesBefore,
    '直接重做视频不应额外生成图片',
  )
  assert.equal(videoCreateRequests.length, directRedoVideosBefore + 1)
  const directVideoCreate = videoCreateRequests.at(-1)
  const directReferenceVideo = directVideoCreate.body.input?.media?.find((item) => item.type === 'reference_video')
  if (directReferenceVideo) {
    assert.equal(directReferenceVideo.url, directRedoSourceUrl, '直接重做视频必须使用原视频作参考')
    assert.equal(directVideoCreate.body.parameters?.reference_task_type, 'edit')
    assert.equal(directVideoCreate.body.parameters?.duration, -1)
  } else {
    assert.equal(directVideoCreate.body.content?.find((item) => item.type === 'video_url')?.role, 'reference_video')
    assert.equal(
      directVideoCreate.body.content?.find((item) => item.type === 'video_url')?.video_url?.url,
      directRedoSourceUrl,
      '直接重做视频必须使用原视频作参考',
    )
  }
  assert.equal(directVideoCreate.body.input?.prompt || directVideoCreate.body.content?.find((item) => item.type === 'text')?.text, directVideoPrompt)
  assert.doesNotMatch(JSON.stringify(directVideoCreate.body.input || directVideoCreate.body.content), /把这段视频重做一下/, '不得把用户原话直接当视频提示词')
  const replacedDirectRedo = projects.getProject(directRedoProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === directRedoClip.id)
  assert.equal(replacedDirectRedo?.start, 8)
  assert.equal(replacedDirectRedo?.duration, 5)
  const directRedoGeneration = directRedoConversation.messages.at(-1).generations
    ?.find((item) => item.kind === 'video')
  assert.equal(directRedoGeneration?.replacementStatus, 'replaced')

  // 智能时长（duration=-1）：请求原样传 -1，成功后把上游实际输出时长回填到生成记录与项目片段。
  const smartDurationProjectId = projects.createProject('智能时长回填实际时长').id
  const smartDurationConversation = store.createConversation(false)
  smartDurationConversation.mode = 'create'
  smartDurationConversation.creativeEngine = 'aigc'
  smartDurationConversation.projectId = smartDurationProjectId
  smartDurationConversation.storyboard = {
    id: 'sb_smart_duration',
    engine: 'aigc',
    title: '智能时长',
    brief: '智能时长视频',
    continuity: '同一场景',
    status: 'confirmed',
    shots: [],
    storyboardText: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  const smartVideosBefore = videoCreateRequests.length
  queuedResponses.push(
    {
      name: 'generate_video',
      args: {
        prompt: 'SMART-DURATION 海边日落慢镜头，海浪自然推近',
        model: 'HappyWan',
        duration: -1,
        aspect_ratio: '16:9',
        resolution: '1080P',
      },
    },
    { content: '已启动智能时长视频。', toolCalls: [] },
  )
  await store.sendMessage('用智能时长生成一段海边视频', {
    conversationId: smartDurationConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'aigc',
    projectId: smartDurationProjectId,
  })
  let smartDurationGeneration
  for (let index = 0; index < 4000; index += 1) {
    smartDurationGeneration = smartDurationConversation.messages
      .flatMap((message) => message.generations || [])
      .find((generation) => generation.kind === 'video' && generation.prompt.includes('SMART-DURATION'))
    if (smartDurationGeneration?.status === 'succeeded') break
    await sleepFor(4)
  }
  assert.equal(videoCreateRequests.length, smartVideosBefore + 1)
  assert.equal(videoCreateRequests.at(-1).body.parameters?.duration, -1)
  assert.equal(smartDurationGeneration?.status, 'succeeded')
  assert.equal(smartDurationGeneration?.duration, 7, '成功后必须回填上游实际输出时长')
  const smartDurationClip = projects.getProject(smartDurationProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.url === smartDurationGeneration?.videoUrl)
  assert.equal(smartDurationClip?.duration, 7, '项目片段必须使用实际输出时长而不是 -1')

  // 选中片段修改只能绑定本轮选中目标：模型越权指定未选中片段必须被宿主拦截，原片段保持不动。
  const guardProjectId = projects.createProject('选中片段越权目标拦截').id
  const guardSelectedClip = projects.appendAsset(
    guardProjectId,
    {
      kind: 'video',
      name: 'S01 · 选中镜头',
      url: 'https://mock.local/uploads/guard-selected.mp4',
      duration: 6,
      source: 'library',
    },
    { at: 0, duration: 6 },
  )
  const guardOtherClip = projects.appendAsset(
    guardProjectId,
    {
      kind: 'video',
      name: 'S02 · 未选中镜头',
      url: 'https://mock.local/uploads/guard-unselected.mp4',
      duration: 6,
      source: 'library',
    },
    { at: 6, duration: 6 },
  )
  assert.ok(guardSelectedClip && guardOtherClip)
  const guardConversation = store.createConversation(false)
  guardConversation.mode = 'create'
  guardConversation.creativeEngine = 'aigc'
  guardConversation.projectId = guardProjectId
  const guardVideosBefore = videoCreateRequests.length
  queuedResponses.push(
    {
      name: 'generate_video',
      args: {
        prompt: '试图改动未选中镜头的分析提示词。',
        target_clip_id: guardOtherClip.id,
      },
    },
    { content: '目标片段不在本轮选中范围，未修改任何片段。', toolCalls: [] },
  )
  await store.sendMessage('把这段视频重做一下', {
    conversationId: guardConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'aigc',
    projectId: guardProjectId,
    clips: [{
      id: guardSelectedClip.id,
      name: guardSelectedClip.name,
      kind: 'video',
      trackId: 'trk_guard_selected',
      trackName: '轨道 1',
      trackKind: 'video',
      start: 0,
      duration: 6,
      url: guardSelectedClip.url,
      scope: 'clip',
    }],
  })
  for (let index = 0; index < 4000; index += 1) {
    if (guardConversation.messages.at(-1)?.status === 'done') break
    await sleepFor(4)
  }
  assert.equal(videoCreateRequests.length, guardVideosBefore, '越权 target_clip_id 不得发起任何视频生成')
  const guardClips = projects.getProject(guardProjectId)?.tracks.flatMap((track) => track.clips) || []
  assert.equal(guardClips.find((clip) => clip.id === guardSelectedClip.id)?.url, guardSelectedClip.url)
  assert.equal(guardClips.find((clip) => clip.id === guardOtherClip.id)?.url, guardOtherClip.url)
  assert.equal(guardConversation.messages.at(-1).generations?.length || 0, 0, '越权调用不得产生生成记录')

  // 动画模式下选中动效片段并要求 AIGC：不再按模式边界拦截，直接进入模型并注入跨模式改写协议。
  const animationAigcProjectId = projects.createProject('动画模式选中片段改 AIGC').id
  const animationAigcMotionId = 'motion_animation_to_aigc_01'
  const animationAigcClip = projects.appendAsset(
    animationAigcProjectId,
    {
      kind: 'motion',
      name: 'S03 · 动画转视频',
      url: `/local/motion/view/${animationAigcMotionId}/index.html`,
      motionId: animationAigcMotionId,
      source: 'chat',
    },
    { at: 12, duration: 5 },
  )
  assert.ok(animationAigcClip)
  const animationAigcConversation = store.createConversation(false)
  animationAigcConversation.mode = 'create'
  animationAigcConversation.creativeEngine = 'animation'
  animationAigcConversation.projectId = animationAigcProjectId
  animationAigcConversation.storyboard = {
    id: 'sb_animation_to_aigc',
    engine: 'animation',
    title: '动画模式显式 AIGC',
    brief: '验证动画模式下的跨模式交互提示',
    continuity: '同一场景',
    aspectRatio: '16:9',
    resolution: '1080P',
    delivery: 'full',
    shots: [
      { id: 'S03', prompt: 'S03 机械结构缓缓展开，冷色轮廓光，微距镜头', duration: 5, engine: 'animation', referenceStatus: 'ready' },
    ],
    status: 'confirmed',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  const animationAigcModelsBefore = modelRequests.length
  const animationAigcVideosBefore = videoCreateRequests.length
  const animationAigcCreatesBefore = motionCreateRequests.length
  queuedResponses.push({ content: '已分析跨模式 AIGC 改稿请求。', toolCalls: [] })
  await store.sendMessage('用 AIGC 模式重新生成这段', {
    conversationId: animationAigcConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'animation',
    projectId: animationAigcProjectId,
    clips: [{
      id: animationAigcClip.id,
      name: animationAigcClip.name,
      kind: 'motion',
      trackId: 'trk_animation_aigc',
      trackName: '轨道 1',
      trackKind: 'video',
      start: animationAigcClip.start,
      duration: animationAigcClip.duration,
      url: animationAigcClip.url,
      motionId: animationAigcMotionId,
      scope: 'clip',
    }],
  })
  const animationAigcAssistant = animationAigcConversation.messages.at(-1)
  assert.equal(animationAigcAssistant.status, 'done', animationAigcAssistant.error || '')
  assert.equal(animationAigcAssistant.error, undefined)
  assert.equal(modelRequests.length, animationAigcModelsBefore + 1, '跨模式请求应直接进入聊天模型')
  assert.equal(motionCreateRequests.length, animationAigcCreatesBefore, '本轮仅分析需求，不新建动画工程')
  assert.equal(videoCreateRequests.length, animationAigcVideosBefore, '本轮仅分析需求，未发起视频生成')
  const animationAigcRequest = modelRequests.at(-1)
  assert.match(JSON.stringify(animationAigcRequest.messages), /明确要求把选中的动效工程改用 AIGC/, '应注入跨模式 AIGC 改写协议')
  assert.ok(animationAigcRequest.tools.some((tool) => tool.function.name === 'generate_video'))
  assert.ok(animationAigcRequest.tools.some((tool) => tool.function.name === 'create_motion_project'))
  const animationAigcAfter = projects.getProject(animationAigcProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === animationAigcClip.id)
  assert.equal(animationAigcAfter?.kind, 'motion')
  assert.equal(animationAigcAfter?.motionId, animationAigcMotionId)
  assert.equal(animationAigcAfter?.start, 12)
  assert.equal(animationAigcConversation.storyboard.shots[0].engine, 'animation')

  // AIGC 模式下选中动画片段但没有明确要求 AIGC：同样直接进入模型，按动效工程改稿上下文处理。
  const aigcModeMotionProjectId = projects.createProject('AIGC 模式选中动画片段').id
  const aigcModeMotionId = 'motion_aigc_mode_guard_01'
  const aigcModeMotionClip = projects.appendAsset(
    aigcModeMotionProjectId,
    {
      kind: 'motion',
      name: 'S02 · 动效片段',
      url: `/local/motion/view/${aigcModeMotionId}/index.html`,
      motionId: aigcModeMotionId,
      source: 'chat',
    },
    { at: 0, duration: 4 },
  )
  assert.ok(aigcModeMotionClip)
  const aigcModeMotionConversation = store.createConversation(false)
  aigcModeMotionConversation.mode = 'create'
  aigcModeMotionConversation.creativeEngine = 'aigc'
  aigcModeMotionConversation.projectId = aigcModeMotionProjectId
  const aigcModeModelsBefore = modelRequests.length
  const aigcModeVideosBefore = videoCreateRequests.length
  queuedResponses.push({ content: '已按动效工程改稿上下文分析需求。', toolCalls: [] })
  await store.sendMessage('整体不要放大', {
    conversationId: aigcModeMotionConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'aigc',
    projectId: aigcModeMotionProjectId,
    clips: [{
      id: aigcModeMotionClip.id,
      name: aigcModeMotionClip.name,
      kind: 'motion',
      trackId: 'trk_aigc_mode_motion',
      trackName: '轨道 1',
      trackKind: 'video',
      start: 0,
      duration: 4,
      url: aigcModeMotionClip.url,
      motionId: aigcModeMotionId,
      scope: 'clip',
      note: '整体不要放大',
    }],
  })
  const aigcModeMotionAssistant = aigcModeMotionConversation.messages.at(-1)
  assert.equal(aigcModeMotionAssistant.status, 'done', aigcModeMotionAssistant.error || '')
  assert.equal(aigcModeMotionAssistant.error, undefined)
  assert.equal(modelRequests.length, aigcModeModelsBefore + 1, 'AIGC 模式下选中动画片段也可直接进入模型改稿')
  assert.equal(videoCreateRequests.length, aigcModeVideosBefore)
  const aigcModeMotionRequest = modelRequests.at(-1)
  assert.match(JSON.stringify(aigcModeMotionRequest.messages), /所有模式与引擎都可直接编辑动效工程源码/)
  assert.ok(aigcModeMotionRequest.tools.some((tool) => tool.function.name === 'write_motion_project'))
  const aigcModeMotionAfter = projects.getProject(aigcModeMotionProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === aigcModeMotionClip.id)
  assert.equal(aigcModeMotionAfter?.kind, 'motion')
  assert.equal(aigcModeMotionAfter?.motionId, aigcModeMotionId)

  // 动画模式下选中 AIGC 图片/视频：不再按模式拦截，直接进入模型并注入媒体修改规则。
  const animationModeMediaProjectId = projects.createProject('动画模式选中 AIGC 视频').id
  const animationModeMediaClip = projects.appendAsset(
    animationModeMediaProjectId,
    {
      kind: 'video',
      name: 'S06 · AIGC 视频',
      url: 'https://mock.local/uploads/s06-animation-mode.mp4',
      duration: 5,
      source: 'library',
    },
    { at: 0, duration: 5 },
  )
  assert.ok(animationModeMediaClip)
  const animationModeMediaConversation = store.createConversation(false)
  animationModeMediaConversation.mode = 'create'
  animationModeMediaConversation.creativeEngine = 'animation'
  animationModeMediaConversation.projectId = animationModeMediaProjectId
  const animationModeMediaModelsBefore = modelRequests.length
  const animationModeMediaVideosBefore = videoCreateRequests.length
  queuedResponses.push({ content: '已按选中媒体修改规则分析需求。', toolCalls: [] })
  await store.sendMessage('左上角补一段说明文字', {
    conversationId: animationModeMediaConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'animation',
    projectId: animationModeMediaProjectId,
    clips: [{
      id: animationModeMediaClip.id,
      name: animationModeMediaClip.name,
      kind: 'video',
      trackId: 'trk_animation_mode_media',
      trackName: '轨道 1',
      trackKind: 'video',
      start: 0,
      duration: 5,
      url: animationModeMediaClip.url,
      assetName: 's06-animation-mode.mp4',
      scope: 'clip',
      note: '左上角补一段说明文字',
    }],
  })
  const animationModeMediaAssistant = animationModeMediaConversation.messages.at(-1)
  assert.equal(animationModeMediaAssistant.status, 'done', animationModeMediaAssistant.error || '')
  assert.equal(animationModeMediaAssistant.error, undefined)
  assert.equal(modelRequests.length, animationModeMediaModelsBefore + 1)
  assert.equal(videoCreateRequests.length, animationModeMediaVideosBefore)
  const animationModeMediaRequest = modelRequests.at(-1)
  assert.match(JSON.stringify(animationModeMediaRequest.messages), /本轮是选中图片\/视频修改/)
  assert.ok(animationModeMediaRequest.tools.some((tool) => tool.function.name === 'generate_video'))
  const animationModeMediaAfter = projects.getProject(animationModeMediaProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === animationModeMediaClip.id)
  assert.equal(animationModeMediaAfter?.url, 'https://mock.local/uploads/s06-animation-mode.mp4')

  // 动画模式下选中动效片段，消息里提到用 MiniMax-M4 模型改稿：属于动画改稿，不得被误判成 AIGC 跨模式。
  const animationM4ProjectId = projects.createProject('动画模式 M4 改稿').id
  const animationM4MotionId = 'motion_animation_m4_01'
  const animationM4Clip = projects.appendAsset(
    animationM4ProjectId,
    {
      kind: 'motion',
      name: 'S05 · 四段流水线',
      url: `/local/motion/view/${animationM4MotionId}/index.html`,
      motionId: animationM4MotionId,
      source: 'chat',
    },
    { at: 8, duration: 5 },
  )
  assert.ok(animationM4Clip)
  const animationM4Conversation = store.createConversation(false)
  animationM4Conversation.mode = 'create'
  animationM4Conversation.creativeEngine = 'animation'
  animationM4Conversation.projectId = animationM4ProjectId
  const animationM4ModelsBefore = modelRequests.length
  const animationM4VideosBefore = videoCreateRequests.length
  queuedResponses.push({ content: '已按动画模式修改选中的动效工程。', toolCalls: [] })
  await store.sendMessage('全部的动画部分都不要放大了，并且全部用minimaxm4模型重新过一遍动画需求。', {
    conversationId: animationM4Conversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'animation',
    projectId: animationM4ProjectId,
    clips: [{
      id: animationM4Clip.id,
      name: animationM4Clip.name,
      kind: 'motion',
      trackId: 'trk_animation_m4',
      trackName: '轨道 1',
      trackKind: 'video',
      start: 8,
      duration: 5,
      url: animationM4Clip.url,
      motionId: animationM4MotionId,
      scope: 'clip',
      note: '不要放大',
    }],
  })
  const animationM4Assistant = animationM4Conversation.messages.at(-1)
  assert.equal(animationM4Assistant.status, 'done', animationM4Assistant.error || '')
  assert.equal(animationM4Assistant.error, undefined)
  assert.equal(modelRequests.length, animationM4ModelsBefore + 1, '动画模式改稿必须正常进入模型')
  const animationM4Request = modelRequests.at(-1)
  const animationM4UserText = animationM4Request.messages
    .filter((message) => message.role === 'user')
    .at(-1)?.content || ''
  assert.match(String(animationM4UserText), /所有模式与引擎都可直接编辑动效工程源码/, '应进入动效工程改稿上下文与规则')
  assert.match(String(animationM4UserText), /minimaxm4/i)
  assert.equal(videoCreateRequests.length, animationM4VideosBefore, '不得调用 AIGC 视频生成')
  const animationM4After = projects.getProject(animationM4ProjectId)?.tracks
    .flatMap((track) => track.clips)
    .find((clip) => clip.id === animationM4Clip.id)
  assert.equal(animationM4After?.kind, 'motion')
  assert.equal(animationM4After?.motionId, animationM4MotionId)

  // 两类片段混选：两种模式下都直接进入模型，使用完整工具集，不再拒绝混选。
  const mixedGuardProjectId = projects.createProject('混选模式边界').id
  const mixedGuardMotionId = 'motion_mixed_guard_01'
  const mixedGuardMotionClip = projects.appendAsset(
    mixedGuardProjectId,
    { kind: 'motion', name: 'S01 · 动效', url: `/local/motion/view/${mixedGuardMotionId}/index.html`, motionId: mixedGuardMotionId, source: 'chat' },
    { at: 0, duration: 4 },
  )
  const mixedGuardVideoClip = projects.appendAsset(
    mixedGuardProjectId,
    { kind: 'video', name: 'S06 · 视频', url: 'https://mock.local/uploads/s06-mixed-guard.mp4', duration: 5, source: 'library' },
    { at: 4, duration: 5 },
  )
  assert.ok(mixedGuardMotionClip && mixedGuardVideoClip)
  const mixedGuardClips = [{
    id: mixedGuardMotionClip.id,
    name: mixedGuardMotionClip.name,
    kind: 'motion',
    trackId: 'trk_mixed_guard_motion',
    trackName: '轨道 1',
    trackKind: 'video',
    start: 0,
    duration: 4,
    url: mixedGuardMotionClip.url,
    motionId: mixedGuardMotionId,
    scope: 'clip',
    note: '整体不要放大',
  }, {
    id: mixedGuardVideoClip.id,
    name: mixedGuardVideoClip.name,
    kind: 'video',
    trackId: 'trk_mixed_guard_video',
    trackName: '轨道 2',
    trackKind: 'video',
    start: 4,
    duration: 5,
    url: 'https://mock.local/uploads/s06-mixed-guard.mp4',
    assetName: 's06-mixed-guard.mp4',
    scope: 'clip',
    note: '左上角补一段说明文字',
  }]
  for (const engine of ['aigc', 'animation']) {
    const mixedGuardModelsBefore = modelRequests.length
    const mixedGuardVideosBefore = videoCreateRequests.length
    const mixedGuardConversation = store.createConversation(false)
    mixedGuardConversation.mode = 'create'
    mixedGuardConversation.creativeEngine = engine
    mixedGuardConversation.projectId = mixedGuardProjectId
    queuedResponses.push({ content: `已按 ${engine} 模式分析混选需求。`, toolCalls: [] })
    await store.sendMessage('按各自意见修改', {
      conversationId: mixedGuardConversation.id,
      mode: 'create',
      automation: 'default',
      creativeEngine: engine,
      projectId: mixedGuardProjectId,
      clips: mixedGuardClips,
    })
    const mixedGuardAssistant = mixedGuardConversation.messages.at(-1)
    assert.equal(mixedGuardAssistant.status, 'done', mixedGuardAssistant.error || '')
    assert.equal(mixedGuardAssistant.error, undefined)
    assert.equal(modelRequests.length, mixedGuardModelsBefore + 1, '混选应直接进入模型')
    assert.equal(videoCreateRequests.length, mixedGuardVideosBefore, '仅分析需求不触发视频生成')
    const mixedRequest = modelRequests.at(-1)
    assert.equal(mixedRequest.tools.length, 25, '混选也开放完整工具集')
    assert.match(JSON.stringify(mixedRequest.messages), /整体不要放大/)
    assert.match(JSON.stringify(mixedRequest.messages), /左上角补一段说明文字/)
  }
  const mixedGuardClipsAfter = projects.getProject(mixedGuardProjectId)?.tracks.flatMap((track) => track.clips) || []
  assert.equal(mixedGuardClipsAfter.find((clip) => clip.id === mixedGuardMotionClip.id)?.kind, 'motion')
  assert.equal(mixedGuardClipsAfter.find((clip) => clip.id === mixedGuardMotionClip.id)?.motionId, mixedGuardMotionId)
  assert.equal(mixedGuardClipsAfter.find((clip) => clip.id === mixedGuardVideoClip.id)?.url, 'https://mock.local/uploads/s06-mixed-guard.mp4')

  // @ 引用：多个引用同句共存；@模板10 不能被 @模板1 前缀截断。
  const mentionSegments = splitMentionSegments(
    '用 @模板10 做开场，再用 @模板1 收尾。',
    ['@模板1', '@模板10'],
  )
  assert.deepEqual(
    mentionSegments.filter((segment) => segment.mention).map((segment) => segment.text),
    ['@模板10', '@模板1'],
    '多个 @引用 必须各自完整高亮',
  )
  assert.equal(mentionSegments.map((segment) => segment.text).join(''), '用 @模板10 做开场，再用 @模板1 收尾。')
  const mentionAttachments = describeAttachments(
    [{ id: 'a1', kind: 'image', name: '场景.png', url: '/generated/uploads/a.png' }, { id: 'a2', kind: 'video', name: '动作.mp4', url: '/generated/uploads/b.mp4' }],
    { mentionable: true },
  )
  assert.ok(mentionAttachments.includes('@素材1、@素材2'), '@素材N 必须能对应到素材清单')
  assert.ok(mentionAttachments.includes('参考图 1：场景.png') && mentionAttachments.includes('参考视频 2：动作.mp4'))
  const audioAttachment = {
    id: 'a3',
    kind: 'audio',
    name: '02-48.mp3',
    mime: 'audio/mpeg',
    size: 3_800_000,
    duration: 168,
    url: '/generated/uploads/02-48.mp3',
    path: '/tmp/generated/uploads/02-48.mp3',
    text: '转写文字',
    createdAt: Date.now(),
  }
  const audioDescription = describeAttachments([audioAttachment])
  assert.ok(audioDescription.includes('素材地址：/generated/uploads/02-48.mp3'), '音频附件必须把可读地址交给模型')
  assert.ok(!audioDescription.includes('本机路径'), '云端模型只拿到 URL，不暴露本机绝对路径')
  const localAudioDescription = describeAttachments([audioAttachment], { includePaths: true })
  assert.ok(localAudioDescription.includes('素材地址：/generated/uploads/02-48.mp3'))
  assert.ok(localAudioDescription.includes('本机路径：/tmp/generated/uploads/02-48.mp3'))
  const mentionTemplates = describeTemplates([
    { name: '纸感手写', category: '风格', guide: '手写纸感。', images: [] },
    { name: '极简白底', category: '版式', guide: '极简白底。', images: [] },
  ])
  assert.ok(mentionTemplates.includes('@模板1、@模板2'), '@模板N 必须能对应到模板清单')
  assert.ok(mentionTemplates.includes('已应用模板 1') && mentionTemplates.includes('已应用模板 2'))
  const mentionSpecial = describeTemplates([
    { id: 'ui-click-soft', name: '轻点', category: '音效库', guide: '音效说明。', images: [], source: 'sfx' },
    { name: '极简白底', category: '版式', guide: '极简白底。', images: [] },
    { id: 'ui-tap-wood', name: '木击', category: '音效库', guide: '音效说明二。', images: [], source: 'sfx' },
  ])
  assert.ok(mentionSpecial.includes('@音效1') && mentionSpecial.includes('@音效2'), '音效引用按 @音效N 独立编号')
  assert.ok(mentionSpecial.includes('@模板1'), '模板引用使用 @模板N')
  assert.ok(mentionSpecial.includes('已应用音效 1 · @音效1') && mentionSpecial.includes('已应用音效 2 · @音效2'))
  assert.ok(mentionSpecial.includes('已应用模板 1 · @模板1'))
  const specialSegments = splitMentionSegments(
    '先用 @音效1，再用 @模板1。',
    ['@模板1', '@音效1'],
  )
  assert.deepEqual(
    specialSegments.filter((segment) => segment.mention).map((segment) => segment.text),
    ['@音效1', '@模板1'],
    '@音效 / @模板 需同时高亮',
  )

  // “继续任务”必须续用上一轮计划：不能重建计划，也不能从第一步重读。
  const planConversation = store.createConversation(false)
  const planRun = {
    version: 1, status: 'stopped', phase: 'done', currentStep: 2,
    plan: [
      { id: 'plan_1', content: '读取 5 个动效工程', status: 'completed' },
      { id: 'plan_2', content: 'S01 改为图纸绘制 Logo', status: 'in_progress' },
      { id: 'plan_3', content: 'S02-S05 去椭圆遮罩并换抠图', status: 'pending' },
    ],
    activities: [], startedAt: Date.now() - 4_000, updatedAt: Date.now() - 3_000,
  }
  planConversation.messages.push(
    { id: 'plan_user_1', role: 'user', content: '把这 5 个动效工程按清单改好', createdAt: Date.now() - 5_000, status: 'done' },
    { id: 'plan_assistant_1', role: 'assistant', content: '已读取 S01，先改蓝图镜头。', createdAt: Date.now() - 3_000, status: 'stopped', run: planRun },
  )
  const planRequestStart = modelRequests.length
  queuedResponses.push({ content: '接着改 S01。', toolCalls: [] })
  await store.sendMessage('继续任务', { conversationId: planConversation.id })
  await waitFor(() => !store.isStreaming)
  const planRequest = modelRequests[planRequestStart]
  const planNote = planRequest.messages.find(
    (message) => message.role === 'system' && String(message.content).startsWith('## 当前任务计划（执行事实'),
  )
  assert.ok(planNote, '续跑时必须把上一轮计划作为执行事实回注')
  assert.match(planNote.content, /\[已完成\] 读取 5 个动效工程/)
  assert.match(planNote.content, /\[进行中\] S01 改为图纸绘制 Logo/)
  assert.match(planNote.content, /\[待办\] S02-S05/)
  assert.match(planNote.content, /不要新建计划/, '必须明确告诉模型不要重建计划')
  assert.match(planNote.content, /不要整份重读/, '已完成的读取步骤不应重复执行')

  // 多会话并行：最多 3 个真正运行，第 4 个排队；名额释放后自动补位。
  const { AGENT_CONVERSATION_CONCURRENCY } = await server.ssrLoadModule('/src/stores/agentStore.ts')
  assert.equal(AGENT_CONVERSATION_CONCURRENCY, 3)
  const deferred = () => {
    let release
    const promise = new Promise((resolve) => { release = resolve })
    return { promise, release }
  }
  const parallelStart = modelRequests.length
  const firstGate = deferred()
  const parallelConversations = []
  const parallelSends = []
  for (let index = 0; index < 4; index += 1) {
    const conversation = store.createConversation(false)
    parallelConversations.push(conversation)
    queuedResponses.push({ content: `并行回复 ${index + 1}`, gate: firstGate.promise })
    parallelSends.push(store.sendMessage(`并行任务 ${index + 1}`, {
      conversationId: conversation.id,
      mode: 'chat',
    }))
  }
  await waitFor(() => store.runningConversationCount === AGENT_CONVERSATION_CONCURRENCY)
  assert.equal(store.queuedConversationCount, 1)
  const queuedConversation = parallelConversations.find((conversation) =>
    store.isConversationQueued(conversation.id))
  assert.ok(queuedConversation, '第 4 个会话应排队')
  assert.equal(store.isConversationStreaming(queuedConversation.id), false)
  assert.equal(store.conversationQueuePosition(queuedConversation.id), 1)
  assert.equal(queuedConversation.messages.at(-1).queued, true)
  assert.equal(modelRequests.length, parallelStart + 3, '排队队列不能提前发起第 4 个请求')
  assert.equal(store.isStreaming, true)

  firstGate.release()
  await Promise.all(parallelSends)
  assert.equal(store.runningConversationCount, 0)
  assert.equal(store.queuedConversationCount, 0)
  assert.equal(store.isStreaming, false)
  assert.equal(modelRequests.length, parallelStart + 4)
  for (const [index, conversation] of parallelConversations.entries()) {
    assert.equal(conversation.messages.at(-1).content, `并行回复 ${index + 1}`)
    assert.equal(conversation.messages.at(-1).queued, undefined)
  }

  // 排队中的会话可以直接取消，不占用请求，也不会影响正在运行的 3 个会话。
  const secondGate = deferred()
  const cancelConversations = []
  const cancelSends = []
  for (let index = 0; index < 4; index += 1) {
    const conversation = store.createConversation(false)
    cancelConversations.push(conversation)
    queuedResponses.push({ content: `取消测试回复 ${index + 1}`, gate: secondGate.promise })
    cancelSends.push(store.sendMessage(`取消测试 ${index + 1}`, {
      conversationId: conversation.id,
      mode: 'chat',
    }))
  }
  await waitFor(() => store.queuedConversationCount === 1)
  const cancelledConversation = cancelConversations.find((conversation) =>
    store.isConversationQueued(conversation.id))
  assert.ok(cancelledConversation)
  store.stopStreaming(cancelledConversation.id)
  await waitFor(() => store.queuedConversationCount === 0)
  assert.equal(cancelledConversation.messages.at(-1).status, 'stopped')
  assert.match(cancelledConversation.messages.at(-1).error, /取消排队/)
  secondGate.release()
  await Promise.all(cancelSends)
  assert.equal(store.runningConversationCount, 0)
  assert.equal(store.isStreaming, false)

  // 上游 429 不把整轮判死：没有输出与工具副作用时自动排队，并可按 Retry-After 退避。
  queuedResponses.length = 0
  const rateLimitConversation = store.createConversation(false)
  queuedResponses.push({ status: 429, message: '当前多模态并发已满', retryAfter: 1 })
  const rateLimitSend = store.sendMessage('并发满了也要排队', {
    conversationId: rateLimitConversation.id,
    mode: 'chat',
  })
  await waitFor(() => store.isConversationQueued(rateLimitConversation.id))
  const rateLimitedMessage = rateLimitConversation.messages.at(-1)
  assert.equal(rateLimitedMessage.status, 'streaming')
  assert.equal(rateLimitedMessage.queued, true)
  assert.match(rateLimitedMessage.logs, /上游并发已满，已自动排队/)
  store.stopStreaming(rateLimitConversation.id)
  await rateLimitSend
  assert.equal(rateLimitedMessage.status, 'stopped')
  assert.equal(rateLimitedMessage.queued, undefined)

  // 账号级并发统一上限 5：AIGC 模式放行到 5 路，动画模式最多 2 路，所有入口共用同一个池。
  const {
    generationConcurrencyForEngine,
    setAccountGenerationLimit,
    accountGenerationConcurrency,
    accountGenerationActiveCount,
    accountGenerationQueuedCount,
    withAccountGenerationSlot,
  } = await server.ssrLoadModule('/src/features/agent/production.ts')
  assert.equal(generationConcurrencyForEngine('aigc'), 5)
  assert.equal(generationConcurrencyForEngine('animation'), 2)
  assert.equal(generationConcurrencyForEngine(undefined), 2)
  assert.equal(setAccountGenerationLimit(9), 5)
  assert.equal(accountGenerationConcurrency(), 5)
  assert.equal(setAccountGenerationLimit(3), 3)
  assert.equal(accountGenerationConcurrency(), 3)
  assert.equal(setAccountGenerationLimit(0), 1)
  assert.equal(setAccountGenerationLimit(5), 5)

  // 账号级槽位满时按 FIFO 排队；完成或失败都要释放名额并自动补位，且不允许后到任务插队。
  setAccountGenerationLimit(2)
  const slotGates = [deferred(), deferred(), deferred(), deferred()]
  const slotStarted = []
  const slotNotices = []
  const slotTask = (name, index) => withAccountGenerationSlot(
    async () => {
      slotStarted.push(name)
      await slotGates[index].promise
      if (name === 'A') throw new Error('mock 生成失败')
      return name
    },
    () => slotNotices.push(name),
  ).then(
    (value) => ({ status: 'fulfilled', value }),
    (error) => ({ status: 'rejected', reason: String(error?.message || error) }),
  )
  const slotTasks = [
    slotTask('A', 0),
    slotTask('B', 1),
    slotTask('C', 2),
    slotTask('D', 3),
  ]
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(slotStarted, ['A', 'B'], '前 2 个任务直接占用槽位')
  assert.deepEqual(slotNotices, ['C', 'D'], '超出额度的第 3、4 个任务必须收到排队通知')
  assert.equal(accountGenerationActiveCount(), 2)
  assert.equal(accountGenerationQueuedCount(), 2)
  // A 失败释放槽位后，C 按 FIFO 补位，D 仍然等待。
  slotGates[0].release()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(slotStarted, ['A', 'B', 'C'])
  assert.equal(accountGenerationActiveCount(), 2)
  assert.equal(accountGenerationQueuedCount(), 1)
  // B 完成释放槽位后 D 补位。
  slotGates[1].release()
  await new Promise((resolve) => setTimeout(resolve, 0))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(slotStarted, ['A', 'B', 'C', 'D'])
  assert.equal(accountGenerationQueuedCount(), 0)
  slotGates[2].release()
  slotGates[3].release()
  const slotResults = await Promise.all(slotTasks)
  assert.equal(slotResults[0].status, 'rejected')
  assert.equal(slotResults[1].value, 'B')
  assert.equal(slotResults[2].value, 'C')
  assert.equal(slotResults[3].value, 'D')
  assert.equal(accountGenerationActiveCount(), 0)
  assert.equal(accountGenerationQueuedCount(), 0)
  setAccountGenerationLimit(5)

  // 对话/工作室共用的生成中状态支持多条消息同时进行，互不覆盖。
  const { useChatStore } = await server.ssrLoadModule('/src/stores/chatStore.ts')
  const chatGenerateStore = useChatStore()
  chatGenerateStore.clearMessages()
  const generateMessageA = chatGenerateStore.addMessage({ type: 'assistant', content: '', generateType: 'video', generateStatus: 'pending' })
  const generateMessageB = chatGenerateStore.addMessage({ type: 'assistant', content: '', generateType: 'image', generateStatus: 'pending' })
  chatGenerateStore.startGenerating(generateMessageA)
  chatGenerateStore.startGenerating(generateMessageB)
  assert.equal(chatGenerateStore.isGenerating, true)
  assert.equal(chatGenerateStore.activeGenerationCount, 2)
  assert.equal(chatGenerateStore.isMessageGenerating(generateMessageA), true)
  assert.equal(chatGenerateStore.isMessageGenerating(generateMessageB), true)
  chatGenerateStore.finishGenerating(generateMessageA)
  assert.equal(chatGenerateStore.isGenerating, true, '结束一条消息不得清掉其他并发任务')
  assert.equal(chatGenerateStore.isMessageGenerating(generateMessageB), true)
  chatGenerateStore.finishGenerating(generateMessageB)
  assert.equal(chatGenerateStore.isGenerating, false)
  assert.equal(chatGenerateStore.activeGenerationCount, 0)
  chatGenerateStore.startGenerating(generateMessageA)
  chatGenerateStore.clearMessages()
  assert.equal(chatGenerateStore.isGenerating, false, '清空消息时必须同步清空生成中状态')

  // 对话等待队列：当前任务执行中追加的消息最多 3 条，按顺序续发；停止即清空。
  const queueConversation = store.createConversation('chat')
  const queueGate = deferred()
  queuedResponses.push({ gate: queueGate.promise, content: '首条任务完成。' })
  const queueFirstSend = store.sendMessage('首条长任务', {
    conversationId: queueConversation.id,
    mode: 'chat',
  })
  await waitFor(() => store.isConversationStreaming(queueConversation.id))
  assert.equal(store.enqueueMessage('队列 A', { conversationId: queueConversation.id, mode: 'chat' }), true)
  assert.equal(store.enqueueMessage('队列 B', { conversationId: queueConversation.id, mode: 'chat' }), true)
  assert.equal(store.enqueueMessage('队列 C', { conversationId: queueConversation.id, mode: 'chat' }), true)
  assert.equal(store.enqueueMessage('队列 D', { conversationId: queueConversation.id, mode: 'chat' }), false, '等待队列最多 3 条')
  assert.equal(store.queuedMessagesFor(queueConversation.id).length, 3)
  const queueRemoved = store.queuedMessagesFor(queueConversation.id)[1]
  store.removeQueuedMessage(queueConversation.id, queueRemoved.id)
  assert.deepEqual(store.queuedMessagesFor(queueConversation.id).map((item) => item.content), ['队列 A', '队列 C'])
  const queueRequestsBefore = modelRequests.length
  queuedResponses.push({ content: '队列 A 完成。' }, { content: '队列 C 完成。' })
  queueGate.release()
  await queueFirstSend
  await waitFor(() => !store.isStreaming && store.queuedMessagesFor(queueConversation.id).length === 0)
  assert.equal(modelRequests.length, queueRequestsBefore + 2, '队列里的 A、C 应按顺序各发一次，B 已被移除')
  const queueUserTexts = queueConversation.messages
    .filter((message) => message.role === 'user')
    .map((message) => message.content)
  assert.deepEqual(queueUserTexts, ['首条长任务', '队列 A', '队列 C'])

  const stopQueueGate = deferred()
  queuedResponses.push({ gate: stopQueueGate.promise, content: '停止测试完成。' })
  const stopQueueSend = store.sendMessage('停止等待队列测试', {
    conversationId: queueConversation.id,
    mode: 'chat',
  })
  await waitFor(() => store.isConversationStreaming(queueConversation.id))
  assert.equal(store.enqueueMessage('停止后不应发送', { conversationId: queueConversation.id, mode: 'chat' }), true)
  const stopQueueRequests = modelRequests.length
  store.stopStreaming(queueConversation.id)
  assert.equal(store.queuedMessagesFor(queueConversation.id).length, 0, '停止后必须清空等待队列')
  stopQueueGate.release()
  await stopQueueSend
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(modelRequests.length, stopQueueRequests, '停止后不得自动发送队列里的消息')

  // 通用模式：分镜必须逐镜收敛引擎；缺失 engine 报错、混合分镜走顺序队列、纯 AIGC 保持 aigc。
  const generalMissing = store.createConversation(false)
  generalMissing.mode = 'create'
  generalMissing.creativeEngine = 'general'
  generalMissing.projectId = projects.createProject('通用模式缺引擎校验').id
  const generalMissingId = generalMissing.id
  const missingRequestStart = modelRequests.length
  const missingGenerationStart = generationRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: '缺引擎分镜', brief: '通用模式必须逐镜填写引擎。', continuity: '同一品牌背景。',
        storyboard_text: 'S01 缺少引擎的分镜', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [{ id: 'S01', prompt: 'S01 未填写引擎的镜头。', duration: 4 }],
      },
    },
    { content: '缺少引擎，分镜未创建。', toolCalls: [] },
  )
  await store.sendMessage('制作通用模式分镜', { conversationId: generalMissingId, automation: 'default' })
  assert.equal(generalMissing.creativeEngine, 'general')
  assert.equal(generalMissing.storyboard, undefined, '通用模式缺 engine 时不得静默落为 AIGC 或被创建')
  assert.equal(modelRequests.length, missingRequestStart + 2)
  assert.ok(
    modelRequests[missingRequestStart].messages.some((message) => message.role === 'system' &&
      String(message.content).includes('创作对话 · 通用模式')),
    '通用模式系统提示词必须注入模型上下文',
  )
  assert.deepEqual(
    modelRequests[missingRequestStart].tools.map((tool) => tool.function.name),
    AGENT_NATIVE_TOOLS.map((tool) => tool.function.name),
    '通用模式无显式引擎偏好时必须保持自然工具顺序',
  )
  const missingToolResult = modelRequests[missingRequestStart + 1].messages
    .find((message) => message.role === 'tool' && message.name === 'prepare_storyboard')
  assert.match(String(missingToolResult?.content || ''), /通用模式下 S01 必须显式提供 engine/)
  assert.equal(generationRequests.length, missingGenerationStart, '缺引擎被拒绝时不得生成参考图')

  const generalMixed = store.createConversation(false)
  generalMixed.mode = 'create'
  generalMixed.creativeEngine = 'general'
  generalMixed.projectId = projects.createProject('通用模式混合分镜').id
  const generalMixedId = generalMixed.id
  const generalMixedGenerationStart = generationRequests.length
  const generalMixedVideoStart = videoCreateRequests.length
  const generalMixedMotionStart = motionCreateRequests.length
  const generalMixedTitle = '通用混合两镜'
  const generalMixedBrief = 'S01 代码动画开场，S02 AIGC 写实产品特写。'
  const generalMixedContinuity = '两镜保持同一品牌配色与暖光。'
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: generalMixedTitle, brief: generalMixedBrief, continuity: generalMixedContinuity,
        storyboard_text: 'S01 动画开场\nS02 AIGC 产品特写', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [
          {
            id: 'S01', engine: 'animation', prompt: 'S01 品牌标题代码动画，首帧标题已在位并持续推进。', duration: 4,
            reference_svg: '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#191512"/><text x="48" y="190" fill="#fff" font-size="40">S01 动画开场</text></svg>',
          },
          { id: 'S02', engine: 'aigc', prompt: 'S02 暖光下的产品写实特写，镜头缓慢推近。', duration: 4 },
        ],
      },
    },
    { content: '通用混合分镜已准备。', toolCalls: [] },
  )
  await store.sendMessage('制作通用模式混合分镜', { conversationId: generalMixedId, automation: 'default' })
  assert.equal(generalMixed.creativeEngine, 'general')
  assert.equal(generalMixed.storyboard?.engine, 'animation', '通用模式混合分镜走顺序逐镜队列')
  assert.deepEqual(
    generalMixed.storyboard.shots.map((shot) => [shot.id, shot.engine]),
    [['S01', 'animation'], ['S02', 'aigc']],
  )
  assert.equal(generalMixed.storyboard.shots[0].referenceSource, 'code', '动画镜头使用本地代码分镜图')
  assert.equal(generalMixed.storyboard.shots[1].referenceSource, 'aigc', 'AIGC 镜头由图片模型准备参考图')
  assert.equal(generationRequests.length, generalMixedGenerationStart + 1, '只有 AIGC 镜头调用图片模型')
  assert.equal(videoCreateRequests.length, generalMixedVideoStart, '确认前不得创建视频任务')
  assert.equal(motionCreateRequests.length, generalMixedMotionStart, '确认前不得创建动画工程')

  const generalMixedS01Reference = generalMixed.storyboard.shots[0].referenceImage
  const generalRedoRequestStart = modelRequests.length
  const generalRedoGenerationStart = generationRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: generalMixedTitle, brief: generalMixedBrief, continuity: generalMixedContinuity,
        storyboard_text: 'S02 单镜重做', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [{ id: 'S02', prompt: 'S02 暖光下的产品写实特写，镜头更近并缓慢推近。', duration: 4 }],
      },
    },
    { content: '已重做 S02。', toolCalls: [] },
  )
  await store.regenerateStoryboardShot(generalMixedId, 'S02', '镜头更近一点')
  assert.equal(generalMixed.creativeEngine, 'general', '单镜重做不得把通用模式覆盖成动画模式')
  assert.ok(
    modelRequests[generalRedoRequestStart].messages.some((message) => message.role === 'system' &&
      String(message.content).includes('创作对话 · 通用模式')),
  )
  assert.ok(
    modelRequests[generalRedoRequestStart].messages.some((message) => message.role === 'user' &&
      String(message.content).includes('engine="aigc"')),
    '通用模式单镜重做提示必须要求保留本镜原引擎',
  )
  assert.equal(generalMixed.storyboard.shots[0].prompt, 'S01 品牌标题代码动画，首帧标题已在位并持续推进。')
  assert.equal(generalMixed.storyboard.shots[0].referenceImage, generalMixedS01Reference, '单镜重做不得改动其他镜头参考图')
  assert.match(generalMixed.storyboard.shots[1].prompt, /镜头更近/)
  assert.deepEqual(
    generalMixed.storyboard.shots.map((shot) => [shot.id, shot.engine]),
    [['S01', 'animation'], ['S02', 'aigc']],
    '单镜重做未填写 engine 时必须沿用原镜头引擎',
  )
  assert.equal(generalMixed.storyboard.engine, 'animation')
  assert.equal(generationRequests.length, generalRedoGenerationStart + 1, '重做的 AIGC 镜头只重生成该镜参考图')

  const generalAigc = store.createConversation(false)
  generalAigc.mode = 'create'
  generalAigc.creativeEngine = 'general'
  generalAigc.projectId = projects.createProject('通用模式纯 AIGC').id
  const generalAigcId = generalAigc.id
  const generalAigcGenerationStart = generationRequests.length
  queuedResponses.push(
    {
      name: 'prepare_storyboard',
      args: {
        title: '通用纯 AIGC 两镜', brief: '两镜都用写实 AIGC 生成。', continuity: '同一人物与场景。',
        storyboard_text: 'S01 产品特写\nS02 品牌落版', aspect_ratio: '16:9', resolution: '768P', delivery: 'full',
        shots: [
          { id: 'S01', engine: 'aigc', prompt: 'S01 写实产品特写。', duration: 4 },
          { id: 'S02', engine: 'aigc', prompt: 'S02 写实品牌落版。', duration: 4 },
        ],
      },
    },
    { content: '纯 AIGC 分镜已准备。', toolCalls: [] },
  )
  await store.sendMessage('制作通用模式纯 AIGC 分镜', { conversationId: generalAigcId, automation: 'default' })
  assert.equal(generalAigc.creativeEngine, 'general')
  assert.equal(generalAigc.storyboard?.engine, 'aigc', '纯 AIGC 通用分镜必须走 AIGC 队列')
  assert.ok(generalAigc.storyboard.shots.every((shot) => shot.engine === 'aigc'))
  assert.ok(generalAigc.storyboard.shots.every((shot) => shot.referenceSource !== 'code'))
  assert.equal(generationRequests.length, generalAigcGenerationStart + 2)

  // 普通对话里接收创作交接时保留用户选定的通用模式，不因交接卡默认引擎覆盖。
  const generalHandoffConversation = store.createConversation(false)
  generalHandoffConversation.mode = 'chat'
  generalHandoffConversation.creativeEngine = 'general'
  const generalHandoffId = generalHandoffConversation.id
  queuedResponses.push(
    {
      name: 'suggest_create_mode',
      args: { target: 'create', engine: 'aigc', reason: '通用模式交接回归', prompt: '按通用模式继续制作分镜' },
    },
    { content: '是否进入创作对话？', toolCalls: [] },
  )
  await store.sendMessage('继续制作', { conversationId: generalHandoffId, automation: 'default' })
  const generalPendingMessage = generalHandoffConversation.messages.at(-1)
  assert.equal(generalPendingMessage.creativeHandoff?.status, 'pending')
  const handoffRequestStart = modelRequests.length
  queuedResponses.push({ content: '已在通用模式继续。', toolCalls: [] })
  const generalAccepted = store.acceptCreativeHandoff(generalPendingMessage.id)
  assert.equal(generalAccepted?.creativeEngine, 'general')
  await waitFor(() => !store.isConversationStreaming(generalHandoffId) && modelRequests.length > handoffRequestStart)
  assert.equal(generalHandoffConversation.creativeEngine, 'general')
  assert.ok(
    modelRequests[handoffRequestStart].messages.some((message) => message.role === 'system' &&
      String(message.content).includes('创作对话 · 通用模式')),
    '交接后的通用会话必须继续注入通用模式提示词',
  )

  // 通用模式选中动效片段：默认按片段类型走动效改稿；只有显式要求 AIGC 视频模型重生成才切到 AIGC 工具。
  const generalClipProjectId = projects.createProject('通用模式选中动效片段').id
  const generalClipMotionId = 'motion_general_selected_01'
  const generalClip = projects.appendAsset(
    generalClipProjectId,
    {
      kind: 'motion',
      name: 'S01 · 通用模式动效',
      url: `/local/motion/view/${generalClipMotionId}/index.html`,
      motionId: generalClipMotionId,
      source: 'chat',
    },
    { at: 0, duration: 4 },
  )
  assert.ok(generalClip)
  const generalClipRef = {
    id: generalClip.id,
    name: generalClip.name,
    kind: 'motion',
    trackId: 'trk_general_selected',
    trackName: '轨道 1',
    trackKind: 'video',
    start: generalClip.start,
    duration: generalClip.duration,
    url: generalClip.url,
    motionId: generalClipMotionId,
    scope: 'clip',
    note: '把标题字号调大一些。',
  }
  const generalMotionConversation = store.createConversation(false)
  generalMotionConversation.mode = 'create'
  generalMotionConversation.creativeEngine = 'general'
  generalMotionConversation.projectId = generalClipProjectId
  const generalMotionRequestStart = modelRequests.length
  queuedResponses.push({ content: '已按通用模式分析动效改稿需求。', toolCalls: [] })
  await store.sendMessage('', {
    conversationId: generalMotionConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'general',
    projectId: generalClipProjectId,
    clips: [generalClipRef],
  })
  assert.equal(generalMotionConversation.creativeEngine, 'general')
  const generalMotionRequest = modelRequests[generalMotionRequestStart]
  const generalMotionTools = generalMotionRequest.tools.map((tool) => tool.function.name)
  assert.deepEqual(generalMotionTools, agentToolsForMode('create', 'general').map((tool) => tool.function.name))
  assert.ok(generalMotionTools.includes('write_motion_project'), '全权限下选中片段仍提供动效工程改稿工具')
  assert.ok(generalMotionTools.includes('generate_video'), '全权限下选中片段同时提供 AIGC 工具')
  assert.ok(
    generalMotionRequest.messages.some((message) => message.role === 'system' &&
      String(message.content).includes('当前处于通用模式')),
    '选中动效片段时必须注入通用模式改稿规则',
  )

  const generalConvertConversation = store.createConversation(false)
  generalConvertConversation.mode = 'create'
  generalConvertConversation.creativeEngine = 'general'
  generalConvertConversation.projectId = generalClipProjectId
  const generalConvertRequestStart = modelRequests.length
  queuedResponses.push({ content: '已分析为改用 AIGC 视频模型重新生成。', toolCalls: [] })
  await store.sendMessage('', {
    conversationId: generalConvertConversation.id,
    mode: 'create',
    automation: 'default',
    creativeEngine: 'general',
    projectId: generalClipProjectId,
    clips: [{ ...generalClipRef, note: '这段改用 AIGC 视频模型重新生成。' }],
  })
  const generalConvertTools = modelRequests[generalConvertRequestStart].tools.map((tool) => tool.function.name)
  assert.ok(generalConvertTools.includes('generate_video'), '显式要求改用 AIGC 时必须开放视频生成工具')
  assert.ok(generalConvertTools.includes('write_motion_project'), '全权限下不再裁剪其他工具')
  assert.match(JSON.stringify(modelRequests[generalConvertRequestStart].messages), /明确要求把选中的动效工程改用 AIGC/)

  // 本机 CLI Agent 的通用模式提示词同样要求 AI 自行判断链路。
  const generalLocalPrompt = buildRunPrompt({
    messages: [{ role: 'user', content: '帮我做一支通用模式短片' }],
    rootDir: undefined,
    baseUrl: 'http://127.0.0.1:41739',
    agentName: 'Mock CLI',
    mode: 'create',
    automation: 'default',
    creativeEngine: 'general',
    pipelineStages: [],
  })
  assert.match(String(generalLocalPrompt), /创作对话 · 通用模式/)
  assert.match(String(generalLocalPrompt), /自行判断走「代码动画/)
  assert.match(String(generalLocalPrompt), /逐镜混用/)
  assert.doesNotMatch(
    String(generalLocalPrompt),
    /一句话到可执行脚本/,
    '本机 CLI 通用模式不能退回默认短视频脚本 Skill 预设链路',
  )

  console.log('✓ Agent Harness：SSE、多步回注、普通/创作切换、双引擎确认与持久化、取消、CLI 门禁、刷新恢复、六镜全片、三会话并行与排队、429 自动排队、账号级并发池（上限 5 / 动画 2 / FIFO 排队与失败补位）、失败重试、定位入轨、改稿原位替换、轮询幂等、续跑跳镜、计划续跑与完全模式自动确认、通用模式分镜/交接/片段路由、对话等待队列全部通过（全部为本地 mock）')
} finally {
  globalThis.fetch = originalFetch
  await server.close()
}
