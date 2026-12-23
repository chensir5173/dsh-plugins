// dsh-agent-preset-manager — enabled set lives in each profile's config center.
// Contract coverage: real config-store, mounted through the real
// wrapFeatureModule third argument; one-shot legacy import per profile; reset
// never resurrects; damaged files never overwritten (empty set + visible error +
// writes refused); missing ids skipped and replayed; concurrent changes are not
// overwritten; failed or conflicting writes roll the runtime declaration back
// in both directions and never delete preset assets; shared libraries and the
// legacy state file stay byte-identical.
//
// Isolation: the file re-executes itself in a private sandbox with all six
// runtime dirs (HOME/USERPROFILE/DSH_HOME/TMP/TEMP/TMPDIR) pointing into one
// throwaway directory; when launched from an isolated runner the env already
// points there and the sandbox wrapper is a no-op. No real profile is touched.

import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../../../..')
const SRC = (rel) => pathToFileURL(path.join(ROOT, rel)).href

if (process.env.DSH_PRESETS_A08_SANDBOX !== '1') {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-presets-a08-'))
  const home = path.join(sandbox, 'home')
  const tmp = path.join(sandbox, 'tmp')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(tmp, { recursive: true })
  const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], {
    env: { ...process.env, DSH_PRESETS_A08_SANDBOX: '1', HOME: home, USERPROFILE: home, DSH_HOME: home, TMP: tmp, TEMP: tmp, TMPDIR: tmp },
    stdio: 'inherit',
  })
  fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  process.exit(result.status === null ? 1 : result.status)
}

const FEATURE_SRC = 'dsh-plugin-manager/src/features/dsh-agent-preset-manager/src'

const presetsMod = await import(SRC(FEATURE_SRC + '/index.js'))
const HOST = await import(SRC(FEATURE_SRC + '/host-core.js'))
const { wrapFeatureModule } = await import(SRC('dsh-plugin-manager/src/builtin-features.js'))
const { createConfigStore } = await import(SRC('dsh-plugin-manager/src/config-store.js'))

const FEATURE_ID = 'dsh-agent-preset-manager'
const API = '/__dsh-agent-presets'
const STATE_REL = ['agent-preset-manager', 'state.json']
const CONFIG_REL = ['.plugin-manager', 'config', 'agent-preset-manager.json']
const LEDGER_REL = ['.plugin-manager', 'config-imports', 'agent-preset-manager.json']

const SAMPLE_ROWS = [
  { id: 'persona', name: '@deepseek-ai/dsh-persona', config: { suffix: 'cwd {{cwd}}' } },
  { id: 'tool-fs', name: '@deepseek-ai/dsh-tool-fs' },
]

const PRESET_METADATA = 'name: 示例预设\ndescription: 测试用\norder: 30\n'

// --- sandbox -----------------------------------------------------------------

function makeWorld(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a08-presets-'))
  const home = path.join(root, 'home')
  const one = path.join(root, 'profiles', 'one')
  const two = path.join(root, 'profiles', 'two')
  for (const dir of [home, one, two]) fs.mkdirSync(dir, { recursive: true })
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return { root, home, profiles: { one, two } }
}

/** Point makeDeps at the sandbox home for this test only. */
function useHome(t, home) {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  })
}

function writePreset(world, id, { legacy = false } = {}) {
  const dir = path.join(world.home, legacy ? '.agent-presets' : 'agent-presets', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, HOST.METADATA_FILE), PRESET_METADATA, 'utf8')
  fs.writeFileSync(path.join(dir, HOST.COMPOSITION_FILE), HOST.compositionText(SAMPLE_ROWS), 'utf8')
  return dir
}

const legacyStateText = (ids) => JSON.stringify({ version: 1, enabled: ids, updatedAt: '2026-01-01T00:00:00.000Z' })

function writeLegacyState(world, text) {
  const file = path.join(world.home, ...STATE_REL)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, 'utf8')
  return file
}

