// A10 — 额度守护客户端（设置页 / 侧栏 / 输入框 / 提醒弹窗）正式回归。
// 真实客户端源码 + 真实 A09 HTTP handler（createHttpHandler）+ 真实配置存储
// （createConfigStore）。仅伪造浏览器壳（React 运行时、window/fetch）与 A09 guard
// 的账单夹具；不访问网络、不读真实 profile/凭据，不使用私有平台名称。
// 每次运行在 A10/runs 下创建独立隔离目录，并把六个环境变量指到其中。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const featureRoot = path.resolve(here, '..')
const repoRoot = path.resolve(featureRoot, '..', '..', '..', '..')
const a10Root = path.join(repoRoot, '0-AI-WorkSpace', 'tests', 'quota-config', 'A10')
// Optional override so a rework round can keep its evidence isolated (default stays A10/runs).
const runsBase = process.env.DSH_A10_RUNS_DIR ? path.resolve(process.env.DSH_A10_RUNS_DIR) : path.join(a10Root, 'runs')
fs.mkdirSync(runsBase, { recursive: true })
const runRoot = fs.mkdtempSync(path.join(runsBase, 'run-'))
const homeDir = path.join(runRoot, 'home')
const tmpDir = path.join(runRoot, 'tmp')
fs.mkdirSync(homeDir, { recursive: true })
fs.mkdirSync(tmpDir, { recursive: true })
for (const key of ['HOME', 'USERPROFILE', 'DSH_HOME']) process.env[key] = homeDir
for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = tmpDir

const { createConfigStore } = await import('../../../config-store.js')
const { createHttpHandler } = await import('../src/index.js')
const {
  createQuotaGuard,
  createHttpHandler: createRealHttpHandler,
  PLUGIN_HEADER: HOST_PLUGIN_HEADER,
  PLUGIN_HEADER_VALUE: HOST_PLUGIN_HEADER_VALUE,
} = await import('../src/index.js')
const { bindingDigest } = await import('../src/sources.js')

const FEATURE_ID = 'ai-quota-guard'
const API = '/__dsh-ai-quota-guard'
const SETTINGS_API = '/__dsh-plugin-manager/feature-settings'
const PLUGIN_HEADER = 'x-dsh-plugin'
const PLUGIN_VALUE = 'dsh-ai-quota-guard'
const TODAY = '2026-03-18'
const PERIOD = '2026-03'
const NOW_MS = Date.parse('2026-03-18T04:00:00.000Z')
const clientPath = path.join(featureRoot, 'src', 'client.js')

assert(fs.existsSync(clientPath), 'A10 client source missing: ' + clientPath)
const clientSource = fs.readFileSync(clientPath, 'utf8')

// ------------------------------------------------------------------ fake React
function createReactRuntime() {
  let cur = null
  const sameDeps = (a, b) => a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const React = {
    Fragment: 'Fragment',
    useState(init) {
      const i = cur.index++
      const slots = cur.slots
      if (!(i in slots)) slots[i] = { v: typeof init === 'function' ? init() : init }
      const slot = slots[i]
      return [slot.v, (next) => { slot.v = typeof next === 'function' ? next(slot.v) : next }]
    },
    useRef(init) {
      const i = cur.index++
      const slots = cur.slots
      if (!(i in slots)) slots[i] = { current: init }
      return slots[i]
    },
    useEffect(fn, deps) {
      const i = cur.index++
      const slots = cur.slots
      const prev = slots[i]
      const nextDeps = deps === undefined ? null : Array.from(deps)
      const changed = !prev || nextDeps === null || prev.deps === null || !sameDeps(prev.deps, nextDeps)
      slots[i] = { deps: nextDeps, cleanup: prev ? prev.cleanup : undefined }
      if (changed) cur.pending.push({ i, fn })
    },
    useLayoutEffect(fn, deps) { return React.useEffect(fn, deps) },
    useCallback(fn, deps) {
      const i = cur.index++
      const slots = cur.slots
      const prev = slots[i]
      const nextDeps = deps === undefined ? null : Array.from(deps)
      if (prev && nextDeps !== null && prev.deps !== null && sameDeps(prev.deps, nextDeps)) return prev.fn
      slots[i] = { fn, deps: nextDeps }
      return fn
    },
    useMemo(create, deps) {
      const i = cur.index++
      const slots = cur.slots
      const prev = slots[i]
      const nextDeps = deps === undefined ? null : Array.from(deps)
      if (prev && nextDeps !== null && prev.deps !== null && sameDeps(prev.deps, nextDeps)) return prev.value
      const value = create()
      slots[i] = { value, deps: nextDeps }
      return value
    },
    createElement(type, props, ...children) {
      const p = Object.assign({}, props || {})
      if (children.length === 1) p.children = children[0]
      else if (children.length > 1) p.children = children
      return { type, props: p }
    },
  }
  function mount(component, name) {
    const inst = { name: name || (component && component.name) || 'Component', slots: [], index: 0, pending: [] }
    return {
      render(props) {
        cur = inst
        inst.index = 0
        inst.pending = []
        let tree
        try { tree = component(props || {}) } finally { cur = null }
        // React hook-order guard: a component must call the same number of hooks on every render.
        if (inst.lastHookCount !== undefined && inst.lastHookCount !== inst.index) {
          throw new Error('hooks order violation in ' + inst.name + ': rendered ' + inst.index + ' hooks, previous render had ' + inst.lastHookCount)
        }
        inst.lastHookCount = inst.index
        const pending = inst.pending
        inst.pending = []
        for (const e of pending) {
          if (e.fn) {
            const result = e.fn()
            if (typeof result === 'function') inst.slots[e.i].cleanup = result
          }
        }
        return tree
      },
      rerender(props) { return this.render(props) },
      unmount() {
        for (const slot of inst.slots) {
          if (slot && typeof slot.cleanup === 'function') { try { slot.cleanup() } catch { /* ignore */ } }
        }
      },
      slots: inst.slots,
    }
  }
  return { React, mount }
}
const ReactUI = createReactRuntime()
const fakeReact = ReactUI.React
function fakeRequire(name) {
  if (name === 'react') return fakeReact
  throw new Error('unexpected require ' + name)
}

// tree helpers
function walk(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (Array.isArray(node)) { for (const child of node) walk(child, out); return out }
  if (typeof node !== 'object') return out
  out.push(node)
  if (node.props && node.props.children !== undefined) walk(node.props.children, out)
  return out
}
function byAttr(tree, attr, val) {
  return walk(tree).filter((n) => n && n.props && (val === undefined ? attr in n.props : n.props[attr] === val))
}
function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') {
    // slot elements rendered inside another component carry a function in props.children
    if (node.props && typeof node.props.children === 'function') {
      try { return textOf(node.props.children(node.props)) } catch { return '' }
    }
    if (node.props) return textOf(node.props.children)
  }
  return ''
}
function oneByAttr(tree, attr, val) {
  const found = byAttr(tree, attr, val)
  if (found.length !== 1) throw new Error('expected one [' + attr + '=' + val + '] but found ' + found.length + ' in: ' + textOf(tree).slice(0, 300))
  return found[0]
}
const settle = (n = 40) => new Promise((resolve) => { let i = 0; const tick = () => { if (++i >= n) resolve(); else setImmediate(tick) }; setImmediate(tick) })
async function waitFor(cond, label = 'condition') {
  for (let i = 0; i < 500; i++) {
    if (cond()) return
    await settle(1)
  }
  throw new Error('timed out waiting for ' + label)
}
function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed')
}
function eq(actual, expected, message) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) throw new Error((message ? message + ': ' : '') + 'expected ' + e + ' but got ' + a)
}
// R8: temporary loss of trustworthy data keeps the already-known session-panel section
// reachable, but must never leave an old amount, progress bar, or source row behind.
function unavailablePanel(tree, label) {
  assert(tree !== null && tree !== undefined, label + ': unavailable shell remains rendered')
  const card = oneByAttr(tree, 'data-quota-card', 'session-panel')
  assert(card.props['data-quota-panel-mode'] === 'compact' || card.props['data-quota-panel-mode'] === 'detailed', label + ': visible mode retained')
  const notice = oneByAttr(tree, 'data-quota-panel-unavailable', 'true')
  assert(todayText(notice).trim().length > 0, label + ': safe unavailable message is present')
  eq(byAttr(tree, 'role', 'progressbar').length, 0, label + ': no progress bar')
  eq(byAttr(tree, 'data-quota-panel-source').length, 0, label + ': no source rows')
  eq(byAttr(tree, 'data-quota-panel-free').length, 0, label + ': no amount hook')
  eq(byAttr(tree, 'data-quota-action', 'panel-mode').length, 3, label + ': all three mode controls remain reachable')
  assert(!/[0-9]/.test(todayText(tree)), label + ': no stale amount or numeric ratio in unavailable shell')
  return tree
}
function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

// ------------------------------------------------------------------ fake window
const win = { __DSH_TEST__: true }
const winListeners = new Map()
win.addEventListener = (type, fn) => { const arr = winListeners.get(type) || []; arr.push(fn); winListeners.set(type, arr) }
win.removeEventListener = (type, fn) => { const arr = winListeners.get(type) || []; winListeners.set(type, arr.filter((x) => x !== fn)) }
function dispatchWindow(type) {
  for (const fn of (winListeners.get(type) || []).slice()) { try { fn({ type }) } catch { /* ignore */ } }
}
const navigatorStub = { onLine: true, language: 'zh-CN', userAgent: 'A10-isolated-test' }
const registrations = new Map()
win.__ModuleLoader__ = { load(reg) { registrations.set(reg.id, reg) } }
// A10 R4: the shared fake document supports visibilitychange and listener cleanup assertions.
const docListeners = new Map()
const docHead = {
  children: [],
  appendChild(el) {
    if (el.parentNode) el.parentNode.removeChild(el)
    el.parentNode = this
    this.children.push(el)
    return el
  },
  removeChild(el) {
    const index = this.children.indexOf(el)
    if (index >= 0) this.children.splice(index, 1)
    el.parentNode = null
    return el
  },
}
const docStub = {
  visibilityState: 'visible',
  head: docHead,
  createElement(tag) {
    return {
      tagName: String(tag).toUpperCase(), id: '', textContent: '', attributes: {},
      setAttribute(name, value) { this.attributes[name] = String(value) },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null },
    }
  },
  getElementById(id) {
    return docHead.children.find((el) => el.id === id) || null
  },
  addEventListener(type, fn) { const arr = docListeners.get(type) || []; arr.push(fn); docListeners.set(type, arr) },
  removeEventListener(type, fn) { const arr = docListeners.get(type) || []; docListeners.set(type, arr.filter((x) => x !== fn)) },
}
function dispatchDocument(type) {
  for (const fn of (docListeners.get(type) || []).slice()) { try { fn({ type }) } catch { /* ignore */ } }
}
function setDocumentVisibility(value) {
  if (value === 'undeclared') delete docStub.visibilityState
  else docStub.visibilityState = value
  dispatchDocument('visibilitychange')
}

let active = null
let hooks = null
let exportsRef = null

const guardStub = {
  getState() {
    active.calls.push('state')
    if (active.scene.failState) {
      const err = new Error('fixture state read failed')
      err.code = 'state-failed'
      throw err
    }
    return active.scene.state
  },
  async trigger(reason, options) {
    active.calls.push('trigger:' + reason)
    active.triggerCalls.push({ reason, options })
    if (typeof active.scene.onTrigger === 'function') return active.scene.onTrigger(reason, options)
    return { reason, started: ['acme-balance'], skipped: [] }
  },
  async rescan() { active.calls.push('rescan'); return {} },
  async authorize(sourceId, expectedBinding) {
    active.calls.push('authorize')
    if (!active.authorizeCalls) active.authorizeCalls = []
    active.authorizeCalls.push({ sourceId, expectedBinding })
    if (typeof active.scene.onAuthorize === 'function') return active.scene.onAuthorize(sourceId, expectedBinding)
    return { reason: 'manual', started: [], skipped: [], binding: expectedBinding }
  },
  async revoke(sourceId) {
    active.calls.push('revoke')
    if (!active.revokeCalls) active.revokeCalls = []
    active.revokeCalls.push({ sourceId })
    if (typeof active.scene.onRevoke === 'function') return active.scene.onRevoke(sourceId)
    return false
  },
  async whenIdle() {},
  async claimAlerts() {
    active.calls.push('claim')
    if (active.scene.failClaim) {
      const err = new Error('fixture claim failure')
      err.code = 'alert-state-locked'
      throw err
    }
    if (typeof active.scene.onClaim === 'function') return active.scene.onClaim()
    return { alerts: active.scene.alerts || [], today: TODAY }
  },
}
const httpHandler = createHttpHandler(guardStub)

function respond(json, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => json }
}
function parseBody(options) {
  if (!options || typeof options.body !== 'string') return undefined
  try { return JSON.parse(options.body) } catch { return undefined }
}
async function invokeHost(method, url, options) {
  const headers = Object.assign({}, (options && options.headers) || {}, {
    host: '127.0.0.1:3080',
    origin: 'http://127.0.0.1:3080',
  })
  let statusCode = 200
  let text = ''
  const outHeaders = {}
  const res = {
    setHeader(k, v) { outHeaders[k] = v },
    end(chunk) { text = typeof chunk === 'string' ? chunk : String(chunk) },
    get statusCode() { return statusCode },
    set statusCode(v) { statusCode = v },
  }
  const req = {
    method,
    url,
    headers,
    body: options && typeof options.body === 'string' ? options.body : undefined,
  }
  await httpHandler(req, res)
  return {
    ok: statusCode >= 200 && statusCode < 300,
    status: statusCode,
    headers: outHeaders,
    json: async () => JSON.parse(text),
    text: () => text,
  }
}

function settingsEnvelope() {
  const d = active.store.read(FEATURE_ID)
  const env = {
    id: d.id,
    revision: d.revision,
    source: d.source,
    exists: d.exists,
    schemaVersion: d.schemaVersion,
    settings: d.settings,
    defaults: d.defaults,
    overriddenKeys: d.overriddenKeys,
    refreshRequired: false,
  }
  const nsRow = Object.assign({ ns: FEATURE_ID, value: d.settings }, env)
  const dirRow = Object.assign({ ns: 'dsh-ai-quota-guard', value: d.settings }, env)
  return { ok: true, value: Object.assign({}, env, { ns: FEATURE_ID, value: d.settings, namespaces: [nsRow, dirRow] }) }
}
function settingsErrorStatus(code) {
  if (code === 'revision-conflict') return 409
  if (code === 'unknown-feature') return 404
  return 400
}
async function invokeSettings(method, url, options) {
  if (method === 'GET') return respond(settingsEnvelope(), 200)
  if (method !== 'POST') return respond({ ok: false, error: { code: 'method-not-allowed', message: 'POST required' } }, 405)
  const body = parseBody(options) || {}
  if (body.id !== FEATURE_ID) return respond({ ok: false, error: { code: 'unknown-feature', message: 'unknown feature' } }, 404)
  if (active.scene.settingsWriteError) return respond({ ok: false, error: { code: 'write-failed', message: String(active.scene.settingsWriteError) } }, 500)
  try {
    let res
    if (body.action === 'update') res = await active.store.update(FEATURE_ID, body.patch, { expectedRevision: body.expectedRevision })
    else if (body.action === 'reset') res = await active.store.reset(FEATURE_ID, body.field === undefined ? { expectedRevision: body.expectedRevision } : { expectedRevision: body.expectedRevision, field: body.field })
    else if (body.action === 'replace') res = await active.store.replace(FEATURE_ID, body.patch, { expectedRevision: body.expectedRevision })
    else throw Object.assign(new Error('unsupported action'), { code: 'invalid-action' })
    const env = settingsEnvelope()
    // Mirror the real host's liveSettings projection after a successful write.
    if (active.scene.state) {
      const written = active.store.describe(FEATURE_ID).settings
      active.scene.state.display = {
        panelMode: written.sessionPanelMode === 'detailed' || written.sessionPanelMode === 'hidden' ? written.sessionPanelMode : 'compact',
        composer: written.showComposer !== false,
      }
      active.scene.state.alertsEnabled = written.alertsEnabled !== false
    }
    env.value.changed = res.changed === true
    env.value.refreshRequired = res.refreshRequired === true
    return respond(env, 200)
  } catch (error) {
    const code = error && error.code ? error.code : 'write-failed'
    const err = { code, message: error && error.message ? error.message : 'settings write failed' }
    if (error && typeof error.currentRevision === 'string') err.currentRevision = error.currentRevision
    return respond({ ok: false, error: err }, settingsErrorStatus(code))
  }
}

async function fetchParam(url, options = {}) {
  const u = String(url)
  const method = String((options && options.method) || 'GET').toUpperCase()
  const signal = options && options.signal
  const abortError = () => { const e = new Error('aborted'); e.name = 'AbortError'; return e }
  if (signal && signal.aborted) throw abortError()
  if (!active) throw new Error('no active fixture')
  active.requests.push({ url: u, method, headers: Object.assign({}, options.headers || {}), body: parseBody(options), signal })
  let snapshot
  if (u.startsWith(API + '/')) {
    const mode = active.scene.fetchMode
    if (mode === 'network') throw new TypeError('fixture network failure')
    else if (mode === 'http-500') snapshot = { ok: false, status: 500, statusText: 'Internal Server Error', json: async () => ({ ok: false, error: { code: 'state-failed' } }) }
    else if (mode === 'http-500-text') snapshot = { ok: false, status: 500, statusText: 'Internal Server Error', json: async () => { throw new SyntaxError('unexpected token') } }
    else if (mode === 'bad-json') snapshot = { ok: true, status: 200, json: async () => { throw new SyntaxError('fixture invalid json') } }
    else if (mode === 'raw-json') snapshot = { ok: true, status: 200, json: async () => active.scene.rawJson }
    else snapshot = await invokeHost(method, u, options)
  }
  else if (u.startsWith(SETTINGS_API)) snapshot = await invokeSettings(method, u, options)
  else throw new Error('unexpected fetch ' + method + ' ' + u)
  const key = method + ' ' + u.split('?')[0]
  const gate = active.gates[key]
  if (gate && !(gate.once && gate.armed)) {
    gate.armed = true
    if (gate.ignoreAbort) {
      await gate.promise
    } else {
      let onAbort
      const aborted = new Promise((_, reject) => {
        onAbort = () => { gate.aborted = true; reject(abortError()) }
        if (signal) signal.addEventListener('abort', onAbort)
      })
      try { await Promise.race([gate.promise, aborted]) } finally { if (signal && onAbort) signal.removeEventListener('abort', onAbort) }
      if (signal && signal.aborted) throw abortError()
    }
  }
  return snapshot
}

function installGate(key, { ignoreAbort = false, once = false } = {}) {
  const d = deferred()
  const gate = { key, promise: d.promise, resolve: d.resolve, reject: d.reject, ignoreAbort, once, armed: false, aborted: false }
  active.gates[key] = gate
  return gate
}
function releaseGate(key) {
  const gate = active.gates[key]
  if (!gate) return
  delete active.gates[key]
  gate.resolve()
}
// Release a specific gate object even if a newer gate replaced active.gates[key] meanwhile.
function releaseGateRef(gate) {
  if (!gate) return
  if (active && active.gates && active.gates[gate.key] === gate) delete active.gates[gate.key]
  gate.resolve()
}
function rejectGateRef(gate, error) {
  if (!gate) return
  if (active && active.gates && active.gates[gate.key] === gate) delete active.gates[gate.key]
  gate.reject(error)
}

const ALL_SLOTS = ['settings.localPlugins.tab', 'conversation.session.panel.section', 'conversation.input.right', 'shell.overlay']
function createPluginCtx(options = {}) {
  const slots = []
  const cleanups = []
  const injectCalls = []
  const declared = new Set(options.declared || ALL_SLOTS)
  const pending = new Map()
  const ctx = {
    slots: {
      inject(name, cb) {
        injectCalls.push(name)
        if (declared.has(name)) return cb()
        const list = pending.get(name) || []
        list.push(cb)
        pending.set(name, list)
        return () => {}
      },
      register(meta, Component) {
        if (!declared.has(meta.name)) return () => {}
        slots.push({ meta, Component })
        return () => {}
      },
    },
    effect(fn) {
      const cleanup = fn()
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return cleanup
    },
    on() { return () => {} },
    get() { return undefined },
    inject() { return () => {} },
  }
  return {
    ctx, slots, cleanups, injectCalls,
    declare(name) {
      declared.add(name)
      for (const cb of (pending.get(name) || []).splice(0)) cb()
    },
    dispose() { for (const fn of cleanups.splice(0)) { try { fn() } catch { /* ignore */ } } },
  }
}

function makeBudget(over = {}) {
  return Object.assign({
    level: 'green', usable: true, trustworthy: true, complete: true, calibrated: true, stale: false,
    today: TODAY, period: PERIOD, todayWorking: true,
    todaySpendCents: 500, todaySpendKnown: true,
    futureWorkingDays: 9, futureWorkingDates: ['2026-03-19'], futureReserveCents: 18000, todayReserveCents: 1500,
    safetyLineCents: 19500, balanceCents: 90000, effectiveRemainingCents: 90000,
    freeCents: 70500, gapCents: 0, monthSpendCents: 2500, personalLimitApplied: false,
    dailyFloorCents: 2000, yellowBufferCents: 10000, monthlyBudgetCents: 500000, currency: 'CNY',
    snapshotAsOf: '2026-03-18T03:59:30.000Z', computedAt: '2026-03-18T04:00:00.000Z', staleAfterMs: 900000,
    issues: [],
  }, over)
}
function makeSource(id, over = {}, budgetOver = {}) {
  return Object.assign({
    id,
    label: '虚构账单-' + id,
    authorized: true,
    bindingDigest: 'a'.repeat(64),
    status: 'ok',
    refreshing: false,
    pending: false,
    lastAttemptAt: '2026-03-18T03:59:50.000Z',
    fetchedAt: '2026-03-18T03:59:50.000Z',
    computedAt: '2026-03-18T04:00:00.000Z',
    budget: makeBudget(budgetOver),
    issues: [],
    failure: null,
    authBlocked: false,
    backoffUntil: null,
    nextRefreshAt: '2026-03-18T04:05:00.000Z',
    errorCount: 0,
  }, over)
}
function makeState(over = {}) {
  return Object.assign({
    ok: true,
    featureId: FEATURE_ID,
    phase: 'active',
    reason: null,
    gaps: [],
    trusted: true,
    today: TODAY,
    alertsEnabled: true,
    display: { panelMode: 'detailed', composer: true },
    normalIntervalMs: 300000,
    nearIntervalMs: 60000,
    staleAfterMs: 900000,
    timerAt: '2026-03-18T04:05:00.000Z',
    errors: [],
    capabilities: { transport: true, networkSignal: true, credentialReader: true, stateStore: true },
    sources: [makeSource('acme-balance')],
  }, over)
}
function makeAlert(over = {}) {
  return Object.assign({
    sourceId: 'acme-balance', label: '虚构账单-acme-balance', level: 'red', reason: 'entered',
    today: TODAY, period: PERIOD, gapCents: 4321, freeCents: -4321, currency: 'CNY',
  }, over)
}

function makeActive(scene = {}) {
  const profileDir = fs.mkdtempSync(path.join(tmpDir, 'profile-'))
  return {
    profileDir,
    store: createConfigStore({ profileDir }),
    requests: [],
    calls: [],
    triggerCalls: [],
    authorizeCalls: [],
    revokeCalls: [],
    slots: [],
    cleanups: [],
    ctxObj: null,
    gates: {},
    scene: Object.assign({ state: makeState(), alerts: [], failClaim: false }, scene),
  }
}

function slotOf(name, id) {
  const found = active.slots.filter((s) => s.meta && s.meta.name === name && (id === undefined || s.meta.id === id))
  return found[0] || null
}

