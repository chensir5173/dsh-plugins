// A09 刷新调度：按源合并启动、重扫、手动、任务结束与准入恢复触发；
// 常规 300 秒、近线 60 秒遵守限频；鉴权失败停查；临时错误指数退避；
// 离网、移除、停用、重扫取消在途并拒绝迟到响应。调度器只产出安全的预算结果投影，
// 不把数据源声明、目标地址、路径或凭据引用交给展示层。

import { bindingDigest } from './sources.js'
import { toBeijingDateKey } from './calendar.js'

export const NORMAL_INTERVAL_MS = 300_000
export const NEAR_INTERVAL_MS = 60_000
export const STALE_AFTER_MS = 900_000
export const TRANSIENT_BACKOFF_BASE_MS = 30_000
export const RATE_LIMIT_BACKOFF_BASE_MS = 60_000
export const BACKOFF_CAP_MS = 15 * 60_000
// 读取时点闸门发现缓存预算已过期/跨日/跨月时，立即重取的节流窗口（避免读取风暴）。
export const FRESHNESS_RETRY_MS = 30_000

export const REFRESH_REASONS = Object.freeze(['startup', 'rescan', 'manual', 'task-end', 'admit', 'timer', 'config'])

const AUTH_FAILURE_CODES = new Set(['auth-failed', 'credential-unavailable', 'not-authorized'])
const RATE_LIMIT_CODES = new Set(['rate-limited', 'rate-limit', 'too-many-requests'])
const FATAL_FAILURE_CODES = new Set(['aborted', 'stale-response', 'network-untrusted', 'disabled', 'unknown-source'])

const FAILURE_MESSAGES = Object.freeze({
  'auth-failed': '数据源鉴权失败，已停止自动刷新',
  'credential-unavailable': '数据源凭据不可用',
  'not-authorized': '数据源尚未授权',
  'rate-limited': '数据源请求过于频繁，稍后重试',
  'timeout': '数据源请求超时',
  'http-status': '数据源返回了非成功状态',
  'request-failed': '数据源请求失败',
  'invalid-response': '数据源响应内容不合法',
  'response-too-large': '数据源响应过大',
  'redirect-rejected': '数据源返回了重定向，已被拒绝',
  'network-untrusted': '当前网络不受信任，未发起请求',
  'aborted': '数据源请求已取消',
  'stale-response': '数据源响应已过期',
  'disabled': '数据源读取已停用',
  'unknown-source': '未知数据源',
})

const SAFE_CODE_PATTERN = /^[a-z][a-z0-9-]{0,63}$/
const SAFE_LABEL_MAX = 80

/** 将任意错误码收口为安全的短标识；未知值不回显。 */
export function sanitizeCode(code, fallback = 'request-failed') {
  return typeof code === 'string' && SAFE_CODE_PATTERN.test(code) ? code : fallback
}

/** 失败分类：auth 停查；rate/transient 退避；fatal 丢弃并清空。 */
export function classifyFailure(code) {
  if (AUTH_FAILURE_CODES.has(code)) return 'auth'
  if (RATE_LIMIT_CODES.has(code)) return 'rate'
  if (FATAL_FAILURE_CODES.has(code)) return 'fatal'
  return 'transient'
}

/** 失败码对应的通用展示文案，不含底层细节。 */
export function failureMessage(code) {
  return FAILURE_MESSAGES[code] || '数据源刷新失败'
}

/** 近线（黄/红）用 60 秒，其余用 300 秒。 */
export function intervalForBudget(budget) {
  const level = budget && typeof budget === 'object' ? budget.level : null
  return level === 'yellow' || level === 'red' ? NEAR_INTERVAL_MS : NORMAL_INTERVAL_MS
}

/** 第 n 次（从 1 起）失败后的退避时长。 */
export function backoffDelayFor(category, attempt) {
  const base = category === 'rate' ? RATE_LIMIT_BACKOFF_BASE_MS : TRANSIENT_BACKOFF_BASE_MS
  const exponent = Math.max(0, Math.min((Number.isInteger(attempt) ? attempt : 1) - 1, 30))
  return Math.min(base * 2 ** exponent, BACKOFF_CAP_MS)
}

/** 只投影展示层可安全使用的预算字段，剔除内部配置对象与任何未列入白名单的键。 */
export function projectBudget(budget) {
  if (!budget || typeof budget !== 'object') return null
  const out = {}
  const copyKeys = [
    'level', 'usable', 'trustworthy', 'complete', 'calibrated', 'stale',
    'today', 'period', 'todayWorking', 'todaySpendCents', 'todaySpendKnown',
    'futureWorkingDays', 'futureReserveCents', 'todayReserveCents', 'safetyLineCents',
    'balanceCents', 'effectiveRemainingCents', 'freeCents', 'gapCents', 'monthSpendCents',
    'personalLimitApplied', 'dailyFloorCents', 'yellowBufferCents', 'monthlyBudgetCents',
    'currency', 'snapshotAsOf', 'computedAt', 'staleAfterMs',
  ]
  for (const key of copyKeys) {
    if (budget[key] === undefined) continue
    const value = budget[key]
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[key] = value
  }
  if (Array.isArray(budget.futureWorkingDates)) out.futureWorkingDates = budget.futureWorkingDates.filter((v) => typeof v === 'string').slice(0, 40)
  if (Array.isArray(budget.issues)) out.issues = budget.issues.filter((v) => typeof v === 'string').slice(0, 64)
  return out
}

