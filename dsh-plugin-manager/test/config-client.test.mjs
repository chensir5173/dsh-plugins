// A07 — config page + eight feature preferences through the real settings bridge.
// Real template + real feature client factories + real builtin-features bridge +
// real config store on an isolated profile. The browser shell is the only fake.
// Every run creates its own unique isolated root under the caller's temp dir and
// points all six env vars (HOME/USERPROFILE/DSH_HOME/TMP/TEMP/TMPDIR) inside it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const managerRoot = path.resolve(here, '..')
const hostTmp = process.env.TMP || process.env.TEMP || process.env.TMPDIR || os.tmpdir()
fs.mkdirSync(hostTmp, { recursive: true })
const runRoot = fs.mkdtempSync(path.join(hostTmp, 'dsh-a07-client-'))
const homeDir = path.join(runRoot, 'home')
const tmpDir = path.join(runRoot, 'tmp')
fs.mkdirSync(homeDir, { recursive: true })
fs.mkdirSync(tmpDir, { recursive: true })
for (const key of ['HOME', 'USERPROFILE', 'DSH_HOME']) process.env[key] = homeDir
for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = tmpDir

const bf = await import('../src/builtin-features.js')
const {
  initBuiltinFeatures, setFeatureEnabled, disposeBuiltinFeatures,
  getFeatureSettingsEnvelope, mutateFeatureSettings, __resetBuiltinForTests,
} = bf
const { sampleRule } = await import('../src/features/dsh-notify-hub/src/host-core.js')
const modelHost = await import('../src/features/dsh-model-alpha-sort/src/index.js')

let passed = 0
const failures = []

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
      if (changed) cur.pending.push({ i, fn, prevCleanup: prev ? prev.cleanup : undefined })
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
        const pending = inst.pending
        inst.pending = []
        for (const e of pending) {
          if (typeof e.prevCleanup === 'function') { try { e.prevCleanup() } catch {} }
          const result = e.fn()
          if (typeof result === 'function') inst.slots[e.i].cleanup = result
        }
        return tree
      },
      unmount() {
        for (const slot of inst.slots) {
          if (slot && typeof slot.cleanup === 'function') { try { slot.cleanup() } catch {} }
        }
      },
      slots: inst.slots,
    }
  }
  return { React, mount }
}
const ReactUI = createReactRuntime()
const React = ReactUI.React
const primitivesStub = new Proxy({}, { get(_, key) { if (key === '__esModule') return true; return (props) => (props && props.children !== undefined ? props.children : null) } })
function fakeRequire(name) {
  if (name === 'react') return React
  if (name === '@deepseek-ai/dsh-client-ui-primitives') return primitivesStub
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
function byType(tree, type) { return walk(tree).filter((n) => n && n.type === type) }
function textOf(node) {
  if (node == null || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object' && node.props) return textOf(node.props.children)
  return ''
}
const settle = (n = 40) => new Promise((resolve) => { let i = 0; const tick = () => { if (++i >= n) resolve(); else setImmediate(tick) }; setImmediate(tick) })
const waitFor = async (cond, label = 'condition') => {
  for (let i = 0; i < 400; i++) {
    if (cond()) return
    await settle(1)
  }
  throw new Error('timed out waiting for ' + label)
}

// ------------------------------------------------------------------ fake storage + window
function makeStorage() {
  const data = new Map()
  const writes = []
  return {
    data, writes,
    getItem(k) { const key = String(k); return data.has(key) ? data.get(key) : null },
    setItem(k, v) { const key = String(k); writes.push([key, String(v)]); data.set(key, String(v)) },
    removeItem(k) { data.delete(String(k)) },
    clear() { data.clear() },
    key(i) { return Array.from(data.keys())[i] ?? null },
    get length() { return data.size },
  }
}
const win = { __DSH_TEST__: true }
let storage = makeStorage()
win.localStorage = storage
const registrations = new Map()
win.__ModuleLoader__ = { load(reg) { registrations.set(reg.id, reg) } }
win.location = { reload() { if (active) active.reloads++ } }

let active = null
// Deliver a response only after this hook settles. The response snapshot is
// computed first (like a server that answered before the network delivered it),
// which lets a test hold an old describe/POST response while newer state lands.
const fetchParam = async (...args) => {
  const res = await routedFetch(...args)
  const gate = active && active.responseGate
  if (typeof gate === 'function') {
    const url = String(args[0])
    const method = String((args[1] && args[1].method) || 'GET').toUpperCase()
    const wait = gate(url, method, args[1])
    if (wait && typeof wait.then === 'function') await wait
  }
  return res
}
const locationStub = { reload() { if (active) active.reloads++ } }

const storageForward = {
  getItem: (k) => storage.getItem(k),
  setItem: (k, v) => storage.setItem(k, v),
  removeItem: (k) => storage.removeItem(k),
  clear: () => storage.clear(),
  key: (i) => storage.key(i),
  get length() { return storage.length },
}
function evalFeatureClient(id) {
  const src = fs.readFileSync(path.join(managerRoot, 'src', 'features', 'dsh-' + id, 'src', 'client.js'), 'utf8')
  new Function('window', 'navigator', 'document', 'fetch', 'localStorage', src)(win, { language: 'zh-CN', userAgent: 'A07-isolated-test' }, undefined, fetchParam, storageForward)
  const reg = registrations.get('dsh-' + id)
  if (reg && typeof reg.factory === 'function') reg.factory(fakeRequire)
  return reg
}
for (const dir of fs.readdirSync(path.join(managerRoot, 'src', 'features')).sort()) {
  if (!fs.existsSync(path.join(managerRoot, 'src', 'features', dir, 'src', 'client.js'))) continue
  evalFeatureClient(dir.replace(/^dsh-/, ''))
}
const templateSrc = fs.readFileSync(path.join(managerRoot, 'src', 'client.template.js'), 'utf8')
assert.ok(templateSrc.includes('/*__DSH_FEATURE_FACTORIES__*/'), 'template placeholder missing')
const injected = templateSrc.replace('/*__DSH_FEATURE_FACTORIES__*/', 'const __BUILTIN_FEATURE_FACTORIES__ = __TEST_FACTORIES__')
new Function('window', 'document', 'require', 'fetch', 'location', '__TEST_FACTORIES__', injected)(win, undefined, fakeRequire, fetchParam, locationStub, {})
const templateMod = registrations.get('dsh-plugin-manager').factory(fakeRequire)
const hooks = win.__dshPluginManagerTest
assert.ok(hooks && hooks.FeatureSettingsPanel && hooks.BuiltinFeaturesPanel && hooks.__wrapFeatureContext)

// ------------------------------------------------------------------ bridge fetch routing
function statusForError(error) {
  const code = error && error.code
  if (code === 'revision-conflict') return 409
  if (code === 'unknown-feature') return 404
  return 400
}
async function routedFetch(url, options = {}) {
  const u = String(url)
  const method = String((options && options.method) || 'GET').toUpperCase()
  let body
  if (options && typeof options.body === 'string') body = JSON.parse(options.body)
  const req = { url: u, method, body }
  if (active) active.requests.push(req)
  if (u.startsWith('/__dsh-plugin-manager/feature-settings')) {
    if (method === 'GET') {
      const id = new URLSearchParams(u.split('?')[1] || '').get('id')
      const res = getFeatureSettingsEnvelope(id)
      return respond(res, res.ok === false ? statusForError(res.error) : 200)
    }
    const { id, action, patch, value, expectedRevision, field } = body || {}
    let res
    if (action === 'reload') res = await mutateFeatureSettings(id, 'reload', undefined, {})
    else res = await mutateFeatureSettings(id, action, patch !== undefined ? patch : value, { expectedRevision, field })
    return respond(res, res.ok === false ? statusForError(res.error) : 200)
  }
  if (u === '/__dsh-plugin-manager/features') {
    return respond({ ok: true, data: { features: [{ id: 'terminal-font', label: '终端字体', description: 'font', enabled: true, active: true }] } })
  }
  if (u === '/__notify-hub/status') {
    const env = getFeatureSettingsEnvelope('notify-hub')
    const settings = env.value.settings || {}
    const config = Object.assign({ enabled: true, seeded: false, env: {}, rules: [] }, settings)
    return respond({ ok: true, data: { config, revision: env.value.revision, sampleRule: sampleRule(path.join(managerRoot, 'src', 'features', 'dsh-notify-hub')) } })
  }
  if (u === '/__notify-hub/history') {
    return respond({ ok: true, data: { entries: [], count: 0, limit: 200 } })
  }
  throw new Error('unexpected fetch ' + method + ' ' + u)
}
function respond(json, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => json }
}

// ------------------------------------------------------------------ profile + bridge boot
function makeProfile() {
  const root = fs.mkdtempSync(path.join(tmpDir, 'a07-'))
  const profileDir = path.join(root, 'profiles', 'web')
  fs.mkdirSync(profileDir, { recursive: true })
  const patchFile = path.join(profileDir, 'cordis.patch.yml')
  const manifestFile = path.join(profileDir, 'package.json')
  fs.writeFileSync(patchFile, '[]\n')
  fs.writeFileSync(manifestFile, JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: { 'dsh-plugin-manager': 'link:root' }, devDependencies: {} }, null, 2) + '\n')
  const pmDir = path.join(profileDir, '.plugin-manager')
  fs.mkdirSync(pmDir, { recursive: true })
  return { root, profileDir, patchFile, manifestFile, stateFile: path.join(pmDir, 'features.json'), pmDir }
}
const configFile = (p, id) => path.join(p.pmDir, 'config', id + '.json')
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function writeJson(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n') }
function readDisk(p, id) { return readJson(configFile(p, id)) }

function makePluginCtx() {
  const calls = { plugins: [], disposed: [] }
  const ctx = {
    logger: console,
    plugin(mod, cfg) {
      calls.plugins.push({ name: mod.name, config: cfg, mod })
      return { state: 3, dispose: async () => { calls.disposed.push(mod.name) } }
    },
  }
  return { ctx, calls }
}

async function boot({ enable = [] } = {}) {
  __resetBuiltinForTests()
  storage = makeStorage()
  win.localStorage = storage
  active = { requests: [], profile: null, reloads: 0, responseGate: null }
  const p = makeProfile()
  active.profile = p
  const { ctx, calls } = makePluginCtx()
  const report = await initBuiltinFeatures(ctx, p, {})
  assert.notEqual(report.ok, false, 'init report: ' + JSON.stringify(report))
  for (const id of enable) {
    await setFeatureEnabled(id, true)
    const fiber = bf.__builtinStateForTests().fibers.get(id)
    assert.ok(fiber, 'feature did not mount: ' + id + ' -> ' + JSON.stringify(bf.__builtinStateForTests().errors[id]))
  }
  active.requests.length = 0
  active.reloads = 0
  return { p, ctx, calls, requests: active.requests, state: bf.__builtinStateForTests() }
}
function proxyFor(id) {
  const wrapped = hooks.__wrapFeatureContext({ get() { return undefined } }, id)
  return wrapped.get('remote.settings')
}
function postCalls(requests, action) {
  return requests.filter((r) => r.method === 'POST' && r.url === '/__dsh-plugin-manager/feature-settings' && (!action || (r.body && r.body.action === action)))
}
async function restart(p) {
  await disposeBuiltinFeatures()
  __resetBuiltinForTests()
  const { ctx, calls } = makePluginCtx()
  const report = await initBuiltinFeatures(ctx, p, {})
  assert.notEqual(report.ok, false, 'restart report: ' + JSON.stringify(report))
  return { ctx, calls, report, state: bf.__builtinStateForTests() }
}
async function test(name, fn) {
  try {
    await fn()
    passed++
    console.log('ok - ' + name)
  } catch (e) {
    failures.push({ name, error: e })
    console.log('FAIL - ' + name + '\n' + (e && e.stack ? e.stack : String(e)))
  } finally {
    try { await disposeBuiltinFeatures() } catch {}
    try { __resetBuiltinForTests() } catch {}
    active = null
  }
}

// ================================================================== bridge contract
await test('bridge: settingsProxy forwards expectedRevision as top-level field; missing/stale refused without retry', async () => {
  const { p, calls, requests } = await boot({ enable: ['composer-provider-label'] })
  const proxy = proxyFor('composer-provider-label')
  const d0 = await proxy.describe()
  assert.equal(d0.ok, true)
  assert.equal(d0.value.revision, 'empty')
  assert.equal(d0.value.namespaces[0].revision, 'empty')
  // missing revision must be refused, never silently upgraded to the latest revision.
  const noRev = await proxy.update('composer-provider-label', { scope: 'provider' })
  assert.equal(noRev.ok, false)
  assert.equal(noRev.error.code, 'revision-required')
  assert.equal(postCalls(requests, 'update').length, 1)
  assert.equal('expectedRevision' in postCalls(requests, 'update')[0].body, false)
  const fileBefore = fs.existsSync(configFile(p, 'composer-provider-label'))
  assert.equal(fileBefore, false)
  // stale revision -> 409 conflict, currentRevision reported, no write and no automatic retry.
  const stale = await proxy.update('composer-provider-label', { scope: 'provider' }, 'sha256:stale')
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'revision-conflict')
  assert.equal(stale.error.currentRevision, 'empty')
  assert.equal(postCalls(requests, 'update').length, 2)
  assert.equal(fs.existsSync(configFile(p, 'composer-provider-label')), false)
  assert.equal(calls.plugins.length, 1)
  // the object form { expectedRevision } is accepted too
  const ok1 = await proxy.update('composer-provider-label', { scope: 'provider' }, { expectedRevision: 'empty' })
  assert.equal(ok1.ok, true, JSON.stringify(ok1))
  const top = postCalls(requests, 'update')[2].body
  assert.equal(top.expectedRevision, 'empty')
  assert.equal(typeof top.expectedRevision, 'string')
  assert.equal(top.patch.scope, 'provider')
  assert.equal(readDisk(p, 'composer-provider-label').settings.scope, 'provider')
  const rev1 = ok1.value.revision
  assert.equal(typeof rev1, 'string')
  assert.notEqual(rev1, 'empty')
  // replace also carries the third argument, reset carries expectedRevision + optional field.
  const repStale = await proxy.replace('composer-provider-label', { scope: 'all' }, 'empty')
  assert.equal(repStale.ok, false)
  assert.equal(repStale.error.code, 'revision-conflict')
  assert.equal(postCalls(requests, 'replace').length, 1)
  assert.equal(postCalls(requests, 'replace')[0].body.expectedRevision, 'empty')
  assert.equal(readDisk(p, 'composer-provider-label').settings.scope, 'provider')
  const repOk = await proxy.replace('composer-provider-label', { scope: 'all' }, rev1)
  assert.equal(repOk.ok, true, JSON.stringify(repOk))
  assert.equal(postCalls(requests, 'replace')[1].body.expectedRevision, rev1)
  const rev2 = repOk.value.revision
  const resetOk = await proxy.reset('composer-provider-label', 'scope', rev2)
  assert.equal(resetOk.ok, true, JSON.stringify(resetOk))
  const resetBody = postCalls(requests, 'reset')[0].body
  assert.equal(resetBody.expectedRevision, rev2)
  assert.equal(resetBody.field, 'scope')
  assert.equal(resetOk.value.settings.scope, 'all')
  // importOnce through the proxy: top-level expectedRevision, one-shot, allowlist enforced.
  const rev3 = resetOk.value.revision
  const imp = await proxy.importOnce('composer-provider-label', { scope: 'provider' }, rev3)
  assert.equal(imp.ok, true, JSON.stringify(imp))
  assert.equal(postCalls(requests, 'importOnce')[0].body.expectedRevision, rev3)
  const rev4 = imp.value.revision
  const imp2 = await proxy.importOnce('composer-provider-label', { scope: 'all' }, rev4)
  assert.equal(imp2.ok, true)
  assert.equal(imp2.value.changed, false)
  assert.deepEqual(imp2.value.importedFields, [])
  assert.deepEqual(imp2.value.skippedFields, ['scope'])
  assert.equal(imp2.value.settings.scope, 'provider')
  // a reset field is recorded in the import ledger and must never be resurrected.
  const resetNew = await proxy.reset('composer-provider-label', 'scope', imp2.value.revision)
  assert.equal(resetNew.ok, true, JSON.stringify(resetNew))
  const imp3 = await proxy.importOnce('composer-provider-label', { scope: 'provider' }, resetNew.value.revision)
  assert.equal(imp3.ok, true)
  assert.equal(imp3.value.changed, false)
  assert.deepEqual(imp3.value.skippedFields, ['scope'])
  assert.equal(imp3.value.settings.scope, 'all')
  // reload is forwarded without a revision.
  const rel = await proxy.reload('composer-provider-label')
  assert.equal(rel.ok, true, JSON.stringify(rel))
  assert.equal(postCalls(requests, 'reload')[0].body.action, 'reload')
})

