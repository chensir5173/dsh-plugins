// Real two-page concurrency harness for the dsh-notify-hub client.
//
// Each page materializes its OWN copy of src/client.js with its own React
// shim, so the two pages share nothing but the store (settings state + fetch
// stub). It reproduces the rework wave 2 defects: stale list writes, stale
// env replace, stale quick toggles, and a refresh while a draft is dirty.
//
// Run: node dsh-plugin-manager/src/features/dsh-notify-hub/test/client-concurrency.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createConfigStore } from '../../../config-store.js'
import * as sensitive from '../src/sensitive.js'
import * as notifyHost from '../src/index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const source = fs.readFileSync(path.join(here, '..', 'src', 'client.js'), 'utf8')
const PKG_ID = 'dsh-notify-hub'
const API = '/__notify-hub'

// --- shared store ------------------------------------------------------------

function baseRule() {
  return {
    id: 'rule-a',
    name: 'old-rule',
    enabled: true,
    channel: 'script',
    command: '/tmp/notify.sh',
    args: [],
    interpreter: '',
    cwd: '',
    triggers: { turnEnd: true, approval: true, question: false },
    precondition: 'page-closed',
    debounceMs: 3000,
    timeoutMs: 30000,
    shell: false,
    env: {},
  }
}

const clone = (v) => JSON.parse(JSON.stringify(v))
const state = { value: null, calls: [], revision: 'rev0', seq: 0 }

function resetStore() {
  state.value = { enabled: true, seeded: true, env: {}, rules: [baseRule()] }
  state.calls.length = 0
  state.revision = 'rev0'
  state.seq = 0
}

function bumpRevision() {
  state.seq += 1
  state.revision = 'rev' + state.seq
  return state.revision
}

function conflict() {
  return { ok: false, error: { code: 'revision-conflict', message: '设置已被其他窗口保存' } }
}

const settingsStub = {
  async describe() {
    throw new Error('concurrency test forbids reading settings via describe (must use /status)')
  },
  async update(ns, patch, revision) {
    state.calls.push({ verb: 'update', ns, patch: clone(patch), revision })
    if (revision !== state.revision) return conflict()
    state.value = Object.assign({}, state.value, clone(patch))
    return { ok: true, value: { revision: bumpRevision() } }
  },
  async replace(ns, section, revision) {
    state.calls.push({ verb: 'replace', ns, section: clone(section), revision })
    if (revision !== state.revision) return conflict()
    state.value = clone(section)
    return { ok: true, value: { revision: bumpRevision() } }
  },
}

function statusPayload() {
  const cfg = state.value
  return {
    plugin: PKG_ID,
    pluginDir: '/repo/dsh-notify-hub',
    platform: 'win32',
    settings: { ready: true, error: null, namespace: 'notify-hub' },
    revision: state.revision,
    config: {
      enabled: cfg.enabled,
      seeded: cfg.seeded,
      env: clone(cfg.env || {}),
      rules: clone(cfg.rules).map((rule) => {
        if (rule.channel === 'email' && rule.email) {
          rule.email.passConfigured = Boolean(rule.email.pass)
          rule.email.pass = ''
        }
        return rule
      }),
      count: cfg.rules.length,
      unmigratedSecrets: false,
    },
    sampleRule: Object.assign(baseRule(), { id: 'sample-notify', enabled: false, command: '/repo/sample.sh' }),
    presence: { state: 'closed', lastSeenAt: null, visible: false, focused: false },
    presenceIntervalMs: 5000,
    runtime: {},
    history: { count: 0, limit: 200, file: '/tmp/notify-hub-history.json' },
    defaults: { debounceMs: 3000, timeoutMs: 30000, failureLimit: 3 },
    lastError: null,
    diag: {},
  }
}

const fetchCalls = []
const json = (status, body) => ({ ok: status < 400, status, json: async () => body })

async function sharedFetch(url, opts) {
  fetchCalls.push({ url, method: (opts && opts.method) || 'GET', body: opts && opts.body })
  if (url === API + '/status') return json(200, { ok: true, data: statusPayload() })
  if (url === API + '/history') {
    return json(200, { ok: true, data: { entries: [], runtime: {}, limit: 200, file: '/tmp/notify-hub-history.json' } })
  }
  if (url === API + '/presence' || url === API + '/reset-rule') return json(200, { ok: true, data: {} })
  if (url === API + '/test-run' || url === API + '/test-email') {
    return json(200, {
      ok: true,
      data: {
        entry: {
          id: 'e-test', ruleId: 'rule-a', ruleName: 'old-rule', status: 'ok', exitCode: 0,
          durationMs: 3, trigger: 'turn-end', detail: 'completed', test: true, stdout: '', stderr: '', error: null,
        },
        context: { sample: false, sessionId: 'session-1', sessionTitle: 'task', cwd: '/proj/app' },
      },
    })
  }
  return json(404, { ok: false, error: 'not found' })
}