async function boot(scene = {}, setup) {
  if (hooks) hooks.reset()
  winListeners.clear()
  docListeners.clear()
  if (scene.documentVisibility === 'undeclared') delete docStub.visibilityState
  else docStub.visibilityState = scene.documentVisibility || 'visible'
  win.__DSH_TEST__ = true
  win.localStorage = { getItem() { return null }, setItem() { throw new Error('unexpected localStorage write') }, removeItem() {} }
  active = makeActive(scene)
  if (typeof setup === 'function') setup(active)
  const c = createPluginCtx()
  active.ctxObj = c
  active.slots = c.slots
  active.cleanups = c.cleanups
  active.injectCalls = c.injectCalls
  exportsRef.apply(c.ctx)
  hooks.setNow(() => active.nowMs || NOW_MS)
  await settle(60)
  return active
}

// Load the real client factory through the shared module loader stub.
new Function('window', 'navigator', 'document', 'fetch', 'localStorage', 'setTimeout', 'clearTimeout', 'AbortController', clientSource)(
  win, navigatorStub, docStub, fetchParam, win.localStorage, setTimeout, clearTimeout, AbortController,
)
const reg = registrations.get('dsh-ai-quota-guard')
assert(reg && typeof reg.factory === 'function', 'client factory not registered')
exportsRef = reg.factory(fakeRequire)
assert(exportsRef && typeof exportsRef.apply === 'function', 'client exports.apply missing')
hooks = win.__quotaGuardClientTest
assert(hooks && typeof hooks.pollState === 'function', 'test hooks missing')

function todayText(tree) { return textOf(tree) }

async function test(name, fn) {
  try {
    await fn()
    if (hooks) hooks.reset()
    console.log('ok - ' + name)
    passed++
  } catch (error) {
    if (hooks) hooks.reset()
    console.error('FAIL - ' + name)
    console.error(error && error.stack ? error.stack : error)
    failed++
  }
}
let passed = 0
let failed = 0
const tests = []
function define(name, fn) { tests.push({ name, fn }) }

// ------------------------------------------------------------------ tests

define('registration: four slots, exports, pure money helpers, no model/session writes', async () => {
  await boot()
  const names = active.slots.map((s) => s.meta && s.meta.name).sort()
  eq(names, ['conversation.input.right', 'conversation.session.panel.section', 'settings.localPlugins.tab', 'shell.overlay'], 'registered slot names')
  assert(Array.isArray(exportsRef.inject) && exportsRef.inject.includes('slots'), 'inject slots')
  // money conversion is exact decimal string parsing
  eq(hooks.yuanToCents('0.29'), 29)
  eq(hooks.yuanToCents('19.99'), 1999)
  eq(hooks.yuanToCents('5000'), 500000)
  eq(hooks.yuanToCents('0.1'), 10)
  eq(hooks.yuanToCents('0'), 0)
  eq(hooks.yuanToCents('12.345'), null)
  eq(hooks.yuanToCents('-1'), null)
  eq(hooks.yuanToCents('1e3'), null)
  eq(hooks.yuanToCents(''), null)
  eq(hooks.yuanToCents(' 12.30 '), 1230)
  assert(hooks.formatMoney(4321, 'CNY').includes('43.21'), 'money format 43.21')
  assert(hooks.formatMoney(70500, 'CNY').includes('705.00'), 'money format 705.00')
  // the client must not touch session/model/message APIs
  assert(!/selectModel|inputActions|setDraft|remote\.session|sendMessage/.test(clientSource), 'client must not call session/model APIs')
  assert(!/https?:\/\//.test(clientSource), 'client must not hardcode external URLs')
})

define('freshness double gate: stale/future/unknown/unauthorized hide all numbers; no source means no placeholder and no refresh request', async () => {
  const staleState = makeState({ sources: [makeSource('acme-balance', {}, { snapshotAsOf: '2026-03-18T03:00:00.000Z' })] })
  await boot({ state: staleState })
  let side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component).render({})
  unavailablePanel(side, 'stale snapshot hidden without amounts')
  // pure validity variants
  const st = makeState()
  const src = st.sources[0]
  assert(hooks.validateBudget(st, src, NOW_MS) !== null, 'fresh budget valid')
  assert(hooks.validateBudget(st, src, NOW_MS + 16 * 60 * 1000) === null, 'expired budget hidden')
  assert(hooks.validateBudget(st, { ...src, authorized: false }, NOW_MS) === null, 'unauthorized hidden')
  assert(hooks.validateBudget(st, { ...src, budget: { ...src.budget, stale: true } }, NOW_MS) === null, 'stale flag hidden')
  assert(hooks.validateBudget(st, { ...src, budget: { ...src.budget, usable: false } }, NOW_MS) === null, 'unusable hidden')
  assert(hooks.validateBudget(st, { ...src, budget: { ...src.budget, level: 'unknown' } }, NOW_MS) === null, 'unknown level hidden')
  assert(hooks.validateBudget({ ...st, ok: false }, src, NOW_MS) === null, 'not ok hidden')
  assert(hooks.validateBudget({ ...st, phase: 'sleeping' }, src, NOW_MS) === null, 'sleeping hidden')
  assert(hooks.validateBudget({ ...st, trusted: false }, src, NOW_MS) === null, 'untrusted hidden')
  assert(hooks.validateBudget({ ...st, today: '2026-03-17', sources: [{ ...src, budget: { ...src.budget, today: '2026-03-17' } }] }, { ...src, budget: { ...src.budget, today: '2026-03-17' } }, NOW_MS) === null, 'day mismatch hidden')
  assert(hooks.validateBudget(st, src, NOW_MS - 60 * 1000) === null, 'future timestamps hidden')
  assert(hooks.validateBudget(st, { ...src, budget: { ...src.budget, computedAt: '2026-03-18T04:00:00.000Z', snapshotAsOf: '2026-03-18T04:01:00.000Z' } }, NOW_MS) === null, 'future snapshot hidden')
  // no sources: keep the known section reachable as a safe unavailable state, with no
  // amounts, refresh POST, or config file creation.
  await boot({ state: makeState({ sources: [] }) })
  side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component).render({})
  unavailablePanel(side, 'unavailable shell stays reachable without sources')
  const comp = ReactUI.mount(slotOf('conversation.input.right', 'ai-quota-guard').Component).render({ sessionId: 's1', useProjection: () => ({ next: { provider: 'acme-balance', model: 'm' } }) })
  eq(comp, null, 'composer hidden without source')
  eq(active.requests.filter((r) => r.method === 'POST' && r.url === API + '/refresh').length, 0, 'no refresh request without sources')
  const cfgFile = path.join(active.profileDir, '.plugin-manager', 'config', FEATURE_ID + '.json')
  assert(!fs.existsSync(cfgFile), 'monitor must not create an empty config file')
})

define('dual display: same snapshot, independent flags, exact provider matching', async () => {
  const greenA = makeSource('acme-balance', {}, { freeCents: 70500, effectiveRemainingCents: 90000 })
  const redB = makeSource('beta', { label: 'B渠道' }, { level: 'red', freeCents: -4321, gapCents: 4321, effectiveRemainingCents: 18000, safetyLineCents: 22321 })
  const sceneState = makeState({ sources: [greenA, redB] })
  await boot({ state: sceneState })
  const sideSlot = slotOf('conversation.session.panel.section', 'ai-quota-guard')
  const compSlot = slotOf('conversation.input.right', 'ai-quota-guard')
  assert(sideSlot && compSlot, 'slots exist')
  const side = ReactUI.mount(sideSlot.Component)
  const comp = ReactUI.mount(compSlot.Component)
  let sideTree = side.render({})
  let sideText = todayText(sideTree)
  assert(sideText.includes('虚构账单-acme-balance') && sideText.includes('B渠道'), 'sidebar shows both sources: ' + sideText)
  assert(sideText.includes('705.00') && sideText.includes('43.21'), 'sidebar shows free and gap: ' + sideText)
  assert(sideText.includes('195.00'), 'sidebar shows safety line: ' + sideText)
  assert(sideText.includes('剩余') || sideText.includes('%'), 'sidebar shows remaining ratio: ' + sideText)
  assert(sideText.includes('账单') && sideText.includes('查询'), 'sidebar shows bill/query times: ' + sideText)
  const projectA = (key) => key === 'modelSelection' ? { next: { provider: 'acme-balance', model: 'm1' } } : undefined
  const projectBLast = (key) => key === 'modelSelection' ? { lastUsed: { provider: 'beta', model: 'm2' } } : undefined
  let compTree = comp.render({ sessionId: 's1', useProjection: projectA })
  let compText = todayText(compTree)
  assert(compText.includes('705.00') && !compText.includes('43.21'), 'composer matches provider acme only: ' + compText)
  assert(sideText.includes('705.00'), 'both positions derive from the same host result')
  compTree = comp.render({ sessionId: 's1', useProjection: projectBLast })
  compText = todayText(compTree)
  assert(compText.includes('43.21') && !compText.includes('705.00'), 'composer matches provider beta exactly: ' + compText)
  compTree = comp.render({ sessionId: 's1', useProjection: () => ({ next: { provider: 'acme', model: 'm' } }) })
  eq(compTree, null, 'no fuzzy provider match')
  compTree = comp.render({ sessionId: 's1', useProjection: () => ({ next: { provider: 'other', model: 'm' } }) })
  eq(compTree, null, 'unknown provider hidden')
  // independent flags
  active.scene.state = makeState({ display: { panelMode: 'hidden', composer: true }, sources: [greenA, redB] })
  await hooks.pollState(); await settle(20)
  eq(side.render({}), null, 'sidebar hidden by flag')
  compTree = comp.render({ sessionId: 's1', useProjection: projectA })
  assert(todayText(compTree).includes('705.00'), 'composer still visible when sidebar hidden')
  active.scene.state = makeState({ display: { panelMode: 'detailed', composer: false }, sources: [greenA, redB] })
  await hooks.pollState(); await settle(20)
  assert(side.render({}) !== null && todayText(side.render({})).includes('705.00'), 'sidebar visible when composer hidden')
  eq(comp.render({ sessionId: 's1', useProjection: projectA }), null, 'composer hidden by flag')
})

define('settings page: defaults, exact yuan parsing, validation, save/clear/reset with expectedRevision', async () => {
  await boot()
  const settingsSlot = slotOf('settings.localPlugins.tab', 'ai-quota-guard')
  assert(settingsSlot && typeof settingsSlot.meta.label === 'function' ? settingsSlot.meta.label().length > 0 : true, 'settings label')
  const view = ReactUI.mount(settingsSlot.Component)
  let tree = view.render({})
  assert(tree !== null, 'settings renders loading or form')
  await settle(40)
  tree = view.render({})
  eq(oneByAttr(tree, 'data-quota-field', 'monthlyBudget').props.value, '5000')
  eq(oneByAttr(tree, 'data-quota-field', 'dailyGuarantee').props.value, '20')
  eq(oneByAttr(tree, 'data-quota-field', 'yellowBuffer').props.value, '100')
  eq(oneByAttr(tree, 'data-quota-field', 'personalLimit').props.value, '')
  eq(oneByAttr(tree, 'data-quota-field', 'guaranteeModels').props.value, '')
  eq(oneByAttr(tree, 'data-quota-field', 'sessionPanelMode').props.value, 'compact')
  eq(oneByAttr(tree, 'data-quota-field', 'showComposer').props.checked, true)
  eq(oneByAttr(tree, 'data-quota-field', 'alertsEnabled').props.checked, true)
  const revision0 = active.store.read(FEATURE_ID).revision
  eq(revision0, 'empty')
  // invalid exact decimals refused locally, no POST
  const input = (name, value) => {
    const node = oneByAttr(view.render({}), 'data-quota-field', name)
    if (node.props.type === 'checkbox') node.props.onChange({ target: { checked: value } })
    else node.props.onChange({ target: { value } })
    return view.render({})
  }
  tree = input('monthlyBudget', '12.345')
  tree = input('personalLimit', '-3')
  let save = oneByAttr(tree, 'data-quota-action', 'save')
  save.props.onClick()
  await settle(30)
  tree = view.render({})
  assert(byAttr(tree, 'data-quota-error').length === 1 && todayText(oneByAttr(tree, 'data-quota-error')).length > 0, 'invalid money shows error: ' + todayText(tree).slice(0, 300))
  eq(active.requests.filter((r) => r.method === 'POST' && r.url.startsWith(SETTINGS_API)).length, 0, 'no POST on invalid form')
  // valid edits
  tree = input('monthlyBudget', '5000.50')
  tree = input('dailyGuarantee', '22.5')
  tree = input('yellowBuffer', '123.45')
  tree = input('personalLimit', '3000')
  tree = input('guaranteeModels', 'provider-a/model-fast\nprovider-b/model-pro, provider-a/model-fast')
  tree = input('sessionPanelMode', 'detailed')
  tree = input('alertsEnabled', false)
  tree = input('showComposer', true)
  oneByAttr(tree, 'data-quota-action', 'save').props.onClick()
  await settle(60)
  tree = view.render({})
  const posts = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API)
  eq(posts.length, 1, 'one settings POST')
  const body = posts[0].body
  eq(body.id, FEATURE_ID)
  eq(body.action, 'update')
  eq(body.expectedRevision, 'empty', 'first write uses initial revision')
  eq(body.patch.monthlyBudgetCents, 500050)
  eq(body.patch.dailyGuaranteeCents, 2250)
  eq(body.patch.yellowBufferCents, 12345)
  eq(body.patch.personalLimitCents, 300000)
  eq(body.patch.guaranteeModels, ['provider-a/model-fast', 'provider-b/model-pro'])
  eq(body.patch.sessionPanelMode, 'detailed')
  assert(!('showSidebar' in body.patch), 'deprecated sidebar toggle is not written')
  eq(body.patch.alertsEnabled, false)
  assert(!('showComposer' in body.patch), 'unchanged field not in patch')
  const disk = JSON.parse(fs.readFileSync(path.join(active.profileDir, '.plugin-manager', 'config', FEATURE_ID + '.json'), 'utf8'))
  eq(disk.settings.monthlyBudgetCents, 500050)
  eq(disk.settings.sessionPanelMode, 'detailed')
  eq(disk.settings.alertsEnabled, false)
  assert(byAttr(tree, 'data-quota-notice').length === 1 && todayText(oneByAttr(tree, 'data-quota-notice')).length > 0, 'save notice')
  const rev1 = active.store.read(FEATURE_ID).revision
  assert(rev1 !== 'empty' && typeof rev1 === 'string', 'store revision advanced')
  // second save (clear personal limit -> null) uses the new revision, not empty
  tree = input('personalLimit', '')
  oneByAttr(tree, 'data-quota-action', 'save').props.onClick()
  await settle(60)
  tree = view.render({})
  let posts2 = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API)
  eq(posts2.length, 2, 'second POST')
  eq(posts2[1].body.expectedRevision, rev1, 'second write uses committed revision')
  eq(posts2[1].body.patch.personalLimitCents, null)
  const readAfter = active.store.read(FEATURE_ID)
  eq(readAfter.settings.personalLimitCents, null)
  assert(!('personalLimitCents' in readAfter.stored), 'default null pruned from stored file')
  // reset to defaults through the page
  tree = view.render({})
  const resetBtn = oneByAttr(tree, 'data-quota-action', 'reset')
  resetBtn.props.onClick()
  await settle(60)
  tree = view.render({})
  const posts3 = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API)
  eq(posts3.length, 3, 'reset POST')
  eq(posts3[2].body.action, 'reset')
  eq(posts3[2].body.expectedRevision, readAfter.revision)
  const afterReset = active.store.read(FEATURE_ID)
  eq(afterReset.stored, {})
  eq(oneByAttr(tree, 'data-quota-field', 'monthlyBudget').props.value, '5000')
})

define('settings conflict: 409 preserved, no silent replay or overwrite, explicit reload adopts latest baseline', async () => {
  await boot()
  const settingsSlot = slotOf('settings.localPlugins.tab', 'ai-quota-guard')
  const view = ReactUI.mount(settingsSlot.Component)
  view.render({})
  await settle(40)
  let tree = view.render({})
  const setInput = (name, value) => {
    const node = oneByAttr(view.render({}), 'data-quota-field', name)
    if (node.props.type === 'checkbox') node.props.onChange({ target: { checked: value } })
    else node.props.onChange({ target: { value } })
    return view.render({})
  }
  tree = setInput('dailyGuarantee', '25')
  oneByAttr(tree, 'data-quota-action', 'save').props.onClick()
  await settle(60)
  tree = view.render({})
  const rev1 = active.store.read(FEATURE_ID).revision
  const postsBefore = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API).length
  eq(postsBefore, 1)
  // another tab writes a new value directly to the store
  await active.store.update(FEATURE_ID, { dailyGuaranteeCents: 3000, monthlyBudgetCents: 600000 }, { expectedRevision: rev1 })
  const external = active.store.read(FEATURE_ID)
  const rev2 = external.revision
  // user edits based on the old form snapshot and saves
  tree = setInput('yellowBuffer', '120')
  oneByAttr(tree, 'data-quota-action', 'save').props.onClick()
  await settle(80)
  tree = view.render({})
  const posts = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API)
  eq(posts.length, 2, 'one conflict POST; no automatic retry')
  eq(posts[1].body.expectedRevision, rev1, 'stale baseline submitted as expectedRevision')
  const errNode = oneByAttr(tree, 'data-quota-error')
  const errText = todayText(errNode)
  assert(/revision-conflict|冲突|已被|变更/.test(errText), 'conflict visible: ' + errText)
  const afterConflict = active.store.read(FEATURE_ID)
  eq(afterConflict.revision, rev2, 'external revision intact after 409')
  eq(afterConflict.settings.dailyGuaranteeCents, 3000, 'external daily guarantee intact')
  eq(afterConflict.settings.monthlyBudgetCents, 600000, 'external budget intact')
  eq(afterConflict.settings.yellowBufferCents, 10000, 'conflicting draft not written')
  // no auto reload: still the user's typed value in draft and the old baseline
  eq(oneByAttr(view.render({}), 'data-quota-field', 'yellowBuffer').props.value, '120')
  eq(oneByAttr(view.render({}), 'data-quota-field', 'dailyGuarantee').props.value, '25')
  // explicit reload adopts latest committed values and revision
  const reloadBtn = oneByAttr(view.render({}), 'data-quota-action', 'reload')
  reloadBtn.props.onClick()
  await settle(60)
  tree = view.render({})
  eq(oneByAttr(tree, 'data-quota-field', 'dailyGuarantee').props.value, '30')
  eq(oneByAttr(tree, 'data-quota-field', 'monthlyBudget').props.value, '6000')
  eq(oneByAttr(tree, 'data-quota-field', 'yellowBuffer').props.value, '100')
  // explicit second save after reload succeeds with latest baseline
  tree = setInput('yellowBuffer', '150')
  oneByAttr(tree, 'data-quota-action', 'save').props.onClick()
  await settle(60)
  const posts3 = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API)
  eq(posts3.length, 3, 'explicit retry after reload')
  eq(posts3[2].body.expectedRevision, rev2)
  eq(posts3[2].body.patch.yellowBufferCents, 15000)
  eq(active.store.read(FEATURE_ID).settings.yellowBufferCents, 15000)
  eq(active.store.read(FEATURE_ID).settings.dailyGuaranteeCents, 3000)
})

define('alerts: red budget popup explains composition and dismissal changes nothing; hidden displays still claim', async () => {
  const redBudget = makeBudget({ level: 'red', freeCents: -1500, gapCents: 1500, effectiveRemainingCents: 18000, safetyLineCents: 19500 })
  const stateRed = makeState({ sources: [makeSource('acme-balance', {}, redBudget)] })
  const alert = makeAlert({ gapCents: 1500, freeCents: -1500 })
  await boot({ state: stateRed, alerts: [alert] })
  await hooks.pollState(); await settle(40)
  const overlaySlot = slotOf('shell.overlay', 'ai-quota-guard-alert')
  assert(overlaySlot, 'overlay slot registered')
  const overlay = ReactUI.mount(overlaySlot.Component)
  let tree = overlay.render({})
  assert(tree !== null, 'alert popup rendered after claim')
  const dialog = byAttr(tree, 'role', 'dialog')[0] || tree
  const text = todayText(dialog)
  assert(text.includes('虚构账单-acme-balance'), 'popup has source label: ' + text)
  assert(text.includes('15.00'), 'popup shows gap: ' + text)
  assert(text.includes('195.00'), 'popup shows safety line: ' + text)
  assert(text.includes('5000.00'), 'popup shows monthly budget component: ' + text)
  assert(/不.*(拦截|暂停|更改)|仅.*提醒|只.*预警/.test(text), 'popup explains it is advisory only: ' + text)
  assert(active.requests.some((r) => r.method === 'POST' && r.url === API + '/alerts/claim'), 'claim called')
  // dismiss only removes the local popup; no session/model/extra host action
  const beforeCalls = active.calls.length
  const dismiss = oneByAttr(tree, 'data-quota-action', 'dismiss-alert')
  dismiss.props.onClick()
  await settle(20)
  eq(overlay.render({}), null, 'popup dismissed')
  eq(active.calls.length, beforeCalls, 'dismiss makes no host request')
  eq(active.requests.filter((r) => r.url.includes('session') || r.url.includes('model')).length, 0, 'no session/model request')
  // hidden both displays still claim and show alert
  await boot({ state: makeState({ display: { panelMode: 'hidden', composer: false }, alertsEnabled: true, sources: [makeSource('acme-balance', {}, redBudget)] }), alerts: [alert] })
  await hooks.pollState(); await settle(40)
  assert(active.calls.includes('claim'), 'claim still runs while both displays are hidden')
  eq(ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component).render({}), null, 'sidebar hidden')
  eq(ReactUI.mount(slotOf('conversation.input.right', 'ai-quota-guard').Component).render({ sessionId: 's1', useProjection: () => ({ next: { provider: 'acme-balance' } }) }), null, 'composer hidden')
  const hiddenOverlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component).render({})
  assert(hiddenOverlay !== null && todayText(hiddenOverlay).includes('15.00'), 'alert still shows when both displays hidden')
  // an already shown popup must disappear once its snapshot leaves the freshness window
  hooks.setNow(() => NOW_MS + 16 * 60 * 1000)
  eq(hiddenOverlay.render ? ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component).render({}) : null, null, 'expired alert popup hides at render time')
  hooks.setNow(() => NOW_MS)
  // invalid claim: failure or stale alert never shows
  await boot({ state: makeState({ sources: [makeSource('acme-balance', {}, redBudget)] }), alerts: [makeAlert({ today: '2026-03-17' })] })
  await hooks.pollState(); await settle(40)
  let inv = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component).render({})
  eq(inv, null, 'stale-day alert rejected')
  await boot({ state: makeState({ sources: [makeSource('acme-balance', {}, redBudget)] }), alerts: [alert], failClaim: true })
  await hooks.pollState(); await settle(40)
  inv = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component).render({})
  eq(inv, null, 'failed claim shows no popup')
})