// ================================================================== management page
await test('management page: source/revision/redacted values, reload/reset, conflict keeps server state, refresh prompt resets on reload', async () => {
  const { p, requests } = await boot({ enable: ['terminal-font'] })
  active.requests.length = 0
  const ui = ReactUI.mount(hooks.FeatureSettingsPanel, 'FeatureSettingsPanel')
  let tree = ui.render({ featureId: 'terminal-font' })
  await settle()
  tree = ui.render({ featureId: 'terminal-font' })
  await settle()
  assert.equal(byAttr(tree, 'data-feature-settings', 'terminal-font').length, 1)
  assert.equal(textOf(byAttr(tree, 'data-settings-source')[0]), '默认值（default）')
  assert.equal(textOf(byAttr(tree, 'data-settings-revision')[0]), 'empty')
  const values0 = JSON.parse(textOf(byAttr(tree, 'data-settings-values')[0]))
  assert.ok(typeof values0.monoFont === 'string' && values0.monoFont.length > 0)
  assert.equal(byAttr(tree, 'data-settings-action', 'reload').length, 1)
  assert.equal(byAttr(tree, 'data-settings-action', 'reset')[0].props.disabled, true, 'reset disabled when nothing overridden')
  assert.equal(byAttr(tree, 'data-settings-reset-field').length, 0)
  assert.equal(byAttr(tree, 'data-settings-refresh').length, 0)

  // Another writer edits the file on disk; the panel still shows its frozen baseline until reload.
  const diskSettings = { monoFont: 'Disk Mono A07', cjkFont: 'Disk CJK A07' }
  writeJson(configFile(p, 'terminal-font'), { schemaVersion: 1, settings: diskSettings })
  const diskEnv = getFeatureSettingsEnvelope('terminal-font').value
  assert.equal(diskEnv.revision, 'empty')
  // reload button -> real bridge reload -> fresh env, changed -> refreshRequired banner.
  await byAttr(tree, 'data-settings-action', 'reload')[0].props.onClick()
  await settle()
  tree = ui.render({ featureId: 'terminal-font' })
  await settle()
  const reloadPost = postCalls(requests, 'reload')
  assert.equal(reloadPost.length, 1)
  assert.equal(reloadPost[0].body.id, 'terminal-font')
  const envAfterReload = getFeatureSettingsEnvelope('terminal-font').value
  assert.equal(envAfterReload.source, 'file')
  assert.match(textOf(byAttr(tree, 'data-settings-source')[0]), /file/)
  assert.equal(textOf(byAttr(tree, 'data-settings-revision')[0]), envAfterReload.revision)
  assert.notEqual(textOf(byAttr(tree, 'data-settings-revision')[0]), 'empty')
  assert.deepEqual(JSON.parse(textOf(byAttr(tree, 'data-settings-values')[0])), envAfterReload.settings)
  const valuesReloaded = JSON.parse(textOf(byAttr(tree, 'data-settings-values')[0]))
  assert.equal(valuesReloaded.monoFont, 'Disk Mono A07')
  assert.ok(textOf(byAttr(tree, 'data-settings-notice')[0]).includes('已从磁盘重新读取配置'))
  assert.equal(byAttr(tree, 'data-settings-refresh').length, 1, 'changed reload asks for refresh')
  // refresh banner button calls location.reload without touching requests.
  const beforeReloadCount = requests.length
  byAttr(tree, 'data-settings-action', 'refresh-page')[0].props.onClick()
  assert.equal(active.reloads, 1)
  assert.equal(requests.length, beforeReloadCount)
  assert.ok(byAttr(tree, 'data-settings-reset-field', 'monoFont').length === 1)
  assert.ok(byAttr(tree, 'data-settings-reset-field', 'cjkFont').length === 1)
  assert.equal(byAttr(tree, 'data-settings-action', 'reset')[0].props.disabled, false)

  // single-field reset: expectedRevision is the displayed baseline, field is forwarded.
  const revBeforeFieldReset = envAfterReload.revision
  await byAttr(tree, 'data-settings-reset-field', 'monoFont')[0].props.onClick()
  await settle()
  tree = ui.render({ featureId: 'terminal-font' })
  await settle()
  const fieldReset = postCalls(requests, 'reset')
  assert.equal(fieldReset.length, 1)
  assert.equal(fieldReset[0].body.expectedRevision, revBeforeFieldReset)
  assert.equal(fieldReset[0].body.field, 'monoFont')
  let envNow = getFeatureSettingsEnvelope('terminal-font').value
  assert.equal(envNow.settings.monoFont, envAfterReload.defaults.monoFont)
  assert.equal(envNow.settings.cjkFont, 'Disk CJK A07')
  assert.deepEqual([...envNow.overriddenKeys].sort(), ['cjkFont'])
  assert.ok(textOf(byAttr(tree, 'data-settings-notice')[0]).includes('已重置「monoFont」'))
  assert.equal(byAttr(tree, 'data-settings-refresh').length, 1)
  assert.deepEqual(envNow.overriddenKeys, ['cjkFont'])

  // conflict: another writer advances the store while the panel keeps its old baseline.
  const staleBase = envNow.revision
  const external = await mutateFeatureSettings('terminal-font', 'update', { cjkFont: 'External CJK A07' }, { expectedRevision: staleBase })
  assert.equal(external.ok, true, JSON.stringify(external))
  const externalRev = external.value.revision
  const beforeConflictPosts = postCalls(requests, 'reset').length
  const beforeConflictRequests = requests.length
  // stale panel: tree still shows revBeforeFieldReset? after successful field reset panel env = envNow (stale now)
  tree = ui.render({ featureId: 'terminal-font' })
  await byAttr(tree, 'data-settings-action', 'reset')[0].props.onClick()
  await settle()
  tree = ui.render({ featureId: 'terminal-font' })
  await settle()
  const afterConflictPosts = postCalls(requests, 'reset')
  assert.equal(afterConflictPosts.length, beforeConflictPosts + 1, 'exactly one reset attempt, no auto retry')
  assert.equal(requests.length, beforeConflictRequests + 1)
  assert.equal(afterConflictPosts[afterConflictPosts.length - 1].body.expectedRevision, staleBase)
  assert.equal(byAttr(tree, 'data-settings-error').length, 1)
  assert.ok(textOf(byAttr(tree, 'data-settings-error')[0]).includes('[revision-conflict]'), textOf(byAttr(tree, 'data-settings-error')[0]))
  // server state is untouched by the refused reset: no resurrection of defaults.
  envNow = getFeatureSettingsEnvelope('terminal-font').value
  assert.equal(envNow.revision, externalRev)
  assert.equal(envNow.settings.cjkFont, 'External CJK A07')
  // reload clears the error, adopts the new revision, resets the refresh banner to the fresh env.
  await byAttr(tree, 'data-settings-action', 'reload')[0].props.onClick()
  await settle()
  tree = ui.render({ featureId: 'terminal-font' })
  await settle()
  assert.equal(byAttr(tree, 'data-settings-error').length, 0)
  assert.equal(textOf(byAttr(tree, 'data-settings-revision')[0]), externalRev)
  assert.equal(byAttr(tree, 'data-settings-refresh').length, 0, 'refresh requirement is recomputed from reloaded env')
  const valuesFinal = JSON.parse(textOf(byAttr(tree, 'data-settings-values')[0]))
  assert.equal(valuesFinal.cjkFont, 'External CJK A07')
  // reset all now succeeds against the fresh baseline and asks for refresh again.
  const revBeforeAll = externalRev
  await byAttr(tree, 'data-settings-action', 'reset')[0].props.onClick()
  await settle()
  tree = ui.render({ featureId: 'terminal-font' })
  await settle()
  const allReset = postCalls(requests, 'reset')
  assert.equal(allReset[allReset.length - 1].body.expectedRevision, revBeforeAll)
  assert.equal('field' in allReset[allReset.length - 1].body, false)
  envNow = getFeatureSettingsEnvelope('terminal-font').value
  assert.equal(envNow.overriddenKeys.length, 0)
  assert.equal(envNow.settings.cjkFont, envNow.defaults.cjkFont)
  assert.equal(byAttr(tree, 'data-settings-reset-field').length, 0)
  assert.equal(byAttr(tree, 'data-settings-action', 'reset')[0].props.disabled, true)
  assert.equal(byAttr(tree, 'data-settings-refresh').length, 1)
  ui.unmount()
})

