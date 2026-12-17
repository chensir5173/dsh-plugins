// dsh-plugin-manager: built-in feature registry (DSH 0.3.0-rc.2+).
//
// Every former sub-plugin now lives under ./features/<dir>/src and is mounted as
// an internal child plugin of the manager. There is ONE bundle, ONE loader row,
// ONE profile dependency: uninstalling the manager removes all feature code with
// it. Feature switches are manager state (<profile>/.plugin-manager/features.json),
// not profile cordis.patch.yml rows or devDependencies.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { makeYamlEngine, readPatchRows, writePatchRows, removeManaged } from './host-core.js'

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

const STATE_VERSION = 1
const state = {
  ctx: null,
  profileDir: null,
  patchFile: null,
  manifestFile: null,
  stateFile: null,
  diagFile: null,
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

function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
function backupProfileFile(file, tag) {
  if (!fs.existsSync(file)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dst = file + '.bak-' + stamp + '-' + tag
  try { fs.copyFileSync(file, dst); return dst } catch { return null }
}
function profileYaml(profileDir) {
  try {
    const req = createRequire(path.join(profileDir, 'package.json'))
    const api = req('js-yaml')
    return makeYamlEngine(api.default || api)
  } catch { return null }
}

/** Read legacy manager-owned rows: infer enabled flags + pull per-feature config. */
function readLegacyRows() {
  const found = new Map()
  if (!state.patchFile || !fs.existsSync(state.patchFile)) return found
  const engine = profileYaml(state.profileDir)
  if (!engine) return found
  let rows = []
  try { rows = readPatchRows(engine, state.patchFile) || [] } catch { return found }
  const touch = (id) => { if (!found.has(id)) found.set(id, { present: true, enabled: false, config: {} }); return found.get(id) }
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    if (Array.isArray(row.insert)) {
      for (const item of row.insert) {
        if (!item || typeof item !== 'object' || !defs.has(item.id)) continue
        const rec = touch(item.id)
        rec.present = true
        rec.enabled = item.disabled !== true
        if (item.config && typeof item.config === 'object' && !Array.isArray(item.config)) rec.config = { ...rec.config, ...item.config }
      }
    }
    if (typeof row.id === 'string' && defs.has(row.id) && !Array.isArray(row.insert)) {
      const rec = touch(row.id)
      if (typeof row.disabled === 'boolean') rec.enabled = !row.disabled
      if (row.config && typeof row.config === 'object' && !Array.isArray(row.config)) rec.config = { ...rec.config, ...row.config }
    }
  }
  return found
}

function stripLegacyProfileResidue() {
  const legacy = readLegacyRows()
  if (legacy.size === 0) return { rows: [], keys: [], migration: 'none' }
  const removedRows = []
  const removedKeys = []
  // 1) cordis.patch.yml: remove every manager-owned feature row/override.
  try {
    const engine = profileYaml(state.profileDir)
    if (engine && fs.existsSync(state.patchFile)) {
      let rows = readPatchRows(engine, state.patchFile) || []
      let changed = false
      for (const def of FEATURE_DEFS) {
        let hit = false
        try { hit = rows.some((r) => JSON.stringify(r).includes('"' + def.id + '"')) } catch {}
        if (!hit) continue
        const before = rows
        rows = removeManaged(rows, def.id)
        if (JSON.stringify(rows) !== JSON.stringify(before)) { changed = true; removedRows.push(def.id) }
      }
      if (changed) {
        backupProfileFile(state.patchFile, 'legacy-rows')
        writePatchRows(engine, state.patchFile, rows)
      }
    }
  } catch (e) { state.lastError = 'legacy rows: ' + msg(e) }
  // 2) package.json: remove old devDependencies/dependencies keys for built-in features.
  try {
    if (state.manifestFile && fs.existsSync(state.manifestFile)) {
      const json = readJsonSafe(state.manifestFile, null)
      if (json && typeof json === 'object') {
        let changed = false
        for (const sec of ['dependencies', 'devDependencies']) {
          if (!json[sec] || typeof json[sec] !== 'object') continue
          for (const def of FEATURE_DEFS) {
            if (Object.prototype.hasOwnProperty.call(json[sec], def.dir)) {
              delete json[sec][def.dir]
              removedKeys.push(def.dir)
              changed = true
            }
          }
        }
        if (changed) {
          backupProfileFile(state.manifestFile, 'legacy-deps')
          fs.writeFileSync(state.manifestFile, JSON.stringify(json, null, 2) + '\n')
        }
      }
    }
  } catch (e) { state.lastError = 'legacy keys: ' + msg(e) }
  // 3) node_modules: remove only symlinks/junctions for the old package names.
  try {
    const nm = path.join(state.profileDir, 'node_modules')
    for (const def of FEATURE_DEFS) {
      const link = path.join(nm, def.dir)
      try {
        const st = fs.lstatSync(link)
        if (st.isSymbolicLink()) fs.unlinkSync(link)
      } catch { /* absent or real directory: leave it */ }
    }
  } catch {}
  return { rows: removedRows, keys: removedKeys, migration: 'legacy-imported' }
}

function loadState() {
  const disk = readJsonSafe(state.stateFile, null)
  const legacy = readLegacyRows()
  if (disk && typeof disk === 'object' && disk.features && typeof disk.features === 'object') {
    for (const def of FEATURE_DEFS) {
      const rec = disk.features[def.id]
      state.enabled[def.id] = !!(rec && rec.enabled === true)
      state.configs[def.id] = (rec && rec.config && typeof rec.config === 'object' && !Array.isArray(rec.config)) ? rec.config : {}
    }
    state.loaded = true
    return { migration: 'state-file', legacyRows: [] }
  }
  for (const def of FEATURE_DEFS) {
    const rec = legacy.get(def.id)
    state.enabled[def.id] = !!(rec && rec.enabled)
    state.configs[def.id] = rec ? rec.config : {}
  }
  state.loaded = true
  const info = legacy.size > 0 ? stripLegacyProfileResidue() : { rows: [], keys: [], migration: 'fresh' }
  saveState()
  return info
}

function saveState() {
  const features = {}
  for (const def of FEATURE_DEFS) features[def.id] = { enabled: state.enabled[def.id] === true, config: state.configs[def.id] || {} }
  const doc = { version: STATE_VERSION, updatedAt: new Date().toISOString(), features }
  try {
    fs.mkdirSync(path.dirname(state.stateFile), { recursive: true })
    fs.writeFileSync(state.stateFile, JSON.stringify(doc, null, 2) + '\n')
    return true
  } catch (e) { state.lastError = 'save state: ' + msg(e); return false }
}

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

async function mountOne(id) {
  const def = defs.get(id)
  if (!def || state.fibers.has(id)) return
  if (!state.ctx || typeof state.ctx.plugin !== 'function') throw new Error('cordis ctx.plugin is unavailable')
  const mod = await loadFeatureModule(def)
  const cfg = normalizeConfig(mod, state.configs[id])
  const plugin = { ...mod, name: def.dir }
  const fiber = state.ctx.plugin(plugin, cfg)
  state.fibers.set(id, fiber)
  try {
    await Promise.race([Promise.resolve(fiber).then(() => 'ready'), sleep(15000).then(() => 'timeout')])
  } catch (e) {
    state.errors[id] = msg(e)
    state.fibers.delete(id)
    try { await fiber.dispose() } catch {}
    return
  }
  if (typeof fiber.state === 'number' && fiber.state >= 4) {
    const err = state.ctx && state.ctx.logger ? 'feature fiber did not stay active' : 'feature fiber inactive'
    state.errors[id] = err
  }
}

async function unmountOne(id) {
  const fiber = state.fibers.get(id)
  if (!fiber) return
  state.fibers.delete(id)
  try { await fiber.dispose() } catch (e) { state.errors[id] = 'dispose: ' + msg(e) }
}

function enqueue(task) {
  state.queue = state.queue.then(task, task).catch((e) => { state.lastError = msg(e) })
  return state.queue
}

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
    },
  }
}

