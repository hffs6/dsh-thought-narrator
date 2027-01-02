import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientSource = fs.readFileSync(path.resolve(here, '../lib/client.js'), 'utf8')
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

function loadClientBundle(options = {}) {
  let loaded = null
  const store = new Map()
  const sandbox = {
    document: { body: { tag: 'body' } },
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null },
      setItem(key, value) { store.set(key, String(value)) },
    },
    window: {
      __ModuleLoader__: {
        load(definition) {
          loaded = definition
        },
      },
    },
    fetch: options.fetch,
  }
  vm.runInNewContext(clientSource, sandbox, { filename: 'lib/client.js' })
  assert.ok(loaded, 'bundle must call window.__ModuleLoader__.load')
  assert.equal(loaded.id, 'dsh-thought-narrator')
  const fakeReact = {
    Component: class Component {},
    Fragment: Symbol('Fragment'),
    useState(initial) {
      return [typeof initial === 'function' ? initial() : initial, () => {}]
    },
    useEffect() {},
    useLayoutEffect() {},
    useRef(value) { return { current: value } },
    useCallback(fn) { return fn },
    createElement(type, props, ...children) {
      return { type, props: { ...(props || {}), children } }
    },
  }
  const fakeReactDOM = { createPortal(node) { return node } }
  const exports = loaded.factory((name) => {
    if (name === 'react') return fakeReact
    if (name === 'react-dom') return fakeReactDOM
    throw new Error(`unexpected require ${name}`)
  })
  return { loaded, exports, sandbox, store }
}

function plain(value) {
  return JSON.parse(JSON.stringify(value))
}

function nodesOf(value, output = []) {
  if (Array.isArray(value)) {
    for (const item of value) nodesOf(item, output)
  } else if (value && typeof value === 'object' && value.type) {
    if (typeof value.type === 'function' && !value.type.prototype?.isReactComponent) {
      nodesOf(value.type(value.props), output)
      return output
    }
    output.push(value)
    nodesOf(value.props?.children, output)
  }
  return output
}

function byClass(tree, className) {
  return nodesOf(tree).filter((node) => String(node.props?.className || '').split(/\s+/).includes(className))
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return ''
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (node.props) return textOf(node.props.children)
  return ''
}

function buttonByText(tree, label) {
  return nodesOf(tree).filter((node) => node.type === 'button' && textOf(node) === label)
}

const current = {
  id: 'e1', at: 1, text: '正在核对结果、排查问题。', compact: '核对结果 · 排查问题',
  phase: 'reasoning', state: 'active', step: 2,
}

test('client bundle exposes the expected registration API and no retired footer copy', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  assert.equal(typeof exports.apply, 'function')
  assert.deepEqual(Array.from(exports.inject), ['slots'])
  assert.equal(internals.SLOT_NAME, 'conversation.input.dock')
  assert.equal(internals.SETTINGS_SLOT_NAME, 'settings.section')
  assert.equal(internals.PROJECTION_KEY, 'thoughtNarrator')
  assert.equal(internals.ENTRY_ID, 'thought-narrator')
  assert.equal(internals.SETTINGS_ID, 'thought-narrator-settings')
  assert.doesNotMatch(internals.CSS, /animation|transition|box-shadow|@keyframes/)
  assert.match(internals.CSS, /\.tn-panel/)
  assert.match(internals.CSS, /\.tn-panel\.is-strip/)
  assert.match(internals.CSS, /\.tn-panel\.is-inline/)
  assert.match(internals.CSS, /\.tn-menu/)
  assert.match(internals.CSS, /\.tn-tip/)
  assert.match(internals.CSS, /\.tn-settings/)
  assert.match(internals.CSS, /\.tn-progress/)
  assert.doesNotMatch(internals.CSS, /\.tn-pill|\.tn-list|\.tn-entry|\.tn-foot/)
  assert.doesNotMatch(clientSource, /只显示当前一句|不展示原始思维链/)
})

test('client registers the narrator and Settings section independently', () => {
  const { exports } = loadClientBundle()
  const registrations = []
  const injected = []
  const ctx = {
    slots: {
      inject(name, callback) {
        injected.push(name)
        callback()
      },
      register(meta, component) {
        registrations.push({ meta, component })
        return { meta }
      },
    },
  }
  exports.apply(ctx)
  assert.deepEqual(injected, ['conversation.input.dock', 'settings.section'])
  assert.equal(registrations.length, 2)
  assert.equal(registrations[0].meta.name, 'conversation.input.dock')
  assert.equal(registrations[0].meta.id, 'thought-narrator')
  assert.equal(registrations[0].meta.label(), '思考旁白')
  assert.equal(typeof registrations[0].component, 'function')
  assert.equal(registrations[1].meta.name, 'settings.section')
  assert.equal(registrations[1].meta.id, 'thought-narrator-settings')
  assert.equal(registrations[1].meta.label(), '思考旁白')
  assert.equal(typeof registrations[1].component, 'function')
})

test('a failing Settings registration does not prevent the narrator from registering', () => {
  const { exports } = loadClientBundle()
  const registrations = []
  const ctx = {
    slots: {
      inject(name, callback) {
        callback()
      },
      register(meta, component) {
        if (meta.name === 'settings.section') throw new Error('slot unavailable in this host')
        registrations.push({ meta, component })
        return { meta }
      },
    },
  }
  exports.apply(ctx)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].meta.name, 'conversation.input.dock')
})

test('client view normalization drops malformed entries', () => {
  const { exports } = loadClientBundle()
  const normalize = exports.__internals.normalizeView
  assert.deepEqual(plain(normalize(null)), { entries: [], activeId: null, runStatus: 'idle', completedAt: null, progress: null })
  const view = normalize({
    entries: [
      null,
      { id: 'x', text: 'ok', state: 'active', phase: 'thinking', step: 2, at: 123 },
      { id: 'y', text: 'bad', compact: '坏 · 但仍有效', state: 'active', phase: 'nonsense' },
      { id: 'z', text: 2, state: 'done' },
    ],
    activeId: 'x',
  })
  assert.equal(view.entries.length, 2)
  assert.equal(view.entries[0].phase, 'thinking')
  assert.equal(view.entries[0].compact, 'ok', 'old entries fall back to the natural sentence')
  assert.equal(view.entries[1].phase, 'reasoning', 'unknown phase must fall back to reasoning')
  assert.equal(view.entries[1].compact, '坏 · 但仍有效')
  assert.equal(view.activeId, 'x')
  assert.equal(view.runStatus, 'running', 'an active entry always implies a running turn')
  const finished = normalize({
    entries: [{ id: 'done', text: '已完成。', state: 'done', phase: 'result', step: 3 }],
    activeId: null, runStatus: 'completed', completedAt: 99,
  })
  assert.equal(finished.runStatus, 'completed')
  assert.equal(finished.completedAt, 99)
  const inferred = normalize({ entries: [{ id: 'old', text: '上一步。', state: 'done', phase: 'result' }] })
  assert.equal(inferred.runStatus, 'completed', 'a non-empty non-running snapshot is a finished turn')
  const stopped = normalize({ entries: [{ id: 'e', text: '停下来了。', state: 'done' }] , runStatus: 'stopped' })
  assert.equal(stopped.runStatus, 'stopped')
  assert.equal(exports.__internals.phaseOf('tool').label, '准备工具')
  assert.equal(exports.__internals.phaseOf('unknown').label, '思考')
})

test('style preference is normalized, persisted, and reset with all preferences', () => {
  const { exports, store } = loadClientBundle()
  const internals = exports.__internals
  assert.deepEqual(Array.from(internals.STYLE_OPTIONS, (option) => option.id), ['natural', 'compact'])
  assert.equal(internals.STYLE_OPTIONS[1].example, '核对结果 · 排查问题并确认下一步')
  assert.equal(internals.readStyle(), 'natural')
  assert.equal(internals.writeStyle('compact'), 'compact')
  assert.equal(store.get(internals.STYLE_KEY), 'compact')
  assert.equal(internals.readStyle(), 'compact')
  assert.equal(internals.writeStyle('unknown'), 'natural')
  internals.updateAppearance({ widths: { dock: 500 }, opacity: 65 })
  internals.writeTipDismissed(true)
  const reset = internals.resetAllPreferences()
  assert.equal(internals.readStyle(), 'natural')
  assert.equal(store.get(internals.STYLE_KEY), 'natural')
  assert.equal(internals.readTipDismissed(), false)
  assert.equal(store.get(internals.TIP_KEY), '0')
  assert.equal(plain(reset).widths.dock, null)
  assert.equal(plain(reset).widths.inline, null)
  assert.equal(plain(reset).opacity, 90)
})

