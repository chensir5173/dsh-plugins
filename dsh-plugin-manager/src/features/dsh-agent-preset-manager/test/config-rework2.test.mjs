// dsh-agent-preset-manager — rework 2: failure/concurrency boundaries of the
// profile config-center enabled set (verify3 P5 / P4 / P6 / P0 / P7).
//
// P5  an async disposer that rejects must not lose the handle before it really
//     succeeded: retry must undeclare for real, never report a ghost success.
// P4  a failed directory removal in config mode is never reported as success:
//     the config write is rolled back by the revision OUR write produced, the
//     runtime declaration is restored, the anomaly is reported and no asset is
//     deleted; a concurrent write is never overwritten. Legacy (no host) keeps
//     its old ok+warning contract (covered by bundle.test.mjs).
// P6  remove / set-enabled on the same preset while a write for it is in flight
//     is refused as busy immediately (no waiting, no deadlock, no ghost).
// P0  two instances of the same profile racing the one-shot first-boot import:
//     the loser of the revision race adopts the committed value (read back from
//     disk), never overwrites it.
// P7  runtime damage (externally edited config file) is reported on read as an
//     empty set + visible error + read-only storage; writes are refused before
//     any runtime side effect and the damaged bytes are untouched.
//
// Isolation: self re-exec in a private sandbox with all six runtime dirs
// (HOME/USERPROFILE/DSH_HOME/TMP/TEMP/TMPDIR) inside one throwaway directory.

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

const PRESET_METADATA = 'name: 示例预设\\ndescription: 测试用\\norder: 30\\n'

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

function useHome(t, home) {
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  t.after(() => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
  })
}

function presetDirOf(world, id, { legacy = false } = {}) {
  return path.join(world.home, legacy ? '.agent-presets' : 'agent-presets', id)
}

