// A04 — built-in feature host: v2 state, config-store bridge, remount + rollback.
// Isolated A04 home/tmp; never touches the real profile.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const base = path.join(repoRoot, '0-AI-WorkSpace', 'tests', 'quota-config', 'A04')
const homeDir = path.join(base, 'home')
const tmpDir = path.join(base, 'tmp')
fs.mkdirSync(homeDir, { recursive: true })
fs.mkdirSync(tmpDir, { recursive: true })
for (const key of ['HOME', 'USERPROFILE', 'DSH_HOME']) process.env[key] = homeDir
for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = tmpDir

const bf = await import('../src/builtin-features.js')
const { FEATURE_DEFS, initBuiltinFeatures, setFeatureEnabled, setFeaturesEnabled, disposeBuiltinFeatures, featureSnapshot, getFeatureSettingsEnvelope, mutateFeatureSettings, wrapFeatureModule, __builtinStateForTests, __resetBuiltinForTests } = bf
const { DEFAULT_FEATURE_SCHEMAS } = await import('../src/config-schema.js')
const fixtureYaml = path.join(here, 'fixtures', 'js-yaml')

let passed = 0
const failures = []
async function test(name, fn) {
  __resetBuiltinForTests()
  try {
    await fn()
    passed++
    console.log('ok - ' + name)
  } catch (e) {
    failures.push({ name, error: e })
    console.log('FAIL - ' + name + '\n' + (e && e.stack ? e.stack : String(e)))
  } finally {
    try { await disposeBuiltinFeatures() } catch {}
    __resetBuiltinForTests()
  }
}

function makeProfile({ yaml = false } = {}) {
  const root = fs.mkdtempSync(path.join(tmpDir, 'builtin-'))
  const profileDir = path.join(root, 'profiles', 'web')
  fs.mkdirSync(profileDir, { recursive: true })
  if (yaml) {
    fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true })
    fs.cpSync(fixtureYaml, path.join(profileDir, 'node_modules', 'js-yaml'), { recursive: true })
  }
  const patchFile = path.join(profileDir, 'cordis.patch.yml')
  const manifestFile = path.join(profileDir, 'package.json')
  fs.writeFileSync(patchFile, '[]\n')
  fs.writeFileSync(manifestFile, JSON.stringify({ name: 'dsh-profile-web', private: true, dependencies: { 'dsh-plugin-manager': 'link:root' }, devDependencies: {} }, null, 2) + '\n')
  fs.mkdirSync(path.join(profileDir, '.plugin-manager'), { recursive: true })
  return { root, profileDir, patchFile, manifestFile, stateFile: path.join(profileDir, '.plugin-manager', 'features.json'), pmDir: path.join(profileDir, '.plugin-manager') }
}
function writeJson(file, obj) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n') }
function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }
function walkFiles(dir, rel = '') {
  const out = []
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const childRel = rel ? rel + '/' + ent.name : ent.name
    const abs = path.join(dir, ent.name)
    if (ent.isSymbolicLink()) { out.push({ rel: childRel, symlink: true }); continue }
    if (ent.isDirectory()) out.push(...walkFiles(abs, childRel))
    else if (ent.isFile()) out.push({ rel: childRel })
  }
  return out
}
function snapshotTree(dir, { mtime = false } = {}) {
  const snap = {}
  for (const f of walkFiles(dir)) {
    const abs = path.join(dir, f.rel)
    if (f.symlink) { let target; try { target = fs.readlinkSync(abs) } catch { target = fs.realpathSync.native(abs) } snap[f.rel] = { symlink: target }; continue }
    const entry = { content: fs.readFileSync(abs).toString('base64') }
    if (mtime) entry.mtimeMs = fs.statSync(abs).mtimeMs
    snap[f.rel] = entry
  }
  return snap
}
function scanForSecret(dir, secret) {
  return walkFiles(dir).filter((f) => !f.symlink && fs.readFileSync(path.join(dir, f.rel)).includes(Buffer.from(secret))).map((f) => f.rel)
}
function featureOf(snap, id) { return snap.data.features.find((f) => f.id === id) }
function loadYaml(p) { const req = createRequire(path.join(p.profileDir, 'package.json')); const api = req('js-yaml'); return api.default || api }

function makeCtx(overrides = {}) {
  const calls = { plugins: [], disposed: [] }
  const ctx = {
    logger: console,
    calls,
    plugin(mod, cfg) {
      calls.plugins.push({ name: mod.name, config: cfg, mod })
      if (typeof overrides.behavior === 'function') return overrides.behavior(mod, cfg, calls)
      return { state: 3, dispose: async () => { calls.disposed.push(mod.name) } }
    },
  }
  return ctx
}
function makeHandler({ fail = false } = {}) {
  return {
    isReference(v) { return typeof v === 'string' && v.startsWith('credential:') },
    redact() { return '[redacted]' },
    migrate(plain, info) {
      if (fail) return { ok: false, error: { code: 'secure-storage-unavailable' } }
      return { ok: true, value: 'credential:NOTIFY_' + String(info.key || 'X').toUpperCase() }
    },
  }
}

// A11 — real-manager mount harness: the manager still calls ctx.plugin() for every
// enabled feature, but for the quota guard the fake fiber actually runs the real
// apply(ctx, config, host) with a host-like inner ctx, so route registration,
// service reads, session events and cleanup all go through real guard code.
function makeQuotaMountCtx({ services = {} } = {}) {
  const calls = { plugins: [], disposed: [], serviceReads: [], events: [], guards: [] }
  const listeners = new Map()
  const cleanups = []
  const serviceMap = { ...services }
  const innerCtx = {
    get(name) { calls.serviceReads.push({ from: 'inner', name }); return serviceMap[name] },
    on(name, listener) {
      calls.events.push(name)
      if (!listeners.has(name)) listeners.set(name, new Set())
      listeners.get(name).add(listener)
      return () => { listeners.get(name).delete(listener) }
    },
    effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d); return d },
    inject() {},
    emit(name, ...args) {
      const set = listeners.get(name)
      if (set) for (const l of [...set]) l(...args)
      return set ? set.size : 0
    },
    listenerCount(name) { return listeners.has(name) ? listeners.get(name).size : 0 },
  }
  const ctx = {
    logger: console,
    calls,
    innerCtx,
    serviceMap,
    cleanups,
    get(name) { calls.serviceReads.push({ from: 'manager', name }); return serviceMap[name] },
    plugin(mod, cfg) {
      calls.plugins.push({ name: mod.name, config: cfg, mod })
      if (mod.name === 'dsh-ai-quota-guard' && typeof mod.apply === 'function') {
        const ret = mod.apply(innerCtx, cfg)
        if (ret && typeof ret.getState === 'function') calls.guards.push(ret)
      }
      let disposed = false
      return {
        state: 3,
        dispose: async () => {
          if (disposed) return
          disposed = true
          calls.disposed.push(mod.name)
          for (const d of cleanups.splice(0)) { try { d() } catch {} }
        },
      }
    },
  }
  return ctx
}

function makeGuardRes() {
  const res = { statusCode: 0, headers: {}, text: '', body: null, ended: false }
  res.setHeader = (key, value) => { res.headers[key.toLowerCase()] = value }
  res.end = (chunk) => {
    res.ended = true
    res.text = chunk === undefined ? '' : String(chunk)
    try { res.body = JSON.parse(res.text) } catch { res.body = null }
  }
  return res
}

function guardDeclaration() {
  return {
    schemaVersion: 1,
    id: 'acme-balance',
    label: 'Acme 虚构账单',
    target: 'https://billing.example.test',
    path: '/v1/quota',
    networkPolicy: 'trusted',
    timeoutMs: 5000,
    credential: { ref: 'quota/acme-token', header: 'Authorization', prefix: 'Bearer ' },
    mapping: {
      balance: { path: 'data.wallet.available', unit: 'major' },
      currency: 'data.wallet.currency',
      period: 'data.billing.period',
      asOf: { path: 'data.fetched_at', format: 'iso8601' },
      monthSpend: { path: 'data.wallet.month_spent', unit: 'minor' },
      todaySpend: {
        path: 'data.usage.items',
        models: ['model-alpha', 'model-beta'],
        id: 'id',
        model: 'model',
        date: 'day',
        amount: { path: 'cost', unit: 'major' },
        currency: 'currency',
      },
    },
  }
}

async function waitForGuard(predicate, label, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await predicate()) return
    if (Date.now() > deadline) throw new Error('timed out waiting for guard: ' + label)
    await new Promise((r) => setTimeout(r, 10))
  }
}

// ---------------------------------------------------------------- fresh + zero-write rerun
await test('fresh init writes v2 switches; second init reports state-file and performs zero writes', async () => {
  const p = makeProfile()
  const ctx = makeCtx()
  const report = await initBuiltinFeatures(ctx, p, {})
  assert.equal(report.migration, 'fresh')
  assert.deepEqual(report.mounted, [])
  assert.deepEqual(report.failed, {})
  assert.ok(FEATURE_DEFS.length >= 10)
  let snap = featureSnapshot()
  assert.equal(snap.ok, true)
  for (const f of snap.data.features) { assert.equal(f.enabled, false); assert.equal(f.active, false) }
  const doc = readJson(p.stateFile)
  assert.deepEqual(Object.keys(doc).sort(), ['switches', 'updatedAt', 'version'])
  assert.equal(doc.version, 2)
  assert.equal(Object.keys(doc.switches).length, FEATURE_DEFS.length)
  assert.ok(Object.values(doc.switches).every((v) => v === false))
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
  assert.equal(ctx.calls.plugins.length, 0)

  // enable one feature (persists v2 once) → then rerun must be a pure no-op
  const after = await setFeatureEnabled('terminal-font', true)
  assert.equal(featureOf(after, 'terminal-font').enabled, true)
  assert.equal(featureOf(after, 'terminal-font').active, true)
  assert.equal(readJson(p.stateFile).switches['terminal-font'], true)
  const before = snapshotTree(p.root, { mtime: true })
  await new Promise((r) => setTimeout(r, 25))
  __resetBuiltinForTests()
  const ctx2 = makeCtx()
  const report2 = await initBuiltinFeatures(ctx2, p, {})
  assert.equal(report2.migration, 'state-file')
  assert.deepEqual(report2.mounted, ['terminal-font'])
  assert.deepEqual(report2.failed, {})
  assert.equal(ctx2.calls.plugins.length, 1)
  assert.equal(ctx2.calls.plugins[0].name, 'dsh-terminal-font')
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), before)
})

