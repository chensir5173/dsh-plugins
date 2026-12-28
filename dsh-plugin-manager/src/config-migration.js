// A04 — legacy feature-state migration engine (v1 -> v2).
//
// Responsibilities:
//   * read-only preflight of every legacy source (v1 features.json, managed
//     cordis.patch.yml rows, package.json builtin deps, node_modules links);
//   * strictly reject legacy values the current schema cannot represent;
//   * minimal, sanitized backup containing only the managed items that this
//     migration removes/imports (never unrelated YAML/manifest content);
//   * one-time import of legacy config fields through config-store.importOnce
//     (new config-file values always win, conflicts are reported without values);
//     the transaction journals only the store's own lock-scoped write receipt
//     (exact before/after bytes, its own backups and created directories) and
//     never infers ownership from post-lock reads or directory diffs;
//   * surgical, byte-preserving removal of managed YAML rows/items;
//   * atomic cleanup of managed deps/links and the final atomic switch to
//     features.json v2 (switches + version metadata only);
//   * per-file transaction journal with before/after hashes: rollback only
//     restores files this transaction itself wrote AND that nobody changed
//     since; concurrent edits/additions are always preserved.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { createRequire } from 'node:module'
import { makeYamlEngine, removeManaged } from './host-core.js'
import { DEFAULT_FEATURE_SCHEMAS, validateSettings, migrateSensitiveSettings, redactSettings, deepEqual, isPlainObject } from './config-schema.js'
import { FEATURE_DEFS } from './builtin-features.js'
import { CONFIG_WRITE_RECEIPT } from './config-store.js'

const MAX_STATE_BYTES = 1024 * 1024
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024
const TEXT_ENCODING = 'utf8'

class MigrationError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.code = code
    this.featureId = extra.featureId
    this.field = extra.field
  }
}

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