// --- per-page React shim + materialization ----------------------------------

function sameDeps(a, b) {
  if (a === b) return true
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

function makeReact() {
  let slots = []
  let index = 0
  const React = {
    createElement: (type, props, ...children) => ({
      __element: true,
      type,
      props: Object.assign({}, props || {}, { children: children.length === 1 ? children[0] : children }),
    }),
    Fragment: Symbol('Fragment'),
    useState(initial) {
      const i = index++
      if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
      const slot = slots[i]
      return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
    },
    useRef(initial) {
      const i = index++
      if (!(i in slots)) slots[i] = { current: initial }
      return slots[i]
    },
    useEffect(effect, deps) {
      const i = index++
      if (!(i in slots)) slots[i] = { init: false, deps: undefined, cleanup: undefined }
      const slot = slots[i]
      if (!slot.init || !sameDeps(slot.deps, deps)) {
        if (typeof slot.cleanup === 'function') { try { slot.cleanup() } catch { /* noop */ } }
        slot.cleanup = effect()
        slot.deps = deps
        slot.init = true
      }
    },
    useCallback(fn, deps) {
      const i = index++
      if (!(i in slots)) slots[i] = { fn, deps }
      const slot = slots[i]
      if (!sameDeps(slot.deps, deps)) { slot.fn = fn; slot.deps = deps }
      return slot.fn
    },
  }
  return { React, begin() { index = 0 }, fresh() { slots = []; index = 0 } }
}

const flush = () => new Promise((resolve) => setImmediate(resolve))
const settle = async (times = 6) => { for (let i = 0; i < times; i += 1) await flush() }

function createPage(options = {}) {
  const pageSettings = options.settings || settingsStub
  const pageFetch = options.fetch || sharedFetch
  const shim = makeReact()
  const requireStub = (specifier) => {
    if (specifier === 'react') return shim.React
    throw new Error('unexpected require(' + specifier + ')')
  }
  const factories = new Map()
  const win = {
    __DSH_TEST__: false,
    location: { reload() { throw new Error('must not reload') } },
    addEventListener() {},
    removeEventListener() {},
  }
  win.__ModuleLoader__ = { load: ({ id, factory }) => factories.set(id, factory) }
  const doc = { visibilityState: 'visible', hasFocus: () => true, addEventListener() {}, removeEventListener() {} }
  new Function('window', 'navigator', 'document', 'fetch', source)(
    win, { languages: ['zh-CN'], language: 'zh-CN' }, doc, pageFetch,
  )
  const api = factories.get(PKG_ID)(requireStub)
  let section = null
  const ctx = {
    slots: {
      inject: (name, cb) => { cb() },
      register: (opts, comp) => { section = comp },
    },
    get: (key) => (key === 'remote.settings' ? pageSettings : null),
    // no heartbeat in this harness: never invoke the effect
    effect: () => undefined,
  }
  api.apply(ctx)
  assert.equal(typeof section, 'function', 'section registered')
  return {
    async render() { shim.begin(); const tree = section(); await settle(12); return tree },
    shim,
    section,
  }
}

// --- DOM-ish helpers ---------------------------------------------------------

function walk(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) { for (const child of node) walk(child, pred, out); return out }
  if (node.__element) {
    if (pred(node)) out.push(node)
    const ch = node.props && node.props.children
    if (Array.isArray(ch)) for (const c of ch) walk(c, pred, out)
    else if (ch && typeof ch === 'object') walk(ch, pred, out)
  }
  return out
}
const byType = (tree, type) => walk(tree, (n) => n.type === type)
function textOf(node) {
  const parts = []
  const collect = (n) => {
    if (Array.isArray(n)) { n.forEach(collect); return }
    if (typeof n === 'string' || typeof n === 'number') { parts.push(String(n)); return }
    if (n && n.__element) {
      const ch = n.props && n.props.children
      if (Array.isArray(ch)) ch.forEach(collect)
      else if (ch !== undefined && ch !== null) collect(ch)
    }
  }
  collect(node)
  return parts.join('')
}
const buttonExact = (tree, text) => byType(tree, 'button').find((b) => textOf(b).trim() === text)
const buttonByText = (tree, text) => byType(tree, 'button').find((b) => textOf(b).includes(text))
function fieldControl(tree, labelText, type = 'input') {
  for (const div of byType(tree, 'div')) {
    const kids = [].concat(div.props.children || [])
    const labelled = kids.some((k) => k && k.type === 'label' && textOf(k).trim() === labelText)
    if (!labelled) continue
    const ctrl = kids.find((k) => k && k.type === type)
    if (ctrl) return ctrl
  }
  return null
}
const envCell = (tree, scope, kind, row) => byType(tree, 'input')
  .find((i) => i.props['data-env'] === kind && i.props['data-env-scope'] === scope && i.props['data-row'] === row)