// ---------------------------------------------------------------- legacy end-to-end with sensitive handler
const SECRET = 'legacy-secret-A04-BUILTIN'
await test('legacy init migrates state/config/settings, injects handler, remounts from store, no plaintext anywhere', async () => {
  const p = makeProfile({ yaml: true })
  const yaml = loadYaml(p)
  fs.writeFileSync(p.patchFile, yaml.dump([
    { id: 'dsh-plugin-manager', insert: [{ id: 'dsh-plugin-manager' }] },
    { insert: [
      { id: 'esc-rewind', disabled: false, config: { deleteOldOnRewind: false } },
      { id: 'notify-hub', disabled: false, config: { enabled: true, seeded: true } },
    ] },
    { id: 'official-plugin', config: { keep: true } },
  ]))
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: {
      'notify-hub': { enabled: true, config: { enabled: true, seeded: true, env: { API_TOKEN: SECRET } } },
      'terminal-font': { enabled: true, config: { monoFont: 'Mono X' } },
    },
  })
  const manifest = readJson(p.manifestFile)
  manifest.devDependencies = { 'dsh-esc-rewind': 'file:old', 'keep-dep': '1.0.0' }
  writeJson(p.manifestFile, manifest)
  const target = path.join(p.root, 'linked-esc')
  fs.mkdirSync(target, { recursive: true })
  const link = path.join(p.profileDir, 'node_modules', 'dsh-esc-rewind')
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir')

  const ctx = makeCtx()
  const handler = makeHandler()
  const report = await initBuiltinFeatures(ctx, p, { sensitive: { 'notify-hub': handler } })
  assert.equal(report.migration, 'legacy-imported', JSON.stringify(report))
  assert.deepEqual(report.rows, ['esc-rewind', 'notify-hub'])
  assert.deepEqual(report.keys, ['dsh-esc-rewind'])
  assert.ok(Array.isArray(report.conflicts))
  assert.ok(report.backupDir && fs.existsSync(report.backupDir))
  assert.deepEqual(report.failed, {})
  assert.deepEqual([...report.mounted].sort(), ['esc-rewind', 'notify-hub', 'terminal-font'])

  // mounted configs come from the config store (plaintext converted to reference)
  const notifyCall = ctx.calls.plugins.find((c) => c.name === 'dsh-notify-hub')
  assert.ok(notifyCall, 'notify-hub was not mounted')
  assert.equal(notifyCall.config.seeded, true)
  assert.equal(notifyCall.config.env.API_TOKEN, 'credential:NOTIFY_API_TOKEN')
  const fontCall = ctx.calls.plugins.find((c) => c.name === 'dsh-terminal-font')
  assert.equal(fontCall.config.monoFont, 'Mono X')
  const escCall = ctx.calls.plugins.find((c) => c.name === 'dsh-esc-rewind')
  assert.equal(escCall.config.deleteOldOnRewind, false)

  // v2 state only; patch/manifest cleaned; symlink removed
  const stateDoc = readJson(p.stateFile)
  assert.deepEqual(Object.keys(stateDoc).sort(), ['switches', 'updatedAt', 'version'])
  assert.equal(stateDoc.switches['notify-hub'], true)
  assert.equal(stateDoc.switches['esc-rewind'], true)
  assert.equal(stateDoc.switches['model-alpha-sort'], false)
  assert.deepEqual(yaml.load(fs.readFileSync(p.patchFile, 'utf8')), [
    { id: 'dsh-plugin-manager', insert: [{ id: 'dsh-plugin-manager' }] },
    { id: 'official-plugin', config: { keep: true } },
  ])
  assert.deepEqual(readJson(p.manifestFile).devDependencies, { 'keep-dep': '1.0.0' })
  assert.throws(() => fs.lstatSync(link), /ENOENT/)
  assert.deepEqual(readJson(path.join(report.backupDir, 'features.json')).features['notify-hub'].config.env.API_TOKEN, '[redacted]')

  // no plaintext in any file of the profile tree
  assert.deepEqual(scanForSecret(p.root, SECRET), [])

  // describe: redacted effective values, both namespaces, no stored/plaintext
  const env = getFeatureSettingsEnvelope('notify-hub')
  assert.equal(env.ok, true)
  assert.equal(env.value.settings.env.API_TOKEN, '[redacted]')
  assert.equal(env.value.settings.seeded, true)
  assert.equal(env.value.namespaces.length, 2)
  assert.equal(env.value.namespaces[0].ns, 'notify-hub')
  assert.equal(env.value.namespaces[1].ns, 'dsh-notify-hub')
  assert.equal(env.value.namespaces[0].value.env.API_TOKEN, '[redacted]')
  assert.deepEqual(env.value.namespaces[0].value, env.value.namespaces[1].value)
  assert.equal('stored' in env.value, false)
  const envText = JSON.stringify(env)
  assert.equal(envText.includes('credential:NOTIFY_API_TOKEN'), false, 'describe leaks reference name')
  assert.equal(envText.includes(SECRET), false)

  // rerun: state-file, zero writes, mounted again from config files
  const before = snapshotTree(p.root, { mtime: true })
  await new Promise((r) => setTimeout(r, 25))
  __resetBuiltinForTests()
  const ctx2 = makeCtx()
  const report2 = await initBuiltinFeatures(ctx2, p, { sensitive: { 'notify-hub': handler } })
  assert.equal(report2.migration, 'state-file')
  assert.deepEqual([...report2.mounted].sort(), ['esc-rewind', 'notify-hub', 'terminal-font'])
  assert.deepEqual(report2.failed, {})
  const notifyCall2 = ctx2.calls.plugins.find((c) => c.name === 'dsh-notify-hub')
  assert.equal(notifyCall2.config.env.API_TOKEN, 'credential:NOTIFY_API_TOKEN')
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), before)
})

// ---------------------------------------------------------------- blocked sensitive migration
await test('missing/failing sensitive capability blocks migration, keeps legacy originals, disables toggles + bridge, reports safely', async () => {
  const p = makeProfile()
  fs.writeFileSync(p.patchFile, '[]\n')
  writeJson(p.stateFile, {
    version: 1,
    updatedAt: '2025-12-01T00:00:00.000Z',
    features: { 'notify-hub': { enabled: true, config: { enabled: true, seeded: true, env: { API_TOKEN: SECRET } } } },
  })
  const before = snapshotTree(p.root)
  const ctx = makeCtx()
  const report = await initBuiltinFeatures(ctx, p, {})
  assert.equal(report.migration, 'blocked', JSON.stringify(report))
  assert.equal(report.error.featureId, 'notify-hub')
  assert.ok(['sensitive-migration-unsupported', 'sensitive-migration-failed'].includes(report.error.code), report.error.code)
  assert.ok(report.error.message.includes('notify-hub') || report.error.message.includes('env'))
  assert.deepEqual(report.mounted, [])
  assert.equal(ctx.calls.plugins.length, 0)
  assert.equal(JSON.stringify(report).includes(SECRET), false)
  assert.equal(fs.readFileSync(p.stateFile, 'utf8').includes(SECRET), true) // original untouched
  assert.deepEqual(snapshotTree(p.root), before)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'migration-backups')), false)

  const snap = featureSnapshot()
  assert.ok(snap.data.migrationError, 'snapshot misses migrationError')
  assert.equal(JSON.stringify(snap).includes(SECRET), false)
  for (const f of snap.data.features) { assert.equal(f.enabled, false); assert.equal(f.active, false) }
  await assert.rejects(() => setFeatureEnabled('terminal-font', true), (e) => e && e.code === 'migration-blocked')
  const snapAfter = featureSnapshot()
  assert.equal(featureOf(snapAfter, 'terminal-font').enabled, false)
  assert.deepEqual(snapshotTree(p.root), before)
  const env = getFeatureSettingsEnvelope('notify-hub')
  assert.equal(env.ok, false)
  assert.equal(env.error.code, 'migration-blocked')
  assert.equal(JSON.stringify(env).includes(SECRET), false)
  const mut = await mutateFeatureSettings('notify-hub', 'update', { seeded: false }, { expectedRevision: 'whatever' })
  assert.equal(mut.ok, false)
  assert.equal(mut.error.code, 'migration-blocked')
  assert.equal(JSON.stringify(mut).includes(SECRET), false)
  assert.deepEqual(snapshotTree(p.root), before)
})

await test('unknown version or corrupt state blocks init and never resets the file', async () => {
  for (const [content, code] of [
    ['{"version":9,"switches":{}}\n', 'unsupported-state-version'],
    ['{"version":2,"switches":{\n', 'invalid-feature-state'],
  ]) {
    const p = makeProfile()
    fs.writeFileSync(p.stateFile, content)
    const before = snapshotTree(p.root)
    const report = await initBuiltinFeatures(makeCtx(), p, {})
    assert.equal(report.migration, 'blocked')
    assert.equal(report.error.code, code)
    assert.equal(fs.readFileSync(p.stateFile, 'utf8'), content)
    assert.deepEqual(snapshotTree(p.root), before)
    await assert.rejects(() => setFeatureEnabled('terminal-font', true), (e) => e && e.code === 'migration-blocked')
    await assert.rejects(() => setFeaturesEnabled(['terminal-font'], true), (e) => e && e.code === 'migration-blocked')
  }
})

