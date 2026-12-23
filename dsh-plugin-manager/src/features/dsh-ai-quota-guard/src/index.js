// A09 宿主接线：真实 A05 只读数据源 + A03 预算判定 + 提醒状态机 + 刷新调度 + 宿主路由。
// 安全边界：
// - 数据源声明里的逻辑引用 `quota/<id>` 只映射到宿主 credentials 服务的专属 owner scope
//   readRecord('dsh-ai-quota-guard/<id>')，不用 resolve/env/全局回退；
// - 网络传输与可信网络信号只接受显式注入，绝不使用全局 fetch、环境变量或内网猜测；
// - 缺失可信信号或传输能力时 fail-closed：不授权、不请求、不展示旧结果；
// - 下发/持久化状态只包含安全投影（预算判定、通用错误文案、最小提醒去重字段）。

import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { computeBudget } from './budget.js'
import { createWorkdayCalendar, toBeijingDateKey, parseIsoInstant } from './calendar.js'
import { createSourceReader, discoverSources, discoverCalendars, SourceError } from './sources.js'
import { createGetTransport, TransportError } from './transport.js'
import { createCodeMakerHubTransport, CODEMAKER_HUB_ADAPTER, CODEMAKER_HUB_STALE_AFTER_MS } from './builtin-adapter.js'
import {
  createRefreshScheduler,
  NORMAL_INTERVAL_MS,
  NEAR_INTERVAL_MS,
  sanitizeCode,
  failureMessage,
} from './refresh.js'
import { createAlertStore, ALERT_STATE_FILE } from './alerts.js'

export const name = 'dsh-ai-quota-guard'
export const HTTP_PREFIX = '/__dsh-ai-quota-guard'
export const PLUGIN_HEADER = 'x-dsh-plugin'
export const PLUGIN_HEADER_VALUE = 'dsh-ai-quota-guard'
export const AUTHORIZATIONS_FILE = 'authorizations.json'
export const DEFAULT_STALE_AFTER_MS = 15 * 60 * 1000
export const DISCOVERY_SCHEMA_VERSION = 1
export const CREDENTIAL_OWNER_SCOPE = 'dsh-ai-quota-guard'

const STATE_DIR_SEGMENTS = ['.plugin-manager', 'ai-quota-guard']
const SOURCE_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/
const CREDENTIAL_REF_PATTERN = /^quota\/[a-z][a-z0-9-]*$/
const CREDENTIAL_VALUE_PATTERN = /^[\x21-\x7E]{1,4096}$/
const BINDING_PATTERN = /^[0-9a-f]{64}$/
const CODE_PATTERN = /^[a-z][a-z0-9-]{1,63}$/
const QUOTA_FEATURE_ID = 'ai-quota-guard'
const MAX_AUTHORIZATIONS_BYTES = 256 * 1024
const MAX_HTTP_BODY_BYTES = 4096
const REFRESH_HTTP_REASONS = new Set(['manual', 'task-end'])

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function codedError(code) {
  const error = new Error(code)
  error.code = code
  return error
}

function codeOf(error, fallback = 'request-failed') {
  const code = error && typeof error.code === 'string' ? error.code : ''
  return CODE_PATTERN.test(code) ? code : fallback
}

function stateDirFor(profileDir) {
  return path.join(profileDir, ...STATE_DIR_SEGMENTS)
}

/**
 * 数据源逻辑引用 `quota/<id>` → credentials 记录键 `dsh-ai-quota-guard/<id>`。
 * 声明只能表达逻辑引用，不能直接指定宿主 credentials 的其他 scope/所有者键；非法引用返回 null。
 */
export function credentialKeyForRef(ref) {
  if (typeof ref !== 'string' || ref.length > 70 || !CREDENTIAL_REF_PATTERN.test(ref)) return null
  return `${CREDENTIAL_OWNER_SCOPE}/${ref.slice('quota/'.length)}`
}

/** 节点/宿主只读凭据解析器：只按专属 owner scope 读取 DSH credentials 记录，绝不回退环境变量或登录缓存。 */
export function createQuotaCredentialResolver(credentials) {
  return async function resolveQuotaCredential(ref) {
    const key = credentialKeyForRef(ref)
    if (key === null) throw codedError('credential-unavailable')
    if (!credentials || typeof credentials.readRecord !== 'function') {
      throw codedError('credential-unavailable')
    }
    let record
    try {
      record = await credentials.readRecord(key)
    } catch {
      throw codedError('credential-unavailable')
    }
    if (!isPlainObject(record) || record.kind !== 'api-key') throw codedError('credential-unavailable')
    // 仅接受专属记录的最小形状；携带 env 等其他键的记录不得经此路径被间接消费。
    if (Object.keys(record).some((key) => key !== 'kind' && key !== 'key')) throw codedError('credential-unavailable')
    if (typeof record.key !== 'string' || !CREDENTIAL_VALUE_PATTERN.test(record.key)) {
      throw codedError('credential-unavailable')
    }
    return record.key
  }
}