define('offline/untrusted: abort in-flight, discard late state and alert, clear numbers, require fresh resync to redisplay', async () => {
  const stateA = makeState()
  await boot({ state: stateA })
  await hooks.pollState(); await settle(30)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let tree = side.render({})
  assert(tree !== null && todayText(tree).includes('705.00'), 'fresh baseline displayed')
  // in-flight state request is aborted when offline
  const gateAbort = installGate('GET ' + API + '/state', { ignoreAbort: false })
  const p1 = hooks.pollState()
  await waitFor(() => gateAbort.armed, 'abort gate armed')
  dispatchWindow('offline')
  await p1
  await settle(20)
  assert(gateAbort.aborted === true, 'in-flight /state request aborted')
  unavailablePanel(side.render({}), 'display cleared while offline')
  // late response (ignores abort) cannot restore old amount
  delete active.gates['GET ' + API + '/state']
  dispatchWindow('online')
  await settle(40)
  active.nowMs = NOW_MS
  active.scene.state = stateA
  await hooks.pollState(); await settle(30)
  assert(todayText(side.render({})).includes('705.00'), 'fresh resync after online restores display')
  const gateLate = installGate('GET ' + API + '/state', { ignoreAbort: true })
  const p2 = hooks.pollState()
  await waitFor(() => gateLate.armed, 'late gate armed')
  dispatchWindow('offline')
  // server already produced old snapshot; it arrives late and must be ignored
  const gateNode = active.gates['GET ' + API + '/state']
  delete active.gates['GET ' + API + '/state']
  gateNode.resolve()
  await p2
  await settle(30)
  eq(hooks.getSnapshot().state, null, 'late trusted state did not restore snapshot')
  unavailablePanel(side.render({}), 'late trusted state did not restore numbers')
  // host-reported untrusted/sleeping also clears and suppresses claims/refresh
  active.scene.state = stateA
  dispatchWindow('online')
  await settle(40)
  assert(todayText(side.render({})).includes('705.00'), 'online resync restores')
  const claimsBefore = active.calls.filter((c) => c === 'claim').length
  active.scene.state = makeState({ ok: false, phase: 'sleeping', reason: 'network-untrusted', trusted: false, sources: [makeSource('acme-balance')] })
  await hooks.pollState(); await settle(40)
  eq(hooks.getSnapshot().state, null, 'untrusted host state clears snapshot')
  unavailablePanel(side.render({}), 'untrusted host state hides numbers')
  eq(active.calls.filter((c) => c === 'claim').length, claimsBefore, 'no alert claim while untrusted')
  const r = await hooks.refreshNow('manual')
  assert(r && r.ok === false, 'manual refresh refused while untrusted')
  eq(active.triggerCalls.length, 0, 'no host refresh trigger while untrusted')
  // recovery requires a fresh trusted state response
  active.scene.state = makeState({ sources: [makeSource('acme-balance', {}, { freeCents: 12345, effectiveRemainingCents: 90000 })] })
  await hooks.pollState(); await settle(40)
  tree = side.render({})
  assert(tree !== null && todayText(tree).includes('123.45') && !todayText(tree).includes('705.00'), 'only freshly resynced value displays: ' + todayText(tree))
  // late in-flight alert response after invalidation cannot pop a dialog
  active.scene.state = makeState({ sources: [makeSource('acme-balance', {}, makeBudget({ level: 'red', freeCents: -1500, gapCents: 1500 }))], alerts: [makeAlert({ gapCents: 1500, freeCents: -1500 })] })
  active.calls.length = 0
  const gateClaim = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true })
  await hooks.pollState() // accepts red state, triggers claim which parks at gate
  await waitFor(() => gateClaim.armed, 'claim gate armed')
  dispatchWindow('offline')
  const claimGate = active.gates['POST ' + API + '/alerts/claim']
  delete active.gates['POST ' + API + '/alerts/claim']
  claimGate.resolve()
  await settle(40)
  eq(hooks.getSnapshot().alerts.length, 0, 'late alert discarded after invalidation')
  eq(ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component).render({}), null, 'late alert did not pop')
  // restore clean scene for any later poll
  active.scene.alerts = []
})

define('side refresh button: manual refresh only posts /refresh, updates from host state, no model/session calls', async () => {
  await boot({ state: makeState() })
  await hooks.pollState(); await settle(30)
  active.scene.onTrigger = async () => {
    active.scene.state = makeState({ sources: [makeSource('acme-balance', {}, { freeCents: 54321, effectiveRemainingCents: 90000 })] })
    return { reason: 'manual', started: ['acme-balance'], skipped: [] }
  }
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let tree = side.render({})
  const btn = oneByAttr(tree, 'data-quota-action', 'refresh-quota')
  btn.props.onClick()
  await settle(80)
  eq(active.triggerCalls.length, 1, 'one trigger')
  eq(active.triggerCalls[0].reason, 'manual')
  const refreshReq = active.requests.filter((r) => r.method === 'POST' && r.url === API + '/refresh')
  assert(refreshReq.length >= 1, 'refresh POST sent')
  eq(refreshReq[0].body, { reason: 'manual' })
  eq(refreshReq[0].headers[PLUGIN_HEADER], PLUGIN_VALUE)
  tree = side.render({})
  assert(todayText(tree).includes('543.21') && !todayText(tree).includes('705.00'), 'refreshed value shown: ' + todayText(tree))
  assert(!active.requests.some((r) => /\/session|\/model/.test(r.url)), 'no session/model endpoint touched')
})


define('authorization binding: frozen digest, 409 binding-mismatch requires explicit reconfirm, revoke clears display', async () => {
  const D0 = 'a'.repeat(64)
  const D1 = 'b'.repeat(64)
  const scene = { state: makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D0 })] }) }
  const a = await boot(scene)
  const live = a.scene
  await hooks.pollState(); await settle(40)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({})
  await settle(40)
  tree = settings.render({})
  const row = oneByAttr(tree, 'data-quota-auth-row', 'acme-balance')
  eq(row.props['data-quota-auth-status'], 'unauthorized', 'unauthorized source listed for confirmation')
  const rowText = todayText(row)
  assert(rowText.includes('虚构账单-acme-balance') && rowText.includes(D0), 'authorization row shows label and current digest: ' + rowText)
  eq(a.authorizeCalls.length, 0, 'no authorization before user confirms')
  let openBtn = oneByAttr(row, 'data-quota-action', 'authorize')
  eq(openBtn.props['data-quota-source-id'], 'acme-balance', 'authorize button targets source')
  openBtn.props.onClick()
  await settle(20)
  tree = settings.render({})
  let dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  let dialogText = todayText(dialog)
  assert(dialogText.includes(D0) && dialogText.includes('虚构账单-acme-balance'), 'confirmation dialog shows the frozen digest: ' + dialogText)
  eq(a.authorizeCalls.length, 0, 'opening confirmation does not authorize')

  // Same id is rescanned and its declaration changes while the dialog is open.
  live.state = makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D1 })] })
  await hooks.pollState(); await settle(30)
  tree = settings.render({})
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  dialogText = todayText(dialog)
  assert(dialogText.includes(D0) && !dialogText.includes(D1), 'open dialog keeps the originally seen digest: ' + dialogText)

  live.onAuthorize = (sourceId, expectedBinding) => {
    const cur = live.state.sources.find((x) => x.id === sourceId)
    if (!cur || cur.bindingDigest !== expectedBinding) {
      const err = new Error('fixture binding changed')
      err.code = 'binding-mismatch'
      throw err
    }
    const nextBudget = makeBudget()
    live.state = makeState({ sources: [makeSource(sourceId, { authorized: true, status: 'ok', bindingDigest: expectedBinding }, {})] })
    live.state.sources[0].budget = nextBudget
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  const confirm0 = oneByAttr(dialog, 'data-quota-action', 'confirm-authorize')
  confirm0.props.onClick()
  await settle(60)
  eq(a.authorizeCalls.length, 1, 'exactly one authorization POST on first confirm')
  eq(a.authorizeCalls[0], { sourceId: 'acme-balance', expectedBinding: D0 }, 'POST submits the frozen expectedBinding, not the background digest')
  const authReqs = a.requests.filter((r) => r.method === 'POST' && r.url === API + '/authorize')
  eq(authReqs.length, 1, 'one POST /authorize')
  eq(authReqs[0].body, { sourceId: 'acme-balance', expectedBinding: D0 }, 'request body carries frozen expectedBinding')
  eq(authReqs[0].headers[PLUGIN_HEADER], PLUGIN_VALUE, 'authorize sends plugin header')
  await settle(40)
  tree = settings.render({})
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  const errText = todayText(oneByAttr(dialog, 'data-quota-auth-error'))
  assert(errText.includes('binding-mismatch'), 'conflict surfaces binding-mismatch: ' + errText)
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, true, 'stale confirm disabled after 409')
  assert(byAttr(dialog, 'data-quota-action', 'reconfirm-authorize').length === 1, 'explicit reconfirm offered')
  eq(a.authorizeCalls.length, 1, 'no automatic retry after binding-mismatch')
  eq(a.requests.filter((r) => r.method === 'POST' && r.url === API + '/authorize').length, 1, 'no second POST /authorize')
  assert(live.state.sources[0].authorized === false, 'source remains unauthorized')

  // User explicitly asks to see the new declaration and re-confirms.
  oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize').props.onClick()
  await settle(20)
  tree = settings.render({})
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  dialogText = todayText(dialog)
  assert(dialogText.includes(D1) && !dialogText.includes(D0), 'reconfirm dialog shows the new digest: ' + dialogText)
  eq(a.authorizeCalls.length, 1, 'reconfirm click alone does not POST')
  oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.onClick()
  await settle(80)
  eq(a.authorizeCalls.length, 2, 'second explicit confirm POSTs once')
  eq(a.authorizeCalls[1], { sourceId: 'acme-balance', expectedBinding: D1 }, 'second confirm uses the newly displayed digest')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'dialog closes after successful authorization')
  const authRow2 = oneByAttr(tree, 'data-quota-auth-row', 'acme-balance')
  eq(authRow2.props['data-quota-auth-status'], 'authorized', 'row now shows authorized')
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let sideTree = side.render({})
  assert(sideTree !== null && todayText(sideTree).includes('705.00'), 'authorized source budget displays: ' + todayText(sideTree))

  // Revoke returns the source to unauthorized and clears the old display.
  live.onRevoke = (sourceId) => {
    live.state = makeState({ sources: [makeSource(sourceId, { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D1 })] })
    return true
  }
  const revokeBtn = oneByAttr(authRow2, 'data-quota-action', 'revoke')
  eq(revokeBtn.props['data-quota-source-id'], 'acme-balance', 'revoke targets source')
  revokeBtn.props.onClick()
  await settle(80)
  eq(a.revokeCalls.length, 1, 'one revoke call')
  eq(a.revokeCalls[0], { sourceId: 'acme-balance' }, 'revoke body sourceId')
  const revokeReq = a.requests.filter((r) => r.method === 'POST' && r.url === API + '/revoke')
  eq(revokeReq.length, 1, 'one POST /revoke')
  eq(revokeReq[0].body, { sourceId: 'acme-balance' }, 'revoke request body')
  eq(revokeReq[0].headers[PLUGIN_HEADER], PLUGIN_VALUE, 'revoke sends plugin header')
  unavailablePanel(side.render({}), 'revoked source no longer displays')
  tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'unauthorized', 'row returns to unauthorized')
})

define('authorization in-flight: offline aborts, clears dialog/display, and a late success response cannot restore', async () => {
  const D0 = 'a'.repeat(64)
  const scene = { state: makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D0 })] }) }
  const a = await boot(scene)
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({})
  await settle(40)
  tree = settings.render({})
  oneByAttr(tree, 'data-quota-action', 'authorize').props.onClick()
  await settle(20)
  tree = settings.render({})
  oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  live.onAuthorize = (sourceId, expectedBinding) => {
    live.state = makeState({ sources: [makeSource(sourceId, { authorized: true, status: 'ok', bindingDigest: expectedBinding })] })
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  const gate = installGate('POST ' + API + '/authorize', { ignoreAbort: true })
  oneByAttr(tree, 'data-quota-action', 'confirm-authorize').props.onClick()
  await waitFor(() => gate.armed, 'authorize gate armed')
  const authReq = a.requests.find((r) => r.method === 'POST' && r.url === API + '/authorize')
  assert(authReq && authReq.signal && typeof authReq.signal.aborted === 'boolean', 'authorize request has an AbortSignal')
  dispatchWindow('offline')
  await settle(30)
  eq(authReq.signal.aborted, true, 'offline aborts in-flight authorize')
  eq(hooks.getSnapshot().state, null, 'offline clears snapshot')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'offline closes/clears authorization dialog')
  eq(byAttr(tree, 'data-quota-auth-row', 'acme-balance').length, 0, 'offline clears stale authorization rows')
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  unavailablePanel(side.render({}), 'offline hides sidebar numbers')
  releaseGate('POST ' + API + '/authorize')
  await settle(80)
  eq(hooks.getSnapshot().state, null, 'late authorize success cannot restore snapshot after offline')
  unavailablePanel(side.render({}), 'late authorize response cannot restore display')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'late authorize response cannot reopen/complete dialog')
  eq(byAttr(tree, 'data-quota-auth-row', 'acme-balance').length, 0, 'late authorize response cannot restore rows')
  // Only an explicit resync after returning online shows the fresh value.
  dispatchWindow('online')
  await waitFor(() => hooks.getSnapshot().state !== null, 'resync after online')
  await settle(30)
  assert(todayText(side.render({})).includes('705.00'), 'fresh value shown only after online resync')
})

define('state read failure clears old display and pending confirmation; recovery requires resync', async () => {
  const D = 'c'.repeat(64)
  const initial = makeState({ sources: [
    makeSource('acme-balance'),
    makeSource('beta-unauth', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D }),
  ] })
  const scene = { state: initial }
  const a = await boot(scene)
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  assert(side.render({}) !== null && todayText(side.render({})).includes('705.00'), 'initial display visible')
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({})
  await settle(40)
  tree = settings.render({})
  const row = oneByAttr(tree, 'data-quota-auth-row', 'beta-unauth')
  oneByAttr(row, 'data-quota-action', 'authorize').props.onClick()
  await settle(20)
  tree = settings.render({})
  oneByAttr(tree, 'data-quota-auth-dialog', 'beta-unauth')
  // Host reports untrusted/read failure.
  live.state = makeState({ trusted: false, sources: [] })
  await hooks.pollState(); await settle(30)
  eq(hooks.getSnapshot().state, null, 'failed state read clears module snapshot')
  unavailablePanel(side.render({}), 'failed state read clears old display')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'beta-unauth').length, 0, 'failed state read closes old confirmation')
  eq(byAttr(tree, 'data-quota-auth-row', 'beta-unauth').length, 0, 'failed state read clears stale auth rows')
  // Recovery: a trusted state arrives only via a new read; the old dialog must not resurrect.
  live.state = initial
  await hooks.pollState(); await settle(30)
  assert(todayText(side.render({})).includes('705.00'), 'fresh trusted state displays again')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'beta-unauth').length, 0, 'old confirmation does not resurrect after recovery')
  assert(byAttr(tree, 'data-quota-auth-row', 'beta-unauth').length === 1, 'auth rows return from fresh state')
})

define('slot registration uses ctx.slots.inject for all four slots and works when slots are declared late', async () => {
  const a = await boot({})
  const expected = [
    ['settings.localPlugins.tab', 'ai-quota-guard'],
    ['conversation.session.panel.section', 'ai-quota-guard'],
    ['conversation.input.right', 'ai-quota-guard'],
    ['shell.overlay', 'ai-quota-guard-alert'],
  ]
  for (const [name, id] of expected) {
    assert(a.injectCalls.includes(name), 'inject called for ' + name)
    assert(slotOf(name, id), 'slot registered: ' + name + '/' + id)
  }
  // Fresh ctx where no slot is declared yet: registration must wait for inject callbacks.
  const c2 = createPluginCtx({ declared: [] })
  exportsRef.apply(c2.ctx)
  eq(c2.slots.length, 0, 'nothing registered before slots are declared')
  for (const name of ALL_SLOTS) c2.declare(name)
  const got = c2.slots.map((s) => s.meta.name + '/' + s.meta.id).sort()
  eq(got, expected.map(([n, i]) => n + '/' + i).sort(), 'all four slots appear after declaration')
  assert(ALL_SLOTS.every((name) => c2.injectCalls.filter((x) => x === name).length === 1), 'each slot injected exactly once')
  c2.dispose()
})

define('composer calls useProjection unconditionally and keeps hook order across host states', async () => {
  const scene = { state: makeState({ trusted: false }) }
  const a = await boot(scene)
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const comp = ReactUI.mount(slotOf('conversation.input.right', 'ai-quota-guard').Component)
  let calls = 0
  const useProjection = (key) => {
    calls += 1
    return fakeReact.useMemo(() => ({ next: { provider: 'acme-balance', model: 'm1' } }), [key])
  }
  let tree = comp.render({ sessionId: 's1', useProjection })
  eq(tree, null, 'hidden when host state absent')
  eq(calls, 1, 'useProjection called even when host state is absent')
  live.state = makeState({ display: { panelMode: 'detailed', composer: false } })
  await hooks.pollState(); await settle(30)
  tree = comp.render({ sessionId: 's1', useProjection })
  eq(tree, null, 'hidden when composer display disabled')
  eq(calls, 2, 'useProjection called unconditionally when composer hidden')
  live.state = makeState()
  await hooks.pollState(); await settle(30)
  tree = comp.render({ sessionId: 's1', useProjection })
  assert(tree !== null && todayText(tree).includes('705.00'), 'composer shows budget once state is trusted: ' + todayText(tree))
  eq(calls, 3, 'useProjection called once per render')
})

define('claim in flight cannot reintroduce alerts after alertsEnabled turns false', async () => {
  const redSource = makeSource('acme-balance', {}, makeBudget({ level: 'red', freeCents: -1500, gapCents: 1500 }))
  // Start healthy so the initial monitor poll opens no claim; then enter the red interval once
  // (a new risk signature) and park that in-flight claim.
  const scene = { state: makeState({ alertsEnabled: true }) }
  const a = await boot(scene)
  const live = a.scene
  await settle(40)
  live.state = makeState({ alertsEnabled: true, sources: [redSource] })
  live.alerts = [makeAlert({ gapCents: 1500, freeCents: -1500 })]
  // Park the claim produced by the initial poll.
  const gate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true })
  // Trigger another poll so a claim is definitely issued while state alertsEnabled is true.
  const poll = hooks.pollState()
  await poll; await waitFor(() => gate.armed, 'claim gate armed')
  // While claim is in flight, manual refresh returns alertsEnabled:false and clears alerts.
  live.onTrigger = () => {
    live.state = makeState({ alertsEnabled: false, sources: [redSource] })
    return { reason: 'manual', started: ['acme-balance'], skipped: [] }
  }
  const refreshed = await hooks.refreshNow('manual')
  eq(refreshed.ok, true, 'manual refresh accepted')
  eq(hooks.getSnapshot().alerts.length, 0, 'disabled alerts cleared immediately')
  // Late claim success arrives with an alert; it must be discarded.
  releaseGate('POST ' + API + '/alerts/claim')
  await settle(60)
  eq(hooks.getSnapshot().alerts.length, 0, 'late claim cannot store alerts while alertsEnabled is false')
  const overlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  eq(overlay.render({}), null, 'late claim cannot pop alert dialog while alertsEnabled is false')
  eq(hooks.getSnapshot().state.alertsEnabled, false, 'host alertsEnabled remains false')
})

define('overlapping polls: a late older /state response cannot overwrite a newer snapshot', async () => {
  const scene = { state: makeState() }
  const a = await boot(scene)
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const gate = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const p1 = hooks.pollState()
  await waitFor(() => gate.armed, 'first poll parked')
  live.state = makeState({ sources: [makeSource('acme-balance', {}, makeBudget({ freeCents: 12345 }))] })
  const p2 = hooks.pollState()
  await p2; await settle(20)
  eq(hooks.getSnapshot().state.sources[0].budget.freeCents, 12345, 'newer poll snapshot accepted')
  releaseGate('GET ' + API + '/state')
  await p1; await settle(20)
  eq(hooks.getSnapshot().state.sources[0].budget.freeCents, 12345, 'late older poll response discarded')
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  assert(todayText(side.render({})).includes('123.45') && !todayText(side.render({})).includes('705.00'), 'display keeps newer value')
})

define('refresh failure clears old display; offline aborts in-flight refresh', async () => {
  const scene = { state: makeState() }
  const a = await boot(scene)
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  assert(todayText(side.render({})).includes('705.00'), 'initial value visible')
  // Failure path: rejected refresh request clears old display.
  const gate = installGate('POST ' + API + '/refresh')
  const button = oneByAttr(side.render({}), 'data-quota-action', 'refresh-quota')
  button.props.onClick()
  await waitFor(() => gate.armed, 'refresh gate armed')
  const refreshReq = a.requests.filter((r) => r.method === 'POST' && r.url === API + '/refresh').pop()
  assert(refreshReq && refreshReq.signal, 'refresh request carries an AbortSignal')
  gate.reject(new Error('network-down'))
  delete a.gates['POST ' + API + '/refresh']
  await settle(60)
  eq(hooks.getSnapshot().state, null, 'refresh failure clears snapshot')
  unavailablePanel(side.render({}), 'refresh failure clears old display')
  // Abort path: offline while refresh is parked aborts the signal and clears display.
  await hooks.pollState(); await settle(30)
  assert(todayText(side.render({})).includes('705.00'), 'display restored after successful poll')
  const gate2 = installGate('POST ' + API + '/refresh', { ignoreAbort: true })
  oneByAttr(side.render({}), 'data-quota-action', 'refresh-quota').props.onClick()
  await waitFor(() => gate2.armed, 'second refresh gate armed')
  const refreshReq2 = a.requests.filter((r) => r.method === 'POST' && r.url === API + '/refresh').pop()
  dispatchWindow('offline')
  await settle(30)
  eq(refreshReq2.signal.aborted, true, 'offline aborts in-flight refresh')
  eq(hooks.getSnapshot().state, null, 'offline during refresh clears snapshot')
  unavailablePanel(side.render({}), 'offline during refresh hides display')
  releaseGate('POST ' + API + '/refresh')
  await settle(50)
  eq(hooks.getSnapshot().state, null, 'late refresh response after offline cannot restore display')
})


// ------------------------------------------------------------------ R2 regression tests (computed from verify3 A10-report.md)

define('R2-1a snapshot order: refresh success/failure rejects earlier and in-flight polls; fresh reads keep working', async () => {
  const freeState = (free) => makeState({ sources: [makeSource('acme-balance', {}, makeBudget({ freeCents: free }))] })
  const a = await boot({ state: makeState() })
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  assert(todayText(side.render({})).includes('705.00'), 'initial 705.00 shown')

  // (1) refresh success writes 123.45; an earlier poll that ignores abort arrives late and must not overwrite.
  const oldPollGate = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const pOld = hooks.pollState()
  await waitFor(() => oldPollGate.armed, 'old poll parked')
  live.onTrigger = () => { live.state = freeState(12345); return { reason: 'manual', started: ['acme-balance'], skipped: [] } }
  const r1 = await hooks.refreshNow('manual')
  eq(r1.ok, true, 'manual refresh success')
  eq(hooks.getSnapshot().state.sources[0].budget.freeCents, 12345, 'refresh wrote 12345')
  releaseGateRef(oldPollGate)
  await pOld; await settle(30)
  eq(hooks.getSnapshot().state.sources[0].budget.freeCents, 12345, 'earlier poll cannot overwrite refresh result')
  assert(todayText(side.render({})).includes('123.45') && !todayText(side.render({})).includes('705.00'), 'display keeps 123.45 after old poll')

  // (2) a poll issued while refresh is in flight with an older server reading cannot overwrite after refresh success.
  live.onTrigger = () => { live.state = freeState(22222); return { reason: 'manual', started: ['acme-balance'], skipped: [] } }
  const refreshGate = installGate('POST ' + API + '/refresh', { ignoreAbort: true })
  const pRefresh = hooks.refreshNow('manual')
  await waitFor(() => refreshGate.armed, 'refresh parked')
  live.state = freeState(11111)
  const inflightPollGate = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const pInflightPoll = hooks.pollState()
  await waitFor(() => inflightPollGate.armed, 'poll issued during refresh parked')
  releaseGateRef(refreshGate)
  const r2 = await pRefresh; await settle(20)
  eq(r2.ok, true, 'in-flight refresh success')
  eq(hooks.getSnapshot().state.sources[0].budget.freeCents, 22222, 'refresh result applied')
  releaseGateRef(inflightPollGate)
  await pInflightPoll; await settle(30)
  eq(hooks.getSnapshot().state.sources[0].budget.freeCents, 22222, 'poll issued during refresh cannot overwrite it afterwards')
  assert(todayText(side.render({})).includes('222.22') && !todayText(side.render({})).includes('111.11'), 'display keeps refresh value')

  // (3) refresh failure clears snapshot/display; an earlier parked poll must not revive it.
  live.state = freeState(22222)
  const oldPollGate2 = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const pOld2 = hooks.pollState()
  await waitFor(() => oldPollGate2.armed, 'second old poll parked')
  const failGate = installGate('POST ' + API + '/refresh', { ignoreAbort: true })
  const pFail = hooks.refreshNow('manual')
  await waitFor(() => failGate.armed, 'failing refresh parked')
  rejectGateRef(failGate, new Error('network-down'))
  const rFail = await pFail; await settle(30)
  eq(rFail.ok, false, 'refresh failure reported')
  eq(hooks.getSnapshot().state, null, 'refresh failure cleared snapshot')
  unavailablePanel(side.render({}), 'refresh failure cleared display')
  releaseGateRef(oldPollGate2)
  await pOld2; await settle(30)
  eq(hooks.getSnapshot().state, null, 'earlier poll cannot revive snapshot after refresh failure')
  unavailablePanel(side.render({}), 'earlier poll cannot revive display after refresh failure')

  // (4) normal fresh poll and subsequent refresh still work after the failure.
  await hooks.pollState(); await settle(30)
  assert(todayText(side.render({})).includes('222.22'), 'fresh poll after failure restores display')
  live.onTrigger = () => { live.state = freeState(54321); return { reason: 'manual', started: ['acme-balance'], skipped: [] } }
  const r4 = await hooks.refreshNow('manual'); await settle(20)
  eq(r4.ok, true, 'later refresh works')
  assert(todayText(side.render({})).includes('543.21') && !todayText(side.render({})).includes('222.22'), 'later refresh value shown')
})