export async function initBuiltinFeatures(ctx, c, config = {}) {
  state.ctx = ctx
  state.profileDir = c.profileDir
  state.patchFile = c.patchFile
  state.manifestFile = c.manifestFile
  state.stateFile = path.join(c.profileDir, '.plugin-manager', 'features.json')
  state.enabled = {}; state.configs = {}; state.fibers = new Map(); state.errors = {}; state.lastError = null
  const info = loadState()
  const report = { ...info, mounted: [], failed: {} }
  await enqueue(async () => {
    for (const def of FEATURE_DEFS) {
      if (!state.enabled[def.id]) continue
      try { await mountOne(def.id); if (state.fibers.has(def.id)) report.mounted.push(def.id); else report.failed[def.id] = state.errors[def.id] || 'mount failed' }
      catch (e) { state.errors[def.id] = msg(e); report.failed[def.id] = msg(e) }
    }
  })
  try {
    fs.mkdirSync(path.dirname(state.stateFile), { recursive: true })
    fs.writeFileSync(state.stateFile.replace(/features\.json$/, 'features-diag.json'), JSON.stringify({ at: new Date().toISOString(), ...report }, null, 2))
  } catch {}
  return report
}

export async function setFeatureEnabled(id, enabled) {
  if (!defs.has(id)) throw Object.assign(new Error('unknown feature: ' + id), { code: 'unknown-feature' })
  await enqueue(async () => {
    state.enabled[id] = enabled === true
    delete state.errors[id]
    saveState()
    if (state.enabled[id]) await mountOne(id)
    else await unmountOne(id)
  })
  return featureSnapshot()
}

