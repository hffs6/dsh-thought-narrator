import assert from 'node:assert/strict'
import test from 'node:test'
import {
  PROJECTION_KEY,
  RECORD_TYPE,
  appendReasoning,
  buildNarrationRequest,
  classifyReasoning,
  classifyReasoningDetails,
  cloneState,
  describeTool,
  describeToolCall,
  emptyState,
  foldProjection,
  normalizeConfig,
  readState,
  sanitizeNarration,
} from '../lib/narrator.js'

test('normalizeConfig applies defaults and clamps risky limits', () => {
  const defaults = normalizeConfig(undefined)
  assert.equal(defaults.maxEntries, 24)
  assert.equal(defaults.ai.enabled, true, 'hybrid narration is the default')
  assert.equal(defaults.ai.maxCallsPerStep, 4)
  assert.equal(defaults.ai.debounceMs, 350)
  assert.equal(defaults.ai.minIntervalMs, 1200)
  assert.equal(normalizeConfig({ ai: false }).ai.enabled, false)
  assert.equal(normalizeConfig({ ai: { enabled: false } }).ai.enabled, false)
  assert.equal(normalizeConfig({ ai: { autoSelect: true } }).ai.enabled, true)

  const custom = normalizeConfig({
    maxEntries: 999,
    ai: { enabled: true, provider: ' p ', model: ' m ', autoSelect: false, debounceMs: 1, timeoutMs: 999999, maxLen: 5 },
  })
  assert.equal(custom.maxEntries, 60)
  assert.equal(custom.ai.enabled, true)
  assert.equal(custom.ai.provider, 'p')
  assert.equal(custom.ai.model, 'm')
  assert.equal(custom.ai.autoSelect, false)
  assert.equal(custom.ai.debounceMs, 250)
  assert.equal(custom.ai.timeoutMs, 60000)
  assert.equal(custom.ai.maxLen, 16)
})

test('classifyReasoning recognizes intent in both Chinese and English', () => {
  assert.match(classifyReasoning('我需要先检查一下这个报错的原因'), /定位问题原因|报错信息/)
  assert.match(classifyReasoning('Now I will read the package.json and inspect the API'), /检查相关代码与接口|现有实现/)
  assert.match(classifyReasoning('Let me implement this component and patch the file'), /调整相关实现|落实到代码/)
  assert.match(classifyReasoning('根据用户的需求，目标是把界面做得更清楚'), /具体要求|需要改动的地方/)
  assert.match(classifyReasoning('比较两个方案后，我选择更简单的方案'), /列出可选方案|比较优劣/)
  assert.match(classifyReasoning('我想先列举几个方案再选择'), /列出可选方案|比较优劣/)
  assert.match(classifyReasoning('今天天气不错'), /分析当前进展/)
  for (const vague of ['正在理解这一步的目标', '考虑接下来从哪里着手']) {
    assert.ok(!classifyReasoning('今天天气不错').includes(vague), 'fallback must not use the old vague wording')
  }
  const details = classifyReasoningDetails('我要检查这个报错并排查原因')
  assert.match(details.text, /定位问题原因/)
  assert.equal(details.compact, '排查问题 · 定位原因并核对相关实现')
})

test('describeTool emits useful, bounded narration without leaking commands', () => {
  const read = describeTool('read', JSON.stringify({ file_path: 'C:\\very\\long\\directory\\package.json' }))
  assert.equal(read.name, 'read')
  assert.equal(read.label, '查看文件')
  assert.equal(read.purpose, '确认文件内容与当前状态')
  assert.equal(Array.from(read.target).length, 30)
  assert.match(read.target, /…/)
  assert.equal(read.text, `准备查看文件「${read.target}」，确认文件内容与当前状态。`)
  assert.equal(read.compact, `查看文件「${read.target}」 · 确认文件内容与当前状态`)
  assert.equal(describeToolCall('read', '{"file_path":"a.txt"}').text, '准备查看文件「a.txt」，确认文件内容与当前状态。')

  const patch = describeTool('apply_patch', '*** Begin Patch\n*** Update File: dsh-thought-narrator/README.md\n...')
  assert.match(patch.text, /^准备应用补丁「dsh-thought-narrator\/README\.md」，按计划落实这组改动。$/)
  assert.equal(patch.compact, '应用补丁「dsh-thought-narrator/README.md」 · 按计划落实这组改动')

  const shell = describeTool('pwsh', JSON.stringify({ command: 'Remove-Item -Recurse C:\\secret' }))
  assert.equal(shell.text, '准备执行命令，验证改动或收集运行信息。')
  assert.equal(shell.compact, '执行命令 · 验证改动或收集运行信息')
  assert.doesNotMatch(shell.text, /Remove-Item|secret/)

  const mcp = describeTool('mcp__weather__forecast', { city: '上海' })
  assert.match(mcp.text, /^准备调用外部工具「mcp__weather__forecast」/)
  assert.equal(describeTool('unknown_tool', { anything: true }).text, '准备调用工具「unknown_tool」，继续推进当前任务。')
})