function stateFileOf(world) {
  return path.join(world.home, ...STATE_REL)
}

function configFileOf(world, name) {
  return path.join(world.profiles[name], ...CONFIG_REL)
}

function ledgerFileOf(world, name) {
  return path.join(world.profiles[name], ...LEDGER_REL)
}

/** sha256 per file under the shared DSH_HOME (preset libraries + legacy state). */
function digestTree(home) {
  const out = {}
  const walk = (dir, rel) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const abs = path.join(dir, name)
      const childRel = rel + '/' + name
      const stat = fs.statSync(abs)
      if (stat.isDirectory()) {
        out[childRel + '/'] = 'dir'
        walk(abs, childRel)
      } else {
        out[childRel] = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex')
      }
    }
  }
  for (const part of ['agent-presets', '.agent-presets', 'agent-preset-manager']) {
    const abs = path.join(home, part)
    if (fs.existsSync(abs)) walk(abs, part)
  }
  return out
}

// --- host harness ------------------------------------------------------------

function asyncRegistry(hooks = {}) {
  const registry = {
    declared: [],
    async register(definition) {
      registry.declared.push(definition)
      await Promise.resolve()
      // Test seam: lets a concurrent writer commit while the runtime call is in flight.
      if (typeof hooks.onRegister === 'function') await hooks.onRegister(definition, registry)
      return async () => {
        const index = registry.declared.findIndex((row) => row.id === definition.id)
        if (index >= 0) registry.declared.splice(index, 1)
        if (typeof hooks.onDispose === 'function') await hooks.onDispose(definition, registry)
      }
    },
  }
  return registry
}

function makeBootContext({ services = {} } = {}) {
  const registered = []
  const injected = []
  const ctx = {
    baseUrl: null,
    services,
    effect(factory) { return typeof factory === 'function' ? factory() : undefined },
    get(key) {
      if (key === 'webServer') {
        return {
          register(route) {
            registered.push(route)
            return () => {}
          },
        }
      }
      return ctx.services[key]
    },
    inject(names, callback) { injected.push({ names, callback }) },
  }
  return { ctx, registered }
}

function makeReq(method, body, url) {
  const req = new EventEmitter()
  req.method = method
  req.url = url
  queueMicrotask(() => {
    if (body !== undefined && body !== null) req.emit('data', Buffer.from(body, 'utf8'))
    req.emit('end')
  })
  return req
}

function makeRes() {
  return {
    status: 0,
    headers: null,
    body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(chunk) { this.body = String(chunk === undefined ? '' : chunk) },
  }
}

async function callHandler(handlers, routePath, method, body) {
  const res = makeRes()
  await Promise.resolve(handlers[routePath](makeReq(method, body, routePath), res))
  return { status: res.status, headers: res.headers, json: JSON.parse(res.body) }
}