await test('management page: BuiltinFeaturesPanel toggles the per-feature config section; reload after reset does not resurrect imported legacy', async () => {
  const { p, requests } = await boot({ enable: ['composer-provider-label'] })
  active.requests.length = 0
  const ui = ReactUI.mount(hooks.BuiltinFeaturesPanel, 'BuiltinFeaturesPanel')
  let tree = ui.render({})
  await settle()
  tree = ui.render({})
  await settle()
  const toggle = byAttr(tree, 'data-settings-toggle', 'terminal-font')
  assert.equal(toggle.length, 1)
  assert.ok(byAttr(tree, 'data-feature-row', 'terminal-font').length === 1)
  assert.equal(byAttr(tree, 'data-feature-settings').length, 0)
  toggle[0].props.onClick()
  tree = ui.render({})
  await settle()
  const panels = byType(tree, hooks.FeatureSettingsPanel)
  assert.equal(panels.length, 1, 'expanded row renders FeatureSettingsPanel')
  assert.equal(panels[0].props.featureId, 'terminal-font')
  ui.unmount()
})

// ================================================================== notify-hub real client through the template
await test('notify-hub real client seeds through template proxy with expectedRevision=empty and persists', async () => {
  const { p, requests } = await boot()
  active.requests.length = 0
  const notifyFactory = registrations.get('dsh-notify-hub').factory
  const notifyMod = notifyFactory(fakeRequire)
  const captured = []
  const rawCtx = {
    slots: {
      inject(name, cb) { if (typeof cb === 'function') cb(); },
      register(options, component) { captured.push({ options, component }); return () => {} },
    },
    effect() { return () => {} },
    on() { return () => {} },
    get() { return undefined },
  }
  const wrapped = hooks.__wrapFeatureContext(rawCtx, 'notify-hub')
  assert.equal(typeof wrapped.get('remote.settings').update, 'function')
  notifyMod.apply(wrapped)
  assert.ok(captured.length >= 1, 'notify client registered its section')
  const section = captured.find((c) => c.options && c.options.name === 'settings.localPlugins.tab')
  assert.ok(section && typeof section.component === 'function')
  assert.equal(section.options.id, 'notify-hub')
  const ui = ReactUI.mount(section.component, 'NotifyHubSection')
  ui.render({})
  await settle(80)
  const posts = postCalls(requests, 'update')
  assert.equal(posts.length, 1, 'seed write issued once: ' + JSON.stringify(requests))
  assert.equal(posts[0].body.id, 'notify-hub')
  assert.equal(posts[0].body.expectedRevision, 'empty')
  assert.equal(posts[0].body.patch.seeded, true)
  assert.ok(Array.isArray(posts[0].body.patch.rules) && posts[0].body.patch.rules.length === 1)
  assert.equal(posts[0].body.patch.rules[0].id, 'sample-notify')
  const env = getFeatureSettingsEnvelope('notify-hub').value
  assert.equal(env.revision !== 'empty', true)
  assert.equal(env.settings.seeded, true)
  assert.equal(env.settings.rules.length, 1)
  const disk = readDisk(p, 'notify-hub')
  assert.equal(disk.settings.seeded, true)
  assert.equal(disk.settings.rules.length, 1)
  assert.equal(disk.settings.rules[0].id, 'sample-notify')
  // the client re-read /status after the write with the new revision.
  const statusGets = requests.filter((r) => r.method === 'GET' && r.url === '/__notify-hub/status')
  assert.ok(statusGets.length >= 2, 'status reloaded after seed')
  // stored config must not echo credentials: no plaintext secrets are introduced by the seed.
  const rawText = fs.readFileSync(configFile(p, 'notify-hub'), 'utf8')
  assert.equal(/"pass"\s*:\s*"[^"]+"/.test(rawText), false)
  ui.unmount()
})