test('appearance values are clamped, persisted, merged per layout, and resettable', () => {
  const { exports, store } = loadClientBundle()
  const internals = exports.__internals
  assert.deepEqual(plain(internals.defaultAppearance()), {
    left: null, top: null, manualMode: null,
    widths: { dock: null, inline: null },
    fontSizes: { dock: 12.5, inline: 12.5 },
    sizeLocks: { dock: false, inline: false },
    opacity: 90, locked: false, hidden: false,
  })
  const legacy = plain(internals.normalizeAppearance({
    left: -5.4, top: 999999, manualMode: 'strip', width: 9999,
    fontSize: 99, opacity: 1, locked: true, sizeLocked: true, hidden: true,
  }))
  assert.equal(legacy.left, 0)
  assert.equal(legacy.top, 100000)
  assert.equal(legacy.manualMode, 'strip')
  assert.deepEqual(legacy.widths, { dock: null, inline: 960 }, 'legacy strip drag width migrates to the inline surface and clamps at 960')
  assert.deepEqual(legacy.fontSizes, { dock: 16, inline: 16 }, 'legacy shared font migrates to both layouts')
  assert.deepEqual(legacy.sizeLocks, { dock: true, inline: true }, 'legacy shared size lock migrates to both layouts')
  assert.equal(legacy.opacity, 45)
  assert.equal(legacy.locked, true)
  assert.equal(legacy.hidden, true)
  assert.equal('width' in legacy, false)
  assert.equal('fontSize' in legacy, false)
  assert.equal('sizeLocked' in legacy, false)

  const legacyDock = plain(internals.normalizeAppearance({ width: 500, fontSize: 14, sizeLocked: true }))
  assert.deepEqual(legacyDock.widths, { dock: 500, inline: null }, 'an untagged legacy width stays on the docked layout')
  assert.deepEqual(legacyDock.fontSizes, { dock: 14, inline: 14 })
  assert.deepEqual(legacyDock.sizeLocks, { dock: true, inline: true })

  const malformed = plain(internals.normalizeAppearance({ left: 'no', width: 'wide', fontSize: -2, opacity: 0, manualMode: 'other' }))
  assert.equal(malformed.left, null)
  assert.equal(malformed.manualMode, null)
  assert.deepEqual(malformed.widths, { dock: null, inline: null })
  assert.deepEqual(malformed.fontSizes, { dock: 12.5, inline: 12.5 })
  assert.equal(malformed.opacity, 90)
  assert.deepEqual(malformed.sizeLocks, { dock: false, inline: false })

  const updated = internals.updateAppearance({
    left: 123.4, top: 55.6,
    widths: { dock: 480, inline: 720 },
    fontSizes: { dock: 13.5, inline: 15 },
    opacity: 60, locked: true, sizeLocks: { dock: true, inline: false }, manualMode: 'dock',
  })
  assert.equal(updated.left, 123)
  assert.equal(updated.top, 56)
  assert.deepEqual(plain(updated.widths), { dock: 480, inline: 720 })
  assert.deepEqual(plain(updated.fontSizes), { dock: 13.5, inline: 15 })
  assert.equal(updated.opacity, 60)
  assert.deepEqual(plain(updated.sizeLocks), { dock: true, inline: false })
  assert.deepEqual(JSON.parse(store.get(internals.APPEARANCE_KEY)).widths, { dock: 480, inline: 720 })
  assert.equal(internals.readAppearance().locked, true)
  assert.equal(internals.readAppearance().sizeLocks.dock, true)

  internals.updateAppearance({ widths: { inline: 840 } })
  assert.deepEqual(plain(internals.readAppearance().widths), { dock: 480, inline: 840 }, 'updating one width keeps the other layout')
  internals.updateAppearance({ fontSizes: { dock: 14 } })
  assert.deepEqual(plain(internals.readAppearance().fontSizes), { dock: 14, inline: 15 }, 'updating one font size keeps the other layout')
  internals.updateAppearance({ sizeLocks: { inline: true } })
  assert.deepEqual(plain(internals.readAppearance().sizeLocks), { dock: true, inline: true }, 'updating one size lock keeps the other layout')
  internals.updateAppearance({ locked: false, sizeLocks: { dock: false } })
  assert.equal(internals.readAppearance().locked, false, 'position lock is independent from either size lock')
  assert.deepEqual(plain(internals.readAppearance().sizeLocks), { dock: false, inline: true })
  internals.updateAppearance({ opacity: 100 })
  assert.equal(internals.readAppearance().widths.dock, 480, 'partial update must preserve untouched fields')
  assert.equal(internals.readAppearance().widths.inline, 840)
  assert.equal(internals.readAppearance().sizeLocks.inline, true)
  assert.equal(internals.readAppearance().opacity, 100)
  const reset = internals.resetAppearance()
  assert.deepEqual(plain(reset.widths), { dock: null, inline: null })
  assert.deepEqual(plain(reset.fontSizes), { dock: 12.5, inline: 12.5 })
  assert.deepEqual(plain(reset.sizeLocks), { dock: false, inline: false })
  assert.equal(reset.left, null)
  assert.equal(reset.opacity, 90)
  assert.equal(internals.readAppearance().locked, false)
})

test('appearance-only reset keeps narration style and permanent tip opt-out', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  internals.writeStyle('compact')
  internals.writeTipDismissed(true)
  internals.updateAppearance({
    widths: { dock: 360, inline: 640 }, fontSizes: { dock: 13, inline: 15 },
    opacity: 60, locked: true, sizeLocks: { dock: true, inline: true }, hidden: true, left: 10, top: 20, manualMode: 'dock',
  })
  const reset = plain(internals.resetAppearance())
  assert.deepEqual(reset.widths, { dock: null, inline: null })
  assert.deepEqual(reset.fontSizes, { dock: 12.5, inline: 12.5 })
  assert.deepEqual(reset.sizeLocks, { dock: false, inline: false })
  assert.equal(reset.left, null)
  assert.equal(reset.locked, false)
  assert.equal(reset.hidden, false)
  assert.equal(internals.readStyle(), 'compact')
  assert.equal(internals.readTipDismissed(), true)
  assert.match(clientSource, /function restoreAppearance\(\) \{\s*resetAppearance\(\)/)
  assert.match(clientSource, /onClick: restoreAppearance/)
})

test('tip dismissal preference persists separately from one-session hiding', () => {
  const { exports, store } = loadClientBundle()
  const internals = exports.__internals
  assert.equal(internals.readTipDismissed(), false)
  assert.equal(internals.writeTipDismissed(true), true)
  assert.equal(internals.readTipDismissed(), true)
  assert.equal(store.get(internals.TIP_KEY), '1')
  assert.equal(internals.writeTipDismissed(false), false)
  assert.equal(internals.readTipDismissed(), false)
})