async function waitUntil(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (predicate()) return true
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/**
 * Mount the feature the way builtin-features.mountOne does: wrapFeatureModule(mod,
 * {store, profileDir, featureId}) then apply(innerCtx, featureConfig). The
 * feature's own config center is a real createConfigStore over the profile dir.
 */
function bootProfile(world, name, { store: storeOverride, registry: registryOverride } = {}) {
  const profileDir = world.profiles[name]
  const store = storeOverride || createConfigStore({ profileDir })
  const registry = registryOverride || asyncRegistry()
  const { ctx, registered } = makeBootContext({ services: { agentPresets: registry } })
  const wrapped = wrapFeatureModule(presetsMod, { store, profileDir, featureId: FEATURE_ID })
  const handle = wrapped.apply(ctx, {})
  const handlers = {}
  for (const route of registered) handlers[route.path] = route.handler
  return {
    profileDir,
    store,
    registry,
    handle,
    handlers,
    state: () => callHandler(handlers, API + '/state', 'GET'),
    post: (action, body) => callHandler(handlers, API + '/' + action, 'POST', JSON.stringify(body || {})),
  }
}

/** Wait for the boot replay (and its single healing pass) to settle. */
async function settle(boot) {
  assert.equal(await waitUntil(() => boot.handle.describe().restorePending === false), true, 'boot replay settles')
  // The first /state read is the healing checkpoint; consume it and wait again.
  await boot.state()
  assert.equal(await waitUntil(() => boot.handle.describe().restorePending === false), true, 'healing pass settles')
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(await waitUntil(() => boot.handle.describe().restorePending === false), true)
  return boot.handle.describe()
}

async function readState(boot) {
  const response = await boot.state()
  assert.equal(response.status, 200)
  return response.json
}

const declaredIds = (boot) => boot.registry.declared.map((row) => row.id).sort()

// --- tests -------------------------------------------------------------------

test('A08: mount via third arg + real config store; both profiles import once and stay independent', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))
  const before = digestTree(world.home)

  const one = bootProfile(world, 'one')
  await settle(one)
  const stateOne = await readState(one)
  assert.equal(stateOne.ok, true)
  assert.deepEqual(stateOne.enabled, ['alpha'])
  assert.deepEqual(declaredIds(one), ['alpha'], 'the legacy enabled id is declared on first boot')
  assert.deepEqual(one.store.read(FEATURE_ID).stored.enabledIds, ['alpha'], 'imported into profile one config center')
  assert.equal(fs.existsSync(configFileOf(world, 'one')), true)
  assert.equal(fs.existsSync(ledgerFileOf(world, 'one')), true, 'import receipt recorded by the real store')

  // Second profile first boot still imports the original shared set (own ledger).
  const two = bootProfile(world, 'two')
  await settle(two)
  assert.deepEqual((await readState(two)).enabled, ['alpha'])
  assert.deepEqual(declaredIds(two), ['alpha'])
  assert.deepEqual(two.store.read(FEATURE_ID).stored.enabledIds, ['alpha'])
  assert.equal(fs.existsSync(ledgerFileOf(world, 'two')), true)

  // Profile one adds a preset: only profile one's config center changes.
  const enabled = await one.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(enabled.status, 200)
  assert.equal(enabled.json.ok, true)
  assert.deepEqual(enabled.json.state.enabled.slice().sort(), ['alpha', 'beta'])
  assert.deepEqual(one.store.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'beta'])
  assert.deepEqual(two.store.read(FEATURE_ID).stored.enabledIds, ['alpha'])
  assert.deepEqual(declaredIds(two), ['alpha'])

  // The shared legacy state and both preset libraries are byte-identical.
  assert.deepEqual(digestTree(world.home), before, 'legacy state.json and shared libraries untouched')

  // Restart: profile one restores its original set plus the newly enabled item.
  const oneAgain = bootProfile(world, 'one')
  await settle(oneAgain)
  assert.deepEqual(declaredIds(oneAgain), ['alpha', 'beta'])
  assert.deepEqual((await readState(oneAgain)).enabled.slice().sort(), ['alpha', 'beta'])

  // Profile two restarts with its own set only: no bleed from profile one.
  const twoAgain = bootProfile(world, 'two')
  await settle(twoAgain)
  assert.deepEqual(declaredIds(twoAgain), ['alpha'])
  assert.deepEqual((await readState(twoAgain)).enabled, ['alpha'])
  assert.deepEqual(digestTree(world.home), before)
})

test('A08: a profile imports the legacy set only once — later legacy edits never bleed in', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writePreset(world, 'gamma')
  writeLegacyState(world, legacyStateText(['alpha']))

  const first = bootProfile(world, 'one')
  await settle(first)
  assert.deepEqual((await readState(first)).enabled, ['alpha'])

  // Legacy shared state changes as if another (old) profile had written it.
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))

  // Same profile restarts: its own value already exists, nothing is re-imported.
  const second = bootProfile(world, 'one')
  await settle(second)
  assert.deepEqual((await readState(second)).enabled, ['alpha'])
  assert.deepEqual(declaredIds(second), ['alpha'])

  // A fresh profile (never imported) still gets the shared legacy set once.
  const fresh = bootProfile(world, 'two')
  await settle(fresh)
  assert.deepEqual((await readState(fresh)).enabled.slice().sort(), ['alpha', 'beta'])
  assert.deepEqual(declaredIds(fresh), ['alpha', 'beta'])
})

