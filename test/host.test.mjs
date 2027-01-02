import assert from 'node:assert/strict'
import test from 'node:test'
import { __setAppendPluginRecordLoader, apply } from '../lib/index.js'
import { PROJECTION_KEY, RECORD_TYPE } from '../lib/narrator.js'

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

function makeHarness(config = {}) {
  const records = []
  const logs = []
  const listeners = new Map()
  const cleanups = []
  const projections = new Map()
  let definition = null

  const ctx = {
    logger(name) {
      const push = (level) => (message) => logs.push({ level, name, message: String(message) })
      return { info: push('info'), warn: push('warn'), error: push('error'), debug: push('debug') }
    },
    sessionProjections: {
      async register(def) {
        definition = def
        return {
          stateOf(session) {
            return projections.get(session.id)
          },
        }
      },
    },
    on(name, callback) {
      if (!listeners.has(name)) listeners.set(name, [])
      listeners.get(name).push(callback)
      return () => {
        const list = listeners.get(name)
        const index = list.indexOf(callback)
        if (index >= 0) list.splice(index, 1)
      }
    },
    effect(factory) {
      cleanups.push(factory())
    },
  }

  __setAppendPluginRecordLoader(async () => (session, type, data) => {
    records.push({ sessionId: session.id, type, data: structuredClone(data) })
    const event = { type, ignorable: true, data: structuredClone(data) }
    projections.set(session.id, definition.apply(projections.get(session.id) ?? definition.init(), event))
  })

  async function start() {
    await apply(ctx, config)
    assert.ok(definition, 'projection should be registered')
  }

  function emit(name, ...args) {
    for (const callback of listeners.get(name) ?? []) callback(...args)
  }

  function state(session) {
    return projections.get(session.id)
  }

  async function stop() {
    for (const cleanup of cleanups.splice(0)) if (typeof cleanup === 'function') cleanup()
    __setAppendPluginRecordLoader(null)
  }

  return { ctx, records, logs, projections, definition, start, emit, state, stop, getDefinition: () => definition }
}

