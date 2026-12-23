/**
 * 统一配置的 schema 与校验/脱敏原语。
 *
 * 该文件只做纯计算，不访问文件系统或进程环境。config-store.js 在其上
 * 实现按 profile 的版本化读写、锁、备份与导入记录。
 */

export const CONFIG_SCHEMA_VERSION = 1
export const EMPTY_SETTINGS = Object.freeze({})
export const SENSITIVE_REDACTED = '[redacted]'
export const FIELD_NAME_PATTERN = /^[a-z][A-Za-z0-9]{0,63}$/
export const FEATURE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/
export const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor'])
export const SUPPORTED_FIELD_TYPES = new Set(['boolean', 'string', 'number', 'array', 'object', 'record', 'any'])

/** 允许长期存在的功能 ID（规范短 ID；dsh- 前缀在入口处剥离）。 */
export const FEATURE_IDS = Object.freeze([
  'agent-preset-manager',
  'composer-history-recall',
  'composer-provider-label',
  'esc-rewind',
  'model-alpha-sort',
  'notify-hub',
  'session-time-bucket',
  'session-title-regenerate',
  'sidebar-footer-stack',
  'terminal-font',
  'ai-quota-guard',
])

/** 资源白名单：仅这些功能可拥有列出的具名资源目录。 */
export const RESOURCE_WHITELIST = Object.freeze({
  'ai-quota-guard': Object.freeze(['sources', 'calendars']),
})

/** 资源枚举限制（单文件字节数、每次枚举最多返回的 JSON 文件数）。 */
export const RESOURCE_LIMITS = Object.freeze({
  sources: Object.freeze({ maxFiles: 64, maxBytes: 128 * 1024 }),
  calendars: Object.freeze({ maxFiles: 32, maxBytes: 256 * 1024 }),
})

export class ConfigSchemaError extends Error {
  constructor(code, message, field) {
    super(message)
    this.name = 'ConfigSchemaError'
    this.code = code
    if (field !== undefined) this.field = field
  }
}

function fail(code, message, field) {
  throw new ConfigSchemaError(code, message, field)
}

export function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

export function deepClone(value) {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) return value.map((item) => deepClone(item))
  const out = {}
  for (const key of Object.keys(value)) out[key] = deepClone(value[key])
  return out
}

export function deepEqual(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) if (!deepEqual(a[i], b[i])) return false
    return true
  }
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false
    if (!deepEqual(a[key], b[key])) return false
  }
  return true
}

/** 去掉可选的 dsh- 命名空间并校验功能 ID；非法返回 null。 */
export function normalizeFeatureId(raw) {
  if (typeof raw !== 'string') return null
  const id = raw.startsWith('dsh-') ? raw.slice(4) : raw
  return FEATURE_ID_PATTERN.test(id) ? id : null
}

const bool = (fallback) => ({ type: 'boolean', default: fallback })
const str = (fallback, extra = {}) => ({ type: 'string', default: fallback, ...extra })
const int = (fallback, min, max, extra = {}) => ({ type: 'number', integer: true, min, max, default: fallback, ...extra })
const num = (fallback, min, max, extra = {}) => ({ type: 'number', min, max, default: fallback, ...extra })
const arr = (fallback, items, extra = {}) => ({ type: 'array', items, default: fallback, ...extra })
const record = (fallback, values, keyPattern, maxKeys, extra = {}) => ({
  type: 'record',
  values,
  keyPattern,
  maxKeys,
  default: fallback,
  ...extra,
})

const ENV_KEY_PATTERN = '^[A-Za-z_][A-Za-z0-9_]*$'