test('A08: resetting the profile config does not resurrect the legacy set on restart', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))

  const boot = bootProfile(world, 'one')
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha'])
  assert.deepEqual(boot.store.read(FEATURE_ID).stored.enabledIds, ['alpha'])

  const snapshot = boot.store.read(FEATURE_ID)
  const reset = await boot.store.reset(FEATURE_ID, { expectedRevision: snapshot.revision })
  assert.equal(reset.ok, true)
  assert.equal(reset.changed, true)

  // Restart twice: stays empty; the ledger receipt survives reset.
  for (let round = 0; round < 2; round += 1) {
    const again = bootProfile(world, 'one')
    await settle(again)
    assert.deepEqual((await readState(again)).enabled, [], 'reset must not resurrect the legacy set')
    assert.deepEqual(declaredIds(again), [])
    assert.equal(fs.existsSync(ledgerFileOf(world, 'one')), true, 'ledger stays after reset')
    const ledger = JSON.parse(fs.readFileSync(ledgerFileOf(world, 'one'), 'utf8'))
    assert.equal(ledger.fields.includes('enabledIds'), true)
    assert.deepEqual(digestTree(world.home), digestTree(world.home))
  }
  // The legacy state file itself was never touched.
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyStateText(['alpha']))
})

test('A08: fresh install — presets on disk but no old or new record → empty set, nothing declared', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta', { legacy: true })

  const boot = bootProfile(world, 'one')
  await settle(boot)
  const state = await readState(boot)
  assert.equal(state.ok, true)
  assert.deepEqual(state.enabled, [])
  assert.deepEqual(declaredIds(boot), [], 'disk presets are never auto-enabled')
  assert.equal(state.presets.every((row) => row.enabled === false), true)
  assert.equal(fs.existsSync(stateFileOf(world)), false, 'config mode never creates the legacy state file')
  assert.equal(fs.existsSync(configFileOf(world, 'one')), false, 'default value is not written as a config change')
  assert.equal(fs.existsSync(ledgerFileOf(world, 'one')), true, 'the one-shot import still records its ledger')
  assert.deepEqual(boot.store.read(FEATURE_ID).stored, {})
})

test('A08: missing ids are skipped, kept in the record, and replayed once their preset comes back', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['ghost', 'alpha']))

  const boot = bootProfile(world, 'one')
  await settle(boot)
  const report = boot.handle.describe().restore
  assert.deepEqual(report.restored, ['alpha'], 'the existing preset is still restored')
  assert.equal(report.failed.some((row) => row.id === 'ghost'), true, 'the missing id is reported, not fatal')
  assert.deepEqual(declaredIds(boot), ['alpha'])
  const state = await readState(boot)
  assert.deepEqual(state.enabled.slice().sort(), ['alpha', 'ghost'], 'the recorded intent is preserved')
  const ghostRow = state.presets.find((row) => row.id === 'ghost')
  assert.ok(ghostRow)
  assert.equal(ghostRow.status, 'missing')
  assert.equal(ghostRow.statusDetail.includes('state.json'), false, 'a config-center set is not described as state.json')
  assert.deepEqual(boot.store.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'ghost'])

  // The directory comes back: the next replay restores by the record.
  writePreset(world, 'ghost')
  const again = bootProfile(world, 'one')
  await settle(again)
  const reportAgain = again.handle.describe().restore
  assert.deepEqual(reportAgain.failed, [])
  assert.deepEqual(reportAgain.restored.slice().sort(), ['alpha', 'ghost'])
  assert.deepEqual(declaredIds(again), ['alpha', 'ghost'])
  assert.deepEqual(again.store.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'ghost'])

  // Replaying again is idempotent.
  const third = bootProfile(world, 'one')
  await settle(third)
  assert.deepEqual(declaredIds(third), ['alpha', 'ghost'])
  assert.equal(third.registry.declared.length, 2, 'no id is declared twice')
})