function writePreset(world, id, { legacy = false } = {}) {
  const dir = presetDirOf(world, id, { legacy })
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

const stateFileOf = (world) => path.join(world.home, ...STATE_REL)
const configFileOf = (world, name) => path.join(world.profiles[name], ...CONFIG_REL)
const ledgerFileOf = (world, name) => path.join(world.profiles[name], ...LEDGER_REL)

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

/**
 * Probe-like registry: a disposer awaits the onDispose hook BEFORE removing the
 * declaration, exactly like a real async host unregistration that may reject —
 * so a rejected disposer leaves the declaration present (the P5 situation).
 */
function makeRegistry(hooks = {}) {
  return {
    declared: [],
    async register(definition) {
      this.declared.push(definition)
      await Promise.resolve()
      if (typeof hooks.onRegister === 'function') await hooks.onRegister(definition, this)
      return async () => {
        if (typeof hooks.onDispose === 'function') await hooks.onDispose(definition, this)
        const index = this.declared.findIndex((row) => row.id === definition.id)
        if (index >= 0) this.declared.splice(index, 1)
      }
    },
  }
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

async function waitUntil(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (predicate()) return true
    if (Date.now() > deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function bootProfile(world, name, { store: storeOverride, registry: registryOverride } = {}) {
  const profileDir = world.profiles[name]
  const store = storeOverride || createConfigStore({ profileDir })
  const registry = registryOverride || makeRegistry()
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

async function settle(boot) {
  assert.equal(await waitUntil(() => boot.handle.describe().restorePending === false), true, 'boot replay settles')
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
const handleIds = (boot) => boot.handle.describe().handles.slice().sort()
const storedIds = (boot) => (boot.store.read(FEATURE_ID).stored.enabledIds || []).slice().sort()

/** Temporarily make fs.rmSync fail for exactly one preset directory. */
function failRemovalOf(targetDir, message, code = 'EPERM') {
  const original = fs.rmSync
  const normalized = targetDir.replace(/\\/g, '/')
  fs.rmSync = function patched(target, options) {
    if (String(target).replace(/\\/g, '/') === normalized) {
      const error = new Error(message)
      error.code = code
      throw error
    }
    return original.call(fs, target, options)
  }
  return () => { fs.rmSync = original }
}

// --- P5: async disposer failure keeps the handle ------------------------------

test('A08 rework P5: a rejected async disposer keeps the handle — retry undeclares for real, no ghost declaration', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))

  let failing = true
  const registry = makeRegistry({
    async onDispose(definition) {
      if (definition.id === 'beta' && failing) throw new Error('boom: async dispose failed (simulated)')
    },
  })
  const boot = bootProfile(world, 'one', { registry })
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])
  assert.deepEqual(handleIds(boot), ['alpha', 'beta'])

  // 1) the disposer rejects: 400, and the handle must NOT have been dropped
  const failed = await boot.post('set-enabled', { id: 'beta', enabled: false })
  assert.equal(failed.status, 400)
  assert.equal(failed.json.ok, false)
  assert.match(failed.json.error, /boom/)
  assert.deepEqual(handleIds(boot), ['alpha', 'beta'], 'handle stays while the declaration is still held')
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'declaration is still registered on the host')
  assert.deepEqual(storedIds(boot), ['alpha', 'beta'], 'config unchanged after the failed disable')

  // 2) the fault clears: retry really awaits the disposer and removes the declaration
  failing = false
  const retried = await boot.post('set-enabled', { id: 'beta', enabled: false })
  assert.equal(retried.status, 200)
  assert.equal(retried.json.ok, true)
  assert.deepEqual(declaredIds(boot), ['alpha'])
  assert.deepEqual(handleIds(boot), ['alpha'])
  assert.deepEqual(storedIds(boot), ['alpha'])
  assert.deepEqual((await readState(boot)).enabled, ['alpha'])
  assert.deepEqual(boot.handle.describe().restore.failed, [])

  // 3) restart: the old ghost (a declaration nobody holds) cannot come back
  const again = bootProfile(world, 'one')
  await settle(again)
  assert.deepEqual(declaredIds(again), ['alpha'])
  assert.deepEqual(handleIds(again), ['alpha'])
  assert.deepEqual((await readState(again)).enabled, ['alpha'])
  assert.equal(fs.existsSync(presetDirOf(world, 'beta')), true)

  // 4) a persistently rejecting disposer: both disable and remove refuse, keep
  //    declaration, handle, config and the directory.
  const enabledAgain = await again.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(enabledAgain.status, 200)
  const legacyBytes = fs.readFileSync(stateFileOf(world), 'utf8')

  let always = true
  const stubborn = makeRegistry({
    async onDispose(definition) {
      if (definition.id === 'beta' && always) throw new Error('boom: async dispose failed (simulated)')
    },
  })
  const third = bootProfile(world, 'one', { registry: stubborn })
  await settle(third)
  assert.deepEqual(declaredIds(third), ['alpha', 'beta'])
  const off = await third.post('set-enabled', { id: 'beta', enabled: false })
  assert.equal(off.status, 400)
  assert.equal(off.json.ok, false)
  assert.match(off.json.error, /boom/)
  assert.deepEqual(handleIds(third), ['alpha', 'beta'])
  assert.deepEqual(declaredIds(third), ['alpha', 'beta'])
  assert.deepEqual(storedIds(third), ['alpha', 'beta'])

  const removed = await third.post('remove', { id: 'beta', confirm: true })
  assert.equal(removed.status, 400)
  assert.equal(removed.json.ok, false)
  assert.match(removed.json.error, /撤除声明失败|boom/)
  assert.equal(fs.existsSync(presetDirOf(world, 'beta')), true, 'asset kept when the declaration cannot be removed')
  assert.deepEqual(handleIds(third), ['alpha', 'beta'])
  assert.deepEqual(declaredIds(third), ['alpha', 'beta'])
  assert.deepEqual(storedIds(third), ['alpha', 'beta'])
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes)
  assert.equal(fs.existsSync(configFileOf(world, 'one')), true)
  assert.equal(always, true)
})

// --- P4: failed directory removal is never reported as success ----------------