function httpStatusOf(error) {
  for (const key of ['status', 'statusCode']) {
    const value = error && error[key]
    if (Number.isInteger(value) && value >= 100 && value <= 599) return value
  }
  const message = error && typeof error.message === 'string' ? error.message : ''
  const match = /HTTP status (\d{3})/.exec(message)
  if (match) {
    const value = Number(match[1])
    if (value >= 100 && value <= 599) return value
  }
  return null
}

/**
 * 包装 A05 传输：A05 的受限 GET 会把所有非 2xx 收敛为 TransportError('http-status', ...)。
 * 在此把 401/403 归类为 auth-failed、429 归类为 rate-limited，以便调度器停查/退避；
 * 其余状态原样透传，消息不回显响应体。
 */
export function createStatusTransport(transport) {
  if (!transport || typeof transport.get !== 'function') return null
  return {
    async get(request) {
      try {
        return await transport.get(request)
      } catch (error) {
        if (error instanceof TransportError && error.code === 'http-status') {
          const status = httpStatusOf(error)
          if (status === 401 || status === 403) {
            throw new TransportError('auth-failed', 'authentication failed')
          }
          if (status === 429) {
            throw new TransportError('rate-limited', 'rate limited')
          }
        }
        throw error
      }
    },
  }
}

/** 配置 → A03 可接受的输入；未知/非法值交由 A03 判定为 unknown，不在此静默修正。 */
export function mapSettings(stored, staleAfterMs = DEFAULT_STALE_AFTER_MS) {
  const s = isPlainObject(stored) ? stored : {}
  const personal = s.personalLimitCents
  const personalLimit = personal === null || personal === undefined
    ? { enabled: false, limitCents: 0 }
    : { enabled: true, limitCents: personal }
  return {
    config: {
      monthlyBudgetCents: s.monthlyBudgetCents === undefined ? 500000 : s.monthlyBudgetCents,
      dailyFloorCents: s.dailyGuaranteeCents === undefined ? 2000 : s.dailyGuaranteeCents,
      yellowBufferCents: s.yellowBufferCents === undefined ? 10000 : s.yellowBufferCents,
      personalLimit,
      currency: 'CNY',
      staleAfterMs,
    },
    models: Array.isArray(s.guaranteeModels) ? s.guaranteeModels.slice(0, 64) : [],
    alertsEnabled: s.alertsEnabled !== false,
    showSidebar: s.showSidebar !== false,
    sessionPanelMode: s.sessionPanelMode === 'detailed' || s.sessionPanelMode === 'hidden' ? s.sessionPanelMode : 'compact',
    showComposer: s.showComposer !== false,
    enabled: s.enabled !== false,
  }
}

function validAuthorizationRecord(record) {
  if (!isPlainObject(record)) return false
  if (record.schemaVersion !== 1) return false
  if (typeof record.sourceId !== 'string' || !SOURCE_ID_PATTERN.test(record.sourceId)) return false
  if (typeof record.binding !== 'string' || !BINDING_PATTERN.test(record.binding)) return false
  if (typeof record.authorizedAt !== 'string' || record.authorizedAt.length > 40) return false
  try {
    parseIsoInstant(record.authorizedAt)
  } catch {
    return false
  }
  return true
}

function sanitizeAuthorizations(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (!validAuthorizationRecord(item) || seen.has(item.sourceId)) continue
    seen.add(item.sourceId)
    out.push({
      schemaVersion: 1,
      sourceId: item.sourceId,
      binding: item.binding,
      authorizedAt: item.authorizedAt,
    })
  }
  return out
}

function readAuthorizations(filePath) {
  let stat
  try {
    stat = fs.statSync(filePath)
  } catch {
    return []
  }
  if (!stat || !stat.isFile() || stat.size > MAX_AUTHORIZATIONS_BYTES) return []
  try {
    return sanitizeAuthorizations(JSON.parse(fs.readFileSync(filePath, 'utf8')))
  } catch {
    return []
  }
}

function writeFileAtomic(filePath, text) {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)
  let fd = null
  try {
    fd = fs.openSync(tmp, 'wx', 0o600)
    fs.writeFileSync(fd, text, 'utf8')
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
    fs.renameSync(tmp, filePath)
  } catch (error) {
    if (fd !== null) {
      try {
        fs.closeSync(fd)
      } catch {
        // 忽略关闭异常
      }
    }
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // 忽略清理异常
    }
    throw error
  }
}

async function persistAuthorizations(filePath, records) {
  const clean = sanitizeAuthorizations(records)
  if (clean.length !== records.length) throw codedError('authorization-persist-failed')
  try {
    writeFileAtomic(filePath, `${JSON.stringify(clean, null, 2)}\n`)
  } catch {
    throw codedError('authorization-persist-failed')
  }
}

