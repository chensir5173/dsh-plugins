// dsh-esc-rewind: node half (host behaviour for the optional DELETE mode).
//
// The rewind feature itself stays client-driven (fork / open / archive are all
// official CLIENT services). What a client cannot do — DSH has no public
// "delete a session" remote verb — is permanently remove an old session after a
// rewind. That is exactly what this half adds, but ONLY when the user turns the
// global switch on:
//
//   GET  /__esc-rewind/orphans          (read-only orphan scan)
//     lists every unreachable subagent session (whose durable parent is gone)
//     with the facts the client needs to stop or rescue it. Never mutates.
//
//   POST /__esc-rewind/orphans/stop     (cancel one batch of orphan runs)
//     cancels the listed orphans' agents and waits (bounded) for quiescence;
//     missing agents are idempotent no-ops, an unobserved idle is reported as
//     unconfirmed. Never deletes or rewrites session content.
//
//   settings namespace `esc-rewind.deleteOldOnRewind`  (default false)
//     registered here so the settings page / settings.yaml can show it and the
//     client half can read it through `remote.settings.describe()`.
//
//   POST /__esc-rewind/session/delete   (webServer HTTP endpoint)
//     permanently deletes one session, but ONLY a childless one: a subagent
//     child is listed through its OWN header (parentSession), so removing the
//     parent log orphans it permanently — and a running child loses the parent
//     its settlement notice is addressed to. Refuses with 409 + {reason} and
//     the client degrades to archive. Then: refuses a live agent, flushes a live
//     session, removes its on-disk log dir (both id spellings), drops the
//     projection-cache row, and — only after the log is confirmed gone —
//     removes the workspace/archive accounting. Mirrors the storage facts the
//     installed @huanlin/dsh-plugin-session-delete proved against LIVE storage
//     services (no "resurrected" session after the next periodic flush), but is
//     self-contained here: no dependency on any third-party endpoint.
//
//   `esc_rewind_session_delete` model tool (best-effort)
//     same deleteSessionCore through ctx.tools, for terminal/edit-mode callers.
//
// Everything is optional: webServer may not exist (terminal-only), schemastery
// / tools may not resolve for an externally-installed bundle, storageDomain may
// be absent. Each capability registers lazily and degrades silently — the
// client falls back to archive mode (the safe default) whenever the delete
// channel is unreachable. The empty-apply era of this file is over, but the
// "never block apply on an absent service" rule is unchanged: inject stays [].
//
// ESM module format (cordis bundle rule): named exports apply/inject/name.

import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'

const name = 'esc-rewind'
/** Settings namespace (client half mirrors this exact key). */
export const NS = 'esc-rewind'
/** Settings field holding the global delete-mode switch. */
export const SETTINGS_FIELD = 'deleteOldOnRewind'
/** Default composition value (safety first: archive, never delete). */
export const DEFAULT_DELETE_OLD = false
/** HTTP endpoint path served by the host webServer when present. */
export const DELETE_PATH = '/__esc-rewind/session/delete'
/** Read-only status probe path (diagnostics / ACCEPTANCE 5.10). */
export const STATUS_PATH = '/__esc-rewind/status'
/** Read-only orphan scan: unreachable subagent sessions of this workbench. */
export const ORPHANS_PATH = '/__esc-rewind/orphans'
/** Stop one batch of orphan runs (cancel + bounded quiescence). */
export const ORPHANS_STOP_PATH = '/__esc-rewind/orphans/stop'
export const ORPHANS_DELETE_PATH = '/__esc-rewind/orphans/delete'

/** No hard host dependencies: every service is reached lazily. */
const inject = []

const SESSION_ID_RE = /^(session-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Refusal reasons the client maps to dedicated toasts (stable contract strings). */
export const BLOCK_REASON_CHILDREN = 'subagents'
export const BLOCK_REASON_UNKNOWN = 'subagents-unknown'

class DeleteError extends Error {
  constructor(message, status, details) {
    super(message)
    this.status = status
    this.details = details || null
  }
}

// --- path helpers ------------------------------------------------------------

function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

function sessionsRoot() {
  return path.join(dshHome(), 'sessions')
}

/** Both id spellings (raw uuid and `session-` prefixed) across every store. */
export function sessionIdVariants(sessionId) {
  const variants = new Set([sessionId])
  if (sessionId.startsWith('session-')) {
    variants.add(sessionId.slice('session-'.length))
  } else if (SESSION_ID_RE.test(sessionId)) {
    variants.add(`session-${sessionId}`)
  }
  return [...variants]
}

/** Locate ~/.dsh/sessions/<slug>/<sessionId>/ by scanning every slug dir. */
export function findSessionDirs(sessionId, rootOverride) {
  const root = rootOverride || sessionsRoot()
  const variants = sessionIdVariants(sessionId)
  let entries = []
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return []
  }
  const found = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    for (const variant of variants) {
      const candidate = path.join(root, e.name, variant)
      try {
        if (fs.statSync(candidate).isDirectory() && !found.includes(candidate)) found.push(candidate)
      } catch { /* keep scanning */ }
    }
  }
  return found
}

/** Remove every on-disk session directory for both id spellings. */
export function removeSessionDirs(sessionId, rootOverride) {
  const dirs = findSessionDirs(sessionId, rootOverride)
  for (const dir of dirs) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  return dirs.length > 0
}

// --- live storage mutation (memory + disk stay consistent) -------------------