// ---------------------------------------------------------------- bridge CRUD
await test('settings bridge: revision required, conflicts carry currentRevision, CRUD/remount, redaction and validation', async () => {
  const p = makeProfile()
  const ctx = makeCtx()
  const handler = makeHandler()
  const report = await initBuiltinFeatures(ctx, p, { sensitive: { 'notify-hub': handler } })
  assert.equal(report.migration, 'fresh')
  await setFeatureEnabled('notify-hub', true)
  assert.equal(ctx.calls.plugins.length, 1)
  const initial = getFeatureSettingsEnvelope('notify-hub')
  assert.equal(initial.ok, true)
  const rev0 = initial.value.revision
  assert.equal(typeof rev0, 'string')
  assert.equal(initial.value.source, 'default')
  assert.equal(initial.value.exists, false)
  assert.equal(initial.value.settings.seeded, false)
  assert.equal(initial.value.settings.enabled, true)

  // missing revision
  const missing = await mutateFeatureSettings('notify-hub', 'update', { seeded: true })
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'revision-required')
  // stale revision
  const stale = await mutateFeatureSettings('notify-hub', 'update', { seeded: true }, { expectedRevision: 'sha256:deadbeef' })
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'revision-conflict')
  assert.equal(stale.error.currentRevision, rev0)
  assert.equal(readJson(p.stateFile).switches['notify-hub'], true)

  // successful update through the bridge
  const upd = await mutateFeatureSettings('notify-hub', 'update', { seeded: true }, { expectedRevision: rev0 })
  assert.equal(upd.ok, true, JSON.stringify(upd))
  assert.equal(upd.value.changed, true)
  assert.equal(upd.value.refreshRequired, true)
  assert.equal(upd.value.backup, null) // first write from defaults: no prior config file to back up
  assert.equal(upd.value.settings.seeded, true)
  assert.equal(upd.value.value.seeded, true)
  assert.equal(upd.value.ns, 'notify-hub')
  assert.equal(upd.value.namespaces[0].ns, 'notify-hub')
  assert.equal(upd.value.namespaces[0].value.seeded, true)
  assert.equal(upd.value.namespaces[1].ns, 'dsh-notify-hub')
  const rev1 = upd.value.revision
  assert.notEqual(rev1, rev0)
  assert.equal(upd.value.source, 'file')
  // affected feature was remounted with the new stored config
  assert.equal(ctx.calls.plugins.length, 2)
  assert.equal(ctx.calls.plugins[1].config.seeded, true)
  assert.equal(JSON.stringify(upd).includes('"stored"'), false)

  // stale revision after the write
  const stale2 = await mutateFeatureSettings('notify-hub', 'update', { seeded: false }, { expectedRevision: rev0 })
  assert.equal(stale2.ok, false)
  assert.equal(stale2.error.code, 'revision-conflict')
  assert.equal(stale2.error.currentRevision, rev1)

  // plaintext sensitive value rejected, nothing persisted
  const plain = await mutateFeatureSettings('notify-hub', 'update', { env: { API_TOKEN: 'plain-value' } }, { expectedRevision: rev1 })
  assert.equal(plain.ok, false)
  assert.equal(plain.error.code, 'sensitive-value-rejected')
  assert.equal(JSON.stringify(plain).includes('plain-value'), false)
  assert.equal(getFeatureSettingsEnvelope('notify-hub').value.revision, rev1)

  // reference value accepted; describe stays redacted
  const ref = await mutateFeatureSettings('notify-hub', 'update', { env: { API_TOKEN: 'credential:MY_KEY' } }, { expectedRevision: rev1 })
  assert.equal(ref.ok, true, JSON.stringify(ref))
  assert.ok(ref.value.backup && ref.value.backup.name) // later write backs up the previous file
  assert.equal(ref.value.settings.env.API_TOKEN, '[redacted]')
  assert.equal(JSON.stringify(ref).includes('credential:MY_KEY'), false)
  assert.equal(__builtinStateForTests().store.read('notify-hub').stored.env.API_TOKEN, 'credential:MY_KEY')
  const rev2 = ref.value.revision
  assert.ok(rev2 && rev2 !== rev1)

  // replace: full payload, reference kept; then reset single field
  const rep = await mutateFeatureSettings('notify-hub', 'replace', { seeded: false, env: { API_TOKEN: 'credential:MY_KEY' } }, { expectedRevision: rev2 })
  assert.equal(rep.ok, true, JSON.stringify(rep))
  assert.equal(rep.value.settings.seeded, false)
  assert.equal(__builtinStateForTests().store.read('notify-hub').stored.env.API_TOKEN, 'credential:MY_KEY')
  const rev3 = rep.value.revision
  const resetMissing = await mutateFeatureSettings('notify-hub', 'reset', undefined, { field: 'seeded' })
  assert.equal(resetMissing.ok, false)
  assert.equal(resetMissing.error.code, 'revision-required')
  const updSeeded = await mutateFeatureSettings('notify-hub', 'update', { seeded: true }, { expectedRevision: rev3 })
  assert.equal(updSeeded.ok, true, JSON.stringify(updSeeded))
  const rev4 = updSeeded.value.revision
  const reset = await mutateFeatureSettings('notify-hub', 'reset', undefined, { expectedRevision: rev4, field: 'seeded' })
  assert.equal(reset.ok, true, JSON.stringify(reset))
  assert.equal(reset.value.settings.seeded, false)
  assert.equal(reset.value.settings.env.API_TOKEN, '[redacted]')
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports')), false)

  // reset a migrated field must not resurrect the legacy value on reload/re-init
  assert.equal(reset.value.settings.enabled, true)

  // reload: external file edit is picked up
  const rev5 = reset.value.revision
  const cfgFile = path.join(p.pmDir, 'config', 'notify-hub.json')
  const onDisk = readJson(cfgFile)
  onDisk.settings.seeded = true
  writeJson(cfgFile, onDisk)
  const reloaded = await mutateFeatureSettings('notify-hub', 'reload')
  assert.equal(reloaded.ok, true, JSON.stringify(reloaded))
  assert.equal(reloaded.value.changed, true)
  assert.equal(reloaded.value.settings.seeded, true)
  assert.notEqual(reloaded.value.revision, rev5)

  // unsupported action / unknown feature
  const badAction = await mutateFeatureSettings('notify-hub', 'drop', {}, { expectedRevision: reloaded.value.revision })
  assert.equal(badAction.ok, false)
  assert.equal(badAction.error.code, 'unsupported-action')
  const badId = getFeatureSettingsEnvelope('nope')
  assert.equal(badId.ok, false)
  assert.equal(badId.error.code, 'unknown-feature')
  const badMut = await mutateFeatureSettings('nope', 'update', {}, { expectedRevision: 'x' })
  assert.equal(badMut.ok, false)
  assert.equal(badMut.error.code, 'unknown-feature')
})

await test('migrated field reset to default does not re-import legacy values on rerun', async () => {
  const p = makeProfile()
  fs.writeFileSync(p.patchFile, '[]\n')
  writeJson(p.stateFile, { version: 1, updatedAt: 'x', features: { 'terminal-font': { enabled: false, config: { monoFont: 'Mono Legacy' } } } })
  const report = await initBuiltinFeatures(makeCtx(), p, {})
  assert.equal(report.migration, 'legacy-imported', JSON.stringify(report))
  let env = getFeatureSettingsEnvelope('terminal-font')
  assert.equal(env.value.settings.monoFont, 'Mono Legacy')
  const def = (DEFAULT_FEATURE_SCHEMAS['terminal-font'] && DEFAULT_FEATURE_SCHEMAS['terminal-font'].fields.monoFont.default) || env.value.defaults.monoFont
  const reset = await mutateFeatureSettings('terminal-font', 'reset', undefined, { expectedRevision: env.value.revision, field: 'monoFont' })
  assert.equal(reset.ok, true, JSON.stringify(reset))
  assert.equal(reset.value.settings.monoFont, def)
  const before = snapshotTree(p.root, { mtime: true })
  await new Promise((r) => setTimeout(r, 20))
  __resetBuiltinForTests()
  const report2 = await initBuiltinFeatures(makeCtx(), p, {})
  assert.equal(report2.migration, 'state-file')
  assert.equal(getFeatureSettingsEnvelope('terminal-font').value.settings.monoFont, def)
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), before)
})

// ---------------------------------------------------------------- remount failure after save
await test('settings write succeeds but remount fails: ok:false remount-failed, persisted change + error visible', async () => {
  const p = makeProfile()
  let calls = 0
  const ctx = makeCtx({
    behavior(mod) {
      calls++
      if (mod.name === 'dsh-notify-hub' && calls > 1) return Promise.reject(new Error('remount boom'))
      return { state: 3, dispose: async () => { ctx.calls.disposed.push(mod.name) } }
    },
  })
  await initBuiltinFeatures(ctx, p, { sensitive: { 'notify-hub': makeHandler() } })
  await setFeatureEnabled('notify-hub', true)
  const rev = getFeatureSettingsEnvelope('notify-hub').value.revision
  const out = await mutateFeatureSettings('notify-hub', 'update', { seeded: true }, { expectedRevision: rev })
  assert.equal(out.ok, false, JSON.stringify(out))
  assert.equal(out.error.code, 'remount-failed')
  assert.equal(out.error.refreshRequired, true)
  assert.equal(out.error.revision !== undefined, true)
  assert.ok(out.error.message.includes('remount boom'))
  assert.equal(out.value.changed, true)
  assert.equal(out.value.settings.seeded, true)
  // persisted even though the live remount failed; snapshot exposes the error
  assert.equal(__builtinStateForTests().store.read('notify-hub').stored.seeded, true)
  const snap = featureSnapshot()
  const f = featureOf(snap, 'notify-hub')
  assert.equal(f.enabled, true)
  assert.equal(f.active, false)
  assert.ok(f.error && f.error.includes('remount boom'))
  const env = getFeatureSettingsEnvelope('notify-hub')
  assert.equal(env.value.revision, out.value.revision)
  assert.equal(env.value.settings.seeded, true)
})