test('A08: damaged legacy state.json → empty set, visible error, file untouched, writes refused', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  const broken = '{"version":1,"enabled":["alpha"'
  writeLegacyState(world, broken)
  const before = digestTree(world.home)

  const boot = bootProfile(world, 'one')
  await settle(boot)
  const state = await readState(boot)
  assert.equal(state.ok, true, 'the panel can still open')
  assert.deepEqual(state.enabled, [], 'an unparseable enabled set starts empty')
  assert.equal(Array.isArray(state.errors) && state.errors.length > 0, true, 'the panel is given an error to show')
  assert.equal(state.errors.join(' ').includes('损坏'), true)
  assert.deepEqual(declaredIds(boot), [])
  assert.equal(fs.existsSync(configFileOf(world, 'one')), false, 'nothing was written into a fresh config center')
  assert.equal(fs.existsSync(ledgerFileOf(world, 'one')), false, 'no import receipt was recorded from a damaged file')
  assert.equal(boot.handle.describe().errors.length > 0, true)

  const refused = await boot.post('set-enabled', { id: 'alpha', enabled: true })
  assert.equal(refused.status, 400)
  assert.equal(refused.json.ok, false)
  assert.equal(typeof refused.json.error, 'string')
  assert.equal(refused.json.error.length > 0, true)
  assert.deepEqual(declaredIds(boot), [], 'a refused write declares nothing')
  assert.equal(fs.existsSync(configFileOf(world, 'one')), false)
  assert.equal(fs.existsSync(ledgerFileOf(world, 'one')), false)
  assert.deepEqual(digestTree(world.home), before, 'damaged state.json is never overwritten')

  // Restart: still empty, still the same broken bytes.
  const again = bootProfile(world, 'one')
  await settle(again)
  assert.deepEqual((await readState(again)).enabled, [])
  assert.deepEqual(digestTree(world.home), before)
})

test('A08: damaged legacy state.json with a wrong shape is treated as unreadable too', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  const broken = JSON.stringify({ version: 1, enabled: 'alpha' })
  writeLegacyState(world, broken)

  const boot = bootProfile(world, 'one')
  await settle(boot)
  const state = await readState(boot)
  assert.equal(state.ok, true)
  assert.deepEqual(state.enabled, [])
  assert.equal(state.errors.length > 0, true)
  const refused = await boot.post('set-enabled', { id: 'alpha', enabled: true })
  assert.equal(refused.status, 400)
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), broken)
  assert.equal(fs.existsSync(configFileOf(world, 'one')), false)
})

test('A08: damaged profile config → empty set, visible error, corrupt file untouched, writes refused', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))

  const healthy = bootProfile(world, 'one')
  await settle(healthy)
  assert.deepEqual((await readState(healthy)).enabled, ['alpha'])

  const broken = '{"schemaVersion":1,"settings":'
  fs.writeFileSync(configFileOf(world, 'one'), broken, 'utf8')
  const before = digestTree(world.home)

  // Fresh store instance => fresh cache => reads what is on disk.
  const boot = bootProfile(world, 'one')
  await settle(boot)
  const state = await readState(boot)
  assert.equal(state.ok, true, 'the panel can still open')
  assert.deepEqual(state.enabled, [], 'a corrupt config starts empty (no fallback import from legacy)')
  assert.equal(Array.isArray(state.errors) && state.errors.length > 0, true)
  assert.deepEqual(declaredIds(boot), [])
  assert.equal(boot.handle.describe().errors.length > 0, true)

  const refused = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(refused.status, 400)
  assert.equal(refused.json.ok, false)
  assert.equal(refused.json.error.length > 0, true)
  assert.deepEqual(declaredIds(boot), [])
  assert.equal(fs.readFileSync(configFileOf(world, 'one'), 'utf8'), broken, 'the corrupt config file is not overwritten')
  assert.deepEqual(digestTree(world.home), before, 'legacy state and libraries untouched')
})