/**
 * Drop the session from the projection-cache domain and (optionally) the
 * workspace/archive accounting. Uses the opened domain facilities (the
 * authoritative in-memory state) so a periodic flush can never re-publish a
 * stale row. All id spellings are cleaned because projcache/workspace rows may
 * carry either the raw uuid or the `session-` prefixed form.
 */
export async function stripStorageDomains(ctx, sessionId, { workspace = true } = {}) {
  const sd = typeof ctx.get === 'function' ? ctx.get('storageDomain') : null
  if (!sd) return { projRemoved: false, workspaceRemoved: false }
  const variants = sessionIdVariants(sessionId)
  let projRemoved = false
  let workspaceRemoved = false

  const proj = sd.get('session_projcache')
  if (proj && typeof proj.table === 'function') {
    try {
      const sessions = proj.table('sessions')
      for (const variant of variants) {
        if (sessions.get(variant) !== undefined) {
          await sessions.delete(variant)
          projRemoved = true
        }
      }
    } catch { /* unit closed or table absent: nothing to clean */ }
  }

  if (workspace) {
    const ws = sd.get('workspace')
    if (ws && typeof ws.table === 'function') {
      try {
        const workspaces = ws.table('workspaces')
        for (const [wid, rec] of workspaces.entries()) {
          if (rec && Array.isArray(rec.sessionIds) && variants.some((v) => rec.sessionIds.includes(v))) {
            await workspaces.put(wid, {
              ...rec,
              sessionIds: rec.sessionIds.filter((x) => !variants.includes(x)),
            })
            workspaceRemoved = true
          }
        }
      } catch { /* unit closed or table absent */ }
      try {
        const g = ws.global
        if (g && typeof g.get === 'function' && typeof g.set === 'function') {
          const state = g.get()
          if (state && Array.isArray(state.archivedSessionIds) && variants.some((v) => state.archivedSessionIds.includes(v))) {
            await g.set({ ...state, archivedSessionIds: state.archivedSessionIds.filter((x) => !variants.includes(x)) })
            workspaceRemoved = true
          }
        }
      } catch { /* no global slot or unit closed */ }
    }
  }

  return { projRemoved, workspaceRemoved }
}

// --- live-session teardown ----------------------------------------------------

/** Refuse / stop a live agent owning the session (time-boxed quiescence). */
export async function stopAgentIfRunning(ctx, sessionId) {
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : null
  if (!agents || typeof agents.get !== 'function') return false
  const agent = agents.get(sessionId)
  if (!agent) return false
  if (typeof agent.cancel === 'function') {
    try { agent.cancel({ kind: 'user' }) } catch { /* agent may already be settling */ }
  }
  if (typeof agent.whenIdle === 'function') {
    try {
      await Promise.race([
        agent.whenIdle(),
        new Promise((resolve) => setTimeout(resolve, 15000)),
      ])
    } catch { /* ignore: proceed with deletion anyway */ }
  }
  return true
}

/** Flush a live session before detaching it (no pending writes re-create files). */
export async function flushSessionIfLive(ctx, sessionId) {
  const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
  if (!sessions || typeof sessions.get !== 'function') return false
  let flushed = false
  for (const variant of sessionIdVariants(sessionId)) {
    const session = sessions.get(variant)
    if (!session) continue
    if (typeof sessions.flush === 'function') {
      try {
        await sessions.flush(session)
        flushed = true
      } catch { /* ignore: deletion proceeds and removes the log anyway */ }
    }
  }
  return flushed
}

/** Remove the session from the in-memory store (emits session/disposed). */
export function detachLiveSession(ctx, sessionId) {
  const sessions = typeof ctx.get === 'function' ? ctx.get('sessions') : null
  if (!sessions) return false
  let detached = false
  try {
    const store = sessions.store
    for (const variant of sessionIdVariants(sessionId)) {
      const entry = store && typeof store.get === 'function' ? store.get(variant) : undefined
      if (entry === undefined) continue
      if (typeof sessions.detachEntered === 'function') {
        sessions.detachEntered(entry)
        detached = true
      } else if (store && typeof store.delete === 'function') {
        store.delete(variant)
        if (sessions.attachments && entry.session && typeof sessions.attachments.delete === 'function') {
          sessions.attachments.delete(entry.session)
        }
        detached = true
      }
    }
  } catch { /* ignore */ }
  return detached
}

// --- subagent guard ----------------------------------------------------------

/**
 * Count one session's durable direct subagent children before anything
 * destructive runs. A child is reachable only through its own header
 * (`parentSession`), so deleting the parent orphans it for good, and a child
 * that is still running loses the parent its settlement notice is addressed to.
 * Returns { known, blocked, reason, children, running, error }: an absent
 * `subagents` service is `known:false` (nothing can own a child), while a
 * failing listing is `known:null` + blocked — the irreversible step is never
 * taken when the absence of children cannot be proven.
 */
