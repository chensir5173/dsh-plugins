// dsh-plugin-manager: built-in feature registry (DSH 0.3.0-rc.2+).
//
// Every former sub-plugin now lives under ./features/<dir>/src and is mounted as
// an internal child plugin of the manager. There is ONE bundle, ONE loader row,
// ONE profile dependency: uninstalling the manager removes all feature code with
// it.
//
// A04: switches live in features.json v2 (version metadata + switches only);
// per-feature configuration lives in .plugin-manager/config/<id>.json and is
// read/written exclusively through config-store. Legacy v1 state and managed
// cordis.patch.yml rows are migrated once by config-migration.js.
import fs from 'node:fs'
import path from 'node:path'
import { createConfigStore } from './config-store.js'
import { atomicWriteFile, migrateLegacyFeatureState } from './config-migration.js'
import { deepEqual, isPlainObject } from './config-schema.js'

export const FEATURE_DEFS = [
  { id: 'agent-preset-manager', dir: 'dsh-agent-preset-manager', label: 'Agent 预设', description: '把本地目录里的 agent preset 在运行期声明进宿主注册表，可开关 / 新增 / 编辑 / 删除。' },
  { id: 'composer-history-recall', dir: 'dsh-composer-history-recall', label: '历史召回', description: '草稿首行按 ↑ / ↓ 召回本会话发过的消息（不自动发送）。' },
  { id: 'composer-provider-label', dir: 'dsh-composer-provider-label', label: '提供商标记', description: '输入框右侧显示实际提供方，并可切换提供方 / 模型 / 推理档。' },
  { id: 'esc-rewind', dir: 'dsh-esc-rewind', label: '回退重来', description: '停止本轮 / 回退到任意一轮重来，含子代理保护与会话清理。' },
  { id: 'model-alpha-sort', dir: 'dsh-model-alpha-sort', label: '模型排序', description: '按显示名重排模型目录，设置页 / composer / /model 同序。' },
  { id: 'notify-hub', dir: 'dsh-notify-hub', label: '通知中心', description: '一轮结束 / 等待批准 / 等待回答时投递到本机脚本或内置 SMTP 邮箱。' },
  { id: 'session-time-bucket', dir: 'dsh-session-time-bucket', label: '会话时间分组', description: '侧栏会话按今天 / 昨天 / 前 7 天 / 前 30 天 / 更早分组。' },
  { id: 'session-title-regenerate', dir: 'dsh-session-title-regenerate', label: '标题重生成', description: '用当前模型摘要会话并重新生成标题。' },
  { id: 'sidebar-footer-stack', dir: 'dsh-sidebar-footer-stack', label: '侧栏底栏竖排', description: '把侧栏左下角的多个插件入口改为竖向堆叠。' },
  { id: 'terminal-font', dir: 'dsh-terminal-font', label: '终端字体', description: '给侧边栏终端字体栈接入本机已安装的 Nerd Font。' },
]

const STATE_VERSION = 2
const MOUNT_TIMEOUT_MS = 15000
const state = {
  ctx: null,
  profileDir: null,
  patchFile: null,
  manifestFile: null,
  stateFile: null,
  diagFile: null,
  store: null,
  sensitive: {},
  migrationError: null,
  enabled: {},
  configs: {},
  fibers: new Map(),
  errors: {},
  loaded: false,
  queue: Promise.resolve(),
  lastError: null,
}
const defs = new Map(FEATURE_DEFS.map((d) => [d.id, d]))
const moduleCache = new Map()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const msg = (e) => (e && e.message) ? e.message : String(e)

function codedError(code, message, extra = {}) {
  const error = new Error(message)
  error.code = code
  for (const [k, v] of Object.entries(extra)) error[k] = v
  return error
}