test('A08: a failing config write rolls the declaration back and leaves the stored set unchanged', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))

  const real = createConfigStore({ profileDir: world.profiles.one })
  const before = real.importOnce(FEATURE_ID, { enabledIds: ['alpha'] }, { expectedRevision: real.read(FEATURE_ID).revision, source: 'test-seed' })
  await before
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds, ['alpha'])

  // Fault injection on top of the real store: update always fails.
  const facade = {
    read: (...args) => real.read(...args),
    importOnce: (...args) => real.importOnce(...args),
    update: async () => { throw new Error('disk full') },
  }
  const boot = bootProfile(world, 'one', { store: facade })
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha'])

  const refused = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(refused.status, 400)
  assert.equal(refused.json.ok, false)
  assert.match(refused.json.error, /disk full/)
  assert.deepEqual(declaredIds(boot), ['alpha'], 'the beta declaration is rolled back')
  assert.deepEqual(refused.json.state.enabled, ['alpha'])
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds, ['alpha'], 'stored set unchanged')
  assert.equal(fs.existsSync(stateFileOf(world)) && fs.readFileSync(stateFileOf(world), 'utf8') === legacyStateText(['alpha']), true)
})

test('A08: removing an enabled preset updates this profile config and never the legacy state', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))
  const legacyBytes = fs.readFileSync(stateFileOf(world), 'utf8')

  const boot = bootProfile(world, 'one')
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])

  const removed = await boot.post('remove', { id: 'alpha', confirm: true })
  assert.equal(removed.status, 200)
  assert.equal(removed.json.ok, true)
  assert.deepEqual(boot.store.read(FEATURE_ID).stored.enabledIds, ['beta'])
  assert.deepEqual(declaredIds(boot), ['beta'])
  assert.equal(fs.existsSync(path.join(world.home, 'agent-presets', 'alpha')), false, 'the directory was removed as asked')
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes, 'legacy state.json unchanged')

  const again = bootProfile(world, 'one')
  await settle(again)
  assert.deepEqual(declaredIds(again), ['beta'])
})

// --- rework: freeze-before-act, rollback in both directions, missing revision ---

function facadeOf(real, overrides = {}) {
  return {
    read: (...args) => real.read(...args),
    importOnce: (...args) => real.importOnce(...args),
    update: (...args) => real.update(...args),
    reload: (...args) => real.reload(...args),
    ...overrides,
  }
}

test('A08 concurrency: a set committed during runtime enable is not overwritten — conflict, declaration rolled back', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writePreset(world, 'gamma')
  writeLegacyState(world, legacyStateText(['alpha']))
  const legacyBytes = fs.readFileSync(stateFileOf(world), 'utf8')
  const real = createConfigStore({ profileDir: world.profiles.one })
  let concurrentWrites = 0
  // The "other writer" commits straight to the real store while runtime.enable is in flight.
  const registry = asyncRegistry({
    async onRegister(definition) {
      if (definition.id !== 'beta') return
      const snapshot = real.read(FEATURE_ID)
      concurrentWrites += 1
      await real.update(FEATURE_ID, { enabledIds: ['alpha', 'gamma'] }, { expectedRevision: snapshot.revision })
    },
  })
  const boot = bootProfile(world, 'one', { store: real, registry })
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha'])
  assert.equal(concurrentWrites, 0)

  const refused = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(concurrentWrites, 1, 'the concurrent writer really committed during the runtime call')
  assert.equal(refused.status, 400)
  assert.equal(refused.json.ok, false)
  assert.match(refused.json.error, /修改|冲突/)
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds, ['alpha', 'gamma'], 'the other writer\'s value wins; the stale attempt did not overwrite it')
  assert.deepEqual(declaredIds(boot), ['alpha'], 'beta was declared, then disposed by the rollback')
  assert.deepEqual(boot.handle.describe().handles, ['alpha'])
  assert.equal(refused.json.runtimeRolledBack, true)
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes)
})