test('host streams local narration, records tools/results, and persists snapshots', async () => {
  const h = makeHarness({ maxEntries: 6 })
  await h.start()
  const session = { id: 'session-local' }
  const agent = { session }

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'start', attemptId: 'a1', turn: 0, step: 0 },
  })
  let state = h.state(session)
  assert.equal(state.activeId !== null, true)
  assert.equal(state.runStatus, 'running')
  assert.equal(state.entries[0].phase, 'thinking')
  assert.match(state.entries[0].text, /正在分析当前进展，确定下一步的具体动作/)

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'a1', chunk: { type: 'reasoning-delta', text: '我需要先查看项目文件，确认当前实现。' } },
  })
  state = h.state(session)
  assert.equal(state.entries.at(-1).phase, 'reasoning')
  assert.match(state.entries.at(-1).text, /检查相关代码与接口|确认现有实现/)
  assert.equal(state.entries.at(-1).step, 0)

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'a1', chunk: { type: 'tool-call-delta', index: 0, name: 'read', argumentsDelta: '{"file_path":"package.json"}' } },
  })
  assert.equal(h.state(session).entries.length, 1, 'tool argument deltas alone must not publish a premature tool entry')

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'end', attemptId: 'a1', outcome: { kind: 'committed', eventType: 'assistant/message', seq: 1 } },
  })
  state = h.state(session)
  assert.equal(state.entries.at(-1).phase, 'tool')
  assert.equal(state.entries.at(-1).text, '准备查看文件「package.json」，确认文件内容与当前状态。')
  assert.equal(state.entries.at(-1).source, 'rule')

  h.emit('session/event', session, { type: 'tool/result', data: { message: { isError: false } } })
  await tick()
  state = h.state(session)
  assert.equal(state.entries.at(-1).phase, 'result')
  assert.match(state.entries.at(-1).text, /核对工具返回的结果/)
  assert.equal(state.entries.at(-2).state, 'done')

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'start', attemptId: 'a2', turn: 0, step: 1 },
  })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'a2', chunk: { type: 'reasoning-delta', text: '现在需要修改文件并运行验证。' } },
  })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'a2', chunk: { type: 'tool-call-delta', index: 0, name: 'edit', argumentsDelta: '{"file_path":"lib/client.js"}' } },
  })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'end', attemptId: 'a2', outcome: { kind: 'committed', eventType: 'assistant/message', seq: 2 } },
  })
  assert.equal(h.state(session).entries.at(-1).text, '准备修改文件「lib/client.js」，按计划落实这处改动。')
  assert.equal(h.state(session).entries.at(-1).step, 1)

  h.emit('session/event', session, { type: 'tool/result', data: { message: { isError: true }, error: { name: 'ToolError', code: 'FAILED' } } })
  await tick()
  assert.match(h.state(session).entries.at(-1).text, /工具返回了一个问题/)

  h.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: 'a3', turn: 0, step: 2 } })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'a3', chunk: { type: 'text-delta', text: '已经完成。' } },
  })
  state = h.state(session)
  assert.equal(state.entries.at(-1).phase, 'answer')
  assert.match(state.entries.at(-1).text, /组织回答/)

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'end', attemptId: 'a3', outcome: { kind: 'committed', eventType: 'assistant/message', seq: 3 } },
  })
  state = h.state(session)
  assert.equal(state.activeId, null)
  assert.equal(state.entries.at(-1).state, 'done')
  assert.equal(state.runStatus, 'completed', 'a final answer without tool calls completes the turn even before turn/end arrives')

  h.emit('session/event', session, { type: 'turn/end', data: { turn: 0, reason: { kind: 'completed' } } })
  await tick()
  assert.equal(h.state(session).activeId, null)
  assert.equal(h.state(session).runStatus, 'completed')
  assert.equal(typeof h.state(session).completedAt, 'number')
  h.emit('session/event', session, { type: 'turn/start', data: { turn: 1 } })
  await tick()
  assert.equal(h.state(session).runStatus, 'running', 'a new turn re-enters the running state')
  assert.equal(h.state(session).completedAt, null)
  assert.ok(h.records.length >= 6)
  assert.ok(h.records.every((record) => record.type === RECORD_TYPE))
  assert.ok(h.records.every((record) => record.data.v === 1 && Array.isArray(record.data.entries)))
  assert.ok(h.logs.some((entry) => entry.level === 'info' && /思考旁白已启用/.test(entry.message)))
  assert.equal(h.getDefinition().key, PROJECTION_KEY)
  assert.equal(h.getDefinition().stateVersion, 1)
  assert.equal(h.getDefinition().wire.summary, false)
  await h.stop()
})

test('host rolls back over retries, marks failures, and keeps maxEntries bounded', async () => {
  const h = makeHarness({ maxEntries: 6 })
  await h.start()
  const session = { id: 'session-retry' }
  const agent = { session }
  h.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: 'x1', turn: 1, step: 0 } })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'x1', chunk: { type: 'reasoning-delta', text: '先检查当前状态，再决定怎么做。' } },
  })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'end', attemptId: 'x1', outcome: { kind: 'committed', eventType: 'assistant/attempt', seq: 1 } },
  })
  assert.equal(h.state(session).entries.at(-1).phase, 'retry')
  assert.match(h.state(session).entries.at(-1).text, /调整做法/)
  assert.equal(h.state(session).activeId, null)

  for (let i = 0; i < 5; i++) {
    h.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: `r${i}`, turn: 1, step: i + 1 } })
    h.emit('agent/assistant-stream', {
      agent,
      frame: { type: 'chunk', attemptId: `r${i}`, chunk: { type: 'text-delta', text: '答' } },
    })
  }
  assert.ok(h.state(session).entries.length <= 6)

  h.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'aborted' } } })
  await tick()
  assert.equal(h.state(session).activeId, null)
  assert.equal(h.state(session).runStatus, 'stopped', 'an aborted turn must not be presented as 100% complete')
  assert.match(h.state(session).entries.at(-1).text, /这一步没有走通/)
  await h.stop()
})