define('R2-1b snapshot order: earlier polls cannot overwrite authorize or revoke success', async () => {
  const D0 = 'a'.repeat(64)
  const unauth = () => makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D0 })] })
  const auth = () => makeState({ sources: [makeSource('acme-balance', { authorized: true, status: 'ok', bindingDigest: D0 })] })
  const a = await boot({ state: unauth() })
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(30); tree = settings.render({})
  oneByAttr(tree, 'data-quota-action', 'authorize').props.onClick(); await settle(20)
  tree = settings.render({})
  oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')

  live.onAuthorize = (sourceId, expectedBinding) => {
    live.state = auth()
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  const oldPollGate1 = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const pOld1 = hooks.pollState()
  await waitFor(() => oldPollGate1.armed, 'unauthorized-state poll parked')
  oneByAttr(tree, 'data-quota-action', 'confirm-authorize').props.onClick()
  await settle(80)
  eq(a.authorizeCalls.length, 1, 'authorize call counted')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'dialog closes after authorize success')
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'authorized', 'authorize result applied')
  assert(todayText(side.render({})).includes('705.00'), 'authorized budget shown')
  releaseGateRef(oldPollGate1)
  await pOld1; await settle(40)
  tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'authorized', 'earlier poll cannot overwrite authorize result')
  assert(todayText(side.render({})).includes('705.00'), 'earlier poll cannot hide authorized budget')

  live.onRevoke = (sourceId) => { live.state = unauth(); return true }
  const oldPollGate2 = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const pOld2 = hooks.pollState()
  await waitFor(() => oldPollGate2.armed, 'authorized-state poll parked')
  oneByAttr(tree, 'data-quota-action', 'revoke').props.onClick()
  await settle(80)
  eq(a.revokeCalls.length, 1, 'revoke call counted')
  tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'unauthorized', 'revoke result applied')
  unavailablePanel(side.render({}), 'revoked budget hidden')
  releaseGateRef(oldPollGate2)
  await pOld2; await settle(40)
  tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'unauthorized', 'earlier poll cannot overwrite revoke result')
  unavailablePanel(side.render({}), 'earlier poll cannot revive revoked budget')
})

define('R2-2 claim generation: true->false->true invalidates old claim, keeps new claim busy, new claim alerts once', async () => {
  const redState = (alertsEnabled, gap) => makeState({ alertsEnabled, sources: [makeSource('acme-balance', {}, makeBudget({ level: 'red', freeCents: -gap, gapCents: gap }))] })
  const a = await boot({ state: redState(true) })
  const live = a.scene
  await settle(50)
  live.state = redState(true, 4321)
  live.onClaim = () => ({ alerts: [makeAlert({ gapCents: 4321, freeCents: -4321 })], today: TODAY })
  const oldGate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true, once: true })
  await hooks.pollState()
  await waitFor(() => oldGate.armed, 'old claim parked')
  eq(hooks.getSnapshot().alerts.length, 0, 'old claim not landed while parked')
  const overlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  eq(overlay.render({}), null, 'no popup while old claim parked')

  // Alerts are disabled while old claim is in flight: clear alerts and invalidate the old claim.
  live.onTrigger = () => { live.state = redState(false, 4321); return { reason: 'manual', started: ['acme-balance'], skipped: [] } }
  const r = await hooks.refreshNow('manual'); await settle(30)
  eq(r.ok, true, 'refresh disabling alerts ok')
  eq(hooks.getSnapshot().state.alertsEnabled, false, 'host alertsEnabled false adopted')
  eq(hooks.getSnapshot().alerts.length, 0, 'disabling alerts clears them')
  eq(hooks.getSnapshot().claiming, false, 'disabling alerts releases claiming')
  eq(overlay.render({}), null, 'disabled alerts hide overlay')

  // Re-enable alerts: a new claim starts and parks on a fresh gate while the old one is still parked.
  live.state = redState(true, 2222)
  live.onClaim = () => ({ alerts: [makeAlert({ gapCents: 2222, freeCents: -2222 })], today: TODAY })
  const newGate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true })
  await hooks.pollState()
  await waitFor(() => newGate.armed, 'new claim parked after re-enable')
  eq(hooks.getSnapshot().claiming, true, 'new claim sets claiming')

  // Old claim completes late: discarded, popup stays hidden, new claim's claiming is untouched.
  releaseGateRef(oldGate)
  await settle(40)
  eq(hooks.getSnapshot().alerts.length, 0, 'old late claim does not land after reopen')
  eq(overlay.render({}), null, 'old late claim does not popup after reopen')
  eq(hooks.getSnapshot().claiming, true, 'old finally does not clear new claim claiming')

  // New claim lands once and alerts once.
  releaseGateRef(newGate)
  await settle(40)
  eq(hooks.getSnapshot().alerts.length, 1, 'new claim lands one alert')
  eq(hooks.getSnapshot().claiming, false, 'new claim finished')
  const shown = overlay.render({})
  assert(shown !== null, 'new alert overlay shown')
  const shownText = todayText(shown)
  assert(shownText.includes('22.22') && !shownText.includes('43.21'), 'overlay shows the new alert only: ' + shownText)
  eq(byAttr(shown, 'role', 'dialog').length, 1, 'exactly one alert dialog')
})

define('R2-3a auth busy: authorize in-flight offline resets busy, new revoke allowed, old finally cannot clear new busy', async () => {
  const D0 = 'a'.repeat(64)
  const unauth = () => makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D0 })] })
  const auth = () => makeState({ sources: [makeSource('acme-balance', { authorized: true, status: 'ok', bindingDigest: D0 })] })
  const a = await boot({ state: unauth() })
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(30); tree = settings.render({})
  oneByAttr(tree, 'data-quota-action', 'authorize').props.onClick(); await settle(20)
  tree = settings.render({})
  oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  live.onAuthorize = (sourceId, expectedBinding) => {
    live.state = auth()
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  const authGate = installGate('POST ' + API + '/authorize', { ignoreAbort: true })
  oneByAttr(tree, 'data-quota-action', 'confirm-authorize').props.onClick()
  await waitFor(() => authGate.armed, 'authorize gate armed')
  tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-action', 'confirm-authorize').props.disabled, true, 'confirm disabled while authorize pending')

  dispatchWindow('offline'); await settle(30)
  eq(hooks.getSnapshot().state, null, 'offline clears snapshot')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'offline closes authorize dialog')
  eq(byAttr(tree, 'data-quota-auth-row', 'acme-balance').length, 0, 'offline clears authorization rows')

  dispatchWindow('online')
  await waitFor(() => hooks.getSnapshot().state !== null, 'online trusted resync')
  await settle(30)
  tree = settings.render({})
  let row = oneByAttr(tree, 'data-quota-auth-row', 'acme-balance')
  eq(row.props['data-quota-auth-status'], 'authorized', 'resync shows server-side authorized result')
  let revokeBtn = oneByAttr(row, 'data-quota-action', 'revoke')
  eq(revokeBtn.props.disabled, false, 'revoke button is usable after offline recovery')

  live.onRevoke = (sourceId) => { live.state = unauth(); return true }
  const revokeGate = installGate('POST ' + API + '/revoke', { ignoreAbort: true })
  revokeBtn.props.onClick()
  await waitFor(() => revokeGate.armed, 'revoke gate armed')
  // Old authorize response arrives late while the new revoke is in flight.
  releaseGateRef(authGate); await settle(40)
  tree = settings.render({})
  revokeBtn = oneByAttr(tree, 'data-quota-action', 'revoke')
  eq(revokeBtn.props.disabled, true, 'new revoke stays busy when old authorize finally finishes')

  releaseGateRef(revokeGate); await settle(40)
  tree = settings.render({})
  row = oneByAttr(tree, 'data-quota-auth-row', 'acme-balance')
  eq(row.props['data-quota-auth-status'], 'unauthorized', 'revoke result applied')
  eq(a.revokeCalls.length, 1, 'one revoke call')
  const authBtn = oneByAttr(row, 'data-quota-action', 'authorize')
  eq(authBtn.props.disabled, false, 'authorize button is usable after recovery and revoke completion')
  authBtn.props.onClick(); await settle(20)
  tree = settings.render({})
  assert(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length === 1, 'authorization can be started again after recovery')
})

define('R2-3b auth busy: state read failure/untrusted during auth resets busy after recovery, late auth cannot reopen', async () => {
  const D0 = 'a'.repeat(64)
  const unauth = () => makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: D0 })] })
  const auth = () => makeState({ sources: [makeSource('acme-balance', { authorized: true, status: 'ok', bindingDigest: D0 })] })
  const a = await boot({ state: unauth() })
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(30); tree = settings.render({})
  oneByAttr(tree, 'data-quota-action', 'authorize').props.onClick(); await settle(20)
  tree = settings.render({})
  oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  live.onAuthorize = (sourceId, expectedBinding) => {
    live.state = auth()
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  const authGate = installGate('POST ' + API + '/authorize', { ignoreAbort: true })
  oneByAttr(tree, 'data-quota-action', 'confirm-authorize').props.onClick()
  await waitFor(() => authGate.armed, 'authorize gate armed')

  // A poll returns an untrusted state while the authorize request is still in flight.
  live.state = makeState({ trusted: false, sources: [] })
  await hooks.pollState(); await settle(30)
  eq(hooks.getSnapshot().state, null, 'untrusted poll clears snapshot')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'untrusted poll closes dialog')
  eq(byAttr(tree, 'data-quota-auth-row', 'acme-balance').length, 0, 'untrusted poll clears rows')

  live.state = auth()
  await hooks.pollState(); await settle(30)
  tree = settings.render({})
  let row = oneByAttr(tree, 'data-quota-auth-row', 'acme-balance')
  eq(row.props['data-quota-auth-status'], 'authorized', 'recovered state authoritative')
  eq(oneByAttr(row, 'data-quota-action', 'revoke').props.disabled, false, 'buttons usable after state failure recovery')

  // Old authorize response must be ignored and cannot reopen the dialog.
  releaseGateRef(authGate); await settle(40)
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'late auth response cannot reopen dialog')
  row = oneByAttr(tree, 'data-quota-auth-row', 'acme-balance')
  eq(row.props['data-quota-auth-status'], 'authorized', 'late auth response ignored')
  eq(oneByAttr(row, 'data-quota-action', 'revoke').props.disabled, false, 'buttons stay usable after late response')

  live.onRevoke = (sourceId) => { live.state = unauth(); return true }
  oneByAttr(row, 'data-quota-action', 'revoke').props.onClick(); await settle(60)
  tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'unauthorized', 'revoke works after state failure recovery')
})

define('R2-4 refresh identity: old refresh finally cannot clear new refresh busy; R3 blocked, R2 releases busy', async () => {
  const freeState = (free) => makeState({ sources: [makeSource('acme-balance', {}, makeBudget({ freeCents: free }))] })
  const a = await boot({ state: makeState() })
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  const refreshPosts = () => a.requests.filter((r) => r.method === 'POST' && r.url === API + '/refresh')

  // R1 in flight, then offline aborts it; it stays parked because the peer ignores abort.
  live.onTrigger = () => { live.state = freeState(11111); return { reason: 'manual', started: ['acme-balance'], skipped: [] } }
  const gate1 = installGate('POST ' + API + '/refresh', { ignoreAbort: true })
  const pR1 = hooks.refreshNow('manual')
  await waitFor(() => gate1.armed, 'R1 parked')
  eq(refreshPosts().length, 1, 'R1 sent')

  dispatchWindow('offline'); await settle(20)
  eq(hooks.getSnapshot().state, null, 'offline clears display')
  dispatchWindow('online')
  await waitFor(() => hooks.getSnapshot().state !== null, 'online resync')
  await settle(30)
  assert(todayText(side.render({})).includes('111.11'), 'online resync shows R1 server value')

  // R2 starts while R1 is still parked.
  live.onTrigger = () => { live.state = freeState(22222); return { reason: 'manual', started: ['acme-balance'], skipped: [] } }
  const gate2 = installGate('POST ' + API + '/refresh', { ignoreAbort: true })
  const pR2 = hooks.refreshNow('manual')
  await waitFor(() => gate2.armed, 'R2 parked')
  eq(refreshPosts().length, 2, 'R2 sent')

  // R1's response arrives late (rejected as stale); its finally must not release R2's busy flag.
  releaseGateRef(gate1); await pR1; await settle(40)
  let r3Result = null
  const pR3 = hooks.refreshNow('manual').then((v) => { r3Result = v })
  await settle(20)
  eq(refreshPosts().length, 2, 'R3 while R2 in flight sends no extra POST')
  assert(r3Result && r3Result.ok === false && r3Result.error && r3Result.error.code === 'busy', 'R3 rejected as busy while R2 remains in flight')

  // R2 finishes normally and releases busy for a later refresh.
  releaseGateRef(gate2)
  const r2 = await pR2; await settle(30)
  eq(r2.ok, true, 'R2 success')
  assert(todayText(side.render({})).includes('222.22'), 'R2 value displayed')
  live.onTrigger = () => { live.state = freeState(33333); return { reason: 'manual', started: ['acme-balance'], skipped: [] } }
  const r4 = await hooks.refreshNow('manual'); await settle(30)
  eq(r4.ok, true, 'R4 success after R2 completion')
  eq(refreshPosts().length, 3, 'R4 sent after R2 released busy')
  assert(todayText(side.render({})).includes('333.33'), 'R4 value displayed')
})

define('R2-5 reconfirm authorization forces GET /state, shows fresh D2, stale poll cannot overwrite, confirm submits D2 once', async () => {
  const D0 = 'a'.repeat(64)
  const D1 = 'b'.repeat(64)
  const D2 = 'c'.repeat(64)
  const unauth = (digest) => makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: digest })] })
  const a = await boot({ state: unauth(D0) })
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(30); tree = settings.render({})
  oneByAttr(tree, 'data-quota-action', 'authorize').props.onClick(); await settle(20)
  tree = settings.render({})
  let dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  assert(todayText(dialog).includes(D0), 'initial dialog freezes D0')

  // Server declaration moved to D1 without a client poll; confirming frozen D0 gets a real 409.
  live.state = unauth(D1)
  live.onAuthorize = (sourceId, expectedBinding) => {
    const cur = live.state.sources.find((x) => x.id === sourceId)
    if (!cur || cur.bindingDigest !== expectedBinding) {
      const err = new Error('fixture binding changed')
      err.code = 'binding-mismatch'
      throw err
    }
    live.state = makeState({ sources: [makeSource(sourceId, { authorized: true, status: 'ok', bindingDigest: expectedBinding })] })
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.onClick()
  await settle(60)
  eq(a.authorizeCalls.length, 1, 'first confirm attempted once')
  tree = settings.render({})
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  const conflictText = todayText(dialog)
  assert(conflictText.includes(D0) && conflictText.includes('binding-mismatch'), '409 keeps frozen digest and surfaces conflict: ' + conflictText)
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, true, 'confirm disabled after 409')

  // A stale poll captures D1 while the server is already at D2; it stays parked.
  const oldPollGate = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const pOld = hooks.pollState()
  await waitFor(() => oldPollGate.armed, 'stale D1 poll parked')
  live.state = unauth(D2)
  const getStates = () => a.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length
  const getCountBefore = getStates()
  const rereadGate = installGate('GET ' + API + '/state', { ignoreAbort: true })
  oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize').props.onClick()
  await waitFor(() => rereadGate.armed, 'reconfirm GET /state parked')
  eq(getStates(), getCountBefore + 1, 'reconfirm issues a real GET /state')
  tree = settings.render({})
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, true, 'confirm disabled while reread GET pending')
  eq(oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize').props.disabled, true, 'reconfirm disabled while reread GET pending')
  oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.onClick(); await settle(20)
  eq(a.authorizeCalls.length, 1, 'no authorize POST while reread GET pending')
  eq(byAttr(dialog, 'data-quota-auth-digest', D2).length, 0, 'D2 not displayed before GET resolves')

  releaseGateRef(rereadGate); await settle(60)
  tree = settings.render({})
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  const rereadText = todayText(dialog)
  assert(rereadText.includes(D2) && !rereadText.includes(D0), 'dialog shows freshly read D2: ' + rereadText)
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, false, 'confirm enabled for displayed D2')
  eq(a.authorizeCalls.length, 1, 'successful reread alone sends no authorization POST')

  // Old D1 poll arrives after the newer reread: discarded, dialog keeps D2.
  releaseGateRef(oldPollGate)
  await pOld; await settle(40)
  eq(hooks.getSnapshot().state.sources[0].bindingDigest, D2, 'stale poll cannot overwrite newer reread snapshot')
  tree = settings.render({})
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  const afterOldText = todayText(dialog)
  assert(afterOldText.includes(D2) && !afterOldText.includes(D1), 'dialog still shows D2 after stale poll arrives: ' + afterOldText)

  // Explicit second confirm submits D2 exactly once and succeeds.
  oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.onClick()
  await settle(80)
  eq(a.authorizeCalls.length, 2, 'second POST only after explicit confirm')
  eq(a.authorizeCalls[1], { sourceId: 'acme-balance', expectedBinding: D2 }, 'confirm submits freshly displayed D2')
  eq(a.requests.filter((r) => r.method === 'POST' && r.url === API + '/authorize').length, 2, 'one 409 POST plus one D2 success POST')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'dialog closes after D2 authorization succeeds')
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'authorized', 'row shows authorized')
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  assert(todayText(side.render({})).includes('705.00'), 'authorized budget displayed')
})

define('R2-5b reconfirm GET failure keeps frozen digest and disables confirm; explicit retry reads fresh D2', async () => {
  const D0 = 'a'.repeat(64)
  const D1 = 'b'.repeat(64)
  const D2 = 'c'.repeat(64)
  const unauth = (digest) => makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: digest })] })
  const a = await boot({ state: unauth(D0) })
  const live = a.scene
  await hooks.pollState(); await settle(30)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(30); tree = settings.render({})
  oneByAttr(tree, 'data-quota-action', 'authorize').props.onClick(); await settle(20)
  tree = settings.render({})
  let dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  live.state = unauth(D1)
  live.onAuthorize = (sourceId, expectedBinding) => {
    const cur = live.state.sources.find((x) => x.id === sourceId)
    if (!cur || cur.bindingDigest !== expectedBinding) {
      const err = new Error('fixture binding changed')
      err.code = 'binding-mismatch'
      throw err
    }
    live.state = makeState({ sources: [makeSource(sourceId, { authorized: true, status: 'ok', bindingDigest: expectedBinding })] })
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.onClick(); await settle(60)
  eq(a.authorizeCalls.length, 1, 'first confirm 409')
  tree = settings.render({}); dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  live.state = unauth(D2)
  const failGate = installGate('GET ' + API + '/state', { ignoreAbort: true })
  oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize').props.onClick()
  await waitFor(() => failGate.armed, 'reread GET parked for failure')
  rejectGateRef(failGate, new Error('state-read-failed'))
  await settle(60)
  tree = settings.render({}); dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  const failedText = todayText(dialog)
  assert(failedText.includes(D0) && !failedText.includes(D2), 'failed reread keeps frozen digest: ' + failedText)
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, true, 'confirm disabled after failed reread')
  eq(byAttr(dialog, 'data-quota-auth-error').length, 1, 'reread failure error shown')
  const retryBtn = oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize')
  eq(retryBtn.props.disabled, false, 'explicit reread retry available')
  eq(a.authorizeCalls.length, 1, 'failed reread sends no authorize POST')

  // Explicit retry performs another GET /state and shows D2.
  retryBtn.props.onClick(); await settle(60)
  tree = settings.render({}); dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'acme-balance')
  const retryText = todayText(dialog)
  assert(retryText.includes(D2) && !retryText.includes(D0), 'retry shows freshly read D2: ' + retryText)
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, false, 'confirm enabled after retry')
  oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.onClick(); await settle(80)
  eq(a.authorizeCalls.length, 2, 'explicit confirm after retry POSTs once')
  eq(a.authorizeCalls[1], { sourceId: 'acme-balance', expectedBinding: D2 }, 'confirm after retry submits D2')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-dialog', 'acme-balance').length, 0, 'dialog closes after retried authorization success')
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'authorized', 'row shows authorized after retry')
})

define('R2-D1a red claim in flight is invalidated by fresh green state; late old claim cannot land or disturb a new red claim', async () => {
  const redState = (gap) => makeState({ alertsEnabled: true, sources: [makeSource('acme-balance', {}, makeBudget({ level: 'red', freeCents: -gap, gapCents: gap }))] })
  const greenState = () => makeState({ alertsEnabled: true, sources: [makeSource('acme-balance')] })
  const a = await boot({ state: redState(4321), alerts: [] })
  const live = a.scene
  await settle(30)
  live.onClaim = () => ({ alerts: [makeAlert({ gapCents: 4321, freeCents: -4321 })], today: TODAY })
  const oldGate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true, once: true })
  await hooks.pollState()
  await waitFor(() => oldGate.armed, 'old red claim parked')
  const overlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  eq(overlay.render({}), null, 'no alert before the old claim lands')

  // Budget recovers to fresh, usable green while alerts stay enabled.
  live.state = greenState()
  live.alerts = []
  live.onClaim = () => ({ alerts: [], today: TODAY })
  await hooks.pollState(); await settle(50)
  let snap = hooks.getSnapshot()
  eq(snap.state.sources[0].budget.level, 'green', 'green snapshot adopted')
  eq(snap.alerts.length, 0, 'no old alert before release')
  eq(snap.claiming, false, 'old claim invalidated so recovery is not stuck busy')
  eq(overlay.render({}), null, 'no popup in green state')
  assert(side.render({}) !== null && todayText(side.render({})).includes('705.00') && !todayText(side.render({})).includes('43.21'), 'sidebar shows fresh green amount only')

  // A later red state starts its own claim; the parked old claim finally arrives while it is in flight.
  live.state = redState(2222)
  live.onClaim = () => ({ alerts: [makeAlert({ gapCents: 2222, freeCents: -2222 })], today: TODAY })
  const newGate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true })
  await hooks.pollState()
  await waitFor(() => newGate.armed, 'new red claim parked')
  eq(hooks.getSnapshot().claiming, true, 'new red claim is in flight')
  releaseGateRef(oldGate); await settle(60)
  snap = hooks.getSnapshot()
  eq(snap.alerts.length, 0, 'late old red claim cannot land after budget recovered')
  eq(overlay.render({}), null, 'late old red claim cannot popup')
  eq(snap.claiming, true, 'old finally cannot clear the new claim busy flag')

  releaseGateRef(newGate); await settle(60)
  snap = hooks.getSnapshot()
  eq(snap.alerts.length, 1, 'new red claim lands exactly once')
  eq(snap.claiming, false, 'new red claim completes')
  const shown = overlay.render({})
  assert(shown !== null, 'new red overlay shown')
  const shownText = todayText(shown)
  assert(shownText.includes('22.22') && !shownText.includes('43.21'), 'overlay renders the new gap only: ' + shownText)
  eq(byAttr(shown, 'role', 'dialog').length, 1, 'exactly one alert dialog')
})