/** Click by label on the given page and re-render it. */
async function click(page, text, exact = true) {
  let tree = await page.render()
  const btn = exact ? buttonExact(tree, text) : buttonByText(tree, text)
  assert.ok(btn, 'button not found: ' + text)
  await btn.props.onClick()
  // settle pending promises, then render the resulting state
  await settle(8)
  return page.render()
}

/** Whole document text of a page (for assertions on notices). */
function allText(tree) {
  return walk(tree, () => true).map((n) => textOf(n)).join('\n')
}

/** Name input inside the open draft editor. */
async function draftNameInput(page) {
  const tree = await page.render()
  const ctrl = fieldControl(tree, '名称')
  assert.ok(ctrl, 'draft name input present')
  return { tree, ctrl }
}

async function typeDraftName(page, value) {
  const { ctrl } = await draftNameInput(page)
  ctrl.props.onChange({ target: { value } })
  await settle(1)
  return page.render()
}

function ruleNameFromServer() {
  return state.value.rules[0].name
}

// --- tests -------------------------------------------------------------------

const results = []
async function test(name, fn) {
  resetStore()
  fetchCalls.length = 0
  try {
    await fn()
    results.push([name, null])
    console.log('ok - ' + name)
  } catch (err) {
    results.push([name, err])
    console.log('FAIL - ' + name + '\n  ' + (err && err.stack ? err.stack : err))
  }
}

await test('two pages click /status only; never describe', async () => {
  const a = createPage()
  const b = createPage()
  await a.render(); await b.render()
  const ta = await a.render()
  const tb = await b.render()
  assert.ok(textOf(ta).includes('old-rule'))
  assert.ok(textOf(tb).includes('old-rule'))
  assert.ok(fetchCalls.filter((c) => c.url === API + '/status').length >= 2)
})

await test('rule draft: A saves rev0->rev1, B stale save conflicts and keeps draft', async () => {
  const a = createPage()
  const b = createPage()
  await a.render()
  await b.render()

  // Both open the editor at rev0 while the rule is still "old-rule".
  let ta = await click(a, '编辑')
  let tb = await click(b, '编辑')
  assert.equal(fieldControl(ta, '名称').props.value, 'old-rule')
  assert.equal(fieldControl(tb, '名称').props.value, 'old-rule')

  // A renames and saves: rev0 -> rev1.
  ta = await typeDraftName(a, 'from-A')
  ta = await click(a, '保存')
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0].revision, 'rev0')
  assert.equal(state.calls[0].verb, 'update')
  assert.equal(ruleNameFromServer(), 'from-A')
  assert.equal(state.revision, 'rev1')
  assert.ok(!fieldControl(ta, '名称'), 'A editor closed after save')

  // B renames (still based on rev0) and saves.
  tb = await typeDraftName(b, 'from-B')
  assert.equal(fieldControl(tb, '名称').props.value, 'from-B')
  tb = await click(b, '保存')
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].revision, 'rev0', 'stale page must write with the base revision it edited from')
  assert.equal(ruleNameFromServer(), 'from-A', 'B must not overwrite A update')
  assert.equal(state.revision, 'rev1')
  assert.ok(fieldControl(tb, '名称'), 'B draft editor stays open after conflict')
  assert.equal(fieldControl(tb, '名称').props.value, 'from-B', 'B draft value is preserved')
  const txt = allText(tb)
  assert.ok(txt.includes('本次未写入'), 'notice explains nothing was written')
  assert.ok(txt.includes('其他窗口') || txt.includes('revision-conflict'), 'notice mentions the other window / revision-conflict')
  assert.ok(txt.includes('已保留'), 'notice mentions draft preserved')
})