/**
 * Batch enable/disable built-in features in one queued operation.
 * State is persisted once before mounting/unmounting; unknown ids are ignored so a
 * stale UI selection can never fail the whole batch. Each feature stays isolated:
 * a mount error is recorded on that feature only and reported in the snapshot.
 */
export async function setFeaturesEnabled(ids, enabled) {
  const list = Array.isArray(ids)
    ? [...new Set(ids.map((id) => String(id || "")).filter((id) => defs.has(id)))]
    : []
  if (list.length === 0) return featureSnapshot()
  await enqueue(async () => {
    for (const id of list) {
      state.enabled[id] = enabled === true
      delete state.errors[id]
    }
    saveState()
    for (const id of list) {
      if (state.enabled[id]) await mountOne(id)
      else await unmountOne(id)
    }
  })
  return featureSnapshot()
}

export function disposeBuiltinFeatures() {
  return enqueue(async () => {
    for (const id of [...state.fibers.keys()]) await unmountOne(id)
  })
}

export function getFeatureSettingsEnvelope(id) {
  const def = defs.get(id)
  if (!def) return { ok: false, error: { code: 'unknown-feature', message: 'unknown feature: ' + id } }
  const ns = def.id
  return { ok: true, value: { namespaces: [{ ns, value: state.configs[id] || {} }, { ns: def.dir, value: state.configs[id] || {} }] } }
}

export async function mutateFeatureSettings(id, action, payload) {
  const def = defs.get(id)
  if (!def) return { ok: false, error: { code: 'unknown-feature', message: 'unknown feature: ' + id } }
  if (!['update', 'replace'].includes(action)) return { ok: false, error: { code: 'unsupported-action', message: 'unsupported settings action: ' + action } }
  let out = null
  await enqueue(async () => {
    const prev = state.configs[id] && typeof state.configs[id] === 'object' ? state.configs[id] : {}
    const next = action === 'replace'
      ? ((payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {})
      : Object.assign({}, prev, (payload && typeof payload === 'object' && !Array.isArray(payload)) ? payload : {})
    state.configs[id] = next
    saveState()
    out = next
    if (state.enabled[id]) {
      await unmountOne(id)
      try { await mountOne(id) } catch (e) { state.errors[id] = msg(e) }
    }
  })
  return { ok: true, value: { ns: def.id, value: out || state.configs[id] || {} } }
}

export function __builtinStateForTests() { return state }
export function __resetBuiltinForTests() { state.ctx = null; state.fibers = new Map(); state.errors = {}; state.enabled = {}; state.configs = {}; state.loaded = false; state.lastError = null; state.queue = Promise.resolve(); moduleCache.clear() }