// ---------------------------------------------------------------- mount failures
await test('mount failures: inactive fiber (state>=4) and rejected plugin are reported, never counted as mounted', async () => {
  const p = makeProfile()
  const ctx = makeCtx({
    behavior(mod) {
      if (mod.name === 'dsh-terminal-font') return Promise.reject(new Error('bad mount'))
      if (mod.name === 'dsh-esc-rewind') return { state: 4, dispose: async () => {} }
      return { state: 3, dispose: async () => { ctx.calls.disposed.push(mod.name) } }
    },
  })
  const report = await initBuiltinFeatures(ctx, p, {})
  assert.equal(report.migration, 'fresh')
  const snap = await setFeaturesEnabled(['terminal-font', 'esc-rewind', 'model-alpha-sort'], true)
  assert.deepEqual(snap.ok, true)
  const font = featureOf(snap, 'terminal-font')
  assert.equal(font.enabled, true)
  assert.equal(font.active, false)
  assert.ok(font.error && font.error.includes('bad mount'), JSON.stringify(font))
  const esc = featureOf(snap, 'esc-rewind')
  assert.equal(esc.enabled, true)
  assert.equal(esc.active, false)
  assert.ok(esc.error, 'inactive fiber must report an error')
  const sorted = featureOf(snap, 'model-alpha-sort')
  assert.equal(sorted.enabled, true)
  assert.equal(sorted.active, true)
  assert.equal(sorted.error, null)
  const doc = readJson(p.stateFile)
  assert.equal(doc.switches['terminal-font'], true)
  assert.equal(doc.switches['esc-rewind'], true)
  assert.equal(doc.switches['model-alpha-sort'], true)

  // disabling clears the recorded error and disposes active fibers only
  const off = await setFeatureEnabled('model-alpha-sort', false)
  assert.equal(featureOf(off, 'model-alpha-sort').active, false)
  assert.ok(ctx.calls.disposed.includes('dsh-model-alpha-sort'))
  assert.ok(!ctx.calls.disposed.includes('terminal-font'))
  const off2 = await setFeatureEnabled('terminal-font', false)
  assert.equal(featureOf(off2, 'terminal-font').enabled, false)
  assert.equal(featureOf(off2, 'terminal-font').error, null)
})

await test('init with an enabled feature that fails to mount reports failed and active:false', async () => {
  const p = makeProfile()
  writeJson(p.stateFile, { version: 2, updatedAt: '2026-01-01T00:00:00.000Z', switches: { 'terminal-font': true, 'esc-rewind': true, 'model-alpha-sort': false } })
  // fill all switches explicitly for the validator
  const doc = readJson(p.stateFile)
  for (const d of FEATURE_DEFS) if (!(d.id in doc.switches)) doc.switches[d.id] = false
  writeJson(p.stateFile, doc)
  const ctx = makeCtx({ behavior(mod) { if (mod.name === 'dsh-terminal-font') return { state: 4, dispose: async () => {} }; return { state: 3, dispose: async () => {} } } })
  const report = await initBuiltinFeatures(ctx, p, {})
  assert.equal(report.migration, 'state-file')
  assert.deepEqual(report.mounted, ['esc-rewind'])
  assert.ok(report.failed['terminal-font'])
  const snap = featureSnapshot()
  assert.equal(featureOf(snap, 'terminal-font').enabled, true)
  assert.equal(featureOf(snap, 'terminal-font').active, false)
  assert.equal(featureOf(snap, 'esc-rewind').active, true)
})

// ---------------------------------------------------------------- save failure rollback
await test('state save failure: single and batch toggles reject, in-memory switches roll back, no temp files left', async () => {
  const p = makeProfile()
  const ctx = makeCtx()
  await initBuiltinFeatures(ctx, p, {})
  const goodBytes = fs.readFileSync(p.stateFile)
  const goodDoc = JSON.parse(goodBytes.toString('utf8'))
  goodDoc.switches['esc-rewind'] = true
  const baseline = JSON.stringify(goodDoc, null, 2) + '\n'
  fs.writeFileSync(p.stateFile, baseline)
  __resetBuiltinForTests()
  await initBuiltinFeatures(ctx, p, {})
  assert.equal(featureOf(featureSnapshot(), 'esc-rewind').enabled, true)

  // make the state path unwritable by replacing the file with a directory
  fs.rmSync(p.stateFile, { force: true })
  fs.mkdirSync(p.stateFile)
  const beforeMem = __builtinStateForTests().enabled
  const beforeSnap = JSON.stringify(beforeMem)
  await assert.rejects(() => setFeatureEnabled('terminal-font', true), (e) => e && e.code === 'state-save-failed')
  assert.equal(JSON.stringify(__builtinStateForTests().enabled), beforeSnap)
  assert.equal(featureOf(featureSnapshot(), 'terminal-font').enabled, false)
  await assert.rejects(() => setFeaturesEnabled(['terminal-font', 'model-alpha-sort'], true), (e) => e && e.code === 'state-save-failed')
  assert.equal(JSON.stringify(__builtinStateForTests().enabled), beforeSnap)
  for (const id of ['terminal-font', 'model-alpha-sort']) assert.equal(featureOf(featureSnapshot(), id).enabled, false)
  const leftovers = fs.readdirSync(p.pmDir).filter((n) => n.includes('tmp'))
  assert.deepEqual(leftovers, [])
  const dirInside = fs.readdirSync(p.stateFile)
  assert.deepEqual(dirInside, [])

  // restore and confirm toggles work again
  fs.rmdirSync(p.stateFile)
  fs.writeFileSync(p.stateFile, baseline)
  const okSnap = await setFeatureEnabled('terminal-font', true)
  assert.equal(featureOf(okSnap, 'terminal-font').enabled, true)
  assert.equal(readJson(p.stateFile).switches['terminal-font'], true)
  assert.equal(readJson(p.stateFile).switches['esc-rewind'], true)

  // unknown id + empty/unknown batch no-op is zero-write
  await assert.rejects(() => setFeatureEnabled('unknown-feat', true), /unknown feature/)
  const stable = snapshotTree(p.root, { mtime: true })
  await new Promise((r) => setTimeout(r, 20))
  const same = await setFeaturesEnabled(['unknown-a', 'unknown-b'], true)
  assert.equal(same.ok, true)
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), stable)
  const empty = await setFeaturesEnabled([], false)
  assert.equal(empty.ok, true)
  assert.deepEqual(snapshotTree(p.root, { mtime: true }), stable)
})

// ---------------------------------------------------------------- wrap + dispose
await test('wrapFeatureModule injects host context as third apply argument without touching config', async () => {
  const seen = []
  const mod = { name: 'dsh-demo', apply(...args) { seen.push(args); return 'applied' } }
  const host = { store: { marker: 'store' }, profileDir: 'P', featureId: 'demo' }
  const wrapped = wrapFeatureModule(mod, host)
  const uiCtx = { ui: true }
  const cfg = { a: 1, nested: { b: 2 } }
  // Cordis 4.2.1 validates the plugin apply return as an effect. Ordinary
  // operation results (not disposers) must not escape the adapter as objects.
  assert.equal(wrapped.apply(uiCtx, cfg), undefined)
  assert.equal(seen.length, 1)
  assert.equal(seen[0][0], uiCtx)
  assert.deepEqual(seen[0][1], { a: 1, nested: { b: 2 } })
  assert.equal(seen[0].length, 3)
  assert.equal(seen[0][2], host)
  assert.deepEqual(Object.keys(seen[0][1]), ['a', 'nested'])
  assert.equal(wrapped.name, 'dsh-demo')
  // module name / other metadata preserved and original module untouched
  assert.equal(wrapped.Config, mod.Config)
  assert.equal(mod.apply === wrapped.apply, false)
  // mounted feature receives host context too (apply invoked by ctx.plugin with 2 args)
  const p = makeProfile()
  const received = []
  const ctx = makeCtx({ behavior(mod2, cfg2) { let r; try { r = mod2.apply({}, cfg2) } catch { /* behavioral smoke: real feature may need ctx services; the unit case below covers injection */ } received.push({ name: mod2.name, r }); return { state: 3, dispose: async () => {} } } })
  await initBuiltinFeatures(ctx, p, {})
  await setFeatureEnabled('terminal-font', true)
  // real feature apply may fail without full host services, but must not be called with a config polluted by host deps
  const call = ctx.calls.plugins[0]
  assert.equal(call.name, 'dsh-terminal-font')
  assert.equal(call.mod.name, 'dsh-terminal-font')
  assert.equal(typeof call.config, 'object')
  assert.equal('store' in call.config, false)
  assert.equal('profileDir' in call.config, false)
})