// 与 features/dsh-notify-hub/src/host-core.js 的 DEFAULT_MAIL_* / defaultEmail() 保持一致。
const DEFAULT_MAIL_SUBJECT = 'DSH 通知：{reason} · {title}'
const DEFAULT_MAIL_BODY = [
  '会话：{title}（{sessionId}）',
  '目录：{cwd}',
  '原因：{reason} {detail}',
  '时间：{time}',
  '',
  '—— 由 DSH 通知枢纽自动发送',
].join('\n')
const DEFAULT_NOTIFY_EMAIL = {
  host: '',
  port: 465,
  secure: true,
  starttls: true,
  user: '',
  pass: '',
  passEnv: '',
  from: '',
  to: '',
  subject: DEFAULT_MAIL_SUBJECT,
  body: DEFAULT_MAIL_BODY,
  allowInsecureTls: false,
}
const NOTIFY_EMAIL_FIELDS = {
  host: { type: 'string', maxLength: 512, default: '' },
  port: int(465, 1, 65535),
  secure: bool(true),
  starttls: bool(true),
  user: { type: 'string', maxLength: 512, default: '' },
  // pass 默认是空串（未设置）；只允许空串或处理接口认可的安全引用，绝不接受明文。
  pass: { type: 'string', maxLength: 8192, default: '', sensitive: true, allowEmpty: true },
  passEnv: { type: 'string', maxLength: 256, default: '' },
  from: { type: 'string', maxLength: 1024, default: '' },
  to: { type: 'string', maxLength: 4096, default: '' },
  subject: { type: 'string', maxLength: 1024, default: DEFAULT_MAIL_SUBJECT },
  body: { type: 'string', maxLength: 16384, default: DEFAULT_MAIL_BODY },
  allowInsecureTls: bool(false),
}

// 字段顺序与 host-core normalizeRule() 的输出一致，默认值与真实归一化结果逐项相等。
const NOTIFY_RULE_FIELDS = {
  id: { type: 'string', minLength: 1, maxLength: 128, required: true },
  name: { type: 'string', maxLength: 256, default: '未命名规则' },
  enabled: bool(false),
  channel: { type: 'string', enum: ['script', 'email'], default: 'script' },
  email: {
    type: 'object',
    fields: NOTIFY_EMAIL_FIELDS,
    default: DEFAULT_NOTIFY_EMAIL,
  },
  command: { type: 'string', maxLength: 4096, default: '' },
  args: arr([], { type: 'string', maxLength: 4096 }, { maxItems: 128 }),
  interpreter: { type: 'string', maxLength: 512, default: '' },
  cwd: { type: 'string', maxLength: 4096, default: '' },
  triggers: {
    type: 'object',
    default: { turnEnd: true, approval: true, question: true },
    fields: {
      turnEnd: bool(true),
      approval: bool(true),
      question: bool(true),
    },
  },
  // 与旧 schema 一样保持宽松字符串（真实 normalizeRule 会把未知值回落为 'any'）；
  // 默认值取真实归一化的 'any'，兼容已归一化配置与旧版较长 payload。
  precondition: { type: 'string', maxLength: 8192, default: 'any' },
  debounceMs: int(3000, 0, 600000),
  timeoutMs: int(30000, 1000, 3600000),
  shell: bool(false),
  env: {
    type: 'record',
    keyPattern: ENV_KEY_PATTERN,
    maxKeys: 100,
    values: { type: 'string', maxLength: 8192 },
    sensitive: true,
    allowEmptyValues: true,
    default: {},
  },
}