export async function subagentGuardOf(ctx, sessionId) {
  const subagents = typeof ctx.get === 'function' ? ctx.get('subagents') : null
  // No subagent service at all: nothing in this runtime can own a child.
  if (!subagents || typeof subagents !== 'object') {
    return { known: false, blocked: false, reason: null, children: 0, running: 0, error: null }
  }
  // Two generations of the host API:
  //   - 0.3.0-rc.2+: SubagentRuntime.listDescendants(root) returns the recursive
  //     catalog rows, each with `parentId` and `depth`. Only depth-1 rows are
  //     this session's direct children; deeper rows are reached through them.
  //   - 0.2.x: listChildren(root) returned the direct children only.
  // Service present but exposing neither lister: fail CLOSED (known:null), never
  // mistake a changed API for 'no children'.
  const useDescendants = typeof subagents.listDescendants === 'function'
  const useChildren = !useDescendants && typeof subagents.listChildren === 'function'
  if (!useDescendants && !useChildren) {
    return { known: null, blocked: true, reason: BLOCK_REASON_UNKNOWN, children: 0, running: 0, error: 'subagents service exposes neither listDescendants nor listChildren' }
  }
  let entries
  try {
    entries = useDescendants ? await subagents.listDescendants(sessionId) : await subagents.listChildren(sessionId)
  } catch (error) {
    const message = (error && error.message) ? error.message : String(error)
    return { known: null, blocked: true, reason: BLOCK_REASON_UNKNOWN, children: 0, running: 0, error: message }
  }
  const raw = Array.isArray(entries) ? entries.filter((entry) => entry && typeof entry === 'object') : []
  // 0.3.0 rows: direct children carry depth 1 (and parentId === sessionId).
  // Tolerate a missing depth only when the row names this session as parent.
  const list = useDescendants
    ? raw.filter((entry) => entry.depth === 1 || (entry.depth === undefined && entry.parentId === sessionId))
    : raw
  const running = list.filter((entry) => entry.activity === 'running').length
  return {
    known: true,
    blocked: list.length > 0,
    reason: list.length > 0 ? BLOCK_REASON_CHILDREN : null,
    children: list.length,
    running,
    error: null,
  }
}

// --- orphan subagents (read-only scan + stop) --------------------------------

/** Session event types the orphan scan reads (descriptor label + boundary). */
const ORPHAN_DESCRIPTOR_TYPE = 'subagent/descriptor'
const ORPHAN_TURN_END_TYPE = 'turn/end'
/** Concurrent cold observations per scan (local persistence: keep it modest). */
const ORPHAN_READ_CONCURRENCY = 4
/** Default quiescence wait after cancelling one orphan run. */
const ORPHAN_STOP_WAIT_MS = 15000

/**
 * Unreachable subagent sessions inside one session corpus. A subagent is
 * reachable only through its own header's `parentSession` chain up to a normal
 * Session (the sidebar renders no subagent rows, so the parent's catalog is its
 * only entry): an entry is an orphan when its parent is absent from the corpus
 * or is itself an orphan. Pure: reads no service and mutates nothing.
 * @returns `[{ id, parentId }]` sorted by id.
 */
export function orphanSetOf(corpus) {
  const byId = new Map()
  for (const record of Array.isArray(corpus) ? corpus : []) {
    const header = record && typeof record === 'object' ? (record.header || record) : null
    if (!header || typeof header.id !== 'string' || header.id === '') continue
    byId.set(header.id, header)
  }
  const cache = new Map()
  const reachable = (header, seen) => {
    const known = cache.get(header.id)
    if (known !== undefined) return known
    if (seen.has(header.id)) return true
    seen.add(header.id)
    let result = true
    if (header.origin === 'subagent') {
      const parentId = header.parentSession
      result = typeof parentId === 'string' && parentId !== '' && byId.has(parentId)
        ? reachable(byId.get(parentId), seen)
        : false
    }
    seen.delete(header.id)
    cache.set(header.id, result)
    return result
  }
  const orphans = []
  for (const header of byId.values()) {
    if (header.origin !== 'subagent') continue
    if (!reachable(header, new Set())) {
      orphans.push({ id: header.id, parentId: typeof header.parentSession === 'string' ? header.parentSession : null })
    }
  }
  orphans.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  return orphans
}

/**
 * Read one orphan's facts: descriptor label, last completed turn boundary (the
 * fork anchor a rescue needs), whether its agent is running, and its last
 * activity time. A failing read degrades that row only.
 */
async function describeOrphan(ctx, entry, signal) {
  const query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : null
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : null
  const agent = agents && typeof agents.get === 'function' ? agents.get(entry.id) : undefined
  const row = {
    id: entry.id,
    label: entry.id,
    parentId: entry.parentId,
    running: agent !== undefined && agent.status === 'running',
    canRescue: false,
    atSeq: null,
    lastActivity: null,
    error: null,
  }
  if (!query || typeof query.observeSession !== 'function') {
    row.error = 'session-query-unavailable'
    return row
  }
  let observation = null
  try {
    observation = await query.observeSession(entry.id, {
      ...(signal === undefined ? {} : { signal }),
      projectionMode: 'none',
    })
    const events = observation && Array.isArray(observation.events) ? observation.events : []
    for (const event of events) {
      if (!event || typeof event !== 'object') continue
      if (event.type === ORPHAN_DESCRIPTOR_TYPE && row.label === entry.id) {
        const data = event.data
        if (data && typeof data.label === 'string' && data.label !== '') row.label = data.label
      }
      if (event.type === ORPHAN_TURN_END_TYPE && typeof event.seq === 'number') row.atSeq = event.seq
      if (typeof event.time === 'number') {
        row.lastActivity = row.lastActivity === null ? event.time : Math.max(row.lastActivity, event.time)
      }
    }
    row.canRescue = row.atSeq !== null
  } catch (error) {
    row.error = (error && error.message) ? error.message : String(error)
  } finally {
    if (observation && typeof observation[Symbol.dispose] === 'function') {
      try { observation[Symbol.dispose]() } catch { /* lease already released */ }
    }
  }
  return row
}