test('A08 rework P4: failed directory removal reports failure, rolls config back by the written revision and restores the declaration', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))

  const boot = bootProfile(world, 'one')
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])

  const legacyBytes = fs.readFileSync(stateFileOf(world), 'utf8')
  const before = digestTree(world.home)
  const betaDir = presetDirOf(world, 'beta')

  const restore = failRemovalOf(betaDir, 'EPERM: operation not permitted, rmdir (simulated)')
  let res
  try {
    res = await boot.post('remove', { id: 'beta', confirm: true })
  } finally {
    restore()
  }

  assert.equal(res.status, 400)
  assert.equal(res.json.ok, false, 'a failed removal is never reported as success')
  assert.notEqual(res.json.dirRemoved, true)
  assert.match(res.json.error, /删除预设目录失败|EPERM/)
  assert.match(res.json.error, /EPERM/)
  assert.equal(fs.existsSync(betaDir), true, 'asset is not deleted')
  assert.deepEqual(digestTree(world.home), before, 'no shared asset or legacy state changed')

  // config rolled back, runtime restored, consistent state reported
  assert.equal(res.json.configRolledBack, true)
  assert.equal(res.json.runtimeRolledBack, true)
  assert.deepEqual(storedIds(boot), ['alpha', 'beta'], 'config center holds the pre-remove set again')
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'declaration restored')
  assert.deepEqual(handleIds(boot), ['alpha', 'beta'])
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes, 'legacy state untouched')
  const st = await readState(boot)
  assert.deepEqual(st.enabled.slice().sort(), ['alpha', 'beta'])
  assert.deepEqual(st.errors ?? [], [])
  assert.equal(st.storage.writable, true)
  assert.notEqual(st.presets.find((row) => row.id === 'beta').status, 'missing')

  // healthy again: the same request now succeeds for real
  const retry = await boot.post('remove', { id: 'beta', confirm: true })
  assert.equal(retry.status, 200)
  assert.equal(retry.json.ok, true)
  assert.equal(retry.json.dirRemoved, true)
  assert.equal(fs.existsSync(betaDir), false)
  assert.deepEqual(storedIds(boot), ['alpha'])
  assert.deepEqual(declaredIds(boot), ['alpha'])
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes)

  // restart: beta is gone and never resurrected
  const again = bootProfile(world, 'one')
  await settle(again)
  assert.deepEqual(declaredIds(again), ['alpha'])
  assert.deepEqual((await readState(again)).enabled, ['alpha'])
})

test('A08 rework P4 concurrency: config rollback is conditional on the revision our write produced — a concurrent change is preserved and the anomaly reported', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writePreset(world, 'gamma')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))

  const real = createConfigStore({ profileDir: world.profiles.one })
  let updates = 0
  const facade = {
    read: (...args) => real.read(...args),
    reload: (...args) => real.reload(...args),
    importOnce: (...args) => real.importOnce(...args),
    async update(id, patch, options) {
      updates += 1
      const attempt = updates
      const result = await real.update(id, patch, options)
      if (attempt === 1) {
        // Another writer commits right after OUR write (the removal of beta):
        // the disk revision moves on and the set becomes ['alpha', 'gamma'].
        const other = createConfigStore({ profileDir: world.profiles.one })
        const current = other.read(FEATURE_ID)
        await other.update(FEATURE_ID, { enabledIds: ['alpha', 'gamma'] }, { expectedRevision: current.revision })
      }
      return result
    },
  }
  const boot = bootProfile(world, 'one', { store: facade })
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])
  assert.equal(updates, 0, 'boot replay only reads')

  const legacyBytes = fs.readFileSync(stateFileOf(world), 'utf8')
  const before = digestTree(world.home)
  const betaDir = presetDirOf(world, 'beta')

  const restore = failRemovalOf(betaDir, 'EPERM: operation not permitted, rmdir (simulated)')
  let res
  try {
    res = await boot.post('remove', { id: 'beta', confirm: true })
  } finally {
    restore()
  }

  assert.equal(res.status, 400)
  assert.equal(res.json.ok, false)
  assert.notEqual(res.json.dirRemoved, true)
  assert.match(res.json.error, /删除预设目录失败/)
  // our write + the conflicted rollback attempt only; nothing else was written
  assert.equal(updates, 2)
  assert.equal(res.json.configRolledBack, false, 'rollback stepped aside instead of overwriting')
  assert.match(String(res.json.configRollbackError), /修改|冲突|stale|revision/i)
  assert.equal(res.json.runtimeRolledBack, true, 'declaration still restored')
  assert.deepEqual(real.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'gamma'], 'the concurrent value is preserved')
  assert.equal(fs.existsSync(betaDir), true, 'asset kept')
  assert.deepEqual(digestTree(world.home), before, 'shared assets and legacy state untouched')
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'], 'runtime declaration restored')
  assert.deepEqual(handleIds(boot), ['alpha', 'beta'])
  // the panel now reports the store truth (the concurrent writer's set), not a stale cache
  const st = await readState(boot)
  assert.deepEqual(st.enabled.slice().sort(), ['alpha', 'gamma'])
  assert.deepEqual(st.errors ?? [], [])
})