test('progress follows the task checklist while running and reaches 100% with a terminal turn', () => {
  const { exports } = loadClientBundle()
  const compute = exports.__internals.computeProgress
  for (const empty of [compute(null), compute(null, 'idle'), compute([]), compute({ items: [] })]) {
    assert.equal(empty.available, false)
    assert.equal(empty.done, 0)
    assert.equal(empty.total, 0)
    assert.equal(empty.percent, null)
    assert.equal(empty.tone, 'zero')
    assert.equal(empty.finished, false)
    assert.equal(empty.stopped, false)
    assert.equal(empty.finishing, false)
  }
  const items = [
    { content: 'a', status: 'completed' },
    { content: 'b', status: 'in_progress' },
    { content: 'c', status: 'pending' },
    { content: 'd', status: 'pending' },
    { content: 'e', status: 'pending' },
  ]
  const baseline = plain(compute(items, 'running'))
  assert.equal(baseline.done, 1, 'without a fresh estimate only completed items count; no made-up partial credit')
  assert.equal(baseline.total, 5)
  assert.equal(baseline.percent, 20)
  assert.equal(baseline.estimated, false)
  assert.equal(baseline.modelEstimated, false)
  assert.equal(baseline.activeCount, 1)
  assert.equal(baseline.completed, 1)
  assert.equal(plain(compute([{ status: 'in_progress' }, { status: 'pending' }, { status: 'pending' }, { status: 'pending' }, { status: 'pending' }], 'running')).percent, 0, 'a single in-progress item without an estimate is not counted')
  assert.equal(plain(compute([{ status: 'completed' }, { status: 'completed' }, { status: 'pending' }], 'running')).percent, 66)
  assert.equal(plain(compute([{ status: 'completed' }, { status: 'completed' }, { status: 'pending' }], 'running')).tone, 'mid')
  assert.equal(plain(compute([{ status: 'completed' }, { status: 'completed' }, { status: 'completed' }, { status: 'pending' }], 'running')).tone, 'high')
  const allCheckedButRunning = plain(compute([{ status: 'completed' }, { status: 'completed' }, { status: 'completed' }], 'running'))
  assert.equal(allCheckedButRunning.tone, 'high', 'running must never use the terminal complete tone')
  assert.equal(allCheckedButRunning.percent, 99, 'the bar stays just short of 100% while the turn is still running')
  assert.equal(allCheckedButRunning.done, 3)
  assert.equal(allCheckedButRunning.finishing, true)
  assert.equal(allCheckedButRunning.finished, false)
  assert.equal(allCheckedButRunning.finishing, true)
  const doneWithStaleList = plain(compute(items, 'completed'))
  assert.equal(doneWithStaleList.available, true)
  assert.equal(doneWithStaleList.done, 1)
  assert.equal(doneWithStaleList.total, 5)
  assert.equal(doneWithStaleList.percent, 100)
  assert.equal(doneWithStaleList.tone, 'complete')
  assert.equal(doneWithStaleList.finished, true)
  assert.equal(doneWithStaleList.stopped, false)
  assert.equal(doneWithStaleList.finishing, false)
  const doneWithoutList = plain(compute(null, { runStatus: 'completed' }))
  assert.equal(doneWithoutList.percent, 100)
  assert.equal(doneWithoutList.tone, 'complete')
  assert.equal(doneWithoutList.finished, true)
  const stopped = plain(compute(items, 'stopped'))
  assert.equal(stopped.percent, 20)
  assert.equal(stopped.tone, 'stopped')
  assert.equal(stopped.stopped, true)
  assert.equal(stopped.finished, false)
  assert.equal(stopped.finishing, false)
})

test('model estimates cover every active task and apply only to the same unfinished checklist state', () => {
  const { exports } = loadClientBundle()
  const { computeProgress, normalizeProgress } = exports.__internals
  const items = [
    { content: '检查客户端', status: 'completed' },
    { content: '接入真实进度估算', status: 'in_progress' },
    { content: '验证多任务', status: 'in_progress' },
    { content: '更新文档', status: 'pending' },
  ]
  const estimate = normalizeProgress({
    source: 'model',
    total: 4, completed: 1,
    active: [
      { index: 1, task: '接入真实进度估算', fraction: 0.9 },
      { index: 2, task: '验证多任务', fraction: 0.995 },
    ],
    call: 4, updatedAt: 123,
    turnUsage: { inputTokens: 120, outputTokens: 12, cacheReadTokens: 30, cacheWriteTokens: 5, totalTokens: 167 },
  })
  assert.equal(estimate.active.length, 2)
  assert.equal(estimate.active[1].fraction, 0.98, 'client caps each model estimate below certainty')
  assert.equal(estimate.turnUsage.totalTokens, 167)
  const legacy = normalizeProgress({ source: 'model', activeIndex: 1, activeTask: '旧版任务', total: 2, completed: 1, fraction: 0.995 })
  assert.equal(legacy.active[0].fraction, 0.98, 'a persisted single-task estimate is migrated into the multi-task shape')
  assert.equal(normalizeProgress({ source: 'rule', fraction: 0.5 }), null)
  assert.equal(normalizeProgress({ source: 'model', total: 2, completed: 0, active: [{ index: 0, task: 'x', fraction: 1.2 }] }), null)
  assert.equal(normalizeProgress({ source: 'model', total: 2, completed: 0, active: [{ index: 0, fraction: 0.5 }] }), null)
  const withModel = plain(computeProgress(items, 'running', estimate))
  assert.equal(withModel.activeCount, 2)
  assert.equal(withModel.done, 2.88)
  assert.equal(withModel.rawPercent, 72)
  assert.equal(withModel.percent, 72, 'the model estimate is shown directly instead of the old fixed 90% cap')
  assert.equal(withModel.tone, 'high')
  assert.equal(withModel.modelEstimated, true)
  assert.equal(withModel.estimated, true)
  assert.equal(withModel.activeTask, '接入真实进度估算')
  assert.deepEqual(plain(withModel.active).map((item) => [item.task, item.fraction]), [['接入真实进度估算', 0.9], ['验证多任务', 0.98]])
  const otherTask = plain(computeProgress(items, 'running', {
    ...estimate,
    active: [estimate.active[0], { ...estimate.active[1], task: '旧任务' }],
  }))
  assert.equal(otherTask.modelEstimated, false, 'an estimate for another task must not be reused')
  assert.equal(otherTask.done, 1, 'an unusable estimate falls back to completed items only')
  const nextChecklist = plain(computeProgress(items, 'running', { ...estimate, completed: 0 }))
  assert.equal(nextChecklist.modelEstimated, false, 'an estimate for an older checklist must not be reused')
  const oneActive = plain(computeProgress(items, 'running', { ...estimate, active: [estimate.active[0]] }))
  assert.equal(oneActive.modelEstimated, false, 'estimates must cover the entire active-task set')
  const paused = plain(computeProgress(items, 'stopped', estimate))
  assert.equal(paused.tone, 'stopped')
  assert.equal(paused.stopped, true)
  assert.equal(paused.finished, false)
})

test('progress view distinguishes model estimates from completed-only checklist progress', () => {
  const { exports } = loadClientBundle()
  const { computeProgress, ProgressView } = exports.__internals
  const items = [
    { content: 'a', status: 'completed' },
    { content: 'b', status: 'in_progress' },
  ]
  const estimate = { source: 'model', total: 2, completed: 1, active: [{ index: 1, task: 'b', fraction: 0.72 }] }
  const modeled = ProgressView({ progress: computeProgress(items, 'running', estimate), step: 6 })
  assert.equal(modeled.props['data-estimated'], 'true')
  assert.equal(modeled.props['data-model-estimated'], 'true')
  assert.equal(modeled.props['data-progress'], '86')
  assert.equal(textOf(byClass(modeled, 'tn-progress-label')[0]), '第 7 步 · 模型估算')
  assert.equal(textOf(byClass(modeled, 'tn-progress-value')[0]), '86% · 1.72/2')
  assert.match(modeled.props.title, /模型按实际进展估算.*「b」72%/)
  const fallback = ProgressView({ progress: computeProgress(items, 'running'), step: 6 })
  assert.equal(fallback.props['data-estimated'], 'false')
  assert.equal(fallback.props['data-model-estimated'], 'false')
  assert.equal(fallback.props['data-progress'], '50')
  assert.equal(textOf(byClass(fallback, 'tn-progress-label')[0]), '第 7 步 · 任务进度')
  assert.equal(textOf(byClass(fallback, 'tn-progress-value')[0]), '50% · 1/2')
  assert.match(fallback.props.title, /尚未取得本轮模型估值.*只计入已完成项/)
  assert.doesNotMatch(textOf(fallback), /≈|10%|保守值/)
})