define('R2-D1b displayed old red alert clears after healthy snapshot; mismatched claim amounts and stale level are rejected at read time', async () => {
  const redState = (gap) => makeState({ alertsEnabled: true, sources: [makeSource('acme-balance', {}, makeBudget({ level: 'red', freeCents: -gap, gapCents: gap }))] })
  const redAlert = (gap) => makeAlert({ gapCents: gap, freeCents: -gap })
  const a = await boot({ state: redState(4321), alerts: [redAlert(4321)] })
  const live = a.scene
  await hooks.pollState(); await settle(50)
  const overlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  eq(hooks.getSnapshot().alerts.length, 1, 'baseline red alert displayed')
  assert(overlay.render({}) !== null && todayText(overlay.render({})).includes('43.21'), 'baseline overlay shows the red gap')

  // Healthy fresh snapshot clears the already displayed red alert.
  live.state = makeState({ alertsEnabled: true, sources: [makeSource('acme-balance')] })
  live.alerts = []
  live.onClaim = () => ({ alerts: [], today: TODAY })
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().state.sources[0].budget.level, 'green', 'healthy snapshot accepted')
  eq(hooks.getSnapshot().alerts.length, 0, 'old displayed alert removed after healthy snapshot')
  eq(overlay.render({}), null, 'overlay hidden after healthy snapshot')
  assert(todayText(side.render({})).includes('705.00') && !todayText(side.render({})).includes('43.21'), 'sidebar no longer shows old red gap')

  // Red claim carrying amounts that do not match the current budget is rejected.
  live.state = redState(4321)
  live.onClaim = () => ({ alerts: [redAlert(9999)], today: TODAY })
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'claim with mismatched gap/free amounts is rejected')
  eq(overlay.render({}), null, 'mismatched claim cannot popup')

  // A matching claim lands once for the current red budget.
  live.onClaim = () => ({ alerts: [redAlert(4321)], today: TODAY })
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 1, 'matching red alert accepted')
  assert(overlay.render({}) !== null && todayText(overlay.render({})).includes('43.21'), 'matching overlay shows 43.21')

  // Existing stored alert is revalidated against a newer red budget with a different gap.
  live.state = redState(1500)
  live.onClaim = () => ({ alerts: [redAlert(1500)], today: TODAY })
  await hooks.pollState(); await settle(60)
  const snap = hooks.getSnapshot()
  eq(snap.state.sources[0].budget.gapCents, 1500, 'new red budget adopted')
  eq(snap.alerts.length, 1, 'only the alert matching the new budget remains')
  eq(snap.alerts[0].gapCents, 1500, 'stale amount alert replaced by matching current alert')
  const shown = overlay.render({})
  assert(shown !== null, 'overlay shown for current red budget')
  const shownText = todayText(shown)
  assert(shownText.includes('15.00') && !shownText.includes('43.21'), 'overlay renders current budget amounts only: ' + shownText)
})

async function runR2D2(mode) {
  const D0 = 'a'.repeat(64)
  const D1 = 'b'.repeat(64)
  const D2 = 'c'.repeat(64)
  const redBudget = makeBudget({ level: 'red', freeCents: -4321, gapCents: 4321 })
  const redAlert = makeAlert({ gapCents: 4321, freeCents: -4321 })
  const betaSource = (digest) => makeSource('beta-balance', { authorized: false, status: 'unauthorized', budget: null, bindingDigest: digest })
  const stateFor = (digest) => makeState({ sources: [makeSource('acme-balance', { bindingDigest: D0 }, redBudget), betaSource(digest)], alerts: [redAlert] })
  const a = await boot({ state: stateFor(D0), alerts: [redAlert] })
  const live = a.scene
  await hooks.pollState(); await settle(60)
  eq(hooks.getSnapshot().alerts.length, 1, mode + ': baseline red alert landed')
  const overlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  assert(overlay.render({}) !== null && todayText(overlay.render({})).includes('43.21'), mode + ': baseline overlay visible')
  assert(side.render({}) !== null && todayText(side.render({})).includes('43.21'), mode + ': baseline sidebar shows red gap')
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(30); tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-row', 'acme-balance').length, 1, mode + ': acme row baseline')
  eq(byAttr(tree, 'data-quota-auth-row', 'beta-balance').length, 1, mode + ': beta row baseline')
  oneByAttr(tree, 'data-quota-action', 'authorize').props.onClick(); await settle(20)
  tree = settings.render({})
  let dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'beta-balance')
  assert(todayText(dialog).includes(D0), mode + ': dialog initially freezes D0')

  // Declaration moved to D1 without a client poll; confirming frozen D0 gets a real 409.
  live.state = stateFor(D1)
  live.onAuthorize = (sourceId, expectedBinding) => {
    const cur = live.state.sources.find((x) => x.id === sourceId)
    if (!cur || cur.bindingDigest !== expectedBinding) {
      const err = new Error('fixture binding changed')
      err.code = 'binding-mismatch'
      throw err
    }
    live.state = makeState({ sources: [makeSource('acme-balance', { bindingDigest: D0 }, redBudget), makeSource(sourceId, { authorized: true, status: 'ok', bindingDigest: expectedBinding })] })
    return { reason: 'manual', started: [sourceId], skipped: [], binding: expectedBinding }
  }
  oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.onClick(); await settle(60)
  eq(a.authorizeCalls.length, 1, mode + ': first confirm attempted once')
  tree = settings.render({}); dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'beta-balance')
  assert(todayText(dialog).includes('binding-mismatch'), mode + ': 409 surfaced')
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, true, mode + ': confirm disabled after 409')
  eq(hooks.getSnapshot().alerts.length, 1, mode + ': old alert still present before reread failure')
  assert(todayText(side.render({})).includes('43.21'), mode + ': old amount still present before reread failure')

  // Park an older trusted red poll and a red claim, both produced before the failed reread.
  live.onClaim = () => ({ alerts: [redAlert], today: TODAY })
  // A new red gap is a fresh risk interval for the client's same-interval claim dedupe, so the
  // suspended claim below is a genuinely old in-flight request from before the failed reread.
  const parkedRedBudget = makeBudget({ level: 'red', freeCents: -4322, gapCents: 4322 })
  live.state = makeState({ sources: [makeSource('acme-balance', { bindingDigest: D0 }, parkedRedBudget), betaSource(D1)], alerts: [redAlert] })
  const oldPollGate = installGate('GET ' + API + '/state', { ignoreAbort: true, once: true })
  const oldPoll = hooks.pollState()
  await waitFor(() => oldPollGate.armed, mode + ': old trusted poll parked')
  const oldClaimGate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true })
  await hooks.pollState()
  await waitFor(() => oldClaimGate.armed, mode + ': old red claim parked')
  assert(todayText(side.render({})).includes('43.22'), mode + ': red display visible while old claim parked')

  // Force reread /state to fail: HTTP error or untrusted payload.
  if (mode === 'reread-http-error') live.failState = true
  else live.state = makeState({ trusted: false, sources: [], alerts: [] })
  oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize').props.onClick(); await settle(90)
  if (mode === 'reread-http-error') live.failState = false

  let snap = hooks.getSnapshot()
  eq(snap.state, null, mode + ': failed reread clears snapshot (fail-closed)')
  eq(snap.alerts.length, 0, mode + ': failed reread clears alerts')
  unavailablePanel(side.render({}), mode + ': failed reread clears sidebar amounts')
  eq(overlay.render({}), null, mode + ': failed reread clears alert overlay')
  tree = settings.render({})
  eq(byAttr(tree, 'data-quota-auth-row', 'acme-balance').length, 0, mode + ': old acme authorization row cleared')
  eq(byAttr(tree, 'data-quota-auth-row', 'beta-balance').length, 0, mode + ': old beta authorization row cleared')
  dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'beta-balance')
  const failedText = todayText(dialog)
  assert(failedText.includes(D0) && !failedText.includes(D1), mode + ': failed reread keeps frozen digest only: ' + failedText)
  assert(failedText.includes(mode === 'reread-http-error' ? '[state-failed]' : '[untrusted]'), mode + ': failure reason surfaced: ' + failedText)
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, true, mode + ': confirm stays disabled')
  eq(oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize').props.disabled, false, mode + ': explicit reread retry remains available')
  eq(a.authorizeCalls.length, 1, mode + ': failed reread sends no authorize POST')
  assert(!todayText(tree).includes('43.21') && !todayText(tree).includes('43.22'), mode + ': settings page shows no old amount after failure')

  // Explicit retry returns fresh trusted state with new D2 and healthy amounts.
  live.alerts = []
  live.onClaim = () => ({ alerts: [], today: TODAY })
  live.state = makeState({ sources: [makeSource('acme-balance', { bindingDigest: D0 }), betaSource(D2)], alerts: [] })
  oneByAttr(dialog, 'data-quota-action', 'reconfirm-authorize').props.onClick(); await settle(90)
  await waitFor(() => hooks.getSnapshot().state !== null, mode + ': trusted retry restores snapshot')
  tree = settings.render({}); dialog = oneByAttr(tree, 'data-quota-auth-dialog', 'beta-balance')
  const retryText = todayText(dialog)
  assert(retryText.includes(D2) && !retryText.includes(D0), mode + ': trusted retry shows fresh D2: ' + retryText)
  eq(oneByAttr(dialog, 'data-quota-action', 'confirm-authorize').props.disabled, false, mode + ': confirm enabled after trusted retry')
  const restored = side.render({})
  assert(restored !== null && todayText(restored).includes('705.00') && !todayText(restored).includes('43.21'), mode + ': trusted retry restores fresh display only: ' + (restored ? todayText(restored) : 'null'))
  eq(overlay.render({}), null, mode + ': no stale alert resurrected after retry')

  // Release the older trusted red poll and red claim: neither may overwrite/revive the fresh trusted state.
  releaseGateRef(oldPollGate)
  releaseGateRef(oldClaimGate)
  await oldPoll; await settle(90)
  snap = hooks.getSnapshot()
  assert(snap.state !== null && snap.state.sources.some((s) => s.id === 'beta-balance' && s.bindingDigest === D2), mode + ': late old poll cannot overwrite fresh D2 snapshot')
  const acme = snap.state.sources.find((s) => s.id === 'acme-balance')
  assert(acme && acme.budget && acme.budget.level === 'green' && acme.budget.freeCents === 70500, mode + ': fresh green budget preserved')
  eq(snap.alerts.length, 0, mode + ': late old red claim cannot revive alerts')
  eq(snap.claiming, false, mode + ': new empty claim completes; old finally cannot corrupt busy state')
  eq(overlay.render({}), null, mode + ': late old claim cannot popup stale gap')
  const finalSide = side.render({})
  assert(finalSide !== null && todayText(finalSide).includes('705.00') && !todayText(finalSide).includes('43.21') && !todayText(finalSide).includes('43.22'), mode + ': sidebar remains fresh after late responses')
  tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-auth-row', 'acme-balance').props['data-quota-auth-status'], 'authorized', mode + ': fresh auth rows restored')
  eq(byAttr(tree, 'data-quota-auth-dialog', 'beta-balance').length, 1, mode + ': frozen dialog remains for fresh D2')
}

define('R2-D2a forced reread HTTP failure clears old numbers/rows/overlay, keeps frozen confirm only, trusted retry recovers', async () => {
  await runR2D2('reread-http-error')
})

define('R2-D2b forced reread untrusted state clears old numbers/rows/overlay, keeps frozen confirm only, trusted retry recovers', async () => {
  await runR2D2('reread-untrusted')
})

// ============================================================================ A10 R4 (task-15)
// 阻断1：触零红档 0/0 是合法预算关系；不一致关系、错币种/来源、迟到旧回包仍拒绝。
define('R4-1 read-time RED validation accepts trustworthy 0/0 red alerts and rejects inconsistent or mismatched amounts at claim and display time', async () => {
  const redBudget = (gap, free, over = {}) => makeBudget(Object.assign({ level: 'red', gapCents: gap, freeCents: free }, over))
  const redState = (budget) => makeState({ sources: [makeSource('acme-balance', {}, budget)] })
  const alert = (over = {}) => makeAlert(Object.assign({ gapCents: 0, freeCents: 0 }, over))
  const claimPosts = () => active.requests.filter((r) => r.method === 'POST' && r.url === API + '/alerts/claim').length
  const mountOverlay = () => ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)

  // 0/0 direct acceptance from a real 200 /alerts/claim response.
  await boot({ state: redState(redBudget(0, 0)), alerts: [], onClaim: () => ({ alerts: [alert()], today: TODAY }) })
  await hooks.pollState(); await waitFor(() => hooks.getSnapshot().alerts.length === 1, 'consistent 0/0 red alert accepted')
  let snap = hooks.getSnapshot()
  eq(snap.alerts.length, 1, '0/0 red alert not dropped as if gap had to be positive')
  eq(snap.alerts[0].gapCents, 0, '0/0 alert gap is zero')
  eq(snap.alerts[0].freeCents, 0, '0/0 alert free is zero')
  let overlay = mountOverlay()
  let tree = overlay.render({})
  assert(tree !== null && byAttr(tree, 'role', 'dialog').length === 1 && todayText(tree).includes('0.00'), '0/0 popup is visible with zero amounts')
  assert(claimPosts() > 0, '0/0 claim exercised through the real client path')
  // The same already-shown 0/0 alert stays valid on a repeated identical trustworthy snapshot.
  active.scene.alerts = []
  await hooks.pollState(); await settle(40)
  eq(hooks.getSnapshot().alerts.length, 1, 'consistent 0/0 shown alert retained on same snapshot')

  // A later consistent 0/0 response cannot rescue an older in-flight claim from a different risk set.
  await boot({ state: makeState({ sources: [makeSource('acme-balance')] }), alerts: [] })
  await settle(30)
  active.scene.state = redState(redBudget(1500, -1500))
  active.scene.onClaim = () => ({ alerts: [alert({ gapCents: 1500, freeCents: -1500 })], today: TODAY })
  const oldGate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true, once: true })
  await hooks.pollState()
  await waitFor(() => oldGate.armed, 'pre-touch red claim parked')
  active.scene.state = redState(redBudget(0, 0))
  active.scene.alerts = []
  active.scene.onClaim = () => ({ alerts: [alert()], today: TODAY })
  const newGate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true })
  await hooks.pollState()
  await waitFor(() => newGate.armed, '0/0 claim parked')
  eq(hooks.getSnapshot().claiming, true, '0/0 claim is in flight')
  releaseGateRef(oldGate); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'late pre-touch red alert rejected against current 0/0 budget')
  assert(mountOverlay().render({}) === null, 'late old red popup stays hidden')
  eq(hooks.getSnapshot().claiming, true, 'old late claim cannot disturb new 0/0 claim busy state')
  releaseGateRef(newGate); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 1, 'new 0/0 claim lands once')
  assert(todayText(mountOverlay().render({})).includes('0.00'), 'new zero-gap popup shown')

  // Inconsistent current budget relations (even with a matching-looking claim) are rejected.
  const badBudgets = [
    ['zero gap with negative free', 0, -100],
    ['positive gap with zero free', 100, 0],
    ['gap/free magnitudes differ', 100, -150],
    ['negative gap with positive free', -100, 100],
    ['positive free on red', 100, 100],
    ['zero gap with positive free', 0, 1],
  ]
  for (const [label, gap, free] of badBudgets) {
    await boot({ state: redState(redBudget(gap, free)), alerts: [], onClaim: () => ({ alerts: [alert({ gapCents: gap, freeCents: free })], today: TODAY }) })
    await hooks.pollState(); await settle(40)
    eq(hooks.getSnapshot().alerts.length, 0, label + ': alert rejected')
    assert(mountOverlay().render({}) === null, label + ': no popup')
  }

  // A claim whose values disagree with the current consistent 0/0 budget is rejected.
  await boot({ state: redState(redBudget(0, 0)), alerts: [], onClaim: () => ({ alerts: [alert({ gapCents: 100, freeCents: -100 })], today: TODAY }) })
  await hooks.pollState(); await settle(40)
  eq(hooks.getSnapshot().alerts.length, 0, 'non-zero claim rejected for current 0/0 budget')
  // Matching 0/0 amounts but wrong currency / identity are still rejected.
  await boot({ state: redState(redBudget(0, 0)), alerts: [], onClaim: () => ({ alerts: [alert({ currency: 'USD' })], today: TODAY }) })
  await hooks.pollState(); await settle(40)
  eq(hooks.getSnapshot().alerts.length, 0, 'wrong currency rejected')
  await boot({ state: redState(redBudget(0, 0)), alerts: [], onClaim: () => ({ alerts: [alert({ sourceId: 'other-source' })], today: TODAY }) })
  await hooks.pollState(); await settle(40)
  eq(hooks.getSnapshot().alerts.length, 0, 'unknown source identity rejected')
  const unauthorizedState = redState(redBudget(0, 0))
  unauthorizedState.sources[0].authorized = false
  await boot({ state: unauthorizedState, alerts: [], onClaim: () => ({ alerts: [alert()], today: TODAY }) })
  await hooks.pollState(); await settle(40)
  eq(hooks.getSnapshot().alerts.length, 0, 'unauthorized source rejected even at 0/0')
  eq(claimPosts(), 0, 'unauthorized last fixture never even opens a claim')
})

// 阻断2：dismissed 只在已接受的可信快照证明该源恢复安全（green/yellow + trustworthy + 时效有效）时按源清除。
define('R4-2 dismissed survives unknown/stale/offline/revoke/failure and lookalike-safe budgets; only per-source proven safe recovery clears it', async () => {
  const redBudget = (gap) => makeBudget({ level: 'red', gapCents: gap, freeCents: -gap })
  const redSource = (id, gap) => makeSource(id, {}, redBudget(gap))
  const redBoth = () => makeState({ sources: [redSource('acme-balance', 4321), redSource('beta-balance', 2000)] })
  const alertA = () => makeAlert({ sourceId: 'acme-balance', label: '虚构账单-acme-balance', gapCents: 4321, freeCents: -4321 })
  const alertB = () => makeAlert({ sourceId: 'beta-balance', label: '虚构账单-beta-balance', gapCents: 2000, freeCents: -2000 })
  const overlay = () => ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  const bothAlerts = () => ({ alerts: [alertA(), alertB()], today: TODAY })
  let snap

  await boot({ state: redBoth(), alerts: [], onClaim: bothAlerts })
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 2, 'both sources alerted')
  for (const item of hooks.getSnapshot().alerts.slice()) hooks.dismissAlert(item)
  eq(hooks.getSnapshot().alerts.length, 0, 'both dismissed')
  eq(overlay().render({}), null, 'overlay hidden after dismiss')

  // Same risk interval: host repeating the same alerts must stay suppressed.
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'same risk interval remains suppressed after dismiss')

  // Unknown observations and lookalike-safe budgets do not clear dismissed.
  const nonSafeCases = [
    ['untrusted host', () => makeState({ trusted: false, sources: [redSource('acme-balance', 4321), redSource('beta-balance', 2000)] })],
    ['acme green but not trustworthy', () => makeState({ sources: [makeSource('acme-balance', {}, { level: 'green', trustworthy: false }), redSource('beta-balance', 2000)] })],
    ['beta yellow but stale', () => makeState({ sources: [redSource('acme-balance', 4321), makeSource('beta-balance', {}, { level: 'yellow', freeCents: 50000, gapCents: 0, stale: true })] })],
    ['beta yellow but not trustworthy', () => makeState({ sources: [redSource('acme-balance', 4321), makeSource('beta-balance', {}, { level: 'yellow', freeCents: 50000, gapCents: 0, trustworthy: false })] })],
    ['beta unauthorized', () => makeState({ sources: [redSource('acme-balance', 4321), makeSource('beta-balance', { authorized: false, status: 'unauthorized', budget: null })] })],
  ]
  for (const [label, makeNonSafe] of nonSafeCases) {
    active.scene.state = makeNonSafe()
    active.scene.alerts = []
    active.scene.onClaim = () => ({ alerts: [], today: TODAY })
    await hooks.pollState(); await settle(40)
    active.scene.state = redBoth()
    active.scene.onClaim = bothAlerts
    await hooks.pollState(); await settle(50)
    eq(hooks.getSnapshot().alerts.length, 0, label + ': dismissed not cleared')
    eq(overlay().render({}), null, label + ': no popup resurrected')
  }

  // Stale freshness window (clock moved past staleAfterMs) is unknown: no clearing.
  active.nowMs = NOW_MS + 16 * 60 * 1000
  active.scene.state = redBoth()
  active.scene.onClaim = () => ({ alerts: [], today: TODAY })
  await hooks.pollState(); await settle(40)
  active.nowMs = NOW_MS
  active.scene.onClaim = bothAlerts
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'expired snapshot did not clear dismissed')
  // Offline/online and a failed state read are not recovery proof.
  dispatchWindow('offline'); await settle(20)
  eq(hooks.getSnapshot().state, null, 'offline clears snapshot')
  active.scene.onClaim = bothAlerts
  dispatchWindow('online'); await settle(80)
  active.scene.onClaim = bothAlerts
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'offline/online did not clear dismissed')
  active.scene.failState = true
  await hooks.pollState(); await settle(30)
  active.scene.failState = false
  active.scene.onClaim = bothAlerts
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'state read failure did not clear dismissed')
  // Revoke/unauthorized both sources is not safe recovery either.
  active.scene.state = makeState({ sources: [makeSource('acme-balance', { authorized: false, status: 'unauthorized', budget: null }), makeSource('beta-balance', { authorized: false, status: 'unauthorized', budget: null })] })
  active.scene.onClaim = () => ({ alerts: [], today: TODAY })
  await hooks.pollState(); await settle(40)
  active.scene.state = redBoth(); active.scene.onClaim = bothAlerts
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'revoke did not clear dismissed')

  // Trusted safe recovery of acme only (green) clears acme's dismissed, not beta's.
  active.scene.state = makeState({ sources: [makeSource('acme-balance'), redSource('beta-balance', 2000)] })
  active.scene.onClaim = () => ({ alerts: [], today: TODAY })
  await hooks.pollState(); await settle(50)
  eq(hooks.getSnapshot().alerts.length, 0, 'safe recovery itself shows no stale alert')
  active.scene.state = redBoth()
  active.scene.onClaim = bothAlerts
  await hooks.pollState(); await settle(60)
  snap = hooks.getSnapshot()
  eq(snap.alerts.length, 1, 'only recovered source re-alerted')
  eq(snap.alerts[0].sourceId, 'acme-balance', 'same-day same-gap acme alert returned')
  eq(snap.alerts[0].gapCents, 4321, 'acme re-entry keeps same amount')
  let shown = overlay().render({})
  const shownAlerts = shown === null ? [] : byAttr(shown, 'role', 'dialog')
  const shownText = shown === null ? '' : todayText(shown)
  assert(shown !== null && shownAlerts.length === 1 && shownText.includes('虚构账单-acme-balance') && !shownText.includes('虚构账单-beta-balance'), 'only acme popup shown: ' + shownText)
  // beta later recovers to trustworthy yellow: that also clears beta dismissed for its own source only.
  active.scene.state = makeState({ sources: [makeSource('acme-balance'), makeSource('beta-balance', {}, { level: 'yellow', freeCents: 50000, gapCents: 0 })] })
  active.scene.onClaim = () => ({ alerts: [], today: TODAY })
  await hooks.pollState(); await settle(50)
  active.scene.state = redBoth()
  active.scene.onClaim = bothAlerts
  await hooks.pollState(); await settle(60)
  snap = hooks.getSnapshot()
  eq(snap.alerts.length, 2, 'both recovered sources can alert again after their own safe recovery')
  assert(snap.alerts.some((a) => a.sourceId === 'acme-balance') && snap.alerts.some((a) => a.sourceId === 'beta-balance'), 'both sources present')
  shown = overlay().render({})
  assert(shown !== null && todayText(shown).includes('43.21') && todayText(shown).includes('20.00'), 'both popups shown after safe recovery')
})