await test('wrapFeatureModule adapts rc.4 apply results: objects become callable effects preserving disposal and diagnostics; primitives are ignored', async () => {
  let disposed = 0
  const guard = {
    dispose() { disposed++ },
    getState() { return { ok: true, marker: 'state' } },
  }
  const quotaLike = wrapFeatureModule({ name: 'quota-like', apply() { return guard } }, {})
  const cleanup = quotaLike.apply({}, {})
  assert.equal(typeof cleanup, 'function', 'disposable operation object must become a valid Cordis effect')
  assert.equal(cleanup.getState().marker, 'state', 'diagnostic methods remain reachable for existing lifecycle probes')
  cleanup()
  assert.equal(disposed, 1)

  // The preset manager returns a diagnostics-only object, not a disposer. It
  // still becomes a valid no-op lifecycle function while describe() stays usable.
  const presetLike = wrapFeatureModule({ name: 'preset-like', apply() { return { describe() { return { ok: true } } } } }, {})
  const presetCleanup = presetLike.apply({}, {})
  assert.equal(typeof presetCleanup, 'function')
  assert.equal(presetCleanup.describe().ok, true)
  presetCleanup()
  assert.equal(wrapFeatureModule({ name: 'primitive-like', apply() { return 'applied' } }, {}).apply({}, {}), undefined)

  // Genuine function disposers keep their identity; promise results normalize
  // only after resolution so async apply errors are still propagated.
  const disposer = () => { disposed += 10 }
  assert.equal(wrapFeatureModule({ name: 'fn-like', apply() { return disposer } }, {}).apply({}, {}), disposer)
  const promised = wrapFeatureModule({ name: 'async-like', apply: async () => guard }, {}).apply({}, {})
  assert.equal(typeof promised.then, 'function')
  await promised.then((fn) => { assert.equal(typeof fn, 'function'); fn() })
  assert.equal(disposed, 2)
})

await test('settings bridge importOnce: allowlisted browser preference fields only, revision checked, one-shot semantics, remount on change', async () => {
  const p = makeProfile()
  const ctx = makeCtx()
  const report = await initBuiltinFeatures(ctx, p, {})
  assert.equal(report.migration, 'fresh')
  await setFeatureEnabled('composer-provider-label', true)
  assert.equal(ctx.calls.plugins.length, 1)

  // Only the two browser-preference fields are importable; everything else is refused before any write.
  for (const id of ['notify-hub', 'terminal-font', 'esc-rewind', 'model-alpha-sort', 'session-title-regenerate']) {
    const denied = await mutateFeatureSettings(id, 'importOnce', { scope: 'provider' }, { expectedRevision: 'sha256:x' })
    assert.equal(denied.ok, false)
    assert.equal(denied.error.code, 'import-not-allowed', id)
  }
  for (const badPayload of [undefined, null, 'x', [], {}, { providerAliases: { a: 'b' } }, { scope: 'provider', providerAliases: { a: 'b' } }, { enabled: true }]) {
    const denied = await mutateFeatureSettings('composer-provider-label', 'importOnce', badPayload, { expectedRevision: 'sha256:x' })
    assert.equal(denied.ok, false, JSON.stringify(badPayload))
    assert.equal(denied.error.code, 'import-not-allowed', JSON.stringify(badPayload))
  }
  const badBucketPayload = await mutateFeatureSettings('session-time-bucket', 'importOnce', { folded: ['today'], enabledIds: ['x'] }, { expectedRevision: 'sha256:x' })
  assert.equal(badBucketPayload.ok, false)
  assert.equal(badBucketPayload.error.code, 'import-not-allowed')
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports')), false)

  const env0 = getFeatureSettingsEnvelope('composer-provider-label')
  assert.equal(env0.ok, true)
  const rev0 = env0.value.revision
  assert.equal(env0.value.settings.scope, 'all')
  assert.equal(ctx.calls.plugins.length, 1)

  // Missing / stale revision: the store's revision contract is enforced through the bridge.
  const noRev = await mutateFeatureSettings('composer-provider-label', 'importOnce', { scope: 'provider' })
  assert.equal(noRev.ok, false)
  assert.equal(noRev.error.code, 'revision-required')
  const emptyRev = await mutateFeatureSettings('composer-provider-label', 'importOnce', { scope: 'provider' }, { expectedRevision: '' })
  assert.equal(emptyRev.ok, false)
  assert.equal(emptyRev.error.code, 'revision-required')
  const stale = await mutateFeatureSettings('composer-provider-label', 'importOnce', { scope: 'provider' }, { expectedRevision: 'sha256:deadbeef' })
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'revision-conflict')
  assert.equal(stale.error.currentRevision, rev0)
  assert.equal(ctx.calls.plugins.length, 1)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config')), false)

  // First import fills the field and remounts the enabled feature from the store.
  const first = await mutateFeatureSettings('composer-provider-label', 'importOnce', { scope: 'provider' }, { expectedRevision: rev0 })
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.value.changed, true)
  assert.equal(first.value.refreshRequired, true)
  assert.deepEqual(first.value.importedFields, ['scope'])
  assert.deepEqual(first.value.skippedFields, [])
  assert.equal(first.value.remounted, true)
  assert.equal(first.value.settings.scope, 'provider')
  assert.equal(first.value.ns, 'composer-provider-label')
  assert.equal(first.value.namespaces[0].ns, 'composer-provider-label')
  assert.equal(first.value.namespaces[0].value.scope, 'provider')
  assert.equal(first.value.namespaces[1].ns, 'dsh-composer-provider-label')
  const rev1 = first.value.revision
  assert.notEqual(rev1, rev0)
  assert.equal(ctx.calls.plugins.length, 2)
  assert.equal(ctx.calls.plugins[1].config.scope, 'provider')
  assert.deepEqual(readJson(path.join(p.pmDir, 'config', 'composer-provider-label.json')), { schemaVersion: 1, settings: { scope: 'provider' } })
  const ledgerFile = path.join(p.pmDir, 'config-imports', 'composer-provider-label.json')
  const ledger1 = readJson(ledgerFile)
  assert.equal(ledger1.version, 1)
  assert.equal(ledger1.featureId, 'composer-provider-label')
  assert.deepEqual(ledger1.fields, ['scope'])
  assert.equal(ledger1.source, 'browser-preference')
  assert.equal(typeof ledger1.updatedAt, 'string')

  // Second import is a one-shot no-op: the recorded field is skipped and the new value never overwrites it.
  const second = await mutateFeatureSettings('composer-provider-label', 'importOnce', { scope: 'all' }, { expectedRevision: rev1 })
  assert.equal(second.ok, true, JSON.stringify(second))
  assert.equal(second.value.changed, false)
  assert.deepEqual(second.value.importedFields, [])
  assert.deepEqual(second.value.skippedFields, ['scope'])
  assert.equal(second.value.settings.scope, 'provider')
  assert.equal(ctx.calls.plugins.length, 2)
  assert.equal(readJson(path.join(p.pmDir, 'config', 'composer-provider-label.json')).settings.scope, 'provider')
  assert.equal(second.value.revision, rev1)

  // Reset to default is a new user decision: a late browser import must not resurrect its old value.
  const reset = await mutateFeatureSettings('composer-provider-label', 'reset', undefined, { expectedRevision: rev1, field: 'scope' })
  assert.equal(reset.ok, true, JSON.stringify(reset))
  assert.equal(reset.value.settings.scope, 'all')
  const rev2 = reset.value.revision
  assert.equal(ctx.calls.plugins.length, 3)
  // reset removes the stored key, so the remount receives no explicit value and the feature falls back to its default
  assert.notEqual(ctx.calls.plugins[2].config.scope, 'provider')
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'composer-provider-label.json')), false)
  const late = await mutateFeatureSettings('composer-provider-label', 'importOnce', { scope: 'provider' }, { expectedRevision: rev2 })
  assert.equal(late.ok, true, JSON.stringify(late))
  assert.equal(late.value.changed, false)
  assert.deepEqual(late.value.skippedFields, ['scope'])
  assert.equal(late.value.settings.scope, 'all')
  assert.equal(ctx.calls.plugins.length, 3)

  // session-time-bucket: folded only; invalid value is rejected by the store and leaves nothing behind.
  const bucketEnv = getFeatureSettingsEnvelope('session-time-bucket')
  assert.equal(bucketEnv.ok, true)
  const bRev0 = bucketEnv.value.revision
  assert.deepEqual(bucketEnv.value.settings.folded, [])
  const badValue = await mutateFeatureSettings('session-time-bucket', 'importOnce', { folded: ['not-a-bucket'] }, { expectedRevision: bRev0 })
  assert.equal(badValue.ok, false)
  assert.equal(badValue.error.code, 'invalid-settings')
  assert.ok(badValue.error.field === 'folded' || String(badValue.error.field || '').startsWith('folded'), JSON.stringify(badValue.error))
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config', 'session-time-bucket.json')), false)
  assert.equal(fs.existsSync(path.join(p.pmDir, 'config-imports', 'session-time-bucket.json')), false)
  const bucket = await mutateFeatureSettings('session-time-bucket', 'importOnce', { folded: ['today', 'older'] }, { expectedRevision: bRev0 })
  assert.equal(bucket.ok, true, JSON.stringify(bucket))
  assert.equal(bucket.value.changed, true)
  assert.equal(bucket.value.remounted, null) // feature not enabled: persisted only, no remount
  assert.deepEqual(bucket.value.importedFields, ['folded'])
  assert.deepEqual(bucket.value.settings.folded, ['today', 'older'])
  assert.deepEqual(readJson(path.join(p.pmDir, 'config-imports', 'session-time-bucket.json')).fields, ['folded'])
  assert.equal(readJson(path.join(p.pmDir, 'config-imports', 'session-time-bucket.json')).source, 'browser-preference')
  assert.equal(ctx.calls.plugins.length, 3)
})