// --- P6: in-flight write for the same preset refuses concurrent mutation ------

test('A08 rework P6: removing a preset while its enable is still awaiting the registry is refused as busy — no deadlock, no ghost', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))

  let duringRegister = null
  const self = {}
  const registry = makeRegistry({
    async onRegister(definition) {
      if (definition.id !== 'beta') return
      // Same-profile concurrent writer while enable( beta ) is in flight.
      duringRegister = await self.boot.post('remove', { id: 'beta', confirm: true })
    },
  })
  const boot = bootProfile(world, 'one', { registry })
  self.boot = boot
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha'])

  const betaDir = presetDirOf(world, 'beta')
  const enabled = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(enabled.status, 200)
  assert.equal(enabled.json.ok, true)

  assert.ok(duringRegister, 'the concurrent remove answered')
  assert.equal(duringRegister.status, 400)
  assert.equal(duringRegister.json.ok, false)
  assert.equal(duringRegister.json.busy, true)
  assert.match(duringRegister.json.error, /正在|稍后|并发/)

  // the refused remove changed nothing: asset, config and runtime are consistent
  assert.equal(fs.existsSync(betaDir), true, 'beta directory not deleted')
  assert.deepEqual(storedIds(boot), ['alpha', 'beta'])
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])
  assert.deepEqual(handleIds(boot), ['alpha', 'beta'])
  const st = await readState(boot)
  assert.deepEqual(st.enabled.slice().sort(), ['alpha', 'beta'])
  assert.notEqual(st.presets.find((row) => row.id === 'beta').status, 'missing')
  assert.equal(st.presets.find((row) => row.id === 'beta').enabled, true)

  // restart: both presets really exist and are restored — beta is not a ghost
  const again = bootProfile(world, 'one')
  await settle(again)
  assert.deepEqual(declaredIds(again), ['alpha', 'beta'])
  const stAgain = await readState(again)
  assert.deepEqual(stAgain.enabled.slice().sort(), ['alpha', 'beta'])
  assert.notEqual(stAgain.presets.find((row) => row.id === 'beta').status, 'missing')
})

test('A08 rework P6: enabling a preset while its remove is awaiting the disposer is refused as busy — no deadlock, no ghost', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha', 'beta']))

  let duringDispose = null
  const self = {}
  const registry = makeRegistry({
    async onDispose(definition) {
      if (definition.id !== 'beta') return
      duringDispose = await self.boot.post('set-enabled', { id: 'beta', enabled: true })
    },
  })
  const boot = bootProfile(world, 'one', { registry })
  self.boot = boot
  await settle(boot)
  assert.deepEqual(declaredIds(boot), ['alpha', 'beta'])

  const betaDir = presetDirOf(world, 'beta')
  const removed = await boot.post('remove', { id: 'beta', confirm: true })
  assert.equal(removed.status, 200)
  assert.equal(removed.json.ok, true)
  assert.equal(removed.json.dirRemoved, true)
  assert.ok(duringDispose, 'the concurrent enable answered')
  assert.equal(duringDispose.status, 400)
  assert.equal(duringDispose.json.ok, false)
  assert.equal(duringDispose.json.busy, true)
  assert.match(duringDispose.json.error, /正在|稍后|并发/)

  // remove completed consistently: beta stays removed, nothing half-enabled
  assert.equal(fs.existsSync(betaDir), false)
  assert.deepEqual(storedIds(boot), ['alpha'])
  assert.deepEqual(declaredIds(boot), ['alpha'])
  assert.deepEqual(handleIds(boot), ['alpha'])
  assert.deepEqual((await readState(boot)).enabled, ['alpha'])
  const again = bootProfile(world, 'one')
  await settle(again)
  assert.deepEqual(declaredIds(again), ['alpha'])
  assert.deepEqual((await readState(again)).enabled, ['alpha'])
})

