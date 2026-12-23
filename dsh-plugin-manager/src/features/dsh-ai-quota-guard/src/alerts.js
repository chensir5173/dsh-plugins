// A09 预算预警去重状态机：按 profile/来源/账期/风险区间保存最少状态，
// 只记 period、risk、alertedOn，不落原始账单、金额或凭据。
// 风险区间：触零一次；同一持续风险次日首次使用再提醒一次；可信恢复后清除区间，再次触零重新提醒；
// 未知（缺数、过期、不可信、未校准）不重置风险区间，也绝不当作恢复。
// 领取在文件目录锁内读-判-写标记日期，多个会话并发领取只有一个能拿到提醒。

import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { toBeijingDateKey, isValidDateKey } from './calendar.js'

export const ALERT_STATE_SCHEMA_VERSION = 1
export const ALERT_STATE_FILE = 'alerts.json'
export const ALERT_LOCK_DIR = 'alerts.lock'

const SOURCE_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/
const LOCK_STALE_MS = 30_000
const LOCK_TIMEOUT_MS = 5_000
const MAX_STATE_BYTES = 256 * 1024

/** 只含最小去重字段的空状态。 */
export function emptyAlertState() {
  return { schemaVersion: ALERT_STATE_SCHEMA_VERSION, sources: {} }
}

function cloneState(state) {
  const sources = {}
  for (const [id, rec] of Object.entries(state.sources)) {
    sources[id] = { period: rec.period, risk: rec.risk, alertedOn: rec.alertedOn }
  }
  return { schemaVersion: ALERT_STATE_SCHEMA_VERSION, sources }
}

function validRecord(rec) {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return false
  if (typeof rec.period !== 'string' || !PERIOD_PATTERN.test(rec.period)) return false
  if (typeof rec.risk !== 'boolean') return false
  if (rec.alertedOn !== null && (typeof rec.alertedOn !== 'string' || !isValidDateKey(rec.alertedOn))) return false
  return true
}

/** 清洗外部状态：版本不符、未知字段、坏条目一律丢弃；不回显原文。 */
export function sanitizeAlertState(raw) {
  const state = emptyAlertState()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return state
  if (raw.schemaVersion !== ALERT_STATE_SCHEMA_VERSION) return state
  const list = raw.sources
  if (!list || typeof list !== 'object' || Array.isArray(list)) return state
  for (const id of Object.keys(list)) {
    if (!SOURCE_ID_PATTERN.test(id)) continue
    const rec = list[id]
    if (!validRecord(rec)) continue
    state.sources[id] = { period: rec.period, risk: rec.risk, alertedOn: rec.alertedOn }
  }
  return state
}

/**
 * 判定一次预算观察对风险区间的意义：
 * - risk：可用且触零（红）；
 * - safe：可用、可信且未触零（绿/黄）——才允许视为恢复；
 * - unknown：其余（缺数、过期、不可信、降级黄、未校准等）不重置。
 */
export function decideObservation(budget) {
  if (!budget || typeof budget !== 'object') return 'unknown'
  if (budget.usable !== true) return 'unknown'
  // 写入时已标记过期的预算不算风险也不算恢复：未知不重置风险区间。
  if (budget.stale === true) return 'unknown'
  if (budget.level === 'red') return 'risk'
  if ((budget.level === 'green' || budget.level === 'yellow') && budget.trustworthy === true) return 'safe'
  return 'unknown'
}

function periodOf(budget) {
  return budget && typeof budget.period === 'string' && PERIOD_PATTERN.test(budget.period) ? budget.period : null
}

const OBSERVATION_STALE_AFTER_MS = 900_000

/**
 * 按观察写入时点 nowMs 重判双时效：computedAt 与 snapshotAsOf 都必须合法、未过期、未指向未来，
 * budget.today / budget.period 必须与 nowMs 对应的北京时间日期/月份一致。
 */