// 阻断3：只有 document.visibilityState === 'visible' 才领取；后台仍轮询，不视作未知/恢复，不清 dismissed。
define('R4-3a initial hidden or undeclared visibility never claims; background polls still refresh; hidden->visible polls and claims exactly once', async () => {
  const redBudget = makeBudget({ level: 'red', gapCents: 4321, freeCents: -4321 })
  const stateRed = () => makeState({ sources: [makeSource('acme-balance', {}, redBudget)] })
  const alert = () => makeAlert({ gapCents: 4321, freeCents: -4321 })
  const claims = () => active.requests.filter((r) => r.method === 'POST' && r.url === API + '/alerts/claim').length
  const stateGets = () => active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length
  const overlay = () => ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)

  for (const visibility of ['hidden', 'undeclared']) {
  await boot({ state: stateRed(), alerts: [], documentVisibility: visibility, onClaim: () => ({ alerts: [alert()], today: TODAY }) })
  await hooks.pollState(); await settle(50)
    assert(stateGets() > 0, visibility + ': background poll still reads state')
    eq(claims(), 0, visibility + ': no claim POST before visibility is proven')
    eq(active.calls.filter((c) => c === 'claim').length, 0, visibility + ': claim endpoint not called')
    eq(hooks.getSnapshot().alerts.length, 0, visibility + ': no alert received in background')
    eq(overlay().render({}), null, visibility + ': no popup in background')
    let snap = hooks.getSnapshot()
    assert(snap.state !== null && snap.state.sources[0].budget.level === 'red', visibility + ': background snapshot still refreshed')
    const getsBefore = stateGets()
    await hooks.pollState(); await settle(40)
    assert(stateGets() > getsBefore, visibility + ': subsequent background poll still works')
    eq(claims(), 0, visibility + ': repeated background poll still never claims')
    eq(docListeners.get('visibilitychange').length, 1, visibility + ': visibility listener registered once')
    setDocumentVisibility('visible')
    await waitFor(() => hooks.getSnapshot().alerts.length === 1, visibility + ': hidden->visible triggers one claim')
    await settle(60)
    eq(claims(), 1, visibility + ': exactly one claim POST after becoming visible')
    eq(active.calls.filter((c) => c === 'claim').length, 1, visibility + ': one host claim call')
    const tree = overlay().render({})
    assert(tree !== null && byAttr(tree, 'role', 'dialog').length === 1, visibility + ': popup shown after visible claim')
  }
})

define('R4-3b visible in-flight claim survives becoming hidden; returning visible does not send a duplicate claim; late response lands once', async () => {
  const redBud = makeBudget({ level: 'red', gapCents: 4321, freeCents: -4321 })
  const redState = () => makeState({ sources: [makeSource('acme-balance', {}, redBud)] })
  const alert = () => makeAlert({ gapCents: 4321, freeCents: -4321 })
  const claims = () => active.requests.filter((r) => r.method === 'POST' && r.url === API + '/alerts/claim').length
  const overlay = () => ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  await boot({ state: makeState(), alerts: [] })
  await settle(30)
  // Move the host to red while visible so the next poll starts a visible claim we can park.
  active.scene.state = redState()
  active.scene.onClaim = () => ({ alerts: [alert()], today: TODAY })
  const gate = installGate('POST ' + API + '/alerts/claim', { ignoreAbort: true })
  await hooks.pollState()
  await waitFor(() => gate.armed, 'visible red claim parked')
  eq(hooks.getSnapshot().claiming, true, 'visible claim in flight')
  eq(docListeners.get('visibilitychange').length, 1, 'visibility listener registered for visible-window claim')
  const parkedPosts = claims()
  setDocumentVisibility('hidden'); await settle(40)
  eq(claims(), parkedPosts, 'becoming hidden sends no additional claim')
  eq(gate.aborted, false, 'becoming hidden does not abort a visible claim already in flight')
  eq(hooks.getSnapshot().claiming, true, 'claim still in flight while hidden')
  const getsBeforeVisible = active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length
  setDocumentVisibility('visible'); await settle(60)
  assert(active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length > getsBeforeVisible, 'returning visible re-reads current trusted state')
  eq(claims(), parkedPosts, 'returning visible while claim still in flight sends no duplicate claim')
  eq(hooks.getSnapshot().claiming, true, 'still exactly one in-flight claim')
  releaseGateRef(gate); await settle(60)
  const snap = hooks.getSnapshot()
  eq(snap.alerts.length, 1, 'parked visible claim lands once')
  eq(snap.claiming, false, 'claim completes')
  const tree = overlay().render({})
  assert(tree !== null && byAttr(tree, 'role', 'dialog').length === 1, 'one popup after late landing')
})

define('R4-3c visible->hidden->visible in the same risk interval does not re-claim or duplicate; hidden never clears dismissed; stop/reset unbind visibility listener', async () => {
  const redBud = makeBudget({ level: 'red', gapCents: 4321, freeCents: -4321 })
  const redState = () => makeState({ sources: [makeSource('acme-balance', {}, redBud)] })
  const alert = () => makeAlert({ gapCents: 4321, freeCents: -4321 })
  const claims = () => active.requests.filter((r) => r.method === 'POST' && r.url === API + '/alerts/claim').length
  const stateGets = () => active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length
  const overlay = () => ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)

  // Visible initial claim shows one popup; toggling visibility keeps suppression.
  await boot({ state: redState(), alerts: [], onClaim: () => ({ alerts: [alert()], today: TODAY }) })
  await hooks.pollState(); await waitFor(() => hooks.getSnapshot().alerts.length === 1, 'visible initial alert')
  await settle(40)
  const initialPosts = claims()
  const initialHostClaims = active.calls.filter((c) => c === 'claim').length
  eq(initialPosts, 1, 'initial visible claim posted once')
  setDocumentVisibility('hidden'); await settle(30)
  eq(hooks.getSnapshot().state !== null, true, 'hidden is not treated as unknown snapshot loss')
  eq(hooks.getSnapshot().alerts.length, 1, 'hidden does not clear shown alert')
  await hooks.pollState(); await settle(40)
  eq(claims(), initialPosts, 'hidden background poll does not claim')
  eq(active.calls.filter((c) => c === 'claim').length, initialHostClaims, 'hidden background poll does not call host claim')
  setDocumentVisibility('visible'); await settle(80)
  eq(claims(), initialPosts, 'visible->hidden->visible in same risk interval does not claim again')
  eq(hooks.getSnapshot().alerts.length, 1, 'same risk interval stays one alert')
  assert(overlay().render({}) !== null && byAttr(overlay().render({}), 'role', 'dialog').length === 1, 'one popup remains, no duplicate')

  // Hidden must not clear dismissed either: dismissing while hidden, then returning visible, stays suppressed.
  await boot({ state: redState(), alerts: [], onClaim: () => ({ alerts: [alert()], today: TODAY }) })
  await hooks.pollState(); await waitFor(() => hooks.getSnapshot().alerts.length === 1, 'alert before hiding')
  hooks.dismissAlert(hooks.getSnapshot().alerts[0])
  eq(hooks.getSnapshot().alerts.length, 0, 'dismissed while visible')
  setDocumentVisibility('hidden'); await settle(30)
  active.scene.onClaim = () => ({ alerts: [alert()], today: TODAY })
  await hooks.pollState(); await settle(40)
  eq(hooks.getSnapshot().alerts.length, 0, 'hidden poll is neither recovery nor re-entry')
  setDocumentVisibility('visible'); await settle(80)
  eq(hooks.getSnapshot().alerts.length, 0, 'returning visible in same red interval does not resurrect dismissed alert')
  eq(overlay().render({}), null, 'no popup after returning visible with dismissed alert')

  // lifecycle: visibility listener is removed on stopMonitor/reset and not re-added by duplicated starts.
  hooks.startMonitor(); await settle(20)
  eq(docListeners.get('visibilitychange').length, 1, 'restart keeps exactly one visibility listener')
  hooks.startMonitor(); await settle(20)
  eq(docListeners.get('visibilitychange').length, 1, 'duplicate startMonitor does not bind duplicate listeners')
  hooks.stopMonitor(); await settle(20)
  eq(docListeners.get('visibilitychange').length, 0, 'stopMonitor unbinds visibility listener')
  const getsAfterStop = stateGets()
  setDocumentVisibility('hidden'); setDocumentVisibility('visible'); await settle(40)
  eq(stateGets(), getsAfterStop, 'visible event after stopMonitor does not poll')
  hooks.startMonitor(); await settle(40)
  eq(docListeners.get('visibilitychange').length, 1, 'startMonitor rebinds one visibility listener')
  hooks.reset(); await settle(20)
  eq(docListeners.get('visibilitychange').length, 0, 'reset unbinds visibility listener')
  const getsAfterReset = stateGets()
  setDocumentVisibility('visible'); await settle(40)
  eq(stateGets(), getsAfterReset, 'visible event after reset does not poll')
})

// ============================================================================ A10 R4 real production chain
// 以下夹具只伪造浏览器外壳与账单上游响应；预算计算（computeBudget）、提醒状态机
// （alertStore 磁盘/锁）、宿主（createQuotaGuard + createHttpHandler）与客户端
// 都使用生产模块。时间/来源/凭据均为隔离夹具。
function makeListenerMap() {
  const map = new Map()
  return {
    add(type, fn) { const arr = map.get(type) || []; arr.push(fn); map.set(type, arr) },
    remove(type, fn) { const arr = map.get(type) || []; map.set(type, arr.filter((x) => x !== fn)) },
    dispatch(type) { for (const fn of (map.get(type) || []).slice()) { try { fn({ type }) } catch { /* ignore */ } } },
    count(type) { return (map.get(type) || []).length },
  }
}

async function invokeRealHost(world, method, url, options = {}) {
  const headers = Object.assign({}, (options && options.headers) || {}, { host: '127.0.0.1:3080', origin: 'http://127.0.0.1:3080' })
  const res = {
    statusCode: 200,
    _headers: {},
    _text: '',
    setHeader(key, value) { this._headers[String(key).toLowerCase()] = value },
    end(chunk) { this._text = chunk === undefined ? '' : String(chunk) },
  }
  const req = { method, url, headers }
  if (options && typeof options.body === 'string') req.body = options.body
  await world.handler(req, res)
  const text = res._text || ''
  return {
    ok: res.statusCode >= 200 && res.statusCode < 300,
    status: res.statusCode,
    headers: res._headers,
    json: async () => JSON.parse(text),
    text: async () => text,
  }
}

function createRealWorld(options = {}) {
  const worldDir = fs.mkdtempSync(path.join(tmpDir, 'real-world-'))
  const profileDir = path.join(worldDir, 'profile')
  fs.mkdirSync(profileDir, { recursive: true })
  const clock = { nowMs: options.startMs === undefined ? NOW_MS : options.startMs }
  const balance = { cents: options.balanceCents === undefined ? 19100 : options.balanceCents }
  const todaySpendCents = options.todaySpendCents === undefined ? 1000 : options.todaySpendCents
  const sourceFetches = []
  const timers = []
  const year = { schemaVersion: 1, year: 2026, holidays: [], workdays: [] }
  const declaration = {
    schemaVersion: 1, id: 'acme-balance', label: '虚构账单-acme', target: 'https://billing.example.test', path: '/v1/quota',
    networkPolicy: 'trusted', timeoutMs: 5000,
    credential: { ref: 'quota/acme-token', header: 'Authorization', prefix: 'Bearer ' },
    mapping: {
      balance: { path: 'data.wallet.available', unit: 'major' },
      currency: 'data.wallet.currency', period: 'data.billing.period',
      asOf: { path: 'data.fetched_at', format: 'iso8601' },
      monthSpend: { path: 'data.wallet.month_spent', unit: 'minor' },
      todaySpend: {
        path: 'data.usage.items', models: ['model-alpha', 'model-beta'], id: 'id', model: 'model', date: 'day',
        amount: { path: 'cost', unit: 'major' }, currency: 'currency',
      },
    },
  }
  const store = {
    listResources(id, resource) {
      if (id !== 'ai-quota-guard') throw new Error('unknown feature ' + id)
      if (resource === 'sources') return { id, resource, items: [{ name: 'acme.json', size: 1, text: '{}', value: declaration }], errors: [] }
      if (resource === 'calendars') return { id, resource, items: [{ name: '2026.json', size: 1, text: '{}', value: year }], errors: [] }
      throw new Error('unknown resource ' + resource)
    },
  }
  const fetchImpl = async (url) => {
    const ms = clock.nowMs
    const day = new Date(ms + 8 * 3600000).toISOString().slice(0, 10)
    sourceFetches.push({ url: String(url), ms })
    const payload = {
      data: {
        wallet: { available: (balance.cents / 100).toFixed(2), currency: 'CNY', month_spent: 0 },
        billing: { period: day.slice(0, 7) },
        fetched_at: new Date(ms).toISOString(),
        usage: { items: [{ id: 'row-1', model: 'model-alpha', day, cost: (todaySpendCents / 100).toFixed(2), currency: 'CNY' }] },
      },
    }
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const guard = createQuotaGuard({
    store, profileDir, settings: {
      enabled: true, monthlyBudgetCents: 500000, dailyGuaranteeCents: 1000, yellowBufferCents: 10000,
      personalLimitCents: null, guaranteeModels: ['model-alpha'], alertsEnabled: true, showSidebar: true, showComposer: true,
    },
    credentials: { async readRecord() { return { kind: 'api-key', key: 'fixture-placeholder' } } },
    fetchImpl, trustedNetwork: () => true, now: () => clock.nowMs,
    setTimer: (fn, ms) => { const handle = { fn, ms, cleared: false }; timers.push(handle); return handle },
    clearTimer: (handle) => { if (handle && typeof handle === 'object') handle.cleared = true },
  })
  const alertsFile = path.join(profileDir, '.plugin-manager', 'ai-quota-guard', 'alerts.json')
  const world = {
    profileDir, guard, clock, balance, sourceFetches, timers, alertsFile,
    handler: createRealHttpHandler(guard),
    digest: bindingDigest(declaration),
    nowMs: () => clock.nowMs,
    readAlerts() { try { return JSON.parse(fs.readFileSync(alertsFile, 'utf8')) } catch { return null } },
    setNow(ms) { clock.nowMs = ms },
    setBalanceCents(cents) { balance.cents = cents },
    async prepare() {
      await guard.authorize('acme-balance', world.digest)
      await guard.whenIdle()
      return guard.getState()
    },
    async refresh() {
      await guard.trigger('manual')
      await guard.whenIdle()
      return guard.getState()
    },
    sourceView(state) {
      const s = state || guard.getState()
      return (s.sources || []).find((x) => x.id === 'acme-balance') || null
    },
    dispose() { try { guard.dispose() } catch { /* ignore */ } },
  }
  return world
}

function createRealWindow(world, visibility = 'visible') {
  const wListeners = makeListenerMap()
  const dListeners = makeListenerMap()
  const winStub = {
    __DSH_TEST__: true,
    addEventListener: (type, fn) => wListeners.add(type, fn),
    removeEventListener: (type, fn) => wListeners.remove(type, fn),
  }
  const doc = {
    addEventListener: (type, fn) => dListeners.add(type, fn),
    removeEventListener: (type, fn) => dListeners.remove(type, fn),
  }
  if (visibility === 'undeclared') delete doc.visibilityState
  else doc.visibilityState = visibility
  let registration = null
  winStub.__ModuleLoader__ = { load(reg) { registration = reg } }
  const requests = []
  const windowFetch = async (url, options = {}) => {
    const u = String(url)
    const method = String((options && options.method) || 'GET').toUpperCase()
    if (options && options.signal && options.signal.aborted) {
      const err = new Error('aborted')
      err.name = 'AbortError'
      throw err
    }
    if (!u.startsWith(API + '/')) throw new Error('unexpected real-window request: ' + method + ' ' + u)
    requests.push({ url: u, method, headers: Object.assign({}, (options && options.headers) || {}), body: parseBody(options) })
    return invokeRealHost(world, method, u, options || {})
  }
  const storage = { getItem() { return null }, setItem() { throw new Error('unexpected localStorage write') }, removeItem() {} }
  const timerFn = (fn, ms) => { const handle = setTimeout(fn, ms); if (handle && typeof handle.unref === 'function') handle.unref(); return handle }
  new Function('window', 'navigator', 'document', 'fetch', 'localStorage', 'setTimeout', 'clearTimeout', 'AbortController', clientSource)(
    winStub, navigatorStub, doc, windowFetch, storage, timerFn, clearTimeout, AbortController,
  )
  assert(registration && registration.id === 'dsh-ai-quota-guard', 'real window registered client factory')
  const client = registration.factory(fakeRequire)
  const pack = createPluginCtx()
  client.apply(pack.ctx)
  const clientHooks = winStub.__quotaGuardClientTest
  assert(clientHooks && typeof clientHooks.pollState === 'function', 'real window test hooks available')
  clientHooks.setNow(() => world.nowMs())
  function findSlot(name, id) {
    const found = pack.slots.filter((s) => s.meta && s.meta.name === name && (id === undefined || s.meta.id === id))
    return found[0] || null
  }
  return {
    window: winStub, document: doc, hooks: clientHooks, ctxPack: pack, requests,
    claims() { return requests.filter((r) => r.method === 'POST' && r.url === API + '/alerts/claim') },
    gets() { return requests.filter((r) => r.method === 'GET' && r.url === API + '/state') },
    visibilityListeners() { return dListeners.count('visibilitychange') },
    dispatchWindow(type) { wListeners.dispatch(type) },
    setVisibility(value) {
      if (value === 'undeclared') delete doc.visibilityState
      else doc.visibilityState = value
      dListeners.dispatch('visibilitychange')
    },
    mount(name, id) {
      const rec = findSlot(name, id)
      if (!rec) throw new Error('slot missing: ' + name + ' ' + id)
      return ReactUI.mount(rec.Component)
    },
    dispose() { try { clientHooks.reset() } catch { /* ignore */ } try { pack.dispose() } catch { /* ignore */ } },
  }
}

define('R4-REAL-1 real computeBudget + real alerts.js disk/lock + real host + two client windows: 101 green -> 100 yellow -> 0 red once -> same-day -15 silent -> next-day next-day alert', async () => {
  const world = createRealWorld({ balanceCents: 19100 })
  const windows = []
  try {
    const initial = await world.prepare()
    eq(initial.trusted, true, 'real host trusted')
    let view = world.sourceView(initial)
    assert(view && view.budget, 'real budget computed after authorize')
    eq(view.budget.level, 'green', '101 green')
    eq(view.budget.freeCents, 10100, '101 free cents')
    assert(world.readAlerts() && world.readAlerts().sources['acme-balance'].risk === false, 'real alert store recorded safe observation')

    const a = createRealWindow(world, 'visible'); windows.push(a)
    const b = createRealWindow(world, 'hidden'); windows.push(b)
    const overlayA = a.mount('shell.overlay', 'ai-quota-guard-alert')
    const overlayB = b.mount('shell.overlay', 'ai-quota-guard-alert')
    const sideA = a.mount('conversation.session.panel.section', 'ai-quota-guard')
    await a.hooks.pollState(); await b.hooks.pollState(); await settle(80)
    assert(a.gets().length > 0, 'window A read real host GET /state')
    assert(b.gets().length > 0, 'window B read real host GET /state')
    eq(a.hooks.getSnapshot().state.sources[0].budget.level, 'green', 'A sees green')
    eq(b.hooks.getSnapshot().state.sources[0].budget.level, 'green', 'B sees green')
    eq(overlayA.render({}), null, '101 green no popup in A')
    eq(overlayB.render({}), null, '101 green no popup in B')
    eq(b.claims().length, 0, 'hidden B never claims')
    assert(sideA.render({}) !== null && todayText(sideA.render({})).includes('101.00'), 'A sidebar shows 101.00 free')

    // 100.00 free: yellow, still no popup/alert.
    world.setBalanceCents(19000)
    let host = await world.refresh()
    view = world.sourceView(host)
    eq(view.budget.level, 'yellow', '100 yellow')
    eq(view.budget.freeCents, 10000, '100 free cents')
    eq(view.budget.trustworthy, true, '100 trustworthy')
    eq(world.readAlerts().sources['acme-balance'].risk, false, 'yellow remains safe observation')
    await a.hooks.pollState(); await b.hooks.pollState(); await settle(80)
    eq(a.hooks.getSnapshot().state.sources[0].budget.level, 'yellow', 'A sees yellow')
    eq(overlayA.render({}), null, '100 yellow no popup')
    eq(b.claims().length, 0, 'hidden B never claims at yellow')

    // 0.00 free / 0.00 gap is a real red alert. Only visible A claims; host alerts.js records alertedOn.
    world.setBalanceCents(9000)
    host = await world.refresh()
    view = world.sourceView(host)
    eq(view.budget.level, 'red', '0/0 level red')
    eq(view.budget.freeCents, 0, '0/0 free 0')
    eq(view.budget.gapCents, 0, '0/0 gap 0')
    eq(view.budget.trustworthy, true, '0/0 trustworthy')
    eq(view.budget.usable, true, '0/0 usable')
    eq(view.budget.stale, false, '0/0 not stale')
    let disk = world.readAlerts()
    eq(disk.sources['acme-balance'].risk, true, 'real alert store recorded risk at 0/0')
    eq(disk.sources['acme-balance'].alertedOn, null, 'real alertedOn not yet recorded before client claim')
    await a.hooks.pollState()
    await waitFor(() => a.hooks.getSnapshot().alerts.length === 1, 'visible A receives real 0/0 alert')
    await settle(60)
    let alerts = a.hooks.getSnapshot().alerts
    eq(alerts.length, 1, 'A gets exactly one 0/0 alert')
    eq(alerts[0].gapCents, 0, '0/0 alert gap 0')
    eq(alerts[0].freeCents, 0, '0/0 alert free 0')
    eq(alerts[0].reason, 'entered', 'first red alert reason entered')
    eq(alerts[0].today, '2026-03-18', '0/0 alert today')
    let shownA = overlayA.render({})
    assert(shownA !== null && byAttr(shownA, 'role', 'dialog').length === 1 && todayText(shownA).includes('0.00'), 'A shows one 0/0 popup')
    disk = world.readAlerts()
    eq(disk.sources['acme-balance'].alertedOn, '2026-03-18', 'real alerts.js persisted alertedOn at 0/0 claim')
    await b.hooks.pollState(); await settle(60)
    eq(b.hooks.getSnapshot().alerts.length, 0, 'hidden B received no 0/0 alert')
    eq(b.claims().length, 0, 'hidden B sent no claim POST at 0/0')
    eq(overlayB.render({}), null, 'hidden B no popup at 0/0')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, '2026-03-18', 'hidden B did not alter alertedOn')

    // Same day -15.00 free / 15.00 gap: still the same risk; real host does not emit a second alert.
    world.setBalanceCents(7500)
    host = await world.refresh()
    view = world.sourceView(host)
    eq(view.budget.level, 'red', '-15 level red')
    eq(view.budget.freeCents, -1500, '-15 free')
    eq(view.budget.gapCents, 1500, '-15 gap')
    eq(view.budget.trustworthy, true, '-15 trustworthy')
    await a.hooks.pollState(); await b.hooks.pollState(); await settle(100)
    eq(a.hooks.getSnapshot().alerts.length, 0, 'same-day -15 no new alert')
    eq(overlayA.render({}), null, 'same-day -15 no popup')
    eq(b.hooks.getSnapshot().alerts.length, 0, 'hidden B no same-day -15 alert')
    disk = world.readAlerts()
    eq(disk.sources['acme-balance'].alertedOn, '2026-03-18', 'same-day -15 keeps alertedOn')
    eq(disk.sources['acme-balance'].risk, true, 'same-day -15 still risk')

    // Next day (2026-03-19 Beijing): real computeBudget gives gap 15.00 again; host emits next-day once.
    world.setNow(NOW_MS + 24 * 3600 * 1000)
    world.setBalanceCents(6500)
    host = await world.refresh()
    view = world.sourceView(host)
    eq(view.budget.level, 'red', 'next-day red')
    eq(view.budget.gapCents, 1500, 'next-day gap 1500')
    eq(view.budget.freeCents, -1500, 'next-day free -1500')
    eq(view.budget.today, '2026-03-19', 'next-day budget today Mar19')
    eq(view.budget.period, '2026-03', 'next-day period Mar')
    await a.hooks.pollState()
    await waitFor(() => a.hooks.getSnapshot().alerts.length === 1, 'next-day alert emitted once')
    await settle(60)
    alerts = a.hooks.getSnapshot().alerts
    eq(alerts.length, 1, 'next-day one alert')
    eq(alerts[0].today, '2026-03-19', 'next-day alert today Mar19')
    eq(alerts[0].reason, 'next-day', 'next-day reason')
    eq(alerts[0].gapCents, 1500, 'next-day alert gap')
    eq(alerts[0].freeCents, -1500, 'next-day alert free')
    shownA = overlayA.render({})
    assert(shownA !== null && byAttr(shownA, 'role', 'dialog').length === 1 && todayText(shownA).includes('15.00'), 'next-day popup shown once')
    disk = world.readAlerts()
    eq(disk.sources['acme-balance'].alertedOn, '2026-03-19', 'real alertedOn advanced next day')
    await b.hooks.pollState(); await settle(60)
    eq(b.hooks.getSnapshot().alerts.length, 0, 'hidden B never receives next-day alert')
    eq(b.claims().length, 0, 'hidden B never sends claim POST across whole lifecycle')
  } finally {
    for (const item of windows) item.dispose()
    world.dispose()
  }
})