test('progress estimate switch persists locally, syncs with the host route, and renders in Settings', async () => {
  const requests = []
  const mockFetch = async (url, options) => {
    requests.push({ url, options })
    return { ok: true, json: async () => ({ enabled: false }) }
  }
  const { exports, sandbox, store } = loadClientBundle({ fetch: mockFetch })
  const internals = exports.__internals
  assert.equal(internals.PROGRESS_ROUTE, '/thought-narrator/progress')
  assert.equal(internals.readProgressEstimate(), true, 'real estimate is opt-out, enabled by default')
  assert.equal(internals.writeProgressEstimate(false), false)
  assert.equal(store.get(internals.PROGRESS_KEY), '0')
  await tick()
  assert.equal(requests[0].url, internals.PROGRESS_ROUTE)
  assert.equal(requests[0].options.method, 'POST')
  assert.equal(requests[0].options.credentials, 'same-origin')
  assert.deepEqual(JSON.parse(requests[0].options.body), { enabled: false })

  // After a host restart, an explicit stored preference must be re-sent so an
  // opt-out cannot silently revert to the host's enabled-by-default setting.
  store.set(internals.PROGRESS_KEY, '0')
  const explicitRequests = []
  sandbox.fetch = async (url, options) => {
    explicitRequests.push({ url, options })
    return { ok: true, json: async () => ({ enabled: true }) }
  }
  assert.equal(await internals.requestProgressSync(false), false)
  assert.equal(explicitRequests[0].options.method, 'POST')
  assert.deepEqual(JSON.parse(explicitRequests[0].options.body), { enabled: false })

  // With no explicit local opt-out, an initial GET adopts the host preference.
  store.delete(internals.PROGRESS_KEY)
  const getRequests = []
  sandbox.fetch = async (url, options) => {
    getRequests.push({ url, options })
    return { ok: true, json: async () => ({ enabled: false }) }
  }
  assert.equal(await internals.requestProgressSync(), false)
  assert.equal(getRequests[0].options.method, 'GET')
  assert.equal(internals.readProgressEstimate(), false)

  internals.writeProgressEstimate(false)
  const tree = internals.SettingsSection()
  const toggle = nodesOf(tree).find((node) => node.props?.['data-progress-toggle'] === 'settings')
  assert.ok(toggle, 'Settings must expose the real-progress switch')
  assert.equal(toggle.props.role, 'switch')
  assert.equal(toggle.props['aria-checked'], 'false')
  assert.equal(textOf(toggle), '已关闭')
  assert.match(textOf(tree), /按实际任务估算进度/)
  assert.match(textOf(tree), /同时估算所有「进行中」的子任务/)
  assert.match(textOf(tree), /合并为一次请求/)
  toggle.props.onClick()
  assert.equal(store.get(internals.PROGRESS_KEY), '1')
  assert.equal(internals.readProgressEstimate(), true)

  internals.writeProgressEstimate(false)
  internals.resetAllPreferences()
  assert.equal(internals.readProgressEstimate(), false, 'resetting appearance/narration must not silently re-enable paid estimates')
})

test('panel shows one current entry, no footer, no inline style switch, and a progress row', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const settings = internals.normalizeAppearance({ fontSize: 14, opacity: 60 })
  const tree = internals.NarratorPanel({
    current, active: current, runStatus: 'running', style: 'natural',
    progress: { available: true, done: 1, total: 4, percent: 25 },
    settings, position: { left: 10, top: 20, width: 330, ready: true },
    mode: 'dock', panelRef: null, onContextMenu() {}, onDragStart() {},
  })
  assert.equal(tree.props['data-dsh-thought-narrator'], 'panel')
  assert.equal(tree.props['data-phase'], 'reasoning')
  assert.equal(tree.props['data-mode'], 'dock')
  assert.match(tree.props.className, /is-active/)
  assert.match(tree.props.className, /is-dock/)
  assert.equal(tree.props.style.left, '10px')
  assert.equal(tree.props.style.top, '20px')
  assert.equal(tree.props.style.width, '330px')
  assert.equal(tree.props.style['--tn-bg'], '60%')
  assert.equal(tree.props.style['--tn-font-size'], '14px')
  assert.equal(byClass(tree, 'tn-current-text').length, 1)
  assert.equal(textOf(byClass(tree, 'tn-current-text')[0]), '正在核对结果、排查问题。')
  assert.equal(textOf(byClass(tree, 'tn-status')[0]), '进行中 · 思考')
  assert.equal(byClass(tree, 'tn-list').length, 0)
  assert.equal(byClass(tree, 'tn-entry').length, 0)
  assert.equal(byClass(tree, 'tn-count').length, 0)
  assert.equal(byClass(tree, 'tn-seg').length, 0, 'style switch must not live inside the panel')
  assert.equal(nodesOf(tree).filter((node) => node.type === 'button').length, 0)
  assert.doesNotMatch(textOf(tree), /只显示当前一句|不展示原始思维链/)
  assert.equal(byClass(tree, 'tn-progress').length, 1)
  assert.equal(byClass(tree, 'tn-progress')[0].props['data-progress'], '25')
  assert.equal(textOf(byClass(tree, 'tn-progress-label')[0]), '第 3 步 · 任务进度')
  assert.equal(textOf(byClass(tree, 'tn-progress-value')[0]), '25% · 1/4')
  assert.equal(byClass(tree, 'tn-progress-fill')[0].props.style.width, '25%')

  const compactTree = internals.NarratorPanel({
    current, active: null, runStatus: 'completed', style: 'compact',
    progress: { available: true, done: 1, total: 4, percent: 100, tone: 'complete', finished: true, stopped: false },
    settings: internals.defaultAppearance(), position: { left: 10, top: 20, width: 330, ready: true },
    mode: 'strip', panelRef: null, onContextMenu() {}, onDragStart() {},
  })
  assert.equal(textOf(byClass(compactTree, 'tn-current-text')[0]), '核对结果 · 排查问题')
  assert.doesNotMatch(compactTree.props.className, /is-active/)
  assert.match(compactTree.props.className, /is-strip/)
  assert.equal(textOf(byClass(compactTree, 'tn-status')[0]), '已完成 · 任务完成')
  assert.equal(byClass(compactTree, 'tn-progress')[0].props['data-progress'], '100')
  assert.equal(byClass(compactTree, 'tn-progress')[0].props['data-tone'], 'complete')
  assert.equal(byClass(compactTree, 'tn-progress')[0].props['data-finished'], 'true')
  assert.equal(byClass(compactTree, 'tn-progress-fill').length, 1)
  assert.equal(byClass(compactTree, 'tn-progress-fill')[0].props.style.width, '100%')
  assert.equal(textOf(byClass(compactTree, 'tn-progress-label')[0]), '任务完成')
  assert.equal(textOf(byClass(compactTree, 'tn-progress-value')[0]), '100% · 任务完成')
})

test('idle panel shows a short waiting hint and no history controls', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const tree = internals.NarratorPanel({
    current: null, active: null, style: 'natural', progress: { available: false, done: 0, total: 0, percent: null },
    settings: internals.defaultAppearance(), position: { left: 10, top: 20, width: 330, ready: true },
    mode: 'dock', panelRef: null, onContextMenu() {}, onDragStart() {},
  })
  assert.equal(byClass(tree, 'tn-current-text').length, 0)
  assert.equal(textOf(byClass(tree, 'tn-empty')[0]), '等待模型开始思考。开始后，这里只显示当前这一步在做什么。')
  assert.equal(nodesOf(tree).filter((node) => node.type === 'button').length, 0)
  assert.equal(textOf(byClass(tree, 'tn-progress-value')[0]), '进度未知')
  assert.match(internals.CSS, /\.tn-seg button\.is-on/)
})

test('fallback inline mode renders directly in flow while overlays still use a portal', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const tree = internals.NarratorPanel({
    current, active: current, runStatus: 'running', style: 'natural',
    progress: { available: false, done: 0, total: 0, percent: null },
    settings: internals.defaultAppearance(),
    position: { left: 953, top: 598, width: 420, height: 38, inlineShift: 60, mode: 'inline', ready: true },
    mode: 'inline', panelRef: null, onContextMenu() {}, onDragStart() {},
  })
  assert.equal(tree.type, 'section')
  assert.equal(tree.props['data-mode'], 'inline')
  assert.match(tree.props.className, /is-inline/)
  assert.match(tree.props.className, /is-strip/)
  assert.equal(tree.props.style.left, undefined)
  assert.equal(tree.props.style.top, undefined)
  assert.equal(tree.props.style.width, '420px')
  assert.equal(tree.props.style.transform, 'translateX(-60px)')
  assert.match(internals.CSS, /\.tn-panel\.is-inline\{position:relative;z-index:2;align-self:flex-end;flex:none;margin-left:auto/)
  assert.match(internals.CSS, /\.tn-panel\.is-inline\{[^}]*max-width:min\(100%,calc\(100vw - 20px\)\)[^}]*contain:layout style/)
  assert.doesNotMatch(internals.CSS, /backdrop-filter|tn-breathe/)
  assert.match(clientSource, /inlineStyle\.transform = 'translateX\(-' \+ position\.inlineShift \+ 'px\)'/)
  assert.match(clientSource, /return mode === 'inline' && !drag \? section : ReactDOM\.createPortal\(section, document\.body\)/)
  assert.match(clientSource, /manualMode: droppedMode/)
})