function safeError(e, fallbackCode = 'settings-failed') {
  const out = {}
  const code = e && typeof e.code === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(e.code) ? e.code : fallbackCode
  out.code = code
  out.message = e && typeof e.message === 'string' ? e.message : 'feature settings operation failed'
  if (e && typeof e.currentRevision === 'string') out.currentRevision = e.currentRevision
  if (e && typeof e.field === 'string') out.field = e.field
  if (e && e.refreshRequired === true) out.refreshRequired = true
  if (e && e.revision !== undefined) out.revision = e.revision
  if (e && e.rollbackFailed === true) out.rollbackFailed = true
  return out
}

function migrationBlockedError() {
  return { code: 'migration-blocked', message: 'configuration migration is blocked; legacy files were left unchanged' }
}

// ---------------------------------------------------------------------------
// Sensitive handlers (notify-hub ships its own factory; tests may inject)
// ---------------------------------------------------------------------------

async function resolveSensitiveHandlers(config) {
  const map = {}
  try {
    const url = new URL('./features/dsh-notify-hub/src/sensitive.js', import.meta.url).href
    const mod = await import(url)
    if (mod && typeof mod.createNotifySensitiveHandler === 'function') {
      const handler = mod.createNotifySensitiveHandler()
      if (handler && typeof handler.isReference === 'function') map['notify-hub'] = handler
    }
  } catch {
    // Missing/unusable factory = capability absent; migration that needs it blocks.
  }
  if (config && isPlainObject(config.sensitive)) {
    for (const [id, handler] of Object.entries(config.sensitive)) {
      if (defs.has(id) && handler && typeof handler === 'object') map[id] = handler
    }
  }
  return map
}

// ---------------------------------------------------------------------------
// State persistence (v2)
// ---------------------------------------------------------------------------

function persistState() {
  const switches = {}
  for (const def of FEATURE_DEFS) switches[def.id] = state.enabled[def.id] === true
  const text = JSON.stringify({ version: STATE_VERSION, updatedAt: new Date().toISOString(), switches }, null, 2) + '\n'
  try {
    let st = null
    try { st = fs.lstatSync(state.stateFile) } catch (error) { if (!error || error.code !== 'ENOENT') throw error }
    if (st && (st.isSymbolicLink() || !st.isFile())) throw new Error('state path is not a regular file')
    fs.mkdirSync(path.dirname(state.stateFile), { recursive: true })
    atomicWriteFile(state.stateFile, text, fs)
    if (fs.readFileSync(state.stateFile, 'utf8') !== text) throw new Error('state read-back mismatch')
  } catch (error) {
    state.lastError = 'save state: ' + msg(error)
    throw codedError('state-save-failed', 'failed to save feature switches')
  }
}

function writeDiag(report) {
  try {
    fs.mkdirSync(path.dirname(state.stateFile), { recursive: true })
    fs.writeFileSync(state.diagFile, JSON.stringify({ at: new Date().toISOString(), ...report }, null, 2) + '\n')
  } catch { /* diagnostics are best-effort */ }
}

// ---------------------------------------------------------------------------
// Mount / unmount
// ---------------------------------------------------------------------------

async function loadFeatureModule(def) {
  if (moduleCache.has(def.id)) return moduleCache.get(def.id)
  const url = new URL('./features/' + def.dir + '/src/index.js', import.meta.url).href
  const mod = await import(url)
  moduleCache.set(def.id, mod)
  return mod
}

function normalizeConfig(mod, raw) {
  const cfg = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {}
  try {
    if (mod && typeof mod.Config === 'function') {
      const out = mod.Config(cfg)
      if (out && typeof out === 'object') return out
    }
  } catch { /* let the feature apply() report its own config error */ }
  return cfg
}

// Cordis 4.2.1 validates a plugin apply() return value as a lifecycle effect.
// Older feature applies sometimes returned an ordinary operation/diagnostic
// object (for example the preset manager's describe API).
// Keep a real disposer and adapt ordinary objects into a callable effect while
// retaining their properties (so diagnostics-only returns such as describe()
// remain observable by existing callers). Primitive results are ignored.
// Promise results are normalized after resolution so async apply failures still
// reach Cordis.
function normalizeFeatureEffect(result) {
  if (result === null || result === undefined || typeof result === 'function') return result
  if (typeof result.then === 'function') return Promise.resolve(result).then(normalizeFeatureEffect)
  if (typeof result === 'object') {
    const cleanup = typeof result.dispose === 'function' ? () => result.dispose() : () => {}
    return Object.assign(cleanup, result)
  }
  return undefined
}