function buildUnavailableGuard(reason, extra = {}) {
  const state = {
    ok: false,
    phase: 'sleeping',
    reason,
    gaps: [],
    trusted: false,
    today: toBeijingDateKey(Date.now()),
    sources: [],
    errors: [],
    timerAt: null,
    alertsEnabled: false,
    ...extra,
  }
  return {
    unavailable: true,
    reason,
    async trigger(reasonName) {
      return { reason: reasonName, started: [], skipped: reason }
    },
    async rescan() {
      return { reason: 'rescan', started: [], skipped: reason }
    },
    async syncTrust() {
      return { phase: 'sleeping', reason, skipped: reason }
    },
    async authorize() {
      throw codedError('host-unavailable')
    },
    async revoke() {
      return false
    },
    isAuthorized() {
      return false
    },
    async claimAlerts() {
      return { alerts: [], changed: false, today: toBeijingDateKey(Date.now()), state: { schemaVersion: 1, sources: {} } }
    },
    async setSettings() {},
    getState() {
      return { ...state, today: toBeijingDateKey(Date.now()), sources: [], errors: [] }
    },
    async whenIdle() {},
    dispose() {},
  }
}

/**
 * 创建额度守护控制器（测试可注入全部宿主能力；生产默认无传输/无可信信号 → 安全休眠）。
 */