await test('disposeBuiltinFeatures unmounts every active fiber', async () => {
  const p = makeProfile()
  const ctx = makeCtx()
  await initBuiltinFeatures(ctx, p, {})
  await setFeaturesEnabled(['terminal-font', 'model-alpha-sort'], true)
  assert.equal(featureOf(featureSnapshot(), 'terminal-font').active, true)
  await disposeBuiltinFeatures()
  const snap = featureSnapshot()
  assert.equal(featureOf(snap, 'terminal-font').active, false)
  assert.equal(featureOf(snap, 'model-alpha-sort').active, false)
  assert.ok(ctx.calls.disposed.includes('dsh-terminal-font'))
  assert.ok(ctx.calls.disposed.includes('dsh-model-alpha-sort'))
  // switches stay persisted as enabled
  assert.equal(featureOf(snap, 'terminal-font').enabled, true)
  assert.equal(readJson(p.stateFile).switches['terminal-font'], true)
})

await test('HTTP POST feature-settings reload keeps sensitive references redacted and matches describe, revision and remount state', async () => {
  const p = makeProfile()
  const ctx = makeCtx()
  await initBuiltinFeatures(ctx, p, { sensitive: { 'notify-hub': makeHandler() } })
  await setFeatureEnabled('notify-hub', true)
  const env0 = getFeatureSettingsEnvelope('notify-hub')
  const upd = await mutateFeatureSettings('notify-hub', 'update', { seeded: true, env: { API_TOKEN: 'credential:MY_KEY' } }, { expectedRevision: env0.value.revision })
  assert.equal(upd.ok, true, JSON.stringify(upd))
  const revBeforeReload = upd.value.revision
  // External edit raw config on disk. First a hand-written plaintext sentinel:
  // reload must fail closed without echoing it and without changing the cached revision.
  const cfgFile = path.join(p.pmDir, 'config', 'notify-hub.json')
  const onDisk = readJson(cfgFile)
  onDisk.settings.env.API_TOKEN = 'sentinel-plain-token-A11'
  onDisk.settings.seeded = false
  writeJson(cfgFile, onDisk)
  assert.equal(ctx.calls.plugins.length, 2)

  const { registerHttp, __setAutoRelink } = await import('../src/index.js')
  const prevHome = process.env.DSH_HOME
  process.env.DSH_HOME = p.root
  __setAutoRelink(false)
  const cleanups = []
  let handler = null
  const httpCtx = {
    effect(fn) { const d = fn(); if (typeof d === 'function') cleanups.push(d); return d },
    get() { return undefined },
  }
  const host = { register(reg) { handler = reg.handler; return () => { handler = null } } }
  let server = null
  try {
    registerHttp(httpCtx, host, {})
    assert.equal(typeof handler, 'function')
    server = http.createServer((req, res) => { handler(req, res) })
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const port = server.address().port
    const post = async (body) => {
      const r = await fetch(`http://127.0.0.1:${port}/__dsh-plugin-manager/feature-settings`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      const text = await r.text()
      return { status: r.status, text, body: JSON.parse(text) }
    }
    const getDescribe = async () => {
      const r = await fetch(`http://127.0.0.1:${port}/__dsh-plugin-manager/feature-settings?id=notify-hub`)
      const text = await r.text()
      return { status: r.status, text, body: JSON.parse(text) }
    }
    // Known-bad plaintext update must also stay redacted over HTTP.
    const plain = await post({ id: 'notify-hub', action: 'update', patch: { env: { API_TOKEN: 'sentinel-plain-value-A11' } }, expectedRevision: revBeforeReload })
    assert.equal(plain.body.ok, false)
    assert.equal(plain.body.error.code, 'sensitive-value-rejected')
    assert.equal(plain.text.includes('sentinel-plain-value-A11'), false)
    const badDisk = await post({ id: 'notify-hub', action: 'reload' })
    assert.equal(badDisk.body.ok, false, badDisk.text)
    assert.equal(badDisk.text.includes('sentinel-plain-token-A11'), false, 'rejected reload echoed on-disk plaintext')
    assert.equal(badDisk.text.includes('credential:MY_KEY'), false, 'rejected reload echoed existing reference')
    assert.equal(getFeatureSettingsEnvelope('notify-hub').value.revision, revBeforeReload, 'rejected reload must not change revision')
    // Now a valid external edit: rotated credential reference + a non-sensitive field change.
    onDisk.settings.env.API_TOKEN = 'credential:MY_ROTATED_KEY'
    writeJson(cfgFile, onDisk)

    const res = await post({ id: 'notify-hub', action: 'reload' })
    assert.equal(res.status, 200, res.text)
    assert.equal(res.body.ok, true, res.text)
    // No raw credential reference / reference name may appear in the response text, including namespaces.
    assert.equal(res.text.includes('sentinel-plain-token-A11'), false, 'reload response leaked plaintext')
    assert.equal(res.text.includes('credential:MY_ROTATED_KEY'), false, 'reload response leaked credential reference')
    assert.equal(res.text.includes('MY_ROTATED_KEY'), false, 'reload response leaked reference name')
    assert.equal(res.text.includes('MY_KEY'), false, 'reload response leaked previous reference name')
    const v = res.body.value
    assert.equal(v.changed, true)
    assert.equal(v.refreshRequired, true)
    assert.equal(v.backup, null)
    assert.equal(v.remounted, true)
    assert.notEqual(v.revision, revBeforeReload)
    assert.equal(v.source, 'file')
    assert.equal(v.exists, true)
    assert.equal(v.settings.seeded, false)
    assert.equal(v.settings.env.API_TOKEN, '[redacted]')
    assert.equal(v.value.env.API_TOKEN, '[redacted]')
    for (const ns of v.namespaces) {
      assert.equal(ns.settings.env.API_TOKEN, '[redacted]', 'namespace ' + ns.ns + ' settings leaked')
      assert.equal(ns.value.env.API_TOKEN, '[redacted]', 'namespace ' + ns.ns + ' value leaked')
    }
    assert.equal(ctx.calls.plugins.length, 3, 'changed reload must remount once')
    // Same source as describe: the reloaded envelope fields equal a fresh GET describe envelope.
    const desc = await getDescribe()
    assert.equal(desc.status, 200, desc.text)
    assert.equal(desc.body.ok, true)
    assert.equal(desc.text.includes('sentinel-plain-token-A11'), false)
    assert.equal(desc.text.includes('MY_KEY'), false)
    for (const key of ['id', 'revision', 'source', 'exists', 'schemaVersion', 'settings', 'defaults', 'overriddenKeys', 'refreshRequired', 'ns', 'value', 'namespaces']) {
      if (key === 'refreshRequired' || key === 'namespaces') continue
      assert.deepEqual(v[key], desc.body.value[key], 'reload value.' + key + ' differs from describe')
    }
    // refreshRequired is the mutation-response flag (true only when this call changed
    // the stored config); a pure read/describe reports false. Same convention as update.
    assert.equal(desc.body.value.refreshRequired, false, 'describe is a read view')
    assert.equal(v.refreshRequired, true, 'changed reload must report refreshRequired')
    assert.equal(v.namespaces.length, desc.body.value.namespaces.length)
    for (let i = 0; i < v.namespaces.length; i++) {
      const { refreshRequired: nsRefresh, ...rest } = v.namespaces[i]
      const { refreshRequired: descRefresh, ...descRest } = desc.body.value.namespaces[i]
      assert.equal(nsRefresh, true, 'changed reload namespace must report refreshRequired')
      assert.equal(descRefresh, false, 'describe namespace is a read view')
      assert.deepEqual(rest, descRest, 'reload namespaces[' + i + '] differs from describe')
    }
    // Second reload with no on-disk change: changed false, no remount, revision stable, still redacted.
    const res2 = await post({ id: 'notify-hub', action: 'reload' })
    assert.equal(res2.status, 200, res2.text)
    assert.equal(res2.body.ok, true)
    assert.equal(res2.text.includes('credential:MY_ROTATED_KEY'), false)
    assert.equal(res2.text.includes('MY_KEY'), false)
    assert.equal(res2.body.value.changed, false)
    assert.equal(res2.body.value.refreshRequired, false)
    assert.equal(res2.body.value.backup, null)
    assert.equal(res2.body.value.remounted, null)
    assert.equal(res2.body.value.revision, v.revision)
    assert.equal(ctx.calls.plugins.length, 3, 'unchanged reload must not remount')
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve))
    for (const d of cleanups.splice(0)) { try { d() } catch {} }
    process.env.DSH_HOME = prevHome
  }
})

await test('ai-quota-guard is registered as the 11th built-in feature: default off, switch-only state, single bundled row', async () => {
  assert.equal(FEATURE_DEFS.length, 11)
  const IDs = FEATURE_DEFS.map((d) => d.id)
  assert.equal(new Set(IDs).size, 11)
  assert.ok(IDs.includes('ai-quota-guard'))
  const def = FEATURE_DEFS.find((d) => d.id === 'ai-quota-guard')
  assert.equal(def.dir, 'dsh-ai-quota-guard')
  assert.equal(typeof def.label, 'string')
  assert.ok(def.label.length > 0)
  assert.equal(typeof def.description, 'string')
  assert.ok(def.description.length > 0)
  const p = makeProfile()
  const ctx = makeCtx()
  await initBuiltinFeatures(ctx, p, {})
  const snap = featureSnapshot()
  const f = featureOf(snap, 'ai-quota-guard')
  assert.ok(f, 'ai-quota-guard missing from snapshot')
  assert.equal(f.enabled, false)
  assert.equal(f.active, false)
  assert.equal(ctx.calls.plugins.length, 0)
  // features.json holds switches only: 11 boolean ids, nothing else.
  const sw = readJson(p.stateFile)
  assert.deepEqual(Object.keys(sw).sort(), ['switches', 'updatedAt', 'version'].sort())
  assert.deepEqual(Object.keys(sw.switches).sort(), [...IDs].sort())
  for (const id of IDs) assert.equal(typeof sw.switches[id], 'boolean')
  // One bundle / one internal child / no sub-package install: the feature dir carries no bundle manifest or patch row.
  const fdir = path.join(repoRoot, 'dsh-plugin-manager', 'src', 'features', 'dsh-ai-quota-guard')
  assert.equal(fs.existsSync(path.join(fdir, 'cordis.patch.yml')), false)
  assert.equal(fs.existsSync(path.join(fdir, 'dsh.bundle.json')), false)
  const pkg = readJson(path.join(fdir, 'package.json'))
  assert.equal(pkg.dsh && pkg.dsh.bundle, undefined)
  // Enabling persists the switch and creates exactly one internal child plugin named after the feature dir.
  await setFeatureEnabled('ai-quota-guard', true)
  assert.equal(ctx.calls.plugins.length, 1)
  assert.equal(ctx.calls.plugins[0].name, 'dsh-ai-quota-guard')
  assert.equal(featureOf(featureSnapshot(), 'ai-quota-guard').active, true)
  assert.equal(readJson(p.stateFile).switches['ai-quota-guard'], true)
  assert.deepEqual(readJson(p.patchFile), [])
})