/**
 * Wrap a feature module so its apply() receives a third host-context argument:
 * { store, profileDir, featureId, ctx }. The feature config (second
 * argument) is never mixed with host dependencies. The return value is adapted
 * to Cordis's effect contract so legacy operation results cannot fail a mount.
 */
export function wrapFeatureModule(mod, hostContext) {
  if (!mod || typeof mod.apply !== 'function') return mod
  const originalApply = mod.apply
  return {
    ...mod,
    apply(...args) {
      const [innerCtx, featureConfig, ...rest] = args
      return normalizeFeatureEffect(originalApply.call(this, innerCtx, featureConfig, hostContext, ...rest))
    },
  }
}

async function disposeFiber(id, fiber) {
  try {
    if (fiber && typeof fiber.dispose === 'function') await fiber.dispose()
  } catch (e) {
    state.errors[id] = 'dispose: ' + msg(e)
  }
}

async function mountOne(id) {
  const def = defs.get(id)
  if (!def) return false
  if (state.fibers.has(id)) {
    delete state.errors[id]
    return true
  }
  if (!state.ctx || typeof state.ctx.plugin !== 'function') {
    state.errors[id] = 'mount: cordis ctx.plugin is unavailable'
    return false
  }
  let fiber = null
  try {
    const mod = await loadFeatureModule(def)
    let stored = {}
    if (state.store && typeof state.store.read === 'function') {
      stored = state.store.read(id).stored || {}
    }
    const cfg = normalizeConfig(mod, stored)
    const hostContext = { store: state.store, profileDir: state.profileDir, featureId: id, ctx: state.ctx }
    const wrapped = wrapFeatureModule(mod, hostContext)
    const plugin = { ...wrapped, name: def.dir }
    fiber = state.ctx.plugin(plugin, cfg)
    state.fibers.set(id, fiber)
    const outcome = await Promise.race([
      Promise.resolve(fiber).then(() => 'ready', (error) => ({ rejected: error })),
      sleep(MOUNT_TIMEOUT_MS).then(() => 'timeout'),
    ])
    if (outcome === 'timeout') {
      state.errors[id] = 'mount timed out'
      state.fibers.delete(id)
      await disposeFiber(id, fiber)
      return false
    }
    if (outcome && typeof outcome === 'object' && 'rejected' in outcome) {
      throw outcome.rejected instanceof Error ? outcome.rejected : new Error(String(outcome.rejected))
    }
    if (fiber && typeof fiber.state === 'number' && fiber.state >= 4) {
      state.errors[id] = 'feature fiber did not stay active'
      state.fibers.delete(id)
      await disposeFiber(id, fiber)
      return false
    }
    delete state.errors[id]
    return true
  } catch (e) {
    state.errors[id] = 'mount: ' + msg(e)
    if (state.fibers.get(id) === fiber) state.fibers.delete(id)
    if (fiber) await disposeFiber(id, fiber)
    return false
  }
}

async function unmountOne(id) {
  const fiber = state.fibers.get(id)
  if (!fiber) return
  state.fibers.delete(id)
  try {
    if (typeof fiber.dispose === 'function') await fiber.dispose()
  } catch (e) {
    state.errors[id] = 'dispose: ' + msg(e)
  }
}

// Serializes lifecycle mutations. The queue keeps running after a failure, but
// the returned promise rejects so callers never mistake a failure for success.
function enqueue(task) {
  const run = state.queue.then(task, task)
  state.queue = run.catch(() => {})
  return run
}

function requireNotBlocked() {
  if (state.migrationError) throw codedError('migration-blocked', migrationBlockedError().message)
  if (!state.store) throw codedError('store-unavailable', 'configuration store is unavailable')
}

// ---------------------------------------------------------------------------
// Public API: snapshot + switches
// ---------------------------------------------------------------------------