/** 所有内置功能的默认字段、默认值与校验约束。 */
export const DEFAULT_FEATURE_SCHEMAS = Object.freeze({
  'agent-preset-manager': Object.freeze({
    fields: Object.freeze({
      enabledIds: arr([], { type: 'string', minLength: 1, maxLength: 128 }, { maxItems: 500, uniqueItems: true }),
    }),
  }),
  'composer-history-recall': Object.freeze({
    fields: Object.freeze({}),
  }),
  'composer-provider-label': Object.freeze({
    fields: Object.freeze({
      providerAliases: record(
        { 'deepseek-official': 'office' },
        { type: 'string', maxLength: 128 },
        '^[A-Za-z0-9._:@/-]{1,128}$',
        200,
      ),
      scope: { type: 'string', enum: ['all', 'provider'], default: 'all' },
    }),
  }),
  'esc-rewind': Object.freeze({
    fields: Object.freeze({ deleteOldOnRewind: bool(false) }),
  }),
  'model-alpha-sort': Object.freeze({
    fields: Object.freeze({
      sortBy: { type: 'string', enum: ['name', 'id'], default: 'name' },
      direction: { type: 'string', enum: ['asc', 'desc'], default: 'asc' },
      collation: str('zh-CN', { minLength: 1, maxLength: 64 }),
      sortOnStartup: bool(true),
      includeInherited: bool(false),
    }),
  }),
  'notify-hub': Object.freeze({
    fields: Object.freeze({
      enabled: bool(true),
      seeded: bool(false),
      env: record(
        {},
        { type: 'string', maxLength: 8192 },
        ENV_KEY_PATTERN,
        200,
        { sensitive: true, allowEmptyValues: true },
      ),
      rules: arr(
        [],
        {
          type: 'object',
          fields: NOTIFY_RULE_FIELDS,
        },
        { maxItems: 100 },
      ),
    }),
  }),
  'session-time-bucket': Object.freeze({
    fields: Object.freeze({
      folded: arr(
        [],
        { type: 'string', enum: ['today', 'yesterday', 'last7', 'last30', 'older'] },
        { maxItems: 5, uniqueItems: true },
      ),
    }),
  }),
  'session-title-regenerate': Object.freeze({
    fields: Object.freeze({
      targetWords: int(40, 1, 400),
      targetCjkCharacters: int(60, 1, 400),
      maxInputBytes: int(12288, 256, 4 * 1024 * 1024),
      thinking: bool(false),
      reasoningEffort: { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,31}$', default: 'off' },
      maxOutputTokens: int(512, 16, 8192),
      timeoutMs: int(30000, 1000, 600000),
      provider: { type: 'string', minLength: 1, maxLength: 128 },
      model: { type: 'string', minLength: 1, maxLength: 256 },
    }),
  }),
  'sidebar-footer-stack': Object.freeze({
    fields: Object.freeze({
      enabled: bool(true),
      gap: int(4, 0, 24),
      stackSingle: bool(false),
    }),
  }),
  'terminal-font': Object.freeze({
    fields: Object.freeze({
      enabled: bool(true),
      monoFont: str('0xProto Nerd Font Mono, 0xProto Nerd Font', { maxLength: 512 }),
      cjkFont: str('Sarasa Term SC Nerd', { maxLength: 512 }),
      monoSizeAdjust: num(88.6781, 10, 400),
      cjkSizeAdjust: num(109.9609, 10, 400),
    }),
  }),
  'ai-quota-guard': Object.freeze({
    fields: Object.freeze({
      monthlyBudgetCents: int(500000, 0, 1e12),
      dailyGuaranteeCents: int(2000, 0, 1e12),
      yellowBufferCents: int(10000, 0, 1e12),
      personalLimitCents: { type: 'number', integer: true, min: 0, max: 1e12, nullable: true, default: null },
      guaranteeModels: arr([], { type: 'string', minLength: 1, maxLength: 128 }, { maxItems: 32, uniqueItems: true }),
      showSidebar: bool(true),
      sessionPanelMode: { type: 'string', enum: ['compact', 'detailed', 'hidden'], default: 'compact' },
      showComposer: bool(true),
      alertsEnabled: bool(true),
    }),
  }),
})

function patternOf(field) {
  if (field.pattern === undefined) return null
  return field.pattern instanceof RegExp ? field.pattern : new RegExp(field.pattern)
}