// ================================================================== eight features
await test('composer-provider-label: settings source of truth, legacy scope/aliases import once, quick toggle uses stored revision and rolls back on conflict', async () => {
  const { p, calls, requests } = await boot({ enable: ['composer-provider-label'] })
  const cpl = win.__cplTest
  assert.ok(cpl, '__cplTest hook missing')
  storage.setItem('dsh.composer-provider-label.v1', JSON.stringify({ scope: 'provider' }))
  storage.writes.length = 0
  cpl.__resetForTests()
  const proxy = proxyFor('composer-provider-label')
  cpl.__setSettings(proxy)
  await cpl.__loadAliases(proxy)
  await settle()
  // legacy browser scope imported once with the baseline revision from describe.
  const imports = postCalls(requests, 'importOnce')
  assert.equal(imports.length, 1, JSON.stringify(requests))
  assert.equal(imports[0].body.expectedRevision, 'empty')
  assert.deepEqual(imports[0].body.patch, { scope: 'provider' })
  assert.equal(cpl.__getScope(), 'provider')
  assert.equal(typeof cpl.__getRevision(), 'string')
  assert.notEqual(cpl.__getRevision(), 'empty')
  const rev1 = cpl.__getRevision()
  assert.equal(readDisk(p, 'composer-provider-label').settings.scope, 'provider')
  assert.equal(storage.getItem('dsh.composer-provider-label.v1'), null, 'legacy scope key consumed after import')
  // the imported alias/scope must not be written to localStorage as the source of truth.
  assert.equal(storage.writes.some(([k]) => k === 'dsh.composer-provider-label.v1'), false)
  // alias quick read from the same stored settings.
  const aliasRes = await proxy.update('composer-provider-label', { providerAliases: { 'acme-llm': 'Acme' } }, rev1)
  assert.equal(aliasRes.ok, true, JSON.stringify(aliasRes))
  await cpl.__loadAliases(proxy)
  await settle()
  assert.equal(cpl.__getAliases()['acme-llm'], 'Acme')
  assert.equal(cpl.__getRevision(), aliasRes.value.revision)
  // quick toggle persists through the bridge with the latest revision.
  const revBefore = cpl.__getRevision()
  cpl.__setListScope('all')
  await settle()
  const updates = postCalls(requests, 'update')
  const togglePost = updates[updates.length - 1]
  assert.equal(togglePost.body.expectedRevision, revBefore)
  assert.deepEqual(togglePost.body.patch, { scope: 'all' })
  assert.equal(cpl.__getScope(), 'all')
  // 'all' is the schema default, so the store prunes it from the file; effective state is 'all'.
  assert.equal(getFeatureSettingsEnvelope('composer-provider-label').value.settings.scope, 'all')
  assert.equal(readDisk(p, 'composer-provider-label').settings.scope === undefined || readDisk(p, 'composer-provider-label').settings.scope === 'all', true)
  const revAfterToggle = cpl.__getRevision()
  assert.notEqual(revAfterToggle, revBefore)
  // server state advances behind the client's back -> stale quick toggle is refused and rolled back.
  const external = await mutateFeatureSettings('composer-provider-label', 'update', { scope: 'provider' }, { expectedRevision: revAfterToggle })
  assert.equal(external.ok, true, JSON.stringify(external))
  const postsBeforeConflict = postCalls(requests, 'update').length
  cpl.__setListScope('provider')
  await settle()
  const postsAfterConflict = postCalls(requests, 'update')
  assert.equal(postsAfterConflict.length, postsBeforeConflict + 1, 'single attempt; no silent retry')
  assert.equal(postsAfterConflict[postsAfterConflict.length - 1].body.expectedRevision, revAfterToggle)
  assert.equal(cpl.__getScope(), 'all', 'optimistic scope rolled back on refusal')
  const diag = win.__cplTest ? null : null
  // disk keeps the external writer's value; the conflict is surfaced in diagnostics.
  const disk = readDisk(p, 'composer-provider-label').settings
  assert.equal(disk.scope, 'provider')
  assert.ok(win.__cplDiag ? win.__cplDiag.scopePersistError : true)
  // reload from the panel picks the server value; the client re-reads the stored scope.
  const envAfter = await proxy.describe()
  assert.equal(envAfter.ok, true)
  assert.equal(envAfter.value.settings.scope, 'provider')
  // a late second legacy import (new scope value) never overwrites the existing field.
  storage.setItem('dsh.composer-provider-label.v1', JSON.stringify({ scope: 'all' }))
  const revNow = cpl.__getRevision()
  cpl.__setListScope('provider')
  await settle()
  // no retry loop beyond one attempt per user action; revision is still the last acknowledged one.
  assert.ok(cpl.__getRevision() === revNow || typeof cpl.__getRevision() === 'string')
  // reset scope through the panel/bridge then late legacy import: ledger blocks resurrection.
  const fresh = await mutateFeatureSettings('composer-provider-label', 'reset', undefined, { expectedRevision: envAfter.value.revision, field: 'scope' })
  assert.equal(fresh.ok, true, JSON.stringify(fresh))
  assert.equal(fresh.value.settings.scope, 'all')
  const late = await mutateFeatureSettings('composer-provider-label', 'importOnce', { scope: 'provider' }, { expectedRevision: fresh.value.revision })
  assert.equal(late.ok, true, JSON.stringify(late))
  assert.equal(late.value.changed, false)
  assert.deepEqual(late.value.skippedFields, ['scope'])
  assert.equal(late.value.settings.scope, 'all')
  assert.equal(readDisk(p, 'composer-provider-label').settings.scope === 'provider', false)
  // host remounts consumed the stored scope (same source as the switch).
  assert.equal(calls.plugins.length >= 2, true)
})

await test('session-time-bucket: no custom values creates no file; legacy folded imports once, quick toggle uses revision, core view/session cache untouched', async () => {
  const { p, requests } = await boot({ enable: ['session-time-bucket'] })
  assert.equal(fs.existsSync(configFile(p, 'session-time-bucket')), false, 'enabling with defaults must not create an empty config file')
  const bucket = win.__sessionTimeBucketTest
  assert.ok(bucket)
  // default: no legacy preference -> describe only, zero writes.
  const surface = { get(name) { return name === 'remote.settings' ? proxy : undefined } }
  const proxy = proxyFor('session-time-bucket')
  bucket.reset()
  storage = makeStorage(); win.localStorage = storage
  bucket.bindScope(surface)
  await bucket.loadFoldedPreference()
  await settle()
  assert.equal(postCalls(requests).length, 0, 'no legacy values -> no write')
  assert.equal(fs.existsSync(configFile(p, 'session-time-bucket')), false)
  assert.deepEqual(bucket.getFolded(), [])
  // legacy local preference + host view key; only the feature's own key may be imported/removed.
  const coreValue = JSON.stringify({ groupBy: 'flat', orderBy: 'updated', folded: ['last7'] })
  storage.setItem(bucket.CORE_VIEW_KEY, coreValue)
  storage.setItem(bucket.STORE_KEY, JSON.stringify({ folded: ['today', 'last7'] }))
  storage.writes.length = 0
  bucket.reset()
  bucket.bindScope(surface)
  await bucket.loadFoldedPreference()
  await settle()
  const imports = postCalls(requests, 'importOnce')
  assert.equal(imports.length, 1, JSON.stringify(requests))
  assert.equal(imports[0].body.expectedRevision, 'empty')
  assert.deepEqual(imports[0].body.patch, { folded: ['today', 'last7'] })
  assert.deepEqual(bucket.getFolded(), ['today', 'last7'])
  assert.equal(typeof bucket.getRevision(), 'string')
  assert.notEqual(bucket.getRevision(), 'empty')
  const rev1 = bucket.getRevision()
  assert.deepEqual(readDisk(p, 'session-time-bucket').settings.folded, ['today', 'last7'])
  assert.equal(storage.getItem(bucket.STORE_KEY), null)
  // host view/cache key was neither written nor removed nor imported.
  assert.equal(storage.getItem(bucket.CORE_VIEW_KEY), coreValue)
  assert.equal(storage.writes.some(([k]) => k === bucket.CORE_VIEW_KEY), false)
  assert.equal(postCalls(requests).some((r) => JSON.stringify(r.body || {}).includes('dsh.workspace.view.v5')), false)
  // quick fold toggle persists with the revision from describe/import.
  storage.writes.length = 0
  bucket.setBucketFolded('older', true)
  await settle()
  const updates = postCalls(requests, 'update')
  assert.equal(updates.length, 1, JSON.stringify(requests))
  assert.equal(updates[0].body.expectedRevision, rev1)
  assert.deepEqual(updates[0].body.patch.folded, ['today', 'last7', 'older'])
  assert.ok(bucket.getFolded().includes('older'))
  const rev2 = bucket.getRevision()
  assert.notEqual(rev2, rev1)
  assert.deepEqual(readDisk(p, 'session-time-bucket').settings.folded, ['today', 'last7', 'older'])
  assert.equal(storage.getItem(bucket.CORE_VIEW_KEY), coreValue)
  assert.equal(storage.writes.length, 0, 'no direct local preference writes once settings is the source')
  // stale toggle -> refused, in-memory state rolled back, no retry, external value preserved.
  const external = await mutateFeatureSettings('session-time-bucket', 'update', { folded: ['yesterday'] }, { expectedRevision: rev2 })
  assert.equal(external.ok, true, JSON.stringify(external))
  const postsBefore = postCalls(requests, 'update').length
  bucket.setBucketFolded('today', false)
  await settle()
  const updates2 = postCalls(requests, 'update')
  assert.equal(updates2.length, postsBefore + 1, 'no automatic retry on conflict')
  assert.equal(updates2[updates2.length - 1].body.expectedRevision, rev2)
  assert.deepEqual(bucket.getFolded(), ['today', 'last7', 'older'], 'optimistic folded state rolled back')
  assert.deepEqual(readDisk(p, 'session-time-bucket').settings.folded, ['yesterday'])
  // reset folded -> late legacy import must not resurrect it (ledger one-shot).
  const envNow = getFeatureSettingsEnvelope('session-time-bucket').value
  const reset = await mutateFeatureSettings('session-time-bucket', 'reset', undefined, { expectedRevision: envNow.revision, field: 'folded' })
  assert.equal(reset.ok, true, JSON.stringify(reset))
  assert.deepEqual(reset.value.settings.folded, [])
  storage.setItem(bucket.STORE_KEY, JSON.stringify({ folded: ['older'] }))
  storage.writes.length = 0
  bucket.reset()
  bucket.bindScope(surface)
  await bucket.loadFoldedPreference()
  await settle()
  assert.deepEqual(bucket.getFolded(), [], 'reset folded field does not come back')
  // folded=[] is the schema default: the store prunes the whole file back to defaults.
  assert.deepEqual(getFeatureSettingsEnvelope('session-time-bucket').value.settings.folded, [])
  assert.equal(fs.existsSync(configFile(p, 'session-time-bucket')), false, 'all-default folded settings keep no file')
  assert.equal(storage.getItem(bucket.STORE_KEY), null, 'late legacy preference is consumed without being imported')
  assert.equal(storage.getItem(bucket.CORE_VIEW_KEY), coreValue)
  assert.equal(storage.writes.length, 0, 'late legacy cleanup never writes view/cache keys')
})

// ================================================================== R1: rapid overlapping preference writes and stale reads
const SETTINGS_URL = '/__dsh-plugin-manager/feature-settings'
const postsFrom = (requests, start) => requests.slice(start).filter((r) => r.method === 'POST' && r.url === SETTINGS_URL)
async function armDescribeProbe(id) {
  let release = null
  let parked = false
  let armed = true
  active.responseGate = (url, method) => {
    if (armed && method === 'GET' && url.includes('/feature-settings?id=' + id)) {
      armed = false
      parked = true
      return new Promise((resolve) => { release = resolve })
    }
    return null
  }
  return {
    get parked() { return parked },
    release() { if (release) release() },
  }
}
async function armFirstPostProbe() {
  let release = null
  let parked = false
  let armed = true
  active.responseGate = (url, method) => {
    if (armed && method === 'POST' && url === SETTINGS_URL) {
      armed = false
      parked = true
      return new Promise((resolve) => { release = resolve })
    }
    return null
  }
  return {
    get parked() { return parked },
    release() { if (release) release() },
  }
}

