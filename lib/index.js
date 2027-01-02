/**
 * dsh-thought-narrator — host half.
 *
 * 1. Turns live assistant-stream events into short, safe narration entries.
 * 2. Persists a full snapshot as an ignorable plugin record and projects it to
 *    the Web client under `thoughtNarrator`.
 * 3. Optionally asks a lightweight auxiliary model to polish the sentence.
 *
 * The plugin is deliberately fail-open: a narration problem must never break a
 * model stream, a tool call, or the session itself.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  RECORD_TYPE,
  PROJECTION_KEY,
  STATE_VERSION,
  appendReasoning,
  buildNarrationRequest,
  classifyReasoning,
  classifyReasoningDetails,
  cloneState,
  describeToolCall,
  emptyState,
  foldProjection,
  normalizeConfig,
  readState,
  sanitizeNarration,
} from './narrator.js'
import {
  addUsage,
  buildCombinedAuxiliaryRequest,
  buildProgressRequest,
  makeProgressEstimate,
  normalizeTodos,
  normalizeUsage,
  parseCombinedAuxiliaryResponse,
  parseProgressFractions,
  progressFingerprint,
  todoStats,
} from './progress.js'

export const name = 'thought-narrator'
export const inject = ['sessions', 'sessionProjections', 'llm', 'webServer']

function makeLogger(ctx) {
  let sink = null
  try {
    const candidate = ctx?.logger
    sink = typeof candidate === 'function' ? candidate(name) : candidate
  } catch {
    sink = null
  }
  const write = (level, message) => {
    try {
      if (sink && typeof sink[level] === 'function') sink[level](`[${name}] ${message}`)
      else if (level === 'warn' || level === 'error') console.warn(`[${name}] ${message}`)
    } catch {
      // Logging must never become a source of failure.
    }
  }
  return { info: (m) => write('info', m), warn: (m) => write('warn', m), error: (m) => write('error', m) }
}

async function loadAppendPluginRecord() {
  const candidates = []
  const env = process.env.DSH_INSTALL_DIR
  if (env) {
    // DSH_INSTALL_DIR normally points at .../node_modules/@deepseek-ai/dsh,
    // while some launchers point at the app/dsh root.
    candidates.push(path.join(env, 'node_modules', '@deepseek-ai', 'dsh-session-store', 'lib', 'index.js'))
    candidates.push(path.resolve(env, '..', 'dsh-session-store', 'lib', 'index.js'))
  }
  try {
    const exeDir = path.dirname(process.execPath)
    candidates.push(path.join(exeDir, 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-session-store', 'lib', 'index.js'))
    candidates.push(path.resolve(exeDir, '..', 'resources', 'app', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-session-store', 'lib', 'index.js'))
  } catch {
    // process.execPath is always present in Node/Electron, but stay defensive.
  }
  candidates.push(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'node_modules', '@deepseek-ai', 'dsh-session-store', 'lib', 'index.js'))
  const seen = new Set()
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    if (seen.has(resolved) || !existsSync(resolved)) continue
    seen.add(resolved)
    try {
      const mod = await import(pathToFileURL(resolved).href)
      if (typeof mod.appendPluginRecord === 'function') return mod.appendPluginRecord
    } catch {
      // Try the next candidate; the final fallback is a bare package import.
    }
  }
  const mod = await import('@deepseek-ai/dsh-session-store')
  if (typeof mod.appendPluginRecord !== 'function') throw new Error('dsh-session-store 没有导出 appendPluginRecord')
  return mod.appendPluginRecord
}

let appendPluginRecordLoader = loadAppendPluginRecord

/** Test seam: lets the unit suite supply an in-memory session recorder. */
export function __setAppendPluginRecordLoader(loader) {
  appendPluginRecordLoader = typeof loader === 'function' ? loader : loadAppendPluginRecord
}

/**
 * @param {import('cordis').Context} ctx
 * @param {Record<string, unknown>} [rawConfig]
 */