/**
 * Scan every unreachable subagent of this workbench (read-only). Children are
 * discovered through their own headers, so a missing parent is the only signal
 * available; each row carries what the client needs to stop or rescue it.
 * Returns `{ ok, count, orphans }` and records `HOST_DIAG.lastOrphanScan`.
 */
export async function scanOrphans(ctx, options) {
  const signal = options && options.signal
  const query = typeof ctx.get === 'function' ? ctx.get('sessionQuery') : null
  if (!query || typeof query.listSessions !== 'function') {
    HOST_DIAG.lastOrphanScan = { count: 0, error: 'session-query-unavailable', at: Date.now() }
    return { ok: false, code: 'session-query-unavailable', count: 0, orphans: [] }
  }
  let corpus
  try {
    corpus = await query.listSessions(signal)
  } catch (error) {
    const message = (error && error.message) ? error.message : String(error)
    HOST_DIAG.lastOrphanScan = { count: 0, error: message, at: Date.now() }
    return { ok: false, code: 'scan-failed', error: message, count: 0, orphans: [] }
  }
  const unreachable = orphanSetOf(corpus)
  const rows = new Array(unreachable.length)
  let cursor = 0
  const worker = async () => {
    while (cursor < unreachable.length) {
      const index = cursor
      cursor += 1
      rows[index] = await describeOrphan(ctx, unreachable[index], signal)
    }
  }
  await Promise.all(Array.from({ length: Math.min(ORPHAN_READ_CONCURRENCY, unreachable.length) }, () => worker()))
  const orphans = rows.filter((row) => row !== undefined)
  HOST_DIAG.lastOrphanScan = { count: orphans.length, error: null, at: Date.now() }
  return { ok: true, count: orphans.length, orphans }
}

/**
 * Stop one orphan run: cancel its agent and wait (bounded) for quiescence. A
 * missing agent is an idempotent no-op; a wait that never observes idle is
 * reported as unconfirmed instead of a success. Cancels only the run — no
 * session content is deleted or rewritten.
 */
export async function stopOrphanRun(ctx, sessionId, options) {
  const waitMs = options && Number.isFinite(options.waitMs) ? options.waitMs : ORPHAN_STOP_WAIT_MS
  const agents = typeof ctx.get === 'function' ? ctx.get('agents') : null
  if (!agents || typeof agents.get !== 'function') {
    return { id: sessionId, stopped: false, confirmed: false, reason: 'agents-unavailable' }
  }
  const agent = agents.get(sessionId)
  if (agent === undefined) return { id: sessionId, stopped: false, confirmed: false, reason: 'not-running' }
  try {
    if (typeof agent.cancel === 'function') agent.cancel({ kind: 'user' })
  } catch (error) {
    return { id: sessionId, stopped: false, confirmed: false, reason: (error && error.message) ? error.message : String(error) }
  }
  if (typeof agent.whenIdle !== 'function') {
    return { id: sessionId, stopped: true, confirmed: false, reason: 'no-idle-signal' }
  }
  const outcome = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve('timeout'), waitMs)
    Promise.resolve(agent.whenIdle()).then(
      () => { clearTimeout(timer); resolve('idle') },
      () => { clearTimeout(timer); resolve('idle-signal-failed') },
    )
  })
  return outcome === 'idle'
    ? { id: sessionId, stopped: true, confirmed: true, reason: null }
    : { id: sessionId, stopped: true, confirmed: false, reason: outcome }
}

// --- core delete -------------------------------------------------------------

/**
 * Permanently delete one session end-to-end. Ordering keeps live storage and
 * on-disk units in sync: refuse/flush/detach a live owner, remove the on-disk
 * log FIRST, drop projection rows, re-sweep the disk (a mid-flight dispose may
 * have re-created it), then — only once no dir remains — remove workspace
 * accounting. A filesystem refusal throws BEFORE workspace accounting changes,
 * so a half-deleted session cannot fall out of its group into "Ungrouped".
 * The subagent guard runs first and refuses (409) without touching anything.
 */
export async function deleteSessionCore(ctx, sessionId, rootOverride) {
  if (!SESSION_ID_RE.test(String(sessionId || ''))) {
    throw new DeleteError(`invalid session id: ${String(sessionId)}`, 400)
  }
  const guard = await subagentGuardOf(ctx, sessionId)
  HOST_DIAG.lastGuard = { sessionId, ...guard }
  if (guard.blocked) {
    throw new DeleteError(guard.reason === BLOCK_REASON_CHILDREN
      ? `refusing to delete session "${sessionId}": it still owns ${guard.children} subagent session(s) (${guard.running} running)`
      : `refusing to delete session "${sessionId}": subagent state unavailable (${guard.error})`,
    409,
    { reason: guard.reason, children: guard.children, running: guard.running })
  }
  const stopped = await stopAgentIfRunning(ctx, sessionId)
  await flushSessionIfLive(ctx, sessionId)
  const detached = detachLiveSession(ctx, sessionId)

  const firstDirRemoved = removeSessionDirs(sessionId, rootOverride)
  const projStorage = await stripStorageDomains(ctx, sessionId, { workspace: false })
  const secondDirRemoved = removeSessionDirs(sessionId, rootOverride)
  await new Promise((resolve) => setImmediate(resolve))
  const thirdDirRemoved = removeSessionDirs(sessionId, rootOverride)

  const remainingDirs = findSessionDirs(sessionId, rootOverride)
  if (remainingDirs.length > 0) {
    throw new DeleteError(`session files could not be fully removed: ${remainingDirs.join(', ')}`, 500)
  }

  const workspaceStorage = await stripStorageDomains(ctx, sessionId, { workspace: true })
  const dirRemoved = firstDirRemoved || secondDirRemoved || thirdDirRemoved
  const projRemoved = projStorage.projRemoved || workspaceStorage.projRemoved
  const workspaceRemoved = workspaceStorage.workspaceRemoved
  if (!dirRemoved && !projRemoved && !workspaceRemoved) {
    throw new DeleteError(`session not found: ${sessionId}`, 404)
  }
  return { stopped, detached, dirRemoved, projRemoved, workspaceRemoved }
}