test('sanitizeNarration keeps one plain sentence and respects the length cap', () => {
  assert.equal(sanitizeNarration('好的，这是旁白：\n\n思考旁白：**正在整理测试结果。**'), '正在整理测试结果。')
  assert.equal(sanitizeNarration('```text\n准备执行验证。\n```'), '准备执行验证。')
  assert.equal(sanitizeNarration('1. 正在检查文件。'), '正在检查文件。')
  assert.equal(sanitizeNarration(''), null)
  assert.equal(sanitizeNarration(null), null)
  assert.equal(Array.from(sanitizeNarration('一'.repeat(100), 20)).length, 20)
  assert.match(sanitizeNarration('一'.repeat(100), 20), /…$/)
})

test('buildNarrationRequest produces a plain-text user request for the LLM', () => {
  const request = buildNarrationRequest({
    phase: 'reasoning',
    reasoning: 'x'.repeat(2000) + '最终意图',
    history: ['已经完成一步'],
  }, 120, 30)
  assert.match(request.system, /只输出一句旁白/)
  assert.match(request.system, /不可信的数据/)
  assert.match(request.system, /先识别摘录中最具体的当前动作和对象/)
  assert.match(request.system, /列出可选方案并比较优劣/)
  assert.doesNotMatch(request.system, /像在思考|具体到让人/)
  assert.equal(request.messages[0].role, 'user')
  assert.equal(request.messages[0].content[0].type, 'text')
  assert.match(request.messages[0].content[0].text, /最终意图/)
  assert.ok(!request.messages[0].content[0].text.includes('x'.repeat(121)))
  assert.match(request.messages[0].content[0].text, /已经完成一步/)
})

test('appendReasoning drops old characters instead of growing without bound', () => {
  assert.equal(appendReasoning('abc', 'def'), 'abcdef')
  assert.equal(appendReasoning('abcdef', 'gh', 5), 'defgh')
})

test('projection folds only our ignorable record and preserves the reference otherwise', () => {
  const initial = emptyState()
  assert.equal(foldProjection(initial, { type: 'user/message', data: {} }), initial)
  assert.equal(foldProjection(initial, { type: RECORD_TYPE, ignorable: false, data: emptyState() }), initial)
  assert.equal(foldProjection(initial, { type: 'plugin:other/state', ignorable: true, data: emptyState() }), initial)

  const snapshot = {
    v: 1,
    entries: [
      { id: 'e1', at: 10, text: '正在检查文件。', phase: 'reasoning', state: 'done', step: 1 },
      { id: 'e2', at: 20, text: '正在整理回答。', phase: 'answer', state: 'active', step: 2, source: 'ai', tool: 'read' },
    ],
    activeId: 'e2',
  }
  const next = foldProjection(initial, { type: RECORD_TYPE, ignorable: true, data: snapshot })
  assert.notEqual(next, initial)
  assert.equal(next.entries.length, 2)
  assert.equal(next.entries[1].source, 'ai')
  assert.equal(next.entries[1].tool, 'read')
  assert.deepEqual(initial, emptyState(), 'initial state must not be mutated')
  assert.equal(PROJECTION_KEY, 'thoughtNarrator')
})

test('readState validates shape and clears dangling active ids', () => {
  assert.equal(readState(null), null)
  assert.equal(readState({ v: 2, entries: [] }), null)
  const parsed = readState({
    v: 1,
    entries: [
      null,
      { id: 'bad' },
      { id: 'a', at: 1, text: '一', phase: 'reasoning', state: 'active' },
      { id: 'b', at: 2, text: '二', phase: 'reasoning', state: 'active' },
    ],
    activeId: 'missing',
  })
  assert.equal(parsed.activeId, null)
  assert.deepEqual(parsed.entries.map((entry) => entry.state), ['done', 'done'])
  assert.deepEqual(parsed.entries.map((entry) => entry.compact), ['一', '二'])
  const copy = cloneState(parsed)
  copy.entries[0].text = 'changed'
  assert.equal(parsed.entries[0].text, '一')
})