await test('rule draft: refresh while dirty does not adopt; cancel adopts; retry saves', async () => {
  const a = createPage()
  const b = createPage()
  await a.render()
  await b.render()
  await click(a, '编辑')
  await click(b, '编辑')
  await typeDraftName(a, 'from-A')
  await click(a, '保存')
  await typeDraftName(b, 'from-B')
  // B's first save conflicts (rev0 vs rev1).
  let tb = await click(b, '保存')
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].revision, 'rev0')

  // B triggers a refresh while the draft is still dirty (test run calls loadStatus).
  const statusBefore = fetchCalls.filter((c) => c.url === API + '/status').length
  tb = await click(b, '试跑')
  assert.ok(fetchCalls.filter((c) => c.url === API + '/status').length > statusBefore, 'test run refreshed /status')
  assert.ok(allText(tb).includes('from-A'), 'latest list is visible')
  assert.equal(fieldControl(tb, '名称').props.value, 'from-B', 'dirty draft survives the refresh')

  // Saving again must NOT silently adopt rev1 fetched by the refresh: it still conflicts.
  tb = await click(b, '保存')
  assert.equal(state.calls.length, 3)
  assert.equal(state.calls[2].revision, 'rev0', 'refresh while dirty must not rebase the draft')
  assert.equal(ruleNameFromServer(), 'from-A')
  assert.ok(fieldControl(tb, '名称'), 'draft still open')

  // Cancel adopts the latest (rev1), then a fresh edit saves cleanly with rev1.
  tb = await click(b, '取消')
  assert.ok(!fieldControl(tb, '名称'), 'draft closed after cancel')
  tb = await click(b, '编辑')
  assert.equal(fieldControl(tb, '名称').props.value, 'from-A', 'new edit starts from the refreshed server value')
  await typeDraftName(b, 'from-B2')
  tb = await click(b, '保存')
  assert.equal(state.calls.length, 4)
  assert.equal(state.calls[3].revision, 'rev1', 'after cancel the edit baseline adopts rev1')
  assert.equal(ruleNameFromServer(), 'from-B2')
  assert.equal(state.revision, 'rev2')
})

await test('env: stale page replace conflicts, rows kept, server keeps A value', async () => {
  state.value.env = { API_KEY: 'credential:NOTIFY_HUB_API_KEY' }
  const a = createPage()
  const b = createPage()
  await a.render(); await b.render()
  let ta = await a.render()
  let tb = await b.render()
  assert.equal(envCell(ta, 'global', 'value', 0).props.value, 'credential:NOTIFY_HUB_API_KEY')
  assert.equal(envCell(tb, 'global', 'value', 0).props.value, 'credential:NOTIFY_HUB_API_KEY')

  // A replaces the value and saves env (rev0 -> rev1).
  envCell(ta, 'global', 'value', 0).props.onChange({ target: { value: 'credential:NOTIFY_HUB_API_KEY_A' } })
  await settle(1)
  ta = await click(a, '保存环境变量')
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0].verb, 'replace')
  assert.equal(state.calls[0].revision, 'rev0')
  assert.equal(state.calls[0].section.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_A')
  assert.equal(state.value.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_A')
  assert.equal(state.revision, 'rev1')

  // B edits its stale row, then triggers a refresh while env rows are dirty.
  envCell(tb, 'global', 'value', 0).props.onChange({ target: { value: 'credential:NOTIFY_HUB_API_KEY_B' } })
  await settle(1)
  const statusBefore = fetchCalls.filter((c) => c.url === API + '/status').length
  tb = await click(b, '试跑')
  assert.ok(fetchCalls.filter((c) => c.url === API + '/status').length > statusBefore, 'test run refreshed /status')
  assert.equal(envCell(tb, 'global', 'value', 0).props.value, 'credential:NOTIFY_HUB_API_KEY_B', 'dirty env rows survive refresh')
  assert.equal(state.calls.length, 1, 'test run must not write settings')

  // B saves env with the old baseline: conflict, no overwrite, rows kept.
  tb = await click(b, '保存环境变量')
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].verb, 'replace')
  assert.equal(state.calls[1].revision, 'rev0', 'env replace must use the frozen env baseline revision')
  assert.equal(state.value.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_A', 'A env value must survive B conflict')
  assert.equal(state.revision, 'rev1')
  assert.equal(envCell(tb, 'global', 'value', 0).props.value, 'credential:NOTIFY_HUB_API_KEY_B', 'B env rows preserved after conflict')
  const txt = allText(tb)
  assert.ok(txt.includes('本次未写入'), 'env conflict notice explains nothing written')
  assert.ok(txt.includes('其他窗口') || txt.includes('revision-conflict'), 'env conflict notice names the conflict')
})

await test('quick master toggle: stale baseline conflicts; clean refresh adopts; retry succeeds', async () => {
  const a = createPage()
  const b = createPage()
  await a.render()
  await b.render()

  // A turns the master switch off: rev0 -> rev1.
  await click(a, '总开关', false)
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0].verb, 'update')
  assert.equal(state.calls[0].revision, 'rev0')
  assert.equal(state.calls[0].patch.enabled, false)
  assert.equal(state.value.enabled, false)
  assert.equal(state.revision, 'rev1')

  // B still shows the old state; toggling with the stale baseline must conflict.
  let tb = await click(b, '总开关', false)
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].revision, 'rev0', 'quick toggle must use its own baseline, not refetch revision')
  assert.equal(state.value.enabled, false, 'B must not overwrite A')
  assert.equal(state.revision, 'rev1')
  assert.ok(allText(tb).includes('本次未写入'), 'B shows conflict notice')

  // B is clean (no dirty draft/env): a refresh adopts the latest baseline.
  tb = await click(b, '试跑')
  tb = await click(b, '总开关', false)
  assert.equal(state.calls.length, 3)
  assert.equal(state.calls[2].revision, 'rev1', 'clean refresh adopts rev1')
  assert.equal(state.calls[2].patch.enabled, true, 'toggling the refreshed state turns it back on')
  assert.equal(state.value.enabled, true)
  assert.equal(state.revision, 'rev2')
})