await test('real manager mount: ai-quota-guard without a quotaNetwork service stays safely sleeping, zero requests and zero credential reads', async () => {
  const p = makeProfile()
  const credCalls = []
  const credentials = {
    async readRecord(key) { credCalls.push(key); return { kind: 'api-key', key: 'fake-sentinel-not-used' } },
    async resolve() { throw new Error('credentials.resolve must not be called') },
    get() { throw new Error('credentials.get must not be called') },
  }
  const webRegs = []
  const webServer = { register(reg) { const e = { registration: reg, active: true }; webRegs.push(e); return () => { e.active = false } } }
  const ctx = makeQuotaMountCtx({ services: { credentials, webServer } })
  const origFetch = globalThis.fetch
  let globalFetchCalls = 0
  globalThis.fetch = async () => { globalFetchCalls++; throw new Error('globalThis.fetch must never be used by the guard') }
  try {
    await initBuiltinFeatures(ctx, p, {})
    await setFeatureEnabled('ai-quota-guard', true)
    const f = featureOf(featureSnapshot(), 'ai-quota-guard')
    assert.equal(f.enabled, true)
    assert.equal(f.active, true)
    assert.equal(f.error, null)
    assert.equal(ctx.calls.guards.length, 1, 'real guard module must have been applied via the manager')
    const guard = ctx.calls.guards[0]
    await new Promise((r) => setImmediate(r))
    await guard.whenIdle()
    const st = guard.getState()
    assert.equal(st.ok, false, JSON.stringify(st))
    assert.equal(st.phase, 'sleeping')
    assert.equal(st.reason, 'transport-unavailable')
    assert.deepEqual([...st.gaps].sort(), ['network-signal-unavailable', 'transport-unavailable'])
    assert.equal(st.capabilities.transport, false)
    assert.equal(st.capabilities.networkSignal, false)
    assert.equal(credCalls.length, 0, 'no credential read while sleeping')
    assert.equal(globalFetchCalls, 0, 'no global fetch fallback')
    // Manager must have asked the host for the optional service explicitly.
    assert.ok(ctx.calls.serviceReads.some((r) => r.from === 'manager' && r.name === 'quotaNetwork'))
    // The guard's own web route is registered and reports the sleeping state.
    const entry = webRegs.find((e) => e.registration.path === '/__dsh-ai-quota-guard')
    assert.ok(entry, 'guard HTTP route not registered')
    const res = makeGuardRes()
    await entry.registration.handler({ method: 'GET', url: '/__dsh-ai-quota-guard/state', headers: { host: '127.0.0.1:3080', 'x-dsh-plugin': 'dsh-ai-quota-guard' } }, res)
    assert.equal(res.statusCode, 200, res.text)
    assert.equal(res.body.ok, false)
    assert.equal(res.body.phase, 'sleeping')
    assert.equal(res.body.reason, 'transport-unavailable')
    // Other features remain unaffected by the sleeping guard.
    await setFeatureEnabled('terminal-font', true)
    assert.equal(featureOf(featureSnapshot(), 'terminal-font').active, true)
    assert.equal(featureOf(featureSnapshot(), 'terminal-font').error, null)
    assert.equal(featureOf(featureSnapshot(), 'ai-quota-guard').active, true)
  } finally {
    globalThis.fetch = origFetch
  }
})

