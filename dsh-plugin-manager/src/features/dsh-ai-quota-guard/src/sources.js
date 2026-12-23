// A05 声明式只读数据源：声明解析、发现、独立目标授权、可信网络门控与映射到 A03 快照。
// 设计边界：本模块只消费显式注入的 store / transport / resolveCredential / trustedNetwork；
// 不读取环境变量、用户目录或任何登录凭据存储，也不内置任何具体供应商信息。
//
// A09 接入方式：
//   const reader = createSourceReader({ store, enabled, transport: createGetTransport({ fetchImpl }), trustedNetwork,
//     resolveCredential, authorizations, onAuthorizationsChange })
//   reader.refresh(id, { signal }) -> { sourceId, ok: true, snapshot, fetchedAt, issues? }
//   reader.refreshAll({ signal }) -> { results: [{ sourceId, ok, snapshot?, fetchedAt?, error? }] }
//   snapshot 为 A03 契约结构：{ balanceCents, quotaCents?, currency, period, asOf, monthSpendCents?, todaySpend? }
//   - quotaCents 仅在声明了 mapping.quota 时出现（非负整数分：配额上限）。
//   - 声明了 dailyUsage 时，当日支出走独立日路 GET（路径与查询只来自声明，仅 mode / 逗号连接的 models），
//     与主路并行发起、共用一份凭据；日路单独失败不丢弃主快照，但快照不带 todaySpend，
//     并在结果附带 issues: [{ scope: 'dailyUsage', code, message }]（通用文案，不回显响应原文）。
//   A09 负责把 snapshot 与 config / calendars 一同交给 computeBudget，并维护日/月口径。

import { createHash } from 'node:crypto'
import * as calendar from './calendar.js'
import { TransportError, normalizeHttpsTarget, validateRequestPath } from './transport.js'
import { isBuiltinAdapter, normalizeBuiltinAdapterDeclaration, BuiltinAdapterError } from './builtin-adapter.js'

const SOURCE_SCHEMA_VERSION = 1
const SOURCE_ID_PATTERN = /^[a-z][a-z0-9-]{1,39}$/
// 凭据引用只允许额度功能专用命名空间 quota/；其他命名空间一律拒绝，避免指向通用凭据。
const CREDENTIAL_REF_PATTERN = /^quota\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
// 授权确认必须携带的绑定摘要格式（sha256 小写十六进制）。
const EXPECTED_BINDING_PATTERN = /^[0-9a-f]{64}$/
const HEADER_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/
const PREFIX_PATTERN = /^[\x20-\x7E]{0,32}$/
const CREDENTIAL_VALUE_PATTERN = /^[\x21-\x7E]{1,4096}$/
const CURRENCY_PATTERN = /^[A-Z]{3}$/
const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/
const PATH_SEGMENT_PATTERN = /^[A-Za-z0-9_$-]+$/
const ARRAY_INDEX_PATTERN = /^\d+$/
const MAJOR_PATTERN = /^-?(0|[1-9]\d{0,13})(\.\d{1,2})?$/
const FORBIDDEN_PATH_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype'])
const FORBIDDEN_HEADERS = new Set([
  'host', 'content-length', 'content-type', 'content-encoding', 'connection', 'keep-alive',
  'proxy-connection', 'proxy-authorization', 'transfer-encoding', 'upgrade', 'te', 'trailer',
  'expect', 'cookie', 'set-cookie', 'range', 'if-range', 'if-match', 'if-none-match',
  'if-modified-since', 'if-unmodified-since', 'accept-encoding', 'user-agent', 'referer', 'origin',
])
const MAX_PATH_DEPTH = 8
const MAX_PATH_LENGTH = 128
const MIN_TIMEOUT_MS = 1000
const MAX_TIMEOUT_MS = 30000
const DEFAULT_TIMEOUT_MS = 8000
const LABEL_MAX_LENGTH = 80
const MAX_EPOCH_MS = 8.64e15
const SOURCE_FEATURE_ID = 'ai-quota-guard'
const DAILY_USAGE_KEYS = ['path', 'query']
const QUERY_KEYS = ['mode', 'models']
const MODE_PATTERN = /^[a-z][a-z0-9-]{0,23}$/
const MODEL_TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,127}$/
const MAX_QUERY_MODELS = 32

const SOURCE_KEYS = ['schemaVersion', 'id', 'label', 'target', 'path', 'networkPolicy', 'timeoutMs', 'credential', 'mapping', 'dailyUsage']
const ADAPTER_SOURCE_KEYS = ['schemaVersion', 'id', 'label', 'adapter', 'hubBinary', 'timeoutMs']
const CREDENTIAL_KEYS = ['ref', 'header', 'prefix']
const MAPPING_KEYS = ['balance', 'quota', 'currency', 'period', 'asOf', 'monthSpend', 'todaySpend']
const AMOUNT_KEYS = ['path', 'unit']
const AS_OF_KEYS = ['path', 'format']
const TODAY_KEYS = ['path', 'models', 'id', 'model', 'date', 'amount', 'currency', 'period', 'asOf']
const CALENDAR_KEYS = ['schemaVersion', 'year', 'holidays', 'workdays']
const FORMATS = ['iso8601', 'epochMillis', 'epochSeconds']

/** 数据源声明/日历/响应映射的统一错误类型；message 只含通用文案，不回显原始值。 */
export class SourceError extends Error {
  constructor(code, message) {
    super(message || code)
    this.name = 'SourceError'
    this.code = code
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
}

function fail(code, message) {
  throw new SourceError(code, message)
}

function failMapping(message) {
  throw new SourceError('invalid-mapping', message || '映射配置不合法')
}

function assertKnownKeys(raw, allowed, onBad) {
  for (const key of Object.keys(raw)) {
    if (!allowed.includes(key)) onBad()
  }
}

// ---------------------------------------------------------------------------
// 路径与取值
// ---------------------------------------------------------------------------

function normalizeMappingPath(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_PATH_LENGTH) failMapping('字段路径不合法')
  const segments = value.split('.')
  if (segments.length === 0 || segments.length > MAX_PATH_DEPTH) failMapping('字段路径不合法')
  for (const segment of segments) {
    if (!PATH_SEGMENT_PATTERN.test(segment) || FORBIDDEN_PATH_SEGMENTS.has(segment)) failMapping('字段路径不合法')
  }
  return value
}