test('a running turn with every checklist item done shows N/N finishing, never 100 percent', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const progress = internals.computeProgress([{ status: 'completed' }, { status: 'completed' }], 'running')
  const tree = internals.NarratorPanel({
    current, active: current, runStatus: 'running', style: 'natural', progress,
    settings: internals.defaultAppearance(),
    position: { left: 457, top: 598, width: 760, height: 38, mode: 'inline', ready: true },
    mode: 'inline', panelRef: null, onContextMenu() {}, onDragStart() {},
  })
  const bar = byClass(tree, 'tn-progress')[0]
  assert.equal(bar.props['data-progress'], '99')
  assert.equal(bar.props['data-tone'], 'high')
  assert.equal(bar.props['data-finished'], 'false')
  assert.equal(bar.props['data-finishing'], 'true')
  assert.equal(textOf(byClass(tree, 'tn-progress-label')[0]), '任务清单')
  assert.equal(textOf(byClass(tree, 'tn-progress-value')[0]), '2/2 · 收尾中')
  assert.equal(byClass(tree, 'tn-progress-fill')[0].props.style.width, '99%')
  assert.equal(textOf(byClass(tree, 'tn-status')[0]), '进行中 · 思考')
})

test('right-click settings menu edits only the current layout size, while position and opacity stay shared', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const appearance = internals.normalizeAppearance({
    widths: { dock: 320, inline: 520 },
    fontSizes: { dock: 13, inline: 15 },
    sizeLocks: { dock: false, inline: true },
    locked: false, opacity: 75,
  })
  const calls = { style: [], change: [], progress: [], close: 0, position: 0, size: 0, hide: 0, all: 0 }
  const menuProps = {
    appearance, style: 'natural', left: 40, top: 50, menuRef: null,
    onStyleChange(value) { calls.style.push(value) },
    onChange(patch) { calls.change.push(plain(patch)) },
    onProgressChange(value) { calls.progress.push(value) },
    onClose() { calls.close++ },
    onResetPosition() { calls.position++ },
    onResetSize() { calls.size++ },
    onHide() { calls.hide++ },
    onResetAll() { calls.all++ },
  }
  const tree = internals.NarratorMenu({ ...menuProps, surface: 'dock', currentWidth: 320, progressEnabled: true })
  assert.equal(tree.props.role, 'dialog')
  assert.equal(tree.props.style.left, '40px')
  assert.equal(tree.props.style.top, '50px')
  assert.match(textOf(tree), /语句风格|面板宽度 · 上下文显示时|320 px|字号 · 上下文显示时|13 px|背景不透明度|锁定位置，防止误拖|锁定大小，防止误改|用模型估算实际任务进度|恢复默认位置|恢复当前默认大小|暂时隐藏|全部重置/)
  assert.equal(buttonByText(tree, '×').length, 1)
  buttonByText(tree, '×')[0].props.onClick()
  buttonByText(tree, '自然句')[0].props.onClick()
  buttonByText(tree, '精简短语')[0].props.onClick()
  assert.deepEqual(calls.style, ['natural', 'compact'])
  assert.equal(buttonByText(tree, '自然句')[0].props['aria-pressed'], 'true')
  assert.equal(buttonByText(tree, '精简短语')[0].props['aria-pressed'], 'false')
  const ranges = nodesOf(tree).filter((node) => node.type === 'input' && node.props.type === 'range')
  assert.deepEqual(ranges.map((node) => node.props['aria-label']), ['面板宽度', '字号', '背景不透明度'])
  assert.deepEqual(ranges.map((node) => node.props.value), [320, 13, 75], 'the dock menu shows only dock width and font size')
  ranges[0].props.onChange({ target: { value: '420' } })
  ranges[1].props.onChange({ target: { value: '14' } })
  ranges[2].props.onChange({ target: { value: '65' } })
  assert.deepEqual(calls.change, [
    { widths: { dock: 420 } },
    { fontSizes: { dock: 14 } },
    { opacity: 65 },
  ])
  assert.equal(calls.change[0].widths.inline, undefined, 'a dock width change must not overwrite the hidden-context width')
  assert.equal(calls.change[1].fontSizes.inline, undefined, 'a dock font change must not overwrite the hidden-context font')
  assert.equal(calls.change[0].fontSizes, undefined)
  const checkboxes = nodesOf(tree).filter((node) => node.type === 'input' && node.props.type === 'checkbox')
  assert.equal(checkboxes.length, 3)
  assert.match(textOf(tree), /锁定位置，防止误拖/)
  assert.match(textOf(tree), /锁定大小，防止误改/)
  assert.match(textOf(tree), /用模型估算实际任务进度/)
  assert.equal(checkboxes[0].props.checked, false)
  assert.equal(checkboxes[1].props.checked, false, 'the inline size lock does not lock the dock menu')
  checkboxes[0].props.onChange({ target: { checked: true } })
  assert.deepEqual(calls.change.at(-1), { locked: true })
  checkboxes[1].props.onChange({ target: { checked: true } })
  assert.deepEqual(calls.change.at(-1), { sizeLocks: { dock: true } })
  assert.equal(checkboxes[2].props.checked, true)
  checkboxes[2].props.onChange({ target: { checked: false } })
  assert.deepEqual(calls.progress, [false])
  for (const [label, key] of [['恢复默认位置', 'position'], ['恢复当前默认大小', 'size'], ['暂时隐藏', 'hide'], ['全部重置', 'all']]) {
    buttonByText(tree, label)[0].props.onClick()
    assert.ok(calls[key] >= 1, `${label} must call its handler`)
  }
  assert.equal(calls.close, 1)

  // While the context panel is hidden, the same menu edits the inline surface.
  const inlineTree = internals.NarratorMenu({ ...menuProps, surface: 'inline', currentWidth: 520, progressEnabled: true })
  assert.match(textOf(inlineTree), /面板宽度 · 上下文隐藏时|520 px|字号 · 上下文隐藏时|15 px/)
  const inlineRanges = nodesOf(inlineTree).filter((node) => node.type === 'input' && node.props.type === 'range')
  assert.deepEqual(inlineRanges.map((node) => node.props.value), [520, 15, 75], 'the inline menu shows only inline width and font size')
  assert.equal(inlineRanges[0].props.disabled, true, 'inline size lock disables its own width slider')
  assert.equal(inlineRanges[1].props.disabled, true, 'inline size lock disables its own font slider')
  assert.notEqual(inlineRanges[2].props.disabled, true, 'opacity stays editable')
  const inlineCheckboxes = nodesOf(inlineTree).filter((node) => node.type === 'input' && node.props.type === 'checkbox')
  assert.equal(inlineCheckboxes[1].props.checked, true)
  assert.equal(buttonByText(inlineTree, '恢复当前默认大小')[0].props.disabled, true)

  // A size lock on one layout must never disable the other layout's controls.
  const dockLockedAppearance = internals.normalizeAppearance({
    widths: { dock: 320, inline: 520 }, fontSizes: { dock: 13, inline: 15 },
    sizeLocks: { dock: true, inline: false }, opacity: 75, locked: true,
  })
  const lockedTree = internals.NarratorMenu({
    ...menuProps, appearance: dockLockedAppearance, surface: 'dock', currentWidth: 320, progressEnabled: false,
    onStyleChange() {}, onChange() {}, onProgressChange() {}, onClose() {}, onResetPosition() {}, onResetSize() {}, onHide() {}, onResetAll() {},
  })
  const lockedRanges = nodesOf(lockedTree).filter((node) => node.type === 'input' && node.props.type === 'range')
  assert.equal(lockedRanges[0].props.disabled, true, 'dock width slider is disabled by the dock size lock')
  assert.equal(lockedRanges[1].props.disabled, true, 'dock font slider is disabled by the dock size lock')
  assert.notEqual(lockedRanges[2].props.disabled, true, 'opacity stays editable when only size is locked')
  assert.equal(buttonByText(lockedTree, '恢复当前默认大小')[0].props.disabled, true)
  const lockedCheckboxes = nodesOf(lockedTree).filter((node) => node.type === 'input' && node.props.type === 'checkbox')
  assert.equal(lockedCheckboxes[0].props.checked, true)
  assert.equal(lockedCheckboxes[1].props.checked, true)
  assert.equal(lockedCheckboxes[2].props.checked, false)
  const otherLayout = internals.NarratorMenu({
    ...menuProps, appearance: dockLockedAppearance, surface: 'inline', currentWidth: 520, progressEnabled: false,
    onStyleChange() {}, onChange() {}, onProgressChange() {}, onClose() {}, onResetPosition() {}, onResetSize() {}, onHide() {}, onResetAll() {},
  })
  const otherRanges = nodesOf(otherLayout).filter((node) => node.type === 'input' && node.props.type === 'range')
  assert.notEqual(otherRanges[0].props.disabled, true, 'a dock size lock must not disable inline width')
  assert.notEqual(otherRanges[1].props.disabled, true, 'a dock size lock must not disable inline font size')
  assert.equal(buttonByText(otherLayout, '恢复当前默认大小')[0].props.disabled, false)
})