function enforceSensitiveReference(field, value, path, ctx) {
  const handler = ctx.sensitive
  const check = (candidate, at) => {
    if (!handler || typeof handler.isReference !== 'function') {
      fail('sensitive-value-rejected', `sensitive field "${at}" requires a safe reference handler`, at)
    }
    let ok = false
    try {
      ok = handler.isReference(candidate) === true
    } catch {
      ok = false
    }
    if (!ok) fail('sensitive-value-rejected', `sensitive field "${at}" must be a safe reference`, at)
  }
  if (field.type === 'record') {
    if (!isPlainObject(value)) return
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) continue
      if (field.allowEmptyValues === true && value[key] === '') continue
      check(value[key], `${path}.${key}`)
    }
    return
  }
  if (value === null) return
  if (field.allowEmpty === true && value === '') return
  check(value, path)
}

const MAX_VALIDATION_DEPTH = 24

function validateField(field, value, path, ctx, depth = 0) {
  if (depth > MAX_VALIDATION_DEPTH) fail('invalid-settings', `settings nesting too deep at "${path}"`, path)
  if (value === undefined) fail('invalid-settings', `invalid value for "${path}"`, path)

  if (field.sensitive && !ctx.allowSensitivePlaintext) {
    enforceSensitiveReference(field, value, path, ctx)
  }

  if (value === null) {
    if (field.nullable) return null
    fail('invalid-settings', `invalid value for "${path}"`, path)
  }

  switch (field.type) {
    case 'boolean':
      if (typeof value !== 'boolean') fail('invalid-settings', `"${path}" must be a boolean`, path)
      return value
    case 'string': {
      if (typeof value !== 'string') fail('invalid-settings', `"${path}" must be a string`, path)
      if (field.minLength !== undefined && value.length < field.minLength) {
        fail('invalid-settings', `"${path}" is shorter than allowed`, path)
      }
      if (field.maxLength !== undefined && value.length > field.maxLength) {
        fail('invalid-settings', `"${path}" is longer than allowed`, path)
      }
      if (Array.isArray(field.enum) && !field.enum.includes(value)) {
        fail('invalid-settings', `"${path}" is not an allowed value`, path)
      }
      const re = patternOf(field)
      if (re && !re.test(value)) fail('invalid-settings', `"${path}" does not match the required format`, path)
      return value
    }
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        fail('invalid-settings', `"${path}" must be a finite number`, path)
      }
      if (field.integer && !Number.isInteger(value)) fail('invalid-settings', `"${path}" must be an integer`, path)
      if (field.min !== undefined && value < field.min) fail('invalid-settings', `"${path}" is below the minimum`, path)
      if (field.max !== undefined && value > field.max) fail('invalid-settings', `"${path}" is above the maximum`, path)
      return value
    }
    case 'array': {
      if (!Array.isArray(value)) fail('invalid-settings', `"${path}" must be an array`, path)
      if (field.minItems !== undefined && value.length < field.minItems) {
        fail('invalid-settings', `"${path}" has too few items`, path)
      }
      if (field.maxItems !== undefined && value.length > field.maxItems) {
        fail('invalid-settings', `"${path}" has too many items`, path)
      }
      const out = value.map((item, index) => {
        if (!field.items) return deepClone(item)
        return validateField(field.items, item, `${path}[${index}]`, ctx, depth + 1)
      })
      if (field.uniqueItems) {
        for (let i = 0; i < out.length; i += 1) {
          for (let j = i + 1; j < out.length; j += 1) {
            if (deepEqual(out[i], out[j])) fail('invalid-settings', `"${path}" contains duplicate items`, path)
          }
        }
      }
      return out
    }
    case 'object': {
      if (!isPlainObject(value)) fail('invalid-settings', `"${path}" must be an object`, path)
      const fields = field.fields || {}
      for (const key of Object.keys(value)) {
        if (FORBIDDEN_KEYS.has(key)) fail('invalid-settings', `forbidden key in "${path}"`, path)
        if (!Object.prototype.hasOwnProperty.call(fields, key)) {
          fail('invalid-settings', `unknown setting "${path}.${key}"`, `${path}.${key}`)
        }
      }
      for (const [key, child] of Object.entries(fields)) {
        if (child.required && !Object.prototype.hasOwnProperty.call(value, key)) {
          fail('invalid-settings', `missing required setting "${path}.${key}"`, `${path}.${key}`)
        }
      }
      const out = {}
      for (const key of Object.keys(value)) {
        out[key] = validateField(fields[key], value[key], `${path}.${key}`, ctx, depth + 1)
      }
      return out
    }
    case 'record': {
      if (!isPlainObject(value)) fail('invalid-settings', `"${path}" must be an object`, path)
      const keys = Object.keys(value)
      if (field.maxKeys !== undefined && keys.length > field.maxKeys) {
        fail('invalid-settings', `"${path}" has too many entries`, path)
      }
      const keyRe = field.keyPattern === undefined
        ? null
        : (field.keyPattern instanceof RegExp ? field.keyPattern : new RegExp(field.keyPattern))
      const out = {}
      for (const key of keys) {
        if (FORBIDDEN_KEYS.has(key)) fail('invalid-settings', `forbidden key in "${path}"`, path)
        if (keyRe && !keyRe.test(key)) fail('invalid-settings', `invalid entry name in "${path}"`, path)
        out[key] = field.values
          ? validateField(field.values, value[key], `${path}.${key}`, ctx, depth + 1)
          : deepClone(value[key])
      }
      return out
    }
    case 'any': {
      if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
      if (typeof value === 'number') {
        if (!Number.isFinite(value)) fail('invalid-settings', `"${path}" must be a finite number`, path)
        return value
      }
      if (Array.isArray(value)) return value.map((item, index) => validateField({ type: 'any' }, item, `${path}[${index}]`, ctx, depth + 1))
      if (isPlainObject(value)) {
        const out = {}
        for (const key of Object.keys(value)) {
          if (FORBIDDEN_KEYS.has(key)) fail('invalid-settings', `forbidden key in "${path}"`, path)
          out[key] = validateField({ type: 'any' }, value[key], `${path}.${key}`, ctx, depth + 1)
        }
        return out
      }
      fail('invalid-settings', `"${path}" must be JSON-serializable`, path)
      break
    }
    default:
      fail('invalid-schema', `unsupported schema type at "${path}"`, path)
  }
  return undefined
}