function splitPath(path) {
  return path.split('.')
}

/** 只沿自有属性读取；数组段必须是规范数字下标，不读取原型链。 */
function lookupPath(root, segments) {
  let current = root
  for (const segment of segments) {
    if (current === null || typeof current !== 'object') fail('missing-field', '响应缺少所需字段')
    if (Array.isArray(current)) {
      if (!ARRAY_INDEX_PATTERN.test(segment)) fail('missing-field', '响应缺少所需字段')
      const index = Number(segment)
      if (!Number.isSafeInteger(index) || !hasOwn(current, index)) fail('missing-field', '响应缺少所需字段')
      current = current[index]
      continue
    }
    if (!isPlainObject(current) || !hasOwn(current, segment)) fail('missing-field', '响应缺少所需字段')
    current = current[segment]
  }
  return current
}

// ---------------------------------------------------------------------------
// 声明解析
// ---------------------------------------------------------------------------

function normalizeCredential(raw) {
  if (!hasOwn(raw, 'credential')) return null
  const credential = raw.credential
  if (!isPlainObject(credential)) fail('invalid-credential', '凭据配置不合法')
  assertKnownKeys(credential, CREDENTIAL_KEYS, () => fail('unknown-key', '凭据配置含未知字段'))
  if (typeof credential.ref !== 'string' || !CREDENTIAL_REF_PATTERN.test(credential.ref)) fail('invalid-credential', '凭据引用不合法')
  if (typeof credential.header !== 'string' || !HEADER_NAME_PATTERN.test(credential.header)) fail('invalid-credential', '凭据请求头不合法')
  if (FORBIDDEN_HEADERS.has(credential.header.toLowerCase())) fail('invalid-credential', '凭据请求头被禁止')
  const prefix = hasOwn(credential, 'prefix') ? credential.prefix : ''
  if (typeof prefix !== 'string' || !PREFIX_PATTERN.test(prefix)) fail('invalid-credential', '凭据前缀不合法')
  return { ref: credential.ref, header: credential.header, prefix }
}

function normalizeUnit(value) {
  if (value === 'minor' || value === 'major') return value
  failMapping('金额单位不合法')
}

function normalizeAsOf(raw, { onBad, allowDefault }) {
  if (!isPlainObject(raw)) onBad('时间来源不合法')
  assertKnownKeys(raw, AS_OF_KEYS, () => fail('unknown-key', '时间来源含未知字段'))
  const path = normalizeMappingPath(raw.path)
  let format
  if (hasOwn(raw, 'format')) format = raw.format
  else if (allowDefault) format = 'iso8601'
  else if (typeof raw.format === 'undefined') format = allowDefault
  else format = raw.format
  if (!FORMATS.includes(format)) onBad('时间格式不合法')
  return { path, format }
}

function normalizeAmount(raw, onBad) {
  if (!isPlainObject(raw)) onBad('金额映射不合法')
  assertKnownKeys(raw, AMOUNT_KEYS, () => fail('unknown-key', '金额映射含未知字段'))
  return { path: normalizeMappingPath(raw.path), unit: normalizeUnit(raw.unit) }
}

function normalizeDailyQuery(raw) {
  if (!isPlainObject(raw)) fail('invalid-query', '当日用量查询不合法')
  assertKnownKeys(raw, QUERY_KEYS, () => fail('unknown-key', '当日用量查询含未知字段'))
  let mode = null
  if (hasOwn(raw, 'mode')) {
    if (typeof raw.mode !== 'string' || !MODE_PATTERN.test(raw.mode)) fail('invalid-query', '当日用量查询参数不合法')
    mode = raw.mode
  }
  let models = null
  if (hasOwn(raw, 'models')) {
    if (!Array.isArray(raw.models) || raw.models.length === 0 || raw.models.length > MAX_QUERY_MODELS) {
      fail('invalid-query', '当日用量查询参数不合法')
    }
    for (const model of raw.models) {
      if (typeof model !== 'string' || !MODEL_TOKEN_PATTERN.test(model)) fail('invalid-query', '当日用量查询参数不合法')
    }
    models = [...raw.models]
  }
  return { mode, models }
}

/**
 * 解析可选的拆分日路声明：只允许同源受限路径与 mode / models 两个静态查询参数。
 * 不接受完整 URL、任意查询串、方法、请求头或第二份凭据，避免成为通用请求通道。
 */
function normalizeDailyUsage(raw) {
  if (!hasOwn(raw, 'dailyUsage')) return null
  const daily = raw.dailyUsage
  if (!isPlainObject(daily)) fail('invalid-daily-usage', '当日用量数据源不合法')
  assertKnownKeys(daily, DAILY_USAGE_KEYS, () => fail('unknown-key', '当日用量数据源含未知字段'))
  if (typeof daily.path !== 'string' || daily.path.length === 0) fail('invalid-daily-usage', '当日用量请求路径不合法')
  if (daily.path.includes('?') || daily.path.includes('#') || daily.path.includes('\\')) {
    fail('invalid-daily-usage', '当日用量请求路径不合法')
  }
  let path
  try {
    path = validateRequestPath(daily.path)
  } catch (error) {
    fail('invalid-daily-usage', '当日用量请求路径不合法')
  }
  let query = { mode: null, models: null }
  if (hasOwn(daily, 'query')) query = normalizeDailyQuery(daily.query)
  return { path, query }
}