test('optional auxiliary model polishes reasoning narration once and falls back safely', async () => {
  const h = makeHarness({
    ai: {
      enabled: true,
      provider: 'mock-provider',
      model: 'mock-mini',
      debounceMs: 300,
      minIntervalMs: 500,
      timeoutMs: 2000,
      maxCallsPerStep: 2,
    },
  })
  const calls = []
  h.ctx.llm = {
    listProviders: () => [{ id: 'mock-provider', name: 'Mock' }],
    listModels: async (provider) => provider === 'mock-provider' ? [{ id: 'mock-mini' }] : [],
    stream(options) {
      calls.push(options)
      return (async function* () {
        yield { type: 'text-delta', text: '\n思考旁白：**正在梳理实现思路，准备开始修改。**\n' }
        yield { type: 'finish', reason: 'stop' }
      })()
    },
  }
  await h.start()
  const session = { id: 'session-ai' }
  const agent = { session }
  h.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: 'ai1', turn: 0, step: 0 } })
  h.emit('agent/assistant-stream', {
    agent,
    frame: {
      type: 'chunk',
      attemptId: 'ai1',
      chunk: {
        type: 'reasoning-delta',
        text: '我先梳理一下用户真正想要的功能和展示方式，再决定具体怎么实现这个插件以及如何组织代码结构。',
      },
    },
  })
  assert.equal(calls.length, 0, 'must wait for the debounce window before calling the auxiliary model')
  await tick(380)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].provider, 'mock-provider')
  assert.equal(calls[0].model, 'mock-mini')
  assert.equal(calls[0].purpose, 'thought-narrator')
  assert.equal(calls[0].sessionId, 'session-ai')
  assert.equal(calls[0].messages[0].role, 'user')
  let state = h.state(session)
  assert.equal(state.entries.at(-1).source, 'ai')
  assert.equal(state.entries.at(-1).text, '正在梳理实现思路，准备开始修改。')

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'ai1', chunk: { type: 'reasoning-delta', text: '继续补充一点新内容。' } },
  })
  state = h.state(session)
  assert.equal(state.entries.at(-1).text, '正在梳理实现思路，准备开始修改。', 'local keywords must not overwrite a fresh AI narration')
  await tick(380)
  assert.equal(calls.length, 1, 'must not call again before enough new reasoning or the interval')

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'end', attemptId: 'ai1', outcome: { kind: 'abandoned' } },
  })
  await tick(600)
  assert.equal(calls.length, 1, 'ending the attempt cancels pending auxiliary calls')
  await h.stop()
})

async function invokeProgressRoute(route, method, body, peer) {
  const payload = method === 'POST' ? [Buffer.from(JSON.stringify(body))] : []
  const req = {
    method,
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) yield chunk
    },
  }
  const headers = {}
  const res = {
    statusCode: 200,
    setHeader(name, value) { headers[name] = value },
    end(text) { this.text = String(text ?? '') },
  }
  await route.handler(req, res, peer ?? { principal: { kind: 'owner' } })
  return { status: res.statusCode, headers, body: res.text ? JSON.parse(res.text) : null }
}