export function createQuotaGuard(options = {}) {
  if (!isPlainObject(options)) throw new TypeError('createQuotaGuard options must be a plain object')
  const store = options.store
  const profileDir = options.profileDir
  if (!store || typeof store.listResources !== 'function') return buildUnavailableGuard('store-unavailable')
  if (typeof profileDir !== 'string' || profileDir.length === 0) return buildUnavailableGuard('profile-unavailable')

  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const readNow = () => {
    const value = now()
    return typeof value === 'number' && Number.isFinite(value) ? value : Date.now()
  }
  const featureId = typeof options.featureId === 'string' && options.featureId.length > 0 ? options.featureId : QUOTA_FEATURE_ID
  const liveSettings = options.liveSettings === true
  let settings = isPlainObject(options.settings) ? { ...options.settings } : {}

  function currentSettings() {
    if (liveSettings && store && typeof store.read === 'function') {
      try {
        const description = store.read(featureId)
        if (description && isPlainObject(description.stored)) settings = { ...description.stored }
      } catch {
        // 读取失败沿用最近一次已知设置
      }
    }
    return settings
  }
  currentSettings()

  const stateDir = stateDirFor(profileDir)
  const authFile = path.join(stateDir, AUTHORIZATIONS_FILE)
  const alertsFile = path.join(stateDir, ALERT_STATE_FILE)
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 })

  // —— 显式网络能力（无任何全局回退）——
  // CodeMaker Hub 是受限的本地适配器：只有配置里显式声明 adapter 才装载；它的可信性来自
  // 固定 loopback/官方 HTTPS 端点与用户对该适配器声明的授权绑定，不是对任意网络放行。
  let hasBuiltinAdapter = false
  try {
    hasBuiltinAdapter = discoverSources(store).sources.some((entry) => entry.adapter === CODEMAKER_HUB_ADAPTER)
  } catch {
    hasBuiltinAdapter = false
  }
  let baseTransport = options.transport && typeof options.transport.get === 'function' ? options.transport : null
  if (!baseTransport && typeof options.fetchImpl === 'function') {
    baseTransport = createGetTransport({ fetchImpl: options.fetchImpl })
  }
  const ordinaryTransport = baseTransport ? createStatusTransport(baseTransport) : null
  const ordinaryTrustedNetwork = typeof options.trustedNetwork === 'function' ? options.trustedNetwork : null
  const adapterTransport = hasBuiltinAdapter ? createStatusTransport(createCodeMakerHubTransport(options.codeMakerHub || {})) : null
  // adapter 模式只让内置声明使用适配器；普通声明仍使用宿主显式注入的受控传输与可信信号。
  const transport = hasBuiltinAdapter ? adapterTransport : ordinaryTransport
  const trustedNetwork = hasBuiltinAdapter ? (() => true) : ordinaryTrustedNetwork
  const budgetStaleAfterMs = hasBuiltinAdapter ? CODEMAKER_HUB_STALE_AFTER_MS : DEFAULT_STALE_AFTER_MS

  function staleAfterMsForEntry(entry) {
    return hasBuiltinAdapter && entry && entry.adapter === CODEMAKER_HUB_ADAPTER
      ? CODEMAKER_HUB_STALE_AFTER_MS
      : DEFAULT_STALE_AFTER_MS
  }

  function hasOrdinaryDeclaration() {
    if (!hasBuiltinAdapter) return false
    try {
      return discoverSources(store).sources.some((entry) => entry.adapter !== CODEMAKER_HUB_ADAPTER)
    } catch {
      return false
    }
  }

  function topLevelStaleAfterMs() {
    if (!hasBuiltinAdapter) return DEFAULT_STALE_AFTER_MS
    return hasOrdinaryDeclaration() ? null : CODEMAKER_HUB_STALE_AFTER_MS
  }

  // —— 凭据：仅专属 readRecord ——
  let resolveCredential = null
  let credentialReaderAvailable = false
  if (typeof options.resolveCredential === 'function') {
    resolveCredential = options.resolveCredential
    credentialReaderAvailable = true
  } else if (options.credentials && typeof options.credentials.readRecord === 'function') {
    resolveCredential = createQuotaCredentialResolver(options.credentials)
    credentialReaderAvailable = true
  } else {
    resolveCredential = createQuotaCredentialResolver(null)
  }

  let knownAuth = new Map()
  let scheduler = null

  const reader = createSourceReader({
    store,
    enabled: true,
    transport: transport || undefined,
    resolveCredential,
    trustedNetwork: trustedNetwork || (() => false),
    authorizations: readAuthorizations(authFile),
    now: readNow,
    ...(hasBuiltinAdapter ? {
      transportForSource: (declaration) => declaration.adapter === CODEMAKER_HUB_ADAPTER ? adapterTransport : ordinaryTransport,
      trustedNetworkForSource: (declaration) => declaration.adapter === CODEMAKER_HUB_ADAPTER ? (() => true) : ordinaryTrustedNetwork,
    } : {}),
    onAuthorizationsChange: async (nextRecords) => {
      const clean = sanitizeAuthorizations(nextRecords)
      if (clean.length !== nextRecords.length) throw codedError('authorization-persist-failed')
      await persistAuthorizations(authFile, clean)
      const nextMap = new Map(clean.map((record) => [record.sourceId, record.binding]))
      const lost = []
      for (const [id, binding] of knownAuth) {
        if (!nextMap.has(id) || nextMap.get(id) !== binding) lost.push(id)
      }
      knownAuth = nextMap
      for (const id of lost) {
        if (scheduler) await scheduler.forgetSource(id)
      }
    },
  })
  for (const record of readAuthorizations(authFile)) knownAuth.set(record.sourceId, record.binding)

  const alertStore = createAlertStore({ filePath: alertsFile, now: readNow })
  const gaps = []
  if (!transport) gaps.push('transport-unavailable')
  if (!trustedNetwork) gaps.push('network-signal-unavailable')

  function evaluateEntry(entry, result, nowMs) {
    const mapped = mapSettings(currentSettings(), staleAfterMsForEntry(entry))
    let calendar
    try {
      const discovered = discoverCalendars(store)
      calendar = createWorkdayCalendar({ calendars: discovered.calendars })
    } catch {
      calendar = undefined
    }
    try {
      return computeBudget({
        now: nowMs,
        snapshot: result.snapshot,
        config: mapped.config,
        models: mapped.models,
        calendar,
      })
    } catch {
      try {
        return computeBudget({
          now: nowMs,
          snapshot: null,
          config: mapped.config,
          models: mapped.models,
          calendar,
        })
      } catch {
        return null
      }
    }
  }

  function alertsEnabledNow() {
    const mapped = mapSettings(currentSettings(), topLevelStaleAfterMs() ?? DEFAULT_STALE_AFTER_MS)
    return mapped.alertsEnabled && mapped.enabled
  }

  scheduler = createRefreshScheduler({
    reader,
    trustedNetwork: trustedNetwork || undefined,
    evaluate: evaluateEntry,
    gaps,
    hasCapabilities: () => Boolean(transport) && Boolean(trustedNetwork),
    ...(hasBuiltinAdapter ? {
      hasCapabilitiesForEntry: (entry) => entry.adapter === CODEMAKER_HUB_ADAPTER
        ? Boolean(adapterTransport)
        : Boolean(ordinaryTransport && ordinaryTrustedNetwork),
      trustedNetworkForEntry: (entry) => entry.adapter === CODEMAKER_HUB_ADAPTER
        ? (() => true)
        : (ordinaryTrustedNetwork || (() => false)),
    } : {}),
    isEnabled: () => {
      const mapped = mapSettings(currentSettings(), budgetStaleAfterMs)
      const outer = typeof options.isEnabled === 'function' ? options.isEnabled() === true : true
      return outer && mapped.enabled
    },
    now: readNow,
    ...(typeof options.setTimer === 'function' ? { setTimer: options.setTimer } : {}),
    ...(typeof options.clearTimer === 'function' ? { clearTimer: options.clearTimer } : {}),
    onObserved: async ({ sourceId, budget, atMs }) => {
      await alertStore.observe({ sourceId, budget, nowMs: atMs })
    },
    onRemoved: async (sourceId) => {
      await alertStore.remove(sourceId)
    },
  })

  async function trigger(reason, triggerOptions = {}) {
    return scheduler.trigger(reason, triggerOptions)
  }

  async function rescan() {
    return scheduler.rescan()
  }

  async function syncTrust() {
    return scheduler.syncTrust()
  }

  async function authorize(sourceId, expectedBinding) {
    if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) throw codedError('invalid-source-id')
    // 必须携带用户在 /state 中看到并确认的绑定摘要；缺失/非法直接拒绝，不写不请求。
    if (typeof expectedBinding !== 'string' || !BINDING_PATTERN.test(expectedBinding)) {
      throw codedError('expected-binding-required')
    }
    let record
    try {
      record = await reader.authorize(sourceId, expectedBinding)
    } catch (error) {
      throw codedError(error instanceof SourceError ? error.code : codeOf(error, 'authorization-failed'))
    }
    if (!record) throw codedError('authorization-failed')
    // 真正授权时复核：只有已提交的授权仍对应当前声明，才允许触发刷新。
    if (!reader.isAuthorized(sourceId)) throw codedError('binding-mismatch')
    const summary = await scheduler.authorizeAndRefresh(sourceId)
    // 调度摘要 + 已确认的绑定摘要（不泄密：摘要由声明派生，不含目标/路径/凭据）。
    return { ...summary, binding: record.binding }
  }

  async function revoke(sourceId) {
    if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) throw codedError('invalid-source-id')
    let revoked = false
    try {
      revoked = await reader.revoke(sourceId)
    } catch (error) {
      throw codedError(error instanceof SourceError ? error.code : codeOf(error, 'revoke-failed'))
    }
    if (revoked) await scheduler.forgetSource(sourceId)
    else if (reader.isAuthorized(sourceId) === false) await scheduler.forgetSource(sourceId)
    return revoked === true
  }

  function isAuthorized(sourceId) {
    if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) return false
    try {
      return reader.isAuthorized(sourceId) === true
    } catch {
      return false
    }
  }

  async function claimAlerts() {
    const nowMs = readNow()
    const enabled = alertsEnabledNow()
    if (!enabled) {
      return alertStore.claim({ nowMs, alertsEnabled: false, resolveDetail: () => null })
    }
    return alertStore.claim({
      nowMs,
      alertsEnabled: true,
      resolveDetail: (sourceId) => {
        // getState() 在此时点重新核对信任/时效/授权并清除失效投影：不可用、过期、跨日跨月或离网时 budget 为 null。
        const state = scheduler.getState()
        if (!state || state.ok !== true || state.trusted !== true) return null
        const view = state.sources.find((item) => item.id === sourceId)
        if (!view || !view.budget) return null
        const budget = view.budget
        if (budget.usable !== true || budget.stale === true || budget.level !== 'red') return null
        const today = toBeijingDateKey(nowMs)
        if (budget.today !== today || budget.period !== today.slice(0, 7)) return null
        return {
          label: view.label,
          gapCents: budget.gapCents,
          freeCents: budget.freeCents,
          currency: budget.currency,
        }
      },
    })
  }

  async function setSettings(next) {
    settings = isPlainObject(next) ? { ...next } : {}
    if (liveSettings && store && typeof store.read === 'function') {
      // liveSettings 下以 store 为真相源；setSettings 仅在 store 尚未落盘时作为即时覆盖
    }
    await scheduler.refreshEvaluations()
    return getState()
  }

  function getState() {
    const mapped = mapSettings(currentSettings(), topLevelStaleAfterMs() ?? DEFAULT_STALE_AFTER_MS)
    const sched = scheduler.getState()
    return {
      ok: sched.ok === true,
      featureId,
      phase: sched.phase,
      reason: sched.reason,
      gaps: sched.gaps.slice(),
      trusted: sched.trusted === true,
      today: toBeijingDateKey(readNow()),
      alertsEnabled: mapped.alertsEnabled && mapped.enabled,
      display: { panelMode: mapped.sessionPanelMode, composer: mapped.showComposer },
      normalIntervalMs: NORMAL_INTERVAL_MS,
      nearIntervalMs: NEAR_INTERVAL_MS,
      staleAfterMs: topLevelStaleAfterMs(),
      timerAt: sched.timerAt,
      errors: sched.errors.slice(),
      // 绑定摘要每次按当前声明实时计算（不缓存旧代），只暴露不可逆摘要，不含目标/路径/凭据。
      sources: sched.sources.map((view) => ({
        ...view,
        bindingDigest: typeof reader.bindingDigest === 'function' ? reader.bindingDigest(view.id) : null,
      })),
      capabilities: {
        transport: Boolean(transport),
        networkSignal: Boolean(trustedNetwork),
        credentialReader: credentialReaderAvailable,
        stateStore: true,
      },
    }
  }

  function dispose() {
    scheduler.dispose()
  }

  return {
    featureId,
    trigger,
    rescan,
    syncTrust,
    authorize,
    revoke,
    isAuthorized,
    claimAlerts,
    setSettings,
    getState,
    whenIdle: () => scheduler.whenIdle(),
    dispose,
    // 以下仅供宿主/测试诊断，不进入 HTTP 响应
    _internal: { reader, scheduler, alertStore, authFile, alertsFile, stateDir },
  }
}