// --- P0: first-boot import race adopts the committed value ---------------------

test('A08 rework P0: an instance losing the first-boot import revision race adopts the committed value read back from disk — it never overwrites it', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'gamma')
  writeLegacyState(world, legacyStateText(['alpha']))
  const legacyBytes = fs.readFileSync(stateFileOf(world), 'utf8')

  const realB = createConfigStore({ profileDir: world.profiles.one })
  let raced = false
  const facadeB = {
    read: (...args) => realB.read(...args),
    reload: (...args) => realB.reload(...args),
    update: (...args) => realB.update(...args),
    async importOnce(id, values, options) {
      if (!raced) {
        raced = true
        // Another instance of the same profile wins the one-shot import while
        // this instance is in the middle of its own import call (its cached
        // revision is now stale), and the winner's set is already newer than
        // the legacy shared state.
        const winner = createConfigStore({ profileDir: world.profiles.one })
        const w0 = winner.read(FEATURE_ID)
        await winner.importOnce(FEATURE_ID, values, { expectedRevision: w0.revision, source: options.source })
        const w1 = winner.read(FEATURE_ID)
        await winner.update(FEATURE_ID, { enabledIds: ['alpha', 'gamma'] }, { expectedRevision: w1.revision })
      }
      // real revision-conflict: stale expectedRevision refused by the real store
      return realB.importOnce(id, values, options)
    },
  }

  const bootB = bootProfile(world, 'one', { store: facadeB })
  await settle(bootB)
  assert.equal(raced, true, 'the stale import really ran and was refused by the real store')
  const st = await readState(bootB)
  assert.equal(st.ok, true)
  assert.deepEqual(st.enabled.slice().sort(), ['alpha', 'gamma'], 'adopted the committed value, not the legacy set')
  assert.deepEqual(st.errors ?? [], [], 'no migration error after adopting')
  assert.equal(st.storage.writable, true)
  assert.equal(st.storage.imported, true)
  assert.deepEqual(storedIds(bootB).slice().sort(), ['alpha', 'gamma'], 'config on disk was not overwritten')
  assert.deepEqual(realB.read(FEATURE_ID).stored.enabledIds.slice().sort(), ['alpha', 'gamma'])
  assert.deepEqual(declaredIds(bootB), ['alpha', 'gamma'], 'the adopted set is replayed on the registry')
  assert.equal(fs.readFileSync(stateFileOf(world), 'utf8'), legacyBytes, 'legacy state untouched')
})

test('A08 rework P0 concurrency: two independent instances booting the same profile at once both end up with the imported set and no error', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writeLegacyState(world, legacyStateText(['alpha']))

  const c = bootProfile(world, 'one')
  const d = bootProfile(world, 'one')
  await Promise.all([settle(c), settle(d)])

  for (const [label, boot] of [['first', c], ['second', d]]) {
    const st = await readState(boot)
    assert.equal(st.ok, true, label + ': state ok')
    assert.deepEqual(st.enabled, ['alpha'], label + ': enabled set')
    assert.deepEqual(st.errors ?? [], [], label + ': no error')
    assert.equal(st.storage.writable, true, label + ': writable')
    assert.deepEqual(declaredIds(boot), ['alpha'], label + ': declared on host')
  }
  assert.deepEqual(createConfigStore({ profileDir: world.profiles.one }).read(FEATURE_ID).stored.enabledIds, ['alpha'])
})

// --- P7: runtime corruption is reported on read and blocks writes -------------