// --- settings section (optional, dynamic schemastery like sibling plugins) ----

/** Host-side diagnostics: whether the settings namespace registered. */
export const HOST_DIAG = {
  settingsSectionRegistered: false,
  settingsSectionError: null,
  settingsValue: DEFAULT_DELETE_OLD,
  /** Which generation supplied the section: 'section' (0.1.x) | 'entry-config' (0.2.0) | null. */
  settingsSource: null,
  /** The profile entry's resolved Config on 0.2.0 (undefined on 0.1.x, where the row carries none). */
  entryConfig: null,
  /** Last subagent guard outcome (diagnostics / status probe). */
  lastGuard: null,
  /** Last orphan scan outcome (diagnostics / status probe). */
  lastOrphanScan: null,
}

/**
 * Zero-dependency section schema compatible with the settings provider's use
 * of a schemastery schema. The provider only ever calls:
 *   - `schema(mergedValue)`  → resolve(): validate + apply defaults;
 *   - `schema.toJSON()`      → describe(): serialize for the settings page;
 *   - `redactSecrets(schema, value)` → walks it; a function (not a record)
 *     hits the walker's default branch and passes the value through — correct
 *     for a schema that declares no `role('secret')` field.
 * Returns a plain object `{ [field]: boolean }` (defaults applied), which is
 * exactly what z.object({ field: z.boolean().default(...) }) would admit.
 */
function fallbackSectionSchema(field, fallback) {
  const schema = (input) => {
    const source = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {}
    const raw = source[field]
    const out = { ...source }
    out[field] = typeof raw === 'boolean' ? raw : fallback
    return out
  }
  schema.toJSON = () => ({
    type: 'object',
    properties: {
      [field]: { type: 'boolean', default: fallback },
    },
  })
  return schema
}

/**
 * 0.2.0 entry config: the plugin's own profile row IS the settings section.
 *
 * 0.2.0 retired `settings.installSection`; the settings service now projects each
 * plugin entry's exported `Config` (schema.reads `entry.fiber.runtime.Config`)
 * under the ENTRY ID, and refuses writes to anything else with
 * `No configurable plugin entry "<ns>"`. A `link:` host half cannot import
 * `@deepseek-ai/schemastery` (verified: ERR_MODULE_NOT_FOUND), so this schema is
 * hand-rolled to satisfy the three consumers that exist:
 *   - cordis `resolveConfig` → `Config[~standard].validate(raw)`;
 *   - the settings service → `meta.volatile` (volatileForm) + `toJSON()`
 *     (`plainSchema` rebuilds it with the real schemastery);
 *   - the loader diff → `~standard.vendor`. The vendor is deliberately NOT
 *     `schemastery`: `equalExceptVolatile` only treats a change as an in-place
 *     volatile commit for real schemastery schemas, and our plain values carry no
 *     Volatile references — leaving the vendor unclaimed makes a config write take
 *     the ordinary path (entry restart) so `apply(ctx, config)` sees the new value.
 * The refs table below is captured from the equivalent schemastery schema
 * (`z.object({ deleteOldOnRewind: z.boolean().default(false) }).volatile().toJSON()`).
 */
const CONFIG_SCHEMA_JSON = Object.freeze({"uid":3,"refs":{"1":{"type":"boolean","meta":{"default":false}},"3":{"type":"object","meta":{"default":{},"volatile":true},"dict":{"deleteOldOnRewind":1}}}})

/** Normalize one entry config value to `{ deleteOldOnRewind: boolean }`. */
function normalizeEntryConfig(input) {
  const source = (input && typeof input === 'object' && !Array.isArray(input)) ? input : {}
  const raw = source[SETTINGS_FIELD]
  return Object.assign({}, source, { [SETTINGS_FIELD]: typeof raw === 'boolean' ? raw : DEFAULT_DELETE_OLD })
}

/** The Config exported to the loader/settings service (see the block comment above). */
function entryConfigSchema() {
  const schema = (input) => normalizeEntryConfig(input)
  schema.meta = { volatile: true }
  schema.type = 'object'
  // 0.3.0 dsh-client-modules walks the live schema: topFields() reads the child
  // nodes from `dict` on every object node (it does not use toJSON()). Expose
  // the same top-level fields as the refs table; none is marked volatile here,
  // so the browser-synced-config projection stays a no-op (the UI reads /status
  // or the settings Remote instead).
  {
    const refs = (CONFIG_SCHEMA_JSON && CONFIG_SCHEMA_JSON.refs) || {}
    const rootNode = refs[CONFIG_SCHEMA_JSON && CONFIG_SCHEMA_JSON.uid]
    schema.dict = Object.fromEntries(Object.entries((rootNode && rootNode.dict) || {}).map(([key, ref]) => [key, refs[ref]]))
  }
  schema.toJSON = () => JSON.parse(JSON.stringify(CONFIG_SCHEMA_JSON))
  schema['~standard'] = {
    version: 1,
    vendor: 'dsh-esc-rewind',
    validate(value) {
      try { return { value: normalizeEntryConfig(value) } }
      catch (error) { return { issues: [{ message: (error && error.message) ? error.message : String(error) }] } }
    },
  }
  return schema
}