// —— HTTP 路由 ——

function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  if (res && typeof res.setHeader === 'function') {
    res.setHeader('content-type', 'application/json; charset=utf-8')
    res.setHeader('cache-control', 'no-store')
    res.setHeader('x-content-type-options', 'nosniff')
  }
  res.statusCode = status
  res.end(text)
}

function headerValue(headers, key) {
  let value = headers ? headers[key] : undefined
  if (Array.isArray(value)) value = value[0]
  return typeof value === 'string' ? value : ''
}

function isSameOrigin(headers) {
  const origin = headerValue(headers, 'origin')
  if (!origin) return true
  try {
    const originHost = new URL(origin).host
    const host = headerValue(headers, 'host')
    return originHost !== '' && originHost.toLowerCase() === host.toLowerCase()
  } catch {
    return false
  }
}

async function readJsonBody(req) {
  if (req && req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'object' && !Array.isArray(req.body) && !Buffer.isBuffer(req.body)) {
      return { ok: true, value: req.body }
    }
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_HTTP_BODY_BYTES) return { ok: false, error: 'body-too-large' }
      try {
        const parsed = JSON.parse(req.body)
        if (isPlainObject(parsed)) return { ok: true, value: parsed }
      } catch {
        // 落到 invalid-body
      }
      return { ok: false, error: 'invalid-body' }
    }
    return { ok: false, error: 'invalid-body' }
  }
  if (!req || typeof req[Symbol.asyncIterator] !== 'function') return { ok: true, value: {} }
  const chunks = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk
      size += buffer.length
      if (size > MAX_HTTP_BODY_BYTES) return { ok: false, error: 'body-too-large' }
      chunks.push(buffer)
    }
  } catch {
    return { ok: false, error: 'invalid-body' }
  }
  if (size === 0) return { ok: true, value: {} }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (isPlainObject(parsed)) return { ok: true, value: parsed }
  } catch {
    // 落到 invalid-body
  }
  return { ok: false, error: 'invalid-body' }
}