test('A08 concurrency: a set committed during runtime disable is not overwritten — conflict, declaration restored', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))
  const real = createConfigStore({ profileDir: world.profiles.one })
  let concurrentWrites = 0
  const registry = asyncRegistry({
    async onDispose(definition) {
      if (definition.id !== 'beta' || concurrentWrites > 0) return
      const snapshot = real.read(FEATURE_ID)
      concurrentWrites += 1
      await real.update(FEATURE_ID, { enabledIds: ['alpha'] }, { expectedRevision: snapshot.revision })
    },
  })
  const boot = bootProfile(world, 'one', { store: real, registry })
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])

  const refused = await boot.post('set-enabled', { id: 'beta', enabled: false })
  assert.equal(concurrentWrites, 1, 'the concurrent writer really committed during the runtime call')
  assert.equal(refused.status, 400)
  assert.equal(refused.json.ok, false)
  assert.match(refused.json.error, /修改|冲突/)
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds, ['alpha'], 'the other writer\'s value is kept')
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'beta was re-declared by the rollback')
  assert.deepEqual(boot.handle.describe().handles.slice().sort(), ['alpha', 'beta'])
  assert.equal(refused.json.runtimeRolledBack, true)
})

test('A08 rollback: a failed write while disabling re-declares the preset; config, libraries and assets intact', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))
  const real = createConfigStore({ profileDir: world.profiles.one })
  const facade = facadeOf(real, { update: async () => { throw new Error('disk full') } })
  const boot = bootProfile(world, 'one', { store: facade })
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])
  const before = digestTree(world.home)
  const configBefore = fs.readFileSync(configFileOf(world, 'one'), 'utf8')

  const refused = await boot.post('set-enabled', { id: 'beta', enabled: false })
  assert.equal(refused.status, 400)
  assert.equal(refused.json.ok, false)
  assert.match(refused.json.error, /disk full/)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'beta is declared again after the failed disable')
  assert.deepEqual(boot.handle.describe().handles.slice().sort(), ['alpha', 'beta'])
  assert.equal(refused.json.runtimeRolledBack, true)
  assert.deepEqual(refused.json.state.enabled.slice().sort(), ['alpha', 'beta'])
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'beta'])
  assert.equal(fs.readFileSync(configFileOf(world, 'one'), 'utf8'), configBefore)
  assert.deepEqual(digestTree(world.home), before)
})

test('A08 concurrency: a missing revision refuses before any runtime side effect and never reuses an older revision', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writePreset(world, 'gamma')
  writeLegacyState(world, legacyStateText(['alpha']))
  const real = createConfigStore({ profileDir: world.profiles.one })
  let hideRevision = false
  let updateCalls = 0
  const facade = facadeOf(real, {
    read: (...args) => {
      const snapshot = real.read(...args)
      return hideRevision ? { ...snapshot, revision: null } : snapshot
    },
    update: async (...args) => { updateCalls += 1; return real.update(...args) },
  })
  const boot = bootProfile(world, 'one', { store: facade })
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha'])

  const enabled = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(enabled.status, 200)
  assert.equal(updateCalls, 1)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])

  // The store loses its revision: the old one must NOT be reused.
  hideRevision = true

  const refused = await boot.post('set-enabled', { id: 'gamma', enabled: true })
  assert.equal(refused.status, 400)
  assert.equal(refused.json.ok, false)
  assert.match(refused.json.error, /revision/)
  assert.equal(updateCalls, 1, 'no write was attempted with an old revision')
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'gamma was never declared')
  assert.deepEqual(boot.handle.describe().handles.slice().sort(), ['alpha', 'beta'])
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'beta'])

  const removeRefused = await boot.post('remove', { id: 'alpha', confirm: true })
  assert.equal(removeRefused.status, 400)
  assert.equal(removeRefused.json.ok, false)
  assert.match(removeRefused.json.error, /revision/)
  assert.equal(updateCalls, 1)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'nothing was undeclared')
  assert.equal(fs.existsSync(path.join(world.home, 'agent-presets', 'alpha')), true, 'no asset was deleted')
})