/** Exported for the loader (0.2.0 entry config) and asserted by the test harness. */
export const Config = entryConfigSchema()

function installSettingsSection(ctx, settings) {
  if (!settings || typeof settings.installSection !== 'function') {
    // 0.2.0 retired installSection; the profile entry's own Config is the
    // section (adopted in apply). Report unavailability only when neither exists.
    if (HOST_DIAG.settingsSource !== 'entry-config') HOST_DIAG.settingsSectionError = 'settings-service-unavailable'
    return
  }
  const register = (Config) => {
    if (!Config) {
      HOST_DIAG.settingsSectionError = 'no-schema'
      return
    }
    settings.installSection(ctx, NS, Config, { [SETTINGS_FIELD]: DEFAULT_DELETE_OLD }, {
      // No host-side derivation; the client reads the resolved value through
      // remote.settings.describe(). Plain declarable namespace.
      setSource(source) {
        try {
          const current = source()
          HOST_DIAG.settingsValue = current && typeof current === 'object'
            ? current[SETTINGS_FIELD] === true
            : DEFAULT_DELETE_OLD
        } catch { /* source not ready yet */ }
      },
      onChange() {
        HOST_DIAG.settingsSectionRegistered = true
      },
    })
    HOST_DIAG.settingsSectionRegistered = true
    HOST_DIAG.settingsSource = 'section'
  }

  // Preferred path: a real schemastery schema (proper settings-page rendering).
  // This import is dynamic and fully optional: an external link: bundle may not
  // resolve `@deepseek-ai/schemastery` from its own directory (the DSH host
  // resolves a bundle's bare specifiers against the plugin source dir, not the
  // host's closure — title-regenerate only works because it ships a local stub).
  // When it fails we MUST still register the namespace, otherwise the client's
  // settings.update() is rejected with "namespace is not registered".
  Promise.resolve()
    .then(() => import('@deepseek-ai/schemastery'))
    .then((mod) => {
      const z = mod && mod.default
      if (!z || typeof z.object !== 'function' || typeof z.boolean !== 'function') {
        HOST_DIAG.settingsSectionError = 'schemastery-incompatible-fallback'
        register(fallbackSectionSchema(SETTINGS_FIELD, DEFAULT_DELETE_OLD))
        return
      }
      register(z.object({
        [SETTINGS_FIELD]: z.boolean().default(DEFAULT_DELETE_OLD),
      }))
    })
    .catch((error) => {
      // External link: bundle cannot resolve schemastery — use the zero-dep
      // schema so the namespace is still registered and the switch persists.
      HOST_DIAG.settingsSectionError = (error && error.message) ? error.message : String(error)
      register(fallbackSectionSchema(SETTINGS_FIELD, DEFAULT_DELETE_OLD))
    })
}

// --- HTTP endpoint (optional: only when a web surface exists) -----------------

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj)
  try {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
    })
    res.end(body)
  } catch { /* connection already gone */ }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (d) => {
      data += d
      if (data.length > 1e6) req.destroy()
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
    req.on('aborted', () => reject(new Error('aborted')))
  })
}

/**
 * 功能作用：真删一个孤儿会话——复用受守卫的删除核心（先 cancel+静默，再删日志/投影缓存/工作区记账），
 *           并把守卫拒绝（自己还挂着子代理）如实翻成一行结果，绝不级联、绝不绕过守门。
 * 参数：
 *   ctx: object -- 宿主 ctx
 *   sessionId: string -- 孤儿会话 id
 * 返回值：
 *   { id, deleted: boolean, reason?, children?, running?, message?, detail? }
 *   例：deleteOrphanRun(ctx, '6455048f-…') → { id: '6455048f-…', deleted: true }
 * 调用样例：
 *   const row = await deleteOrphanRun(ctx, id)
 */
export async function deleteOrphanRun(ctx, sessionId) {
  try {
    const detail = await deleteSessionCore(ctx, sessionId)
    return { id: sessionId, deleted: true, detail }
  } catch (error) {
    const status = error && Number.isFinite(error.status) ? error.status : 500
    const details = (error && error.details) || {}
    return {
      id: sessionId,
      deleted: false,
      status,
      reason: details.reason || (status === 404 ? 'not-found' : status === 409 ? 'blocked' : 'delete-failed'),
      children: details.children,
      running: details.running,
      message: (error && error.message) ? error.message : String(error),
    }
  }
}