function normalizeMapping(raw) {
  if (!isPlainObject(raw)) failMapping('映射配置不合法')
  assertKnownKeys(raw, MAPPING_KEYS, () => fail('unknown-key', '映射配置含未知字段'))

  const balance = normalizeAmount(raw.balance, failMapping)
  // quota 为可选的配额上限映射；未声明时不进入归一结果，保持旧快照形状不变
  const quota = hasOwn(raw, 'quota') ? normalizeAmount(raw.quota, failMapping) : null

  if (typeof raw.currency !== 'string') failMapping('币种映射不合法')
  const currency = normalizeMappingPath(raw.currency)
  if (typeof raw.period !== 'string') failMapping('账期映射不合法')
  const period = normalizeMappingPath(raw.period)

  const asOf = normalizeAsOf(raw.asOf, { onBad: failMapping, allowDefault: 'iso8601' })

  let monthSpend = null
  if (hasOwn(raw, 'monthSpend')) monthSpend = normalizeAmount(raw.monthSpend, failMapping)

  let todaySpend = null
  if (hasOwn(raw, 'todaySpend')) {
    const t = raw.todaySpend
    if (!isPlainObject(t)) failMapping('今日支出映射不合法')
    assertKnownKeys(t, TODAY_KEYS, () => fail('unknown-key', '今日支出映射含未知字段'))
    const path = normalizeMappingPath(t.path)

    let models = null
    if (hasOwn(t, 'models')) {
      if (!Array.isArray(t.models) || t.models.length === 0) failMapping('模型过滤列表不合法')
      for (const model of t.models) {
        if (typeof model !== 'string' || model.trim().length === 0) failMapping('模型过滤列表不合法')
      }
      models = [...t.models]
    }

    let id = null
    if (hasOwn(t, 'id')) {
      if (typeof t.id !== 'string' || t.id.length === 0) failMapping('行标识字段不合法')
      id = normalizeMappingPath(t.id)
    }

    if (typeof t.model !== 'string' || typeof t.date !== 'string') failMapping('行字段映射不合法')
    const model = normalizeMappingPath(t.model)
    const date = normalizeMappingPath(t.date)

    const amount = normalizeAmount(t.amount, failMapping)

    let rowCurrency = null
    if (hasOwn(t, 'currency')) {
      if (typeof t.currency !== 'string') failMapping('行币种映射不合法')
      rowCurrency = normalizeMappingPath(t.currency)
    }
    let rowPeriod = null
    if (hasOwn(t, 'period')) {
      if (typeof t.period !== 'string') failMapping('行账期映射不合法')
      rowPeriod = normalizeMappingPath(t.period)
    }
    let rowAsOf = null
    if (hasOwn(t, 'asOf')) {
      // 行时间可写成路径字符串（默认 iso8601），也可写成 { path, format } 对象
      const rawRowAsOf = typeof t.asOf === 'string' ? { path: t.asOf } : t.asOf
      if (!isPlainObject(rawRowAsOf)) failMapping('行时间映射不合法')
      assertKnownKeys(rawRowAsOf, AS_OF_KEYS, () => fail('unknown-key', '行时间映射含未知字段'))
      rowAsOf = normalizeAsOf(rawRowAsOf, { onBad: failMapping, allowDefault: 'iso8601' })
    }

    todaySpend = { path, models, id, model, date, amount, currency: rowCurrency, period: rowPeriod, asOf: rowAsOf }
  }

  if (quota === null) return { balance, currency, period, asOf, monthSpend, todaySpend }
  return { balance, quota, currency, period, asOf, monthSpend, todaySpend }
}

/**
 * 解析并校验一份数据源声明；任何结构、版本、标识或映射问题都抛 SourceError。
 * 返回的新对象与入参脱钩，未知键一律拒绝。
 */
export function parseSourceDeclaration(raw) {
  if (!isPlainObject(raw)) fail('invalid-declaration', '数据源声明不是对象')
  if (raw.schemaVersion !== SOURCE_SCHEMA_VERSION) fail('unsupported-version', '数据源声明版本不受支持')
  if (typeof raw.id !== 'string' || !SOURCE_ID_PATTERN.test(raw.id)) fail('invalid-id', '数据源标识不合法')

  let label = null
  if (hasOwn(raw, 'label')) {
    if (typeof raw.label !== 'string') fail('invalid-label', '数据源名称不合法')
    const trimmed = raw.label.trim()
    if (trimmed.length === 0 || trimmed.length > LABEL_MAX_LENGTH) fail('invalid-label', '数据源名称不合法')
    label = trimmed
  }

  // 内置适配器只能选择已注册的固定能力；不从用户声明接收任意 URL/请求头/凭据。
  // 适配器规范化的映射仍进入同一套授权绑定、刷新调度与预算判定，普通 HTTPS 声明路径保持原样。
  if (hasOwn(raw, 'adapter')) {
    assertKnownKeys(raw, ADAPTER_SOURCE_KEYS, () => fail('unknown-key', '数据源声明含未知字段'))
    if (!isBuiltinAdapter(raw.adapter)) fail('invalid-adapter', '数据源适配器不受支持')
    try {
      return normalizeBuiltinAdapterDeclaration(raw, raw.id, label)
    } catch (error) {
      if (error instanceof BuiltinAdapterError) fail(error.code, error.message)
      throw error
    }
  }
  assertKnownKeys(raw, SOURCE_KEYS, () => fail('unknown-key', '数据源声明含未知字段'))

  let target
  try {
    target = normalizeHttpsTarget(raw.target)
  } catch (error) {
    fail('invalid-target', '数据源目标地址不合法')
  }
  let path
  try {
    path = validateRequestPath(raw.path)
  } catch (error) {
    fail('invalid-path', '数据源请求路径不合法')
  }

  const networkPolicy = hasOwn(raw, 'networkPolicy') ? raw.networkPolicy : 'trusted'
  if (networkPolicy !== 'trusted') fail('invalid-network-policy', '数据源网络策略不合法')

  const timeoutMs = hasOwn(raw, 'timeoutMs') ? raw.timeoutMs : DEFAULT_TIMEOUT_MS
  if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) fail('invalid-timeout', '数据源超时配置不合法')

  const credential = normalizeCredential(raw)
  const mapping = normalizeMapping(raw.mapping)
  const dailyUsage = normalizeDailyUsage(raw)
  // 拆分出独立日路时，主路响应仍必须保留当日支出行的字段映射，供日路响应复用
  if (dailyUsage && !mapping.todaySpend) fail('invalid-mapping', '声明独立日路时必须保留当日支出行映射')

  return { schemaVersion: 1, id: raw.id, label, target, path, networkPolicy: 'trusted', timeoutMs, credential, mapping, dailyUsage }
}

/** 解析并校验一份年度工作日历声明；返回规范化的 {year,holidays,workdays}。 */
export function parseCalendarDeclaration(raw) {
  if (!isPlainObject(raw)) fail('invalid-declaration', '日历声明不是对象')
  assertKnownKeys(raw, CALENDAR_KEYS, () => fail('unknown-key', '日历声明含未知字段'))
  if (hasOwn(raw, 'schemaVersion') && raw.schemaVersion !== SOURCE_SCHEMA_VERSION) fail('unsupported-version', '日历声明版本不受支持')
  try {
    return calendar.normalizeYearCalendar(raw)
  } catch (error) {
    fail('invalid-calendar', '日历内容不合法')
  }
}