test('A08: a store that never exposes a revision refuses restore and every write without touching the runtime', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))
  const real = createConfigStore({ profileDir: world.profiles.one })
  // The profile config already holds a set, but the store read never carries a revision.
  await real.importOnce(FEATURE_ID, { enabledIds: ['alpha'] }, { expectedRevision: real.read(FEATURE_ID).revision, source: 'test-seed' })
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds, ['alpha'])
  let updateCalls = 0
  const facade = facadeOf(real, {
    read: (...args) => ({ ...real.read(...args), revision: null }),
    update: async (...args) => { updateCalls += 1; return real.update(...args) },
  })
  const boot = bootProfile(world, 'one', { store: facade })
  await settle(boot)
  const description = boot.handle.describe()
  assert.deepEqual(description.handles, [])
  assert.equal(description.restore.failed.some((row) => row.id === 'alpha'), true, 'restore reports the refusal')
  const state = await readState(boot)
  assert.deepEqual(state.enabled, ['alpha'], 'the recorded intent is shown as-is')
  assert.deepEqual(state.presets.find((row) => row.id === 'alpha').enabled, true)

  const enabled = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(enabled.status, 400)
  assert.match(enabled.json.error, /revision/)
  assert.equal(updateCalls, 0)
  assert.deepEqual(declaredIds(boot), [])
  assert.equal(boot.handle.describe().handles.length, 0)

  const removed = await boot.post('remove', { id: 'alpha', confirm: true })
  assert.equal(removed.status, 400)
  assert.match(removed.json.error, /revision/)
  assert.equal(updateCalls, 0)
  assert.equal(fs.existsSync(path.join(world.home, 'agent-presets', 'alpha')), true, 'asset kept')
})

test('A08 concurrency: a conflicting remove rolls the declaration back and never deletes the preset directory', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writePreset(world, 'gamma')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))
  const legacyBytes = fs.readFileSync(stateFileOf(world), 'utf8')
  const real = createConfigStore({ profileDir: world.profiles.one })
  let concurrentWrites = 0
  const registry = asyncRegistry({
    async onDispose(definition) {
      if (definition.id !== 'alpha' || concurrentWrites > 0) return
      const snapshot = real.read(FEATURE_ID)
      concurrentWrites += 1
      await real.update(FEATURE_ID, { enabledIds: ['alpha', 'beta', 'gamma'] }, { expectedRevision: snapshot.revision })
    },
  })
  const boot = bootProfile(world, 'one', { store: real, registry })
  await settle(boot)
  const before = digestTree(world.home)

  const removed = await boot.post('remove', { id: 'alpha', confirm: true })
  assert.equal(concurrentWrites, 1, 'the concurrent writer really committed during the runtime call')
  assert.equal(removed.status, 400)
  assert.equal(removed.json.ok, false)
  assert.match(removed.json.error, /更新启用状态失败|修改|冲突/)
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'beta', 'gamma'], 'the other writer\'s set is kept')
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'alpha was re-declared by the rollback')
  assert.deepEqual(boot.handle.describe().handles.slice().sort(), ['alpha', 'beta'])
  assert.equal(removed.json.runtimeRolledBack, true)
  assert.equal(fs.existsSync(path.join(world.home, 'agent-presets', 'alpha')), true, 'asset directory kept on conflict')
  assert.deepEqual(digestTree(world.home), before, 'preset libraries and legacy state byte-identical')
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes)
})