test('first-run hint explains right-click settings and supports permanent opt-out', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const calls = { check: [], close: 0 }
  const tree = internals.FirstRunTip({
    position: { left: 100, top: 200, ready: true }, tipRef: null, checked: false,
    onCheckChange(value) { calls.check.push(value) },
    onClose() { calls.close++ },
  })
  assert.equal(tree.type, 'aside')
  assert.equal(tree.props.style.left, '100px')
  assert.equal(tree.props.style.top, '200px')
  assert.match(textOf(tree), /右键可以设置旁白/)
  assert.match(textOf(tree), /调整位置、大小、透明度与语句风格/)
  assert.match(textOf(tree), /不再提示/)
  const checkbox = nodesOf(tree).find((node) => node.type === 'input')
  assert.equal(checkbox.props.type, 'checkbox')
  assert.equal(checkbox.props.checked, false)
  checkbox.props.onChange({ target: { checked: true } })
  assert.deepEqual(calls.check, [true])
  buttonByText(tree, '知道了')[0].props.onClick()
  buttonByText(tree, '×')[0].props.onClick()
  assert.equal(calls.close, 2)
})

test('style switch offers both labels and reports the selected value', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const calls = []
  const tree = internals.StyleSwitch({ value: 'compact', onChange(value) { calls.push(value) } })
  const natural = buttonByText(tree, '自然句')[0]
  const compact = buttonByText(tree, '精简短语')[0]
  assert.equal(natural.props['aria-pressed'], 'false')
  assert.equal(compact.props['aria-pressed'], 'true')
  natural.props.onClick()
  compact.props.onClick()
  assert.deepEqual(calls, ['natural', 'compact'])
})

test('default layout docks under the context panel when it fits above the composer', () => {
  const { exports } = loadClientBundle()
  const { computeLayout } = exports.__internals
  const composerRect = { left: 280, top: 644, width: 937, height: 172 }
  const contextRect = { left: 1221, top: 128, width: 300, height: 414, right: 1521, bottom: 542 }
  const result = computeLayout({
    settings: { left: null, top: null, manualMode: null, width: null },
    mode: 'dock', actualHeight: 84, contextRect, asideRect: contextRect, composerRect, vw: 1536, vh: 816,
  })
  assert.deepEqual(plain(result), { mode: 'dock', left: 1221, top: 550, width: 300, height: 84 })
  assert.ok(result.right === undefined && result.left + result.width <= 1521)
  assert.ok(result.top + result.height <= composerRect.top - 8)
})

test('an existing context panel always owns the dock slot, regardless of free space or turn state', () => {
  const { exports } = loadClientBundle()
  const { computeLayout } = exports.__internals
  const composerRect = { left: 280, top: 644, width: 937, height: 172 }
  const contextRect = { left: 1221, top: 128, width: 300, height: 414, right: 1521, bottom: 542 }
  const settings = { left: null, top: null, manualMode: null, width: null }
  const tooTall = computeLayout({ settings, mode: 'dock', actualHeight: 100, contextRect, asideRect: contextRect, composerRect, vw: 1536, vh: 816 })
  assert.deepEqual(plain(tooTall), { mode: 'dock', left: 1221, top: 550, width: 300, height: 100 })
  const idleWithContext = computeLayout({ settings, mode: 'inline', actualHeight: 38, contextRect, asideRect: contextRect, composerRect, vw: 1536, vh: 816 })
  assert.equal(idleWithContext.mode, 'dock', 'turn state must not decide placement')
  assert.equal(idleWithContext.left, 1221)
  assert.equal(idleWithContext.top, 550)

  // Only a hidden context panel selects the normal-flow fallback.
  const closed = computeLayout({ settings, mode: 'dock', actualHeight: 84, contextRect: null, asideRect: null, composerRect, vw: 1536, vh: 816 })
  assert.equal(closed.mode, 'inline')
  assert.equal(closed.width, 300)
  assert.equal(closed.top, 598)
  assert.equal(closed.left, 917, 'without a context panel the compact strip is right-aligned to the composer')
  assert.equal(closed.left + closed.width, composerRect.left + composerRect.width)
})

test('a narrow window still docks below the context aside and clamps horizontally to the viewport', () => {
  const { exports } = loadClientBundle()
  const { computeLayout } = exports.__internals
  const composerRect = { left: 120, top: 560, width: 600, height: 140 }
  const asideRect = { left: 600, top: 100, width: 300, height: 450, bottom: 550 }
  const result = computeLayout({
    settings: { left: null, top: null, manualMode: null, width: null },
    mode: 'dock', actualHeight: 100, contextRect: asideRect, asideRect, composerRect, vw: 900, vh: 700,
  })
  assert.deepEqual(plain(result), { mode: 'dock', left: 590, top: 558, width: 300, height: 100 })
})

test('dragged layout stays manual, keeps its shape, and is clamped to the viewport', () => {
  const { exports } = loadClientBundle()
  const { computeLayout } = exports.__internals
  const composerRect = { left: 280, top: 644, width: 937, height: 172 }
  const contextRect = { left: 1221, top: 128, width: 300, height: 414, right: 1521, bottom: 542 }
  const manualDock = computeLayout({
    settings: { left: 120, top: 90, manualMode: 'dock', width: 420 },
    mode: 'dock', actualHeight: 92, contextRect, asideRect: contextRect, composerRect, vw: 1536, vh: 816,
  })
  assert.deepEqual(plain(manualDock), { mode: 'dock', left: 120, top: 90, width: 420, height: 92 })
  const manualStrip = computeLayout({
    settings: { left: 1400, top: 900, manualMode: 'strip', width: 500 },
    mode: 'strip', actualHeight: 40, contextRect, asideRect: contextRect, composerRect, vw: 1536, vh: 816,
  })
  assert.deepEqual(plain(manualStrip), { mode: 'strip', left: 1026, top: 766, width: 500, height: 40 })
  const explicitWidthDock = computeLayout({
    settings: { left: null, top: null, manualMode: null, width: 360 },
    mode: 'dock', actualHeight: 84, contextRect, asideRect: contextRect, composerRect, vw: 1536, vh: 816,
  })
  assert.equal(explicitWidthDock.mode, 'dock')
  assert.equal(explicitWidthDock.width, 360)
  assert.equal(explicitWidthDock.left, 1161, 'manual width stays right-aligned to the context aside')
})

test('first-run tip prefers the left of a docked card and above a wide strip without collisions', () => {
  const { exports } = loadClientBundle()
  const { computeTipPosition } = exports.__internals
  const composerRect = { left: 280, top: 644, width: 937, height: 172 }
  const asideRect = { left: 1221, top: 128, width: 300, height: 414, right: 1521, bottom: 542 }
  const dockTip = computeTipPosition({
    panel: { left: 1221, top: 550, width: 300, height: 84 },
    tipWidth: 280, tipHeight: 100, composerRect, asideRect, vw: 1536, vh: 816,
  })
  assert.deepEqual(plain(dockTip), { left: 933, top: 536, ready: true })
  assert.ok(dockTip.left + 280 <= 1221 - 8)
  assert.ok(dockTip.top + 100 <= composerRect.top - 8)

  const stripTip = computeTipPosition({
    panel: { left: 444, top: 598, width: 760, height: 36 },
    tipWidth: 280, tipHeight: 100, composerRect, asideRect, vw: 1536, vh: 816,
  })
  assert.deepEqual(plain(stripTip), { left: 924, top: 490, ready: true })
  assert.ok(stripTip.left >= 444, 'wide-strip tip stays near the narrator instead of over the sidebar')
  assert.ok(stripTip.left + 280 <= asideRect.left - 4)
  assert.ok(stripTip.top + 100 <= 598 - 8)

  const inlineTip = computeTipPosition({
    panel: { left: 444, top: 598, width: 760, height: 36 },
    mode: 'inline',
    tipWidth: 280, tipHeight: 100, composerRect, asideRect: null, vw: 1536, vh: 816,
  })
  assert.deepEqual(plain(inlineTip), { left: 156, top: 536, ready: true })
  assert.ok(inlineTip.left + 280 <= 444 - 8)
  assert.ok(inlineTip.top + 100 <= composerRect.top - 8)
})

