// A08 — panel evidence: a damaged / unreadable enabled-set store reported by the
// host in state.errors is shown in the panel while the list still renders.
// Same minimal vm React shell as the module's own client.test.mjs (no browser).

import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../../../..')
const CLIENT_FILE = path.join(ROOT, 'dsh-plugin-manager/src/features/dsh-agent-preset-manager/src/client.js')

const DAMAGE = '当前 profile 的启用集合配置已损坏或无法读取（invalid config）。已按空集启动，不会覆盖损坏的文件，也不会写入。'

function makePayload(errors) {
  return {
    ok: true,
    plugin: 'dsh-agent-preset-manager',
    home: 'C:/sandbox/home',
    runtime: { supported: true, error: null, declared: [] },
    enabled: [],
    errors: errors,
    storage: { mode: 'config', featureId: 'dsh-agent-preset-manager', writable: false, error: errors[0] || null, imported: false },
    presets: [{
      id: 'alpha', dir: 'C:/sandbox/home/agent-presets/alpha', legacy: false, library: 'current',
      name: '示例预设', description: '', order: 30, status: 'disabled', statusDetail: '',
      metadataError: null, compositionError: null, rowCount: 2, topLevelRows: 2,
      verdict: 'ok', verdictCounts: { ok: 2, suspect: 0, unavailable: 0 }, problems: [], enabled: false,
    }],
  }
}

function loadClient(payload) {
  const source = fs.readFileSync(CLIENT_FILE, 'utf8')
  const requests = []
  const fetchStub = async (url, options) => {
    requests.push({ url, options: options || {} })
    return { ok: true, status: 200, async json() { return payload } }
  }
  const slot = { cursor: 0, values: [], refs: [], pending: [], dirty: false }
  const React = {
    createElement(type, props, ...children) { return { type, props: props || {}, children } },
    useState(init) {
      const index = slot.cursor++
      if (!(index in slot.values)) slot.values[index] = typeof init === 'function' ? init() : init
      const set = (next) => {
        slot.values[index] = typeof next === 'function' ? next(slot.values[index]) : next
        slot.dirty = true
      }
      return [slot.values[index], set]
    },
    useRef(init) { const index = slot.cursor++; if (!(index in slot.refs)) slot.refs[index] = { current: init }; return slot.refs[index] },
    useCallback(fn) { slot.cursor++; return fn },
    useEffect(fn) { slot.cursor++; slot.pending.push(fn) },
  }
  const captured = { spec: null }
  const sandbox = {
    console, setTimeout, clearTimeout, fetch: fetchStub,
    window: { __ModuleLoader__: { load(spec) { captured.spec = spec } }, confirm: () => true },
  }
  vm.runInContext(source, vm.createContext(sandbox), { filename: CLIENT_FILE })
  const client = captured.spec.factory((word) => (word === 'react' ? React : {}))
  async function render(Component, props) {
    let tree = null
    for (let round = 0; round < 4; round++) {
      slot.cursor = 0
      slot.pending = []
      slot.dirty = false
      tree = Component(props || {})
      for (const effect of slot.pending) effect()
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (!slot.dirty) break
    }
    return tree
  }
  return { client, requests, render }
}

function texts(node, out = [], depth = 0) {
  if (node === null || node === undefined || node === false) return out
  if (typeof node === 'string' || typeof node === 'number') { out.push(String(node)); return out }
  if (Array.isArray(node)) { for (const child of node) texts(child, out, depth); return out }
  if (typeof node !== 'object' || node.type === undefined) return out
  if (typeof node.type === 'function') {
    if (depth >= 4) return out
    let child = null
    try { child = node.type(node.props || {}) } catch { return out }
    return texts(child, out, depth + 1)
  }
  for (const child of node.children || []) texts(child, out, depth)
  return out
}

async function renderPanel(payload) {
  const harness = loadClient(payload)
  const seen = { panel: null }
  harness.client.apply({
    slots: {
      inject(name, callback) { callback() },
      register(spec, Component) { seen.panel = Component; return () => {} },
    },
  })
  const tree = await harness.render(seen.panel)
  return { lines: texts(tree).join(' | '), requests: harness.requests }
}

test('A08 panel: state.errors from a damaged store is shown and the presets still render', async () => {
  const { lines, requests } = await renderPanel(makePayload([DAMAGE]))
  assert.equal(requests[0].url, '/__dsh-agent-presets/state')
  assert.equal(lines.includes('已损坏'), true, 'the damage message is visible: ' + lines)
  assert.equal(lines.includes('不会覆盖损坏的文件'), true)
  assert.equal(lines.includes('alpha'), true, 'the panel keeps rendering the preset list')
})

test('A08 panel: no storage error banner when the host reports no errors', async () => {
  const { lines } = await renderPanel(makePayload([]))
  assert.equal(lines.includes('已损坏'), false, lines)
  assert.equal(lines.includes('alpha'), true, lines)
})