test('A08 rework P7: externally corrupted config is reported on the next read (empty set, error, read-only) and every write is refused before touching runtime or disk', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))

  const boot = bootProfile(world, 'one')
  await settle(boot)
  let st = await readState(boot)
  assert.deepEqual(st.enabled, ['alpha'])
  assert.deepEqual(st.errors ?? [], [])
  assert.equal(st.storage.writable, true)
  assert.deepEqual(declaredIds(boot), ['alpha'])

  const cfgPath = configFileOf(world, 'one')
  fs.writeFileSync(cfgPath, '{ broken json !!', 'utf8')
  const badBytes = fs.readFileSync(cfgPath)

  // very next read notices the damage: no restart needed
  st = await readState(boot)
  assert.equal(st.ok, true)
  assert.deepEqual(st.enabled, [], 'damaged enabled set starts empty')
  assert.ok(Array.isArray(st.errors) && st.errors.length > 0, 'error is visible to the panel')
  assert.match(st.errors.join(' '), /损坏/)
  assert.equal(st.storage.writable, false)
  assert.ok(boot.handle.describe().errors.length > 0, 'describe() carries the error too')
  assert.deepEqual(declaredIds(boot), ['alpha'], 'reading never changes the runtime')
  assert.deepEqual(handleIds(boot), ['alpha'])

  // writes are refused BEFORE any runtime side effect
  const enabled = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(enabled.status, 400)
  assert.equal(enabled.json.ok, false)
  assert.match(enabled.json.error, /损坏|无法读取/)
  const disabled = await boot.post('set-enabled', { id: 'alpha', enabled: false })
  assert.equal(disabled.status, 400)
  assert.equal(disabled.json.ok, false)
  const removed = await boot.post('remove', { id: 'beta', confirm: true })
  assert.equal(removed.status, 400)
  assert.equal(removed.json.ok, false)
  assert.deepEqual(declaredIds(boot), ['alpha'], 'runtime untouched by refused writes')
  assert.deepEqual(handleIds(boot), ['alpha'])
  assert.equal(fs.existsSync(presetDirOf(world, 'beta')), true, 'asset untouched')
  assert.deepEqual(fs.readFileSync(cfgPath), badBytes, 'damaged bytes never overwritten')

  // a fresh boot reports the same and does not declare anything
  const again = bootProfile(world, 'one')
  await settle(again)
  const st2 = await readState(again)
  assert.deepEqual(st2.enabled, [])
  assert.match(st2.errors.join(' '), /损坏/)
  assert.equal(st2.storage.writable, false)
  assert.deepEqual(declaredIds(again), [])
  const en2 = await again.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(en2.status, 400)
  assert.equal(en2.json.ok, false)
  assert.deepEqual(declaredIds(again), [])
  assert.deepEqual(fs.readFileSync(cfgPath), badBytes)
})

test('A08 rework P7: runtime schema-invalid settings are detected by the fresh read, reported and never overwritten', async (t) => {
  const world = makeWorld(t)
  useHome(t, world.home)
  writePreset(world, 'alpha')
  writePreset(world, 'beta')
  writeLegacyState(world, legacyStateText(['alpha']))

  const boot = bootProfile(world, 'one')
  await settle(boot)
  assert.deepEqual((await readState(boot)).enabled, ['alpha'])

  const cfgPath = configFileOf(world, 'one')
  const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
  parsed.settings = { ...(parsed.settings || {}), enabledIds: ['alpha', 7] }
  fs.writeFileSync(cfgPath, JSON.stringify(parsed), 'utf8')
  const badBytes = fs.readFileSync(cfgPath)

  const st = await readState(boot)
  assert.equal(st.ok, true)
  assert.deepEqual(st.enabled, [])
  assert.ok(st.errors.length > 0)
  assert.equal(st.storage.writable, false)
  assert.deepEqual(declaredIds(boot), ['alpha'], 'reading does not touch the runtime')

  const enabled = await boot.post('set-enabled', { id: 'beta', enabled: true })
  assert.equal(enabled.status, 400)
  assert.equal(enabled.json.ok, false)
  assert.deepEqual(declaredIds(boot), ['alpha'])
  assert.deepEqual(handleIds(boot), ['alpha'])
  assert.equal(fs.existsSync(presetDirOf(world, 'beta')), true)
  assert.deepEqual(fs.readFileSync(cfgPath), badBytes, 'invalid settings never overwritten')
})