await test('quick rule toggle: stale baseline conflicts, server keeps A change', async () => {
  const a = createPage()
  const b = createPage()
  await a.render()
  await b.render()

  // A disables rule-a via the quick toggle: rev0 -> rev1.
  await click(a, '停用')
  assert.equal(state.calls.length, 1)
  assert.equal(state.calls[0].revision, 'rev0')
  assert.equal(state.calls[0].patch.rules[0].enabled, false)
  assert.equal(state.value.rules[0].enabled, false)
  assert.equal(state.revision, 'rev1')

  // B's stale quick toggle writes with rev0 -> conflict, server keeps disabled.
  let tb = await click(b, '停用')
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].revision, 'rev0', 'rule toggle must use the list baseline revision')
  assert.equal(state.calls[1].patch.rules.find((r) => r.id === 'rule-a').enabled, false)
  assert.equal(state.value.rules[0].enabled, false, 'A rule toggle must survive B conflict')
  assert.equal(state.revision, 'rev1')
  assert.ok(allText(tb).includes('本次未写入'), 'rule toggle conflict notice shown')
})

await test('remove rule: stale baseline conflicts, server keeps the rule', async () => {
  const a = createPage()
  const b = createPage()
  await a.render()
  await b.render()
  await click(a, '停用')
  assert.equal(state.calls.length, 1)
  // B removes rule-a using its stale list: must conflict and not delete A's rule.
  let tb = await click(b, '删除')
  assert.equal(state.calls.length, 2)
  assert.equal(state.calls[1].revision, 'rev0', 'remove must use the list baseline revision')
  assert.equal(state.value.rules.length, 1, 'rule survives B stale delete')
  assert.equal(state.value.rules[0].enabled, false, 'A rule change survives')
  assert.equal(state.revision, 'rev1')
  assert.ok(allText(tb).includes('本次未写入'), 'remove conflict notice shown')
})

// --- real config-store integration (A06 rework 3) ----------------------------
//
// The concurrency tests above use an in-memory settings stub. The real DSH
// config-store validates every write against the notify-hub schema, which has
// no `rules[].email.passConfigured` field: that flag is a display-only view
// field returned by /status. These cases drive the real client against the real
// store (and the real host /status) so the submission boundary is proven, not
// just the store's own validation.

const MAIL_PASS_REF = 'credential:NOTIFY_HUB_MAIL_PASS'

function realMailRule(overrides = {}) {
  return Object.assign({
    id: 'mail-rule',
    name: 'mail-rule',
    enabled: true,
    channel: 'email',
    email: {
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      starttls: true,
      user: 'sender@example.test',
      pass: MAIL_PASS_REF,
      passEnv: '',
      from: 'sender@example.test',
      to: 'receiver@example.test',
      subject: 'DSH {reason}',
      body: '{title}',
      allowInsecureTls: false,
    },
    command: '',
    args: [],
    interpreter: '',
    cwd: '',
    triggers: { turnEnd: true, approval: true, question: false },
    precondition: 'any',
    debounceMs: 3000,
    timeoutMs: 30000,
    shell: false,
    env: {},
  }, overrides)
}

function taskTmpRoot() {
  const root = process.env.TMP || process.env.TEMP || process.env.TMPDIR
  assert.ok(root && fs.existsSync(root), 'TMP/TEMP/TMPDIR must point to the isolated task temp dir')
  return root
}

function realBridge(store, log, opts = {}) {
  const call = async (verb, ns, payload, revision) => {
    log.push({ verb, ns, payload: clone(payload), revision })
    try {
      const r = verb === 'update'
        ? await store.update(ns, clone(payload), { expectedRevision: revision })
        : await store.replace(ns, clone(payload), { expectedRevision: revision })
      return { ok: true, value: { revision: r.revision } }
    } catch (e) {
      return { ok: false, error: { code: e.code || 'write-error', message: e.message || String(e) } }
    }
  }
  const bridge = {
    async update(ns, patch, revision) { return call('update', ns, patch, revision) },
    async describe() { throw new Error('client must read /status, not describe') },
  }
  if (opts.noReplace !== true) {
    bridge.replace = async (ns, section, revision) => call('replace', ns, section, revision)
  }
  return bridge
}

function mountRealHost(store) {
  let handler = null
  const ctx = {
    get(name) {
      if (name === 'webServer') return { register(reg) { handler = reg.handler; return () => {} } }
      return undefined
    },
    inject() {},
    on() {},
    effect(fn) { fn() },
    slots: { inject() {}, register() {} },
  }
  notifyHost.apply(ctx, store.read('notify-hub').settings, { store })
  assert.equal(typeof handler, 'function', 'real host registered its HTTP handler')
  return handler
}