test('progress estimator uses model fraction, sends bounded evidence, and measures reported tokens', async () => {
  const calls = []
  const answers = ['{"fractions":[0.72]}', '{"fractions":[0.31]}']
  const h = makeHarness({
    ai: { enabled: false },
    progressEstimate: {
      enabled: true,
      debounceMs: 1,
      minIntervalMs: 1,
      timeoutMs: 1000,
      maxTokens: 32,
      maxCallsPerTurn: 4,
      minEvidenceChars: 1,
    },
  })
  let route = null
  h.ctx.webServer = { register(definition) { route = definition; return () => {} } }
  h.ctx.llm = {
    listProviders: () => [{ id: 'mock-provider' }],
    listModels: async () => [{ id: 'mock-mini' }],
    stream(options) {
      calls.push(options)
      const index = calls.length - 1
      return (async function* () {
        yield { type: 'text-delta', text: answers[index] }
        yield {
          type: 'usage',
          usage: { inputTokens: 120, cacheReadTokens: 30, cacheWriteTokens: 5, outputTokens: 12 },
        }
        yield { type: 'finish', reason: 'stop' }
      })()
    },
  }
  await h.start()
  assert.equal(route.path, '/thought-narrator/progress')
  const session = { id: 'session-progress' }
  const agent = { session }
  h.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: 'p1', turn: 0, step: 0 } })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'p1', chunk: { type: 'reasoning-delta', text: '我已经完成方案比较，正在修改进度条和测试。' } },
  })
  h.emit('session/event', session, {
    type: 'todo/write',
    data: {
      todos: [
        { content: '修改进度条', status: 'in_progress' },
        { content: '运行测试', status: 'pending' },
      ],
    },
  })
  await tick(420)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].purpose, 'thought-narrator-progress')
  assert.equal(calls[0].maxTokens, 32)
  assert.equal(calls[0].sessionId, 'session-progress')
  const prompt = calls[0].messages[0].content[0].text
  assert.match(prompt, /修改进度条/)
  assert.match(prompt, /已经完成方案比较/)
  assert.ok(prompt.length < 1500, 'estimator prompt stays bounded')
  let progress = h.state(session).progress
  assert.equal(progress.fraction, 0.72)
  assert.equal(progress.source, 'model')
  assert.equal(progress.tokens.totalTokens, 167)
  assert.equal(progress.tokens.inputTokens, 120, 'uncached prompt tokens follow DSH TokenUsage semantics')
  assert.equal(progress.tokens.cacheReadTokens, 30)
  assert.equal(progress.tokens.cacheWriteTokens, 5)
  assert.equal(progress.tokens.outputTokens, 12)
  assert.equal(progress.turnUsage.totalTokens, 167)

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'p1', chunk: { type: 'reasoning-delta', text: '实现已改完，正在补充边界场景测试。' } },
  })
  await tick(1100)
  assert.equal(calls.length, 2)
  progress = h.state(session).progress
  assert.equal(progress.fraction, 0.72, 'a lower later estimate cannot make the same active task regress')
  assert.equal(progress.turnUsage.totalTokens, 334)
  assert.equal(progress.turnUsage.cacheReadTokens, 60)
  assert.equal(progress.turnUsage.cacheWriteTokens, 10)
  const snapshot = await invokeProgressRoute(route, 'GET')
  assert.equal(snapshot.status, 200)
  assert.equal(snapshot.body.enabled, true)
  assert.equal(snapshot.body.stats.calls, 2)
  assert.equal(snapshot.body.stats.errors, 0)
  assert.equal(snapshot.body.stats.unreportedUsageCalls, 0)
  assert.equal(snapshot.body.stats.promptTokens, 310)
  assert.equal(snapshot.body.stats.inputTokens, 240)
  assert.equal(snapshot.body.stats.totalTokens, 334)
  assert.equal(snapshot.body.stats.cacheReadTokens, 60)
  await h.stop()
})

test('progress estimation switch guards access, cancels pending work, and resumes from the same checklist', async () => {
  const calls = []
  const h = makeHarness({
    ai: { enabled: false },
    progressEstimate: {
      enabled: true,
      debounceMs: 300,
      minIntervalMs: 1000,
      timeoutMs: 1000,
      maxTokens: 32,
      maxCallsPerTurn: 4,
      minEvidenceChars: 1,
    },
  })
  let route = null
  h.ctx.webServer = { register(definition) { route = definition; return () => {} } }
  h.ctx.llm = {
    listProviders: () => [{ id: 'mock-provider' }],
    listModels: async () => [{ id: 'mock-mini' }],
    stream() {
      calls.push({})
      return (async function* () {
        yield { type: 'text-delta', text: '{"fraction":0.5}' }
        yield { type: 'finish', reason: 'stop' }
      })()
    },
  }
  await h.start()
  const session = { id: 'session-progress-toggle' }
  const agent = { session }
  h.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: 't1', turn: 0, step: 0 } })
  h.emit('session/event', session, {
    type: 'todo/write',
    data: { todos: [{ content: '正在实现的功能', status: 'in_progress' }, { content: '待办', status: 'pending' }] },
  })
  await tick(30)
  const denied = await invokeProgressRoute(route, 'GET', undefined, { principal: { kind: 'guest' } })
  assert.equal(denied.status, 403)
  const bad = await invokeProgressRoute(route, 'POST', { enabled: 'no' })
  assert.equal(bad.status, 400)
  const off = await invokeProgressRoute(route, 'POST', { enabled: false })
  assert.equal(off.status, 200)
  assert.equal(off.body.enabled, false)
  await tick(380)
  assert.equal(calls.length, 0, 'turning estimation off cancels the pending timer')
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 't1', chunk: { type: 'reasoning-delta', text: '关闭期间的新推理不应触发调用。' } },
  })
  await tick(380)
  assert.equal(calls.length, 0)
  const on = await invokeProgressRoute(route, 'POST', { enabled: true })
  assert.equal(on.status, 200)
  assert.equal(on.body.enabled, true)
  await tick(430)
  assert.equal(calls.length, 1, 'turning estimation back on resumes from the already-recorded checklist/evidence')
  assert.equal(h.state(session).progress.fraction, 0.5)
  const post = await invokeProgressRoute(route, 'PUT', { enabled: true })
  assert.equal(post.status, 405)
  assert.equal(post.headers.allow, 'GET, POST')
  await h.stop()
})