// ---------------------------------------------------------------------------
// 发现
// ---------------------------------------------------------------------------

function listResourceSafe(store, resource) {
  let listing
  try {
    listing = store.listResources(SOURCE_FEATURE_ID, resource)
  } catch (error) {
    return { items: [], errors: [{ name: '', code: 'resource-unreadable', message: '数据源资源不可读' }] }
  }
  if (!isPlainObject(listing)) return { items: [], errors: [] }
  return {
    items: Array.isArray(listing.items) ? listing.items : [],
    errors: Array.isArray(listing.errors) ? listing.errors : [],
  }
}

function copyListingErrors(errors) {
  return errors
    .filter((entry) => isPlainObject(entry))
    .map((entry) => ({
      name: typeof entry.name === 'string' ? entry.name : '',
      code: typeof entry.code === 'string' ? entry.code : 'resource-invalid',
      message: typeof entry.message === 'string' ? entry.message : '资源不合法',
    }))
}

/**
 * 从配置存储读出全部数据源声明；坏项、重复 id 进入 errors 而不影响其他源。
 */
export function discoverSources(store) {
  const { items, errors } = listResourceSafe(store, 'sources')
  const sources = []
  const seen = new Set()
  const result = { sources, errors: copyListingErrors(errors) }
  for (const item of items) {
    const name = isPlainObject(item) && typeof item.name === 'string' ? item.name : ''
    let declaration
    try {
      declaration = parseSourceDeclaration(isPlainObject(item) ? item.value : undefined)
    } catch (error) {
      const code = error instanceof SourceError ? error.code : 'invalid-declaration'
      result.errors.push({ name, code, message: error instanceof SourceError ? error.message : '数据源声明不合法' })
      continue
    }
    if (seen.has(declaration.id)) {
      result.errors.push({ name, code: 'duplicate-id', message: '数据源标识重复' })
      continue
    }
    seen.add(declaration.id)
    sources.push(declaration)
  }
  return result
}

/** 从配置存储读出全部年度日历；坏项、重复年份进入 errors，其余按年份升序。 */
export function discoverCalendars(store) {
  const { items, errors } = listResourceSafe(store, 'calendars')
  const calendars = []
  const seen = new Set()
  const result = { calendars, errors: copyListingErrors(errors) }
  for (const item of items) {
    const name = isPlainObject(item) && typeof item.name === 'string' ? item.name : ''
    let normalized
    try {
      normalized = parseCalendarDeclaration(isPlainObject(item) ? item.value : undefined)
    } catch (error) {
      const code = error instanceof SourceError ? error.code : 'invalid-calendar'
      result.errors.push({ name, code, message: error instanceof SourceError ? error.message : '日历内容不合法' })
      continue
    }
    if (seen.has(normalized.year)) {
      result.errors.push({ name, code: 'duplicate-year', message: '日历年份重复' })
      continue
    }
    seen.add(normalized.year)
    calendars.push(normalized)
  }
  calendars.sort((a, b) => a.year - b.year)
  return result
}

// ---------------------------------------------------------------------------
// 独立目标授权
// ---------------------------------------------------------------------------

/** 生成授权绑定的摘要：覆盖目标、路径、凭据引用与网络策略；声明拆分日路时一并绑定其路径与受限查询。 */
export function bindingDigest(declaration) {
  const decl = declaration && typeof declaration === 'object' ? declaration : {}
  const credential = decl.credential && typeof decl.credential === 'object'
    ? { ref: decl.credential.ref, header: decl.credential.header, prefix: decl.credential.prefix }
    : null
  const binding = {
    target: decl.target,
    path: decl.path,
    credential,
    networkPolicy: decl.networkPolicy,
  }
  if (typeof decl.adapter === 'string' && decl.adapter.length > 0) {
    binding.adapter = decl.adapter
    binding.hubBinary = decl.hubBinary
  }
  // 未声明 dailyUsage 时载荷保持原样，旧声明的授权摘要不变、旧授权继续有效；
  // 一旦声明日路，其路径与 mode / models（含顺序与是否给出）都参与绑定，任何漂移都需要重新授权。
  if (decl.dailyUsage && typeof decl.dailyUsage === 'object') {
    const query = decl.dailyUsage.query && typeof decl.dailyUsage.query === 'object' ? decl.dailyUsage.query : {}
    binding.dailyUsage = {
      path: decl.dailyUsage.path,
      query: {
        mode: typeof query.mode === 'string' ? query.mode : null,
        models: Array.isArray(query.models) ? [...query.models] : null,
      },
    }
  }
  const payload = JSON.stringify(binding)
  return createHash('sha256').update(payload, 'utf8').digest('hex')
}

/** 为一份已解析声明签发授权记录。 */
export function createAuthorization(declaration, options = {}) {
  if (!isPlainObject(declaration) || typeof declaration.id !== 'string') fail('invalid-declaration', '数据源声明不合法')
  let ms
  if (typeof options.now === 'function') ms = options.now()
  else if (typeof options.now === 'number') ms = options.now
  else ms = Date.now()
  if (!Number.isFinite(ms)) ms = Date.now()
  return {
    schemaVersion: 1,
    sourceId: declaration.id,
    binding: bindingDigest(declaration),
    authorizedAt: new Date(ms).toISOString(),
  }
}

/** 校验授权记录是否仍精确匹配当前声明；任何异常都返回 false。 */
export function verifyAuthorization(declaration, record) {
  try {
    if (!isPlainObject(declaration) || !isPlainObject(record)) return false
    if (declaration.networkPolicy !== 'trusted') return false
    if (record.schemaVersion !== 1) return false
    if (record.sourceId !== declaration.id) return false
    if (typeof record.binding !== 'string' || !/^[0-9a-f]{64}$/.test(record.binding)) return false
    if (typeof record.authorizedAt !== 'string') return false
    calendar.parseIsoInstant(record.authorizedAt)
    return record.binding === bindingDigest(declaration)
  } catch (error) {
    return false
  }
}

// ---------------------------------------------------------------------------
// 响应映射
// ---------------------------------------------------------------------------

function toFiniteIso(ms) {
  if (!Number.isFinite(ms) || Math.abs(ms) > MAX_EPOCH_MS) fail('invalid-time', '时间取值不合法')
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) fail('invalid-time', '时间取值不合法')
  return date.toISOString()
}