export function featureSnapshot() {
  return {
    ok: true,
    data: {
      stateFile: state.stateFile,
      features: FEATURE_DEFS.map((def) => ({
        id: def.id,
        packageName: def.dir,
        label: def.label,
        description: def.description,
        enabled: state.enabled[def.id] === true,
        active: state.fibers.has(def.id),
        error: state.errors[def.id] || null,
      })),
      migrationError: state.migrationError || null,
    },
  }
}

export async function initBuiltinFeatures(ctx, c, config = {}) {
  state.ctx = ctx || null
  state.profileDir = c && c.profileDir
  state.patchFile = c && c.patchFile
  state.manifestFile = c && c.manifestFile
  state.stateFile = path.join(state.profileDir, '.plugin-manager', 'features.json')
  state.diagFile = path.join(state.profileDir, '.plugin-manager', 'features-diag.json')
  state.store = null
  state.sensitive = {}
  state.migrationError = null
  state.enabled = {}
  state.configs = {}
  state.fibers = new Map()
  state.errors = {}
  state.lastError = null
  state.queue = Promise.resolve()

  let store
  let sensitive
  let migration
  try {
    sensitive = await resolveSensitiveHandlers(config)
    state.sensitive = sensitive
    store = createConfigStore({ profileDir: state.profileDir, sensitive })
    state.store = store
    migration = await migrateLegacyFeatureState({
      profileDir: state.profileDir,
      patchFile: state.patchFile,
      manifestFile: state.manifestFile,
      stateFile: state.stateFile,
      store,
      sensitive,
    })
  } catch (error) {
    const info = { code: 'store-unavailable', message: 'configuration store could not be initialised' }
    state.migrationError = info
    return { ok: false, migration: 'blocked', rows: [], keys: [], conflicts: [], backupDir: null, backups: [], error: info, mounted: [], failed: {} }
  }

  if (!migration || migration.ok !== true) {
    const info = (migration && migration.error) || { code: 'migration-failed', message: 'configuration migration failed' }
    state.migrationError = info
    state.enabled = {}
    return {
      ...(migration || {}),
      ok: false,
      migration: 'blocked',
      error: info,
      mounted: [],
      failed: {},
    }
  }

  state.enabled = { ...migration.switches }
  state.migrationError = null
  const report = { ...migration, mounted: [], failed: {} }
  await enqueue(async () => {
    for (const def of FEATURE_DEFS) {
      if (!state.enabled[def.id]) continue
      let ok = false
      try { ok = await mountOne(def.id) } catch (e) { state.errors[def.id] = 'mount: ' + msg(e); ok = false }
      if (ok && state.fibers.has(def.id)) report.mounted.push(def.id)
      else report.failed[def.id] = state.errors[def.id] || 'mount failed'
    }
  }).catch((e) => { report.mountError = msg(e) })

  // Zero-write reruns: diagnostics are only refreshed when migration itself ran.
  if (report.migration === 'fresh' || report.migration === 'legacy-imported') writeDiag(report)
  return report
}

export async function setFeatureEnabled(id, enabled) {
  const def = defs.get(id)
  if (!def) throw codedError('unknown-feature', 'unknown feature: ' + id)
  return enqueue(async () => {
    requireNotBlocked()
    const prevEnabled = { ...state.enabled }
    const prevErrors = { ...state.errors }
    const target = enabled === true
    state.enabled[id] = target
    delete state.errors[id]
    try {
      persistState()
    } catch (error) {
      state.enabled = prevEnabled
      state.errors = prevErrors
      throw error
    }
    if (target) await mountOne(id)
    else {
      await unmountOne(id)
      if (!state.fibers.has(id)) delete state.errors[id]
    }
    return featureSnapshot()
  })
}