function isoNow(now) {
  const ms = typeof now === 'function' ? now() : Date.now()
  return new Date(ms).toISOString()
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function safeErrorInfo(error, fallbackCode = 'migration-failed') {
  const code = error && typeof error.code === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(error.code)
    ? error.code
    : fallbackCode
  const info = { code, message: error && typeof error.message === 'string' ? error.message : 'configuration migration failed' }
  if (error && typeof error.featureId === 'string' && error.featureId) info.featureId = error.featureId
  if (error && typeof error.field === 'string' && error.field) info.field = error.field
  return info
}

// ---------------------------------------------------------------------------
// Small fs helpers (all injected so failure tests never touch a real profile)
// ---------------------------------------------------------------------------

export function atomicWriteFile(file, data, fsImpl = fs) {
  const dir = path.dirname(file)
  fsImpl.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`)
  const buf = typeof data === 'string' ? Buffer.from(data, TEXT_ENCODING) : data
  let fd
  try {
    fd = fsImpl.openSync(tmp, 'wx', 0o600)
    let offset = 0
    while (offset < buf.length) {
      const n = fsImpl.writeSync(fd, buf, offset, buf.length - offset)
      if (!n) throw new Error('short write')
      offset += n
    }
    try { fsImpl.fsyncSync(fd) } catch { /* best effort */ }
    fsImpl.closeSync(fd)
    fd = undefined
    fsImpl.renameSync(tmp, file)
  } catch (error) {
    if (fd !== undefined) {
      try { fsImpl.closeSync(fd) } catch { /* ignore */ }
    }
    try { fsImpl.unlinkSync(tmp) } catch { /* ignore */ }
    throw error
  }
}

// ---------------------------------------------------------------------------
// Transaction journal — per-file before/after hashes, no blind tree restore.
// ---------------------------------------------------------------------------

function readRegularOrNull(file, fsImpl) {
  let st
  try { st = fsImpl.lstatSync(file) } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw error
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    const error = new Error('not a regular file')
    error.code = 'ENOTREG'
    throw error
  }
  return fsImpl.readFileSync(file)
}

function readRegularOrNullSafe(file, fsImpl) {
  try { return readRegularOrNull(file, fsImpl) } catch { return null }
}

function createTransaction(fsImpl) {
  const entries = []
  const createdDirs = []
  const dirSet = new Set()

  const noteDir = (dir) => {
    if (dirSet.has(dir)) return
    dirSet.add(dir)
    createdDirs.push(dir)
  }
  // Create `dir` (and missing ancestors) while recording exactly which
  // directories did not exist before so an aborted migration can remove them
  // again if they are still empty.
  const ensureDir = (dir) => {
    const missing = []
    let cur = dir
    for (;;) {
      let exists = false
      try { fsImpl.lstatSync(cur); exists = true } catch (error) {
        if (!error || error.code !== 'ENOENT') throw error
      }
      if (exists) break
      missing.push(cur)
      const parent = path.dirname(cur)
      if (parent === cur) break
      cur = parent
    }
    if (missing.length > 0) {
      fsImpl.mkdirSync(dir, { recursive: true })
      for (const d of missing.reverse()) noteDir(d)
    }
  }

  // Exclusive-create a brand new file (backups). Never overwrites anything.
  const writeNew = (file, data) => {
    const buf = typeof data === 'string' ? Buffer.from(data, TEXT_ENCODING) : data
    ensureDir(path.dirname(file))
    let cur
    try { cur = readRegularOrNull(file, fsImpl) } catch {
      throw new MigrationError('concurrent-modification', 'migration target is not a regular file: ' + path.basename(file))
    }
    if (cur !== null) throw new MigrationError('concurrent-modification', 'migration file appeared concurrently: ' + path.basename(file))
    fsImpl.writeFileSync(file, buf, { flag: 'wx', mode: 0o600 })
    entries.push({ kind: 'file', path: file, before: null, afterHash: sha256(buf) })
    return buf
  }

  // Atomic write gated on a hash of the current bytes (null = must not exist).
  const writeAtomicChecked = (file, data, expectedHash, failureCode) => {
    const buf = typeof data === 'string' ? Buffer.from(data, TEXT_ENCODING) : data
    let cur
    try { cur = readRegularOrNull(file, fsImpl) } catch {
      throw new MigrationError('concurrent-modification', 'migration target is not a regular file: ' + path.basename(file))
    }
    const curHash = cur === null ? null : sha256(cur)
    if (curHash !== expectedHash) {
      throw new MigrationError('concurrent-modification', 'profile file changed concurrently: ' + path.basename(file))
    }
    ensureDir(path.dirname(file))
    try { atomicWriteFile(file, buf, fsImpl) } catch {
      throw new MigrationError(failureCode, 'failed to write ' + path.basename(file))
    }
    const after = readRegularOrNullSafe(file, fsImpl)
    if (after === null || sha256(after) !== sha256(buf)) {
      // The write landed but could not be verified; journal it so rollback can
      // undo our own bytes if still unchanged.
      if (after !== null) entries.push({ kind: 'file', path: file, before: cur, afterHash: sha256(after) })
      throw new MigrationError(failureCode, 'failed to verify written file: ' + path.basename(file))
    }
    entries.push({ kind: 'file', path: file, before: cur, afterHash: sha256(buf) })
    return buf
  }

  const removeLink = (link) => {
    let st
    try { st = fsImpl.lstatSync(link.link) } catch (error) {
      if (error && error.code === 'ENOENT') throw new MigrationError('link-remove-failed', 'legacy builtin feature link is missing: ' + link.dir)
      throw new MigrationError('link-remove-failed', 'failed to inspect legacy builtin feature link: ' + link.dir)
    }
    try {
      if (st.isSymbolicLink() || st.isDirectory()) removeLinkOnDisk(link.link, fsImpl)
      else fsImpl.unlinkSync(link.link)
    } catch {
      throw new MigrationError('link-remove-failed', 'failed to remove legacy builtin feature link: ' + link.dir)
    }
    entries.push({ kind: 'link-remove', path: link.link, target: link.target })
  }

  // Journal exactly what config-store.importOnce reports it wrote. The
  // store records this receipt INSIDE its write lock (before/after bytes,
  // the backups it created itself, directories it created itself) and hands
  // it back on the result object via a non-enumerable symbol. We never infer
  // ownership from directory diffs or from files re-read after the lock was
  // released: a concurrent writer that runs in that window is simply not in
  // our receipt, so its config and backups are never touched by rollback.
  const journalStoreReceipt = (receipt, { id, pmDir }) => {
    const invalid = () => new MigrationError('write-receipt-invalid', 'config store write receipt is invalid for ' + id, { featureId: id })
    if (!isPlainObject(receipt) || receipt.featureId !== id || !Array.isArray(receipt.writes) || !Array.isArray(receipt.dirs)) throw invalid()
    const pmResolved = path.resolve(pmDir)
    const insidePm = (file) => {
      const rel = path.relative(pmResolved, path.resolve(file))
      return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
    }
    const configFile = path.resolve(path.join(pmDir, 'config', id + '.json'))
    const ledgerFile = path.resolve(path.join(pmDir, 'config-imports', id + '.json'))
    const backupDir = path.resolve(path.join(pmDir, 'config-backups', id))
    const accepted = []
    for (const write of receipt.writes) {
      if (!write || typeof write.path !== 'string' || !insidePm(write.path)) throw invalid()
      const file = path.resolve(write.path)
      const before = write.before === null ? null : (Buffer.isBuffer(write.before) ? Buffer.from(write.before) : undefined)
      const after = write.after === null ? null : (Buffer.isBuffer(write.after) ? Buffer.from(write.after) : undefined)
      if (before === undefined || after === undefined || (before === null && after === null)) throw invalid()
      if (write.kind === 'config' && file === configFile) accepted.push({ file, before, after })
      else if (write.kind === 'ledger' && file === ledgerFile) accepted.push({ file, before, after })
      else if (write.kind === 'backup' && path.dirname(file) === backupDir && path.basename(file).endsWith('.json')) accepted.push({ file, before, after })
      else throw invalid()
    }
    for (const dir of receipt.dirs) {
      if (typeof dir !== 'string') throw invalid()
      const resolved = path.resolve(dir)
      if (resolved !== pmResolved && !insidePm(resolved)) throw invalid()
    }
    // Validate the whole receipt before journaling anything.
    for (const dir of receipt.dirs) noteDir(path.resolve(dir))
    for (const write of accepted) {
      const beforeHash = write.before === null ? null : sha256(write.before)
      const afterHash = write.after === null ? null : sha256(write.after)
      if (beforeHash === afterHash) continue
      entries.push({ kind: 'file', path: write.file, before: write.before, afterHash })
    }
  }

  const importOnce = async ({ store, id, values, expectedRevision, pmDir }) => {
    let res = null
    let thrown = null
    try {
      res = await store.importOnce(id, values, { expectedRevision, source: 'legacy-migration' })
    } catch (error) {
      thrown = error
    }
    const receipt = thrown ? thrown[CONFIG_WRITE_RECEIPT] : (res ? res[CONFIG_WRITE_RECEIPT] : null)
    if (!receipt) {
      // No receipt means we cannot tell which files/backups were ours; refuse
      // to guess. (Our own config-store always attaches one while locked.)
      if (thrown) throw thrown
      throw new MigrationError('write-receipt-missing', 'config store returned no write receipt; refusing to infer write ownership', { featureId: id })
    }
    journalStoreReceipt(receipt, { id, pmDir })
    if (thrown) throw thrown
    return res
  }

  // Reverse-order rollback. Every entry is restored ONLY when the bytes on
  // disk still equal the exact bytes this transaction wrote (afterHash). A
  // concurrently modified/deleted/re-created path is left untouched.
  const rollback = () => {
    const errors = []
    const skipped = []
    for (const entry of entries.slice().reverse()) {
      const base = path.basename(entry.path)
      try {
        if (entry.kind === 'link-remove') {
          let exists = true
          try { fsImpl.lstatSync(entry.path) } catch (error) {
            if (error && error.code === 'ENOENT') exists = false
            else throw error
          }
          if (exists) { skipped.push(base); continue }
          fsImpl.mkdirSync(path.dirname(entry.path), { recursive: true })
          fsImpl.symlinkSync(entry.target, entry.path, process.platform === 'win32' ? 'junction' : 'dir')
          continue
        }
        let cur = null
        try { cur = readRegularOrNull(entry.path, fsImpl) } catch { cur = null }
        if (entry.afterHash === null) {
          if (cur !== null) { skipped.push(base); continue }
          if (entry.before !== null) {
            fsImpl.mkdirSync(path.dirname(entry.path), { recursive: true })
            fsImpl.writeFileSync(entry.path, entry.before)
          }
          continue
        }
        if (cur === null) { skipped.push(base); continue }
        if (sha256(cur) !== entry.afterHash) { skipped.push(base); continue }
        if (entry.before === null) {
          fsImpl.unlinkSync(entry.path)
        } else {
          fsImpl.mkdirSync(path.dirname(entry.path), { recursive: true })
          fsImpl.writeFileSync(entry.path, entry.before)
        }
      } catch (error) {
        errors.push(base + ': ' + (error && error.code ? error.code : 'rollback-failed'))
      }
    }
    for (const dir of createdDirs.slice().reverse()) {
      try { fsImpl.rmdirSync(dir) } catch { /* non-empty (concurrent files) or already gone */ }
    }
    return { errors, skipped }
  }

  return { entries, createdDirs, ensureDir, writeNew, writeAtomicChecked, removeLink, importOnce, rollback, noteDir }
}

// ---------------------------------------------------------------------------
// State parsing / validation
// ---------------------------------------------------------------------------

function readStateDoc(stateFile, fsImpl) {
  let st
  try { st = fsImpl.lstatSync(stateFile) } catch (error) {
    if (error && error.code === 'ENOENT') return { kind: 'none' }
    throw new MigrationError('invalid-feature-state', 'feature state file is not readable')
  }
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new MigrationError('invalid-feature-state', 'feature state path is not a regular file')
  }
  if (st.size > MAX_STATE_BYTES) throw new MigrationError('invalid-feature-state', 'feature state file is too large')
  let bytes
  try { bytes = fsImpl.readFileSync(stateFile) } catch { throw new MigrationError('invalid-feature-state', 'feature state file is not readable') }
  let text = bytes.toString(TEXT_ENCODING)
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
  let doc
  try { doc = JSON.parse(text) } catch { throw new MigrationError('invalid-feature-state', 'feature state file is not valid JSON') }
  if (!isPlainObject(doc)) throw new MigrationError('invalid-feature-state', 'feature state document must be an object')
  return { kind: 'parsed', doc, bytes }
}

// 0.6.0 retired this built-in feature. Existing profile state may still carry its
// old switch until the next switch write; ignore only that known retired id.
// Any other unknown id remains a hard migration error (fail closed).
const RETIRED_FEATURE_SWITCH_IDS = new Set(['ai-quota-guard'])

function normalizeSwitches(raw, defs) {
  const out = {}
  for (const def of defs) out[def.id] = raw[def.id] === true
  return out
}

function parseV2(doc, defs) {
  const allowed = new Set(['version', 'updatedAt', 'switches'])
  for (const key of Object.keys(doc)) {
    if (!allowed.has(key)) throw new MigrationError('invalid-feature-state', 'feature state v2 contains an unsupported key: ' + key)
  }
  if (doc.updatedAt !== undefined && typeof doc.updatedAt !== 'string') {
    throw new MigrationError('invalid-feature-state', 'feature state v2 updatedAt must be a string')
  }
  if (!isPlainObject(doc.switches)) throw new MigrationError('invalid-feature-state', 'feature state v2 switches must be an object')
  const known = new Set(defs.map((d) => d.id))
  for (const [id, value] of Object.entries(doc.switches)) {
    if (typeof value !== 'boolean') throw new MigrationError('invalid-feature-state', 'feature switch must be a boolean: ' + id)
    if (!known.has(id)) {
      if (RETIRED_FEATURE_SWITCH_IDS.has(id)) continue
      throw new MigrationError('invalid-feature-state', 'feature state v2 contains an unknown feature: ' + id)
    }
  }
  return normalizeSwitches(doc.switches, defs)
}

function parseV1(doc, defs) {
  const allowed = new Set(['version', 'updatedAt', 'features'])
  for (const key of Object.keys(doc)) {
    if (!allowed.has(key)) throw new MigrationError('invalid-feature-state', 'feature state v1 contains an unsupported key: ' + key)
  }
  if (doc.updatedAt !== undefined && typeof doc.updatedAt !== 'string') {
    throw new MigrationError('invalid-feature-state', 'feature state v1 updatedAt must be a string')
  }
  if (!isPlainObject(doc.features)) throw new MigrationError('invalid-feature-state', 'feature state v1 features must be an object')
  const known = new Set(defs.map((d) => d.id))
  const features = {}
  for (const [id, rec] of Object.entries(doc.features)) {
    if (!known.has(id)) throw new MigrationError('invalid-feature-state', 'feature state v1 contains an unknown feature: ' + id)
    if (!isPlainObject(rec)) throw new MigrationError('invalid-feature-state', 'feature state v1 entry must be an object: ' + id)
    for (const key of Object.keys(rec)) {
      if (key !== 'enabled' && key !== 'config') throw new MigrationError('invalid-feature-state', 'feature state v1 entry contains an unsupported key: ' + id + '.' + key)
    }
    if (typeof rec.enabled !== 'boolean') throw new MigrationError('invalid-feature-state', 'feature state v1 enabled must be a boolean: ' + id)
    if (!isPlainObject(rec.config)) throw new MigrationError('invalid-feature-state', 'feature state v1 config must be an object: ' + id)
    features[id] = { enabled: rec.enabled, config: rec.config }
  }
  return features
}

// ---------------------------------------------------------------------------
// Legacy sources
// ---------------------------------------------------------------------------

function loadProfileYaml(profileDir) {
  let req
  try { req = createRequire(path.join(profileDir, 'package.json')) } catch { return null }
  let api
  try { api = req('js-yaml') } catch { return null }
  try { return makeYamlEngine(api && api.default ? api.default : api) } catch { return null }
}

function readLegacyPatchRows(patchFile, profileDir, fsImpl) {
  let st
  try { st = fsImpl.lstatSync(patchFile) } catch (error) {
    if (error && error.code === 'ENOENT') return { exists: false, text: null, bytes: null, rows: [], engine: null }
    throw new MigrationError('invalid-legacy-patch', 'legacy patch file is not readable')
  }
  if (st.isSymbolicLink() || !st.isFile()) throw new MigrationError('invalid-legacy-patch', 'legacy patch file is not a regular file')
  const bytes = fsImpl.readFileSync(patchFile)
  const text = bytes.toString(TEXT_ENCODING)
  const trimmed = text.trim()
  if (trimmed === '' || trimmed === '[]') return { exists: true, text, bytes, rows: [], engine: null }
  const engine = loadProfileYaml(profileDir)
  if (!engine) throw new MigrationError('yaml-unavailable', 'cannot parse legacy patch rows: js-yaml is unavailable')
  let rows
  try { rows = engine.loadText(text) } catch { throw new MigrationError('invalid-legacy-patch', 'legacy patch file is not valid YAML rows') }
  if (!Array.isArray(rows)) throw new MigrationError('invalid-legacy-patch', 'legacy patch file must contain a list of rows')
  return { exists: true, text, bytes, rows, engine }
}

function extractLegacyRows(rows, defs) {
  const found = new Map()
  const known = new Set(defs.map((d) => d.id))
  const touch = (id) => {
    if (!found.has(id)) found.set(id, { present: true, enabled: false, config: {} })
    return found.get(id)
  }
  const configOf = (raw, where) => {
    if (raw === undefined) return {}
    if (!isPlainObject(raw)) throw new MigrationError('invalid-legacy-config', 'legacy feature config must be an object at ' + where)
    return raw
  }
  rows.forEach((row, index) => {
    if (!isPlainObject(row)) return
    if (Array.isArray(row.insert)) {
      row.insert.forEach((item, itemIndex) => {
        if (!isPlainObject(item) || typeof item.id !== 'string' || !known.has(item.id)) return
        const rec = touch(item.id)
        if (item.disabled !== undefined && typeof item.disabled !== 'boolean') {
          throw new MigrationError('invalid-legacy-config', 'legacy disabled flag must be a boolean at rows[' + index + '].insert[' + itemIndex + ']')
        }
        rec.present = true
        rec.enabled = item.disabled !== true
        const cfg = configOf(item.config, 'rows[' + index + '].insert[' + itemIndex + '].config')
        rec.config = { ...rec.config, ...cfg }
      })
      return
    }
    if (typeof row.id === 'string' && known.has(row.id)) {
      const rec = touch(row.id)
      if (row.disabled !== undefined) {
        if (typeof row.disabled !== 'boolean') throw new MigrationError('invalid-legacy-config', 'legacy disabled flag must be a boolean at rows[' + index + ']')
        rec.enabled = !row.disabled
      }
      const cfg = configOf(row.config, 'rows[' + index + '].config')
      rec.config = { ...rec.config, ...cfg }
    }
  })
  return found
}

function readManifest(manifestFile, fsImpl) {
  let st
  try { st = fsImpl.lstatSync(manifestFile) } catch (error) {
    if (error && error.code === 'ENOENT') return null
    throw new MigrationError('invalid-manifest', 'profile package.json is not readable')
  }
  if (st.isSymbolicLink() || !st.isFile()) throw new MigrationError('invalid-manifest', 'profile package.json is not a regular file')
  if (st.size > MAX_MANIFEST_BYTES) throw new MigrationError('invalid-manifest', 'profile package.json is too large')
  const bytes = fsImpl.readFileSync(manifestFile)
  let text = bytes.toString(TEXT_ENCODING)
  const bom = text.charCodeAt(0) === 0xFEFF
  if (bom) text = text.slice(1)
  let doc
  try { doc = JSON.parse(text) } catch { throw new MigrationError('invalid-manifest', 'profile package.json is not valid JSON') }
  if (!isPlainObject(doc)) throw new MigrationError('invalid-manifest', 'profile package.json must be an object')
  for (const key of ['dependencies', 'devDependencies']) {
    if (doc[key] !== undefined && !isPlainObject(doc[key])) throw new MigrationError('invalid-manifest', 'profile package.json ' + key + ' must be an object')
  }
  return { bytes, doc }
}

function discoverLinks(profileDir, defs, fsImpl) {
  const found = []
  const nm = path.join(profileDir, 'node_modules')
  let entries
  try { entries = fsImpl.readdirSync(nm, { withFileTypes: true }) } catch (error) {
    if (error && error.code === 'ENOENT') return found
    throw error
  }
  const byName = new Map(entries.map((e) => [typeof e === 'string' ? e : e.name, e]))
  for (const def of defs) {
    const ent = byName.get(def.dir)
    if (!ent) continue
    const link = path.join(nm, def.dir)
    let st
    try { st = fsImpl.lstatSync(link) } catch (error) { if (error && error.code === 'ENOENT') continue; throw error }
    // Windows junctions may be reported as directories by lstat; the parent
    // directory entry still flags them as links.
    if (!st.isSymbolicLink() && !(ent && typeof ent.isSymbolicLink === 'function' && ent.isSymbolicLink())) continue
    found.push({ id: def.id, dir: def.dir, link, target: readLinkTarget(link, fsImpl) })
  }
  return found
}

function readLinkTarget(link, fsImpl) {
  try { return fsImpl.readlinkSync(link) } catch (error) {
    // Junctions on some Windows setups refuse readlinkSync; native realpath
    // resolves the link destination.
    const native = fsImpl.realpathSync && fsImpl.realpathSync.native
    if (typeof native === 'function') return native.call(fsImpl.realpathSync, link)
    throw error
  }
}

function removeLinkOnDisk(link, fsImpl) {
  const st = fsImpl.lstatSync(link)
  if (st.isSymbolicLink()) fsImpl.unlinkSync(link)
  else if (st.isDirectory()) fsImpl.rmdirSync(link)
  else fsImpl.unlinkSync(link)
}

// ---------------------------------------------------------------------------
// Surgical YAML row removal (preserves every unrelated byte: comments, flow,
// spacing, CRLF, official rows).
// ---------------------------------------------------------------------------

function splitRawLines(text) {
  const lines = []
  let pos = 0
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos)
    if (nl === -1) {
      lines.push({ start: pos, raw: text.slice(pos), body: text.slice(pos).replace(/\r$/, '') })
      break
    }
    const raw = text.slice(pos, nl + 1)
    lines.push({ start: pos, raw, body: raw.replace(/\r?\n$/, '') })
    pos = nl + 1
  }
  return lines
}

const indentOf = (body) => {
  const m = /^[ \t]*/.exec(body)
  return m ? m[0].length : 0
}
const isBlank = (body) => /^[ \t]*$/.test(body)
const isSeparatorLine = (body) => isBlank(body) || /^#/.test(body) || /^(?:---|\.\.\.)(?:[ \t]|$)/.test(body) || /^%/.test(body)
const isDashLine = (body) => /^-(?:[ \t]|$)/.test(body)

function planPatchSurgery({ patch, rowsAfter, defs }) {
  const text = patch.text
  const rows = patch.rows
  const known = new Set(defs.map((d) => d.id))
  const lines = splitRawLines(text)
  const starts = []
  for (let i = 0; i < lines.length; i++) if (isDashLine(lines[i].body)) starts.push(i)
  if (starts.length !== rows.length) {
    throw new MigrationError('patch-unlocatable', 'legacy patch rows cannot be located safely for surgical removal')
  }
  // Raw span [s,e) of every top-level item, excluding trailing blank lines,
  // top-level comments and document markers (they belong to nobody).
  const rowSpans = starts.map((s, k) => {
    let e = k + 1 < starts.length ? starts[k + 1] : lines.length
    while (e > s + 1 && isSeparatorLine(lines[e - 1].body)) e--
    return [s, e]
  })
  const removedLines = new Set()
  const addSpan = (s, e) => { for (let i = s; i < e; i++) removedLines.add(i) }

  const locateInsertItems = (rowIndex, row) => {
    const [s, e] = rowSpans[rowIndex]
    let keyLine = -1
    let keyIndent = -1
    // Two block forms are supported for the `insert` key of a row:
    //   - insert:        (key written inline after the item dash)
    //     - id: ...
    // and
    //   - id: ...        (key written as a nested mapping entry)
    //     insert:
    //       - id: ...
    const inlineDash = /^([ \t]*)-(?:[ \t]+)insert[ \t]*:[ \t]*(?:#.*)?$/.exec(lines[s].body)
    if (inlineDash) {
      keyLine = s
      keyIndent = inlineDash[1].length
    } else {
      for (let i = s + 1; i < e; i++) {
        const m = /^([ \t]+)insert[ \t]*:[ \t]*(?:#.*)?$/.exec(lines[i].body)
        if (m) { keyLine = i; keyIndent = m[1].length; break }
      }
    }
    if (keyLine === -1) {
      throw new MigrationError('patch-unlocatable', 'legacy patch insert row is not in a removable block form')
    }
    // Find the block-sequence region of `insert:`.
    let regionEnd = e
    let itemIndent = -1
    for (let i = keyLine + 1; i < e; i++) {
      const body = lines[i].body
      if (isBlank(body)) continue
      if (/^[ \t]*#/.test(body)) continue
      const ind = indentOf(body)
      if (ind <= keyIndent) { regionEnd = i; break }
      if (itemIndent === -1) {
        const m = /^([ \t]+)-(?:[ \t]|$)/.exec(body)
        if (!m) throw new MigrationError('patch-unlocatable', 'legacy patch insert sequence is not in a removable block form')
        itemIndent = m[1].length
      }
      if (ind === itemIndent && !/^[ \t]+-(?:[ \t]|$)/.test(body)) {
        throw new MigrationError('patch-unlocatable', 'legacy patch insert sequence is not in a removable block form')
      }
      if (ind < itemIndent) {
        throw new MigrationError('patch-unlocatable', 'legacy patch insert sequence is ambiguous')
      }
    }
    if (itemIndent === -1) throw new MigrationError('patch-unlocatable', 'legacy patch insert sequence is empty or unreadable')
    const itemStarts = []
    for (let i = keyLine + 1; i < regionEnd; i++) {
      const body = lines[i].body
      if (isBlank(body) || /^[ \t]*#/.test(body)) continue
      if (indentOf(body) === itemIndent && /^[ \t]+-(?:[ \t]|$)/.test(body)) itemStarts.push(i)
    }
    if (itemStarts.length !== row.insert.length) {
      throw new MigrationError('patch-unlocatable', 'legacy patch insert items cannot be matched safely')
    }
    const spans = itemStarts.map((st, k) => {
      let en = k + 1 < itemStarts.length ? itemStarts[k + 1] : regionEnd
      while (en > st + 1) {
        const body = lines[en - 1].body
        if (isBlank(body) || (/^[ \t]*#/.test(body) && indentOf(body) <= itemIndent)) en--
        else break
      }
      return [st, en]
    })
    return spans
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]
    if (!isPlainObject(row)) continue
    if (typeof row.id === 'string' && known.has(row.id)) {
      const [s, e] = rowSpans[i]
      addSpan(s, e)
      continue
    }
    if (!Array.isArray(row.insert) || row.insert.length === 0) continue
    const managedIdx = []
    row.insert.forEach((item, idx) => {
      if (isPlainObject(item) && typeof item.id === 'string' && known.has(item.id)) managedIdx.push(idx)
    })
    if (managedIdx.length === 0) continue
    if (managedIdx.length === row.insert.length) {
      const [s, e] = rowSpans[i]
      addSpan(s, e)
      continue
    }
    const spans = locateInsertItems(i, row)
    for (const idx of managedIdx) addSpan(spans[idx][0], spans[idx][1])
  }
  if (removedLines.size === 0) throw new MigrationError('patch-unlocatable', 'legacy patch rows could not be located')
  let newText = ''
  for (let i = 0; i < lines.length; i++) if (!removedLines.has(i)) newText += lines[i].raw
  // Semantic proof: the surgically edited text must parse to exactly what
  // host-core.removeManaged produces for every managed id.
  let reparsed
  try { reparsed = newText.trim() === '' || newText.trim() === '[]' ? [] : patch.engine.loadText(newText) } catch {
    throw new MigrationError('patch-unlocatable', 'surgical patch edit could not be verified')
  }
  if (!Array.isArray(reparsed) || !deepEqual(reparsed, rowsAfter)) {
    throw new MigrationError('patch-unlocatable', 'surgical patch edit does not match the expected managed-row removal')
  }
  return { newText }
}

// ---------------------------------------------------------------------------
// Backups (managed items only, always sanitized — never unrelated content)
// ---------------------------------------------------------------------------

function buildSanitizedFeaturesDoc(v1Features, defs, sensitive) {
  const out = { version: 1, updatedAt: 'sanitized', features: {} }
  for (const def of defs) {
    if (!hasOwn(v1Features, def.id)) continue
    const rec = v1Features[def.id]
    const schema = DEFAULT_FEATURE_SCHEMAS[def.id]
    const handler = sensitive[def.id]
    const redacted = schema ? redactSettings(schema, rec.config, { sensitive: handler, featureId: def.id }) : {}
    out.features[def.id] = { enabled: rec.enabled, config: redacted }
  }
  return out
}

function copyManagedEntry(entry, known, sensitive) {
  const out = { id: entry.id }
  if (typeof entry.disabled === 'boolean') out.disabled = entry.disabled
  if (hasOwn(entry, 'config')) {
    const raw = entry.config
    const schema = DEFAULT_FEATURE_SCHEMAS[entry.id]
    out.config = (isPlainObject(raw) && schema)
      ? redactSettings(schema, raw, { sensitive: sensitive[entry.id], featureId: entry.id })
      : {}
  }
  return out
}

// Extract ONLY the managed rows/items that this migration removes, with their
// configs redacted. Unrelated rows, comments and flow style never enter backups.
function extractManagedBackupRows(rows, defs, sensitive) {
  const known = new Set(defs.map((d) => d.id))
  const out = []
  for (const row of rows) {
    if (!isPlainObject(row)) continue
    if (typeof row.id === 'string' && known.has(row.id)) {
      out.push(copyManagedEntry(row, known, sensitive))
      continue
    }
    if (!Array.isArray(row.insert)) continue
    const managed = row.insert.filter((item) => isPlainObject(item) && typeof item.id === 'string' && known.has(item.id))
    if (managed.length === 0) continue
    const allManaged = managed.length === row.insert.length
    out.push({ insert: (allManaged ? row.insert : managed).map((item) => copyManagedEntry(item, known, sensitive)) })
  }
  return out
}

function writeBackups({ tx, pmDir, fsImpl, now, legacy, manifest, patch, sensitive, defs, depRemovals }) {
  if (!legacy.hasAnything) return null
  const stamp = isoNow(now).replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex')
  const backupDir = path.join(pmDir, 'migration-backups', stamp)
  const files = []
  try {
    const put = (name, content) => {
      const buf = tx.writeNew(path.join(backupDir, name), content)
      files.push({ name, bytes: buf.length, sha256: sha256(buf), sanitized: true })
    }
    if (legacy.stateV1) {
      const doc = buildSanitizedFeaturesDoc(legacy.stateV1, defs, sensitive)
      if (legacy.stateUpdatedAt) doc.updatedAt = legacy.stateUpdatedAt
      put('features.json', JSON.stringify(doc, null, 2) + '\n')
    }
    if (patch.rows.length > 0) {
      const managedRows = extractManagedBackupRows(patch.rows, defs, sensitive)
      if (managedRows.length > 0) put('cordis.patch.yml', patch.engine.dumpText(managedRows))
    }
    if (depRemovals.length > 0 && manifest) {
      const removed = {}
      const deps = {}
      const devDeps = {}
      for (const dir of depRemovals) {
        if (manifest.doc.dependencies && hasOwn(manifest.doc.dependencies, dir)) deps[dir] = manifest.doc.dependencies[dir]
        if (manifest.doc.devDependencies && hasOwn(manifest.doc.devDependencies, dir)) devDeps[dir] = manifest.doc.devDependencies[dir]
      }
      if (Object.keys(deps).length > 0) removed.dependencies = deps
      if (Object.keys(devDeps).length > 0) removed.devDependencies = devDeps
      if (Object.keys(removed).length > 0) put('package.json', JSON.stringify(removed, null, 2) + '\n')
    }
    const meta = {
      version: 1,
      at: isoNow(now),
      files: files.map((f) => ({ name: f.name, bytes: f.bytes, sha256: f.sha256, sanitized: f.sanitized })),
    }
    put('manifest.json', JSON.stringify(meta, null, 2) + '\n')
    // Verify every backup copy before we touch any original.
    for (const f of files) {
      const back = fsImpl.readFileSync(path.join(backupDir, f.name))
      if (sha256(back) !== f.sha256) throw new Error('backup verification failed')
    }
    const metaBack = JSON.parse(fsImpl.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'))
    if (!metaBack || metaBack.version !== 1 || !Array.isArray(metaBack.files) || metaBack.files.length !== files.length - 1) {
      throw new Error('backup manifest verification failed')
    }
    return backupDir
  } catch (error) {
    if (error instanceof MigrationError) throw error
    throw new MigrationError('backup-failed', 'failed to write sanitized migration backup')
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

// v1 feature state could persist the normalized notify-hub view. In that view
// `rules[].email.passConfigured` is a display-only boolean derived from the
// stored password/reference; it is not an option of the current config schema.
// Drop only that known legacy marker on a copied migration value. The legacy
// file and sanitized backup keep their original bytes, and every other unknown
// field (or a non-boolean value masquerading as the marker) is still rejected.
function prepareLegacyDisplayFields(featureId, value) {
  if (featureId !== 'notify-hub' || !isPlainObject(value) || !Array.isArray(value.rules)) return value
  let changed = false
  const rules = value.rules.map((rule) => {
    if (!isPlainObject(rule) || !isPlainObject(rule.email)) return rule
    if (!hasOwn(rule.email, 'passConfigured') || typeof rule.email.passConfigured !== 'boolean') return rule
    changed = true
    const email = { ...rule.email }
    delete email.passConfigured
    return { ...rule, email }
  })
  return changed ? { ...value, rules } : value
}

export async function migrateLegacyFeatureState(options = {}) {
  const defs = Array.isArray(options.featureDefs) ? options.featureDefs : FEATURE_DEFS
  const fsImpl = options.fsImpl || fs
  const now = options.now || Date.now
  const store = options.store
  const sensitive = isPlainObject(options.sensitive) ? options.sensitive : {}
  const profileDir = options.profileDir
  const patchFile = options.patchFile
  const manifestFile = options.manifestFile
  const stateFile = options.stateFile || path.join(profileDir, '.plugin-manager', 'features.json')
  const pmDir = path.dirname(stateFile)
  const orderedIds = defs.map((d) => d.id)

  // ---- state document (v2 => zero-write fast path) ----
  let state
  try {
    state = readStateDoc(stateFile, fsImpl)
  } catch (error) {
    return blockedResult(safeErrorInfo(error))
  }
  if (state.kind === 'parsed') {
    if (state.doc.version === 2) {
      try {
        const switches = parseV2(state.doc, defs)
        return { ok: true, migration: 'state-file', rows: [], keys: [], conflicts: [], backupDir: null, backups: [], switches }
      } catch (error) {
        return blockedResult(safeErrorInfo(error))
      }
    }
    if (state.doc.version !== 1) {
      return blockedResult({ code: 'unsupported-state-version', message: 'unsupported feature state version' })
    }
  }

  // ---- read-only preflight (no mutation at all in this section) ----
  let v1Features = null
  let legacyRows = []
  let patch = { exists: false, text: null, bytes: null, rows: [], engine: null }
  let manifest = null
  let links = []
  const mergedLegacy = new Map() // id -> raw legacy fields (NEVER projected/dropped)
  const conflicts = []
  try {
    if (state.kind === 'parsed') v1Features = parseV1(state.doc, defs)
    patch = readLegacyPatchRows(patchFile, profileDir, fsImpl)
    legacyRows = extractLegacyRows(patch.rows, defs)
    manifest = readManifest(manifestFile, fsImpl)
    links = discoverLinks(profileDir, defs, fsImpl)
  } catch (error) {
    return blockedResult(safeErrorInfo(error, 'invalid-legacy-state'))
  }

  // ---- merge per feature / per field, new config-file values win ----
  for (const id of orderedIds) {
    const schema = DEFAULT_FEATURE_SCHEMAS[id]
    const v1rec = v1Features && hasOwn(v1Features, id) ? v1Features[id] : null
    const patchRec = legacyRows.get(id) || null
    let newStored = null
    try { newStored = store && typeof store.read === 'function' ? store.read(id).stored : null } catch (error) {
      const info = safeErrorInfo(error, 'invalid-config-state')
      info.featureId = id
      return blockedResult(info)
    }
    const v1Fields = v1rec ? v1rec.config : {}
    const patchFields = patchRec ? patchRec.config : {}
    const keys = new Set([...Object.keys(v1Fields), ...Object.keys(patchFields)])
    const merged = {}
    for (const field of keys) {
      const hasV1 = hasOwn(v1Fields, field)
      const hasPatch = hasOwn(patchFields, field)
      const hasNew = newStored && hasOwn(newStored, field)
      const v1Value = hasV1 ? v1Fields[field] : undefined
      const patchValue = hasPatch ? patchFields[field] : undefined
      if (hasV1 || hasPatch) merged[field] = hasV1 ? v1Value : patchValue
      let chosen = null
      let chosenValue
      if (hasNew) { chosen = 'config-file'; chosenValue = newStored[field] }
      else if (hasV1) { chosen = 'v1-state-file'; chosenValue = v1Value }
      else if (hasPatch) { chosen = 'legacy-rows'; chosenValue = patchValue }
      if (!chosen) continue
      const present = []
      if (hasNew) present.push(['config-file', newStored[field]])
      if (hasV1) present.push(['v1-state-file', v1Value])
      if (hasPatch) present.push(['legacy-rows', patchValue])
      const sources = present.map((p) => p[0])
      const discarded = []
      for (const [source, value] of present) {
        if (source === chosen) continue
        if (!deepEqual(value, chosenValue)) discarded.push(source)
      }
      if (present.length > 1 && discarded.length > 0) {
        conflicts.push({ id, field, reason: 'different-value', chosen, discarded, sources })
      }
    }
    if (Object.keys(merged).length > 0) mergedLegacy.set(id, merged)
  }

  // ---- sensitive + strict schema preflight (still read-only) ----
  // Legacy fields are validated as-is, except for the explicitly recognized
  // notify-hub display-only marker removed on a copy above. Unknown keys are
  // REJECTED here and never silently dropped. Nothing has been written yet.
  const migratedById = new Map()
  for (const id of orderedIds) {
    if (!mergedLegacy.has(id)) continue
    const schema = DEFAULT_FEATURE_SCHEMAS[id]
    if (!schema) {
      return blockedResult({ code: 'missing-schema', message: 'no schema registered for feature: ' + id, featureId: id })
    }
    const handler = sensitive[id]
    try {
      const legacyValue = prepareLegacyDisplayFields(id, mergedLegacy.get(id))
      const migrated = migrateSensitiveSettings(schema, legacyValue, { featureId: id, sensitive: handler })
      validateSettings(schema, migrated, { featureId: id, sensitive: handler })
      migratedById.set(id, migrated)
    } catch (error) {
      const info = safeErrorInfo(error, 'invalid-legacy-config')
      info.featureId = id
      return blockedResult(info)
    }
  }

  // ---- manifest cleanup preview ----
  const depRemovals = []
  if (manifest && manifest.doc) {
    for (const def of defs) {
      const deps = manifest.doc.dependencies
      const devDeps = manifest.doc.devDependencies
      if ((deps && hasOwn(deps, def.dir)) || (devDeps && hasOwn(devDeps, def.dir))) depRemovals.push(def.dir)
    }
  }

  // ---- patch cleanup preview (semantic) + locate surgical spans ----
  let rowsAfter = patch.rows
  const removedRowIds = []
  if (patch.engine) {
    for (const def of defs) {
      const next = removeManaged(rowsAfter, def.id)
      if (!deepEqual(next, rowsAfter)) removedRowIds.push(def.id)
      rowsAfter = next
    }
  }
  let patchPlan = null
  if (removedRowIds.length > 0) {
    try {
      patchPlan = planPatchSurgery({ patch, rowsAfter, defs })
    } catch (error) {
      return blockedResult(safeErrorInfo(error, 'patch-unlocatable'))
    }
  }

  const hasLegacy = Boolean(
    (v1Features && Object.keys(v1Features).length > 0)
    || legacyRows.size > 0
    || depRemovals.length > 0
    || links.length > 0,
  )

  // ---- fresh profile: only write the v2 switches doc ----
  const switchesDoc = (switches) => JSON.stringify({ version: 2, updatedAt: isoNow(now), switches }, null, 2) + '\n'
  if (state.kind === 'none' && !hasLegacy) {
    const switches = normalizeSwitches({}, defs)
    const text = switchesDoc(switches)
    const tx = createTransaction(fsImpl)
    try {
      tx.writeAtomicChecked(stateFile, text, null, 'state-write-failed')
    } catch (error) {
      const rb = tx.rollback()
      if (error instanceof MigrationError && error.code === 'state-write-failed') {
        return blockedResult({ code: 'state-write-failed', message: 'failed to write feature state' })
      }
      return blockedResult({ code: 'state-write-failed', message: 'failed to write feature state' }, { rollbackFailed: rb.errors.length > 0, rollbackErrors: rb.errors })
    }
    return { ok: true, migration: 'fresh', rows: [], keys: [], conflicts: [], backupDir: null, backups: [], switches }
  }

  // ---- switches: per feature, the v1 state file wins when it records that
  // feature; features it never recorded fall back to the legacy patch row.
  let switches = {}
  for (const def of defs) {
    if (v1Features && hasOwn(v1Features, def.id)) switches[def.id] = v1Features[def.id].enabled === true
    else switches[def.id] = legacyRows.has(def.id) ? legacyRows.get(def.id).enabled === true : false
  }

  // ---- mutations start here; everything is journaled per file ----
  const tx = createTransaction(fsImpl)
  const imported = []
  const skipped = []
  let backupDir = null
  let failure = null
  let currentId = null
  const stateExpectedHash = state.kind === 'parsed' ? sha256(state.bytes) : null
  const manifestExpectedHash = manifest ? sha256(manifest.bytes) : null

  try {
    // ---- minimal, sanitized backups (managed items only) ----
    try {
      backupDir = writeBackups({
        tx, pmDir, fsImpl, now, sensitive, defs, manifest, patch, depRemovals,
        legacy: {
          hasAnything: hasLegacy,
          stateV1: v1Features,
          stateUpdatedAt: state.kind === 'parsed' && typeof state.doc.updatedAt === 'string' ? state.doc.updatedAt : undefined,
        },
      })
    } catch (error) {
      throw error instanceof MigrationError ? error : new MigrationError('backup-failed', 'failed to write sanitized migration backup')
    }

    // ---- import legacy config fields one feature at a time ----
    for (const id of orderedIds) {
      if (!migratedById.has(id)) continue
      currentId = id
      let current
      try { current = store.read(id) } catch (error) {
        throw new MigrationError('invalid-config-state', 'failed to read current config for ' + id, { featureId: id })
      }
      let res
      try {
        res = await tx.importOnce({
          store, id, values: migratedById.get(id), expectedRevision: current.revision, pmDir,
        })
      } catch (error) {
        const info = safeErrorInfo(error, 'import-failed')
        throw new MigrationError(info.code, info.message, { featureId: id, field: info.field })
      }
      imported.push({ id, fields: Array.isArray(res.importedFields) ? res.importedFields : [] })
      skipped.push({ id, fields: Array.isArray(res.skippedFields) ? res.skippedFields : [] })
    }
    currentId = null

    // ---- surgically remove managed patch rows, preserving every other byte ----
    if (removedRowIds.length > 0 && patchPlan) {
      const bytes = Buffer.from(patchPlan.newText, TEXT_ENCODING)
      tx.writeAtomicChecked(patchFile, bytes, sha256(patch.bytes), 'patch-write-failed')
    }

    // ---- rewrite manifest (only builtin feature deps removed) ----
    if (depRemovals.length > 0 && manifest) {
      const nextDoc = JSON.parse(JSON.stringify(manifest.doc))
      for (const dir of depRemovals) {
        if (nextDoc.dependencies && hasOwn(nextDoc.dependencies, dir)) delete nextDoc.dependencies[dir]
        if (nextDoc.devDependencies && hasOwn(nextDoc.devDependencies, dir)) delete nextDoc.devDependencies[dir]
      }
      const text = JSON.stringify(nextDoc, null, 2) + '\n'
      tx.writeAtomicChecked(manifestFile, Buffer.from(text, TEXT_ENCODING), manifestExpectedHash, 'manifest-write-failed')
    }

    // ---- remove builtin node_modules links ----
    for (const link of links) tx.removeLink(link)

    // ---- atomically switch features.json to v2 ----
    const stateText = switchesDoc(switches)
    tx.writeAtomicChecked(stateFile, Buffer.from(stateText, TEXT_ENCODING), stateExpectedHash, 'state-switch-failed')

    return {
      ok: true,
      migration: 'legacy-imported',
      rows: removedRowIds,
      keys: depRemovals,
      conflicts,
      imported,
      skipped,
      backupDir,
      backups: backupDir ? [backupDir] : [],
      switches,
    }
  } catch (error) {
    failure = error
  }

  // ---- failure: journaled, concurrency-aware rollback ----
  const rb = tx.rollback()
  if (store && typeof store.reload === 'function') {
    for (const id of orderedIds) {
      try { store.reload(id) } catch { /* best effort */ }
    }
  }
  const info = failure instanceof MigrationError
    ? safeErrorInfo(failure)
    : { code: 'migration-failed', message: 'configuration migration failed' }
  if (currentId && !info.featureId) info.featureId = currentId
  return blockedResult(info, { rollbackFailed: rb.errors.length > 0, rollbackErrors: rb.errors, skippedConcurrent: rb.skipped, conflicts })
}

function blockedResult(error, extra = {}) {
  const out = {
    ok: false,
    migration: 'blocked',
    rows: [],
    keys: [],
    conflicts: [],
    backupDir: null,
    backups: [],
    error,
  }
  if (extra.rollbackFailed !== undefined) out.rollbackFailed = extra.rollbackFailed === true
  if (Array.isArray(extra.rollbackErrors)) out.rollbackErrors = extra.rollbackErrors
  if (Array.isArray(extra.skippedConcurrent)) out.skippedConcurrent = extra.skippedConcurrent
  if (Array.isArray(extra.conflicts)) out.conflicts = extra.conflicts
  return out
}

export const __migrationInternals = { MigrationError, createTransaction, planPatchSurgery }