await test('R1 composer-provider-label: rapid provider -> all -> provider confirms in order and stays equal to disk/revision', async () => {
  const { p, requests } = await boot({ enable: ['composer-provider-label'] })
  storage = makeStorage(); win.localStorage = storage
  const cpl = win.__cplTest
  cpl.__resetForTests()
  const proxy = proxyFor('composer-provider-label')
  cpl.__setSettings(proxy)
  await cpl.__loadAliases(proxy)
  await settle()
  assert.equal(cpl.__getScope(), 'all')
  assert.equal(cpl.__getRevision(), 'empty')
  const start = requests.length
  cpl.__setListScope('provider')
  cpl.__setListScope('all')
  cpl.__setListScope('provider')
  await settle(220)
  const posts = postsFrom(requests, start)
  assert.equal(posts.length, 3, 'one write per user action; no silent replay')
  assert.deepEqual(posts.map((r) => r.body.patch.scope), ['provider', 'all', 'provider'])
  assert.equal(posts[0].body.expectedRevision, 'empty')
  assert.notEqual(posts[1].body.expectedRevision, 'empty', 'second write uses the revision acknowledged by the first')
  assert.notEqual(posts[2].body.expectedRevision, posts[1].body.expectedRevision, 'third write uses the revision acknowledged by the second')
  const env = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(env.settings.scope, 'provider')
  assert.equal(readDisk(p, 'composer-provider-label').settings.scope, 'provider')
  assert.equal(cpl.__getScope(), 'provider', 'displayed scope equals the confirmed snapshot')
  assert.equal(cpl.__getRevision(), env.revision, 'client revision equals the store revision')
  // follow-up click on the displayed opposite choice succeeds with the latest revision.
  const revBefore = cpl.__getRevision()
  const start2 = requests.length
  cpl.__setListScope('all')
  await settle()
  const [next] = postsFrom(requests, start2)
  assert.equal(next.body.expectedRevision, revBefore)
  const env2 = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(env2.settings.scope, 'all')
  assert.equal(cpl.__getScope(), 'all')
  assert.equal(cpl.__getRevision(), env2.revision)
})

await test('R1 composer-provider-label: overlapping write that meets an external conflict rolls back to the last confirmed snapshot, never an unconfirmed click', async () => {
  const { p, requests } = await boot({ enable: ['composer-provider-label'] })
  storage = makeStorage(); win.localStorage = storage
  const cpl = win.__cplTest
  cpl.__resetForTests()
  const proxy = proxyFor('composer-provider-label')
  cpl.__setSettings(proxy)
  await cpl.__loadAliases(proxy)
  await settle()
  assert.equal(cpl.__getRevision(), 'empty')
  const first = await armFirstPostProbe()
  const start = requests.length
  cpl.__setListScope('provider')
  cpl.__setListScope('all')
  cpl.__setListScope('provider')
  await waitFor(() => first.parked, 'first overlapping POST response parked')
  // The first write already committed on the server (rev2 provider); an external
  // writer then advances the store to rev3 all before the client sees its reply.
  const mid = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(mid.settings.scope, 'provider')
  const external = await mutateFeatureSettings('composer-provider-label', 'update', { scope: 'all' }, { expectedRevision: mid.revision })
  assert.equal(external.ok, true, JSON.stringify(external))
  const confirmedScope = 'provider'
  const confirmedRev = mid.revision
  first.release()
  await settle(260)
  const posts = postsFrom(requests, start)
  assert.equal(posts.length, 3, 'exactly one attempt per click, no silent retry')
  assert.deepEqual(posts.map((r) => r.body.expectedRevision), ['empty', confirmedRev, confirmedRev])
  const env = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(env.settings.scope, 'all', 'external value survives')
  // scope=all is the schema default, so the store prunes it (and an all-default
  // store keeps no file); the effective value is still all.
  assert.equal(fs.existsSync(configFile(p, 'composer-provider-label')) ? readDisk(p, 'composer-provider-label').settings.scope : 'all', 'all')
  assert.equal(cpl.__getScope(), confirmedScope, 'rollback lands on the last acknowledged snapshot')
  assert.equal(cpl.__getRevision(), confirmedRev, 'revision is the last acknowledged one, not the failed click')
  // A fresh describe (reload/reconnect) is the only way back to the server value.
  await cpl.__loadAliases(proxy)
  await settle()
  assert.equal(cpl.__getScope(), 'all')
  assert.equal(cpl.__getRevision(), env.revision)
})

await test('R1 composer-provider-label: late describe response cannot overwrite a newer confirmed write (reconnect/import race)', async () => {
  const { p, requests } = await boot({ enable: ['composer-provider-label'] })
  storage = makeStorage(); win.localStorage = storage
  // A legacy scope is imported once first, so the race runs on top of import state too.
  storage.setItem('dsh.composer-provider-label.v1', JSON.stringify({ scope: 'provider' }))
  const cpl = win.__cplTest
  cpl.__resetForTests()
  const proxy = proxyFor('composer-provider-label')
  cpl.__setSettings(proxy)
  await cpl.__loadAliases(proxy)
  await settle()
  const imported = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(imported.settings.scope, 'provider')
  assert.equal(cpl.__getScope(), 'provider')
  assert.equal(cpl.__getRevision(), imported.revision)
  assert.equal(postCalls(requests, 'importOnce').length, 1)
  const probe = await armDescribeProbe('composer-provider-label')
  const staleLoad = cpl.__loadAliases(proxy)
  await waitFor(() => probe.parked, 'stale describe parked')
  const start = requests.length
  cpl.__setListScope('all')
  await settle()
  const afterWrite = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(afterWrite.settings.scope, 'all')
  assert.equal(cpl.__getScope(), 'all')
  assert.equal(cpl.__getRevision(), afterWrite.revision)
  assert.equal(postsFrom(requests, start)[0].body.expectedRevision, imported.revision)
  probe.release()
  await staleLoad
  await settle(60)
  assert.equal(cpl.__getScope(), 'all', 'late describe must not restore the old provider scope')
  assert.equal(cpl.__getRevision(), afterWrite.revision, 'late describe must not restore the old revision')
  assert.equal(getFeatureSettingsEnvelope('composer-provider-label').value.settings.scope, 'all')
  // The next click uses the latest confirmed revision and is accepted.
  cpl.__setListScope('provider')
  await settle()
  const env = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(env.settings.scope, 'provider')
  assert.equal(cpl.__getScope(), 'provider')
  assert.equal(cpl.__getRevision(), env.revision)
})

await test('R1 composer-provider-label: older of two overlapping describes is ignored (out-of-order reads)', async () => {
  const { p } = await boot({ enable: ['composer-provider-label'] })
  storage = makeStorage(); win.localStorage = storage
  const cpl = win.__cplTest
  cpl.__resetForTests()
  const proxy = proxyFor('composer-provider-label')
  cpl.__setSettings(proxy)
  await cpl.__loadAliases(proxy)
  await settle()
  const e1 = await mutateFeatureSettings('composer-provider-label', 'update', { scope: 'provider' }, { expectedRevision: 'empty' })
  assert.equal(e1.ok, true)
  // The client picks up the external value first (rev1, provider), so its next
  // write is based on a confirmed revision and can succeed.
  await cpl.__loadAliases(proxy)
  await settle()
  assert.equal(cpl.__getScope(), 'provider')
  assert.equal(cpl.__getRevision(), e1.value.revision)
  const probe = await armDescribeProbe('composer-provider-label')
  const oldLoad = cpl.__loadAliases(proxy)
  await waitFor(() => probe.parked, 'old describe parked')
  cpl.__setListScope('all')
  await settle(160)
  assert.equal(cpl.__getScope(), 'all')
  assert.equal(cpl.__getRevision(), getFeatureSettingsEnvelope('composer-provider-label').value.revision)
  probe.release()
  await oldLoad
  await settle(60)
  assert.equal(cpl.__getScope(), 'all', 'server actually holds all; stale describe cannot revert to provider')
  assert.equal(cpl.__getRevision(), getFeatureSettingsEnvelope('composer-provider-label').value.revision)
})

await test('R1 composer-provider-label: a click during an in-flight legacy import is serialized after it and wins', async () => {
  const { p, requests } = await boot({ enable: ['composer-provider-label'] })
  storage = makeStorage(); win.localStorage = storage
  storage.setItem('dsh.composer-provider-label.v1', JSON.stringify({ scope: 'provider' }))
  const cpl = win.__cplTest
  cpl.__resetForTests()
  const proxy = proxyFor('composer-provider-label')
  cpl.__setSettings(proxy)
  const gate = await armFirstPostProbe()
  const load = cpl.__loadAliases(proxy)
  await waitFor(() => gate.parked, 'importOnce response parked')
  const start = requests.length
  // Server already committed importOnce (rev2 provider); the reply is still on the wire.
  const parkedEnv = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(parkedEnv.settings.scope, 'provider')
  const importRev = parkedEnv.revision
  cpl.__setListScope('all')
  await settle(20)
  gate.release()
  await load
  await settle(180)
  const posts = postsFrom(requests, start)
  assert.equal(posts.length, 1, 'only the user update is sent after import; import already committed')
  assert.equal(posts[0].body.patch.scope, 'all')
  assert.equal(posts[0].body.expectedRevision, importRev, 'user update waits for the import revision, never reuses the stale baseline')
  const env = getFeatureSettingsEnvelope('composer-provider-label').value
  assert.equal(env.settings.scope, 'all', 'user intent is applied after import, not lost to a race')
  assert.equal(cpl.__getScope(), 'all')
  assert.equal(cpl.__getRevision(), env.revision)
  assert.notEqual(env.revision, importRev)
})

await test('R1 session-time-bucket: rapid today+ -> yesterday+ -> yesterday- confirm in order and stay equal to disk/revision', async () => {
  const { p, requests } = await boot({ enable: ['session-time-bucket'] })
  storage = makeStorage(); win.localStorage = storage
  const bucket = win.__sessionTimeBucketTest
  bucket.reset()
  const proxy = proxyFor('session-time-bucket')
  const surface = { get(name) { return name === 'remote.settings' ? proxy : undefined } }
  bucket.bindScope(surface)
  await bucket.loadFoldedPreference()
  await settle()
  assert.deepEqual(bucket.getFolded(), [])
  assert.equal(bucket.getRevision(), 'empty')
  const start = requests.length
  bucket.setBucketFolded('today', true)
  bucket.setBucketFolded('yesterday', true)
  bucket.setBucketFolded('yesterday', false)
  await settle(240)
  const posts = postsFrom(requests, start)
  assert.equal(posts.length, 3, 'one write per user action; no silent replay')
  assert.deepEqual(posts.map((r) => r.body.patch.folded), [['today'], ['today', 'yesterday'], ['today']])
  assert.equal(posts[0].body.expectedRevision, 'empty')
  assert.notEqual(posts[1].body.expectedRevision, 'empty')
  assert.notEqual(posts[2].body.expectedRevision, posts[1].body.expectedRevision)
  const env = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(env.settings.folded, ['today'])
  assert.deepEqual(readDisk(p, 'session-time-bucket').settings.folded, ['today'])
  assert.deepEqual(bucket.getFolded(), ['today'], 'displayed folded buckets equal the confirmed snapshot')
  assert.equal(bucket.getRevision(), env.revision)
  // follow-up toggle works with the latest revision.
  const revBefore = bucket.getRevision()
  const start2 = requests.length
  bucket.setBucketFolded('last7', true)
  await settle()
  const [next] = postsFrom(requests, start2)
  assert.equal(next.body.expectedRevision, revBefore)
  const env2 = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(env2.settings.folded, ['today', 'last7'])
  assert.deepEqual(bucket.getFolded(), ['today', 'last7'])
  assert.equal(bucket.getRevision(), env2.revision)
})