function parseAsOfMs(value, format) {
  if (format === 'iso8601') {
    try {
      return calendar.parseIsoInstant(value)
    } catch (error) {
      fail('invalid-time', '时间取值不合法')
    }
  }
  if (format === 'epochMillis') {
    if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_EPOCH_MS) fail('invalid-time', '时间取值不合法')
    return value
  }
  // epochSeconds
  if (!Number.isSafeInteger(value)) fail('invalid-time', '时间取值不合法')
  const ms = value * 1000
  if (!Number.isSafeInteger(ms) || Math.abs(ms) > MAX_EPOCH_MS) fail('invalid-time', '时间取值不合法')
  return ms
}

/** 把 major 单位的十进制字符串精确换算为整数分，不做四舍五入。 */
function majorToCents(value) {
  if (typeof value !== 'string' || !MAJOR_PATTERN.test(value)) fail('invalid-money', '金额取值不合法')
  const negative = value.startsWith('-')
  const unsigned = negative ? value.slice(1) : value
  const [whole, fraction = ''] = unsigned.split('.')
  const cents = BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2))
  const signed = negative ? -cents : cents
  if (signed > BigInt(Number.MAX_SAFE_INTEGER) || signed < BigInt(Number.MIN_SAFE_INTEGER)) fail('invalid-money', '金额超出安全范围')
  return Number(signed)
}

function readAmount(value, unit, { allowNegative }) {
  let cents
  if (unit === 'minor') {
    if (!Number.isSafeInteger(value)) fail('invalid-money', '金额取值不合法')
    cents = value
  } else {
    cents = majorToCents(value)
  }
  if (!allowNegative && cents < 0) fail('invalid-money', '金额取值不合法')
  return cents
}

/**
 * 把当日支出行列表按声明映射为快照行：模型过滤、日期、金额与币种/账期/时刻一致性逐行校验。
 * 只读自有属性；任何缺失或不合法取值都抛 SourceError，且消息不回显原始数据。
 */
function mapTodaySpendRows(t, list, base) {
  if (!Array.isArray(list)) fail('invalid-value', '今日支出列表不合法')
  const rows = []
  for (let index = 0; index < list.length; index += 1) {
    const row = list[index]
    if (!isPlainObject(row)) fail('invalid-value', '今日支出记录不合法')

    const modelId = lookupPath(row, splitPath(t.model))
    if (typeof modelId !== 'string' || modelId.trim().length === 0) fail('invalid-value', '模型标识不合法')
    if (t.models !== null && !t.models.includes(modelId)) continue

    const date = lookupPath(row, splitPath(t.date))
    if (typeof date !== 'string' || !calendar.isValidDateKey(date)) fail('invalid-value', '日期取值不合法')

    const amountCents = readAmount(lookupPath(row, splitPath(t.amount.path)), t.amount.unit, { allowNegative: false })

    const mapped = {}
    if (t.id) {
      const id = lookupPath(row, splitPath(t.id))
      if (typeof id !== 'string' || id.trim().length === 0) fail('invalid-value', '记录标识不合法')
      mapped.id = id
    }
    mapped.modelId = modelId
    mapped.date = date
    mapped.amountCents = amountCents

    if (t.currency) {
      const rowCurrency = lookupPath(row, splitPath(t.currency))
      if (typeof rowCurrency !== 'string' || rowCurrency !== base.currency) fail('invalid-value', '记录币种与快照不一致')
      mapped.currency = rowCurrency
    }
    if (t.period) {
      const rowPeriod = lookupPath(row, splitPath(t.period))
      if (typeof rowPeriod !== 'string' || rowPeriod !== base.period) fail('invalid-value', '记录账期与快照不一致')
      mapped.period = rowPeriod
    }
    if (t.asOf) {
      const rowAsOfRaw = lookupPath(row, splitPath(t.asOf.path))
      const rowAsOfMs = parseAsOfMs(rowAsOfRaw, t.asOf.format)
      if (rowAsOfMs !== base.asOfMs) fail('invalid-value', '记录时间与快照不一致')
      mapped.asOf = toFiniteIso(rowAsOfMs)
    }
    rows.push(mapped)
  }
  return rows
}

/**
 * 把一份通过校验的响应对象按声明映射为 A03 快照（不含拆分日路的当日行，由读取器合并日路结果）。
 * 只读自有属性；任何缺失或不合法取值都抛 SourceError，且消息不回显原始数据。
 */
export function mapResponseToSnapshot(declaration, payload) {
  if (!isPlainObject(declaration) || !isPlainObject(declaration.mapping)) fail('invalid-declaration', '数据源声明不合法')
  if (!isPlainObject(payload)) fail('invalid-response', '响应内容不合法')
  const mapping = declaration.mapping

  const balanceValue = lookupPath(payload, splitPath(mapping.balance.path))
  const balanceCents = readAmount(balanceValue, mapping.balance.unit, { allowNegative: true })
  const snapshot = { balanceCents }

  // quotaCents：独立的配额上限，非负整数分；仅声明了 mapping.quota 时出现
  if (mapping.quota) {
    const quotaValue = lookupPath(payload, splitPath(mapping.quota.path))
    snapshot.quotaCents = readAmount(quotaValue, mapping.quota.unit, { allowNegative: false })
  }

  const currency = lookupPath(payload, splitPath(mapping.currency))
  if (typeof currency !== 'string' || !CURRENCY_PATTERN.test(currency)) fail('invalid-value', '币种取值不合法')

  const period = lookupPath(payload, splitPath(mapping.period))
  if (typeof period !== 'string' || !PERIOD_PATTERN.test(period)) fail('invalid-value', '账期取值不合法')

  const asOfRaw = lookupPath(payload, splitPath(mapping.asOf.path))
  const asOfMs = parseAsOfMs(asOfRaw, mapping.asOf.format)
  const asOf = toFiniteIso(asOfMs)

  snapshot.currency = currency
  snapshot.period = period
  snapshot.asOf = asOf

  if (mapping.monthSpend) {
    const raw = lookupPath(payload, splitPath(mapping.monthSpend.path))
    snapshot.monthSpendCents = readAmount(raw, mapping.monthSpend.unit, { allowNegative: false })
  }

  // 声明了 dailyUsage 时当日支出改由独立日路提供，主响应不再映射 todaySpend（避免伪造空数组）
  if (mapping.todaySpend && !declaration.dailyUsage) {
    const list = lookupPath(payload, splitPath(mapping.todaySpend.path))
    snapshot.todaySpend = mapTodaySpendRows(mapping.todaySpend, list, { currency, period, asOfMs })
  }

  return snapshot
}