export function registerHttp(ctx, host) {
  if (!host || typeof host.register !== 'function') return
  // Read-only status probe: confirms the host half is live, the settings
  // namespace registered, and the current delete-mode value. No mutation.
  ctx.effect(() => host.register({
    kind: 'exact',
    path: STATUS_PATH,
    handler: async (req, res) => {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'method not allowed' })
        return
      }
      sendJson(res, 200, {
        ok: true,
        plugin: 'dsh-esc-rewind',
        settingsSectionRegistered: HOST_DIAG.settingsSectionRegistered,
        settingsSectionError: HOST_DIAG.settingsSectionError,
        deleteOldOnRewind: HOST_DIAG.settingsValue === true,
        lastGuard: HOST_DIAG.lastGuard,
        orphans: HOST_DIAG.lastOrphanScan,
        endpoints: HOST_DIAG.registeredPaths || [],
      })
    },
  }))
  ctx.effect(() => host.register({
    kind: 'exact',
    path: DELETE_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method not allowed' })
        return
      }
      let args = {}
      try {
        const body = await readBody(req)
        if (body) args = JSON.parse(body)
      } catch {
        sendJson(res, 400, { error: 'bad json body' })
        return
      }
      const sessionId = String(args.sessionId || '').trim()
      if (!sessionId) {
        sendJson(res, 400, { error: 'sessionId required' })
        return
      }
      try {
        const result = await deleteSessionCore(ctx, sessionId)
        sendJson(res, 200, { ok: true, removed: [sessionId], ...result })
      } catch (e) {
        const status = e instanceof DeleteError && e.status ? e.status : 500
        const details = e instanceof DeleteError && e.details ? e.details : null
        sendJson(res, status, details ? { error: e.message, ...details } : { error: e.message })
      }
    },
  }))
  // Read-only orphan scan (no mutation; safe to poll).
  ctx.effect(() => host.register({
    kind: 'exact',
    path: ORPHANS_PATH,
    handler: async (req, res) => {
      if (req.method !== 'GET') {
        sendJson(res, 405, { error: 'method not allowed' })
        return
      }
      const result = await scanOrphans(ctx)
      sendJson(res, result.ok ? 200 : 500, result)
    },
  }))
  // Stop orphan runs: cancel + bounded quiescence, per id, with honest results.
  ctx.effect(() => host.register({
    kind: 'exact',
    path: ORPHANS_STOP_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method not allowed' })
        return
      }
      let args = {}
      try {
        const body = await readBody(req)
        if (body) args = JSON.parse(body)
      } catch {
        sendJson(res, 400, { error: 'bad json body' })
        return
      }
      const ids = Array.isArray(args.ids) ? args.ids.map((id) => String(id || '').trim()).filter(Boolean) : []
      if (ids.length === 0) {
        sendJson(res, 400, { error: 'ids required' })
        return
      }
      const invalid = ids.find((id) => !SESSION_ID_RE.test(id))
      if (invalid !== undefined) {
        sendJson(res, 400, { error: `invalid session id: ${invalid}` })
        return
      }
      const results = []
      for (const id of ids) results.push(await stopOrphanRun(ctx, id))
      sendJson(res, 200, { ok: true, results, stopped: results.filter((row) => row.confirmed).length })
    },
  }))
  // Delete orphans for real, one guarded delete per id. A session that still owns
  // subagents is refused with its child count (no cascade) so the user can clean
  // the children first from the same list; the guard is never bypassed.
  ctx.effect(() => host.register({
    kind: 'exact',
    path: ORPHANS_DELETE_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { error: 'method not allowed' })
        return
      }
      let args = {}
      try {
        const body = await readBody(req)
        if (body) args = JSON.parse(body)
      } catch {
        sendJson(res, 400, { error: 'bad json body' })
        return
      }
      const ids = Array.isArray(args.ids) ? args.ids.map((id) => String(id || '').trim()).filter(Boolean) : []
      if (ids.length === 0) {
        sendJson(res, 400, { error: 'ids required' })
        return
      }
      const invalid = ids.find((id) => !SESSION_ID_RE.test(id))
      if (invalid !== undefined) {
        sendJson(res, 400, { error: `invalid session id: ${invalid}` })
        return
      }
      const results = []
      for (const id of ids) results.push(await deleteOrphanRun(ctx, id))
      const deleted = results.filter((row) => row.deleted === true).length
      sendJson(res, 200, { ok: true, results, deleted, blocked: results.length - deleted })
    },
  }))
}

// --- model tool (best-effort: for terminal/edit-mode callers) -----------------

function registerDeleteTool(ctx, tools) {
  if (!tools || typeof tools.register !== 'function') return
  Promise.resolve().then(() => import('@deepseek-ai/dsh-tools')).then((mod) => {
    const defineTool = mod && mod.defineTool
    if (typeof defineTool !== 'function') return
    tools.register(defineTool({
      name: 'esc_rewind_session_delete',
      description: 'Permanently delete one session of this workbench (used by dsh-esc-rewind delete mode after a rewind): stops the agent if it is running (cancel + quiescence), then removes its persisted log, projection-cache row and workspace accounting. Irreversible.',
      parameters: {
        sessionId: { type: 'string', required: true, description: 'The session id to delete (uuid or session-<uuid> form).' },
      },
      // 0.3.0-rc.2 reads options.output.render (and output.schema): a top-level
      // render() is ignored and the host throws 'userRender is not a function'.
      output: {
        schema: { type: 'string' },
        render(_args, value) { return [{ type: 'text', text: value }] },
      },
      async execute(args) {
        const sessionId = String(args.sessionId || '').trim()
        try {
          const result = await deleteSessionCore(ctx, sessionId)
          return [
            `deleted: ${sessionId}`,
            `log dir removed: ${result.dirRemoved}`,
            `projection row removed: ${result.projRemoved}`,
            `workspace accounting removed: ${result.workspaceRemoved}`,
          ].join('\n')
        } catch (e) {
          return `delete failed: ${e.message}`
        }
      },
    }))
  }).catch(() => { /* tools unavailable: the HTTP endpoint still serves web */ })
}