function errorStatus(code) {
  if (code === 'authorization-persist-failed') return 500
  if (code === 'authorization-failed' || code === 'revoke-failed' || code === 'host-unavailable') return 500
  if (code === 'alert-state-locked') return 503
  if (code === 'binding-mismatch') return 409
  return 400
}

/**
 * 创建宿主 HTTP 处理器：要求插件标识头 + 同源校验；只返回安全状态与安全错误码。
 * 端点（前缀 /__dsh-ai-quota-guard）：
 *   GET  /state
 *   POST /refresh        { sourceId?, reason?: 'manual' | 'task-end' }
 *   POST /rescan
 *   POST /authorize      { sourceId, expectedBinding }（expectedBinding 必须等于用户看到的 bindingDigest）
 *   POST /revoke         { sourceId }
 *   POST /alerts/claim
 */
export function createHttpHandler(guard) {
  return async function handle(req, res) {
    try {
      const headers = (req && req.headers) || {}
      if (headerValue(headers, PLUGIN_HEADER) !== PLUGIN_HEADER_VALUE || !isSameOrigin(headers)) {
        sendJson(res, 403, { ok: false, error: 'forbidden' })
        return
      }
      const method = String((req && req.method) || 'GET').toUpperCase()
      const rawUrl = String((req && req.url) || '')
      const pathname = rawUrl.split('?')[0]

      if (pathname === `${HTTP_PREFIX}/state`) {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
          return
        }
        sendJson(res, 200, guard.getState())
        return
      }

      const postRoutes = new Set([
        `${HTTP_PREFIX}/refresh`,
        `${HTTP_PREFIX}/rescan`,
        `${HTTP_PREFIX}/authorize`,
        `${HTTP_PREFIX}/revoke`,
        `${HTTP_PREFIX}/alerts/claim`,
      ])
      if (postRoutes.has(pathname)) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
          return
        }
      }

      if (pathname === `${HTTP_PREFIX}/refresh`) {
        const body = await readJsonBody(req)
        if (!body.ok) {
          sendJson(res, 400, { ok: false, error: body.error })
          return
        }
        const reason = body.value.reason === undefined ? 'manual' : body.value.reason
        if (!REFRESH_HTTP_REASONS.has(reason)) {
          sendJson(res, 400, { ok: false, error: 'invalid-reason' })
          return
        }
        const sourceId = body.value.sourceId
        if (sourceId !== undefined && (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId))) {
          sendJson(res, 400, { ok: false, error: 'invalid-source-id' })
          return
        }
        const result = await guard.trigger(reason, sourceId === undefined ? {} : { sourceId })
        await guard.whenIdle()
        sendJson(res, 200, { ok: true, result, state: guard.getState() })
        return
      }

      if (pathname === `${HTTP_PREFIX}/rescan`) {
        await guard.rescan()
        await guard.whenIdle()
        sendJson(res, 200, { ok: true, state: guard.getState() })
        return
      }

      if (pathname === `${HTTP_PREFIX}/authorize`) {
        const body = await readJsonBody(req)
        if (!body.ok) {
          sendJson(res, 400, { ok: false, error: body.error })
          return
        }
        const sourceId = body.value.sourceId
        if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) {
          sendJson(res, 400, { ok: false, error: 'invalid-source-id' })
          return
        }
        const expectedBinding = body.value.expectedBinding
        if (typeof expectedBinding !== 'string' || !BINDING_PATTERN.test(expectedBinding)) {
          sendJson(res, 400, { ok: false, error: 'expected-binding-required' })
          return
        }
        try {
          const result = await guard.authorize(sourceId, expectedBinding)
          await guard.whenIdle()
          sendJson(res, 200, { ok: true, result, state: guard.getState() })
        } catch (error) {
          const code = codeOf(error, 'authorization-failed')
          sendJson(res, errorStatus(code), { ok: false, error: code })
        }
        return
      }

      if (pathname === `${HTTP_PREFIX}/revoke`) {
        const body = await readJsonBody(req)
        if (!body.ok) {
          sendJson(res, 400, { ok: false, error: body.error })
          return
        }
        const sourceId = body.value.sourceId
        if (typeof sourceId !== 'string' || !SOURCE_ID_PATTERN.test(sourceId)) {
          sendJson(res, 400, { ok: false, error: 'invalid-source-id' })
          return
        }
        try {
          const revoked = await guard.revoke(sourceId)
          await guard.whenIdle()
          sendJson(res, 200, { ok: true, revoked, state: guard.getState() })
        } catch (error) {
          const code = codeOf(error, 'revoke-failed')
          sendJson(res, errorStatus(code), { ok: false, error: code })
        }
        return
      }

      if (pathname === `${HTTP_PREFIX}/alerts/claim`) {
        try {
          const result = await guard.claimAlerts()
          sendJson(res, 200, { ok: true, alerts: result.alerts, today: result.today })
        } catch (error) {
          const code = codeOf(error, 'alert-claim-failed')
          sendJson(res, errorStatus(code), { ok: false, error: code })
        }
        return
      }

      sendJson(res, 404, { ok: false, error: 'not-found' })
    } catch (error) {
      const code = codeOf(error, 'internal-error')
      try {
        sendJson(res, errorStatus(code), { ok: false, error: code })
      } catch {
        // 响应已关闭
      }
    }
  }
}