/** 依据声明内已受校验的静态查询生成日路请求路径；只允许 mode 与逗号连接的 models。 */
function buildDailyRequestPath(dailyUsage) {
  const query = dailyUsage.query && typeof dailyUsage.query === 'object' ? dailyUsage.query : {}
  const params = new URLSearchParams()
  if (typeof query.mode === 'string') params.append('mode', query.mode)
  if (Array.isArray(query.models)) params.append('models', query.models.join(','))
  const search = params.toString()
  return search.length === 0 ? dailyUsage.path : `${dailyUsage.path}?${search}`
}

// ---------------------------------------------------------------------------
// 只读读取器
// ---------------------------------------------------------------------------

const GENERIC_TRANSPORT_MESSAGES = {
  timeout: '数据源请求超时',
  'network-untrusted': '当前网络不受信任，未发起请求',
  'redirect-rejected': '数据源返回了重定向，已被拒绝',
  'http-status': '数据源返回了非成功状态',
  'response-too-large': '数据源响应过大',
  'request-failed': '数据源请求失败',
  'invalid-request': '数据源请求不合法',
  'invalid-headers': '数据源请求头不合法',
  'invalid-timeout': '数据源超时配置不合法',
  aborted: '数据源请求已取消',
}

function genericTransportMessage(code) {
  return hasOwn(GENERIC_TRANSPORT_MESSAGES, code) ? GENERIC_TRANSPORT_MESSAGES[code] : '数据源请求失败'
}

// 这些失败代表调用方取消、授权/配置失效、功能停用或网络整体不可信：
// 任意一路遇到都必须让整次刷新失败，不降级、不返回部分快照。
const FATAL_FAILURE_CODES = new Set(['aborted', 'stale-response', 'disabled', 'network-untrusted'])

function validStoredRecord(record) {
  if (!isPlainObject(record)) return false
  if (record.schemaVersion !== 1) return false
  if (typeof record.sourceId !== 'string' || !SOURCE_ID_PATTERN.test(record.sourceId)) return false
  if (typeof record.binding !== 'string' || !/^[0-9a-f]{64}$/.test(record.binding)) return false
  if (typeof record.authorizedAt !== 'string') return false
  try {
    calendar.parseIsoInstant(record.authorizedAt)
  } catch (error) {
    return false
  }
  return true
}

function cloneRecord(record) {
  return { schemaVersion: record.schemaVersion, sourceId: record.sourceId, binding: record.binding, authorizedAt: record.authorizedAt }
}