function callHost(handler, method, url, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body)
    let status = 200
    const req = {
      method,
      url,
      headers: {},
      on(ev, cb) {
        if (ev === 'data' && payload) process.nextTick(() => cb(payload))
        if (ev === 'end') process.nextTick(() => cb())
        return req
      },
      destroy() {},
    }
    const res = {
      writeHead(s) { status = s },
      setHeader() {},
      end(text) {
        try { resolve({ status, body: JSON.parse(String(text || '{}')) }) } catch (e) { reject(e) }
      },
    }
    Promise.resolve(handler(req, res)).catch(reject)
  })
}

function makeRealFetch(handler, log) {
  return async function realFetch(url, opts = {}) {
    log.push({ url, method: opts.method || 'GET' })
    if (url === API + '/status') {
      const r = await callHost(handler, 'GET', '/__notify-hub/status')
      return json(r.status, r.body)
    }
    if (url === API + '/history') {
      return json(200, { ok: true, data: { entries: [], runtime: {}, limit: 200, file: '/tmp/notify-hub-history.json' } })
    }
    if (url === API + '/presence' || url === API + '/reset-rule') return json(200, { ok: true, data: {} })
    if (url === API + '/test-run' || url === API + '/test-email') {
      return json(200, {
        ok: true,
        data: {
          entry: {
            id: 'e-test', ruleId: 'mail-rule', ruleName: 'mail-rule', status: 'ok', exitCode: null,
            durationMs: 1, trigger: 'turn-end', detail: 'completed', test: true, stdout: '', stderr: '', error: null, note: null,
          },
          context: { sample: false, sessionId: 'session-1', sessionTitle: 'task', cwd: '/proj/app' },
        },
      })
    }
    return json(404, { ok: false, error: 'not found' })
  }
}

/**
 * Run fn against a fresh real config store inside the isolated task temp dir,
 * with the real host /status handler and the real store behind the bridge.
 */
async function withRealStore(fn, opts = {}) {
  const profileDir = fs.mkdtempSync(path.join(taskTmpRoot(), 'a06-r3-store-'))
  try {
    const store = createConfigStore({ profileDir, sensitive: { 'notify-hub': sensitive.createNotifySensitiveHandler() } })
    const bridgeLog = []
    const fetchLog = []
    const bridge = realBridge(store, bridgeLog, opts)
    const handler = mountRealHost(store)
    await fn({ store, bridge, bridgeLog, fetchLog, handler })
  } finally {
    fs.rmSync(profileDir, { recursive: true, force: true })
  }
}

function makeRealPage(env) {
  return createPage({ settings: env.bridge, fetch: makeRealFetch(env.handler, env.fetchLog) })
}

function emailFlagsInPayload(value) {
  const found = []
  const visit = (node, at) => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) { node.forEach((item, i) => visit(item, at + '[' + i + ']')); return }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'passConfigured') found.push(at + '.' + key)
      else visit(child, at + '.' + key)
    }
  }
  visit(value, '$')
  return found
}

await test('real store: first-load seed of the disabled sample rule persists', async () => {
  await withRealStore(async (env) => {
    const page = makeRealPage(env)
    await page.render()
    const tree = await page.render()
    const cur = env.store.read('notify-hub')
    assert.equal(cur.stored.seeded, true, 'seed write reached the real store')
    assert.equal(cur.stored.rules.length, 1, 'sample rule stored')
    assert.equal(cur.stored.rules[0].enabled, false, 'sample rule is disabled')
    assert.deepEqual(env.bridgeLog.map((c) => c.verb), ['update'])
    assert.equal(env.bridgeLog[0].revision, 'empty', 'first write uses the empty-revision snapshot')
    assert.deepEqual(emailFlagsInPayload(env.bridgeLog[0].payload), [], 'no display-only passConfigured in the seed patch')
    const txt = allText(tree)
    assert.ok(txt.includes(cur.stored.rules[0].name), 'seeded rule is displayed')
    assert.ok(txt.includes('首次使用已预置'), 'seed success notice shown')
    assert.ok(!txt.includes('invalid-settings'), 'no schema rejection notice')
  })
})