test('normal-flow fallback right-aligns to the visible todo box rather than the window centre', () => {
  const { exports } = loadClientBundle()
  const { computeLayout } = exports.__internals
  const composerRect = { left: 280, top: 644, width: 937, height: 172 }
  const todoBox = { left: 280, top: 562, width: 800, height: 44 }
  const result = computeLayout({
    settings: { left: null, top: null, manualMode: null, width: null },
    mode: 'dock', actualHeight: 100, contextRect: null, asideRect: null, composerRect, alignRect: todoBox, vw: 1536, vh: 816,
  })
  assert.equal(result.mode, 'inline')
  assert.equal(result.width, 300)
  assert.equal(result.left + result.width, todoBox.left + todoBox.width, 'right edge follows the todo box')
  assert.equal(result.left, 780)
})

test('snap target accepts only the panel top-left within an 18px radius of the dock slot', () => {
  const { exports } = loadClientBundle()
  const isNear = exports.__internals.isNearSnapTarget
  const target = { mode: 'dock', left: 1221, top: 550, width: 300, height: 84 }
  assert.equal(isNear(1221, 550, target), true)
  assert.equal(isNear(1221 - 18, 550 + 18, target), true)
  assert.equal(isNear(1221 + 18, 550 - 18, target), true)
  assert.equal(isNear(1221 - 19, 550, target), false)
  assert.equal(isNear(1221, 550 + 19, target), false)
  assert.equal(isNear(1521, 634, target), false, 'far edge of the old padded rectangle is no longer a snap zone')
  assert.equal(isNear(1400, 590, target), false)
  assert.equal(isNear(1221, 550, { ...target, mode: 'strip' }), false)
  assert.equal(isNear(1221, 550, null), false)
  assert.match(clientSource, /isNearSnapTarget\(candidateLeft, candidateTop, snapTarget, SNAP_TOLERANCE\)/)
  assert.match(clientSource, /var SNAP_TOLERANCE = 18/)
  assert.match(clientSource, /if \(snapped\) \{\s*\/\/ Rejoin the automatic dock slot[\s\S]*setSettings\(\{ left: null, top: null, manualMode: null \}\)/)
})

test('inline width adapts to narration length and inline font, with independent explicit widths', () => {
  const { exports } = loadClientBundle()
  const { computeLayout, normalizeAppearance } = exports.__internals
  const composerRect = { left: 280, top: 644, width: 1140, height: 172 }
  const alignRect = { ...composerRect, right: 1420 }
  const input = {
    settings: normalizeAppearance({}),
    mode: 'inline', contextRect: null, asideRect: null, composerRect, alignRect, vw: 1536, vh: 816,
  }
  const mediumText = '正在核对结果并定位原因。'
  const longText = '正在逐项对照你的要求，检查布局、动画和触发器，确认需要修改的地方。'
  const empty = computeLayout({ ...input, contentText: '' })
  const medium = computeLayout({ ...input, contentText: mediumText })
  const long = computeLayout({ ...input, contentText: longText })
  assert.equal(empty.width, 300)
  assert.ok(medium.width > empty.width && medium.width < long.width, 'width grows with text length')
  const expectedLong = Math.round(220 + Array.from(longText).length * 12.5)
  assert.equal(long.width, expectedLong, 'automatic inline width grows with the narration text')
  assert.ok(long.width > 420, 'long inline narration is not capped at a narrow fixed strip')
  assert.equal(medium.left + medium.width, alignRect.right)
  assert.equal(long.left + long.width, alignRect.right)

  const narrow = computeLayout({ ...input, alignRect: { left: 300, top: 600, width: 340 }, composerRect: { left: 300, top: 640, width: 340, height: 100 }, contentText: longText })
  assert.equal(narrow.width, 316, 'container width still wins over automatic sizing')
  assert.equal(narrow.left + narrow.width, 640, 'right edge stays inside the composer card')

  const explicit = computeLayout({
    ...input, settings: normalizeAppearance({ widths: { inline: 640 } }), contentText: '短句',
  })
  assert.equal(explicit.width, 640, 'an explicit inline width is not reduced to automatic length sizing')

  const oversized = computeLayout({ ...input, contentText: '长'.repeat(120) })
  assert.equal(oversized.width, 1116, 'automatic inline width expands to the available container width, not an arbitrary 960px cap')
  assert.equal(oversized.left + oversized.width, alignRect.right)

  const split = normalizeAppearance({
    widths: { dock: 320, inline: null },
    fontSizes: { dock: 11, inline: 16 },
  })
  const inlineWithSplitFont = computeLayout({ ...input, settings: split, contentText: longText })
  assert.equal(inlineWithSplitFont.width, Math.round(220 + Array.from(longText).length * 16), 'inline uses inline font size, not dock font size')
  const dockedWithSplit = computeLayout({
    settings: split,
    mode: 'dock', contextRect: { left: 1221, top: 128, width: 300, height: 414, right: 1521, bottom: 542 },
    composerRect, vw: 1536, vh: 816, actualHeight: 84,
  })
  assert.equal(dockedWithSplit.mode, 'dock')
  assert.equal(dockedWithSplit.width, 320, 'dock uses dock width, not the inline width/font length')

  const inlineExplicit = computeLayout({
    ...input, settings: normalizeAppearance({ widths: { dock: 900, inline: 640 } }), contentText: '短句',
  })
  assert.equal(inlineExplicit.width, 640, 'inline does not inherit a dock-only width override')
})

test('collapsed-context strip never hides narration with ellipsis and wraps when the line is full', () => {
  const css = loadClientBundle().exports.__internals.CSS
  const rule = css.match(/\.tn-panel\.is-strip \.tn-current-text,\.tn-panel\.is-strip \.tn-empty\{([^}]+)\}/)
  assert.ok(rule, 'strip text rule exists')
  assert.match(rule[1], /white-space:normal/)
  assert.match(rule[1], /overflow:visible/)
  assert.match(rule[1], /overflow-wrap:anywhere/)
  assert.doesNotMatch(rule[1], /text-overflow:ellipsis|white-space:nowrap|overflow:hidden/)
})

test('panel renders the font size and surface marker for the layout currently in use', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  const settings = internals.normalizeAppearance({
    widths: { dock: 320, inline: 640 },
    fontSizes: { dock: 12, inline: 16 },
    sizeLocks: { dock: true, inline: false },
  })
  const base = {
    current, active: current, runStatus: 'running', style: 'natural',
    progress: internals.computeProgress(null, 'running'), settings,
    position: { left: 10, top: 20, width: 300, ready: true },
    panelRef: null, onContextMenu() {}, onDragStart() {},
  }
  const dock = internals.NarratorPanel({ ...base, mode: 'dock' })
  const inline = internals.NarratorPanel({ ...base, mode: 'inline' })
  const strip = internals.NarratorPanel({ ...base, mode: 'strip' })
  assert.equal(dock.props['data-surface'], 'dock')
  assert.equal(dock.props.style['--tn-font-size'], '12px')
  assert.equal(inline.props['data-surface'], 'inline')
  assert.equal(inline.props.style['--tn-font-size'], '16px')
  assert.equal(strip.props['data-surface'], 'inline', 'a moved strip uses the inline size settings')
  assert.equal(strip.props.style['--tn-font-size'], '16px')
  assert.match(clientSource, /var surface = surfaceValues\(settings, surfaceKeyFor\(mode\)\)/)
  assert.match(clientSource, /'--tn-font-size': surface\.fontSize \+ 'px'/)
})