export function createSourceReader(options = {}) {
  const { store, transport, resolveCredential, trustedNetwork, onAuthorizationsChange } = options
  if (!store || typeof store.listResources !== 'function') throw new TypeError('createSourceReader 需要提供 store')

  const nowFn = typeof options.now === 'function' ? options.now : () => (typeof options.now === 'number' ? options.now : Date.now())
  const readNow = () => {
    const value = nowFn()
    return Number.isFinite(value) ? value : Date.now()
  }

  let enabled = options.enabled === true
  let generation = 0
  // 在途条目按对象逐一登记（不是按源 id 覆盖）：同一源可同时有多个调用、每个调用又有主/日两路请求，
  // 撤销、失效或停用必须无遗漏地中止全部在途信号。
  const inFlight = new Set()
  const records = new Map()

  function loadInitialRecords(seed) {
    if (seed === undefined || seed === null) return
    let entries = []
    if (seed instanceof Map) entries = [...seed.values()]
    else if (Array.isArray(seed)) entries = seed
    else return
    for (const entry of entries) {
      if (validStoredRecord(entry)) records.set(entry.sourceId, cloneRecord(entry))
    }
  }
  loadInitialRecords(options.authorizations)

  function transportFor(declaration) {
    if (typeof options.transportForSource === 'function') {
      try {
        const selected = options.transportForSource(declaration)
        return selected && typeof selected.get === 'function' ? selected : null
      } catch (error) {
        return null
      }
    }
    return transport
  }

  function trustedFor(declaration) {
    let check = trustedNetwork
    if (typeof options.trustedNetworkForSource === 'function') {
      try {
        check = options.trustedNetworkForSource(declaration)
      } catch (error) {
        check = null
      }
    }
    if (typeof check !== 'function') return false
    try {
      return check() === true
    } catch (error) {
      return false
    }
  }

  function bumpGeneration() {
    generation += 1
    for (const entry of inFlight) {
      try {
        entry.controller.abort()
      } catch (error) {
        // 忽略取消异常
      }
    }
    inFlight.clear()
  }

  function snapshotRecords() {
    const list = []
    for (const record of records.values()) list.push(cloneRecord(record))
    return list
  }

  function findDeclaration(id) {
    const { sources } = discoverSources(store)
    for (const declaration of sources) {
      if (declaration.id === id) return declaration
    }
    return null
  }

  function isAuthorized(id) {
    try {
      const record = records.get(id)
      if (!record) return false
      const declaration = findDeclaration(id)
      if (!declaration) return false
      return verifyAuthorization(declaration, record)
    } catch (error) {
      return false
    }
  }

  async function persist(nextRecords) {
    if (typeof onAuthorizationsChange !== 'function') fail('authorization-persist-failed', '授权记录无法保存')
    try {
      await onAuthorizationsChange(nextRecords.map(cloneRecord))
    } catch (error) {
      fail('authorization-persist-failed', '授权记录无法保存')
    }
  }

  // 授权/撤权串行化：并发确认不会互相覆盖，也不会让迟到的旧确认写入新代。
  let mutationChain = Promise.resolve()
  function serializeMutation(task) {
    const run = mutationChain.then(task, task)
    mutationChain = run.then(() => {}, () => {})
    return run
  }

  /** 当前声明的绑定摘要（仅用于用户确认与展示，不含目标/路径/凭据）；未知源返回 null。 */
  function currentBindingDigest(id) {
    if (typeof id !== 'string' || id.length === 0) return null
    try {
      const declaration = findDeclaration(id)
      return declaration ? bindingDigest(declaration) : null
    } catch (error) {
      return null
    }
  }

  async function authorize(id, expectedBinding) {
    if (typeof id !== 'string' || id.length === 0) fail('unknown-source', '未知数据源')
    const declaration = findDeclaration(id)
    if (!declaration) fail('unknown-source', '未知数据源')
    // 必须携带用户实际看到并确认的绑定摘要；旧页面的确认或凭空授权一律拒绝。
    if (typeof expectedBinding !== 'string' || !EXPECTED_BINDING_PATTERN.test(expectedBinding)) {
      fail('expected-binding-required', '需要确认当前数据源绑定')
    }
    return serializeMutation(() => authorizeLocked(id, expectedBinding))
  }

  async function authorizeLocked(id, expectedBinding) {
    const declaration = findDeclaration(id)
    if (!declaration) fail('unknown-source', '未知数据源')
    if (bindingDigest(declaration) !== expectedBinding) fail('binding-mismatch', '数据源声明已变化，请重新确认')
    const existing = records.get(id)
    if (existing && verifyAuthorization(declaration, existing)) return cloneRecord(existing)
    const startGeneration = generation
    const previousRecords = snapshotRecords()
    const record = createAuthorization(declaration, { now: readNow() })
    const nextRecords = []
    for (const entry of records.values()) {
      if (entry.sourceId !== id) nextRecords.push(cloneRecord(entry))
    }
    nextRecords.push(record)
    await persist(nextRecords)
    // 真正提交前复核：持久化期间声明换目标或 reader 被失效（撤权/停用/重扫）都必须放弃本次授权。
    const afterDeclaration = findDeclaration(id)
    if (!afterDeclaration || bindingDigest(afterDeclaration) !== expectedBinding || generation !== startGeneration) {
      try {
        await persist(previousRecords)
      } catch (error) {
        fail('authorization-persist-failed', '授权记录无法保存')
      }
      fail('binding-mismatch', '数据源声明已变化，请重新确认')
    }
    records.set(id, record)
    bumpGeneration()
    return cloneRecord(record)
  }

  async function revoke(id) {
    if (typeof id !== 'string' || !records.has(id)) return false
    return serializeMutation(async () => {
      if (!records.has(id)) return false
      const nextRecords = []
      for (const entry of records.values()) {
        if (entry.sourceId !== id) nextRecords.push(cloneRecord(entry))
      }
      await persist(nextRecords)
      records.delete(id)
      bumpGeneration()
      return true
    })
  }

  function setEnabled(next) {
    const value = next === true
    if (value !== enabled) {
      enabled = value
      bumpGeneration()
    }
    return enabled
  }

  function invalidate() {
    bumpGeneration()
  }

  function stopController(controller) {
    try {
      controller.abort()
    } catch (error) {
      // 忽略取消异常
    }
  }

  /** 在途条目或调用方已失效时返回对应错误；否则返回 null。 */
  function staleError(entry, callerSignal) {
    if (entry.generation !== generation || entry.controller.signal.aborted) {
      return new SourceError(enabled ? 'stale-response' : 'disabled', enabled ? '数据源响应已过期' : '数据源读取已停用')
    }
    if (callerSignal && callerSignal.aborted) return new SourceError('aborted', '数据源请求已取消')
    return null
  }

  async function resolveCredentialHeader(declaration) {
    const credential = declaration.credential
    if (!credential) return {}
    // 只有已通过授权校验（来源与目标绑定）与可信网络校验后才会走到这里；
    // resolveCredential 由宿主显式注入，必须只解析 quota/ 专用命名空间，不得回退到环境变量或登录缓存。
    if (typeof resolveCredential !== 'function') fail('credential-unavailable', '凭据不可用')
    let value
    try {
      value = await resolveCredential(credential.ref)
    } catch (error) {
      fail('credential-unavailable', '凭据不可用')
    }
    if (typeof value !== 'string' || !CREDENTIAL_VALUE_PATTERN.test(value)) fail('credential-unavailable', '凭据不可用')
    return { [credential.header]: `${credential.prefix}${value}` }
  }

  async function refresh(id, refreshOptions = {}) {
    if (!enabled) fail('disabled', '数据源读取已停用')
    const signal = refreshOptions && refreshOptions.signal ? refreshOptions.signal : undefined
    if (signal && typeof signal !== 'object') throw new TypeError('signal 不合法')
    if (signal && signal.aborted) fail('aborted', '数据源请求已取消')
    if (typeof id !== 'string' || id.length === 0) fail('unknown-source', '未知数据源')

    const startGeneration = generation
    const declaration = findDeclaration(id)
    if (!declaration) fail('unknown-source', '未知数据源')
    const selectedTransport = transportFor(declaration)
    const trusted = () => trustedFor(declaration)

    const record = records.get(id)
    if (!record || !verifyAuthorization(declaration, record)) fail('not-authorized', '数据源尚未授权')

    if (!trusted()) fail('network-untrusted', '当前网络不受信任，未发起请求')

    const headers = await resolveCredentialHeader(declaration)

    // 等待凭据期间可能被取消、停用或失效
    if (signal && signal.aborted) fail('aborted', '数据源请求已取消')
    if (generation !== startGeneration) {
      fail(enabled ? 'stale-response' : 'disabled', enabled ? '数据源响应已过期' : '数据源读取已停用')
    }
    if (!enabled) fail('disabled', '数据源读取已停用')
    if (!trusted()) fail('network-untrusted', '当前网络不受信任，未发起请求')

    const controller = new AbortController()
    const entry = { controller, generation, sourceId: id }
    const onCallerAbort = () => stopController(controller)
    if (signal) signal.addEventListener('abort', onCallerAbort, { once: true })
    inFlight.add(entry)

    /**
     * 单路只读请求：不抛出底层错误，而是收口为 { ok, response } 或 { ok:false, failure }。
     * 只有取消、失效、停用、离网属于致命失败（fatal）；其余传输/协议问题由调用方决定降级还是整体失败。
     */
    const requestOnce = async (requestPath) => {
      try {
        if (typeof selectedTransport !== 'object' || selectedTransport === null || typeof selectedTransport.get !== 'function') {
          fail('request-failed', '数据源请求失败')
        }
        const transportRequest = {
          target: declaration.target,
          path: requestPath,
          headers,
          timeoutMs: declaration.timeoutMs,
          signal: controller.signal,
          trustedNetwork: () => trusted(),
        }
        if (typeof declaration.adapter === 'string' && declaration.adapter.length > 0) {
          transportRequest.adapter = declaration.adapter
          transportRequest.hubBinary = declaration.hubBinary
        }
        const response = await selectedTransport.get(transportRequest)
        return { ok: true, response }
      } catch (error) {
        if (signal && signal.aborted) {
          return { ok: false, failure: { code: 'aborted', message: genericTransportMessage('aborted'), fatal: true } }
        }
        const stale = staleError(entry, signal)
        if (stale) return { ok: false, failure: { code: stale.code, message: stale.message, fatal: true } }
        if (error instanceof TransportError) {
          const code = typeof error.code === 'string' && error.code.length > 0 ? error.code : 'request-failed'
          return { ok: false, failure: { code, message: genericTransportMessage(code), fatal: FATAL_FAILURE_CODES.has(code) } }
        }
        if (error instanceof SourceError) {
          return { ok: false, failure: { code: error.code, message: genericTransportMessage(error.code), fatal: FATAL_FAILURE_CODES.has(error.code) } }
        }
        return { ok: false, failure: { code: 'request-failed', message: genericTransportMessage('request-failed'), fatal: false } }
      }
    }

    // 主路与日路并行发起；日路的路径与查询完全来自声明，刷新入参中的地址/查询/凭据/请求头一律不参与构造
    const dailyUsage = declaration.dailyUsage || null
    let settled
    try {
      const requests = [requestOnce(declaration.path)]
      if (dailyUsage) requests.push(requestOnce(buildDailyRequestPath(dailyUsage)))
      settled = await Promise.all(requests)
    } finally {
      inFlight.delete(entry)
      if (signal) {
        try {
          signal.removeEventListener('abort', onCallerAbort)
        } catch (error) {
          // 忽略
        }
      }
    }

    // 响应返回后的失效判定
    if (signal && signal.aborted) fail('aborted', '数据源请求已取消')
    const staleAfter = staleError(entry, signal)
    if (staleAfter) throw staleAfter

    // 授权可能已被撤销，或声明在请求期间发生漂移
    let currentDeclaration = null
    try {
      currentDeclaration = findDeclaration(id)
    } catch (error) {
      currentDeclaration = null
    }
    if (!currentDeclaration || !verifyAuthorization(currentDeclaration, records.get(id))) {
      fail(enabled ? 'stale-response' : 'disabled', enabled ? '数据源响应已过期' : '数据源读取已停用')
    }

    if (!trusted()) fail('network-untrusted', '当前网络不受信任，未发起请求')

    // 致命失败优先：任一路被取消、失效、停用或离网，整次刷新失败，不返回部分结果
    for (const item of settled) {
      if (!item.ok && item.failure.fatal) fail(item.failure.code, item.failure.message)
    }

    // 主路失败（非致命）时整体失败，即使日路成功也不返回部分快照
    const mainResult = settled[0]
    if (!mainResult.ok) fail(mainResult.failure.code, mainResult.failure.message)
    const response = mainResult.response
    if (!response || typeof response !== 'object' || typeof response.text !== 'string') fail('invalid-response', '响应内容不合法')

    let payload
    try {
      payload = JSON.parse(response.text)
    } catch (error) {
      fail('invalid-response', '响应内容不合法')
    }
    if (!isPlainObject(payload)) fail('invalid-response', '响应内容不合法')

    const snapshot = mapResponseToSnapshot(currentDeclaration, payload)
    let issue = null

    if (dailyUsage && settled.length === 2) {
      // 日路只提供当日支出行；它失败时主快照（余额/配额/账期）仍可用，但明确标记今日数据缺失（不写入空 todaySpend）
      const dailyResult = settled[1]
      if (dailyResult.ok) {
        try {
          const dailyResponse = dailyResult.response
          if (!dailyResponse || typeof dailyResponse !== 'object' || typeof dailyResponse.text !== 'string') {
            fail('invalid-response', '响应内容不合法')
          }
          let dailyPayload
          try {
            dailyPayload = JSON.parse(dailyResponse.text)
          } catch (error) {
            fail('invalid-response', '响应内容不合法')
          }
          if (!isPlainObject(dailyPayload)) fail('invalid-response', '响应内容不合法')
          const rows = lookupPath(dailyPayload, splitPath(currentDeclaration.mapping.todaySpend.path))
          snapshot.todaySpend = mapTodaySpendRows(currentDeclaration.mapping.todaySpend, rows, {
            currency: snapshot.currency,
            period: snapshot.period,
            asOfMs: calendar.parseIsoInstant(snapshot.asOf),
          })
        } catch (error) {
          const code = error instanceof SourceError ? error.code : 'request-failed'
          const message = error instanceof SourceError ? error.message : '数据源请求失败'
          issue = { scope: 'dailyUsage', code, message }
        }
      } else {
        issue = { scope: 'dailyUsage', code: dailyResult.failure.code, message: dailyResult.failure.message }
      }
    }

    if (!trusted()) fail('network-untrusted', '当前网络不受信任，未发起请求')

    const result = {
      sourceId: id,
      ok: true,
      snapshot,
      fetchedAt: new Date(readNow()).toISOString(),
    }
    if (issue) result.issues = [issue]
    return result
  }

  async function refreshAll(refreshOptions = {}) {
    if (!enabled) return { results: [] }
    const signal = refreshOptions && refreshOptions.signal ? refreshOptions.signal : undefined
    if (signal && signal.aborted) fail('aborted', '数据源请求已取消')
    const { sources } = discoverSources(store)
    const results = []
    const startedGeneration = generation
    for (const declaration of sources) {
      if (!enabled) break
      const id = declaration.id
      try {
        results.push(await refresh(id, { signal }))
      } catch (error) {
        const code = error instanceof SourceError ? error.code : 'request-failed'
        const message = error instanceof SourceError ? error.message : '数据源请求失败'
        results.push({ sourceId: id, ok: false, error: { code, message } })
        // 调用方取消、整体失效或网络不可信后不再继续后续源
        if (code === 'aborted' || code === 'disabled' || code === 'stale-response' || code === 'network-untrusted' || startedGeneration !== generation) break
      }
    }
    return { results }
  }

  return {
    discover: () => discoverSources(store),
    refresh,
    refreshAll,
    authorize,
    revoke,
    isAuthorized,
    bindingDigest: currentBindingDigest,
    getAuthorizations: () => snapshotRecords(),
    isEnabled: () => enabled,
    setEnabled,
    invalidate,
  }
}