/** 校验并返回只含合法键的深拷贝；未知键、越界与非法类型一律拒绝。 */
export function validateSettings(schema, value, { sensitive, featureId, allowSensitivePlaintext = false } = {}) {
  if (!isPlainObject(value)) fail('invalid-settings', 'settings must be a plain object')
  const ctx = { sensitive, featureId, allowSensitivePlaintext }
  const out = {}
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) fail('invalid-settings', 'forbidden setting key')
    const field = schema.fields[key]
    if (!field) fail('invalid-settings', `unknown setting "${key}"`, key)
    out[key] = validateField(field, value[key], key, ctx)
  }
  return out
}

function applyDefaults(field, value) {
  if (field.type === 'object' && isPlainObject(value) && field.fields) {
    const out = {}
    for (const [key, child] of Object.entries(field.fields)) {
      if (Object.prototype.hasOwnProperty.call(value, key)) out[key] = applyDefaults(child, value[key])
      else if (Object.prototype.hasOwnProperty.call(child, 'default')) out[key] = applyDefaults(child, deepClone(child.default))
    }
    return out
  }
  if (field.type === 'array' && Array.isArray(value) && field.items) {
    return value.map((item) => applyDefaults(field.items, item))
  }
  return deepClone(value)
}

/** 计算有效设置：存储值优先，缺失的字段（含嵌套对象）补默认值。 */
export function effectiveSettings(schema, stored) {
  const source = isPlainObject(stored) ? stored : {}
  const out = {}
  for (const [key, field] of Object.entries(schema.fields)) {
    if (Object.prototype.hasOwnProperty.call(source, key)) out[key] = applyDefaults(field, source[key])
    else if (Object.prototype.hasOwnProperty.call(field, 'default')) out[key] = applyDefaults(field, deepClone(field.default))
  }
  return out
}