await test('real store: seed with an existing email rule keeps the pass reference', async () => {
  await withRealStore(async (env) => {
    const first = env.store.read('notify-hub')
    await env.store.update('notify-hub', { enabled: true, seeded: false, rules: [realMailRule()] }, { expectedRevision: first.revision })
    // re-mount the host on the now non-empty store
    const handler = mountRealHost(env.store)
    env.handler = handler
    const page = makeRealPage(env)
    await page.render()
    const tree = await page.render()
    const cur = env.store.read('notify-hub')
    assert.equal(cur.stored.seeded, true, 'seed flag persisted')
    assert.equal(cur.stored.rules[0].id, 'mail-rule')
    assert.equal(cur.stored.rules[0].email.pass, MAIL_PASS_REF, 'pass reference is not cleared by the seed rewrite')
    assert.deepEqual(emailFlagsInPayload(env.bridgeLog), [], 'existing view rules were stripped of passConfigured before update')
    assert.ok(allText(tree).includes('首次使用已预置'), 'seed notice shown')
  })
})

await test('real store: editing a script rule draft saves and keeps env references', async () => {
  await withRealStore(async (env) => {
    const first = env.store.read('notify-hub')
    const seeded = await env.store.update('notify-hub', {
      enabled: true,
      seeded: true,
      env: { API_KEY: 'credential:NOTIFY_HUB_API_KEY' },
      rules: [baseRule()],
    }, { expectedRevision: first.revision })
    const handler = mountRealHost(env.store)
    env.handler = handler
    const page = makeRealPage(env)
    let tree = await page.render()
    tree = await page.render()
    tree = await click(page, '编辑')
    assert.equal(fieldControl(tree, '名称').props.value, 'old-rule')
    await typeDraftName(page, 'renamed-real')
    tree = await click(page, '保存')
    const cur = env.store.read('notify-hub')
    assert.equal(cur.stored.rules[0].name, 'renamed-real', 'edit saved through the real store')
    assert.equal(cur.stored.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY', 'global env reference untouched')
    assert.equal(env.bridgeLog.length, 1)
    assert.equal(env.bridgeLog[0].revision, seeded.revision, 'write carried the loaded revision')
    assert.deepEqual(emailFlagsInPayload(env.bridgeLog[0].payload), [], 'draft save patch has no passConfigured')
    assert.ok(!allText(tree).includes('invalid-settings'), 'no schema rejection on draft save')
    assert.ok(!allText(tree).includes('本次未写入'), 'save did not fail')
  })
})

await test('real store: email rule edit, toggle, delete and env replace keep the pass reference', async () => {
  await withRealStore(async (env) => {
    const first = env.store.read('notify-hub')
    await env.store.update('notify-hub', {
      enabled: true,
      seeded: true,
      env: { API_KEY: 'credential:NOTIFY_HUB_API_KEY' },
      rules: [realMailRule()],
    }, { expectedRevision: first.revision })
    const handler = mountRealHost(env.store)
    env.handler = handler
    const page = makeRealPage(env)
    let tree = await page.render()
    tree = await page.render()
    assert.ok(textOf(tree).includes('mail-rule'))

    // display-only state is still visible: the pass field shows its configured placeholder
    tree = await click(page, '编辑')
    const flagPlaceholder = byType(tree, 'input').find((i) => i.props.placeholder === '已配置（不回显）')
    assert.ok(flagPlaceholder, 'email editor still renders the configured-pass placeholder from passConfigured')
    await typeDraftName(page, 'mail-renamed')
    tree = await click(page, '保存')
    let cur = env.store.read('notify-hub')
    assert.equal(cur.stored.rules[0].name, 'mail-renamed')
    assert.equal(cur.stored.rules[0].email.pass, MAIL_PASS_REF, 'pass reference kept after email edit')
    assert.equal(env.bridgeLog[0].verb, 'update')
    assert.deepEqual(emailFlagsInPayload(env.bridgeLog[0].payload), [], 'email edit patch has no passConfigured')

    // quick rule toggle (view rules carry passConfigured=true for this email rule)
    tree = await click(page, '停用')
    cur = env.store.read('notify-hub')
    assert.equal(cur.stored.rules[0].enabled, false, 'rule toggle persisted through the real store')
    assert.equal(cur.stored.rules[0].email.pass, MAIL_PASS_REF, 'pass reference kept after toggle')
    assert.equal(env.bridgeLog[1].verb, 'update')
    assert.equal(env.bridgeLog[1].payload.rules[0].enabled, false)
    assert.deepEqual(emailFlagsInPayload(env.bridgeLog[1].payload), [], 'toggle patch has no passConfigured')
    assert.ok(textOf(tree).includes('启用'), 'rule shown as disabled after toggle')

    // env replace sends the whole section, including the email rule, to settings.replace
    tree = await page.render()
    envCell(tree, 'global', 'value', 0).props.onChange({ target: { value: 'credential:NOTIFY_HUB_API_KEY_NEXT' } })
    await settle(1)
    tree = await click(page, '保存环境变量')
    cur = env.store.read('notify-hub')
    assert.equal(cur.stored.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_NEXT', 'env replace persisted')
    assert.equal(cur.stored.rules[0].email.pass, MAIL_PASS_REF, 'pass reference kept after env replace')
    const replaceCall = env.bridgeLog[2]
    assert.equal(replaceCall.verb, 'replace')
    assert.equal(replaceCall.payload.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_NEXT')
    assert.deepEqual(emailFlagsInPayload(replaceCall.payload), [], 'replace section has no passConfigured')
    assert.ok(!allText(tree).includes('本次未写入'), 'env replace did not fail')

    // delete the rule: the update patch carries the remaining (empty) list without view fields
    tree = await click(page, '删除')
    cur = env.store.read('notify-hub')
    assert.equal((cur.stored.rules || []).length, 0, 'rule deleted in the real store')
    assert.equal(cur.stored.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_NEXT', 'env reference kept after delete')
    assert.equal(env.bridgeLog[3].verb, 'update')
    assert.deepEqual(emailFlagsInPayload(env.bridgeLog[3].payload), [], 'delete patch has no passConfigured')
    assert.ok(!allText(tree).includes('本次未写入'), 'delete did not fail')
  })
})

await test('real store: settings.update fallback for env replace strips view fields and keeps credentials', async () => {
  await withRealStore(async (env) => {
    const first = env.store.read('notify-hub')
    await env.store.update('notify-hub', {
      enabled: true,
      seeded: true,
      env: { API_KEY: 'credential:NOTIFY_HUB_API_KEY' },
      rules: [realMailRule()],
    }, { expectedRevision: first.revision })
    const handler = mountRealHost(env.store)
    env.handler = handler
    assert.equal(typeof env.bridge.replace, 'undefined', 'fallback bridge has no replace verb')
    const page = makeRealPage(env)
    let tree = await page.render()
    tree = await page.render()
    envCell(tree, 'global', 'value', 0).props.onChange({ target: { value: 'credential:NOTIFY_HUB_API_KEY_FALLBACK' } })
    await settle(1)
    tree = await click(page, '保存环境变量')
    const cur = env.store.read('notify-hub')
    assert.equal(env.bridgeLog.length, 1, 'fallback performed one write')
    const call = env.bridgeLog[0]
    assert.equal(call.verb, 'update', 'fallback used settings.update')
    assert.equal(call.payload.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_FALLBACK')
    assert.deepEqual(emailFlagsInPayload(call.payload), [], 'fallback update section has no passConfigured')
    assert.equal(cur.stored.env.API_KEY, 'credential:NOTIFY_HUB_API_KEY_FALLBACK', 'fallback persisted the env change')
    assert.equal(cur.stored.rules[0].email.pass, MAIL_PASS_REF, 'fallback did not clear the stored pass reference')
    const txt = allText(tree)
    assert.ok(txt.includes('环境变量已保存'), 'saved notice shown')
    assert.ok(txt.includes('没有 replace 接口'), 'degraded fallback warning shown')
    assert.ok(!txt.includes('invalid-settings'), 'fallback write was not rejected by the schema')
  }, { noReplace: true })
})

await test('real store: two pages edit the same email rule; stale save conflicts, A update survives', async () => {
  await withRealStore(async (env) => {
    const first = env.store.read('notify-hub')
    await env.store.update('notify-hub', {
      enabled: true,
      seeded: true,
      rules: [realMailRule()],
    }, { expectedRevision: first.revision })
    const handler = mountRealHost(env.store)
    env.handler = handler
    const a = makeRealPage(env)
    const b = makeRealPage(env)
    await a.render()
    await b.render()
    await click(a, '编辑')
    await click(b, '编辑')
    await typeDraftName(a, 'from-A')
    await typeDraftName(b, 'from-B')
    let ta = await click(a, '保存')
    assert.equal(env.bridgeLog.length, 1)
    assert.equal(env.bridgeLog[0].verb, 'update')
    assert.ok(!allText(ta).includes('invalid-settings'), 'A save is accepted by the real store')
    let tb = await click(b, '保存')
    const cur = env.store.read('notify-hub')
    assert.equal(cur.stored.rules[0].name, 'from-A', 'A update survives B stale save')
    assert.equal(cur.stored.rules[0].email.pass, MAIL_PASS_REF, 'pass reference survives the conflict')
    assert.equal(env.bridgeLog.length, 2)
    assert.equal(env.bridgeLog[1].revision, env.bridgeLog[0].revision, 'B wrote with its stale baseline revision')
    const txtB = allText(tb)
    assert.ok(txtB.includes('本次未写入') || txtB.includes('revision-conflict'), 'B sees a revision conflict, not a schema error')
    assert.ok(!txtB.includes('invalid-settings'), 'B was rejected for the stale revision')
    assert.equal(fieldControl(tb, '名称').props.value, 'from-B', 'B draft kept')
  })
})

// --- summary -----------------------------------------------------------------

const failed = results.filter(([, err]) => err)
console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed')
if (failed.length > 0) process.exit(1)