await test('real manager mount: ctx.get("quotaNetwork") controlled service is injected; guard uses scoped credential + controlled fetch and reacts to trust flip and session events', async () => {
  const p = makeProfile()
  const sourceDir = path.join(p.pmDir, 'config', 'ai-quota-guard', 'sources')
  fs.mkdirSync(sourceDir, { recursive: true })
  fs.writeFileSync(path.join(sourceDir, 'acme.json'), JSON.stringify(guardDeclaration(), null, 2))
  // Calibrated workday calendars for the current and next year (isolated test profile).
  const calDir = path.join(p.pmDir, 'config', 'ai-quota-guard', 'calendars')
  fs.mkdirSync(calDir, { recursive: true })
  const thisYear = new Date().getFullYear()
  for (const y of [thisYear, thisYear + 1]) {
    fs.writeFileSync(path.join(calDir, y + '.json'), JSON.stringify({ schemaVersion: 1, year: y, holidays: [], workdays: [] }))
  }
  const SECRET = 'fake-sentinel-secret-A11'
  const credCalls = []
  const credentials = {
    async readRecord(key) { credCalls.push(key); return { kind: 'api-key', key: SECRET } },
    async resolve() { throw new Error('credentials.resolve must not be called') },
    get() { throw new Error('credentials.get must not be called') },
  }
  const webRegs = []
  const webServer = { register(reg) { const e = { registration: reg, active: true }; webRegs.push(e); return () => { e.active = false } } }
  let trustedFlag = true
  const trustListeners = []
  const fetchCalls = []
  async function fetchImpl(url, init) {
    fetchCalls.push({ url, init })
    const now = Date.now()
    const iso = new Date(now).toISOString()
    const day = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)
    const body = {
      data: {
        wallet: { available: '10000.00', currency: 'CNY', month_spent: 0 },
        billing: { period: day.slice(0, 7) },
        fetched_at: iso,
        usage: { items: [{ id: 'row-1', model: 'model-alpha', day, cost: '8.00', currency: 'CNY' }] },
      },
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const quotaNetwork = {
    trustedNetwork: () => trustedFlag,
    fetchImpl,
    onTrustedChange(listener) { trustListeners.push(listener); return () => { const i = trustListeners.indexOf(listener); if (i >= 0) trustListeners.splice(i, 1) } },
  }
  const ctx = makeQuotaMountCtx({ services: { credentials, webServer, quotaNetwork } })
  try {
    await initBuiltinFeatures(ctx, p, {})
    await setFeatureEnabled('ai-quota-guard', true)
    assert.equal(ctx.calls.guards.length, 1, 'real guard module must have been applied via the manager')
    const guard = ctx.calls.guards[0]
    await new Promise((r) => setImmediate(r))
    await guard.whenIdle()
    let st = guard.getState()
    assert.equal(st.ok, true, JSON.stringify(st))
    assert.equal(st.trusted, true)
    assert.equal(st.capabilities.transport, true)
    assert.equal(st.capabilities.networkSignal, true)
    assert.equal(st.capabilities.credentialReader, true)
    assert.equal(st.capabilities.stateStore, true)
    assert.ok(ctx.calls.serviceReads.some((r) => r.from === 'manager' && r.name === 'quotaNetwork'), 'manager must read quotaNetwork via ctx.get')
    assert.equal(trustListeners.length, 1, 'guard must subscribe to trust changes on the injected service')
    assert.ok(ctx.calls.events.includes('session/event'), 'guard must subscribe to session/event')
    assert.equal(fetchCalls.length, 0, 'no request before authorization')
    assert.equal(credCalls.length, 0, 'no credential read before authorization')
    const entry = webRegs.find((e) => e.registration.path === '/__dsh-ai-quota-guard')
    assert.ok(entry, 'guard HTTP route not registered')
    const headers = { host: '127.0.0.1:3080', 'x-dsh-plugin': 'dsh-ai-quota-guard' }
    // GET /state through the route registered by the real guard on the manager's webServer service.
    const stateRes = makeGuardRes()
    await entry.registration.handler({ method: 'GET', url: '/__dsh-ai-quota-guard/state', headers }, stateRes)
    assert.equal(stateRes.statusCode, 200, stateRes.text)
    assert.equal(stateRes.body.ok, true)
    assert.equal(stateRes.body.trusted, true)
    const view0 = stateRes.body.sources.find((s) => s.id === 'acme-balance')
    assert.ok(view0, 'configured source missing from state')
    assert.match(view0.bindingDigest, /^[0-9a-f]{64}$/)
    // Explicit authorization → one controlled fetch using only the dedicated credential scope.
    const authRes = makeGuardRes()
    await entry.registration.handler({ method: 'POST', url: '/__dsh-ai-quota-guard/authorize', headers, body: { sourceId: 'acme-balance', expectedBinding: view0.bindingDigest } }, authRes)
    assert.equal(authRes.statusCode, 200, authRes.text)
    assert.equal(authRes.body.ok, true, authRes.text)
    const view = authRes.body.state.sources.find((s) => s.id === 'acme-balance')
    assert.equal(view.authorized, true)
    assert.equal(view.status, 'ok')
    assert.equal(view.budget.level, 'green')
    assert.equal(fetchCalls.length, 1)
    assert.equal(fetchCalls[0].url, 'https://billing.example.test/v1/quota')
    assert.equal(fetchCalls[0].init.headers.Authorization, `Bearer ${SECRET}`)
    assert.deepEqual(credCalls, ['dsh-ai-quota-guard/acme-token'])
    assert.equal(authRes.text.includes(SECRET), false, 'secret leaked in authorize response')
    assert.equal(authRes.text.includes('billing.example.test'), false, 'upstream target leaked in authorize response')
    await guard.whenIdle()
    // Trust flips off via the injected service's listener: guard must sleep, clear budget, and not fetch.
    trustedFlag = false
    for (const l of [...trustListeners]) l(false)
    await waitForGuard(() => guard.getState().trusted === false && guard.getState().phase === 'sleeping', 'sleep after trust loss')
    await guard.whenIdle()
    st = guard.getState()
    assert.equal(st.trusted, false)
    assert.equal(st.ok, false)
    assert.equal(st.phase, 'sleeping')
    assert.equal(st.reason, 'network-untrusted')
    const afterLoss = (st.sources || []).find((s) => s.id === 'acme-balance')
    assert.ok(!afterLoss || afterLoss.budget === null || afterLoss.budget === undefined, 'budget must be cleared when untrusted')
    const fetchesAfterLoss = fetchCalls.length
    assert.equal(fetchesAfterLoss, 1, 'untrusted guard must not fetch')
    // Real host event while untrusted: turn/end reaches the subscribed guard but causes no fetch.
    assert.ok(ctx.innerCtx.listenerCount('session/event') >= 1)
    ctx.innerCtx.emit('session/event', { id: 'sess-a11' }, { type: 'turn/end' })
    await new Promise((r) => setTimeout(r, 30))
    await guard.whenIdle()
    assert.equal(fetchCalls.length, fetchesAfterLoss, 'turn/end while untrusted must not fetch')
    // Trust restored: guard wakes via the injected listener and becomes trusted/active again.
    trustedFlag = true
    for (const l of [...trustListeners]) l(true)
    await waitForGuard(() => guard.getState().trusted === true && guard.getState().ok === true, 'wake after trust restore')
    await guard.whenIdle()
    st = guard.getState()
    assert.equal(st.ok, true, JSON.stringify(st))
    assert.equal(st.trusted, true)
    // Manager unmount releases the route registration, session listener, trust subscription and disposes the guard.
    await disposeBuiltinFeatures()
    assert.equal(webRegs[0].active, false, 'route must be unregistered on dispose')
    assert.equal(ctx.innerCtx.listenerCount('session/event'), 0, 'session/event listener must be removed on dispose')
    assert.equal(trustListeners.length, 0, 'trust subscription must be released on dispose')
    assert.equal(guard.getState().phase, 'disposed')
  } finally {
    await disposeBuiltinFeatures().catch(() => {})
  }
})

await test('real manager: switching ai-quota-guard display mode is in-place and keeps the verified budget', async () => {
  const p = makeProfile()
  const sourceDir = path.join(p.pmDir, 'config', 'ai-quota-guard', 'sources')
  fs.mkdirSync(sourceDir, { recursive: true })
  fs.writeFileSync(path.join(sourceDir, 'acme.json'), JSON.stringify(guardDeclaration(), null, 2))
  const calDir = path.join(p.pmDir, 'config', 'ai-quota-guard', 'calendars')
  fs.mkdirSync(calDir, { recursive: true })
  const thisYear = new Date().getFullYear()
  for (const y of [thisYear, thisYear + 1]) {
    fs.writeFileSync(path.join(calDir, y + '.json'), JSON.stringify({ schemaVersion: 1, year: y, holidays: [], workdays: [] }))
  }
  const credCalls = []
  const credentials = {
    async readRecord(key) { credCalls.push(key); return { kind: 'api-key', key: 'fake-display-mode-secret' } },
  }
  const webRegs = []
  const webServer = { register(reg) { const e = { registration: reg, active: true }; webRegs.push(e); return () => { e.active = false } } }
  let fetchCalls = 0
  async function fetchImpl() {
    fetchCalls += 1
    const now = Date.now()
    const iso = new Date(now).toISOString()
    const day = new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 10)
    return new Response(JSON.stringify({
      data: {
        wallet: { available: '10000.00', currency: 'CNY', month_spent: 0 },
        billing: { period: day.slice(0, 7) },
        fetched_at: iso,
        usage: { items: [{ id: 'row-1', model: 'model-alpha', day, cost: '8.00', currency: 'CNY' }] },
      },
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const quotaNetwork = { trustedNetwork: () => true, fetchImpl }
  const ctx = makeQuotaMountCtx({ services: { credentials, webServer, quotaNetwork } })
  try {
    await initBuiltinFeatures(ctx, p, {})
    await setFeatureEnabled('ai-quota-guard', true)
    assert.equal(ctx.calls.plugins.length, 1)
    assert.equal(ctx.calls.guards.length, 1)
    const originalGuard = ctx.calls.guards[0]
    await new Promise((r) => setImmediate(r))
    await originalGuard.whenIdle()
    const envelope0 = getFeatureSettingsEnvelope('ai-quota-guard')
    assert.equal(envelope0.ok, true, JSON.stringify(envelope0))
    let revision = envelope0.value.revision
    const source0 = originalGuard.getState().sources.find((s) => s.id === 'acme-balance')
    assert.ok(source0 && source0.bindingDigest, 'guarded source binding missing')
    const auth = await originalGuard.authorize(source0.id, source0.bindingDigest)
    assert.equal(auth.binding, source0.bindingDigest)
    await originalGuard.whenIdle()
    const budget0 = originalGuard.getState().sources.find((s) => s.id === 'acme-balance').budget
    assert.ok(budget0 && budget0.usable === true, 'test source must have a usable budget before the mode change')
    assert.equal(fetchCalls, 1)
    assert.equal(credCalls.length, 1)

    // A display-only update must be applied through the live store view: same
    // guard instance, same verified budget, no new request and no remount.
    const detailed = await mutateFeatureSettings('ai-quota-guard', 'update', { sessionPanelMode: 'detailed' }, { expectedRevision: revision })
    assert.equal(detailed.ok, true, JSON.stringify(detailed))
    assert.equal(detailed.value.changed, true)
    assert.equal(detailed.value.refreshRequired, false)
    assert.equal(detailed.value.remounted, null)
    assert.equal(ctx.calls.plugins.length, 1, 'display mode change must not rebuild the feature')
    assert.equal(ctx.calls.guards.length, 1)
    assert.equal(ctx.calls.disposed.length, 0)
    const detailedState = originalGuard.getState()
    assert.equal(detailedState.display.panelMode, 'detailed')
    assert.equal(detailedState.sources.find((s) => s.id === 'acme-balance').budget.usable, true)
    assert.equal(detailedState.sources.find((s) => s.id === 'acme-balance').budget.effectiveRemainingCents, budget0.effectiveRemainingCents)
    assert.equal(fetchCalls, 1)
    assert.equal(credCalls.length, 1)
    revision = detailed.value.revision

    const compact = await mutateFeatureSettings('ai-quota-guard', 'update', { sessionPanelMode: 'compact' }, { expectedRevision: revision })
    assert.equal(compact.ok, true, JSON.stringify(compact))
    assert.equal(compact.value.refreshRequired, false)
    assert.equal(compact.value.remounted, null)
    assert.equal(ctx.calls.plugins.length, 1)
    assert.equal(ctx.calls.guards.length, 1)
    const compactState = originalGuard.getState()
    assert.equal(compactState.display.panelMode, 'compact')
    assert.equal(compactState.sources.find((s) => s.id === 'acme-balance').budget.usable, true)
    revision = compact.value.revision

    // Resetting the display field to its default is also an in-place change.
    const hidden = await mutateFeatureSettings('ai-quota-guard', 'update', { sessionPanelMode: 'hidden' }, { expectedRevision: revision })
    assert.equal(hidden.ok, true, JSON.stringify(hidden))
    assert.equal(hidden.value.remounted, null)
    assert.equal(ctx.calls.plugins.length, 1)
    revision = hidden.value.revision
    const resetMode = await mutateFeatureSettings('ai-quota-guard', 'reset', undefined, { expectedRevision: revision, field: 'sessionPanelMode' })
    assert.equal(resetMode.ok, true, JSON.stringify(resetMode))
    assert.equal(resetMode.value.changed, true)
    assert.equal(resetMode.value.refreshRequired, false)
    assert.equal(resetMode.value.remounted, null)
    assert.equal(originalGuard.getState().display.panelMode, 'compact')
    assert.equal(originalGuard.getState().sources.find((s) => s.id === 'acme-balance').budget.usable, true)
    assert.equal(ctx.calls.plugins.length, 1)
    assert.equal(ctx.calls.guards.length, 1)

    // Changing a real runtime setting still follows the full remount path.
    const runtimeChange = await mutateFeatureSettings('ai-quota-guard', 'update', { yellowBufferCents: 20000 }, { expectedRevision: resetMode.value.revision })
    assert.equal(runtimeChange.ok, true, JSON.stringify(runtimeChange))
    assert.equal(runtimeChange.value.changed, true)
    assert.equal(runtimeChange.value.remounted, true)
    assert.equal(ctx.calls.plugins.length, 2)
    assert.equal(ctx.calls.guards.length, 2)
    assert.notEqual(ctx.calls.guards[1], originalGuard)
  } finally {
    await disposeBuiltinFeatures().catch(() => {})
  }
})

console.log(`\nbuiltin-features: ${passed} passed, ${failures.length} failed`)
if (failures.length) {
  for (const f of failures) console.error('FAILED:', f.name)
  process.exitCode = 1
}