function serviceOf(ctx, serviceName) {
  if (!ctx) return null
  let value = null
  if (typeof ctx.get === 'function') {
    try {
      value = ctx.get(serviceName)
    } catch {
      value = null
    }
  }
  if (!value) {
    try {
      // Cordis 4.2.1 的上下文代理会拒绝读取本插件未声明依赖的服务属性。
      // 启动早于 webServer 时 ctx.get() 先返回空，属性读取也必须留在
      // try/catch 内；否则会抢在 ctx.inject(['webServer'], …) 之前抛出。
      value = ctx[serviceName]
    } catch {
      value = null
    }
  }
  return value || null
}

/** 把额度守护 HTTP 路由挂到宿主 webServer；清理交给 ctx.effect（若可用）。 */
export function registerHttp(ctx, webHost, guard) {
  if (!webHost || typeof webHost.register !== 'function') return null
  const handler = createHttpHandler(guard)
  const registration = { kind: 'prefix', path: HTTP_PREFIX, handler }
  let dispose = null
  if (ctx && typeof ctx.effect === 'function') {
    const effectResult = ctx.effect(() => {
      const handle = webHost.register(registration)
      dispose = typeof handle === 'function' ? handle : () => {
        try {
          if (handle && typeof handle.dispose === 'function') handle.dispose()
        } catch {
          // 忽略
        }
      }
      return dispose
    })
    if (typeof effectResult === 'function') return effectResult
    return () => {
      if (typeof dispose === 'function') dispose()
    }
  }
  const handle = webHost.register(registration)
  if (typeof handle === 'function') return handle
  if (handle && typeof handle.dispose === 'function') return () => handle.dispose()
  return () => {}
}