define('R4-REAL-2 real host + two windows visibility: hidden window does not steal alert; visible window gets the only popup; returning visible does not claim twice', async () => {
  const world = createRealWorld({ balanceCents: 9000 })
  const windows = []
  try {
    const initial = await world.prepare()
    const view = world.sourceView(initial)
    assert(view && view.budget && view.budget.level === 'red' && view.budget.gapCents === 0 && view.budget.freeCents === 0, 'real host ready at trustworthy 0/0 red')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, null, 'risk observed before any client claim')
    // Create the hidden window first, before any visible window exists, so only B's own polls
    // can be observed while proving hidden clients never consume the host alert.
    const b = createRealWindow(world, 'hidden'); windows.push(b)
    const overlayB = b.mount('shell.overlay', 'ai-quota-guard-alert')
    await b.hooks.pollState(); await settle(80)
    eq(b.gets().length > 0, true, 'hidden B reads state')
    eq(b.claims().length, 0, 'hidden B sends no claim')
    eq(b.hooks.getSnapshot().alerts.length, 0, 'hidden B has no alert')
    eq(overlayB.render({}), null, 'hidden B no popup')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, null, 'hidden B did not consume host alert')

    const a = createRealWindow(world, 'visible'); windows.push(a)
    const overlayA = a.mount('shell.overlay', 'ai-quota-guard-alert')
    await a.hooks.pollState()
    await waitFor(() => a.hooks.getSnapshot().alerts.length === 1, 'visible A receives host 0/0 alert')
    await settle(80)
    eq(a.hooks.getSnapshot().alerts.length, 1, 'visible A alert count one')
    let shownA = overlayA.render({})
    assert(shownA !== null && byAttr(shownA, 'role', 'dialog').length === 1 && todayText(shownA).includes('0.00'), 'visible A shows one popup')
    eq(a.claims().length, 1, 'visible A sent exactly one claim')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, '2026-03-18', 'real host alert store consumed once')
    await b.hooks.pollState(); await settle(50)
    eq(b.claims().length, 0, 'hidden B background re-poll never claims')
    eq(b.hooks.getSnapshot().alerts.length, 0, 'hidden B background re-poll no alert')

    // B becomes visible: it performs one explicit claim, but host alertedOn already consumed today -> no popup.
    b.setVisibility('visible'); await settle(100)
    eq(b.claims().length, 1, 'B claims once when explicitly visible')
    eq(b.hooks.getSnapshot().alerts.length, 0, 'host returns no duplicate alert to second window')
    eq(overlayB.render({}), null, 'B shows no popup for already-consumed alert')
    eq(a.hooks.getSnapshot().alerts.length, 1, 'A popup data remains')
    assert(overlayA.render({}) !== null && todayText(overlayA.render({})).includes('0.00'), 'only A still shows popup')
    // A toggle hidden->visible must not send another claim or duplicate popup.
    const aClaimsBefore = a.claims().length
    a.setVisibility('hidden'); await settle(30)
    a.setVisibility('visible'); await settle(100)
    eq(a.claims().length, aClaimsBefore, 'A visible->hidden->visible same interval sends no new claim')
    eq(a.hooks.getSnapshot().alerts.length, 1, 'A keeps one alert')
    assert(byAttr(overlayA.render({}), 'role', 'dialog').length === 1, 'A keeps one popup')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, '2026-03-18', 'host disk alertedOn unchanged')
    eq(world.readAlerts().sources['acme-balance'].risk, true, 'host disk risk remains')
  } finally {
    for (const item of windows) item.dispose()
    world.dispose()
  }
})

define('R4-REAL-3 real chain dismissed re-entry: dismiss red alert -> same interval silent -> trusted safe recovery clears dismissed -> same-day same-gap red re-entry pops once on one window only', async () => {
  const world = createRealWorld({ balanceCents: 9000 })
  const windows = []
  try {
    const initial = await world.prepare()
    const view = world.sourceView(initial)
    assert(view && view.budget && view.budget.level === 'red' && view.budget.gapCents === 0 && view.budget.freeCents === 0, 'real host ready red 0/0')
    const a = createRealWindow(world, 'visible'); windows.push(a)
    const b = createRealWindow(world, 'hidden'); windows.push(b)
    const overlayA = a.mount('shell.overlay', 'ai-quota-guard-alert')
    const overlayB = b.mount('shell.overlay', 'ai-quota-guard-alert')
    await a.hooks.pollState()
    await waitFor(() => a.hooks.getSnapshot().alerts.length === 1, 'first red alert shown')
    await settle(60)
    eq(world.readAlerts().sources['acme-balance'].alertedOn, '2026-03-18', 'first alert persisted alertedOn')
    // Dismiss through the real rendered button; no extra host calls expected.
    let treeA = overlayA.render({})
    assert(treeA !== null && byAttr(treeA, 'role', 'dialog').length === 1, 'first popup rendered')
    oneByAttr(treeA, 'data-quota-action', 'dismiss-alert').props.onClick()
    await settle(40)
    eq(a.hooks.getSnapshot().alerts.length, 0, 'alert dismissed locally')
    eq(overlayA.render({}), null, 'overlay gone after dismiss')
    // Same risk interval: real host.refresh keeps risk and alertedOn; claim returns empty.
    const same = await world.refresh()
    const sameView = world.sourceView(same)
    eq(sameView.budget.level, 'red', 'same interval still red')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, '2026-03-18', 'same interval alertedOn unchanged')
    await a.hooks.pollState(); await settle(80)
    eq(a.hooks.getSnapshot().alerts.length, 0, 'same interval stays silent and dismissed')
    eq(overlayA.render({}), null, 'same interval no popup')

    // Offline/online must not count as recovery; dismissed stays.
    a.dispatchWindow('offline'); await settle(30)
    eq(a.hooks.getSnapshot().state, null, 'offline clears old display')
    a.dispatchWindow('online'); await settle(100)
    eq(a.hooks.getSnapshot().alerts.length, 0, 'online resync same interval shows no dismissed alert')

    // Trusted safe recovery (green then yellow in real computeBudget) clears host risk and client dismissed.
    world.setBalanceCents(19000)
    const safe = await world.refresh()
    const safeView = world.sourceView(safe)
    eq(safeView.budget.level, 'yellow', 'safe yellow real budget')
    eq(safeView.budget.trustworthy, true, 'safe yellow trustworthy')
    eq(world.readAlerts().sources['acme-balance'].risk, false, 'real host alert store recorded safe observation')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, null, 'real host cleared alertedOn after safe observation')
    await a.hooks.pollState(); await settle(80)
    eq(a.hooks.getSnapshot().state.sources[0].budget.level, 'yellow', 'A accepted trusted safe snapshot')
    eq(a.hooks.getSnapshot().alerts.length, 0, 'safe snapshot itself shows no alert')

    // Same day same gap re-entry: real host emits entered once again; A had dismissed cleared -> popup returns.
    world.setBalanceCents(9000)
    const again = await world.refresh()
    const againView = world.sourceView(again)
    eq(againView.budget.level, 'red', 're-entry red real budget')
    eq(againView.budget.gapCents, 0, 're-entry gap 0')
    eq(againView.budget.freeCents, 0, 're-entry free 0')
    eq(world.readAlerts().sources['acme-balance'].risk, true, 'real host recorded risk again')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, null, 'safe recovery reset alertedOn before re-entry')
    await a.hooks.pollState()
    await waitFor(() => a.hooks.getSnapshot().alerts.length === 1, 'dismissed cleared after trusted safe recovery: same-day same-gap re-entry pops again')
    await settle(60)
    const alerts = a.hooks.getSnapshot().alerts
    eq(alerts.length, 1, 're-entry one alert')
    eq(alerts[0].gapCents, 0, 're-entry alert gap 0')
    eq(alerts[0].freeCents, 0, 're-entry alert free 0')
    eq(alerts[0].reason, 'entered', 're-entry alert reason entered')
    eq(alerts[0].today, '2026-03-18', 're-entry same day Mar18')
    treeA = overlayA.render({})
    assert(treeA !== null && byAttr(treeA, 'role', 'dialog').length === 1 && todayText(treeA).includes('0.00'), 're-entry popup shown once')
    eq(world.readAlerts().sources['acme-balance'].alertedOn, '2026-03-18', 're-entry persisted alertedOn again')
    // Hidden window B still never claims or displays; after becoming visible host refuses duplicate (already consumed).
    eq(b.claims().length, 0, 'hidden B never claims before becoming visible')
    await b.hooks.pollState(); await settle(40)
    eq(b.claims().length, 0, 'hidden B background poll never claims')
    eq(b.hooks.getSnapshot().alerts.length, 0, 'hidden B has no popup')
    b.setVisibility('visible'); await settle(100)
    assert(b.claims().length === 1, 'B becomes visible and claims once')
    eq(b.hooks.getSnapshot().alerts.length, 0, 'second window gets no duplicate after host consumed re-entry alert')
    eq(overlayB.render({}), null, 'B has no popup')
    assert(byAttr(overlayA.render({}), 'role', 'dialog').length === 1, 'only A displays the re-entry popup')
  } finally {
    for (const item of windows) item.dispose()
    world.dispose()
  }
})

define('R5 UI stylesheet: scoped theme-aware CSS is inserted once, refreshed in place and removed by the monitor lifecycle', async () => {
  await boot()
  eq(docHead.children.length, 1, 'exactly one style node after boot')
  const style = docHead.children[0]
  eq(style.tagName, 'STYLE', 'created a style element')
  eq(style.id, 'dsh-ai-quota-guard-styles', 'stable style id')
  eq(style.getAttribute('data-dsh-quota-styles'), 'true', 'style marker')
  assert(docStub.getElementById(style.id) === style, 'style is discoverable without querySelector')
  assert(style.textContent.length > 20000, 'stylesheet is substantive')
  for (const token of [
    '.dshq-settings', '.dshq-overview', '.dshq-meter-fill', '.dshq-session-panel', '.dshq-composer', '.dshq-alert-dialog',
    '--dsw-alias-bg-layer-3', '--dsw-alias-label-primary', '--dsw-alias-border-l3',
    '--dsw-alias-state-success-primary', '--dsw-alias-state-warn-primary', '--dsw-alias-state-error-primary',
    '@media (max-width: 560px)', '@media (prefers-reduced-motion: reduce)',
  ]) assert(style.textContent.includes(token), 'stylesheet includes ' + token)
  assert(style.textContent.includes('var(--dshq-success-text)') && style.textContent.includes('var(--dshq-error-text)'), 'status text uses readable derived tokens')
  // Re-entering the monitor must reuse the existing node rather than append duplicates.
  style.textContent = 'stale'
  hooks.startMonitor()
  eq(docHead.children.length, 1, 'second start does not duplicate the stylesheet')
  assert(docHead.children[0] === style, 'same style element updated in place')
  assert(style.textContent.includes('.dshq-overview'), 'existing node was refreshed')
  hooks.stopMonitor()
  eq(docHead.children.length, 0, 'stop removes the stylesheet')
  eq(docStub.getElementById(style.id), null, 'node no longer discoverable')
  hooks.startMonitor()
  eq(docHead.children.length, 1, 'restart inserts the stylesheet again')
})

define('R5 UI overview: trustworthy host snapshots drive accessible progress meters; red uses the gap without recomputing money', async () => {
  const green = makeState({ sources: [makeSource('acme-balance', {}, makeBudget({ freeCents: 70500, effectiveRemainingCents: 90000, monthlyBudgetCents: 500000 }))] })
  await boot({ state: green })
  const settings = () => ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  const greenView = settings()
  let tree = greenView.render({})
  await settle(20)
  tree = greenView.render({})
  const greenOverview = oneByAttr(tree, 'data-quota-overview', 'true')
  eq(greenOverview.props['data-quota-overview-state'], 'green', 'trusted green overview state')
  eq(byAttr(tree, 'role', 'progressbar').length, 1, 'one green progress meter')
  let bar = oneByAttr(tree, 'role', 'progressbar')
  eq(bar.props['aria-label'], '虚构账单-acme-balance 有效预算进度', 'meter accessible name')
  eq(bar.props['aria-valuemin'], 0, 'meter min')
  eq(bar.props['aria-valuemax'], 100, 'meter max')
  eq(bar.props['aria-valuenow'], 18, '18.0 percent of host effective remaining/monthly budget')
  eq(bar.props['aria-valuetext'], '18.0%', 'meter readable value')
  eq(oneByAttr(bar, 'className', 'dshq-meter-fill').props.style.width, '18.0%', 'fill is driven by host effective remaining ratio')
  const greenText = todayText(tree)
  for (const copy of ['本月守护', '额度概览', '可自由支配', '¥705.00', '有效预算池', '18.0%', '月预算 ¥5000.00']) assert(greenText.includes(copy), 'green overview copy includes ' + copy)

  const red = makeState({ sources: [makeSource('acme-balance', {}, makeBudget({ level: 'red', freeCents: -1500, gapCents: 1500, effectiveRemainingCents: 18000, safetyLineCents: 19500 }))] })
  await boot({ state: red })
  const redView = settings()
  tree = redView.render({})
  await settle(20)
  tree = redView.render({})
  eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'red', 'trusted red overview state')
  eq(byAttr(tree, 'role', 'progressbar').length, 1, 'one red progress meter')
  bar = oneByAttr(tree, 'role', 'progressbar')
  eq(bar.props['aria-valuenow'], 3.6, '18,000 / 500,000 rounded to one decimal in the host projection')
  eq(bar.props['aria-valuetext'], '3.6%', 'red meter readable percentage')
  eq(oneByAttr(bar, 'className', 'dshq-meter-fill').props.style.width, '3.6%', 'red fill uses supplied effective remaining')
  const redText = todayText(tree)
  for (const copy of ['当前缺口', '¥15.00', '-¥15.00', '有效预算池', '3.6%']) assert(redText.includes(copy), 'red overview copy includes ' + copy)

  // Absent or unauthorized budgets must not produce fake progress bars.
  await boot({ state: makeState({ sources: [] }) })
  const closedView = settings()
  tree = closedView.render({})
  await settle(20)
  tree = closedView.render({})
  eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'unconfigured', 'empty overview is explicit')
  eq(byAttr(tree, 'role', 'progressbar').length, 0, 'no meter without a trustworthy budget')
  assert(todayText(tree).includes('声明并配置额度数据源'), 'empty copy explains what is needed for progress')
})

define('R5 UI surfaces: settings, sidebar, composer and alert keep stable hooks while receiving scoped styled structure', async () => {
  await boot()
  const settingsView = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let settingsTree = settingsView.render({})
  await settle(20)
  settingsTree = settingsView.render({})
  assert(oneByAttr(settingsTree, 'data-quota-settings', 'true').props.className.includes('dshq-settings'), 'settings shell carries scoped class')
  assert(oneByAttr(settingsTree, 'data-quota-overview', 'true').props.className.includes('dshq-overview'), 'overview is a styled region')
  assert(byAttr(settingsTree, 'data-quota-field', 'monthlyBudget').length === 1 && byAttr(settingsTree, 'data-quota-action', 'save').length === 1, 'existing field and action hooks remain unique')
  const sidebarTree = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component).render({})
  const sidebar = oneByAttr(sidebarTree, 'data-quota-card', 'session-panel')
  assert(sidebar.props.className.includes('dshq-session-panel'), 'session panel styled shell')
  eq(byAttr(sidebar, 'role', 'progressbar').length, 1, 'sidebar meter present')
  const composerTree = ReactUI.mount(slotOf('conversation.input.right', 'ai-quota-guard').Component).render({ useProjection: () => ({ next: { provider: 'acme-balance', model: 'm' } }) })
  const composer = oneByAttr(composerTree, 'data-quota-card', 'composer')
  assert(composer.props.className.includes('dshq-composer'), 'composer styled pill')
  assert(todayText(composer).includes('18.0%') && todayText(composer).includes('¥705.00'), 'composer retains ratio and free amount')
  const redBudget = makeBudget({ level: 'red', freeCents: -1500, gapCents: 1500, effectiveRemainingCents: 18000, safetyLineCents: 19500 })
  await boot({ state: makeState({ sources: [makeSource('acme-balance', {}, redBudget)] }), alerts: [makeAlert({ gapCents: 1500, freeCents: -1500 })] })
  await hooks.pollState()
  await settle(40)
  const overlayTree = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component).render({})
  assert(overlayTree !== null && oneByAttr(overlayTree, 'data-quota-card', 'alert-overlay').props.className.includes('dshq-overlay'), 'alert has styled overlay shell')
  const dialog = oneByAttr(overlayTree, 'role', 'dialog')
  assert(dialog.props.className.includes('dshq-alert-dialog') && dialog.props['aria-modal'] === 'true', 'alert dialog keeps modal semantics with scoped styling')
})


// R6 — host sleeping/unavailable vs. real read failures. These use the exact JSON shape emitted
// by the real host (HTTP 200, ok:false, phase/reason/gaps, trusted:false) and never fake numbers.
define('R6-A pending is genuine loading; host sleeping shows waiting-for-setup without amounts, progress, alerts or claims', async () => {
  const sleeping = makeState({
    ok: false, phase: 'sleeping', reason: 'transport-unavailable', gaps: ['transport-unavailable', 'network-signal-unavailable'],
    trusted: false, alertsEnabled: false, sources: [makeSource('acme-balance')],
  })
  let gate = null
  await boot({ state: sleeping }, () => { gate = installGate('GET ' + API + '/state', { ignoreAbort: true }) })
  assert(gate && gate.armed === true, 'initial /state read is pending at gate')
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(60); tree = settings.render({}); await settle(20); tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'loading', 'pending read is loading')
  assert(todayText(tree).includes('正在读取额度'), 'pending copy says loading')
  // Resolve the real handler response: HTTP 200 {ok:false, phase:'sleeping', gaps:[...]}.
  releaseGateRef(gate); await settle(90); tree = settings.render({}); await settle(20); tree = settings.render({})
  const ov = oneByAttr(tree, 'data-quota-overview', 'true')
  eq(ov.props['data-quota-overview-state'], 'unavailable', 'sleeping is a healthy unavailable state, not loading/error')
  const txt = todayText(tree)
  assert(txt.includes('尚未接入') || txt.includes('等待接入'), 'sleeping copy points at missing/unfinished setup: ' + txt.slice(0, 400))
  assert(!txt.includes('正在读取额度'), 'sleeping never stays in loading copy')
  eq(byAttr(tree, 'data-quota-budget-card').length, 0, 'no budget card while sleeping')
  eq(byAttr(tree, 'role', 'progressbar').length, 0, 'no progress while sleeping')
  assert(!txt.includes('705.00') && !txt.includes('705'), 'no quota amount from the sleeping payload')
  const refresh = oneByAttr(tree, 'data-quota-action', 'refresh-quota')
  assert(refresh.props.disabled !== true, 'sleeping refresh action is operable')
  const snap = hooks.getSnapshot()
  eq(snap.state, null, 'sleeping never becomes a trusted snapshot')
  eq(snap.alerts.length, 0, 'no alerts while sleeping')
  assert(snap.health && snap.health.phase === 'sleeping' && snap.health.reason === 'transport-unavailable', 'allowlisted health retained')
  assert(Array.isArray(snap.health.gaps) && snap.health.gaps.length === 2, 'safe gaps retained')
  assert(!('sources' in snap.health) && !('budget' in snap.health) && !('today' in snap.health), 'health carries no sources/budget/amounts')
  eq(active.calls.filter((c) => c === 'claim').length, 0, 'no alert claim while sleeping')
  eq(active.requests.filter((r) => r.url === API + '/alerts/claim').length, 0, 'no claim HTTP request while sleeping')
  const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  const composer = ReactUI.mount(slotOf('conversation.input.right', 'ai-quota-guard').Component)
  const overlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
  unavailablePanel(side.render({}), 'sleeping has no amounts or progress')
  eq(composer.render({ useProjection: () => ({ next: { provider: 'acme-balance', model: 'm' } }) }), null, 'sleeping has no composer placeholder')
  eq(overlay.render({}), null, 'sleeping has no alert overlay')
  eq(hooks.validateBudget(sleeping, sleeping.sources[0], NOW_MS), null, 'strict budget validation never accepts sleeping sources')
})