test('combined auxiliary call returns narration plus every active fraction in one request', async () => {
  const calls = []
  const answers = [
    '{"narration":"正在并行修改进度条、合并旁白请求并补充测试。","fractions":[0.2,0.6]}',
    '{"narration":"已完成两项主要改动，正在核对测试结果并准备发布。","fractions":[1.0,0.9]}',
  ]
  const h = makeHarness({
    ai: {
      enabled: true, provider: 'mock-provider', model: 'mock-mini', autoSelect: false,
      debounceMs: 250, minIntervalMs: 500, timeoutMs: 1000, maxTokens: 48, maxChars: 1200, maxCallsPerStep: 3,
    },
    progressEstimate: {
      enabled: true, debounceMs: 300, minIntervalMs: 1000, timeoutMs: 1000,
      maxTokens: 64, maxCallsPerTurn: 8, minEvidenceChars: 1, maxChars: 1200,
    },
  })
  h.ctx.llm = {
    stream(options) {
      calls.push(options)
      const index = calls.length - 1
      return (async function* () {
        yield { type: 'text-delta', text: answers[index] }
        if (index === 0) {
          yield { type: 'usage', usage: { inputTokens: 120, cacheReadTokens: 30, cacheWriteTokens: 5, outputTokens: 12 } }
        } else {
          yield { type: 'usage', usage: { inputTokens: 150, cacheReadTokens: 20, cacheWriteTokens: 2, outputTokens: 14 } }
        }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  await h.start()
  const session = { id: 'session-combined' }
  const agent = { session }
  h.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: 'c1', turn: 0, step: 0 } })
  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'c1', chunk: { type: 'reasoning-delta', text: '我先核对当前接口和任务清单，然后并行修改进度条、合并旁白请求，最后补充测试并核对结果。' } },
  })
  h.emit('session/event', session, {
    type: 'todo/write',
    data: {
      todos: [
        { content: '设计多任务结构', status: 'completed' },
        { content: '实现进度条', status: 'in_progress' },
        { content: '合并旁白请求', status: 'in_progress' },
        { content: '运行完整验证', status: 'pending' },
      ],
    },
  })
  await tick(380)
  assert.equal(calls.length, 1, 'one reasoning turn with progress active makes only one auxiliary call')
  assert.equal(calls[0].purpose, 'thought-narrator-combined')
  assert.equal(calls[0].maxTokens, 88)
  const prompt = calls[0].messages[0].content[0].text
  assert.match(calls[0].system, /"narration"/)
  assert.match(calls[0].system, /"fractions"/)
  assert.match(prompt, /实现进度条/)
  assert.match(prompt, /合并旁白请求/)
  let state = h.state(session)
  assert.equal(state.activeId !== null, true)
  assert.equal(state.entries.at(-1).source, 'ai')
  assert.equal(state.entries.at(-1).text, '正在并行修改进度条、合并旁白请求并补充测试。')
  assert.equal(state.progress.source, 'model')
  assert.equal(state.progress.call, 1)
  assert.deepEqual(state.progress.active.map((item) => [item.task, item.fraction]), [['实现进度条', 0.2], ['合并旁白请求', 0.6]])
  assert.equal(state.progress.tokens.totalTokens, 167)
  assert.equal(state.progress.turnUsage.totalTokens, 167)
  await tick(1100)
  assert.equal(calls.length, 1, 'the combined call also satisfies narration, so no second thought-narrator call may follow')

  h.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'c1', chunk: { type: 'reasoning-delta', text: '测试已经逐个运行，界面和宿主都在核对边界情况，现在继续处理剩余项目。' } },
  })
  await tick(1100)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].purpose, 'thought-narrator-combined')
  state = h.state(session)
  assert.equal(state.progress.call, 2)
  assert.deepEqual(state.progress.active.map((item) => [item.task, item.fraction]), [['实现进度条', 0.98], ['合并旁白请求', 0.9]])
  assert.equal(state.progress.turnUsage.totalTokens, 353)
  assert.equal(state.entries.at(-1).text, '已完成两项主要改动，正在核对测试结果并准备发布。')
  await h.stop()
})