/**
 * 宿主入口（第三参由 builtin-features 传入）：
 *   apply(ctx, config, { store, profileDir, featureId, network? })
 * 可信网络信号与受控传输只从显式注入的宿主受控网络服务读取：
 *   host.network（兼容别名 host.quotaNetwork）= {
 *     trustedNetwork(): boolean,                      // 必需：独立本机可信网络信号
 *     fetchImpl(url, init): Promise<Response>,        // 与 A05 createGetTransport 同契约（或改用 transport）
 *     transport?: { get(request): Promise<unknown> }, // 可选：替代 fetchImpl
 *     onTrustedChange?(listener): () => void,         // 可选：信任翻转通知，注册后触发 syncTrust
 *   }
 * 缺失/非法时 fail-closed：安全休眠，gaps 列出缺失能力，绝不回退 globalThis.fetch 或环境变量。
 * 宿主事件：监听 session/event 的 turn/end 触发 task-end 刷新；dispose 时移除全部监听并释放调度器。
 */
export function apply(ctx, config, host = {}) {
  const safeHost = isPlainObject(host) ? host : {}
  const store = safeHost.store
  const profileDir = safeHost.profileDir
  const featureId = typeof safeHost.featureId === 'string' && safeHost.featureId.length > 0 ? safeHost.featureId : QUOTA_FEATURE_ID

  let credentials = null
  if (ctx) {
    try {
      credentials = typeof ctx.get === 'function' ? ctx.get('credentials') : null
    } catch {
      credentials = null
    }
    if (!credentials && typeof ctx === 'object') {
      try {
        credentials = ctx.credentials || null
      } catch {
        credentials = null
      }
    }
  }

  // 受控网络能力只来自宿主显式注入的服务对象；不读取散落的顶层字段，也不回退全局对象。
  const rawNetwork = safeHost.network !== undefined ? safeHost.network : safeHost.quotaNetwork
  const network = rawNetwork && typeof rawNetwork === 'object' ? rawNetwork : null
  const trustedNetwork = network && typeof network.trustedNetwork === 'function'
    ? () => network.trustedNetwork() === true
    : undefined
  const fetchImpl = network && typeof network.fetchImpl === 'function'
    ? (url, init) => network.fetchImpl(url, init)
    : undefined
  const transport = network && network.transport && typeof network.transport.get === 'function'
    ? network.transport
    : undefined

  let guard
  try {
    guard = createQuotaGuard({
      store,
      profileDir,
      featureId,
      settings: isPlainObject(config) ? config : {},
      liveSettings: true,
      credentials,
      trustedNetwork,
      fetchImpl,
      transport,
    })
  } catch {
    guard = buildUnavailableGuard('host-unavailable')
  }
  const baseDispose = typeof guard.dispose === 'function' ? guard.dispose.bind(guard) : () => {}

  const cleanups = []
  let disposed = false
  function addCleanup(fn) {
    if (typeof fn === 'function') cleanups.push(fn)
  }
  function disposeAll() {
    if (disposed) return
    disposed = true
    while (cleanups.length > 0) {
      const fn = cleanups.pop()
      try {
        fn()
      } catch {
        // 忽略清理异常
      }
    }
    try {
      baseDispose()
    } catch {
      // 忽略清理异常
    }
  }

  // 真实宿主事件：每个会话回合结束触发一次 task-end（调度器仍按节奏/退避与在途合并处理）。
  if (ctx && typeof ctx.on === 'function') {
    try {
      const off = ctx.on('session/event', (session, event) => {
        if (disposed) return
        if (!event || typeof event !== 'object' || event.type !== 'turn/end') return
        try {
          Promise.resolve(guard.trigger('task-end')).catch(() => {})
        } catch {
          // 忽略触发异常
        }
      })
      addCleanup(off)
    } catch {
      // 忽略监听注册失败
    }
  }

  // 宿主受控网络服务的信任翻转通知：注册即订阅，丢失/恢复都经 syncTrust 走取消在途 + 清空/恢复重取。
  if (network && typeof network.onTrustedChange === 'function') {
    try {
      const off = network.onTrustedChange(() => {
        if (disposed) return
        try {
          Promise.resolve(guard.syncTrust()).catch(() => {})
        } catch {
          // 忽略触发异常
        }
      })
      addCleanup(off)
    } catch {
      // 忽略订阅失败；getState/claim 仍有读取时点纵深防御
    }
  }

  if (ctx && typeof ctx.effect === 'function') {
    try {
      ctx.effect(() => () => disposeAll())
    } catch {
      // 忽略清理注册失败
    }
  }

  const webHost = serviceOf(ctx, 'webServer')
  if (webHost) {
    try {
      addCleanup(registerHttp(ctx, webHost, guard))
    } catch {
      // 路由注册失败不阻断守护启动
    }
  } else if (ctx && typeof ctx.inject === 'function') {
    try {
      ctx.inject(['webServer'], (sub) => {
        if (disposed) return
        const target = serviceOf(sub, 'webServer') || sub
        try {
          registerHttp(ctx, target, guard)
        } catch {
          // 忽略
        }
      })
    } catch {
      // 忽略
    }
  }

  guard.dispose = disposeAll

  Promise.resolve()
    .then(() => guard.trigger('startup'))
    .catch(() => {})

  return guard
}

export default { name, apply }