define('R6-B unavailable copy maps only allowlisted safe reason/gaps; unknown safe codes stay generic and malformed payloads are errors', async () => {
  const budgetOver = {}
  const cases = [
    { name: 'transport', reason: 'transport-unavailable', gaps: ['transport-unavailable', 'network-signal-unavailable'], expect: '尚未接入' },
    { name: 'network precedence', reason: 'network-untrusted', gaps: ['transport-unavailable'], expect: '受控网络' },
    { name: 'credential', reason: 'credential-unavailable', gaps: [], expect: '凭据' },
    { name: 'host store', reason: 'store-unavailable', gaps: [], expect: '暂不可用' },
    { name: 'unconfigured phase', phase: 'unconfigured', reason: null, gaps: ['source-unavailable'], expect: '尚未接入额度数据源' },
    { name: 'gap only fallback', reason: null, gaps: ['network-signal-unavailable'], expect: '受控网络' },
    { name: 'feature disabled', reason: 'feature-disabled', gaps: [], expect: '已停用' },
    { name: 'unknown safe code', reason: 'future-maintenance-code', gaps: [], expect: '等待接入' },
  ]
  for (const item of cases) {
    const state = makeState({
      ok: false, phase: item.phase || 'sleeping', reason: item.reason, gaps: item.gaps, trusted: false,
      alertsEnabled: true, sources: [makeSource('acme-balance', {}, budgetOver)],
    })
    await boot({ state })
    await hooks.pollState(); await settle(30)
    const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
    let tree = settings.render({}); await settle(50); tree = settings.render({}); await settle(20); tree = settings.render({})
    eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'unavailable', item.name + ': unavailable')
    const txt = todayText(tree)
    assert(txt.includes(item.expect), item.name + ': expected copy containing ' + item.expect + ', got ' + txt.slice(0, 240))
    assert(!txt.includes('正在读取额度'), item.name + ': not loading')
    assert(!txt.includes('future-maintenance-code'), item.name + ': unknown code is not echoed')
    eq(byAttr(tree, 'role', 'progressbar').length, 0, item.name + ': no progress bar')
    eq(hooks.getSnapshot().state, null, item.name + ': no trusted snapshot')
    assert(hooks.getSnapshot().health && hooks.getSnapshot().health.phase === (item.phase || 'sleeping'), item.name + ': health phase')
    eq(hooks.getSnapshot().alerts.length, 0, item.name + ': no alerts')
  }
  const malformed = [
    { name: 'unsafe reason', raw: { ok: false, phase: 'sleeping', reason: '<img src=x onerror=1>', gaps: ['transport-unavailable'], trusted: false } },
    { name: 'unsafe gap', raw: { ok: false, phase: 'sleeping', reason: 'transport-unavailable', gaps: ['Bad Code!'], trusted: false } },
    { name: 'gaps not array', raw: { ok: false, phase: 'sleeping', reason: 'transport-unavailable', gaps: 'transport-unavailable', trusted: false } },
    { name: 'missing reason and gaps', raw: { ok: false, phase: 'sleeping', trusted: false } },
    { name: 'trusted sleeping', raw: { ok: false, phase: 'sleeping', reason: 'transport-unavailable', gaps: [], trusted: true } },
    { name: 'plain ok false', raw: { ok: false, error: { code: 'state-failed' } } },
  ]
  for (const item of malformed) {
    await boot({ state: makeState(), fetchMode: 'raw-json', rawJson: item.raw })
    await hooks.pollState(); await settle(30)
    const snap = hooks.getSnapshot()
    eq(snap.state, null, item.name + ': no snapshot')
    eq(snap.health, null, item.name + ': malformed payload is not healthy')
    assert(typeof snap.error === 'string' && snap.error.length > 0, item.name + ': real error recorded')
    const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
    let tree = settings.render({}); await settle(50); tree = settings.render({}); await settle(20); tree = settings.render({})
    eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'error', item.name + ': shown as error')
    const txt = todayText(tree)
    assert(txt.includes('读取失败'), item.name + ': explicit failure copy')
    assert(!txt.includes('<img') && !txt.includes('Bad Code!'), item.name + ': unsafe strings never reach the UI')
    assert(!txt.includes('正在读取额度'), item.name + ': error never shown as loading')
    eq(byAttr(tree, 'role', 'progressbar').length, 0, item.name + ': no progress bar')
  }
})

define('R6-C HTTP/network/invalid JSON failures show explicit read failure with retry and recover only from authoritative state', async () => {
  const modes = [
    { name: 'http-500-json', mode: 'http-500', code: 'state-failed' },
    { name: 'http-500-nonjson', mode: 'http-500-text', code: 'http-500' },
    { name: 'invalid-json', mode: 'bad-json', code: 'invalid-json' },
    { name: 'network', mode: 'network', code: 'network' },
    { name: 'host-failure-json', mode: 'raw-json', raw: { ok: false, error: { code: 'state-failed' } }, code: 'state-failed' },
    { name: 'unsafe-failure-code', mode: 'raw-json', raw: { ok: false, error: { code: '<b>bad</b>' } }, code: 'state-failed' },
  ]
  for (const item of modes) {
    await boot({ state: makeState() })
    await hooks.pollState(); await settle(30)
    assert(hooks.getSnapshot().state !== null, item.name + ': healthy baseline')
    const claimsBefore = active.calls.filter((c) => c === 'claim').length
    active.scene.fetchMode = item.mode
    if (item.raw) active.scene.rawJson = item.raw
    await hooks.pollState(); await settle(40)
    const snap = hooks.getSnapshot()
    eq(snap.state, null, item.name + ': old numbers cleared')
    eq(snap.health, null, item.name + ': not mistaken for sleeping health')
    eq(snap.alerts.length, 0, item.name + ': no alerts')
    eq(snap.error, item.code, item.name + ': error code class')
    eq(active.calls.filter((c) => c === 'claim').length, claimsBefore, item.name + ': failed read consumes no alerts')
    const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
    let tree = settings.render({}); await settle(50); tree = settings.render({}); await settle(20); tree = settings.render({})
    eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'error', item.name + ': error overview state')
    const txt = todayText(tree)
    assert(txt.includes('读取失败'), item.name + ': explicit read failure copy')
    assert(!txt.includes('正在读取额度'), item.name + ': failure is not infinite loading')
    assert(!txt.includes('705.00') && !txt.includes('<b>') && !txt.includes('bad</b>'), item.name + ': stale/unsafe values hidden')
    eq(byAttr(tree, 'data-quota-budget-card').length, 0, item.name + ': no budget cards')
    eq(byAttr(tree, 'role', 'progressbar').length, 0, item.name + ': no progress')
    const retry = oneByAttr(tree, 'data-quota-action', 'retry-quota')
    assert(retry.props.disabled !== true, item.name + ': retry operable')
    const side = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
    const composer = ReactUI.mount(slotOf('conversation.input.right', 'ai-quota-guard').Component)
    const overlay = ReactUI.mount(slotOf('shell.overlay', 'ai-quota-guard-alert').Component)
    unavailablePanel(side.render({}), item.name + ': unavailable shell without amounts or progress')
    eq(composer.render({ useProjection: () => ({ next: { provider: 'acme-balance', model: 'm' } }) }), null, item.name + ': no composer placeholder')
    eq(overlay.render({}), null, item.name + ': no alert overlay')
    // Retry performs a fresh GET /state and only accepts a new trusted host response.
    const getsBefore = active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length
    delete active.scene.fetchMode; delete active.scene.rawJson
    active.scene.state = makeState({ sources: [makeSource('acme-balance', {}, { freeCents: 12345, effectiveRemainingCents: 90000 })] })
    retry.props.onClick(); await settle(90); tree = settings.render({}); await settle(20); tree = settings.render({})
    eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'green', item.name + ': retry recovers')
    assert(todayText(tree).includes('123.45'), item.name + ': fresh authoritative number displayed')
    assert(active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length > getsBefore, item.name + ': retry re-reads /state')
    eq(hooks.getSnapshot().error, null, item.name + ': recovered clears error')
    eq(hooks.getSnapshot().health, null, item.name + ': recovered has no health placeholder')
  }
})

define('R6-D sleeping refresh button re-reads state, automatic polling still recovers, and offline clears health', async () => {
  const sleeping = makeState({
    ok: false, phase: 'sleeping', reason: 'transport-unavailable', gaps: ['transport-unavailable', 'network-signal-unavailable'],
    trusted: false, alertsEnabled: false, normalIntervalMs: 30, sources: [makeSource('acme-balance')],
  })
  await boot({ state: sleeping })
  await hooks.pollState(); await settle(40)
  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let tree = settings.render({}); await settle(50); tree = settings.render({}); await settle(20); tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'unavailable', 'starts unavailable')
  const beforeGets = active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length
  active.scene.state = makeState({ sources: [makeSource('acme-balance', {}, { freeCents: 54321, effectiveRemainingCents: 90000 })] })
  oneByAttr(tree, 'data-quota-action', 'refresh-quota').props.onClick()
  await settle(90); tree = settings.render({}); await settle(20); tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'green', 'sleeping refresh re-reads and adopts fresh host state')
  assert(todayText(tree).includes('543.21'), 'fresh value shown after sleeping refresh')
  assert(active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length > beforeGets, 'refresh button triggered GET /state')
  eq(active.triggerCalls.length, 0, 'sleeping refresh does not force a host billing refresh')
  // Automatic polling: normalIntervalMs=30 is clamped to the existing 1s floor and keeps running.
  await boot({ state: sleeping })
  await hooks.pollState(); await settle(40)
  const pollBaseline = active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length
  active.scene.state = makeState({ sources: [makeSource('acme-balance', {}, { freeCents: 77700, effectiveRemainingCents: 90000 })] })
  const started = Date.now()
  while (hooks.getSnapshot().state === null && Date.now() - started < 2600) await new Promise((r) => setTimeout(r, 50))
  await settle(80)
  assert(hooks.getSnapshot().state !== null, 'automatic polling recovered without user action')
  assert(active.requests.filter((r) => r.method === 'GET' && r.url === API + '/state').length > pollBaseline, 'timer issued a new GET /state')
  tree = settings.render({}); await settle(20); tree = settings.render({})
  eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'green', 'auto poll updated overview')
  assert(todayText(tree).includes('777.00'), 'auto poll adopted authoritative value')
  // Offline invalidates the healthy placeholder; reconnecting starts from loading + a fresh read.
  await boot({ state: sleeping })
  await hooks.pollState(); await settle(40)
  assert(hooks.getSnapshot().health && hooks.getSnapshot().health.phase === 'sleeping', 'baseline health present')
  dispatchWindow('offline'); await settle(20)
  tree = settings.render({}); await settle(20); tree = settings.render({})
  eq(hooks.getSnapshot().health, null, 'offline clears health placeholder')
  eq(hooks.getSnapshot().state, null, 'offline keeps snapshot empty')
  eq(oneByAttr(tree, 'data-quota-overview', 'true').props['data-quota-overview-state'], 'offline', 'offline has its own state')
  assert(todayText(tree).includes('已离线'), 'offline copy shown')
})

define('R7-1 session-panel modes: compact is default, detailed keeps the full meter, hidden removes the section', async () => {
  const green = makeSource('acme-balance', {}, { freeCents: 70500, effectiveRemainingCents: 90000 })
  const red = makeSource('beta-balance', { label: '备用额度' }, { level: 'red', freeCents: -4321, gapCents: 4321, effectiveRemainingCents: 18000, safetyLineCents: 19500 })
  await boot({ state: makeState({ display: { panelMode: 'compact', composer: true }, sources: [green, red] }) })
  const panel = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let tree = panel.render({}); await settle(20); tree = panel.render({})
  const compact = oneByAttr(tree, 'data-quota-card', 'session-panel')
  eq(compact.props['data-quota-panel-mode'], 'compact', 'default panel is compact')
  assert(compact.props.className.includes('dshq-session-panel'), 'new panel carries scoped shell')
  const compactText = todayText(tree)
  for (const copy of ['虚构账单-acme-balance', '备用额度', '705.00', '43.21', '18.0%', '3.6%']) assert(compactText.includes(copy), 'compact shows label, free amount and ratio: ' + copy)
  assert(!compactText.includes('安全线') && !compactText.includes('账单时间') && !compactText.includes('查询时间'), 'compact omits detailed-only metadata')
  eq(byAttr(tree, 'role', 'progressbar').length, 0, 'compact has no progress bar')
  eq(byAttr(tree, 'data-quota-action', 'refresh-quota').length, 0, 'compact has no refresh action')
  const modes = byAttr(tree, 'data-quota-action', 'panel-mode')
  eq(modes.map((n) => n.props['data-quota-mode']), ['compact', 'detailed', 'hidden'], 'three mode buttons')
  eq(modes.map((n) => n.props['aria-pressed']), [true, false, false], 'compact is pressed')

  active.scene.state = makeState({ display: { panelMode: 'detailed', composer: true }, sources: [green, red] })
  await hooks.pollState(); await settle(40)
  tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'detailed')
  eq(byAttr(tree, 'role', 'progressbar').length, 2, 'detailed has one accessible meter per source')
  const detailedText = todayText(tree)
  assert(detailedText.includes('安全线') && detailedText.includes('账单时间') && detailedText.includes('查询时间') && detailedText.includes('-¥43.21'), 'detailed retains full authoritative information: ' + detailedText)
  eq(byAttr(tree, 'data-quota-action', 'refresh-quota').length, 1, 'detailed has refresh')

  active.scene.state = makeState({ display: { panelMode: 'hidden', composer: true }, sources: [green] })
  await hooks.pollState(); await settle(40)
  tree = panel.render({}); await settle(20)
  eq(tree, null, 'hidden removes the whole section')
  // Previous host projection only had display.sidebar. Keep reading that shape during rollout.
  active.scene.state = makeState({ display: { sidebar: true, composer: true }, sources: [green] })
  await hooks.pollState(); await settle(40)
  tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'detailed', 'legacy visible sidebar display maps to detailed')
  active.scene.state = makeState({ display: { sidebar: false, composer: true }, sources: [green] })
  await hooks.pollState(); await settle(40)
  tree = panel.render({}); await settle(20)
  eq(tree, null, 'legacy hidden sidebar display maps to hidden')
})

define('R7-2 panel controls persist through expectedRevision, hide immediately, and the settings page restores the section', async () => {
  await boot({ state: makeState({ display: { panelMode: 'compact', composer: true } }) })
  const panel = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let tree = panel.render({}); await settle(20); tree = panel.render({})
  const beforePost = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API).length
  byAttr(tree, 'data-quota-action', 'panel-mode').find((n) => n.props['data-quota-mode'] === 'detailed').props.onClick()
  await waitFor(() => active.store.read(FEATURE_ID).settings.sessionPanelMode === 'detailed', 'detailed persisted')
  await settle(80); tree = panel.render({}); await settle(20); tree = panel.render({})
  const updates = active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API)
  eq(updates.length, beforePost + 1, 'one explicit update POST')
  eq(updates[updates.length - 1].body.action, 'update', 'uses settings update')
  eq(updates[updates.length - 1].body.patch.sessionPanelMode, 'detailed', 'only the mode is patched')
  assert(typeof updates[updates.length - 1].body.expectedRevision === 'string' && updates[updates.length - 1].body.expectedRevision.length > 0, 'carries the revision read from settings GET')
  assert(!('showSidebar' in updates[updates.length - 1].body.patch), 'does not write deprecated sidebar field')
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'detailed', 'host projection updates visible mode')
  eq(active.requests.filter((r) => r.method === 'GET' && r.url.startsWith(SETTINGS_API + '?')).length > 0, true, 'read current revision first')

  byAttr(tree, 'data-quota-action', 'panel-mode').find((n) => n.props['data-quota-mode'] === 'hidden').props.onClick()
  await waitFor(() => active.store.read(FEATURE_ID).settings.sessionPanelMode === 'hidden', 'hidden persisted')
  await settle(80); tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(tree, null, 'choosing hidden removes the panel')

  const settings = ReactUI.mount(slotOf('settings.localPlugins.tab', 'ai-quota-guard').Component)
  let settingsTree = settings.render({}); await settle(70); settingsTree = settings.render({}); await settle(20); settingsTree = settings.render({})
  const select = oneByAttr(settingsTree, 'data-quota-field', 'sessionPanelMode')
  eq(select.props.value, 'hidden', 'settings page exposes the persisted hidden mode for recovery')
  eq(select.props.children.map((o) => o.props.value), ['compact', 'detailed', 'hidden'], 'settings select offers all three modes')
  select.props.onChange({ target: { value: 'detailed' } })
  settingsTree = settings.render({}); await settle(20); settingsTree = settings.render({})
  oneByAttr(settingsTree, 'data-quota-action', 'save').props.onClick()
  await waitFor(() => active.store.read(FEATURE_ID).settings.sessionPanelMode === 'detailed', 'restored from settings')
  await settle(80)
  await hooks.pollState(); await settle(40)
  tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'detailed', 'settings recovery brings the section back')
})

define('R7-3 panel mode write failure keeps the current view and surfaces a safe error; no optimistic switch or retry', async () => {
  await boot({ state: makeState({ display: { panelMode: 'compact', composer: true } }) })
  const panel = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let tree = panel.render({}); await settle(20); tree = panel.render({})
  // Hold the settings GET (a pure read) before the write so the pending state can be checked.
  // The fake rejects the following write before mutating its store, like a failed HTTP write.
  const gate = installGate('GET ' + SETTINGS_API)
  active.scene.settingsWriteError = 'fixture settings failure with private detail'
  byAttr(tree, 'data-quota-action', 'panel-mode').find((n) => n.props['data-quota-mode'] === 'detailed').props.onClick()
  await waitFor(() => gate.armed === true, 'write awaited')
  tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'compact', 'still compact while write pending')
  assert(byAttr(tree, 'data-quota-action', 'panel-mode').every((n) => n.props.disabled === true), 'mode controls disabled while busy')
  releaseGate('GET ' + SETTINGS_API)
  await settle(80); tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'compact', 'failed write keeps authoritative mode')
  const error = oneByAttr(tree, 'data-quota-panel-error', 'true')
  assert(todayText(error).includes('[panel-mode-failed]'), 'safe error code shown')
  assert(!todayText(error).includes('private detail'), 'raw upstream error text is not shown')
  assert(byAttr(tree, 'data-quota-action', 'panel-mode').every((n) => n.props.disabled !== true), 'controls available again after failure')
  eq(active.requests.filter((r) => r.method === 'POST' && r.url === SETTINGS_API).length, 1, 'failed save is not retried automatically')
  eq(active.store.describe(FEATURE_ID).settings.sessionPanelMode, 'compact', 'store unchanged')
})

// R8 — the session-panel section must not disappear when a saved display mode is known but the
// host has no trustworthy budget yet (for example during remount or while today's cost syncs).
define('R8-1 compact section stays available during remount/empty-budget states without showing amounts or progress', async () => {
  const compact = { panelMode: 'compact', composer: true }
  const cases = [
    {
      name: 'remount-empty',
      state: makeState({ display: compact, sources: [] }),
      expected: ['额度', '同步'],
    },
    {
      name: 'today-cost-not-ready',
      state: makeState({
        display: compact,
        sources: [makeSource('codemaker-hub', {
          label: 'CodeMaker 月度额度', authorized: true, status: 'error', budget: null,
          failure: { code: 'invalid-response', message: '数据源响应内容不合法' }, backoffUntil: '2026-03-18T04:00:30.000Z',
        })],
      }),
      expected: ['额度', '暂不可用'],
    },
    {
      name: 'not-authorized',
      state: makeState({
        display: compact,
        sources: [makeSource('codemaker-hub', { authorized: false, status: 'unauthorized', budget: null })],
      }),
      expected: ['等待数据源授权'],
    },
  ]
  for (const item of cases) {
    await boot({ state: item.state })
    await hooks.pollState(); await settle(30)
    const panel = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
    let tree = panel.render({}); await settle(20); tree = panel.render({})
    const shell = oneByAttr(tree, 'data-quota-card', 'session-panel')
    eq(shell.props['data-quota-panel-mode'], 'compact', item.name + ': saved compact mode remains visible')
    const notice = oneByAttr(tree, 'data-quota-panel-unavailable', 'true')
    const noticeText = todayText(notice)
    for (const expected of item.expected) assert(noticeText.includes(expected), item.name + ': explanatory copy includes ' + expected + '; got ' + noticeText)
    assert(!noticeText.includes('705.00') && !noticeText.includes('43.21') && !noticeText.includes('正在读取宿主返回的额度状态'), item.name + ': no old/example amount and not infinite loading')
    eq(byAttr(tree, 'data-quota-panel-free').length, 0, item.name + ': no free amount hook')
    eq(byAttr(tree, 'data-quota-panel-ratio').length, 0, item.name + ': no ratio hook')
    eq(byAttr(tree, 'role', 'progressbar').length, 0, item.name + ': no progress bar')
    eq(byAttr(tree, 'data-quota-action', 'refresh-quota').length, 0, item.name + ': compact keeps no refresh action')
    const modes = byAttr(tree, 'data-quota-action', 'panel-mode')
    eq(modes.map((n) => n.props['data-quota-mode']), ['compact', 'detailed', 'hidden'], item.name + ': mode controls stay reachable')
    eq(modes.map((n) => n.props['aria-pressed']), [true, false, false], item.name + ': compact remains selected')
    assert(modes.every((n) => n.props.disabled !== true), item.name + ': controls are not blocked')
    eq(hooks.getSnapshot().state, item.state.ok === true ? hooks.getSnapshot().state : null, item.name + ': snapshot/health safety remains authoritative')
    eq(hooks.getSnapshot().alerts.length, 0, item.name + ': no alert from an empty budget')
  }
})

define('R8-2 inactive display stays hidden across read errors; detailed unavailable view keeps its shell and retry action', async () => {
  const green = (free) => makeState({ display: { panelMode: 'compact', composer: true }, sources: [makeSource('acme-balance', {}, { freeCents: free, effectiveRemainingCents: 90000 })] })
  await boot({ state: green(70500) })
  await hooks.pollState(); await settle(30)
  const panel = ReactUI.mount(slotOf('conversation.session.panel.section', 'ai-quota-guard').Component)
  let tree = panel.render({}); await settle(20); tree = panel.render({})
  assert(todayText(tree).includes('705.00'), 'baseline compact amount shown')

  // A sleeping host has no snapshot, but the last authoritative mode keeps the section anchored.
  active.scene.state = { ok: false, phase: 'sleeping', reason: 'transport-unavailable', gaps: ['transport-unavailable'], trusted: false, alertsEnabled: false, display: { panelMode: 'compact', composer: true }, normalIntervalMs: 300000, sources: [] }
  await hooks.pollState(); await settle(30); tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'compact', 'compact shell survives sleeping health')
  assert(todayText(tree).includes('等待受控网络') || todayText(tree).includes('尚未接入'), 'safe unavailable copy shown')
  assert(!todayText(tree).includes('705.00'), 'old amount removed while sleeping')
  eq(hooks.getSnapshot().state, null, 'sleeping remains without a trusted snapshot')

  active.scene.state = green(12345)
  await hooks.pollState(); await settle(30); tree = panel.render({}); await settle(20); tree = panel.render({})
  assert(todayText(tree).includes('123.45') && !todayText(tree).includes('705.00'), 'fresh compact value returns')

  active.scene.fetchMode = 'http-500'
  await hooks.pollState(); await settle(30); tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-panel-unavailable', 'true').props['data-quota-panel-unavailable'], 'true', 'read failure uses anchored unavailable shell')
  assert(!todayText(tree).includes('123.45'), 'read failure removes old amount')
  assert(byAttr(tree, 'data-quota-action', 'panel-mode').length === 3, 'mode controls survive read failure')

  delete active.scene.fetchMode
  active.scene.state = makeState({ display: { panelMode: 'hidden', composer: true } })
  await hooks.pollState(); await settle(30); tree = panel.render({}); await settle(20)
  eq(tree, null, 'explicit hidden removes the whole section')
  active.scene.fetchMode = 'http-500'
  await hooks.pollState(); await settle(30); tree = panel.render({}); await settle(20)
  eq(tree, null, 'hidden remains hidden across a later read failure (no flash back on error)')

  delete active.scene.fetchMode
  active.scene.state = makeState({
    display: { panelMode: 'detailed', composer: true },
    sources: [makeSource('codemaker-hub', { label: 'CodeMaker 月度额度', authorized: true, status: 'error', budget: null, failure: { code: 'invalid-response', message: '数据源响应内容不合法' } })],
  })
  await hooks.pollState(); await settle(30); tree = panel.render({}); await settle(20); tree = panel.render({})
  eq(oneByAttr(tree, 'data-quota-card', 'session-panel').props['data-quota-panel-mode'], 'detailed', 'detailed also remains anchored')
  assert(todayText(oneByAttr(tree, 'data-quota-panel-unavailable', 'true')).includes('额度'), 'detailed displays safe unavailable copy')
  eq(byAttr(tree, 'role', 'progressbar').length, 0, 'detailed unavailable view has no progress')
  eq(byAttr(tree, 'data-quota-action', 'refresh-quota').length, 1, 'detailed unavailable view keeps explicit refresh')
  assert(byAttr(tree, 'data-quota-action', 'panel-mode').every((n) => n.props.disabled !== true), 'detailed controls remain operable')
})


for (const item of tests) await test(item.name, item.fn)

console.log(`\n${passed} passed, ${failed} failed, ${tests.length} total`)
console.log('RED/GREEN evidence log written by caller; isolated run root: ' + runRoot)
if (failed > 0) process.exitCode = 1