export async function setFeaturesEnabled(ids, enabled) {
  const targets = []
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = String(raw)
    if (defs.has(id) && !targets.includes(id)) targets.push(id)
  }
  return enqueue(async () => {
    requireNotBlocked()
    if (targets.length === 0) return featureSnapshot()
    const prevEnabled = { ...state.enabled }
    const prevErrors = { ...state.errors }
    const target = enabled === true
    for (const id of targets) {
      state.enabled[id] = target
      delete state.errors[id]
    }
    try {
      persistState()
    } catch (error) {
      state.enabled = prevEnabled
      state.errors = prevErrors
      throw error
    }
    for (const id of targets) {
      if (target) await mountOne(id)
      else {
        await unmountOne(id)
        if (!state.fibers.has(id)) delete state.errors[id]
      }
    }
    return featureSnapshot()
  })
}

export async function disposeBuiltinFeatures() {
  return enqueue(async () => {
    for (const def of FEATURE_DEFS) {
      if (state.fibers.has(def.id)) await unmountOne(def.id)
    }
  })
}

// ---------------------------------------------------------------------------
// Settings bridge (config-store, revision-checked, redacted on read)
// ---------------------------------------------------------------------------

function settingsNamespace(def, described) {
  const base = {
    revision: described.revision,
    source: described.source,
    exists: described.exists,
    schemaVersion: described.schemaVersion,
    settings: described.settings,
    defaults: described.defaults,
    overriddenKeys: described.overriddenKeys,
    refreshRequired: described.refreshRequired === true,
  }
  return [
    { ns: def.id, value: described.settings, ...base },
    { ns: def.dir, value: described.settings, ...base },
  ]
}

function envelopeFromDescribe(def, described) {
  return {
    id: described.id,
    revision: described.revision,
    source: described.source,
    exists: described.exists,
    schemaVersion: described.schemaVersion,
    settings: described.settings,
    defaults: described.defaults,
    overriddenKeys: described.overriddenKeys,
    refreshRequired: described.refreshRequired === true,
    ns: def.id,
    value: described.settings,
    namespaces: settingsNamespace(def, described),
  }
}

function blockedOrUnavailable() {
  if (state.migrationError) return { ok: false, error: migrationBlockedError() }
  if (!state.store) return { ok: false, error: { code: 'store-unavailable', message: 'configuration store is unavailable' } }
  return null
}

// A04: the bridge's one-time import action (late browser preference import).
// Only these two features and these exact fields are importable; the source
// tag is fixed on the host and can never be supplied by the caller. The store
// itself guarantees "only fill missing, never-imported fields" and revision
// checking. View keys, session caches, history and assets are not importable.
export const BROWSER_PREFERENCE_IMPORT_SOURCE = 'browser-preference'
export const BROWSER_PREFERENCE_IMPORT_FIELDS = Object.freeze({
  'composer-provider-label': Object.freeze(['scope']),
  'session-time-bucket': Object.freeze(['folded']),
})

export function getFeatureSettingsEnvelope(id) {
  const def = defs.get(id)
  if (!def) return { ok: false, error: { code: 'unknown-feature', message: 'unknown feature: ' + id } }
  const blocked = blockedOrUnavailable()
  if (blocked) return blocked
  try {
    const described = state.store.describe(id)
    return { ok: true, value: envelopeFromDescribe(def, described) }
  } catch (e) {
    return { ok: false, error: safeError(e, 'describe-failed') }
  }
}