function observationFresh(budget, nowMs) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return false
  const computedAtMs = typeof budget.computedAt === 'string' ? Date.parse(budget.computedAt) : NaN
  if (!Number.isFinite(computedAtMs)) return false
  const snapshotAsOfMs = typeof budget.snapshotAsOf === 'string' ? Date.parse(budget.snapshotAsOf) : NaN
  if (!Number.isFinite(snapshotAsOfMs)) return false
  if (nowMs < computedAtMs || nowMs < snapshotAsOfMs) return false
  const limit = typeof budget.staleAfterMs === 'number' && Number.isFinite(budget.staleAfterMs) && budget.staleAfterMs > 0
    ? budget.staleAfterMs
    : OBSERVATION_STALE_AFTER_MS
  if (nowMs - computedAtMs > limit) return false
  if (nowMs - snapshotAsOfMs > limit) return false
  const today = toBeijingDateKey(nowMs)
  if (budget.today !== today) return false
  if (budget.period !== today.slice(0, 7)) return false
  return true
}

/** 纯函数：应用一次预算观察，返回新状态与是否变化；不修改入参。 */
export function applyObservation(state, sourceId, budget, nowMs) {
  const base = sanitizeAlertState(state)
  if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) return { changed: false, state: base }
  const decision = decideObservation(budget)
  if (decision === 'unknown') return { changed: false, state: base, decision }
  if (nowMs !== undefined && !observationFresh(budget, nowMs)) {
    return { changed: false, state: base, decision: 'unknown' }
  }
  const period = periodOf(budget)
  if (!period) return { changed: false, state: base, decision: 'unknown' }
  const prev = base.sources[sourceId]
  if (decision === 'risk') {
    if (prev && prev.period === period && prev.risk === true) return { changed: false, state: base, decision }
    base.sources[sourceId] = { period, risk: true, alertedOn: null }
    return { changed: true, state: base, decision }
  }
  // safe：可信恢复，清除风险区间与已提醒标记
  if (prev && prev.period === period && prev.risk === false && prev.alertedOn === null) {
    return { changed: false, state: base, decision }
  }
  base.sources[sourceId] = { period, risk: false, alertedOn: null }
  return { changed: true, state: base, decision }
}

function writeStateAtomic(filePath, state) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)
  const text = JSON.stringify(cloneState(state)) + '\n'
  try {
    fs.writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
    fs.renameSync(tmp, filePath)
  } catch (error) {
    try {
      fs.unlinkSync(tmp)
    } catch {
      // 忽略
    }
    throw error
  }
}

function readStateFile(filePath) {
  let text
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile() || stat.size > MAX_STATE_BYTES) return emptyAlertState()
    text = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyAlertState()
    throw error
  }
  try {
    return sanitizeAlertState(JSON.parse(text))
  } catch {
    // 损坏的状态文件不阻断提醒：按未知空状态处理，绝不当作恢复
    return emptyAlertState()
  }
}

function sleepReal(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    if (timer && typeof timer.unref === 'function') timer.unref()
  })
}

async function acquireDirLock(lockDir, lockTimeoutMs, staleLockMs, waitImpl) {
  fs.mkdirSync(path.dirname(lockDir), { recursive: true })
  const start = Date.now()
  let delay = 1
  for (;;) {
    try {
      fs.mkdirSync(lockDir)
      return () => {
        try {
          fs.rmdirSync(lockDir)
        } catch {
          // 忽略
        }
      }
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw error
      try {
        const stat = fs.statSync(lockDir)
        if (Date.now() - stat.mtimeMs > staleLockMs) {
          try {
            fs.rmdirSync(lockDir)
          } catch {
            // 其他会话可能已抢到
          }
          continue
        }
      } catch {
        // 锁刚被释放，立即重试
        continue
      }
      if (Date.now() - start >= lockTimeoutMs) {
        const locked = new Error('alert state is locked')
        locked.code = 'alert-state-locked'
        throw locked
      }
      await waitImpl(delay)
      delay = Math.min(delay * 2, 25)
    }
  }
}

/**
 * 创建预警去重状态存储。所有读写都在同一目录锁内完成，状态以临时文件 + 原子重命名落盘。
 * @param {object} options
 * @param {string} options.filePath alerts.json 的绝对路径（位于独立 profileDir 下）
 * @param {() => number} [options.now]
 * @param {number} [options.lockTimeoutMs]
 * @param {number} [options.staleLockMs]
 * @param {(ms: number) => Promise<void>} [options.wait]
 */