/**
 * Register the best-effort orphan tool: `list` scans (read-only), `stop` cancels
 * the given runs. Bounded to stop-only: deleting an orphan is deliberately out
 * of scope for this plugin (the user keeps the session log).
 */
function registerOrphanTool(ctx, tools) {
  if (!tools || typeof tools.register !== 'function') return
  Promise.resolve().then(() => import('@deepseek-ai/dsh-tools')).then((mod) => {
    const defineTool = mod && mod.defineTool
    if (typeof defineTool !== 'function') return
    tools.register(defineTool({
      name: 'esc_rewind_orphans',
      description: 'List (action "list") or stop (action "stop" + ids) the unreachable subagent sessions of this workbench: subagent sessions whose durable parent session is gone, so nothing lists or delivers to them any more. Listing is read-only; stopping cancels the run only (its result can no longer be delivered) and never deletes or rewrites session content.',
      parameters: {
        action: { type: 'string', required: true, description: '"list" to scan, "stop" to cancel the runs of the given ids.' },
        ids: { type: 'array', items: { type: 'string' }, description: 'Orphan session ids to stop (required for action "stop").' },
      },
      // 0.3.0-rc.2 reads options.output.render (and output.schema): a top-level
      // render() is ignored and the host throws 'userRender is not a function'.
      output: {
        schema: { type: 'string' },
        render(_args, value) { return [{ type: 'text', text: value }] },
      },
      async execute(args) {
        const action = String(args.action || '').trim()
        if (action === 'list') {
          const result = await scanOrphans(ctx)
          if (!result.ok) return `scan failed: ${result.code}${result.error ? ' — ' + result.error : ''}`
          if (result.count === 0) return 'no orphan subagent sessions'
          const lines = result.orphans.map((row) => `- ${row.id}${row.running ? ' [running]' : ''}${row.canRescue ? '' : ' [no completed turn]'} parent=${row.parentId === null ? 'none' : row.parentId} label=${row.label}`)
          return `orphan subagent sessions: ${result.count}\n` + lines.join('\n')
        }
        if (action === 'stop') {
          const ids = Array.isArray(args.ids) ? args.ids.map((id) => String(id || '').trim()).filter(Boolean) : []
          if (ids.length === 0) return 'stop requires a non-empty ids array'
          const invalid = ids.find((id) => !SESSION_ID_RE.test(id))
          if (invalid !== undefined) return `invalid session id: ${invalid}`
          const results = []
          for (const id of ids) results.push(await stopOrphanRun(ctx, id))
          return results.map((row) => `- ${row.id}: ${row.confirmed ? 'stopped' : row.stopped ? `cancel requested, not confirmed (${row.reason})` : `no-op (${row.reason})`}`).join('\n')
        }
        return `unknown action: ${action} (expected "list" or "stop")`
      },
    }))
  }).catch(() => { /* tools unavailable: the HTTP endpoint still serves web */ })
}

// --- plugin ------------------------------------------------------------------

function apply(ctx, config) {
  // 0.2.0 entry config: the profile row's resolved Config IS the delete-mode
  // section. On 0.1.x the row carries no config, so entryConfig is null and the
  // installSection path below stays authoritative.
  const entryConfig = (config && typeof config === 'object' && !Array.isArray(config)) ? config : null
  const settings = typeof ctx.get === 'function' ? ctx.get('settings') : null
  if (entryConfig) {
    // A07 single source: whenever the entry config is present (0.2.0+ loader, or
    // the manager's config store feeding the wrapped apply), it is the only
    // source of the delete-mode switch. A legacy settings service that still
    // exposes installSection must not register a second, competing namespace.
    HOST_DIAG.entryConfig = entryConfig
    HOST_DIAG.settingsValue = entryConfig[SETTINGS_FIELD] === true
    HOST_DIAG.settingsSectionRegistered = true
    HOST_DIAG.settingsSectionError = null
    HOST_DIAG.settingsSource = 'entry-config'
  } else {
    if (settings !== undefined) {
      installSettingsSection(ctx, settings)
    } else {
      try {
        ctx.inject(['settings'], (sub) => {
          installSettingsSection(ctx, sub && sub.settings ? sub.settings : sub)
        })
      } catch { /* no settings service: switch stays default (archive) */ }
    }
  }

  // HTTP delete endpoint (optional): register when a web surface appears.
  const ws = typeof ctx.get === 'function' ? ctx.get('webServer') : null
  if (ws !== undefined) {
    registerHttp(ctx, ws)
  } else {
    try {
      ctx.inject(['webServer'], (sub) => {
        registerHttp(ctx, sub && sub.webServer ? sub.webServer : sub)
      })
    } catch { /* terminal-only: no endpoint, client falls back to archive */ }
  }

  // Model tools (best-effort).
  const tools = typeof ctx.get === 'function' ? ctx.get('tools') : null
  const toolsOf = (sub) => (sub && sub.tools ? sub.tools : sub)
  if (tools !== undefined) {
    registerDeleteTool(ctx, tools)
    registerOrphanTool(ctx, tools)
  } else {
    try {
      ctx.inject(['tools'], (sub) => {
        const bound = toolsOf(sub)
        registerDeleteTool(ctx, bound)
        registerOrphanTool(ctx, bound)
      })
    } catch { /* tools absent: skip */ }
  }
}

export { apply, inject, name, fallbackSectionSchema, normalizeEntryConfig }