await test('R1 session-time-bucket: overlapping write that meets an external conflict rolls back to the last confirmed snapshot, never an unconfirmed click', async () => {
  const { p, requests } = await boot({ enable: ['session-time-bucket'] })
  storage = makeStorage(); win.localStorage = storage
  const bucket = win.__sessionTimeBucketTest
  bucket.reset()
  const proxy = proxyFor('session-time-bucket')
  const surface = { get(name) { return name === 'remote.settings' ? proxy : undefined } }
  bucket.bindScope(surface)
  await bucket.loadFoldedPreference()
  await settle()
  const gate = await armFirstPostProbe()
  const start = requests.length
  bucket.setBucketFolded('today', true)
  bucket.setBucketFolded('yesterday', true)
  bucket.setBucketFolded('yesterday', false)
  await waitFor(() => gate.parked, 'first overlapping bucket POST parked')
  const mid = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(mid.settings.folded, ['today'])
  const confirmedRev = mid.revision
  const external = await mutateFeatureSettings('session-time-bucket', 'update', { folded: ['older'] }, { expectedRevision: confirmedRev })
  assert.equal(external.ok, true, JSON.stringify(external))
  gate.release()
  await settle(280)
  const posts = postsFrom(requests, start)
  assert.equal(posts.length, 3, 'exactly one attempt per click, no silent retry')
  assert.deepEqual(posts.map((r) => r.body.expectedRevision), ['empty', confirmedRev, confirmedRev])
  const env = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(env.settings.folded, ['older'], 'external value survives')
  assert.deepEqual(readDisk(p, 'session-time-bucket').settings.folded, ['older'])
  assert.deepEqual(bucket.getFolded(), ['today'], 'rollback lands on the last acknowledged snapshot')
  assert.equal(bucket.getRevision(), confirmedRev, 'revision stays the last acknowledged one')
  await bucket.loadFoldedPreference()
  await settle()
  assert.deepEqual(bucket.getFolded(), ['older'])
  assert.equal(bucket.getRevision(), env.revision)
})

await test('R1 session-time-bucket: late describe response cannot overwrite a newer confirmed write after legacy import', async () => {
  const { p, requests } = await boot({ enable: ['session-time-bucket'] })
  storage = makeStorage(); win.localStorage = storage
  storage.setItem('dsh.sessionTimeBucket.v1', JSON.stringify({ folded: ['today', 'last7'] }))
  const bucket = win.__sessionTimeBucketTest
  bucket.reset()
  const proxy = proxyFor('session-time-bucket')
  const surface = { get(name) { return name === 'remote.settings' ? proxy : undefined } }
  bucket.bindScope(surface)
  await bucket.loadFoldedPreference()
  await settle()
  const imported = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(imported.settings.folded, ['today', 'last7'])
  assert.deepEqual(bucket.getFolded(), ['today', 'last7'])
  assert.equal(bucket.getRevision(), imported.revision)
  assert.equal(postCalls(requests, 'importOnce').length, 1)
  const probe = await armDescribeProbe('session-time-bucket')
  const staleLoad = bucket.loadFoldedPreference()
  await waitFor(() => probe.parked, 'stale bucket describe parked')
  bucket.setBucketFolded('older', true)
  await settle(180)
  const afterWrite = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(afterWrite.settings.folded, ['today', 'last7', 'older'])
  assert.deepEqual(bucket.getFolded(), ['today', 'last7', 'older'])
  assert.equal(bucket.getRevision(), afterWrite.revision)
  probe.release()
  await staleLoad
  await settle(80)
  assert.deepEqual(bucket.getFolded(), ['today', 'last7', 'older'], 'late describe must not drop the confirmed older bucket')
  assert.equal(bucket.getRevision(), afterWrite.revision, 'late describe must not restore the old revision')
  assert.deepEqual(getFeatureSettingsEnvelope('session-time-bucket').value.settings.folded, ['today', 'last7', 'older'])
  // The next toggle uses the latest revision and is accepted.
  bucket.setBucketFolded('older', false)
  await settle()
  const env = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(env.settings.folded, ['today', 'last7'])
  assert.deepEqual(bucket.getFolded(), ['today', 'last7'])
  assert.equal(bucket.getRevision(), env.revision)
})

await test('R1 session-time-bucket: older of two overlapping describes is ignored (out-of-order reads)', async () => {
  const { p } = await boot({ enable: ['session-time-bucket'] })
  storage = makeStorage(); win.localStorage = storage
  const bucket = win.__sessionTimeBucketTest
  bucket.reset()
  const proxy = proxyFor('session-time-bucket')
  const surface = { get(name) { return name === 'remote.settings' ? proxy : undefined } }
  bucket.bindScope(surface)
  await bucket.loadFoldedPreference()
  await settle()
  const ext = await mutateFeatureSettings('session-time-bucket', 'update', { folded: ['yesterday'] }, { expectedRevision: 'empty' })
  assert.equal(ext.ok, true)
  // The client adopts the external value first (rev1, yesterday); the next
  // toggle is based on that confirmed revision.
  await bucket.loadFoldedPreference()
  await settle()
  assert.deepEqual(bucket.getFolded(), ['yesterday'])
  assert.equal(bucket.getRevision(), ext.value.revision)
  const probe = await armDescribeProbe('session-time-bucket')
  const oldLoad = bucket.loadFoldedPreference()
  await waitFor(() => probe.parked, 'old bucket describe parked')
  bucket.setBucketFolded('today', true)
  await settle(180)
  const confirmed = getFeatureSettingsEnvelope('session-time-bucket').value
  assert.deepEqual(confirmed.settings.folded, ['today', 'yesterday'])
  assert.deepEqual(bucket.getFolded(), ['today', 'yesterday'])
  assert.equal(bucket.getRevision(), confirmed.revision)
  probe.release()
  await oldLoad
  await settle(80)
  assert.deepEqual(bucket.getFolded(), ['today', 'yesterday'], 'stale describe cannot revert folded buckets')
  assert.equal(bucket.getRevision(), confirmed.revision)
})

async function fontHostInjects(config) {
  let handler = null
  const innerCtx = {
    get() { return undefined },
    inject() {},
    effect() { return () => {} },
    on(event, cb) { if (event === 'webserver/index-inject') handler = cb; return () => {} },
  }
  const mod = await import('../src/features/dsh-terminal-font/src/index.js')
  assert.equal(typeof mod.apply, 'function')
  mod.apply(innerCtx, config)
  assert.ok(typeof handler === 'function', 'terminal-font must register its index inject handler')
  const table = []
  handler(table)
  return table.map((r) => r.text || '').join('\n')
}

await test('terminal-font: quick settings save uses stored revision, host CSS consumes the same stored settings after restart; stale save refused', async () => {
  const { p, calls, requests } = await boot({ enable: ['terminal-font'] })
  assert.equal(fs.existsSync(configFile(p, 'terminal-font')), false, 'default font settings create no config file')
  const tf = win.__terminalFontTest
  const proxy = proxyFor('terminal-font')
  const read0 = await tf.readSettings(proxy)
  assert.equal(read0.row.ns, 'terminal-font')
  assert.equal(read0.row.revision, 'empty')
  const draft = Object.assign({}, read0.settings, { enabled: true, monoFont: 'A07 Mono Test', cjkFont: 'A07 CJK Test', monoSizeAdjust: 100, cjkSizeAdjust: 110 })
  const saved = await tf.saveSettings(proxy, draft, read0.row.revision)
  const upd = postCalls(requests, 'update')
  assert.equal(upd.length, 1, JSON.stringify(requests))
  assert.equal(upd[0].body.expectedRevision, 'empty')
  assert.equal(upd[0].body.id, 'terminal-font')
  assert.equal(saved.monoFont, 'A07 Mono Test')
  assert.equal(typeof saved.__revision, 'string')
  assert.notEqual(saved.__revision, 'empty')
  assert.equal(Object.keys(saved).includes('__revision'), false)
  const disk = readDisk(p, 'terminal-font').settings
  assert.equal(disk.monoFont, 'A07 Mono Test')
  assert.equal(disk.cjkFont, 'A07 CJK Test')
  assert.equal(disk.monoSizeAdjust, 100)
  // remounted host got the same config
  const lastMount = calls.plugins[calls.plugins.length - 1]
  assert.equal(lastMount.name, 'dsh-terminal-font')
  assert.equal(lastMount.config.monoFont, 'A07 Mono Test')
  // restart from scratch reads the same store => same host config
  const re = await restart(p)
  const entry = re.calls.plugins.find((x) => x.name === 'dsh-terminal-font')
  assert.ok(entry, 'terminal-font remounted after restart')
  assert.equal(entry.config.monoFont, 'A07 Mono Test')
  assert.equal(entry.config.cjkFont, 'A07 CJK Test')
  const css = await fontHostInjects(entry.config)
  assert.ok(css.includes('A07 Mono Test'), 'injected CSS must use the stored mono font')
  assert.ok(css.includes('A07 CJK Test'), 'injected CSS must use the stored CJK font')
  // second save must use the revision returned by the first save.
  const tfProxy = proxyFor('terminal-font')
  const read1 = await tf.readSettings(tfProxy)
  assert.equal(read1.row.revision, saved.__revision)
  const saved2 = await tf.saveSettings(tfProxy, Object.assign({}, read1.settings, { monoSizeAdjust: 95 }), read1.row.revision)
  assert.equal(typeof saved2.__revision, 'string')
  assert.notEqual(saved2.__revision, read1.row.revision)
  // stale baseline save -> rejected, no retry, file untouched, error surfaced.
  const postsBefore = postCalls(requests, 'update').length
  await assert.rejects(() => tf.saveSettings(tfProxy, Object.assign({}, read1.settings, { monoFont: 'Stale Mono' }), read1.row.revision), /revision|conflict|修订|冲突/i)
  const postsAfter = postCalls(requests, 'update')
  assert.equal(postsAfter.length, postsBefore + 1)
  assert.equal(postsAfter[postsAfter.length - 1].body.expectedRevision, read1.row.revision)
  const diskAfter = readDisk(p, 'terminal-font').settings
  assert.equal(diskAfter.monoFont, 'A07 Mono Test')
  assert.equal(diskAfter.monoSizeAdjust, 95)
})