function isoOrNull(ms) {
  return typeof ms === 'number' && Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/**
 * 读取时点的新鲜度/信任/授权闸门：返回 null 表示这份预算仍可作为展示与提醒依据，
 * 否则返回失效原因（stale / clock-skew / day-changed / period-changed / untrusted / unauthorized / invalid）。
 * 不信任写入时缓存的 stale 标记：每次都按传入的 nowMs 与信号重判。
 */
export function budgetValidityReason(budget, context = {}) {
  const ctx = context && typeof context === 'object' ? context : {}
  if (!budget || typeof budget !== 'object') return 'invalid'
  if (budget.usable !== true) return 'invalid'
  if (budget.stale === true) return 'stale'
  if (ctx.trusted === false) return 'untrusted'
  if (ctx.authorized === false) return 'unauthorized'
  if (ctx.enabled === false) return 'disabled'
  const nowMs = ctx.nowMs
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return 'invalid'
  const computedAtMs = typeof budget.computedAt === 'string' ? Date.parse(budget.computedAt) : NaN
  if (!Number.isFinite(computedAtMs)) return 'invalid'
  // 双时效：账单快照自身的时点（snapshotAsOf）与本地计算时点（computedAt）都必须合法、非未来、且在时效内。
  const snapshotAsOfMs = typeof budget.snapshotAsOf === 'string' ? Date.parse(budget.snapshotAsOf) : NaN
  if (!Number.isFinite(snapshotAsOfMs)) return 'invalid'
  if (nowMs < computedAtMs || nowMs < snapshotAsOfMs) return 'clock-skew'
  const limitMs = typeof budget.staleAfterMs === 'number' && Number.isFinite(budget.staleAfterMs) && budget.staleAfterMs > 0
    ? budget.staleAfterMs
    : STALE_AFTER_MS
  if (nowMs - computedAtMs > limitMs) return 'stale'
  if (nowMs - snapshotAsOfMs > limitMs) return 'stale'
  const today = toBeijingDateKey(nowMs)
  if (budget.today !== today) return 'day-changed'
  if (budget.period !== today.slice(0, 7)) return 'period-changed'
  return null
}

function safeLabel(value, fallback) {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (trimmed.length === 0) return fallback
  return trimmed.slice(0, SAFE_LABEL_MAX)
}

function defaultSetTimer(fn, ms) {
  const handle = setTimeout(fn, ms)
  if (handle && typeof handle.unref === 'function') handle.unref()
  return handle
}

function defaultClearTimer(handle) {
  clearTimeout(handle)
}

function digestOf(declaration) {
  try {
    return bindingDigest(declaration)
  } catch {
    return null
  }
}

/**
 * 创建刷新调度器。
 * @param {object} options
 * @param {object} options.reader A05 createSourceReader 的返回对象
 * @param {() => boolean} [options.trustedNetwork] 独立本机可信网络信号；缺失视为不可信
 * @param {(declaration: object, result: object, nowMs: number) => object|null} options.evaluate 评估预算
 * @param {(event: {sourceId: string, budget: object|null, atMs: number}) => Promise<void>|void} [options.onObserved] 观察结果（提醒状态机）
 * @param {(sourceId: string) => Promise<void>|void} [options.onRemoved] 源被移除/撤销/失配时清理提醒状态
 * @param {() => boolean} [options.isEnabled] 功能级开关
 * @param {() => boolean} [options.hasCapabilities] 必需宿主能力是否齐备（传输与信号）
 * @param {(entry: object) => boolean} [options.hasCapabilitiesForEntry] 按来源判断能力（混合来源）
 * @param {(entry: object) => (() => boolean)|null} [options.trustedNetworkForEntry] 按来源返回可信信号
 * @param {string[]} [options.gaps] 缺失能力列表
 * @param {() => number} [options.now]
 * @param {(fn: Function, ms: number) => unknown} [options.setTimer]
 * @param {(handle: unknown) => void} [options.clearTimer]
 */
export function createRefreshScheduler(options = {}) {
  const reader = options.reader
  if (!reader || typeof reader.refresh !== 'function' || typeof reader.discover !== 'function') {
    throw new TypeError('createRefreshScheduler 需要 A05 reader')
  }
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const setTimer = typeof options.setTimer === 'function' ? options.setTimer : defaultSetTimer
  const clearTimer = typeof options.clearTimer === 'function' ? options.clearTimer : defaultClearTimer
  const evaluate = typeof options.evaluate === 'function' ? options.evaluate : () => null
  const onObserved = typeof options.onObserved === 'function' ? options.onObserved : null
  const onRemoved = typeof options.onRemoved === 'function' ? options.onRemoved : null
  const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true
  const hasCapabilities = typeof options.hasCapabilities === 'function' ? options.hasCapabilities : () => true
  const hasCapabilitiesForEntry = typeof options.hasCapabilitiesForEntry === 'function' ? options.hasCapabilitiesForEntry : null
  const trustedNetworkForEntry = typeof options.trustedNetworkForEntry === 'function' ? options.trustedNetworkForEntry : null
  const gaps = Array.isArray(options.gaps) ? options.gaps.filter((g) => typeof g === 'string') : []
  const trustedNetwork = options.trustedNetwork

  const entries = new Map()
  const autoTasks = new Set()
  let paused = false
  let pauseReason = null
  let disposed = false
  let timerHandle = null
  let timerAt = null
  let discovery = { errors: [] }

  function readNow() {
    const value = now()
    return typeof value === 'number' && Number.isFinite(value) ? value : Date.now()
  }

  function hasTrustedSignal() {
    return typeof trustedNetwork === 'function'
  }

  function rawTrusted() {
    if (typeof trustedNetwork !== 'function') return false
    try {
      return trustedNetwork() === true
    } catch {
      return false
    }
  }

  function entryCapabilities(entry) {
    if (!hasCapabilitiesForEntry) return hasCapabilities()
    try {
      return hasCapabilitiesForEntry(entry) === true
    } catch {
      return false
    }
  }

  function entrySignal(entry) {
    if (!trustedNetworkForEntry) return trustedNetwork
    try {
      const check = trustedNetworkForEntry(entry)
      return typeof check === 'function' ? check : null
    } catch {
      return null
    }
  }

  function entryTrusted(entry) {
    const check = entrySignal(entry)
    if (typeof check !== 'function') return false
    try {
      return check() === true
    } catch {
      return false
    }
  }

  function entryGap(entry) {
    if (!entryCapabilities(entry)) return 'capability-unavailable'
    if (!entrySignal(entry)) return 'network-signal-unavailable'
    if (!entryTrusted(entry)) return 'network-untrusted'
    return null
  }

  function clearNodeTimer() {
    if (timerHandle !== null) {
      try {
        clearTimer(timerHandle)
      } catch {
        // 忽略清理异常
      }
      timerHandle = null
    }
    timerAt = null
  }

  function makeEntry(declaration) {
    return {
      id: declaration.id,
      label: safeLabel(declaration.label, declaration.id),
      digest: digestOf(declaration),
      gen: 0,
      inFlight: null,
      pendingReason: null,
      lastAttemptAt: null,
      lastResult: null,
      budget: null,
      fetchedAt: null,
      status: 'idle',
      failure: null,
      authBlocked: false,
      errorCount: 0,
      backoffUntil: 0,
      // 声明来自内置受限适配器；只用于按来源选择能力/信任与时效窗口，不进入公开视图。
      adapter: typeof declaration.adapter === 'string' && declaration.adapter.length > 0 ? declaration.adapter : null,
      trustPaused: false,
      // 失效后立即重取的节流截止时间（不绕过退避/鉴权停查）
      freshnessRetryAt: 0,
    }
  }

  function cancelEntry(entry) {
    entry.gen += 1
    const handle = entry.inFlight
    entry.inFlight = null
    entry.pendingReason = null
    if (handle && handle.controller) {
      try {
        handle.controller.abort()
      } catch {
        // 忽略取消异常
      }
    }
  }

  function clearEntryResult(entry) {
    entry.lastResult = null
    entry.budget = null
    entry.fetchedAt = null
    entry.failure = null
  }

  function readDeclarations() {
    let discovered
    try {
      discovered = reader.discover()
    } catch {
      return { declarations: [], errors: ['discovery-failed'] }
    }
    const list = discovered && Array.isArray(discovered.sources) ? discovered.sources : []
    const errors = discovered && Array.isArray(discovered.errors)
      ? discovered.errors.map((item) => sanitizeCode(item && item.code, 'invalid-declaration'))
      : []
    return { declarations: list.filter((d) => d && typeof d.id === 'string'), errors }
  }

  /** 同步声明集合：移除的源取消在途、清空结果并清理提醒状态；绑定漂移视同移除重建。 */
  async function syncSources() {
    const { declarations, errors } = readDeclarations()
    discovery = { errors }
    const seen = new Set()
    const removed = []
    for (const declaration of declarations) {
      if (seen.has(declaration.id)) continue
      seen.add(declaration.id)
      const digest = digestOf(declaration)
      const existing = entries.get(declaration.id)
      if (existing) {
        if (existing.digest === digest) continue
        // 声明绑定发生变化：旧授权与旧结果全部失效。
        cancelEntry(existing)
        entries.delete(declaration.id)
        removed.push(declaration.id)
      }
      entries.set(declaration.id, makeEntry(declaration))
    }
    for (const [id, entry] of [...entries.entries()]) {
      if (seen.has(id)) continue
      cancelEntry(entry)
      entries.delete(id)
      removed.push(id)
    }
    for (const id of removed) {
      try {
        if (onRemoved) await onRemoved(id)
      } catch {
        // 提醒状态清理失败不影响调度；状态机自身按未知处理
      }
    }
    return { removed }
  }

  function pauseAll(reason) {
    clearNodeTimer()
    for (const entry of entries.values()) {
      cancelEntry(entry)
      clearEntryResult(entry)
      entry.status = 'idle'
      entry.lastAttemptAt = null
      entry.errorCount = 0
      entry.backoffUntil = 0
      entry.freshnessRetryAt = 0
    }
    paused = true
    pauseReason = reason
  }

  /** 仅挂起单个失去能力/信任的来源；混合来源下不能连带清空其它来源。 */
  function suspendEntry(entry) {
    cancelEntry(entry)
    clearEntryResult(entry)
    entry.status = 'idle'
    entry.lastAttemptAt = null
    entry.errorCount = 0
    entry.backoffUntil = 0
    entry.freshnessRetryAt = 0
    entry.trustPaused = true
  }

  /**
   * 按来源核对能力/信任。不可用即清结果并取消在途；首次恢复时只立即补取该源。
   * 返回当前是否可用；调用方传入 resume=false 时可自行触发而不额外排程。
   */
  function reconcileEntryTrust(entry, resume = true) {
    const gap = entryGap(entry)
    if (gap) {
      if (!entry.trustPaused || entry.inFlight || entry.budget || entry.lastResult || entry.failure || entry.status !== 'idle') {
        suspendEntry(entry)
      }
      return gap
    }
    if (entry.trustPaused) {
      entry.trustPaused = false
      if (resume && !disposed) scheduleAuto('admit', { sourceId: entry.id })
    }
    return null
  }

  function wake() {
    paused = false
    pauseReason = null
  }

  function capabilityGap() {
    if (!isEnabled()) return 'feature-disabled'
    if (!hasCapabilities()) return gaps.length > 0 ? gaps[0] : 'capability-unavailable'
    return null
  }

  /** 非阻塞自动触发（读取时点闸门触发的重取）；登记到 autoTasks，供 whenIdle 等待收敛。 */
  function scheduleAuto(reason, triggerOptions) {
    if (disposed) return
    let task
    task = Promise.resolve()
      .then(() => trigger(reason, triggerOptions))
      .catch(() => {})
      .finally(() => {
        autoTasks.delete(task)
      })
    autoTasks.add(task)
  }

  /**
   * 信任/能力纵深防御：每次投影或领取前重新读取可信信号与能力，不依赖调用方先调 syncTrust。
   * 丢失即取消在途、清空全部结果并休眠；恢复后不阻塞地按 admit 立即重取。
   */
  function reconcileTrust() {
    if (disposed) return
    const gap = capabilityGap()
    if (gap) {
      if (!paused || pauseReason !== gap) pauseAll(gap)
      return
    }
    if (!hasTrustedSignal() || !rawTrusted()) {
      if (!paused || pauseReason !== 'network-untrusted') pauseAll('network-untrusted')
      return
    }
    if (paused && pauseReason === 'network-untrusted') {
      wake()
      scheduleAuto('admit')
    }
  }

  function entryBudgetValid(entry, nowMs) {
    if (!entry.budget || !entry.lastResult) return false
    return budgetValidityReason(entry.budget, {
      nowMs,
      trusted: !paused && hasTrustedSignal() && rawTrusted() && entryTrusted(entry),
      authorized: safeIsAuthorized(entry.id),
      enabled: isEnabled(),
    }) === null
  }

  /**
   * 读取时点的时效纵深：过期、跨日、跨月或授权/信任失效的已缓存预算立即清除（不再展示、不再提醒），
   * 清空不重置提醒风险区间（未知不等于恢复）。
   *
   * 失效源的重取按源节流为两段：
   * - 首次失效（freshnessRetryAt 未设置或已到点）：立即把重试窗口推到 now+30s，并仅对该源非阻塞地
   *   admit 一次（不连带刷新健康源；若该源在退避/鉴权停查/在途/未授权，则一个都不放行）；
   * - 首次重取回来仍是失效数据（handleSuccess 保留 freshnessRetryAt）时，本函数不再立即重取；
   *   窗口未到点只重排定时器，到点由 nextDue 交给到期定时器自动补取一次。即使窗口内被反复轮询
   *   （getState/claimAlerts），也不会把窗口推回常规 300s，不会忙循环或叠加请求。
   * 退避期内（如失败后的 30s/60s…）与鉴权停查优先于新鲜度窗口：保持清空直到退避截止/人工重试。
   */
  function reconcileFreshness(nowMs) {
    let invalidated = false
    let needTimer = false
    const immediateIds = []
    for (const entry of entries.values()) {
      const hasCached = Boolean(entry.budget || entry.lastResult)
      const retryAt = entry.freshnessRetryAt || 0
      // 既无缓存结果也不在新鲜度补取窗口内的源，不参与时效判定。
      if (!hasCached && retryAt <= 0) continue
      if (hasCached && entryBudgetValid(entry, nowMs)) {
        entry.freshnessRetryAt = 0
        continue
      }
      if (hasCached) {
        clearEntryResult(entry)
        if (entry.status === 'ok') entry.status = 'idle'
        invalidated = true
      }
      needTimer = true
      // 在途/鉴权停查/未授权/退避进行中：不安排自动补取（退避与停查优先）。
      if (entry.inFlight || entry.authBlocked || entry.status === 'unauthorized') continue
      if (entryGap(entry)) continue
      if (entry.errorCount > 0 && entry.backoffUntil > nowMs) continue
      // 仅窗口到点（含首次）才登记一次立即补取；窗口未到点只等待定时器。
      if (retryAt <= nowMs) {
        entry.freshnessRetryAt = nowMs + FRESHNESS_RETRY_MS
        immediateIds.push(entry.id)
      }
    }
    if (!invalidated && !needTimer) return
    scheduleTimer()
    if (immediateIds.length === 0) return
    if (disposed || paused || capabilityGap() !== null) return
    // 按失效源逐个补取一次：admit 只带该源 id，不连带刷新健康源。
    for (const id of immediateIds) scheduleAuto('admit', { sourceId: id })
  }

  function isCurrent(entry, handle) {
    return !disposed && entries.get(entry.id) === entry && entry.inFlight === handle && handle.gen === entry.gen
  }

  function cadenceDue(entry) {
    if (entry.lastAttemptAt === null) return 0
    return entry.lastAttemptAt + intervalForBudget(entry.budget)
  }

  /**
   * 失败后的下一次到期时间就是退避截止点；成功或从未失败才按常规/近线节奏。
   * 新鲜度补取窗口（freshnessRetryAt）是更早的到期点：窗口内轮询只重排定时器，
   * 到点由该定时器自动按源补取一次（退避仍优先，因为 backoffUntil 先返回）。
   */
  function nextDue(entry) {
    if (entry.errorCount > 0 && entry.backoffUntil > 0) return entry.backoffUntil
    if (entry.freshnessRetryAt > 0) return Math.min(cadenceDue(entry), entry.freshnessRetryAt)
    return cadenceDue(entry)
  }

  function scheduleTimer() {
    clearNodeTimer()
    if (disposed || paused || !isEnabled() || !hasCapabilities() || !hasTrustedSignal() || !rawTrusted()) return
    const nowMs = readNow()
    let earliest = Infinity
    for (const entry of entries.values()) {
      if (entryGap(entry)) continue
      if (entry.inFlight || entry.pendingReason || entry.authBlocked || entry.status === 'unauthorized') continue
      const due = nextDue(entry)
      if (due < earliest) earliest = due
    }
    if (!Number.isFinite(earliest)) return
    timerAt = earliest
    const delay = Math.max(0, earliest - nowMs)
    try {
      timerHandle = setTimer(() => {
        timerHandle = null
        timerAt = null
        if (disposed) return
        Promise.resolve(trigger('timer')).catch(() => {})
      }, delay)
    } catch {
      timerHandle = null
      timerAt = null
    }
  }

  function safeIsAuthorized(id) {
    try {
      return typeof reader.isAuthorized === 'function' ? reader.isAuthorized(id) === true : true
    } catch {
      return false
    }
  }

  async function notifyObserved(entry, budget, atMs) {
    if (!onObserved) return
    try {
      await onObserved({ sourceId: entry.id, budget, atMs })
    } catch {
      // 提醒状态写入失败不阻断刷新，也不回滚安全快照
    }
  }

  async function handleFailure(entry, handle, error) {
    const nowMs = readNow()
    const code = sanitizeCode(error && error.code)
    const category = classifyFailure(code)
    if (category === 'auth' && code === 'not-authorized') {
      // 授权已被撤销或声明漂移：清空结果与提醒状态，等待重新授权
      clearEntryResult(entry)
      entry.status = 'unauthorized'
      entry.authBlocked = false
      entry.errorCount = 0
      entry.backoffUntil = 0
      entry.lastAttemptAt = null
      try {
        if (onRemoved) await onRemoved(entry.id)
      } catch {
        // 忽略
      }
      return
    }
    if (category === 'fatal') {
      if (code === 'network-untrusted') {
        if (hasCapabilitiesForEntry || trustedNetworkForEntry) {
          suspendEntry(entry)
          return
        }
        pauseAll('network-untrusted')
        return
      }
      if (code === 'disabled') {
        pauseAll('disabled')
        return
      }
      // aborted / stale-response / unknown-source：丢弃迟到结果并清空旧结果
      clearEntryResult(entry)
      entry.status = 'idle'
      entry.errorCount = 0
      entry.backoffUntil = 0
      entry.lastAttemptAt = null
      return
    }
    // 任何失败都先清空旧结果（不再展示过期/失败前的金额），再记录本次失败。
    clearEntryResult(entry)
    entry.errorCount += 1
    if (category === 'auth') {
      clearEntryResult(entry)
      entry.authBlocked = true
      entry.status = 'auth-failed'
      entry.failure = { code }
      entry.errorCount = 0
      entry.backoffUntil = 0
      entry.lastAttemptAt = nowMs
      return
    }
    const delay = backoffDelayFor(category, entry.errorCount)
    let hint = 0
    if (error && typeof error.retryAfterMs === 'number' && Number.isFinite(error.retryAfterMs) && error.retryAfterMs > 0) {
      hint = Math.min(Math.ceil(error.retryAfterMs), 24 * 60 * 60_000)
    }
    entry.backoffUntil = nowMs + Math.max(delay, hint)
    entry.status = category === 'rate' ? 'rate-limited' : 'error'
    entry.failure = { code: category === 'rate' ? 'rate-limited' : code }
  }

  function handleSuccess(entry, result) {
    const nowMs = readNow()
    let budget = null
    try {
      budget = evaluate(entry, result, nowMs)
    } catch {
      budget = null
    }
    entry.lastResult = result
    entry.budget = budget
    entry.fetchedAt = typeof result.fetchedAt === 'string' && result.fetchedAt.length <= 40 ? result.fetchedAt : isoOrNull(nowMs)
    entry.status = 'ok'
    entry.failure = null
    entry.errorCount = 0
    entry.backoffUntil = 0
    entry.authBlocked = false
    const valid = budget !== null && budgetValidityReason(budget, {
      nowMs,
      trusted: !paused && hasTrustedSignal() && rawTrusted() && entryTrusted(entry),
      authorized: safeIsAuthorized(entry.id),
      enabled: isEnabled(),
    }) === null
    // 取回的新结果本身仍失效（快照超龄/缺时点）时保留节流窗口，避免每次读取都立刻重试。
    if (valid) entry.freshnessRetryAt = 0
    else if (!((entry.freshnessRetryAt || 0) > nowMs)) entry.freshnessRetryAt = nowMs + FRESHNESS_RETRY_MS
    return budget
  }

  function startRun(entry, reason) {
    const controller = new AbortController()
    const handle = { controller, gen: entry.gen, reason }
    const startedAt = readNow()
    entry.inFlight = handle
    entry.lastAttemptAt = startedAt
    entry.pendingReason = null
    const promise = (async () => {
      try {
        let result
        try {
          result = await reader.refresh(entry.id, { signal: controller.signal })
        } catch (error) {
          if (!isCurrent(entry, handle)) return
          await handleFailure(entry, handle, error)
          return
        }
        if (!isCurrent(entry, handle)) return
        if (!result || result.ok !== true) {
          await handleFailure(entry, handle, { code: 'invalid-response' })
          return
        }
        const budget = handleSuccess(entry, result)
        await notifyObserved(entry, budget, readNow())
      } finally {
        if (entry.inFlight === handle) {
          entry.inFlight = null
          const pending = entry.pendingReason
          entry.pendingReason = null
          scheduleTimer()
          if (pending && !disposed) {
            try {
              await trigger(pending, { sourceId: entry.id })
            } catch {
              // 后续触发失败时由定时器重试
            }
          }
        }
      }
    })()
    handle.promise = promise
    return promise
  }

  function nextRefreshAt(entry) {
    if (disposed || paused || !isEnabled() || !hasCapabilities() || !hasTrustedSignal() || !rawTrusted() || entryGap(entry)) return null
    if (entry.authBlocked || entry.status === 'unauthorized' || entry.inFlight) return null
    const nowMs = readNow()
    // 从未尝试且不在新鲜度补取窗口内的源没有任何已排定的刷新。
    if (entry.lastAttemptAt === null && !((entry.freshnessRetryAt || 0) > 0)) return null
    const due = nextDue(entry)
    return isoOrNull(Math.max(due, nowMs))
  }

  /**
   * 事件触发刷新。立即原因（manual/admit/rescan）跳过常规节奏但仍受退避约束；
   * 自动原因（startup/task-end/timer/config）服从节奏与退避。在途时合并为一次待刷新。
   */
  async function trigger(reason, triggerOptions = {}) {
    if (disposed) return { reason, started: [], skipped: 'disposed' }
    if (!REFRESH_REASONS.includes(reason)) return { reason, started: [], skipped: 'invalid-reason' }
    const gap = capabilityGap()
    if (gap) {
      pauseAll(gap)
      return { reason, started: [], skipped: gap }
    }
    if (!hasTrustedSignal() || !rawTrusted()) {
      pauseAll('network-untrusted')
      return { reason, started: [], skipped: 'network-untrusted' }
    }
    await syncSources()
    if (!hasTrustedSignal() || !rawTrusted()) {
      pauseAll('network-untrusted')
      return { reason, started: [], skipped: 'network-untrusted' }
    }
    if (paused) wake()
    const nowMs = readNow()
    const filterId = triggerOptions && typeof triggerOptions.sourceId === 'string' ? triggerOptions.sourceId : null
    const started = []
    const skipped = []
    if (filterId !== null && !entries.has(filterId)) {
      scheduleTimer()
      return { reason, started, skipped: [{ sourceId: filterId, reason: 'unknown-source' }] }
    }
    for (const entry of entries.values()) {
      if (filterId !== null && entry.id !== filterId) continue
      const sourceGap = reconcileEntryTrust(entry, false)
      if (sourceGap) {
        skipped.push({ sourceId: entry.id, reason: sourceGap })
        continue
      }
      if (entry.inFlight) {
        // 合并：在途期间同一源只保留一次后续刷新
        if (entry.pendingReason === null || reason === 'manual' || reason === 'rescan') entry.pendingReason = reason
        skipped.push({ sourceId: entry.id, reason: 'merged' })
        continue
      }
      if (!safeIsAuthorized(entry.id)) {
        if (entry.lastResult || entry.budget || entry.status === 'ok') {
          clearEntryResult(entry)
          try {
            if (onRemoved) await onRemoved(entry.id)
          } catch {
            // 忽略
          }
        }
        entry.status = 'unauthorized'
        entry.authBlocked = false
        entry.errorCount = 0
        entry.backoffUntil = 0
        entry.freshnessRetryAt = 0
        entry.lastAttemptAt = null
        entry.pendingReason = null
        skipped.push({ sourceId: entry.id, reason: 'not-authorized' })
        continue
      }
      if (entry.status === 'unauthorized') entry.status = 'idle'
      const immediate = reason === 'manual' || reason === 'rescan' || reason === 'admit'
      if (reason === 'rescan') {
        entry.authBlocked = false
        entry.errorCount = 0
        entry.backoffUntil = 0
        entry.freshnessRetryAt = 0
        entry.lastAttemptAt = null
      } else if (reason === 'manual') {
        if (entry.authBlocked) {
          entry.authBlocked = false
          entry.errorCount = 0
          entry.backoffUntil = 0
          entry.freshnessRetryAt = 0
          entry.lastAttemptAt = null
          if (entry.status === 'auth-failed') entry.status = 'idle'
        } else if (nowMs < entry.backoffUntil) {
          skipped.push({ sourceId: entry.id, reason: 'backoff' })
          continue
        }
      } else if (immediate) {
        // admit：不绕过鉴权停查，仍受退避约束
        if (entry.authBlocked) {
          skipped.push({ sourceId: entry.id, reason: 'auth-blocked' })
          continue
        }
        if (nowMs < entry.backoffUntil) {
          skipped.push({ sourceId: entry.id, reason: 'backoff' })
          continue
        }
      } else {
        if (entry.authBlocked) {
          skipped.push({ sourceId: entry.id, reason: 'auth-blocked' })
          continue
        }
        const due = nextDue(entry)
        if (nowMs < due) {
          skipped.push({ sourceId: entry.id, reason: due === entry.backoffUntil && entry.backoffUntil > 0 ? 'backoff' : 'not-due' })
          continue
        }
      }
      startRun(entry, reason)
      started.push(entry.id)
    }
    scheduleTimer()
    return { reason, started, skipped }
  }

  /** 重扫：清空全部旧结果与错误、取消在途、让 A05 失效旧代，再按声明立即刷新。 */
  async function rescan() {
    if (disposed) return { reason: 'rescan', started: [], skipped: 'disposed' }
    for (const entry of entries.values()) {
      cancelEntry(entry)
      clearEntryResult(entry)
      entry.gen += 1
      entry.status = 'idle'
      entry.authBlocked = false
      entry.errorCount = 0
      entry.backoffUntil = 0
      entry.freshnessRetryAt = 0
      entry.lastAttemptAt = null
      entry.pendingReason = null
    }
    try {
      if (typeof reader.invalidate === 'function') reader.invalidate()
    } catch {
      // 忽略
    }
    await syncSources()
    return trigger('rescan')
  }

  /** 检测可信信号跃迁：丢失即取消在途、清空结果并休眠；恢复后按 admit 立即刷新。 */
  async function syncTrust() {
    if (disposed) return { phase: 'disposed' }
    const gap = capabilityGap()
    if (gap) {
      pauseAll(gap)
      return { phase: 'sleeping', reason: gap, skipped: gap }
    }
    if (!hasTrustedSignal() || !rawTrusted()) {
      pauseAll('network-untrusted')
      return { phase: 'sleeping', reason: 'network-untrusted', skipped: 'network-untrusted' }
    }
    for (const entry of entries.values()) reconcileEntryTrust(entry)
    const wasPaused = paused
    if (wasPaused) wake()
    const summary = await trigger('admit')
    return { phase: 'active', wake: wasPaused, ...summary }
  }

  /** 撤销/移除/声明失配：立即取消该源在途并清空结果与提醒状态。 */
  async function forgetSource(sourceId) {
    const entry = entries.get(sourceId)
    if (entry) {
      cancelEntry(entry)
      clearEntryResult(entry)
      entry.status = 'unauthorized'
      entry.authBlocked = false
      entry.errorCount = 0
      entry.backoffUntil = 0
      entry.freshnessRetryAt = 0
      entry.lastAttemptAt = null
      entry.pendingReason = null
    }
    try {
      if (onRemoved) await onRemoved(sourceId)
    } catch {
      // 忽略
    }
    scheduleTimer()
  }

  /** 授权后清除失败/退避并立即刷新该源。 */
  async function authorizeAndRefresh(sourceId) {
    await syncSources()
    const entry = entries.get(sourceId)
    if (entry) {
      entry.authBlocked = false
      entry.status = 'idle'
      entry.failure = null
      entry.errorCount = 0
      entry.backoffUntil = 0
      entry.freshnessRetryAt = 0
      entry.lastAttemptAt = null
    }
    return trigger('manual', { sourceId })
  }

  /** 设置/日历变化后，用已缓存的安全快照重新评估预算并通知提醒状态机（不发起网络请求）。 */
  async function refreshEvaluations() {
    if (disposed) return
    const nowMs = readNow()
    for (const entry of entries.values()) {
      if (!entry.lastResult || entry.inFlight) continue
      let budget = null
      try {
        budget = evaluate(entry, entry.lastResult, nowMs)
      } catch {
        budget = null
      }
      if (budgetValidityReason(budget, {
        nowMs,
        trusted: !paused && hasTrustedSignal() && rawTrusted() && entryTrusted(entry),
        authorized: safeIsAuthorized(entry.id),
        enabled: isEnabled(),
      }) !== null) {
        // 旧快照重算后仍过期/跨日/跨月/不可用：不展示、不写入提醒状态
        clearEntryResult(entry)
        if (entry.status === 'ok') entry.status = 'idle'
        continue
      }
      entry.budget = budget
      await notifyObserved(entry, budget, nowMs)
    }
    scheduleTimer()
  }

  /** 等待当前及合并产生的后续刷新全部收敛。 */
  async function whenIdle() {
    for (;;) {
      const tasks = []
      for (const task of autoTasks) tasks.push(task)
      for (const entry of entries.values()) {
        if (entry.inFlight) tasks.push(entry.inFlight.promise)
      }
      if (tasks.length === 0) break
      await Promise.allSettled(tasks)
    }
  }

  function dispose() {
    if (disposed) return
    for (const entry of entries.values()) cancelEntry(entry)
    clearNodeTimer()
    disposed = true
    paused = true
    pauseReason = 'disposed'
  }

  function entryView(entry) {
    const nowMs = readNow()
    let budget = projectBudget(entry.budget)
    if (budget && budgetValidityReason(entry.budget, {
      nowMs,
      trusted: !disposed && !paused && hasTrustedSignal() && rawTrusted() && entryTrusted(entry),
      authorized: safeIsAuthorized(entry.id),
      enabled: isEnabled(),
    }) !== null) {
      budget = null
    }
    return {
      id: entry.id,
      label: entry.label,
      authorized: safeIsAuthorized(entry.id),
      status: entry.status,
      refreshing: Boolean(entry.inFlight),
      pending: entry.pendingReason !== null,
      lastAttemptAt: isoOrNull(entry.lastAttemptAt),
      fetchedAt: entry.fetchedAt,
      computedAt: budget ? budget.computedAt ?? null : null,
      budget,
      issues: budget && Array.isArray(budget.issues) ? budget.issues.slice() : [],
      failure: entry.failure ? { code: sanitizeCode(entry.failure.code), message: failureMessage(sanitizeCode(entry.failure.code)) } : null,
      authBlocked: entry.authBlocked,
      backoffUntil: nowMs < entry.backoffUntil ? isoOrNull(entry.backoffUntil) : null,
      nextRefreshAt: nextRefreshAt(entry),
      errorCount: entry.errorCount,
    }
  }

  function getState() {
    const nowMs = readNow()
    if (!disposed) {
      reconcileTrust()
      if (!paused) {
        for (const entry of entries.values()) reconcileEntryTrust(entry)
        reconcileFreshness(nowMs)
      }
    }
    const sources = [...entries.values()].map(entryView)
    let phase = 'active'
    let reason = null
    if (disposed) {
      phase = 'disposed'
      reason = 'disposed'
    } else if (paused) {
      phase = 'sleeping'
      reason = pauseReason
    } else if (!hasTrustedSignal() || !rawTrusted()) {
      phase = 'sleeping'
      reason = 'network-untrusted'
    }
    return {
      ok: phase === 'active',
      phase,
      reason,
      gaps: phase === 'active' ? [] : (pauseReason === 'feature-disabled' || pauseReason === 'disposed' ? [] : gaps.slice()),
      trusted: hasTrustedSignal() && rawTrusted(),
      now: isoOrNull(nowMs),
      normalIntervalMs: NORMAL_INTERVAL_MS,
      nearIntervalMs: NEAR_INTERVAL_MS,
      timerAt: isoOrNull(timerAt),
      errors: discovery.errors.slice(),
      sources,
    }
  }

  return {
    trigger,
    rescan,
    syncTrust,
    forgetSource,
    authorizeAndRefresh,
    refreshEvaluations,
    whenIdle,
    dispose,
    getState,
    // 测试与宿主路由可读的内部安全判别：仅暴露当前源数量与定时器，不泄露声明
    sourceIds: () => [...entries.keys()],
  }
}