export function createAlertStore(options = {}) {
  const filePath = options.filePath
  if (typeof filePath !== 'string' || filePath.length === 0) throw new TypeError('createAlertStore 需要 filePath')
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const lockDir = typeof options.lockDir === 'string' && options.lockDir.length > 0
    ? options.lockDir
    : path.join(path.dirname(filePath), ALERT_LOCK_DIR)
  const lockTimeoutMs = Number.isFinite(options.lockTimeoutMs) ? options.lockTimeoutMs : LOCK_TIMEOUT_MS
  const staleLockMs = Number.isFinite(options.staleLockMs) ? options.staleLockMs : LOCK_STALE_MS
  const waitImpl = typeof options.wait === 'function' ? options.wait : sleepReal

  async function withLock(fn) {
    const release = await acquireDirLock(lockDir, lockTimeoutMs, staleLockMs, waitImpl)
    try {
      const state = readStateFile(filePath)
      const result = fn(state)
      if (result.changed) writeStateAtomic(filePath, result.state)
      return result
    } finally {
      release()
    }
  }

  function resolveMs(nowMs) {
    const value = nowMs === undefined ? now() : nowMs
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('nowMs must be finite')
    return value
  }

  /** 读取清洗后的去重状态（只读，无写入）。 */
  function read() {
    return cloneState(readStateFile(filePath))
  }

  /** 应用一次预算观察；未知不改变状态。 */
  async function observe(input) {
    const sourceId = input && input.sourceId
    const budget = input && input.budget
    if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) {
      const error = new TypeError('invalid sourceId')
      error.code = 'invalid-source-id'
      throw error
    }
    const nowMs = resolveMs(input.nowMs)
    const result = await withLock((state) => applyObservation(state, sourceId, budget, nowMs))
    return { changed: result.changed === true, decision: result.decision || 'unknown', state: cloneState(result.state) }
  }

  /** 清除指定来源的提醒状态（移除、撤销、停用、重扫失配）。 */
  async function remove(sourceId) {
    if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) return { changed: false }
    const result = await withLock((state) => {
      if (!Object.prototype.hasOwnProperty.call(state.sources, sourceId)) return { changed: false, state }
      delete state.sources[sourceId]
      return { changed: true, state }
    })
    return { changed: result.changed === true }
  }

  /**
   * 原子领取待提醒项：仅对仍处风险区间、今日尚未提醒、且宿主确认当前预算为可信红线的来源发放。
   * 领取成功即在同一把锁内把 alertedOn 写为今日，后续会话/调用只能得到空结果。
   * @param {object} input
   * @param {number} [input.nowMs]
   * @param {boolean} [input.alertsEnabled]
   * @param {(sourceId: string) => ({label?: string, gapCents?: number|null, freeCents?: number|null, currency?: string|null}|null)} [input.resolveDetail]
   */
  async function claim(input = {}) {
    const nowMs = resolveMs(input.nowMs)
    const today = toBeijingDateKey(nowMs)
    if (input.alertsEnabled !== true) {
      const state = readStateFile(filePath)
      return { alerts: [], changed: false, today, state: cloneState(state) }
    }
    const resolveDetail = typeof input.resolveDetail === 'function' ? input.resolveDetail : () => null
    const result = await withLock((state) => {
      const alerts = []
      let changed = false
      for (const sourceId of Object.keys(state.sources).sort()) {
        const rec = state.sources[sourceId]
        if (rec.risk !== true || rec.alertedOn === today) continue
        // 跨月后旧账期的风险状态绝不发放，也不标记领取。
        if (rec.period !== today.slice(0, 7)) continue
        let detail = null
        try {
          detail = resolveDetail(sourceId)
        } catch {
          detail = null
        }
        if (!detail || typeof detail !== 'object') continue
        const reason = rec.alertedOn === null ? 'entered' : 'next-day'
        rec.alertedOn = today
        changed = true
        alerts.push({
          sourceId,
          label: typeof detail.label === 'string' && detail.label.length > 0 ? detail.label.slice(0, 80) : sourceId,
          level: 'red',
          reason,
          today,
          period: rec.period,
          gapCents: Number.isInteger(detail.gapCents) ? detail.gapCents : null,
          freeCents: Number.isInteger(detail.freeCents) ? detail.freeCents : null,
          currency: typeof detail.currency === 'string' && /^[A-Z]{3}$/.test(detail.currency) ? detail.currency : null,
        })
      }
      return { alerts, changed, state }
    })
    return { alerts: result.alerts, changed: result.changed === true, today, state: cloneState(result.state) }
  }

  return { filePath, lockDir, read, observe, remove, claim }
}