test('dragging freezes only the dragged surface size and reset-size targets only the open layout', () => {
  assert.match(clientSource, /var dragSurface = surfaceKeyFor\(layout\.mode\)/)
  assert.match(clientSource, /var dragSize = surfaceValues\(settings, dragSurface\)/)
  assert.match(clientSource, /if \(dragSize\.width === null\) \{\s*frozenWidths = \{\}\s*frozenWidths\[dragSurface\] = Math\.round\(panelWidth\)/)
  assert.match(clientSource, /if \(frozenWidths\) dragPatch\.widths = frozenWidths/)
  assert.doesNotMatch(clientSource, /width: !settings\.sizeLocked && settings\.width === null/)
  assert.match(clientSource, /var menuSurface = surfaceKeyFor\(layout\.mode\)/)
  assert.match(clientSource, /resetSize\.widths\[menuSurface\] = null\s*resetSize\.fontSizes\[menuSurface\] = DEFAULT_FONT_SIZE/)
  assert.match(clientSource, /appearance: settings,\s*surface: menuSurface,/)
})

test('inline visual shift untransforms measurement and aligns to the composer/todo right edge', () => {
  const { exports } = loadClientBundle()
  const shift = exports.__internals.computeInlineShift
  assert.equal(shift(1796, 1433, 10), 363, 'draws back from window edge to composer edge')
  assert.equal(shift(1433, 1433, 10), 0, 'already aligned stays put')
  assert.equal(shift(320, 340, 10), 0, 'never shifts right past natural edge')
  assert.equal(shift(1796, 1900, 10), 0, 'never produces a negative shift')
  assert.equal(shift(1796, 190, 10), 1606, 'stops with the right edge at the minimum margin')
  assert.match(clientSource, /var naturalRight = measured\.right \+ appliedShift/)
  assert.match(clientSource, /var inlineShift = computeInlineShift\(naturalRight, targetRight, MARGIN\)/)
  assert.match(clientSource, /else if \(next\.mode !== 'inline'\) \{\s*inlineShiftRef\.current = 0/)
  assert.match(clientSource, /if \(position\.inlineShift\) inlineStyle\.transform = 'translateX\(-' \+ position\.inlineShift \+ 'px\)'/)
  assert.match(clientSource, /contentText: contentTextRef\.current/)
})

test('progress tones expose distinct colours and complete/stopped labels', () => {
  const { exports } = loadClientBundle()
  const internals = exports.__internals
  assert.match(internals.CSS, /\.tn-progress\.is-tone-low \.tn-progress-fill/)
  assert.match(internals.CSS, /\.tn-progress\.is-tone-mid \.tn-progress-fill/)
  assert.match(internals.CSS, /\.tn-progress\.is-tone-high \.tn-progress-fill/)
  assert.match(internals.CSS, /\.tn-progress\.is-tone-complete \.tn-progress-fill/)
  assert.match(internals.CSS, /\.tn-progress\.is-tone-stopped \.tn-progress-fill/)
  const stoppedProgress = internals.computeProgress([{ status: 'completed' }, { status: 'pending' }], 'stopped')
  const stopped = internals.NarratorPanel({
    current, active: null, runStatus: 'stopped', style: 'natural', progress: stoppedProgress,
    settings: internals.defaultAppearance(), position: { left: 10, top: 20, width: 330, ready: true },
    mode: 'strip', panelRef: null, onContextMenu() {}, onDragStart() {},
  })
  assert.equal(textOf(byClass(stopped, 'tn-status')[0]), '已中止 · 等待下一步')
  assert.equal(byClass(stopped, 'tn-progress')[0].props['data-tone'], 'stopped')
  assert.equal(textOf(byClass(stopped, 'tn-progress-label')[0]), '已中止')
  assert.equal(textOf(byClass(stopped, 'tn-progress-value')[0]), '50% · 已中止')
  const complete = internals.computeProgress(null, 'completed')
  const finished = internals.NarratorPanel({
    current, active: null, runStatus: 'completed', style: 'natural', progress: complete,
    settings: internals.defaultAppearance(), position: { left: 10, top: 20, width: 330, ready: true },
    mode: 'dock', panelRef: null, onContextMenu() {}, onDragStart() {},
  })
  assert.equal(byClass(finished, 'tn-progress')[0].props['data-progress'], '100')
  assert.equal(byClass(finished, 'tn-progress')[0].props['data-tone'], 'complete')
  assert.equal(byClass(finished, 'tn-progress')[0].props['data-finished'], 'true')
  assert.equal(textOf(byClass(finished, 'tn-progress-value')[0]), '100%')
  assert.equal(textOf(byClass(finished, 'tn-status')[0]), '已完成 · 任务完成')
  assert.match(internals.CSS, /\.tn-progress\.is-tone-complete \.tn-progress-fill\{background:#a78bfa\}/)
  assert.match(internals.CSS, /\.tn-progress\.is-tone-complete \.tn-progress-value\{color:#a78bfa/)
  assert.doesNotMatch(internals.CSS, /#16a34a|#22c55e/)
})

test('inline fallback sorts above the todo dock', () => {
  const order = clientSource.match(/var ENTRY_ORDER = (-?\d+)/)
  assert.ok(order)
  assert.ok(Number(order[1]) < 0, 'negative slot order must sort before DSH todo (order 0)')
  assert.match(clientSource, /var SLOT_NAME = 'conversation\.input\.dock'/)
})

test('layout updates are debounced and never observe the whole document or run continuous CSS animations', () => {
  assert.match(clientSource, /new ResizeObserver\(schedule\)/)
  assert.match(clientSource, /resizeObserver\.observe\(nodes\[i\]\)/)
  assert.doesNotMatch(clientSource, /requestAnimationFrame|cancelAnimationFrame/)
  assert.doesNotMatch(clientSource, /resizeObserver\.observe\(panel/)
  assert.doesNotMatch(clientSource, /node === panelRef\.current/)
  assert.match(clientSource, /settle = window\.setTimeout\(function \(\) \{/)
  assert.match(clientSource, /if \(settle !== null\) window\.clearTimeout\(settle\)/)
  assert.match(clientSource, /\}, 90\)/)
  assert.match(clientSource, /document\.addEventListener\('transitionend', onTransition, true\)/)
  assert.match(clientSource, /document\.addEventListener\('pointerup', onInteractionEnd, true\)/)
  assert.match(clientSource, /document\.addEventListener\('keyup', onInteractionEnd, true\)/)
  assert.match(clientSource, /document\.removeEventListener\('pointerup', onInteractionEnd, true\)/)
  assert.match(clientSource, /document\.removeEventListener\('keyup', onInteractionEnd, true\)/)
  assert.doesNotMatch(clientSource, /backdrop-filter|tn-breathe/)
  assert.doesNotMatch(clientSource, /MutationObserver|structureObserver/)
  assert.doesNotMatch(clientSource, /node\.matches\(geometrySelector\)|node\.querySelector\(geometrySelector\)/)
  assert.doesNotMatch(clientSource, /animation:|transition:|box-shadow:|@keyframes/)
  assert.doesNotMatch(clientSource, /attributeFilter:\s*\[['"]style['"]/)
  assert.doesNotMatch(clientSource, /addEventListener\(['"]scroll['"],\s*schedule,\s*true\)/)
  assert.doesNotMatch(clientSource, /observer\.observe\(document\.body,\s*\{\s*childList:\s*true,\s*subtree:\s*true,\s*attributes:\s*true/)
  assert.match(clientSource, /React\.useLayoutEffect\(function \(\) \{\s*placeRef\.current\(\)\s*\}, \[settings, style, showTip, currentText, layout\.mode\]\)/)
})

test('locked narrator blocks drag before selection and progress text carries tone colours', () => {
  const start = clientSource.indexOf('function handleDragStart(event)')
  const end = clientSource.indexOf('var moved = false', start)
  const dragStart = clientSource.slice(start, end)
  assert.ok(start > -1 && end > start)
  assert.ok(dragStart.indexOf('event.preventDefault()') < dragStart.indexOf('if (settings.locked) return'))
  assert.match(dragStart, /if \(settings\.locked\) return/)
  assert.match(dragStart, /selection\.removeAllRanges\(\)/)
  assert.match(clientSource, /\.tn-panel\.is-locked \.tn-head\{user-select:none;-webkit-user-select:none\}/)
  assert.match(clientSource, /\.tn-progress\.is-tone-low \.tn-progress-value\{color:#ea580c/)
  assert.match(clientSource, /\.tn-progress\.is-tone-mid \.tn-progress-value\{color:#ca8a04/)
  assert.match(clientSource, /\.tn-progress\.is-tone-high \.tn-progress-value\{color:#0284c7/)
})

test('narrator surfaces hide while a DSH modal portal such as the image lightbox is open', () => {
  const selector = 'body:has(> [role="dialog"][aria-modal="true"])'
  const css = loadClientBundle().exports.__internals.CSS
  assert.ok(css.includes(selector + ' .tn-panel'), 'docked panel must yield to modal previews')
  assert.ok(css.includes(selector + ' .tn-tip'), 'first-run tip must yield to modal previews')
  assert.ok(css.includes(selector + ' .tn-menu'), 'portaled context menu must yield to modal previews')
  assert.match(css, /body:has\(> \[role="dialog"\]\[aria-modal="true"\]\) \.tn-panel,.*\{visibility:hidden!important;pointer-events:none!important\}/)
})