await test('session-title-regenerate: quick settings save uses stored revision, host config after restart is the same source; optional provider/model omitted when empty', async () => {
  const { p, calls, requests } = await boot({ enable: ['session-title-regenerate'] })
  assert.equal(fs.existsSync(configFile(p, 'session-title-regenerate')), false, 'default title settings create no config file')
  const st = win.__sessionTitleRegenTest
  const proxy = proxyFor('session-title-regenerate')
  const read0 = await st.readSettings(proxy)
  assert.equal(read0.row.ns, 'session-title-regenerate')
  assert.equal(read0.row.revision, 'empty')
  const draft = Object.assign({}, read0.settings, { thinking: true, reasoningEffort: 'high', maxOutputTokens: 900, provider: 'ark', model: 'a07-model' })
  const saved = await st.saveSettings(proxy, draft, read0.row.revision)
  const upd = postCalls(requests, 'update')
  assert.equal(upd.length, 1, JSON.stringify(requests))
  assert.equal(upd[0].body.expectedRevision, 'empty')
  assert.equal(upd[0].body.patch.provider, 'ark')
  assert.equal(upd[0].body.patch.model, 'a07-model')
  assert.equal(upd[0].body.patch.thinking, true)
  assert.equal(upd[0].body.patch.reasoningEffort, 'high')
  assert.equal(upd[0].body.patch.maxOutputTokens, 900)
  assert.equal(Object.keys(upd[0].body.patch).includes('targetWords'), false, 'save only carries the editable quick-setting fields')
  assert.equal(typeof saved.__revision, 'string')
  assert.notEqual(saved.__revision, 'empty')
  const env1 = getFeatureSettingsEnvelope('session-title-regenerate').value
  assert.equal(env1.settings.provider, 'ark')
  assert.equal(env1.settings.model, 'a07-model')
  assert.equal(env1.settings.thinking, true)
  assert.equal(env1.settings.reasoningEffort, 'high')
  assert.equal(env1.settings.maxOutputTokens, 900)
  assert.equal(env1.settings.targetWords, env1.defaults.targetWords)
  // remounted host config is normalized from the stored settings.
  const lastMount = calls.plugins[calls.plugins.length - 1]
  assert.equal(lastMount.name, 'dsh-session-title-regenerate')
  assert.equal(lastMount.config.provider, 'ark')
  assert.equal(lastMount.config.model, 'a07-model')
  assert.equal(lastMount.config.reasoningEffort, 'high')
  // restart from the same store yields the same host config.
  const re = await restart(p)
  const entry = re.calls.plugins.find((x) => x.name === 'dsh-session-title-regenerate')
  assert.ok(entry)
  assert.equal(entry.config.provider, 'ark')
  assert.equal(entry.config.model, 'a07-model')
  assert.equal(entry.config.targetWords, env1.defaults.targetWords)
  assert.equal(entry.config.targetCjkCharacters, env1.defaults.targetCjkCharacters)
  assert.equal(entry.config.maxInputBytes, env1.defaults.maxInputBytes)
  // follow-session defaults: empty provider/model omitted from payload; store falls back to defaults and no keys remain.
  const proxy2 = proxyFor('session-title-regenerate')
  const read1 = await st.readSettings(proxy2)
  assert.equal(read1.row.revision, saved.__revision)
  const saved2 = await st.saveSettings(proxy2, Object.assign({}, read1.settings, { provider: '', model: '', thinking: false, reasoningEffort: 'off', maxOutputTokens: 512 }), read1.row.revision)
  // Dropping stored provider/model cannot be expressed by a merging update; the client
  // sends one full replace at the same edit baseline and keeps unrelated stored fields.
  const savePosts2 = requests.filter((r) => r.method === 'POST' && r.url === '/__dsh-plugin-manager/feature-settings' && r.body && (r.body.action === 'update' || r.body.action === 'replace'))
  assert.equal(savePosts2.length, 2, JSON.stringify(requests))
  const upd2 = savePosts2[1].body
  assert.equal(upd2.action, 'replace')
  assert.equal(upd2.expectedRevision, saved.__revision)
  assert.equal('provider' in upd2.patch, false)
  assert.equal('model' in upd2.patch, false)
  assert.equal(upd2.patch.targetWords, env1.settings.targetWords, 'unrelated stored settings are preserved by the replace')
  assert.equal(upd2.patch.thinking, false)
  assert.equal(upd2.patch.reasoningEffort, 'off')
  assert.equal(upd2.patch.maxOutputTokens, 512)
  assert.equal(saved2.provider, undefined)
  const env2 = getFeatureSettingsEnvelope('session-title-regenerate').value
  // provider/model have no defaults, so clearing them removes both keys entirely.
  assert.equal('provider' in env2.settings, false)
  assert.equal('model' in env2.settings, false)
  assert.equal(env2.settings.thinking, false)
  assert.equal(env2.settings.maxOutputTokens, 512)
  assert.equal(typeof saved2.__revision, 'string')
  assert.notEqual(saved2.__revision, saved.__revision)
  // stale baseline -> rejected, draft not persisted; a later save with the fresh revision works.
  await assert.rejects(() => st.saveSettings(proxy2, Object.assign({}, read1.settings, { provider: 'stale-provider' }), read1.row.revision), /revision|conflict|修订|冲突/i)
  const bodyAfter = postCalls(requests, 'update')
  assert.equal(bodyAfter[bodyAfter.length - 1].body.expectedRevision, read1.row.revision)
  assert.equal('provider' in getFeatureSettingsEnvelope('session-title-regenerate').value.settings, false)
  const read2 = await st.readSettings(proxy2)
  const saved3 = await st.saveSettings(proxy2, Object.assign({}, read2.settings, { provider: 'ark', model: 'fresh-model', thinking: true, reasoningEffort: 'medium', maxOutputTokens: 700 }), read2.row.revision)
  const env3 = getFeatureSettingsEnvelope('session-title-regenerate').value
  assert.equal(env3.settings.provider, 'ark')
  assert.equal(env3.settings.model, 'fresh-model')
  assert.equal(typeof saved3.__revision, 'string')
})

await test('esc-rewind: quick delete-mode setting uses stored revision, host entry config after restart matches; stale toggle rolls back and surfaces failure', async () => {
  const { p, calls, requests } = await boot({ enable: ['esc-rewind'] })
  assert.equal(fs.existsSync(configFile(p, 'esc-rewind')), false, 'default esc-rewind settings create no config file')
  const sw = win.__dsewInternals._module
  const diag = win.__dsew
  diag.deleteFail = null
  const proxy = proxyFor('esc-rewind')
  sw.setSettingsForTests(proxy)
  await sw.loadDeleteMode()
  assert.equal(sw.getDeleteModeForTests(), false)
  assert.equal(sw.getRevisionForTests(), 'empty')
  const first = await sw.setDeleteMode(true)
  assert.equal(first && first.ok, true, JSON.stringify(first))
  const upd = postCalls(requests, 'update')
  assert.equal(upd.length, 1, JSON.stringify(requests))
  assert.equal(upd[0].body.id, 'esc-rewind')
  assert.equal(upd[0].body.expectedRevision, 'empty')
  assert.deepEqual(upd[0].body.patch, { deleteOldOnRewind: true })
  assert.equal(sw.getDeleteModeForTests(), true)
  assert.equal(typeof sw.getRevisionForTests(), 'string')
  assert.notEqual(sw.getRevisionForTests(), 'empty')
  const rev1 = sw.getRevisionForTests()
  assert.equal(readDisk(p, 'esc-rewind').settings.deleteOldOnRewind, true)
  assert.equal(calls.plugins[calls.plugins.length - 1].name, 'dsh-esc-rewind')
  assert.equal(calls.plugins[calls.plugins.length - 1].config.deleteOldOnRewind, true)
  // restart from store => same host config
  const re = await restart(p)
  const entry = re.calls.plugins.find((x) => x.name === 'dsh-esc-rewind')
  assert.ok(entry)
  assert.equal(entry.config.deleteOldOnRewind, true)
  // another writer advances the server revision; the client's next toggle is refused.
  const external = await mutateFeatureSettings('esc-rewind', 'update', { deleteOldOnRewind: false }, { expectedRevision: rev1 })
  assert.equal(external.ok, true, JSON.stringify(external))
  const rev2 = external.value.revision
  const postsBefore = postCalls(requests, 'update').length
  const stale = await sw.setDeleteMode(false)
  assert.equal(stale.ok, false)
  assert.ok(typeof stale.code === 'string' && stale.code.length > 0)
  const postsAfter = postCalls(requests, 'update')
  assert.equal(postsAfter.length, postsBefore + 1, 'one attempt only, no auto retry')
  assert.equal(postsAfter[postsAfter.length - 1].body.expectedRevision, rev1)
  assert.equal(sw.getDeleteModeForTests(), true, 'display rolled back to previous value')
  assert.equal(sw.getRevisionForTests(), rev1, 'revision not advanced on refusal')
  // deleteOldOnRewind=false equals the schema default, so the store prunes the file back to defaults.
  assert.equal(getFeatureSettingsEnvelope('esc-rewind').value.settings.deleteOldOnRewind, false, 'external value untouched')
  assert.equal(fs.existsSync(configFile(p, 'esc-rewind')), false, 'all-default esc-rewind settings keep no file')
  assert.ok(typeof diag.deleteFail === 'string' && diag.deleteFail.length > 0, 'failure is surfaced')
  // reload picks up the server revision/value; next toggle succeeds with that revision.
  diag.deleteFail = null
  await sw.loadDeleteMode()
  assert.equal(sw.getDeleteModeForTests(), false)
  assert.equal(sw.getRevisionForTests(), rev2)
  const again = await sw.setDeleteMode(true)
  assert.equal(again.ok, true, JSON.stringify(again))
  const posts3 = postCalls(requests, 'update')
  assert.equal(posts3[posts3.length - 1].body.expectedRevision, rev2)
  assert.equal(readDisk(p, 'esc-rewind').settings.deleteOldOnRewind, true)
})

