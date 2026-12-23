/**
 * 按 profile 分区的功能配置存储。
 *
 * 落盘位置：<profile>/.plugin-manager/config/<id>.json
 * 内容形状：{ "schemaVersion": 1, "settings": { ... } }
 *
 * 写入始终在进程内队列 + 磁盘锁文件保护下：锁内重读并校验修订，先备份旧
 * 文件并回读校验，再写同目录受限暂存文件、刷盘、复核目标指纹、原子替换、
 * 回读校验。任何一步失败都不会用未验证的新内容覆盖最后有效配置。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {
  CONFIG_SCHEMA_VERSION,
  DEFAULT_FEATURE_SCHEMAS,
  FEATURE_IDS,
  RESOURCE_LIMITS,
  RESOURCE_WHITELIST,
  deepClone,
  deepEqual,
  defaultSettings,
  effectiveSettings,
  isPlainObject,
  migrateSensitiveSettings,
  normalizeFeatureId,
  redactSettings,
  validateSchemaFields,
  validateSettings,
} from './config-schema.js'

export const EMPTY_REVISION = 'empty'

// Non-enumerable write receipt attached to importOnce results (and to the
// error it throws). It is recorded INSIDE the write lock and contains the
// exact before/after bytes of every file this call wrote, the backup copies
// this call created itself, and the directories this call created. Callers
// that must undo our writes later (the legacy migration transaction) consume
// this receipt instead of guessing ownership from directory diffs or by
// re-reading files after the lock is released. Because the property is a
// non-enumerable symbol it never leaks through JSON responses, Object.keys or
// object spread.
export const CONFIG_WRITE_RECEIPT = Symbol.for('dsh-plugin-manager.config-store.write-receipt')

function tapWriteReceipt(receipt, kind, file, before, after) {
  if (!receipt) return
  receipt.writes.push({
    kind,
    path: file,
    before: before === null || before === undefined ? null : Buffer.from(before),
    after: after === null || after === undefined ? null : Buffer.from(after),
  })
}

function attachWriteReceipt(target, receipt) {
  if (target === null || (typeof target !== 'object' && typeof target !== 'function')) return target
  Object.defineProperty(target, CONFIG_WRITE_RECEIPT, {
    value: receipt,
    enumerable: false,
    configurable: true,
    writable: false,
  })
  return target
}

const CONFIG_MAX_BYTES = 512 * 1024
const IMPORT_STATE_MAX_BYTES = 256 * 1024

export class ConfigStoreError extends Error {
  constructor(code, message, extra = {}) {
    super(message)
    this.name = 'ConfigStoreError'
    this.code = code
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined && !(key in this)) this[key] = value
    }
  }
}

export function sha256Revision(bytes) {
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(String(bytes), 'utf8')
  return `sha256:${crypto.createHash('sha256').update(buffer).digest('hex')}`
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function toStoreError(error, fallbackCode = 'invalid-settings', fallbackMessage = 'invalid settings') {
  if (error instanceof ConfigStoreError) return error
  if (error && typeof error.code === 'string'
    && (error.code === 'invalid-settings'
      || error.code === 'invalid-schema'
      || error.code.startsWith('sensitive-'))) {
    return new ConfigStoreError(
      error.code,
      typeof error.message === 'string' ? error.message : fallbackMessage,
      error.field !== undefined ? { field: error.field } : {},
    )
  }
  return new ConfigStoreError(fallbackCode, fallbackMessage)
}

export function createConfigStore(options = {}) {
  if (!isPlainObject(options)) throw new ConfigStoreError('invalid-profile', 'options must be an object')
  const fsImpl = options.fs || fs
  if (typeof options.profileDir !== 'string' || options.profileDir.trim() === '') {
    throw new ConfigStoreError('invalid-profile', 'profileDir must be an existing directory')
  }
  const profile = path.resolve(options.profileDir)
  let profileStat = null
  try {
    profileStat = fsImpl.statSync(profile)
  } catch {
    profileStat = null
  }
  if (!profileStat || !profileStat.isDirectory()) {
    throw new ConfigStoreError('invalid-profile', 'profileDir must be an existing directory')
  }

  const now = typeof options.now === 'function' ? options.now : Date.now
  const maxConfigBytes = Number.isFinite(options.maxConfigBytes) && options.maxConfigBytes > 0
    ? options.maxConfigBytes
    : CONFIG_MAX_BYTES
  const lockTimeoutMs = Number.isFinite(options.lockTimeoutMs) && options.lockTimeoutMs >= 0
    ? options.lockTimeoutMs
    : 5000
  const lockRetryMs = Number.isFinite(options.lockRetryMs) && options.lockRetryMs > 0
    ? options.lockRetryMs
    : 20
  const lockStaleMs = Number.isFinite(options.lockStaleMs) && options.lockStaleMs > 0
    ? options.lockStaleMs
    : 30000
  const resourceLimitOverrides = isPlainObject(options.resourceLimits) ? options.resourceLimits : {}

  /** @type {Map<string, {fields: Record<string, any>}>} */
  const schemas = new Map()
  for (const id of FEATURE_IDS) {
    schemas.set(id, { fields: { ...DEFAULT_FEATURE_SCHEMAS[id].fields } })
  }
  const registerFields = (id, fields) => {
    let validated
    try {
      validated = validateSchemaFields(fields)
    } catch (error) {
      throw toStoreError(error, 'invalid-schema', 'invalid schema')
    }
    const previous = schemas.get(id)
    schemas.set(id, { fields: { ...(previous ? previous.fields : {}), ...validated } })
  }
  if (options.schemas !== undefined) {
    if (!isPlainObject(options.schemas)) throw new ConfigStoreError('invalid-schema', 'schemas must be an object')
    for (const [rawId, extension] of Object.entries(options.schemas)) {
      const id = normalizeFeatureId(rawId)
      if (!id) throw new ConfigStoreError('invalid-id', 'invalid feature id in schemas')
      const fields = isPlainObject(extension) && isPlainObject(extension.fields) ? extension.fields : extension
      registerFields(id, fields)
    }
  }

  /** 敏感字段处理接口：{ isReference, redact?, migrate? }，按功能注册。 */
  const sensitiveHandlers = new Map()
  if (options.sensitive !== undefined) {
    if (!isPlainObject(options.sensitive)) throw new ConfigStoreError('invalid-handler', 'sensitive must be an object keyed by feature id')
    for (const [rawId, handler] of Object.entries(options.sensitive)) {
      const id = normalizeFeatureId(rawId)
      if (!id) throw new ConfigStoreError('invalid-id', 'invalid feature id in sensitive handlers')
      if (!schemas.has(id)) throw new ConfigStoreError('unknown-feature', `unknown feature "${id}"`)
      if (!handler || typeof handler !== 'object' || typeof handler.isReference !== 'function') {
        throw new ConfigStoreError('invalid-handler', 'sensitive handler requires isReference(value)')
      }
      if (handler.redact !== undefined && typeof handler.redact !== 'function') {
        throw new ConfigStoreError('invalid-handler', 'sensitive handler redact must be a function')
      }
      if (handler.migrate !== undefined && typeof handler.migrate !== 'function') {
        throw new ConfigStoreError('invalid-handler', 'sensitive handler migrate must be a function')
      }
      sensitiveHandlers.set(id, handler)
    }
  }

  /** 每功能最近一次读取/写入成功的状态缓存；describe 不重复读盘，reload 才刷新。 */
  const cache = new Map()
  /** 进程内写入队列。 */
  const queues = new Map()

  const featurePathSegments = (id) => ['.plugin-manager', 'config', `${id}.json`]

  function assertSegment(segment) {
    if (typeof segment !== 'string' || segment === '' || segment === '.' || segment === '..'
      || segment.includes('/') || segment.includes('\\') || segment.includes('\0')) {
      throw new ConfigStoreError('invalid-path', 'invalid config path segment')
    }
  }

  /** 逐级 lstat：任何一段是符号链接/目录联接都拒绝，缺失段返回 exists:false。 */
  function checkChain(segments, expect) {
    let current = profile
    for (let i = 0; i < segments.length; i += 1) {
      const segment = segments[i]
      assertSegment(segment)
      current = path.join(current, segment)
      let stat = null
      try {
        stat = fsImpl.lstatSync(current)
      } catch (error) {
        if (error && error.code === 'ENOENT') return { path: current, exists: false }
        throw new ConfigStoreError('invalid-path', 'failed to inspect config path')
      }
      if (isLinkEntry(current, stat)) {
        throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
      }
      const last = i === segments.length - 1
      if (!last) {
        if (!stat.isDirectory()) throw new ConfigStoreError('invalid-path', 'expected a directory in config path')
      } else if (expect === 'dir') {
        if (!stat.isDirectory()) throw new ConfigStoreError('invalid-path', 'expected a directory in config path')
      } else if (expect === 'file') {
        if (!stat.isFile()) throw new ConfigStoreError('invalid-path', 'expected a regular file in config path')
      }
    }
    return { path: current, exists: true }
  }

  /** 逐段安全创建目录；已存在的段必须不是链接。 */
  function ensureDirs(segments, receipt = null) {
    let current = profile
    for (const segment of segments) {
      assertSegment(segment)
      current = path.join(current, segment)
      let stat = null
      try {
        stat = fsImpl.lstatSync(current)
      } catch (error) {
        if (!error || error.code !== 'ENOENT') {
          throw new ConfigStoreError('write-failed', 'failed to create config directory')
        }
      }
      if (!stat) {
        let created = false
        try {
          fsImpl.mkdirSync(current, { mode: 0o700 })
          created = true
        } catch (error) {
          if (!error || error.code !== 'EEXIST') {
            throw new ConfigStoreError('write-failed', 'failed to create config directory')
          }
        }
        // Record the directory at the moment we created it (never inferred
        // later from a directory listing).
        if (created && receipt) receipt.dirs.push(current)
        try {
          stat = fsImpl.lstatSync(current)
        } catch {
          throw new ConfigStoreError('write-failed', 'failed to create config directory')
        }
      }
      if (isLinkEntry(current, stat)) {
        throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
      }
      if (!stat.isDirectory()) {
        throw new ConfigStoreError('write-failed', 'config path component is not a directory')
      }
    }
    return current
  }

  function lstatSafe(target) {
    try {
      return fsImpl.lstatSync(target)
    } catch {
      return null
    }
  }

  function realpathOf(target) {
    try {
      const fn = fsImpl.realpathSync
      if (typeof fn !== 'function') return null
      return typeof fn.native === 'function' ? fn.native(target) : fn(target)
    } catch {
      return null
    }
  }

  const profileReal = realpathOf(profile) || profile

  function canonicalForCompare(target) {
    let value = path.resolve(target)
    if (value.startsWith('\\\\?\\')) value = value.slice(4)
    return process.platform === 'win32' ? value.toLowerCase() : value
  }

  /**
   * 识别符号链接与 Windows 目录联接。
   * Windows 上 lstat 会把联接报告成普通目录，需同时看父目录的 Dirent，
   * 并核对 realpath 是否仍落在 profile 的预期路径下。
   */
  function isLinkEntry(target, stat = null) {
    if (stat && stat.isSymbolicLink()) return true
    const parent = path.dirname(target)
    const base = path.basename(target)
    try {
      const entries = fsImpl.readdirSync(parent, { withFileTypes: true })
      for (const entry of entries) {
        const entryName = typeof entry === 'string' ? entry : entry.name
        const equal = process.platform === 'win32'
          ? entryName.toLowerCase() === base.toLowerCase()
          : entryName === base
        if (!equal) continue
        if (typeof entry !== 'string' && entry.isSymbolicLink()) return true
        break
      }
    } catch {
      // 父目录不存在或不可读时交给 realpath/lstat 判断
    }
    const real = realpathOf(target)
    if (real !== null) {
      const relative = path.relative(profile, target)
      if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
        const expected = path.join(profileReal, relative)
        if (canonicalForCompare(real) !== canonicalForCompare(expected)) return true
      }
    }
    return false
  }

  function fsyncDirBestEffort(dir) {
    let fd = null
    try {
      fd = fsImpl.openSync(dir, 'r')
      fsImpl.fsyncSync(fd)
    } catch {
      // 部分平台/文件系统不支持目录 fsync；文件本身已 fsync。
    } finally {
      if (fd !== null) {
        try {
          fsImpl.closeSync(fd)
        } catch {
          // 忽略关闭失败
        }
      }
    }
  }

  function requireFeature(raw) {
    const id = normalizeFeatureId(raw)
    if (!id) throw new ConfigStoreError('invalid-id', 'invalid feature id')
    if (!schemas.has(id)) throw new ConfigStoreError('unknown-feature', `unknown feature "${id}"`)
    return id
  }

  function handlerFor(id) {
    return sensitiveHandlers.get(id)
  }

  function parseConfigBytes(id, schema, bytes) {
    const revision = sha256Revision(bytes)
    let text = bytes.toString('utf8')
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1)
    let raw
    try {
      raw = JSON.parse(text)
    } catch {
      throw new ConfigStoreError('invalid-config', 'config file is not valid JSON')
    }
    if (!isPlainObject(raw)) throw new ConfigStoreError('invalid-config', 'config file must contain an object')
    if (!hasOwn(raw, 'schemaVersion')) throw new ConfigStoreError('invalid-config', 'config file is missing schemaVersion')
    if (raw.schemaVersion !== CONFIG_SCHEMA_VERSION) {
      throw new ConfigStoreError('unsupported-version', 'unsupported config schemaVersion')
    }
    for (const key of Object.keys(raw)) {
      if (key !== 'schemaVersion' && key !== 'settings') {
        throw new ConfigStoreError('invalid-config', 'config file has unexpected top-level keys')
      }
    }
    if (!hasOwn(raw, 'settings') || !isPlainObject(raw.settings)) {
      throw new ConfigStoreError('invalid-config', 'config file settings must be an object')
    }
    let stored
    try {
      stored = validateSettings(schema, raw.settings, { sensitive: handlerFor(id), featureId: id })
    } catch (error) {
      throw toStoreError(error)
    }
    return { exists: true, revision, bytes, stored }
  }

  function readDiskState(id) {
    const schema = schemas.get(id)
    const chain = checkChain(featurePathSegments(id), 'file')
    if (!chain.exists) return { exists: false, revision: EMPTY_REVISION, bytes: null, stored: {} }
    let stat
    try {
      stat = fsImpl.lstatSync(chain.path)
    } catch {
      throw new ConfigStoreError('invalid-config', 'failed to inspect config file')
    }
    if (isLinkEntry(chain.path, stat)) {
      throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
    }
    if (!stat.isFile()) throw new ConfigStoreError('invalid-config', 'config path is not a regular file')
    if (stat.size > maxConfigBytes) throw new ConfigStoreError('invalid-config', 'config file exceeds size limit')
    let bytes
    try {
      bytes = fsImpl.readFileSync(chain.path)
    } catch {
      throw new ConfigStoreError('invalid-config', 'failed to read config file')
    }
    if (bytes.length > maxConfigBytes) throw new ConfigStoreError('invalid-config', 'config file exceeds size limit')
    return parseConfigBytes(id, schema, bytes)
  }

  function cachedState(id) {
    if (cache.has(id)) return cache.get(id)
    const state = readDiskState(id)
    cache.set(id, state)
    return state
  }

  function describeState(id, state, { redact = true } = {}) {
    const schema = schemas.get(id)
    const handler = handlerFor(id)
    const effective = effectiveSettings(schema, state.stored)
    const defaults = defaultSettings(schema)
    return {
      id,
      revision: state.revision,
      source: state.exists ? 'file' : 'default',
      exists: state.exists,
      schemaVersion: CONFIG_SCHEMA_VERSION,
      settings: redact
        ? redactSettings(schema, effective, { sensitive: handler, featureId: id })
        : effective,
      defaults: redact
        ? redactSettings(schema, defaults, { sensitive: handler, featureId: id })
        : defaults,
      overriddenKeys: Object.keys(state.stored),
      refreshRequired: false,
    }
  }

  function buildWriteResult(id, state, { changed, refreshRequired, backup = null, extra = {} } = {}) {
    return {
      ok: true,
      ...describeState(id, state),
      changed: changed === true,
      refreshRequired: refreshRequired === true,
      backup: backup || null,
      ...extra,
    }
  }

  function pruneStored(schema, stored) {
    const out = {}
    for (const [key, value] of Object.entries(stored)) {
      const field = schema.fields[key]
      if (!field) continue
      if (hasOwn(field, 'default') && deepEqual(value, field.default)) continue
      out[key] = value
    }
    return out
  }

  function assertExpectedRevision(expectedRevision, current) {
    if (expectedRevision !== current.revision) {
      throw new ConfigStoreError('revision-conflict', 'config revision is stale; reload required', {
        currentRevision: current.revision,
      })
    }
  }

  function requireExpectedRevision(optionsArg) {
    const expected = optionsArg && optionsArg.expectedRevision
    if (typeof expected !== 'string' || expected.length === 0 || expected.length > 256) {
      throw new ConfigStoreError('revision-required', 'expectedRevision is required')
    }
    return expected
  }

  function requirePlainObject(value) {
    if (!isPlainObject(value)) throw new ConfigStoreError('invalid-settings', 'settings must be a plain object')
    return value
  }

  // ---------------------------------------------------------------------------
  // 锁
  // ---------------------------------------------------------------------------

  async function acquireDiskLock(id, receipt = null) {
    ensureDirs(['.plugin-manager', 'locks'], receipt)
    const lockFile = path.join(profile, '.plugin-manager', 'locks', `${id}.lock`)
    const deadline = Date.now() + lockTimeoutMs
    for (;;) {
      const existing = lstatSafe(lockFile)
      if (existing && isLinkEntry(lockFile, existing)) {
        throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
      }
      if (existing && !existing.isFile()) {
        throw new ConfigStoreError('lock-failed', 'config lock path is not a regular file')
      }
      try {
        const fd = fsImpl.openSync(lockFile, 'wx', 0o600)
        try {
          const payload = Buffer.from(JSON.stringify({ pid: process.pid, at: new Date(now()).toISOString() }), 'utf8')
          fsImpl.writeSync(fd, payload)
        } finally {
          try {
            fsImpl.closeSync(fd)
          } catch {
            // 关闭失败不影响锁文件的归属判断
          }
        }
        return { file: lockFile }
      } catch (error) {
        if (!error || error.code !== 'EEXIST') {
          throw new ConfigStoreError('lock-failed', 'failed to acquire config lock')
        }
        const stat = lstatSafe(lockFile)
        if (stat && isLinkEntry(lockFile, stat)) {
          throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
        }
        if (stat && (Date.now() - stat.mtimeMs) > lockStaleMs) {
          try {
            fsImpl.unlinkSync(lockFile)
          } catch {
            // 另一个写者可能已清理；下一轮重试
          }
          continue
        }
        if (Date.now() >= deadline) {
          throw new ConfigStoreError('lock-timeout', 'timed out waiting for config lock')
        }
        await sleep(lockRetryMs)
      }
    }
  }

  function releaseDiskLock(lock) {
    try {
      fsImpl.unlinkSync(lock.file)
    } catch {
      // 锁已释放或进程退出时由过期清理接管
    }
  }

  async function withWriteLock(id, fn, receipt = null) {
    const previous = queues.get(id) || Promise.resolve()
    let release
    const hold = new Promise((resolve) => {
      release = resolve
    })
    queues.set(id, previous.then(() => hold))
    await previous
    let lock = null
    try {
      lock = await acquireDiskLock(id, receipt)
      return await fn()
    } finally {
      if (lock) releaseDiskLock(lock)
      release()
    }
  }

  // ---------------------------------------------------------------------------
  // 原子写、备份、回滚
  // ---------------------------------------------------------------------------

  /** 写入同目录临时文件 + fsync + 原子替换 + 回读；供导入记录/回滚等内部文件使用。 */
  function atomicWriteBytes(dir, target, bytes, prefix) {
    const tempName = `.${prefix}.tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`
    const temp = path.join(dir, tempName)
    let fd = null
    try {
      fd = fsImpl.openSync(temp, 'wx', 0o600)
      let offset = 0
      while (offset < bytes.length) {
        const written = fsImpl.writeSync(fd, bytes, offset, bytes.length - offset)
        if (!written) throw new Error('short write')
        offset += written
      }
      fsImpl.fsyncSync(fd)
      fsImpl.closeSync(fd)
      fd = null
      const existing = lstatSafe(target)
      if (existing && isLinkEntry(target, existing)) {
        throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
      }
      fsImpl.renameSync(temp, target)
      fsyncDirBestEffort(dir)
      let readBack = null
      try {
        readBack = fsImpl.readFileSync(target)
      } catch {
        readBack = null
      }
      if (!readBack || !readBack.equals(bytes)) {
        throw new ConfigStoreError('readback-mismatch', 'file read-back mismatch after atomic replace')
      }
    } catch (error) {
      if (fd !== null) {
        try {
          fsImpl.closeSync(fd)
        } catch {
          // 忽略关闭失败
        }
      }
      try {
        if (lstatSafe(temp)) fsImpl.unlinkSync(temp)
      } catch {
        // 忽略暂存清理失败
      }
      throw error
    }
  }

  function createBackup(id, bytes, revision, receipt = null) {
    try {
      const dir = ensureDirs(['.plugin-manager', 'config-backups', id], receipt)
      const stamp = new Date(now()).toISOString().replace(/[:.]/g, '-')
      const random = crypto.randomBytes(4).toString('hex')
      const revisionPart = revision.startsWith('sha256:') ? revision.slice(7, 19) : 'empty'
      const name = `${stamp}-${revisionPart}-${random}.json`
      const target = path.join(dir, name)
      const temp = path.join(dir, `.tmp-${process.pid}-${random}.json`)
      let fd = null
      try {
        fd = fsImpl.openSync(temp, 'wx', 0o600)
        let offset = 0
        while (offset < bytes.length) {
          const written = fsImpl.writeSync(fd, bytes, offset, bytes.length - offset)
          if (!written) throw new Error('short write')
          offset += written
        }
        fsImpl.fsyncSync(fd)
        fsImpl.closeSync(fd)
        fd = null
        // The copy is deterministic (same bytes we read inside the lock):
        // journal it just before it becomes visible at its final name.
        tapWriteReceipt(receipt, 'backup', target, null, bytes)
        fsImpl.renameSync(temp, target)
        fsyncDirBestEffort(dir)
      } catch (error) {
        if (fd !== null) {
          try {
            fsImpl.closeSync(fd)
          } catch {
            // 忽略关闭失败
          }
        }
        try {
          if (lstatSafe(temp)) fsImpl.unlinkSync(temp)
        } catch {
          // 忽略暂存清理失败
        }
        throw error
      }
      let readBack = null
      try {
        readBack = fsImpl.readFileSync(target)
      } catch {
        readBack = null
      }
      if (!readBack || !readBack.equals(bytes)) {
        try {
          fsImpl.unlinkSync(target)
        } catch {
          // 忽略损坏备份清理失败
        }
        throw new Error('backup read-back mismatch')
      }
      const sha256 = crypto.createHash('sha256').update(bytes).digest('hex')
      return { file: target, name, sha256, revision }
    } catch (error) {
      if (error instanceof ConfigStoreError && error.code === 'link-rejected') throw error
      throw new ConfigStoreError('backup-failed', 'failed to back up existing config; write aborted')
    }
  }

  function recheckFingerprint(id, current) {
    const chain = checkChain(featurePathSegments(id), 'file')
    if (chain.exists !== current.exists) {
      let currentRevision = EMPTY_REVISION
      if (chain.exists) {
        try {
          currentRevision = sha256Revision(fsImpl.readFileSync(chain.path))
        } catch {
          currentRevision = undefined
        }
      }
      throw new ConfigStoreError('revision-conflict', 'config changed on disk; reload required', { currentRevision })
    }
    if (!chain.exists) return
    let stat
    try {
      stat = fsImpl.lstatSync(chain.path)
    } catch {
      throw new ConfigStoreError('revision-conflict', 'config changed on disk; reload required')
    }
    if (isLinkEntry(chain.path, stat)) {
      throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
    }
    let nowBytes = null
    try {
      nowBytes = fsImpl.readFileSync(chain.path)
    } catch {
      throw new ConfigStoreError('revision-conflict', 'config changed on disk; reload required')
    }
    if (!current.bytes || !nowBytes.equals(current.bytes)) {
      throw new ConfigStoreError('revision-conflict', 'config changed on disk; reload required', {
        currentRevision: sha256Revision(nowBytes),
      })
    }
  }

  function restorePreviousState(id, previous) {
    ensureDirs(['.plugin-manager', 'config'])
    const target = path.join(profile, ...featurePathSegments(id))
    if (previous.exists) {
      atomicWriteBytes(path.dirname(target), target, previous.bytes, `${id}.json.restore`)
    } else {
      const stat = lstatSafe(target)
      if (stat && isLinkEntry(target, stat)) {
        throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
      }
      if (stat) {
        fsImpl.unlinkSync(target)
        fsyncDirBestEffort(path.dirname(target))
      }
    }
    const restored = readDiskState(id)
    if (restored.exists !== previous.exists || restored.revision !== previous.revision) {
      throw new ConfigStoreError('write-failed', 'failed to restore previous config')
    }
    cache.set(id, restored)
    return restored
  }

  /**
   * 提交新的 stored 设置；current 必须是锁内刚读取并校验过的磁盘状态。
   * nextStored 为空对象表示删除配置文件（默认状态不建空文件）。
   */
  function commitConfig(id, current, nextStored, receipt = null) {
    const target = path.join(profile, ...featurePathSegments(id))
    const dir = path.dirname(target)
    const isEmpty = Object.keys(nextStored).length === 0
    let bytes = null
    if (!isEmpty) {
      bytes = Buffer.from(
        `${JSON.stringify({ schemaVersion: CONFIG_SCHEMA_VERSION, settings: nextStored }, null, 2)}\n`,
        'utf8',
      )
      // 在任何目录创建、备份和暂存之前先按真正要落盘的字节数校验，
      // 避免把随后无法读取的超限配置写入磁盘或产生无谓备份。
      if (bytes.length > maxConfigBytes) {
        throw new ConfigStoreError('config-too-large', 'serialized config exceeds size limit')
      }
    }
    ensureDirs(['.plugin-manager', 'config'], receipt)

    // 空目标且当前已是空：不应到达这里（调用方先做无变化判断）
    let backup = null
    if (current.exists) {
      backup = createBackup(id, current.bytes, current.revision, receipt)
    }

    if (isEmpty) {
      recheckFingerprint(id, current)
      if (current.exists) {
        tapWriteReceipt(receipt, 'config', target, current.bytes, null)
        try {
          fsImpl.unlinkSync(target)
        } catch {
          throw new ConfigStoreError('write-failed', 'failed to remove config file')
        }
        fsyncDirBestEffort(dir)
      }
      if (lstatSafe(target)) {
        try {
          restorePreviousState(id, current)
        } catch {
          // 恢复失败信息不影响回读错误的语义
        }
        throw new ConfigStoreError('readback-mismatch', 'config file still exists after removal')
      }
      const nextState = { exists: false, revision: EMPTY_REVISION, bytes: null, stored: {} }
      cache.set(id, nextState)
      return { state: nextState, backup }
    }

    const tempName = `.${id}.json.tmp-${process.pid}-${crypto.randomBytes(8).toString('hex')}`
    const temp = path.join(dir, tempName)
    let fd = null
    try {
      try {
        fd = fsImpl.openSync(temp, 'wx', 0o600)
        let offset = 0
        while (offset < bytes.length) {
          const written = fsImpl.writeSync(fd, bytes, offset, bytes.length - offset)
          if (!written) throw new Error('short write')
          offset += written
        }
        fsImpl.fsyncSync(fd)
        fsImpl.closeSync(fd)
        fd = null
      } catch (error) {
        if (fd !== null) {
          try {
            fsImpl.closeSync(fd)
          } catch {
            // 忽略关闭失败
          }
        }
        try {
          if (lstatSafe(temp)) fsImpl.unlinkSync(temp)
        } catch {
          // 忽略暂存清理失败
        }
        if (error instanceof ConfigStoreError && error.code === 'link-rejected') throw error
        throw new ConfigStoreError('write-failed', 'failed to stage config file')
      }

      try {
        recheckFingerprint(id, current)
      } catch (error) {
        try {
          if (lstatSafe(temp)) fsImpl.unlinkSync(temp)
        } catch {
          // 忽略暂存清理失败
        }
        throw error
      }

      const targetStat = lstatSafe(target)
      if (targetStat && isLinkEntry(target, targetStat)) {
        try {
          if (lstatSafe(temp)) fsImpl.unlinkSync(temp)
        } catch {
          // 忽略暂存清理失败
        }
        throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
      }

      // Journal the exact bytes this call is about to make visible at the
      // config path (before = bytes verified inside the lock, after = ours).
      tapWriteReceipt(receipt, 'config', target, current.exists ? current.bytes : null, bytes)
      try {
        fsImpl.renameSync(temp, target)
      } catch {
        try {
          if (lstatSafe(temp)) fsImpl.unlinkSync(temp)
        } catch {
          // 忽略暂存清理失败
        }
        throw new ConfigStoreError('write-failed', 'failed to replace config file')
      }
      fsyncDirBestEffort(dir)

      let readBack = null
      try {
        const readStat = lstatSafe(target)
        if (readStat && readStat.isFile() && !isLinkEntry(target, readStat)) {
          readBack = fsImpl.readFileSync(target)
        }
      } catch {
        readBack = null
      }
      if (!readBack || !readBack.equals(bytes)) {
        let restored = false
        try {
          restorePreviousState(id, current)
          restored = true
        } catch {
          cache.delete(id)
        }
        throw new ConfigStoreError(
          'readback-mismatch',
          restored ? 'config read-back mismatch; previous value restored' : 'config read-back mismatch; restore failed',
          { restored },
        )
      }

      const nextState = { exists: true, revision: sha256Revision(bytes), bytes, stored: nextStored }
      cache.set(id, nextState)
      return { state: nextState, backup }
    } catch (error) {
      if (fd !== null) {
        try {
          fsImpl.closeSync(fd)
        } catch {
          // 忽略关闭失败
        }
      }
      try {
        if (lstatSafe(temp)) fsImpl.unlinkSync(temp)
      } catch {
        // 忽略暂存清理失败
      }
      throw error
    }
  }

  // ---------------------------------------------------------------------------
  // 一次性导入记录（与配置文件分开保存，重置配置不会清除迁移标记）
  // ---------------------------------------------------------------------------

  function importLedgerSegments(id) {
    return ['.plugin-manager', 'config-imports', `${id}.json`]
  }

  function readImportLedger(id) {
    const chain = checkChain(importLedgerSegments(id), 'file')
    if (!chain.exists) return { exists: false, fields: [] }
    let stat
    try {
      stat = fsImpl.lstatSync(chain.path)
    } catch {
      throw new ConfigStoreError('invalid-import-state', 'failed to inspect import state')
    }
    if (isLinkEntry(chain.path, stat)) {
      throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in config paths')
    }
    if (stat.size > IMPORT_STATE_MAX_BYTES) {
      throw new ConfigStoreError('invalid-import-state', 'import state exceeds size limit')
    }
    let raw
    try {
      raw = JSON.parse(fsImpl.readFileSync(chain.path).toString('utf8'))
    } catch {
      throw new ConfigStoreError('invalid-import-state', 'import state is not valid JSON')
    }
    if (!isPlainObject(raw) || raw.version !== 1 || !Array.isArray(raw.fields)
      || raw.fields.some((field) => typeof field !== 'string')) {
      throw new ConfigStoreError('invalid-import-state', 'import state has an invalid shape')
    }
    return { exists: true, fields: raw.fields }
  }

  function writeImportLedger(id, data, receipt = null) {
    try {
      const dir = ensureDirs(['.plugin-manager', 'config-imports'], receipt)
      const target = path.join(dir, `${id}.json`)
      const chain = checkChain([...importLedgerSegments(id).slice(0, 2), `${id}.json`], 'file')
      if (chain.exists && chain.path !== target) throw new Error('unexpected import state path')
      const bytes = Buffer.from(`${JSON.stringify(data, null, 2)}\n`, 'utf8')
      let before = null
      if (chain.exists) {
        try { before = fsImpl.readFileSync(target) } catch { before = null }
      }
      tapWriteReceipt(receipt, 'ledger', target, before, bytes)
      atomicWriteBytes(dir, target, bytes, `import-${id}`)
    } catch (error) {
      if (error instanceof ConfigStoreError && error.code === 'link-rejected') throw error
      throw new ConfigStoreError('write-failed', 'failed to record import state')
    }
  }

  // ---------------------------------------------------------------------------
  // 资源枚举
  // ---------------------------------------------------------------------------

  function resourceLimitsFor(featureId, resource) {
    const allowed = RESOURCE_WHITELIST[featureId] || []
    if (typeof resource !== 'string' || !allowed.includes(resource)) {
      throw new ConfigStoreError('resource-not-allowed', 'resource is not allowed for this feature')
    }
    const base = RESOURCE_LIMITS[resource] || { maxFiles: 32, maxBytes: 128 * 1024 }
    const override = isPlainObject(resourceLimitOverrides[resource]) ? resourceLimitOverrides[resource] : {}
    return {
      maxFiles: Number.isFinite(override.maxFiles) && override.maxFiles >= 0 ? override.maxFiles : base.maxFiles,
      maxBytes: Number.isFinite(override.maxBytes) && override.maxBytes >= 0 ? override.maxBytes : base.maxBytes,
    }
  }

  function parseResourceText(bytes) {
    let text = bytes.toString('utf8')
    const parseText = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
    return { text, value: JSON.parse(parseText) }
  }

  // listResources 与 readResource 共用同一文件名规则：枚举列为 items 的名字都必然可被读取，
  // 不合规的 .json 文件名只进入 errors，隐藏文件与其它扩展名直接忽略。
  function isValidResourceFileName(name) {
    return typeof name === 'string'
      && name.length <= 255
      && /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/.test(name)
  }

  function listResources(id, resource) {
    const featureId = requireFeature(id)
    const limits = resourceLimitsFor(featureId, resource)
    const chain = checkChain(['.plugin-manager', 'config', featureId, resource], 'dir')
    const result = { id: featureId, resource, items: [], errors: [] }
    if (!chain.exists) return result
    let names
    try {
      names = fsImpl.readdirSync(chain.path).map((entry) => (typeof entry === 'string' ? entry : entry.name))
    } catch {
      throw new ConfigStoreError('resource-not-readable', 'failed to list resources')
    }
    names = names.filter((name) => typeof name === 'string' && !name.startsWith('.') && name.endsWith('.json')).sort()
    let processed = 0
    let limitReported = false
    for (const name of names) {
      if (processed >= limits.maxFiles) {
        if (!limitReported) {
          result.errors.push({ name: null, code: 'resource-too-many', message: 'too many resource files' })
          limitReported = true
        }
        break
      }
      processed += 1
      if (!isValidResourceFileName(name)) {
        result.errors.push({ name, code: 'invalid-resource-path', message: 'invalid resource file name' })
        continue
      }
      const entryPath = path.join(chain.path, name)
      let stat
      try {
        stat = fsImpl.lstatSync(entryPath)
      } catch {
        result.errors.push({ name, code: 'resource-unreadable', message: 'failed to inspect resource file' })
        continue
      }
      if (isLinkEntry(entryPath, stat)) {
        result.errors.push({ name, code: 'link-rejected', message: 'links and junctions are not allowed in resources' })
        continue
      }
      if (!stat.isFile()) {
        result.errors.push({ name, code: 'resource-not-file', message: 'resource entry is not a regular file' })
        continue
      }
      if (stat.size > limits.maxBytes) {
        result.errors.push({ name, code: 'resource-too-large', message: 'resource file exceeds size limit' })
        continue
      }
      let bytes
      try {
        bytes = fsImpl.readFileSync(entryPath)
      } catch {
        result.errors.push({ name, code: 'resource-unreadable', message: 'failed to read resource file' })
        continue
      }
      if (bytes.length > limits.maxBytes) {
        result.errors.push({ name, code: 'resource-too-large', message: 'resource file exceeds size limit' })
        continue
      }
      try {
        const parsed = parseResourceText(bytes)
        result.items.push({ name, size: bytes.length, text: parsed.text, value: parsed.value })
      } catch {
        result.errors.push({ name, code: 'invalid-json', message: 'resource is not valid JSON' })
      }
    }
    return result
  }

  function readResource(id, resource, name) {
    const featureId = requireFeature(id)
    const limits = resourceLimitsFor(featureId, resource)
    if (!isValidResourceFileName(name)) {
      throw new ConfigStoreError('invalid-resource-path', 'invalid resource file name')
    }
    const chain = checkChain(['.plugin-manager', 'config', featureId, resource, name], 'file')
    if (!chain.exists) throw new ConfigStoreError('resource-not-found', 'resource file not found')
    let stat
    try {
      stat = fsImpl.lstatSync(chain.path)
    } catch {
      throw new ConfigStoreError('resource-not-found', 'resource file not found')
    }
    if (isLinkEntry(chain.path, stat)) {
      throw new ConfigStoreError('link-rejected', 'links and junctions are not allowed in resources')
    }
    if (!stat.isFile()) throw new ConfigStoreError('resource-not-file', 'resource entry is not a regular file')
    if (stat.size > limits.maxBytes) {
      throw new ConfigStoreError('resource-too-large', 'resource file exceeds size limit')
    }
    let bytes
    try {
      bytes = fsImpl.readFileSync(chain.path)
    } catch {
      throw new ConfigStoreError('resource-not-found', 'resource file not found')
    }
    if (bytes.length > limits.maxBytes) {
      throw new ConfigStoreError('resource-too-large', 'resource file exceeds size limit')
    }
    let parsed
    try {
      parsed = parseResourceText(bytes)
    } catch {
      throw new ConfigStoreError('invalid-json', 'resource is not valid JSON')
    }
    return { id: featureId, resource, name, size: bytes.length, text: parsed.text, value: parsed.value }
  }

  // ---------------------------------------------------------------------------
  // 对外接口
  // ---------------------------------------------------------------------------

  const store = {
    describe(id) {
      const featureId = requireFeature(id)
      return describeState(featureId, cachedState(featureId))
    },

    read(id) {
      const featureId = requireFeature(id)
      const state = cachedState(featureId)
      const described = describeState(featureId, state, { redact: false })
      return { ...described, stored: deepClone(state.stored) }
    },

    list() {
      const out = []
      for (const id of schemas.keys()) {
        try {
          out.push({ ok: true, ...describeState(id, cachedState(id)) })
        } catch (error) {
          const mapped = toStoreError(error, 'invalid-config', 'failed to read config')
          out.push({ ok: false, id, error: { code: mapped.code, message: mapped.message } })
        }
      }
      return out
    },

    reload(id) {
      if (id === undefined) {
        const out = []
        for (const featureId of schemas.keys()) {
          const state = readDiskState(featureId)
          cache.set(featureId, state)
          out.push(describeState(featureId, state))
        }
        return out
      }
      const featureId = requireFeature(id)
      const state = readDiskState(featureId)
      cache.set(featureId, state)
      return describeState(featureId, state)
    },

    async update(id, patch, writeOptions) {
      const featureId = requireFeature(id)
      const expectedRevision = requireExpectedRevision(writeOptions)
      return withWriteLock(featureId, async () => {
        const schema = schemas.get(featureId)
        const handler = handlerFor(featureId)
        const current = readDiskState(featureId)
        cache.set(featureId, current)
        assertExpectedRevision(expectedRevision, current)
        let validatedPatch
        try {
          validatedPatch = validateSettings(schema, requirePlainObject(patch), { sensitive: handler, featureId })
        } catch (error) {
          throw toStoreError(error)
        }
        let validated
        try {
          validated = validateSettings(schema, { ...current.stored, ...validatedPatch }, { sensitive: handler, featureId })
        } catch (error) {
          throw toStoreError(error)
        }
        const nextStored = pruneStored(schema, validated)
        if (deepEqual(nextStored, current.stored)) {
          return buildWriteResult(featureId, current, { changed: false, refreshRequired: false })
        }
        const { state, backup } = commitConfig(featureId, current, nextStored)
        return buildWriteResult(featureId, state, { changed: true, refreshRequired: true, backup })
      })
    },

    async replace(id, settings, writeOptions) {
      const featureId = requireFeature(id)
      const expectedRevision = requireExpectedRevision(writeOptions)
      return withWriteLock(featureId, async () => {
        const schema = schemas.get(featureId)
        const handler = handlerFor(featureId)
        const current = readDiskState(featureId)
        cache.set(featureId, current)
        assertExpectedRevision(expectedRevision, current)
        let validated
        try {
          validated = validateSettings(schema, requirePlainObject(settings), { sensitive: handler, featureId })
        } catch (error) {
          throw toStoreError(error)
        }
        const nextStored = pruneStored(schema, validated)
        if (deepEqual(nextStored, current.stored)) {
          return buildWriteResult(featureId, current, { changed: false, refreshRequired: false })
        }
        const { state, backup } = commitConfig(featureId, current, nextStored)
        return buildWriteResult(featureId, state, { changed: true, refreshRequired: true, backup })
      })
    },

    async reset(id, resetOptions) {
      const featureId = requireFeature(id)
      const expectedRevision = requireExpectedRevision(resetOptions)
      const schema = schemas.get(featureId)
      const field = resetOptions.field
      if (field !== undefined && field !== null) {
        if (typeof field !== 'string' || !hasOwn(schema.fields, field)) {
          throw new ConfigStoreError('invalid-settings', 'unknown setting for reset')
        }
      }
      return withWriteLock(featureId, async () => {
        const current = readDiskState(featureId)
        cache.set(featureId, current)
        assertExpectedRevision(expectedRevision, current)
        let nextStored
        if (field !== undefined && field !== null) {
          if (!hasOwn(current.stored, field)) {
            return buildWriteResult(featureId, current, { changed: false, refreshRequired: false })
          }
          nextStored = { ...current.stored }
          delete nextStored[field]
        } else {
          nextStored = {}
        }
        if (deepEqual(nextStored, current.stored)) {
          return buildWriteResult(featureId, current, { changed: false, refreshRequired: false })
        }
        const { state, backup } = commitConfig(featureId, current, nextStored)
        return buildWriteResult(featureId, state, { changed: true, refreshRequired: true, backup })
      })
    },

    async importOnce(id, values, importOptions) {
      const featureId = requireFeature(id)
      const expectedRevision = requireExpectedRevision(importOptions)
      const source = importOptions && typeof importOptions.source === 'string' && importOptions.source.length > 0
        ? importOptions.source.slice(0, 64)
        : 'import'
      // Exact, lock-scoped journal of what THIS call writes. Only ever handed
      // to in-process callers via a non-enumerable symbol on the return value
      // (or on the thrown error).
      const receipt = { version: 1, featureId, writes: [], dirs: [] }
      try {
        const result = await withWriteLock(featureId, async () => {
        const schema = schemas.get(featureId)
        const handler = handlerFor(featureId)
        const current = readDiskState(featureId)
        cache.set(featureId, current)
        assertExpectedRevision(expectedRevision, current)
        const input = requirePlainObject(values)
        const ledger = readImportLedger(featureId)
        const prior = new Set(ledger.fields)

        // 敏感明文迁移只发生在内存；转换失败整次导入不落盘。
        let migrated
        let validatedInput
        try {
          migrated = migrateSensitiveSettings(schema, input, { featureId, sensitive: handler })
          validatedInput = validateSettings(schema, migrated, { sensitive: handler, featureId })
        } catch (error) {
          throw toStoreError(error)
        }

        const nextStored = { ...current.stored }
        const newFields = []
        const assigned = []
        const skippedFields = []
        for (const field of Object.keys(validatedInput)) {
          if (prior.has(field)) {
            skippedFields.push(field)
            continue
          }
          newFields.push(field)
          if (hasOwn(current.stored, field)) {
            // 已有用户新值：不覆盖，但记为已迁移，重置后不复活。
            skippedFields.push(field)
            continue
          }
          nextStored[field] = validatedInput[field]
          assigned.push(field)
        }

        let validatedNext
        try {
          validatedNext = validateSettings(schema, nextStored, { sensitive: handler, featureId })
        } catch (error) {
          throw toStoreError(error)
        }
        const finalStored = pruneStored(schema, validatedNext)
        const configChanged = !deepEqual(finalStored, current.stored)
        const importedFields = assigned.filter((field) => hasOwn(finalStored, field))
        let committed = null
        if (configChanged) committed = commitConfig(featureId, current, finalStored, receipt)

        if (newFields.length > 0) {
          const allFields = [...new Set([...prior, ...newFields])].sort()
          try {
            writeImportLedger(featureId, {
              version: 1,
              featureId,
              fields: allFields,
              source,
              updatedAt: new Date(now()).toISOString(),
            }, receipt)
          } catch (error) {
            let rollbackFailed = false
            if (committed) {
              try {
                restorePreviousState(featureId, current)
              } catch {
                cache.delete(featureId)
                rollbackFailed = true
              }
            }
            if (error instanceof ConfigStoreError && error.code === 'link-rejected') throw error
            throw new ConfigStoreError(
              'write-failed',
              rollbackFailed ? 'failed to record import state; config rollback failed' : 'failed to record import state',
              { rollbackFailed },
            )
          }
        }
        const state = committed ? committed.state : current
        return buildWriteResult(featureId, state, {
          changed: configChanged,
          refreshRequired: configChanged,
          backup: committed ? committed.backup : null,
          extra: { importedFields, skippedFields },
        })
        }, receipt)
        return attachWriteReceipt(result, receipt)
      } catch (error) {
        attachWriteReceipt(error, receipt)
        throw error
      }
    },

    extendFeatureSchema(id, extension) {
      const featureId = requireFeature(id)
      const fields = isPlainObject(extension) && isPlainObject(extension.fields) ? extension.fields : extension
      registerFields(featureId, fields)
      return true
    },

    listResources,
    readResource,
  }

  return store
}