/** 所有字段的默认值投影。 */
export function defaultSettings(schema) {
  return effectiveSettings(schema, {})
}

function redactScalar(value, path, key, ctx) {
  if (value === null || value === undefined) return value
  const handler = ctx.sensitive
  if (handler && typeof handler.redact === 'function') {
    try {
      const redacted = handler.redact(value, { featureId: ctx.featureId, field: path, key })
      return redacted === undefined ? SENSITIVE_REDACTED : redacted
    } catch {
      return SENSITIVE_REDACTED
    }
  }
  return SENSITIVE_REDACTED
}

function redactField(field, value, path, ctx) {
  if (value === undefined) return undefined
  if (field.sensitive) {
    if (value === null) return null
    if (field.type === 'record' && isPlainObject(value)) {
      const out = {}
      for (const key of Object.keys(value)) {
        const entry = value[key]
        out[key] = field.allowEmptyValues === true && entry === '' ? '' : redactScalar(entry, path, key, ctx)
      }
      return out
    }
    if (field.allowEmpty === true && value === '') return ''
    return redactScalar(value, path, undefined, ctx)
  }
  if (field.type === 'array' && Array.isArray(value) && field.items) {
    return value.map((item, index) => redactField(field.items, item, `${path}[${index}]`, ctx))
  }
  if (field.type === 'object' && isPlainObject(value) && field.fields) {
    const out = {}
    for (const key of Object.keys(value)) {
      const child = field.fields[key]
      out[key] = child ? redactField(child, value[key], `${path}.${key}`, ctx) : deepClone(value[key])
    }
    return out
  }
  if (field.type === 'record' && isPlainObject(value) && field.values) {
    const out = {}
    for (const key of Object.keys(value)) out[key] = redactField(field.values, value[key], `${path}.${key}`, ctx)
    return out
  }
  return deepClone(value)
}

/** 脱敏投影：敏感字段替换为处理接口给出的占位，缺省为 [redacted]。 */
export function redactSettings(schema, settings, { sensitive, featureId } = {}) {
  if (!isPlainObject(settings)) return deepClone(settings)
  const ctx = { sensitive, featureId }
  const out = {}
  for (const [key, field] of Object.entries(schema.fields)) {
    if (!Object.prototype.hasOwnProperty.call(settings, key)) continue
    out[key] = redactField(field, settings[key], key, ctx)
  }
  return out
}

/**
 * 一次性导入前把敏感字段的旧明文交给处理接口换成安全引用。
 * 接口契约：{ isReference(value), redact?(value, {featureId, field, key}), migrate?(plaintext, {featureId, field, key}) }
 * migrate 返回 { ok: true, value: reference } 或 { ok: false, error }。
 * 缺 migrate 或任一转换失败都会阻止整次导入，错误不携带明文。
 */