test('a host restart mid-turn resumes checklist, progress budget, backoff, and accumulated usage', async () => {
  const config = {
    ai: { enabled: false },
    progressEstimate: {
      enabled: true, debounceMs: 300, minIntervalMs: 1000, timeoutMs: 1000,
      maxTokens: 48, maxCallsPerTurn: 4, minEvidenceChars: 1, maxChars: 1200,
    },
  }
  const session = { id: 'session-resume-progress' }
  const agent = { session }
  const calls1 = []
  const h1 = makeHarness(config)
  h1.ctx.llm = {
    listProviders: () => [{ id: 'mock-provider' }],
    listModels: async () => [{ id: 'mock-mini' }],
    stream(options) {
      calls1.push(options)
      return (async function* () {
        yield { type: 'text-delta', text: '{"fractions":[0.4,0.2]}' }
        yield { type: 'usage', usage: { inputTokens: 80, cacheReadTokens: 10, cacheWriteTokens: 1, outputTokens: 9 } }
        yield { type: 'finish', reason: 'stop' }
      })()
    },
  }
  await h1.start()
  h1.emit('agent/assistant-stream', { agent, frame: { type: 'start', attemptId: 'r1', turn: 0, step: 0 } })
  h1.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'r1', chunk: { type: 'reasoning-delta', text: '正在同时处理两个子任务，先读取接口，再核对当前实现和边界场景。' } },
  })
  h1.emit('session/event', session, {
    type: 'todo/write',
    data: { todos: [{ content: '任务A', status: 'in_progress' }, { content: '任务B', status: 'in_progress' }, { content: '收尾', status: 'pending' }] },
  })
  await tick(380)
  assert.equal(calls1.length, 1)
  const saved = structuredClone(h1.state(session))
  assert.equal(saved.runStatus, 'running')
  assert.ok(saved.resume, 'a running snapshot carries opaque resume data for the next host process')
  assert.equal(saved.progress.call, 1)
  assert.equal(saved.progress.turnUsage.totalTokens, 100)
  await h1.stop()

  const calls2 = []
  const h2 = makeHarness(config)
  h2.projections.set(session.id, saved)
  h2.ctx.llm = {
    listProviders: () => [{ id: 'mock-provider' }],
    listModels: async () => [{ id: 'mock-mini' }],
    stream(options) {
      calls2.push(options)
      return (async function* () {
        yield { type: 'text-delta', text: '{"fractions":[0.75,0.6]}' }
        yield { type: 'usage', usage: { inputTokens: 90, cacheReadTokens: 12, cacheWriteTokens: 2, outputTokens: 10 } }
        yield { type: 'finish', reason: 'stop' }
      })()
    },
  }
  await h2.start()
  h2.emit('agent/assistant-stream', {
    agent,
    frame: { type: 'chunk', attemptId: 'continued', chunk: { type: 'reasoning-delta', text: '重启后继续执行剩余步骤，核对真实进度估算和恢复情况。' } },
  })
  await tick(1100)
  assert.equal(calls2.length, 1, 'the hydrated host continues estimating without waiting for a fresh todo/write')
  const secondPrompt = calls2[0].messages[0].content[0].text
  assert.match(secondPrompt, /任务A/)
  assert.match(secondPrompt, /任务B/)
  const after = h2.state(session)
  assert.equal(after.progress.call, 2, 'the per-turn auxiliary call budget survives the restart')
  assert.deepEqual(after.progress.active.map((item) => [item.task, item.fraction]), [['任务A', 0.75], ['任务B', 0.6]])
  assert.equal(after.progress.turnUsage.totalTokens, 214)
  await h2.stop()
})