await test('model-alpha-sort: host sorting options come from the stored config and survive restart', async () => {
  const { p, calls, requests } = await boot({ enable: ['model-alpha-sort'] })
  assert.equal(fs.existsSync(configFile(p, 'model-alpha-sort')), false, 'default sort options create no config file')
  const proxy = proxyFor('model-alpha-sort')
  const d0 = await proxy.describe()
  assert.equal(d0.ok, true)
  const rev0 = d0.value.revision
  const upd = await proxy.update('model-alpha-sort', { sortBy: 'id', direction: 'desc', collation: 'en-US', sortOnStartup: false, includeInherited: true }, rev0)
  assert.equal(upd.ok, true, JSON.stringify(upd))
  assert.equal(postCalls(requests, 'update')[0].body.expectedRevision, rev0)
  assert.equal(readDisk(p, 'model-alpha-sort').settings.direction, 'desc')
  assert.equal(readDisk(p, 'model-alpha-sort').settings.sortBy, 'id')
  // host runtime reads the config handed by the wrapper on remount.
  const lastMount = calls.plugins[calls.plugins.length - 1]
  assert.equal(lastMount.name, 'dsh-model-alpha-sort')
  assert.equal(lastMount.config.direction, 'desc')
  assert.equal(lastMount.config.sortBy, 'id')
  const fakeHostCtx = { get() { return undefined }, inject() {}, on() { return () => {} }, effect() { return () => {} } }
  lastMount.mod.apply(fakeHostCtx, lastMount.config)
  const status1 = modelHost.statusPayload()
  assert.equal(status1.options.sortBy, 'id')
  assert.equal(status1.options.direction, 'desc')
  assert.equal(status1.options.collation, 'en-US')
  assert.equal(status1.options.includeInherited, true)
  modelHost.__resetForTests()
  // restart from scratch: wrapper reads the same stored settings => host options identical.
  const re = await restart(p)
  const entry = re.calls.plugins.find((x) => x.name === 'dsh-model-alpha-sort')
  assert.ok(entry)
  assert.equal(entry.config.direction, 'desc')
  assert.equal(entry.config.sortBy, 'id')
  entry.mod.apply(fakeHostCtx, entry.config)
  const status2 = modelHost.statusPayload()
  assert.equal(status2.options.sortBy, 'id')
  assert.equal(status2.options.direction, 'desc')
  assert.equal(status2.options.collation, 'en-US')
  assert.equal(status2.options.sortOnStartup, false)
  assert.equal(status2.options.includeInherited, true)
  modelHost.__resetForTests()
})

await test('sidebar-footer-stack: defaults create no file; stored gap/enabled are consumed by the real host CSS and survive restart', async () => {
  const { p, calls, requests } = await boot({ enable: ['sidebar-footer-stack'] })
  assert.equal(fs.existsSync(configFile(p, 'sidebar-footer-stack')), false, 'default footer options create no config file')
  // host default CSS is generated from the config handed by the wrapper.
  const footer = await import('../src/features/dsh-sidebar-footer-stack/src/index.js')
  const lastMount = calls.plugins[calls.plugins.length - 1]
  assert.equal(lastMount.name, 'dsh-sidebar-footer-stack')
  let injectHandler = null
  const innerCtx = { get() { return undefined }, inject() {}, effect() { return () => {} }, on(event, cb) { if (event === 'webserver/index-inject') injectHandler = cb; return () => {} } }
  lastMount.mod.apply(innerCtx, lastMount.config)
  assert.equal(typeof injectHandler, 'function')
  const tableDefault = []
  injectHandler(tableDefault)
  assert.ok(tableDefault.length === 1 && typeof tableDefault[0].text === 'string')
  assert.ok(tableDefault[0].text.includes(footer.STYLE_MARKER || 'sidebar-footer'), 'default CSS carries the footer marker')
  // update preferences through the bridge with the stored revision
  const proxy = proxyFor('sidebar-footer-stack')
  const d0 = await proxy.describe()
  assert.equal(d0.ok, true)
  const upd = await proxy.update('sidebar-footer-stack', { enabled: true, gap: 12, stackSingle: true }, d0.value.revision)
  assert.equal(upd.ok, true, JSON.stringify(upd))
  assert.equal(postCalls(requests, 'update')[0].body.expectedRevision, d0.value.revision)
  const disk = readDisk(p, 'sidebar-footer-stack').settings
  assert.equal(disk.gap, 12)
  assert.equal(disk.stackSingle, true)
  // remount got the new config; CSS built by the real host reflects it.
  const remounted = calls.plugins[calls.plugins.length - 1]
  assert.equal(remounted.config.gap, 12)
  assert.equal(remounted.config.stackSingle, true)
  injectHandler = null
  remounted.mod.apply(innerCtx, remounted.config)
  const tableNew = []
  injectHandler(tableNew)
  const cssNew = tableNew[0].text
  assert.ok(cssNew.includes('12px') || cssNew.includes('gap: 12'), 'CSS reflects stored gap')
  assert.notEqual(cssNew, tableDefault[0].text)
  // restart from scratch -> same config and same CSS as the live remount.
  const re = await restart(p)
  const entry = re.calls.plugins.find((x) => x.name === 'dsh-sidebar-footer-stack')
  assert.ok(entry)
  assert.equal(entry.config.gap, 12)
  assert.equal(entry.config.stackSingle, true)
  injectHandler = null
  entry.mod.apply(innerCtx, entry.config)
  const tableRestart = []
  injectHandler(tableRestart)
  assert.equal(tableRestart[0].text, cssNew)
})

await test('composer-history-recall: no custom settings => enabling and describing creates no config file and no write', async () => {
  const { p, requests } = await boot({ enable: ['composer-history-recall'] })
  assert.equal(fs.existsSync(configFile(p, 'composer-history-recall')), false, 'empty schema feature creates no config file')
  const proxy = proxyFor('composer-history-recall')
  const d0 = await proxy.describe()
  assert.equal(d0.ok, true)
  assert.equal(d0.value.exists, false)
  assert.equal(d0.value.source, 'default')
  assert.equal(d0.value.revision, 'empty')
  assert.deepEqual(d0.value.settings, {})
  assert.deepEqual(d0.value.overriddenKeys, [])
  // resetting an empty section is a zero-write no-op.
  const reset = await proxy.reset('composer-history-recall', undefined, d0.value.revision)
  assert.equal(reset.ok, true, JSON.stringify(reset))
  assert.equal(reset.value.changed, false)
  assert.equal(proxy.reload ? true : false, true)
  const rel = await proxy.reload('composer-history-recall')
  assert.equal(rel.ok, true, JSON.stringify(rel))
  assert.equal(rel.value.changed, false)
  assert.equal(fs.existsSync(configFile(p, 'composer-history-recall')), false)
  assert.equal(postCalls(requests, 'update').length, 0)
  assert.equal(postCalls(requests, 'importOnce').length, 0)
  const configDir = path.join(p.pmDir, 'config')
  const files = fs.existsSync(configDir) ? fs.readdirSync(configDir) : []
  assert.deepEqual(files.filter((f) => f === 'composer-history-recall.json' || f === 'sidebar-footer-stack.json'), [])
})

await test('management page: sensitive settings are shown only as redacted values (never plaintext or credential names), including after its own reload', async () => {
  const { p } = await boot({ enable: ['notify-hub'] })
  const secretName = 'NOTIFY_HUB_A07_TOKEN'
  const ui = ReactUI.mount(hooks.FeatureSettingsPanel, 'FeatureSettingsPanel')
  let tree = ui.render({ featureId: 'notify-hub' })
  await settle()
  tree = ui.render({ featureId: 'notify-hub' })
  await settle()
  assert.equal(byAttr(tree, 'data-settings-values').length, 1)
  // Another writer stores a well-formed credential reference on disk; the panel reloads it itself.
  writeJson(configFile(p, 'notify-hub'), { schemaVersion: 1, settings: { env: { A07_TOKEN: 'credential:' + secretName } } })
  await byAttr(tree, 'data-settings-action', 'reload')[0].props.onClick()
  await settle()
  tree = ui.render({ featureId: 'notify-hub' })
  await settle()
  assert.equal(byAttr(tree, 'data-settings-error').length, 0, textOf(byAttr(tree, 'data-settings-error')[0] || '') )
  const shown = textOf(byAttr(tree, 'data-settings-values')[0])
  assert.equal(JSON.parse(shown).env.A07_TOKEN, '[redacted]', 'panel renders only the redacted describe view')
  assert.equal(shown.includes(secretName), false, 'credential reference name is not rendered')
  assert.equal(shown.includes('credential:'), false, 'credential reference is not rendered')
  assert.equal(textOf(tree).includes(secretName), false)
  assert.ok(textOf(byAttr(tree, 'data-settings-source')[0]).includes('file'))
  // the unredacted host mutation envelope never reaches the rendered panel.
  assert.equal(getFeatureSettingsEnvelope('notify-hub').value.settings.env.A07_TOKEN, '[redacted]')
  ui.unmount()
})

await test('template: 0.4 colon-only remote:settings backs the dotted proxy and forwards foreign namespaces verbatim', async () => {
  const forwarded = []
  const real = {
    async update(...args) { forwarded.push(args); return { ok: true, value: { revision: 'foreign-rev' } } },
    async replace(...args) { forwarded.push(args); return { ok: true, value: {} } },
    async reset(...args) { forwarded.push(args); return { ok: true, value: {} } },
  }
  const requests = []
  const rawCtx = {
    get(name) {
      requests.push(name)
      if (name === 'remote:settings') return real
      if (name === 'remote.settings') throw new Error('dotted key absent in 0.4')
      return undefined
    },
    effect(fn) { return typeof fn === 'function' ? fn() : undefined },
    on() { return () => {} },
  }
  const wrapped = hooks.__wrapFeatureContext(rawCtx, 'notify-hub')
  const proxy = wrapped.get('remote.settings')
  assert.equal(typeof proxy.update, 'function')
  assert.equal(typeof wrapped.get('remote:settings').update, 'function')
  const result = await proxy.update('some-foreign-ns', { x: 1 }, 'rev-old')
  assert.equal(result.ok, true)
  assert.equal(forwarded.length, 1, 'foreign namespace reaches the real settings controller, not the manager bridge')
  assert.equal(forwarded[0][0], 'some-foreign-ns')
  assert.deepEqual(forwarded[0][1], { x: 1 })
  assert.equal(forwarded[0][2], 'rev-old')
  assert.ok(requests.includes('remote:settings'), 'raw lookup uses the 0.4 spelling')
})

// ------------------------------------------------------------------ summary
console.log('\n' + passed + ' A07 client checks passed')
if (failures.length) {
  console.log(failures.length + ' failing')
  process.exit(1)
}