export function migrateSensitiveSettings(schema, settings, { featureId, sensitive } = {}) {
  if (!isPlainObject(settings)) return deepClone(settings)
  const handler = sensitive

  const toReference = (value, path, key, allowEmpty = false) => {
    if (value === null || value === undefined) return value
    if (allowEmpty === true && value === '') return ''
    if (handler && typeof handler.isReference === 'function') {
      let ok = false
      try {
        ok = handler.isReference(value) === true
      } catch {
        ok = false
      }
      if (ok) return value
    }
    if (!handler || typeof handler.migrate !== 'function') {
      fail('sensitive-migration-unsupported', `sensitive migration is not supported for "${path}"`, path)
    }
    let result
    try {
      result = handler.migrate(value, { featureId, field: path, key })
    } catch {
      fail('sensitive-migration-failed', `sensitive migration failed for "${path}"`, path)
    }
    let ok = false
    if (result && result.ok === true) {
      try {
        ok = handler.isReference(result.value) === true
      } catch {
        ok = false
      }
    }
    if (!ok) fail('sensitive-migration-failed', `sensitive migration failed for "${path}"`, path)
    return result.value
  }

  const walk = (field, value, path) => {
    if (value === null || value === undefined) return value
    if (field.sensitive) {
      if (field.type === 'record') {
        if (!isPlainObject(value)) return deepClone(value)
        const out = {}
        for (const key of Object.keys(value)) {
          if (FORBIDDEN_KEYS.has(key)) out[key] = value[key]
          else out[key] = toReference(value[key], path, key, field.allowEmptyValues === true)
        }
        return out
      }
      return toReference(value, path, undefined, field.allowEmpty === true)
    }
    if (field.type === 'array' && Array.isArray(value)) {
      return value.map((item, index) => (field.items ? walk(field.items, item, `${path}[${index}]`) : deepClone(item)))
    }
    if (field.type === 'object' && isPlainObject(value)) {
      const out = {}
      for (const key of Object.keys(value)) {
        const child = field.fields && field.fields[key]
        out[key] = child ? walk(child, value[key], `${path}.${key}`) : deepClone(value[key])
      }
      return out
    }
    if (field.type === 'record' && isPlainObject(value) && field.values) {
      const out = {}
      for (const key of Object.keys(value)) out[key] = walk(field.values, value[key], `${path}.${key}`)
      return out
    }
    return deepClone(value)
  }

  const out = {}
  for (const key of Object.keys(settings)) {
    const field = schema.fields[key]
    out[key] = field ? walk(field, settings[key], key) : deepClone(settings[key])
  }
  return out
}

function validateFieldDefinition(field, path, depth = 0) {
  if (depth > 16) fail('invalid-schema', `schema nesting too deep at "${path}"`, path)
  if (!isPlainObject(field)) fail('invalid-schema', `invalid field definition at "${path}"`, path)
  if (!SUPPORTED_FIELD_TYPES.has(field.type)) fail('invalid-schema', `unsupported field type at "${path}"`, path)
  if (field.pattern !== undefined) {
    try {
      if (!(field.pattern instanceof RegExp)) new RegExp(field.pattern)
    } catch {
      fail('invalid-schema', `invalid pattern at "${path}"`, path)
    }
  }
  if (field.keyPattern !== undefined) {
    try {
      if (!(field.keyPattern instanceof RegExp)) new RegExp(field.keyPattern)
    } catch {
      fail('invalid-schema', `invalid keyPattern at "${path}"`, path)
    }
  }
  if (field.type === 'array') {
    if (!isPlainObject(field.items)) fail('invalid-schema', `array items missing at "${path}"`, path)
    validateFieldDefinition(field.items, `${path}[]`, depth + 1)
  }
  if (field.type === 'object') {
    if (!isPlainObject(field.fields)) fail('invalid-schema', `object fields missing at "${path}"`, path)
    for (const [key, child] of Object.entries(field.fields)) {
      if (!FIELD_NAME_PATTERN.test(key)) fail('invalid-schema', `invalid field name at "${path}.${key}"`, path)
      validateFieldDefinition(child, `${path}.${key}`, depth + 1)
    }
  }
  if (field.type === 'record') {
    if (!isPlainObject(field.values)) fail('invalid-schema', `record values missing at "${path}"`, path)
    validateFieldDefinition(field.values, `${path}.*`, depth + 1)
  }
  if (Object.prototype.hasOwnProperty.call(field, 'default')) {
    try {
      validateField(field, field.default, path, { sensitive: null, allowSensitivePlaintext: true, featureId: undefined })
    } catch {
      fail('invalid-schema', `invalid default at "${path}"`, path)
    }
  }
}

/** 校验字段表（供 config-store 注册/扩展 schema 时使用）。 */
export function validateSchemaFields(fields) {
  if (!isPlainObject(fields)) fail('invalid-schema', 'schema fields must be an object')
  for (const [key, field] of Object.entries(fields)) {
    if (!FIELD_NAME_PATTERN.test(key)) fail('invalid-schema', `invalid field name "${key}"`, key)
    validateFieldDefinition(field, key)
  }
  return fields
}