export async function apply(ctx, rawConfig = {}) {
  const config = normalizeConfig(rawConfig)
  const log = makeLogger(ctx)
  let appendPluginRecord
  try {
    appendPluginRecord = await appendPluginRecordLoader()
  } catch (error) {
    log.warn(`无法加载会话记录接口，插件未启用：${String(error?.message ?? error)}`)
    return
  }
  if (!ctx.sessionProjections || typeof ctx.sessionProjections.register !== 'function') {
    log.warn('sessionProjections 服务不可用，插件未启用。')
    return
  }

  const definition = {
    key: PROJECTION_KEY,
    stateVersion: STATE_VERSION,
    stateSchema: {
      parse(value) {
        const parsed = readState(value)
        if (!parsed) throw new TypeError('thoughtNarrator state is invalid')
        return parsed
      },
    },
    init() {
      return emptyState()
    },
    apply(state, event) {
      return foldProjection(state, event)
    },
    wire: {
      viewSchema: {
        parse(value) {
          const parsed = readState(value)
          if (!parsed) throw new TypeError('thoughtNarrator view is invalid')
          return parsed
        },
      },
      view(state) {
        return state
      },
      summary: false,
    },
  }

  let projectionHandle
  try {
    projectionHandle = await ctx.sessionProjections.register(definition)
  } catch (error) {
    log.warn(`注册会话投影失败，插件未启用：${String(error?.message ?? error)}`)
    return
  }

  const runtimes = new Map()
  let disposed = false
  let entryCounter = 0
  let cachedTarget = null
  const progressStats = {
    calls: 0,
    errors: 0,
    unreportedUsageCalls: 0,
    promptTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
  }
  const nowEntryId = () => `e${Date.now().toString(36)}-${(++entryCounter).toString(36)}`

  function warnThrottled(rt, message) {
    const now = Date.now()
    if (now - (rt.lastWarnAt ?? 0) < 8000) return
    rt.lastWarnAt = now
    log.warn(message)
  }

  function save(rt, retry = false) {
    if (disposed) return
    try {
      appendPluginRecord(rt.session, RECORD_TYPE, cloneState(rt.state))
    } catch (error) {
      if (!retry) {
        // tool/result is published synchronously while the store may still be
        // finishing another append. One queued retry is safe and keeps order.
        rt.retryPending = true
        queueMicrotask(() => {
          rt.retryPending = false
          if (!disposed && runtimes.get(rt.id) === rt) save(rt, true)
        })
        return
      }
      warnThrottled(rt, `旁白状态写入失败，已保留界面旁白但未持久化：${String(error?.message ?? error)}`)
    }
  }

  function resumeFor(rt, next) {
    if (!next || next.runStatus !== 'running') return null
    const todos = normalizeTodos(rt.todos)
    const recentTools = rt.recentTools.slice(-6)
    if (!todos.length && !recentTools.length && !next.progress) return null
    return {
      todos,
      recentTools,
      progressCalls: rt.progressCalls || 0,
      progressTurnUsage: normalizeUsage(rt.progressTurnUsage),
      progressBackoffMs: rt.progressBackoffMs || 0,
      progressLastFingerprint: rt.progressLastFingerprint || '',
      progressLastAt: rt.progressLastAt || 0,
    }
  }

  function commit(rt, next) {
    rt.state = { ...next, resume: resumeFor(rt, next) }
    save(rt)
  }

  function activeEntry(rt) {
    if (rt.state.activeId === null) return null
    return rt.state.entries.find((entry) => entry.id === rt.state.activeId) ?? null
  }

  function appendEntry(rt, textValue, phase, extra = {}) {
    const entries = rt.state.entries.map((entry) => entry.state === 'active' ? { ...entry, state: 'done' } : entry)
    const entry = {
      id: nowEntryId(),
      at: Date.now(),
      text: textValue,
      compact: typeof extra.compact === 'string' && extra.compact ? extra.compact : textValue,
      phase,
      state: 'active',
      step: Number.isFinite(rt.step) ? rt.step : 0,
      ...extra,
    }
    entries.push(entry)
    if (entries.length > config.maxEntries) entries.splice(0, entries.length - config.maxEntries)
    commit(rt, { ...rt.state, v: 1, entries, activeId: entry.id, runStatus: 'running', completedAt: null })
    return entry
  }

  function replaceActive(rt, textValue, phase, extra = {}) {
    const index = rt.state.entries.findIndex((entry) => entry.id === rt.state.activeId)
    if (index < 0) return appendEntry(rt, textValue, phase, extra)
    const current = rt.state.entries[index]
    const next = { ...current, ...extra, text: textValue, phase }
    if (next.text === current.text && next.compact === current.compact && next.phase === current.phase && next.source === current.source && next.tool === current.tool) return current
    const entries = rt.state.entries.slice()
    entries[index] = next
    commit(rt, { ...rt.state, entries })
    return next
  }

  function completeActive(rt) {
    if (rt.state.activeId === null) return
    const index = rt.state.entries.findIndex((entry) => entry.id === rt.state.activeId)
    if (index < 0) {
      commit(rt, { ...rt.state, activeId: null })
      return
    }
    const entries = rt.state.entries.slice()
    entries[index] = { ...entries[index], state: 'done' }
    commit(rt, { ...rt.state, v: 1, entries, activeId: null })
  }

  function setRunStatus(rt, status) {
    const stopping = status === 'completed' || status === 'stopped'
    const same = rt.state.runStatus === status
      && (stopping ? Number.isFinite(rt.state.completedAt) : rt.state.completedAt === null)
    if (same) return
    commit(rt, {
      ...rt.state,
      runStatus: status,
      completedAt: stopping ? Date.now() : null,
    })
  }

  function cancelAI(rt) {
    if (rt.aiTimer) {
      clearTimeout(rt.aiTimer)
      rt.aiTimer = null
    }
    if (rt.aiAbort) {
      const controller = rt.aiAbort
      rt.aiAbort = null
      try {
        controller.abort()
      } catch {
        // Ignore abort failures.
      }
    }
    rt.aiInFlight = false
  }

  function cancelProgress(rt) {
    if (rt.progressTimer) {
      clearTimeout(rt.progressTimer)
      rt.progressTimer = null
    }
    if (rt.progressAbort) {
      const controller = rt.progressAbort
      rt.progressAbort = null
      try {
        controller.abort()
      } catch {
        // Ignore abort failures.
      }
    }
    rt.progressInFlight = false
  }

  function resetProgress(rt, clearState = true) {
    cancelProgress(rt)
    rt.progressCalls = 0
    rt.progressTurnUsage = null
    rt.progressLastAt = 0
    rt.progressLastVersion = -1
    rt.progressLastFingerprint = ''
    rt.progressBackoffMs = 0
    rt.progressEvidenceVersion = (rt.progressEvidenceVersion ?? 0) + 1
    rt.recentTools = []
    if (clearState && rt.state.progress !== null) {
      commit(rt, { ...rt.state, progress: null })
    }
  }

  function rememberToolCall(rt, calls) {
    for (const call of calls) {
      if (!call?.name) continue
      const detail = describeToolCall(call.name, call.args)
      rt.recentTools.push(String(detail.text ?? '').replace(/。$/, '').slice(0, 140))
    }
    if (rt.recentTools.length > 6) rt.recentTools.splice(0, rt.recentTools.length - 6)
  }

  function resultExcerpt(data) {
    const parts = []
    const visit = (value, depth = 0) => {
      if (depth > 3 || value === null || value === undefined || parts.join(' ').length > 180) return
      if (typeof value === 'string') {
        const clean = value.replace(/\s+/g, ' ').trim()
        if (clean && !/^[0-9a-f-]{24,}$/i.test(clean)) parts.push(clean)
      } else if (Array.isArray(value)) {
        for (const item of value.slice(0, 8)) visit(item, depth + 1)
      } else if (typeof value === 'object') {
        for (const key of ['output', 'stdout', 'stderr', 'result', 'content', 'text', 'message']) {
          if (key in value) visit(value[key], depth + 1)
        }
      }
    }
    visit(data?.result ?? data?.output ?? data?.message ?? data?.content)
    return parts.join(' · ').slice(0, 160)
  }

  function rememberToolResult(rt, event) {
    const data = event?.data ?? {}
    const failed = Boolean(data.error || data.message?.isError)
    const excerpt = resultExcerpt(data)
    rt.recentTools.push(`工具结果：${failed ? '失败' : '成功'}${excerpt ? ` · ${excerpt}` : ''}`)
    if (rt.recentTools.length > 6) rt.recentTools.splice(0, rt.recentTools.length - 6)
  }

  function todoList(value) {
    return Array.isArray(value) ? value : []
  }

  function progressIsFresh(previous, stats) {
    if (!previous || previous.total !== stats.total || previous.completed !== stats.completed) return false
    if (!Array.isArray(previous.active) || previous.active.length !== stats.activeTasks.length) return false
    const map = new Map(previous.active.map((item) => [item.index + ':' + item.task, item.fraction]))
    return stats.activeTasks.every((item) => map.has(item.index + ':' + item.task))
  }

  function progressSaturated(previous, stats) {
    if (!progressIsFresh(previous, stats)) return false
    const map = new Map(previous.active.map((item) => [item.index + ':' + item.task, item.fraction]))
    return stats.activeTasks.every((item) => (map.get(item.index + ':' + item.task) ?? 0) >= 0.98)
  }

  function shouldMergeAuxiliary(rt) {
    return Boolean(config.ai.enabled && config.ai.maxCallsPerStep > 0
      && rt.aiCalls < config.ai.maxCallsPerStep
      && rt.attemptId !== null && rt.phase === 'reasoning' && rt.reasoning.length >= 24
      && (rt.aiLastCallChars === 0 || rt.reasoning.length - rt.aiLastCallChars >= 16)
      && todoStats(rt.todos).activeTasks.length > 0)
  }

  /** Debounced, deduplicated estimate scheduling. Returns true when a combined/estimate call is pending or running. */
  function scheduleProgress(rt) {
    const settings = config.progressEstimate
    if (disposed || !settings.enabled || settings.maxCallsPerTurn <= 0) return false
    if (!ctx.llm || typeof ctx.llm.stream !== 'function') return false
    if (!rt) return false
    if (rt.progressInFlight || rt.progressTimer) return true
    const stats = todoStats(rt.todos)
    if (!stats.activeTasks.length) return false
    if (rt.progressCalls >= settings.maxCallsPerTurn) return false
    if (rt.attemptId === null && rt.state.runStatus !== 'running') return false
    const previous = rt.state.progress
    if (progressSaturated(previous, stats)) return false
    const fingerprint = progressFingerprint(stats, rt.reasoning, rt.recentTools)
    if (fingerprint === rt.progressLastFingerprint) return false
    const evidenceLength = stats.activeTask.length
      + rt.reasoning.length
      + rt.recentTools.join(' ').length
    if (evidenceLength < settings.minEvidenceChars) return false
    const current = Date.now()
    const spacing = Math.max(settings.minIntervalMs, rt.progressBackoffMs || settings.minIntervalMs)
    const merge = shouldMergeAuxiliary(rt)
    const narrationSpacing = merge ? Math.max(0, (rt.lastAiAt || 0) + config.ai.minIntervalMs) : 0
    const due = Math.max(current + settings.debounceMs, rt.progressLastAt + spacing, narrationSpacing)
    rt.progressTimer = setTimeout(() => {
      rt.progressTimer = null
      if (!disposed && config.progressEstimate.enabled) void runProgressEstimate(rt)
    }, Math.max(0, due - current))
    if (merge && rt.aiTimer) {
      // A narration timer may already be waiting from before the checklist
      // became active. The combined estimate will cover it, so cancel it.
      clearTimeout(rt.aiTimer)
      rt.aiTimer = null
    }
    return true
  }

  function noteProgressEvidence(rt) {
    rt.progressEvidenceVersion = (rt.progressEvidenceVersion ?? 0) + 1
    scheduleProgress(rt)
  }

  async function runProgressEstimate(rt) {
    const settings = config.progressEstimate
    if (disposed || !settings.enabled || rt.progressInFlight || rt.progressCalls >= settings.maxCallsPerTurn) return
    if (!ctx.llm || typeof ctx.llm.stream !== 'function') return
    const initialStats = todoStats(rt.todos)
    if (!initialStats.activeTasks.length) return
    if (rt.attemptId === null && rt.state.runStatus !== 'running') return
    const previousBefore = rt.state.progress
    if (progressSaturated(previousBefore, initialStats)) return
    const fingerprint = progressFingerprint(initialStats, rt.reasoning, rt.recentTools)
    if (fingerprint === rt.progressLastFingerprint) return
    const attempt = rt.attemptId
    const expectedCount = initialStats.activeTasks.length
    const combined = shouldMergeAuxiliary(rt)
    const progressRequest = buildProgressRequest({
      todos: rt.todos,
      reasoning: rt.reasoning,
      tools: rt.recentTools,
    }, { maxChars: settings.maxChars })
    let request = progressRequest
    if (combined) {
      const tool = rt.toolCalls.filter((call) => call?.name).map((call) => describeToolCall(call.name, call.args))[0]
      const history = rt.state.entries.filter((entry) => entry.state === 'done' && entry.id !== rt.state.activeId).slice(-5).map((entry) => entry.text)
      const narrationRequest = buildNarrationRequest({ phase: 'reasoning', reasoning: rt.reasoning, history, tool }, config.ai.maxChars, config.ai.maxLen)
      request = buildCombinedAuxiliaryRequest(narrationRequest, progressRequest, { maxLen: config.ai.maxLen })
    }
    const versionAtStart = rt.progressEvidenceVersion
    rt.progressCalls += 1
    rt.progressLastAt = Date.now()
    rt.progressLastVersion = versionAtStart
    rt.progressLastFingerprint = fingerprint
    rt.progressInFlight = true
    progressStats.calls += 1
    if (combined) {
      rt.aiCalls += 1
      rt.lastAiAt = Date.now()
      rt.aiLastCallChars = rt.reasoning.length
      if (rt.aiTimer) {
        clearTimeout(rt.aiTimer)
        rt.aiTimer = null
      }
    }
    const controller = new AbortController()
    rt.progressAbort = controller
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        controller.abort()
      } catch {
        // Ignore abort failures.
      }
    }, settings.timeoutMs)
    let used = null
    try {
      const target = await resolveTarget(controller.signal)
      if (controller.signal.aborted) return
      let reasoningEffort
      try {
        const info = typeof ctx.llm.resolveModelInfo === 'function'
          ? await ctx.llm.resolveModelInfo(target.provider, target.model, controller.signal)
          : null
        reasoningEffort = info?.reasoning?.efforts?.[0]?.id
      } catch {
        if (controller.signal.aborted) return
      }
      const options = {
        provider: target.provider,
        model: target.model,
        messages: request.messages,
        system: request.system,
        maxTokens: combined ? Math.min(160, Math.max(config.ai.maxTokens, settings.maxTokens) + 24) : settings.maxTokens,
        signal: controller.signal,
        sessionId: rt.session.id,
        purpose: combined ? 'thought-narrator-combined' : 'thought-narrator-progress',
      }
      if (reasoningEffort !== undefined) options.reasoningEffort = reasoningEffort
      let raw = ''
      let failed = null
      let rawUsage = null
      const stream = ctx.llm.stream(options)
      for await (const chunk of stream) {
        if (controller.signal.aborted) break
        if (chunk?.type === 'text-delta') raw += typeof chunk.text === 'string' ? chunk.text : ''
        else if (chunk?.type === 'usage') rawUsage = chunk.usage ?? chunk
        else if (chunk?.type === 'finish') {
          const kind = typeof chunk.reason === 'string' ? chunk.reason : chunk.reason?.kind
          if (kind === 'error' || kind === 'aborted') failed = kind
        }
      }
      used = normalizeUsage(rawUsage)
      if (used) {
        rt.progressTurnUsage = addUsage(rt.progressTurnUsage, used)
        progressStats.promptTokens += used.inputTokens + used.cacheReadTokens + used.cacheWriteTokens
        progressStats.inputTokens += used.inputTokens
        progressStats.outputTokens += used.outputTokens
        progressStats.cacheReadTokens += used.cacheReadTokens
        progressStats.cacheWriteTokens += used.cacheWriteTokens
        progressStats.totalTokens += used.totalTokens
      } else progressStats.unreportedUsageCalls += 1
      if (failed) throw new Error(`辅助模型返回 ${failed}`)
      if (controller.signal.aborted) return
      let fractions
      if (combined) {
        const parsed = parseCombinedAuxiliaryResponse(raw, expectedCount)
        if (!parsed) throw new Error('辅助模型没有返回可用的联合结果')
        fractions = parsed.fractions
        const clean = sanitizeNarration(parsed.narration, config.ai.maxLen)
        const active = activeEntry(rt)
        if (clean && rt.attemptId === attempt && rt.phase === 'reasoning'
          && active && active.phase === 'reasoning' && active.id === rt.state.activeId) {
          replaceActive(rt, clean, 'reasoning', { source: 'ai' })
        }
      } else {
        fractions = parseProgressFractions(raw, expectedCount)
        if (!fractions) throw new Error('辅助模型没有返回可用的进度比例')
      }
      const latestStats = todoStats(rt.todos)
      if (latestStats.total !== initialStats.total || latestStats.completed !== initialStats.completed
        || latestStats.activeTasks.length !== initialStats.activeTasks.length
        || latestStats.activeTasks.some((item, index) => item.index !== initialStats.activeTasks[index].index || item.task !== initialStats.activeTasks[index].task)) return
      const estimate = makeProgressEstimate({
        stats: latestStats,
        fractions,
        previous: previousBefore,
        usage: used,
        call: rt.progressCalls,
        turnUsage: rt.progressTurnUsage,
        updatedAt: Date.now(),
      })
      if (estimate) {
        const before = new Map()
        if (previousBefore && previousBefore.total === estimate.total) {
          for (const item of Array.isArray(previousBefore.active) ? previousBefore.active : []) {
            before.set(item.index + ':' + item.task, Number(item.fraction) || 0)
          }
        }
        let compared = false
        let maxChange = 0
        for (const item of estimate.active) {
          const key = item.index + ':' + item.task
          if (before.has(key)) {
            compared = true
            maxChange = Math.max(maxChange, Math.abs(item.fraction - before.get(key)))
          }
        }
        if (compared && maxChange < 0.04) {
          const base = rt.progressBackoffMs || settings.minIntervalMs
          rt.progressBackoffMs = Math.min(30000, Math.max(settings.minIntervalMs, Math.round(base * 2)))
        } else {
          rt.progressBackoffMs = settings.minIntervalMs
        }
        commit(rt, { ...rt.state, progress: estimate })
      }
    } catch (error) {
      // A user toggle or turn end is a normal cancellation, not a failed
      // estimation request. Timeouts still count as errors.
      if (!controller.signal.aborted || timedOut) progressStats.errors += 1
      if (!controller.signal.aborted) {
        rt.progressBackoffMs = Math.min(30000, Math.max(settings.minIntervalMs, Math.round((rt.progressBackoffMs || settings.minIntervalMs) * 1.5)))
      }
      if (!controller.signal.aborted) {
        warnThrottled(rt, `进度估算暂不可用，保留保守进度：${String(error?.message ?? error)}`)
      } else if (timedOut) {
        warnThrottled(rt, '进度估算超时，保留上一次进度。')
      }
    } finally {
      clearTimeout(timer)
      if (rt.progressAbort === controller) {
        rt.progressAbort = null
        rt.progressInFlight = false
      }
      if (!disposed && config.progressEstimate.enabled && rt.progressEvidenceVersion > rt.progressLastVersion) {
        scheduleProgress(rt)
      }
    }
  }

  function runtimeFor(session) {
    if (!session || typeof session.id !== 'string') return null
    const existing = runtimes.get(session.id)
    if (existing && existing.session === session) return existing
    if (existing) {
      cancelAI(existing)
      cancelProgress(existing)
    }
    let initial
    try {
      initial = readState(projectionHandle.stateOf(session)) ?? emptyState()
    } catch {
      initial = emptyState()
    }
    const rt = {
      id: session.id,
      session,
      state: initial,
      attemptId: null,
      turn: 0,
      step: 0,
      phase: 'idle',
      reasoning: '',
      toolCalls: [],
      aiTimer: null,
      aiAbort: null,
      aiInFlight: false,
      aiCalls: 0,
      lastAiAt: 0,
      aiLastCallChars: 0,
      todos: [],
      recentTools: [],
      progressTimer: null,
      progressAbort: null,
      progressInFlight: false,
      progressCalls: 0,
      progressLastAt: 0,
      progressLastVersion: -1,
      progressEvidenceVersion: 0,
      progressTurnUsage: null,
      progressBackoffMs: 0,
      progressLastFingerprint: '',
      lastWarnAt: 0,
      retryPending: false,
    }
    if (rt.state.runStatus === 'running' && rt.state.resume) {
      rt.todos = normalizeTodos(rt.state.resume.todos)
      rt.recentTools = Array.isArray(rt.state.resume.recentTools) ? rt.state.resume.recentTools.slice(-6) : []
      rt.progressCalls = Math.max(0, Number(rt.state.resume.progressCalls) || 0)
      rt.progressTurnUsage = normalizeUsage(rt.state.resume.progressTurnUsage)
      rt.progressBackoffMs = Math.max(0, Number(rt.state.resume.progressBackoffMs) || 0)
      rt.progressLastFingerprint = rt.state.resume.progressLastFingerprint || ''
      rt.progressLastAt = Number(rt.state.resume.progressLastAt) || 0
    }
    runtimes.set(session.id, rt)
    if (runtimes.size > 120) {
      for (const [id, value] of runtimes) {
        if (runtimes.size <= 80) break
        if (id !== session.id && value.state.activeId === null) runtimes.delete(id)
      }
    }
    return rt
  }

  async function resolveTarget(signal) {
    const { provider, model, autoSelect } = config.ai
    if (provider && model) return { provider, model }
    if (cachedTarget && (!provider || cachedTarget.provider === provider) && (!model || cachedTarget.model === model)) return cachedTarget
    if (!ctx.llm || typeof ctx.llm.listModels !== 'function') throw new Error('llm 服务不可用')
    if (!autoSelect && !provider) throw new Error('未配置辅助模型')
    const listed = typeof ctx.llm.listProviders === 'function' ? ctx.llm.listProviders() : []
    const ids = provider
      ? [provider]
      : (listed ?? []).map((item) => typeof item === 'string' ? item : item?.id).filter(Boolean)
    // Prefer the account route and lightweight flash model when both are present.
    ids.sort((a, b) => Number(b === 'deepseek-account') - Number(a === 'deepseek-account'))
    for (const id of ids) {
      if (!id) continue
      try {
        const models = await ctx.llm.listModels(id)
        if (signal?.aborted) throw new Error('aborted')
        if (!models?.length) continue
        const chosen = model
          ? (provider ? (models.find((item) => item.id === model) ?? models[0]) : models.find((item) => item.id === model))
          : (models.find((item) => item.id === 'deepseek-flash') ?? models[0])
        if (!chosen?.id) continue
        cachedTarget = { provider: id, model: chosen.id }
        return cachedTarget
      } catch {
        if (signal?.aborted) throw new Error('aborted')
        // Try the next registered provider.
      }
    }
    throw new Error('没有可用的辅助模型')
  }

  function scheduleAI(rt) {
    if (!config.ai.enabled || config.ai.maxCallsPerStep <= 0) return
    if (!ctx.llm || typeof ctx.llm.stream !== 'function') return
    // When progress estimation is active during reasoning, one structured
    // auxiliary call produces both the narration and every active fraction.
    if (shouldMergeAuxiliary(rt) && scheduleProgress(rt)) return
    if (rt.phase !== 'reasoning' || !rt.attemptId || rt.aiInFlight || rt.aiTimer) return
    if (rt.reasoning.length < 24) return
    if (rt.aiCalls >= config.ai.maxCallsPerStep) return
    if (rt.aiLastCallChars > 0 && rt.reasoning.length - rt.aiLastCallChars < 16) return
    const current = Date.now()
    const due = Math.max(current + config.ai.debounceMs, rt.lastAiAt + config.ai.minIntervalMs)
    rt.aiTimer = setTimeout(() => {
      rt.aiTimer = null
      if (!disposed && rt.phase === 'reasoning' && rt.attemptId) void runAI(rt)
    }, Math.max(0, due - current))
  }

  async function runAI(rt) {
    if (disposed || rt.aiInFlight || rt.phase !== 'reasoning' || !rt.attemptId) return
    if (rt.aiCalls >= config.ai.maxCallsPerStep) return
    const attempt = rt.attemptId
    const tool = rt.toolCalls.filter((call) => call?.name).map((call) => describeToolCall(call.name, call.args))[0]
    const history = rt.state.entries.filter((entry) => entry.state === 'done' && entry.id !== rt.state.activeId).slice(-5).map((entry) => entry.text)
    const request = buildNarrationRequest({
      phase: 'reasoning',
      reasoning: rt.reasoning,
      history,
      tool,
    }, config.ai.maxChars, config.ai.maxLen)
    rt.aiCalls += 1
    rt.lastAiAt = Date.now()
    rt.aiLastCallChars = rt.reasoning.length
    rt.aiInFlight = true
    const controller = new AbortController()
    rt.aiAbort = controller
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        controller.abort()
      } catch {
        // Ignore abort failures.
      }
    }, config.ai.timeoutMs)
    try {
      const target = await resolveTarget(controller.signal)
      if (controller.signal.aborted) return
      let reasoningEffort
      try {
        const info = typeof ctx.llm.resolveModelInfo === 'function'
          ? await ctx.llm.resolveModelInfo(target.provider, target.model, controller.signal)
          : null
        reasoningEffort = info?.reasoning?.efforts?.[0]?.id
      } catch {
        if (controller.signal.aborted) return
        // Metadata resolution is only an optimization; the stream may still work.
      }
      const options = {
        provider: target.provider,
        model: target.model,
        messages: request.messages,
        system: request.system,
        maxTokens: config.ai.maxTokens,
        signal: controller.signal,
        sessionId: rt.session.id,
        purpose: 'thought-narrator',
      }
      if (reasoningEffort !== undefined) options.reasoningEffort = reasoningEffort
      let raw = ''
      let failed = null
      const stream = ctx.llm.stream(options)
      for await (const chunk of stream) {
        if (controller.signal.aborted) break
        if (chunk?.type === 'text-delta') raw += typeof chunk.text === 'string' ? chunk.text : ''
        else if (chunk?.type === 'finish') {
          const kind = typeof chunk.reason === 'string' ? chunk.reason : chunk.reason?.kind
          if (kind === 'error' || kind === 'aborted') failed = kind
        }
      }
      if (failed) throw new Error(`辅助模型返回 ${failed}`)
      if (controller.signal.aborted || rt.attemptId !== attempt || rt.phase !== 'reasoning') return
      const clean = sanitizeNarration(raw, config.ai.maxLen)
      const active = activeEntry(rt)
      if (clean && active && active.phase === 'reasoning' && active.id === rt.state.activeId) {
        replaceActive(rt, clean, 'reasoning', { source: 'ai' })
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        warnThrottled(rt, `辅助模型暂不可用，继续使用本地旁白：${String(error?.message ?? error)}`)
      } else if (timedOut) {
        warnThrottled(rt, '辅助模型超时，继续使用本地旁白。')
      }
    } finally {
      clearTimeout(timer)
      if (rt.aiAbort === controller) {
        rt.aiAbort = null
        rt.aiInFlight = false
      }
      if (!disposed && rt.phase === 'reasoning' && rt.attemptId) scheduleAI(rt)
    }
  }

  function handleReasoning(rt, delta) {
    if (!delta) return
    rt.reasoning = appendReasoning(rt.reasoning, delta)
    const wasReasoning = rt.phase === 'reasoning'
    if (rt.phase === 'answer' || rt.phase === 'tool' || rt.phase === 'result') {
      noteProgressEvidence(rt)
      return
    }
    rt.phase = 'reasoning'
    noteProgressEvidence(rt)
    const hint = classifyReasoningDetails(rt.reasoning)
    const active = activeEntry(rt)
    if (active && (active.phase === 'thinking' || active.phase === 'reasoning')) {
      if (active.source !== 'ai') replaceActive(rt, hint.text, 'reasoning', { source: 'local', compact: hint.compact })
    } else if (!active) {
      replaceActive(rt, hint.text, 'reasoning', { source: 'local', compact: hint.compact })
    }
    if (!wasReasoning) rt.aiLastCallChars = 0
    scheduleAI(rt)
  }

  function handleAnswer(rt) {
    if (rt.phase === 'answer') return
    cancelAI(rt)
    rt.phase = 'answer'
    appendEntry(rt, '正在组织回答，把结论清楚地说给你听。', 'answer', {
      source: 'rule',
      compact: '组织回答 · 把结论清楚地说给你听',
    })
  }

  function handleStreamFrame(agent, frame) {
    const session = agent?.session
    const rt = runtimeFor(session)
    if (!rt || !frame || typeof frame !== 'object') return
    try {
      if (frame.type === 'start') {
        cancelAI(rt)
        rt.attemptId = frame.attemptId ?? null
        rt.step = Number.isFinite(frame.step) ? frame.step : rt.step
        rt.turn = Number.isFinite(frame.turn) ? frame.turn : rt.turn
        rt.phase = 'start'
        rt.reasoning = ''
        rt.toolCalls = []
        rt.aiCalls = 0
        rt.lastAiAt = 0
        rt.aiLastCallChars = 0
        var opening = classifyReasoningDetails('')
        appendEntry(rt, opening.text, 'thinking', {
          source: 'rule',
          compact: opening.compact,
        })
        return
      }
      if (frame.type === 'chunk') {
        if (rt.attemptId === null) rt.attemptId = frame.attemptId ?? null
        if (frame.attemptId !== rt.attemptId) return
        const chunk = frame.chunk
        if (chunk?.type === 'reasoning-delta') {
          handleReasoning(rt, typeof chunk.text === 'string' ? chunk.text : '')
        } else if (chunk?.type === 'text-delta') {
          if (typeof chunk.text === 'string' && chunk.text.length > 0) handleAnswer(rt)
        } else if (chunk?.type === 'tool-call-delta') {
          const index = Number.isInteger(chunk.index) ? chunk.index : 0
          const current = rt.toolCalls[index] ?? { name: '', args: '' }
          if (typeof chunk.name === 'string' && chunk.name) current.name = chunk.name
          if (typeof chunk.argumentsDelta === 'string') current.args += chunk.argumentsDelta
          else if (typeof chunk.arguments === 'string') current.args += chunk.arguments
          rt.toolCalls[index] = current
        }
        return
      }
      if (frame.type === 'end') {
        if (rt.attemptId !== null && frame.attemptId !== rt.attemptId) return
        const outcome = frame.outcome ?? {}
        if (outcome.kind === 'committed' && outcome.eventType === 'assistant/message') {
          const calls = rt.toolCalls.filter((call) => call?.name)
          if (calls.length > 0) {
            cancelAI(rt)
            rt.phase = 'tool'
            let sentence
            let compact
            if (calls.length === 1) {
              const detail = describeToolCall(calls[0].name, calls[0].args)
              sentence = detail.text
              compact = detail.compact
            } else {
              const first = describeToolCall(calls[0].name, calls[0].args)
              sentence = `${first.text.replace(/。$/, '')}，随后还有 ${calls.length - 1} 个操作。`
              compact = `${first.compact}，另有 ${calls.length - 1} 个操作`
            }
            appendEntry(rt, sentence, 'tool', { source: 'rule', tool: calls[0].name, compact })
            rememberToolCall(rt, calls)
            noteProgressEvidence(rt)
          } else {
            cancelAI(rt)
            completeActive(rt)
            rt.phase = 'done'
            setRunStatus(rt, 'completed')
          }
        } else if (outcome.kind === 'committed') {
          cancelAI(rt)
          rt.phase = 'retry'
          replaceActive(rt, '这一步没有走通，正在调整做法。', 'retry', {
            source: 'rule',
            compact: '调整做法 · 换一种方式继续',
          })
          completeActive(rt)
        } else {
          cancelAI(rt)
          completeActive(rt)
          rt.phase = 'done'
          setRunStatus(rt, 'running')
        }
        rt.attemptId = null
      }
    } catch (error) {
      warnThrottled(rt, `处理旁白流事件失败：${String(error?.message ?? error)}`)
    }
  }

  const offStream = ctx.on('agent/assistant-stream', (payload) => {
    if (disposed) return
    try {
      handleStreamFrame(payload?.agent, payload?.frame)
    } catch (error) {
      log.warn(`旁白流监听失败：${String(error?.message ?? error)}`)
    }
  })

  const offSessionEvent = ctx.on('session/event', (session, event) => {
    if (disposed || !session || !event || typeof event.type !== 'string') return
    if (event.type !== 'tool/result' && event.type !== 'turn/end' && event.type !== 'turn/start' && event.type !== 'todo/write') return
    let rt = runtimes.get(session.id)
    if (!rt && event.type === 'todo/write') rt = runtimeFor(session)
    if (!rt) return
    queueMicrotask(() => {
      if (disposed || runtimes.get(session.id) !== rt) return
      try {
        if (event.type === 'todo/write') {
          rt.todos = todoList(event.data?.todos)
          const stats = todoStats(rt.todos)
          const previous = rt.state.progress
          if (!stats.activeTasks.length) {
            cancelProgress(rt)
            if (rt.state.progress !== null) commit(rt, { ...rt.state, progress: null })
          } else if (previous && (
            previous.total !== stats.total
            || previous.completed !== stats.completed
            || !progressIsFresh(previous, stats)
          )) {
            commit(rt, { ...rt.state, progress: null })
          }
          noteProgressEvidence(rt)
        } else if (event.type === 'tool/result') {
          const active = activeEntry(rt)
          if (!active || active.phase !== 'tool') return
          cancelAI(rt)
          completeActive(rt)
          const failed = Boolean(event.data?.error || event.data?.message?.isError)
          rememberToolResult(rt, event)
          replaceActive(
            rt,
            failed ? '工具返回了一个问题，正在考虑换一种做法。' : '正在核对工具返回的结果，判断下一步怎么做。',
            'result',
            {
              source: 'rule',
              compact: failed ? '处理工具异常 · 考虑换一种做法' : '核对工具结果 · 判断下一步怎么做',
            },
          )
          rt.phase = 'result'
          noteProgressEvidence(rt)
        } else if (event.type === 'turn/end') {
          cancelAI(rt)
          cancelProgress(rt)
          const active = activeEntry(rt)
          const reason = event.data?.reason?.kind
          if (active && ['error', 'aborted', 'blocked'].includes(reason)) {
            replaceActive(rt, '这一步没有走通，先停在这里，等你决定下一步。', 'retry', {
              source: 'rule',
              compact: '暂停这一步 · 等你决定下一步',
            })
          }
          completeActive(rt)
          setRunStatus(rt, ['error', 'aborted', 'blocked'].includes(reason) ? 'stopped' : 'completed')
          rt.attemptId = null
          rt.phase = 'idle'
        } else if (event.type === 'turn/start') {
          completeActive(rt)
          rt.todos = []
          resetProgress(rt, true)
          setRunStatus(rt, 'running')
          rt.attemptId = null
          rt.phase = 'idle'
          rt.reasoning = ''
          rt.toolCalls = []
        }
      } catch (error) {
        warnThrottled(rt, `处理会话事件失败：${String(error?.message ?? error)}`)
      }
    })
  })

  ctx.effect(() => () => {
    disposed = true
    try {
      offStream?.()
      offSessionEvent?.()
    } catch {
      // Ignore listener disposal details.
    }
    for (const rt of runtimes.values()) {
      cancelAI(rt)
      cancelProgress(rt)
    }
    runtimes.clear()
  })

  const PROGRESS_ROUTE = '/thought-narrator/progress'
  function sendJson(res, status, payload) {
    res.statusCode = status
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.end(JSON.stringify(payload))
  }
  function progressSnapshot() {
    return {
      enabled: config.progressEstimate.enabled,
      stats: { ...progressStats },
      config: {
        debounceMs: config.progressEstimate.debounceMs,
        minIntervalMs: config.progressEstimate.minIntervalMs,
        maxTokens: config.progressEstimate.maxTokens,
        maxCallsPerTurn: config.progressEstimate.maxCallsPerTurn,
        maxChars: config.progressEstimate.maxChars,
      },
    }
  }
  if (ctx.webServer && typeof ctx.webServer.register === 'function') {
    try {
      ctx.effect(() => ctx.webServer.register({
        kind: 'exact',
        auth: 'required',
        path: PROGRESS_ROUTE,
        handler: async (req, res, peer) => {
          try {
            if (peer?.principal?.kind && peer.principal.kind !== 'owner') {
              sendJson(res, 403, { error: 'owner access required' })
              return
            }
            if (req.method === 'GET') {
              sendJson(res, 200, progressSnapshot())
              return
            }
            if (req.method !== 'POST') {
              res.setHeader('allow', 'GET, POST')
              sendJson(res, 405, { error: 'method not allowed' })
              return
            }
            let raw = ''
            for await (const chunk of req) {
              raw += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
              if (raw.length > 4096) {
                sendJson(res, 413, { error: 'request body too large' })
                return
              }
            }
            let body
            try {
              body = JSON.parse(raw || '{}')
            } catch {
              sendJson(res, 400, { error: 'invalid JSON body' })
              return
            }
            if (typeof body?.enabled !== 'boolean') {
              sendJson(res, 400, { error: 'enabled must be a boolean' })
              return
            }
            config.progressEstimate.enabled = body.enabled
            for (const rt of runtimes.values()) {
              if (config.progressEstimate.enabled) scheduleProgress(rt)
              else cancelProgress(rt)
            }
            sendJson(res, 200, progressSnapshot())
          } catch (error) {
            sendJson(res, 500, { error: String(error?.message ?? error) })
          }
        },
      }), `thought-narrator: ${PROGRESS_ROUTE}`)
    } catch (error) {
      log.warn(`注册进度设置接口失败，将沿用宿主配置：${String(error?.message ?? error)}`)
    }
  }

  log.info(config.ai.enabled
    ? '思考旁白已启用（本地即时旁白 + 可选辅助模型润色）。'
    : '思考旁白已启用（本地规则模式；在配置中开启 ai 可获得更贴切的一句话旁白）。')
  log.info(`真实进度估算${config.progressEstimate.enabled ? '已启用' : '已关闭'}（辅助模型按任务清单进行中项估算，可单独关闭）。`)
}

export default { name, inject, apply }