export async function mutateFeatureSettings(id, action, payload, options = {}) {
  const def = defs.get(id)
  if (!def) return { ok: false, error: { code: 'unknown-feature', message: 'unknown feature: ' + id } }
  const allowed = new Set(['update', 'replace', 'reset', 'reload', 'importOnce'])
  if (!allowed.has(action)) return { ok: false, error: { code: 'unsupported-action', message: 'unsupported settings action: ' + String(action) } }
  const opts = isPlainObject(options) ? options : {}
  if (action === 'importOnce') {
    const importable = Object.prototype.hasOwnProperty.call(BROWSER_PREFERENCE_IMPORT_FIELDS, id)
      ? BROWSER_PREFERENCE_IMPORT_FIELDS[id]
      : null
    if (!importable) {
      return { ok: false, error: { code: 'import-not-allowed', message: 'browser preference import is not allowed for feature: ' + id } }
    }
    if (!isPlainObject(payload)) {
      return { ok: false, error: { code: 'import-not-allowed', message: 'import payload must be an object of importable fields' } }
    }
    const keys = Object.keys(payload)
    if (keys.length === 0) {
      return { ok: false, error: { code: 'import-not-allowed', message: 'import payload must contain at least one importable field' } }
    }
    for (const key of keys) {
      if (!importable.includes(key)) {
        return { ok: false, error: { code: 'import-not-allowed', message: 'field is not importable for ' + id + ': ' + key } }
      }
    }
  }
  let enqueued
  try {
    enqueued = enqueue(async () => {
      requireNotBlocked()
      const store = state.store
      let res
      if (action === 'update') {
        res = await store.update(id, payload, { expectedRevision: opts.expectedRevision })
      } else if (action === 'replace') {
        res = await store.replace(id, payload, { expectedRevision: opts.expectedRevision })
      } else if (action === 'reset') {
        const writeOpts = { expectedRevision: opts.expectedRevision }
        if (opts.field !== undefined) writeOpts.field = opts.field
        res = await store.reset(id, writeOpts)
      } else if (action === 'importOnce') {
        if (typeof opts.expectedRevision !== 'string' || opts.expectedRevision === '') {
          const error = new Error('expectedRevision is required')
          error.code = 'revision-required'
          throw error
        }
        res = await store.importOnce(id, payload, { expectedRevision: opts.expectedRevision, source: BROWSER_PREFERENCE_IMPORT_SOURCE })
      } else {
        const before = store.read(id)
        // store.reload() returns the redacted describe view (same source as
        // describe/GET). The raw view is read only to compute `changed` and is
        // never placed into the response (it contains unredacted references).
        const afterDescribed = store.reload(id)
        const afterRaw = store.read(id)
        const changed = !deepEqual(before.stored, afterRaw.stored)
        res = {
          ...afterDescribed,
          changed,
          refreshRequired: changed,
          backup: null,
        }
      }
      const described = {
        id,
        revision: res.revision,
        source: res.source,
        exists: res.exists,
        schemaVersion: res.schemaVersion,
        settings: res.settings,
        defaults: res.defaults,
        overriddenKeys: res.overriddenKeys,
        refreshRequired: res.refreshRequired === true,
      }
      const value = {
        ...envelopeFromDescribe(def, described),
        changed: res.changed === true,
        refreshRequired: described.refreshRequired,
        backup: res.backup || null,
        remounted: null,
      }
      if (Array.isArray(res.importedFields)) value.importedFields = res.importedFields
      if (Array.isArray(res.skippedFields)) value.skippedFields = res.skippedFields

      if (res.changed === true && state.enabled[id] === true) {
        // Rebuild the affected feature so new settings take effect immediately.
        await unmountOne(id)
        delete state.errors[id]
        const ok = await mountOne(id)
        value.remounted = ok && state.fibers.has(id)
        if (!value.remounted) {
          const reason = state.errors[id] || 'feature failed to restart'
          return {
            ok: false,
            error: {
              code: 'remount-failed',
              message: 'settings saved but feature failed to restart: ' + reason,
              refreshRequired: true,
              revision: res.revision,
            },
            value,
          }
        }
      }
      return { ok: true, value }
    })
    return await enqueued
  } catch (e) {
    if (e && e.code === 'migration-blocked') return { ok: false, error: migrationBlockedError() }
    return { ok: false, error: safeError(e) }
  }
}

export function __builtinStateForTests() { return state }
export function __resetBuiltinForTests() {
  state.ctx = null
  state.profileDir = null
  state.patchFile = null
  state.manifestFile = null
  state.stateFile = null
  state.diagFile = null
  state.store = null
  state.sensitive = {}
  state.migrationError = null
  state.fibers = new Map()
  state.errors = {}
  state.enabled = {}
  state.configs = {}
  state.loaded = false
  state.lastError = null
  state.queue = Promise.resolve()
  moduleCache.clear()
}
