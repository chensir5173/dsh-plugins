// dsh-ai-quota-guard: 月度预算与动态预留纯函数（无 I/O、无宿主依赖）。
//
// 金额契约：
// - 所有金额均为整数“分”（最小货币单位），拒绝浮点、字符串或非安全整数。
// - 月预算（默认 5000 元）只是配置初始值，绝不当作实有余额；余额只取快照的 balanceCents。
// - 个人限额启用时：有效剩余 = min(账户余额, 个人上限 − 账户本月累计)，不截零。
// - 安全线 = 未来工作日数（北京时间，含节假日与调休，不含今天）× 每日保底
//           + 今天工作时 max(0, 每日保底 − 今日指定模型合计消费)，否则今日份额为 0。
// - 自由额 = 有效剩余 − 安全线（不截零）；缺口 = max(0, −自由额)。
// - 风险：自由额 > 缓冲 为绿；0 < 自由额 ≤ 缓冲 为黄；自由额 ≤ 0 为红。
//   今日消费不完整/冲突、快照过期或未来时间、年历未校准、缺少同步时间时绝不亮绿（绿降为黄）。
// - 仅同账期、币种、时点的指定模型“当日”消费可去重合计：带 id 的行按 id 去重（同 id 内容不一致为冲突），
//   无 id 的行按完整内容去重（不同金额为不同消费行，照常合计）；其他行忽略或使今日消费变为不明。
//   今日消费不明时按消费为 0 留足今日份额，并标记不完整且不亮绿；不使用分项或本地用量推算余额。

import {
  addDays,
  createWorkdayCalendar,
  isValidDateKey,
  parseIsoInstant,
  toBeijingDateKey,
} from './calendar.js'

export const DEFAULT_CURRENCY = 'CNY'
export const DEFAULT_MONTHLY_BUDGET_CENTS = 500000 // 5000 元，仅配置初始值
export const DEFAULT_DAILY_FLOOR_CENTS = 2000 // 每日保底 20 元
export const DEFAULT_YELLOW_BUFFER_CENTS = 10000 // 黄色缓冲 100 元
export const DEFAULT_STALE_AFTER_MS = 15 * 60 * 1000 // 快照默认 15 分钟过期

export const QUOTA_DEFAULTS = Object.freeze({
  monthlyBudgetCents: DEFAULT_MONTHLY_BUDGET_CENTS,
  dailyFloorCents: DEFAULT_DAILY_FLOOR_CENTS,
  yellowBufferCents: DEFAULT_YELLOW_BUFFER_CENTS,
  personalLimit: Object.freeze({ enabled: false, limitCents: 0 }),
  currency: DEFAULT_CURRENCY,
  staleAfterMs: DEFAULT_STALE_AFTER_MS,
})

// 结果 issues 中的机器可读原因码（下游可据此展示说明或阻止绿色状态）。
export const ISSUE = Object.freeze({
  SNAPSHOT_MISSING: 'SNAPSHOT_MISSING',
  BALANCE_MISSING: 'BALANCE_MISSING',
  CURRENCY_MISSING: 'CURRENCY_MISSING',
  CURRENCY_MISMATCH: 'CURRENCY_MISMATCH',
  PERIOD_MISSING: 'PERIOD_MISSING',
  PERIOD_INVALID: 'PERIOD_INVALID',
  PERIOD_MISMATCH: 'PERIOD_MISMATCH',
  MONTH_SPEND_MISSING: 'MONTH_SPEND_MISSING',
  TODAY_SPEND_MISSING: 'TODAY_SPEND_MISSING',
  TODAY_SPEND_MISMATCH: 'TODAY_SPEND_MISMATCH',
  TODAY_SPEND_FUTURE: 'TODAY_SPEND_FUTURE',
  TODAY_SPEND_CONFLICT: 'TODAY_SPEND_CONFLICT',
  ASOF_MISSING: 'ASOF_MISSING',
  ASOF_INVALID: 'ASOF_INVALID',
  ASOF_FUTURE: 'ASOF_FUTURE',
  SNAPSHOT_STALE: 'SNAPSHOT_STALE',
  CALENDAR_UNCALIBRATED: 'CALENDAR_UNCALIBRATED',
})

/**
 * 判断值是否为普通对象（非 null、非数组）。
 * @param {unknown} value 待检查值
 * @returns {boolean} 是普通对象时为 true
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 校验一个金额/数量为安全整数（可带正负），否则抛出异常。
 * @param {unknown} value 待校验值，如 26000 或 -1500
 * @param {string} name 字段名（用于错误信息），如 'snapshot.balanceCents'
 * @returns {number} 原值
 * @throws {TypeError} 不是数字时
 * @throws {RangeError} 非整数、NaN、Infinity 或超出安全整数范围时
 */
function requireSafeInt(value, name) {
  if (typeof value !== 'number') throw new TypeError(`${name} must be a number of minor units`)
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} must be a safe integer number of minor units`)
  return value
}

/**
 * 校验一个金额/数量为非负安全整数（分），否则抛出异常。
 * @param {unknown} value 待校验值，如 2000
 * @param {string} name 字段名（用于错误信息），如 'config.dailyFloorCents'
 * @returns {number} 原值
 * @throws {TypeError} 不是数字时
 * @throws {RangeError} 非整数或小于 0 时
 */
function requireNonNegativeInt(value, name) {
  if (typeof value !== 'number') throw new TypeError(`${name} must be a number of minor units`)
  if (!Number.isSafeInteger(value)) throw new RangeError(`${name} must be a safe integer number of minor units`)
  if (value < 0) throw new RangeError(`${name} must be >= 0`)
  return value
}

/**
 * 安全整数加法，超出范围时抛出异常而非静默丢精度。
 * @param {number} a 加数，如 18000
 * @param {number} b 加数，如 500
 * @param {string} label 结果含义（用于错误信息），如 'safety line'
 * @returns {number} 和，如 18500
 */
function addSafeInts(a, b, label) {
  const sum = a + b
  if (!Number.isSafeInteger(sum)) throw new RangeError(`${label} exceeds the safe integer range`)
  return sum
}

/**
 * 安全整数减法，超出范围时抛出异常而非静默丢精度。
 * @param {number} a 被减数，如 19000
 * @param {number} b 减数，如 18500
 * @param {string} label 结果含义（用于错误信息），如 'free amount'
 * @returns {number} 差，如 500
 */
function subtractSafeInts(a, b, label) {
  const diff = a - b
  if (!Number.isSafeInteger(diff)) throw new RangeError(`${label} exceeds the safe integer range`)
  return diff
}

/**
 * 安全整数乘法，超出范围时抛出异常而非静默丢精度。
 * @param {number} a 因数，如 9
 * @param {number} b 因数，如 2000
 * @param {string} label 结果含义（用于错误信息），如 'future reserve'
 * @returns {number} 积，如 18000
 */
function multiplySafeInts(a, b, label) {
  const product = a * b
  if (!Number.isSafeInteger(product)) throw new RangeError(`${label} exceeds the safe integer range`)
  return product
}

/**
 * 把 now 参数解析为毫秒时间戳，拒绝无效输入。
 * 字符串必须是带 `Z` 或 `±HH:MM` 偏移且日期时间真实存在的 ISO 8601 时刻；
 * 纯日期键、无偏移时刻、空格分隔或不存在日期一律抛 RangeError，绝不按宿主本地时区猜测。
 * @param {Date | number | string} value 时刻（Date、毫秒或严格 ISO 时刻字符串），如 '2026-03-18T04:00:00.000Z'
 * @returns {number} 毫秒时间戳
 * @throws {TypeError} 类型不支持时
 * @throws {RangeError} 字符串不是合法带偏移 ISO 时刻、日期无效或为 NaN/Infinity 时
 */
function parseNow(value) {
  let ms
  if (value instanceof Date) ms = value.getTime()
  else if (typeof value === 'number') ms = value
  else if (typeof value === 'string') ms = parseIsoInstant(value)
  else throw new TypeError('now must be a Date, epoch milliseconds, or an ISO instant string with Z or ±HH:MM offset')
  if (!Number.isFinite(ms)) throw new RangeError('now must be a valid date/time')
  return ms
}

/**
 * 尝试把快照/行的同步时间解析为毫秒；字符串必须是带显式偏移的合法 ISO 时刻，
 * 无法解析（含纯日期键、无偏移时刻、不存在日期）返回 null（软降级为 ASOF_INVALID/不一致，而不是抛出）。
 * @param {unknown} value 原始同步时间，如 '2026-03-18T04:00:00.000Z'
 * @returns {number | null} 毫秒时间戳或 null
 */
function tryParseInstant(value) {
  let ms
  if (value instanceof Date) ms = value.getTime()
  else if (typeof value === 'number') ms = value
  else if (typeof value === 'string') {
    try {
      ms = parseIsoInstant(value)
    } catch {
      return null
    }
  }
  else return null
  return Number.isFinite(ms) ? ms : null
}

/**
 * 校验并规范化配置（金额单位均为整数分，缺省值见 QUOTA_DEFAULTS）。
 * @param {unknown} raw 原始配置，如 { dailyFloorCents: 2000, personalLimit: { enabled: false } }
 * @returns {{ monthlyBudgetCents: number, dailyFloorCents: number, yellowBufferCents: number, currency: string, staleAfterMs: number, personalLimit: { enabled: boolean, limitCents: number } }} 规范化配置
 */
function normalizeConfig(raw) {
  const config = raw === undefined ? {} : raw
  if (!isPlainObject(config)) throw new TypeError('config must be a plain object')

  const monthlyBudgetCents = config.monthlyBudgetCents === undefined
    ? DEFAULT_MONTHLY_BUDGET_CENTS
    : requireNonNegativeInt(config.monthlyBudgetCents, 'config.monthlyBudgetCents')
  const dailyFloorCents = config.dailyFloorCents === undefined
    ? DEFAULT_DAILY_FLOOR_CENTS
    : requireNonNegativeInt(config.dailyFloorCents, 'config.dailyFloorCents')
  const yellowBufferCents = config.yellowBufferCents === undefined
    ? DEFAULT_YELLOW_BUFFER_CENTS
    : requireNonNegativeInt(config.yellowBufferCents, 'config.yellowBufferCents')

  const currency = config.currency === undefined ? DEFAULT_CURRENCY : config.currency
  if (typeof currency !== 'string' || currency.length === 0) {
    throw new TypeError('config.currency must be a non-empty string')
  }

  const staleAfterMs = config.staleAfterMs === undefined
    ? DEFAULT_STALE_AFTER_MS
    : requireNonNegativeInt(config.staleAfterMs, 'config.staleAfterMs')

  let personalLimit = { enabled: false, limitCents: 0 }
  if (config.personalLimit !== undefined) {
    const rawLimit = config.personalLimit
    if (!isPlainObject(rawLimit)) throw new TypeError('config.personalLimit must be a plain object')
    const enabled = rawLimit.enabled === undefined ? false : rawLimit.enabled
    if (typeof enabled !== 'boolean') throw new TypeError('config.personalLimit.enabled must be a boolean')
    let limitCents = 0
    if (rawLimit.limitCents === undefined || rawLimit.limitCents === null) {
      if (enabled) throw new TypeError('config.personalLimit.limitCents is required when enabled')
    } else {
      limitCents = requireNonNegativeInt(rawLimit.limitCents, 'config.personalLimit.limitCents')
    }
    personalLimit = { enabled, limitCents }
  }

  return { monthlyBudgetCents, dailyFloorCents, yellowBufferCents, currency, staleAfterMs, personalLimit }
}

/**
 * 校验指定模型列表为去重集合。
 * @param {unknown} raw 原始模型列表，如 ['model-alpha', 'model-beta']
 * @returns {Set<string>} 模型 id 集合
 * @throws {TypeError} 不是数组或条目不是非空字符串时
 */
function normalizeModels(raw) {
  if (raw === undefined) return new Set()
  if (!Array.isArray(raw)) throw new TypeError('models must be an array of model ids')
  const result = new Set()
  for (const modelId of raw) {
    if (typeof modelId !== 'string' || modelId.length === 0) {
      throw new TypeError('models entries must be non-empty strings')
    }
    result.add(modelId)
  }
  return result
}

/**
 * 把 calendar 入参规范为工作日解析器；null/undefined 表示没有任何年度日历（回退周一至五）。
 * @param {unknown} value 解析器（含 resolve 方法）或 createWorkdayCalendar 的配置对象
 * @returns {{ resolve: (dateKey: string) => { date: string, working: boolean, calibrated: boolean, source: string } }} 工作日解析器
 */
function normalizeCalendarOption(value) {
  if (value === undefined || value === null) return createWorkdayCalendar()
  if (typeof value === 'object' && typeof value.resolve === 'function') return value
  return createWorkdayCalendar(value)
}

/**
 * 评估今日指定模型消费明细：只合计与快照同币种、同账期、同时点的指定模型当日行。
 * 带 id 的行按 id 去重，同 id 内容不一致为冲突；无 id 的行按完整内容去重，内容不同的多笔消费照常合计。
 * 出现冲突、元数据不一致或未来读数时，整日消费视为不明。
 *
 * @param {unknown[]} rows 今日消费行数组，如 [{ modelId: 'model-alpha', date: '2026-03-18', amountCents: 800 }]
 * @param {{ todayKey: string, snapCurrency: string, snapPeriod: string, snapAsOfMs: number | null, modelSet: Set<string>, addIssue: (code: string) => void }} ctx 校验上下文
 * @returns {{ known: boolean, totalCents: number | null }} known 为今日抵扣是否可信；不可信时 totalCents 为 null
 */
function evaluateTodaySpend(rows, ctx) {
  let sum = 0
  let inconsistent = false
  const seen = new Map()

  for (const row of rows) {
    if (!isPlainObject(row)) throw new TypeError('todaySpend rows must be plain objects')
    const modelId = row.modelId
    if (typeof modelId !== 'string' || modelId.length === 0) {
      throw new TypeError('todaySpend row.modelId must be a non-empty string')
    }
    // 未指定的模型不参与抵扣，其行内容好坏与本项无关，直接忽略。
    if (!ctx.modelSet.has(modelId)) continue

    const date = row.date
    if (typeof date !== 'string') throw new TypeError('todaySpend row.date must be a date string')
    if (!isValidDateKey(date)) throw new RangeError(`Invalid date in todaySpend row: ${date}`)
    const amountCents = requireNonNegativeInt(row.amountCents, 'todaySpend row.amountCents')

    // 行内币种/账期/时点可省略（继承快照），显式给出时类型必须正确，值必须与快照一致。
    let rowCurrency = ctx.snapCurrency
    if (row.currency !== undefined) {
      if (typeof row.currency !== 'string') throw new TypeError('todaySpend row.currency must be a string')
      rowCurrency = row.currency
    }
    let rowPeriod = ctx.snapPeriod
    if (row.period !== undefined) {
      if (typeof row.period !== 'string') throw new TypeError('todaySpend row.period must be a string')
      rowPeriod = row.period
    }
    let rowAsOfMs = ctx.snapAsOfMs
    if (row.asOf !== undefined) rowAsOfMs = tryParseInstant(row.asOf)

    if (row.id !== undefined && row.id !== null && typeof row.id !== 'string') {
      throw new TypeError('todaySpend row.id must be a string when present')
    }

    // 未来读数（指定模型的日期晚于今天）不可采信，并令今日抵扣不明。
    if (date > ctx.todayKey) {
      ctx.addIssue(ISSUE.TODAY_SPEND_FUTURE)
      inconsistent = true
      continue
    }
    // 过去日期的行与今日抵扣无关。
    if (date !== ctx.todayKey) continue

    const contextMatches = rowCurrency === ctx.snapCurrency
      && rowPeriod === ctx.snapPeriod
      && rowAsOfMs !== null
      && ctx.snapAsOfMs !== null
      && rowAsOfMs === ctx.snapAsOfMs
    if (!contextMatches) {
      ctx.addIssue(ISSUE.TODAY_SPEND_MISMATCH)
      inconsistent = true
      continue
    }

    // 行签名：用于识别重复行与同 id 冲突行。
    const hasId = typeof row.id === 'string' && row.id.length > 0
    const signature = JSON.stringify([modelId, date, amountCents, rowCurrency, rowPeriod, rowAsOfMs])
    if (hasId) {
      // 有非空 id：同 id 同内容只计一次；同 id 不同内容说明数据冲突，整日抵扣不可信。
      const identity = `id:${row.id}`
      const prior = seen.get(identity)
      if (prior !== undefined) {
        if (prior !== signature) {
          ctx.addIssue(ISSUE.TODAY_SPEND_CONFLICT)
          inconsistent = true
        }
        continue
      }
      seen.set(identity, signature)
    } else {
      // 无 id：内容完全相同才是重复行；同模型同日的不同金额是不同消费记录，照常合计。
      const identity = `row:${signature}`
      if (seen.has(identity)) continue
      seen.set(identity, signature)
    }
    sum = addSafeInts(sum, amountCents, 'todaySpend total')
  }

  if (inconsistent) return { known: false, totalCents: null }
  return { known: true, totalCents: sum }
}

/**
 * 构造“未知/不可用”结果：不携带任何金额读数，避免旧账期或缺失数据被误当作余额。
 * @param {object} base 已计算的日历与上下文，如 { todayKey, todayMonth, todayWorking, calibrated, futureWorkingDates, futureWorkingDays, config, staleAfterMs, computedAt, issues }
 * @param {boolean} stale 是否已过期/无法证明新鲜
 * @returns {object} level 为 'unknown' 的结果对象
 */
function buildUnknownResult(base, stale) {
  return {
    level: 'unknown',
    usable: false,
    trustworthy: false,
    today: base.todayKey,
    period: base.todayMonth,
    todayWorking: base.todayWorking,
    todaySpendCents: null,
    todaySpendKnown: false,
    dailyFloorCents: base.config.dailyFloorCents,
    yellowBufferCents: base.config.yellowBufferCents,
    monthlyBudgetCents: base.config.monthlyBudgetCents,
    currency: base.config.currency,
    personalLimitApplied: base.config.personalLimit.enabled,
    personalLimitBinding: false,
    monthSpendCents: null,
    futureWorkingDays: base.futureWorkingDays,
    futureWorkingDates: [...base.futureWorkingDates],
    futureReserveCents: null,
    todayReserveCents: null,
    safetyLineCents: null,
    balanceCents: null,
    effectiveRemainingCents: null,
    freeCents: null,
    gapCents: null,
    complete: false,
    calibrated: base.calibrated,
    stale,
    snapshotAsOf: null,
    computedAt: base.computedAt,
    staleAfterMs: base.staleAfterMs,
    issues: base.issues,
  }
}

/**
 * 计算指定时刻的月度预算预留与风险等级（纯函数）。
 *
 * @param {object} input 计算入参
 * @param {Date | number | string} [input.now] 计算时刻（北京时间决定今日与账期）；省略时取当前时间
 * @param {object | null} [input.snapshot] 账户账单快照，如 { balanceCents: 26000, currency: 'CNY', period: '2026-03', asOf: '2026-03-18T04:00:00.000Z', monthSpendCents: 0, todaySpend: [...] }；缺失返回 unknown
 * @param {object} [input.config] 告警配置，如 { dailyFloorCents: 2000, yellowBufferCents: 10000, personalLimit: { enabled: false, limitCents: 0 } }；monthlyBudgetCents 仅回显
 * @param {string[]} [input.models] 共享当日预留的指定模型 id 列表，如 ['model-alpha', 'model-beta']
 * @param {object | null} [input.calendar] 工作日解析器，或 { calendars: [...], overrides: {...} }；缺失按周一至五并标未校准
 * @param {number} [input.staleAfterMs] 快照过期阈值（毫秒），默认取 config.staleAfterMs 或 15 分钟
 * @returns {object} 结果：
 *   - level: 'green' | 'yellow' | 'red' | 'unknown'
 *   - usable/trustworthy/complete/calibrated/stale: 数据可用性与质量标记
 *   - today/period/todayWorking/todaySpendCents/todaySpendKnown
 *   - futureWorkingDays/futureWorkingDates/futureReserveCents/todayReserveCents/safetyLineCents
 *   - balanceCents/effectiveRemainingCents/freeCents/gapCents/monthSpendCents（不可用时为 null）
 *   - personalLimitApplied/personalLimitBinding/dailyFloorCents/yellowBufferCents/monthlyBudgetCents/currency
 *   - snapshotAsOf/computedAt/staleAfterMs/issues
 * @throws {TypeError} 入参结构或类型错误时
 * @throws {RangeError} 金额非整数分/越界、日期非法、日历冲突或整数溢出时
 */
export function computeBudget(input) {
  if (!isPlainObject(input)) throw new TypeError('computeBudget input must be a plain object')

  const nowMs = parseNow(input.now === undefined ? new Date() : input.now)
  const todayKey = toBeijingDateKey(nowMs)
  const todayMonth = todayKey.slice(0, 7)
  const computedAt = new Date(nowMs).toISOString()

  const config = normalizeConfig(input.config)
  const modelSet = normalizeModels(input.models)
  const staleAfterMs = input.staleAfterMs === undefined
    ? config.staleAfterMs
    : requireNonNegativeInt(input.staleAfterMs, 'staleAfterMs')
  const resolver = normalizeCalendarOption(input.calendar)

  const issues = []
  /** 记录去重后的原因码。 */
  const addIssue = (code) => {
    if (!issues.includes(code)) issues.push(code)
  }

  // 1. 北京时间今天与本月剩余日期的日历评估；未来工作日数不含今天，只统计到本月最后一天。
  const todayInfo = resolver.resolve(todayKey)
  const todayWorking = todayInfo.working === true
  let calibrated = todayInfo.calibrated === true
  const futureWorkingDates = []
  let cursor = addDays(todayKey, 1)
  while (cursor.slice(0, 7) === todayMonth) {
    const info = resolver.resolve(cursor)
    if (info.calibrated !== true) calibrated = false
    if (info.working === true) futureWorkingDates.push(cursor)
    cursor = addDays(cursor, 1)
  }
  const futureWorkingDays = futureWorkingDates.length
  if (!calibrated) addIssue(ISSUE.CALENDAR_UNCALIBRATED)

  const base = {
    todayKey,
    todayMonth,
    todayWorking,
    calibrated,
    futureWorkingDates,
    futureWorkingDays,
    config,
    staleAfterMs,
    computedAt,
    issues,
  }

  // 2. 快照缺失或为 null：没有有效账单，只返回未知，不假设新月余额或沿用旧读数。
  const snapshot = input.snapshot
  if (snapshot === undefined || snapshot === null) {
    addIssue(ISSUE.SNAPSHOT_MISSING)
    return buildUnknownResult(base, true)
  }
  if (!isPlainObject(snapshot)) throw new TypeError('snapshot must be a plain object')

  let usable = true

  // 3. 币种必须存在且与配置期望币种一致。
  const snapCurrency = snapshot.currency
  if (snapCurrency === undefined || snapCurrency === null || snapCurrency === '') {
    addIssue(ISSUE.CURRENCY_MISSING)
    usable = false
  } else if (typeof snapCurrency !== 'string') {
    throw new TypeError('snapshot.currency must be a string')
  } else if (snapCurrency !== config.currency) {
    addIssue(ISSUE.CURRENCY_MISMATCH)
    usable = false
  }

  // 4. 账期必须为 YYYY-MM 且等于当前北京时间月份；跨月旧读数直接不可用。
  const snapPeriod = snapshot.period
  if (snapPeriod === undefined || snapPeriod === null) {
    addIssue(ISSUE.PERIOD_MISSING)
    usable = false
  } else if (typeof snapPeriod !== 'string') {
    throw new TypeError('snapshot.period must be a string')
  } else if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(snapPeriod)) {
    addIssue(ISSUE.PERIOD_INVALID)
    usable = false
  } else if (snapPeriod !== todayMonth) {
    addIssue(ISSUE.PERIOD_MISMATCH)
    usable = false
  }

  // 5. 账户余额是唯一余额来源；允许负余额并保留符号。
  const rawBalance = snapshot.balanceCents
  let balanceCents = null
  if (rawBalance === undefined || rawBalance === null) {
    addIssue(ISSUE.BALANCE_MISSING)
    usable = false
  } else {
    balanceCents = requireSafeInt(rawBalance, 'snapshot.balanceCents')
  }

  // 6. 账户本月累计：仅在启用个人限额时必须，缺失则无法求有效剩余；存在时始终校验类型。
  let monthSpendCents = null
  const rawMonthSpend = snapshot.monthSpendCents
  if (rawMonthSpend === undefined || rawMonthSpend === null) {
    if (config.personalLimit.enabled) {
      addIssue(ISSUE.MONTH_SPEND_MISSING)
      usable = false
    }
  } else {
    monthSpendCents = requireNonNegativeInt(rawMonthSpend, 'snapshot.monthSpendCents')
  }

  // 7. 同步时间：缺失、无法解析、晚于当前时刻或超过阈值都视为不新鲜（stale），绝不亮绿。
  let stale = false
  let snapshotAsOfMs = null
  const rawAsOf = snapshot.asOf
  if (rawAsOf === undefined || rawAsOf === null || rawAsOf === '') {
    addIssue(ISSUE.ASOF_MISSING)
    stale = true
  } else {
    snapshotAsOfMs = tryParseInstant(rawAsOf)
    if (snapshotAsOfMs === null) {
      addIssue(ISSUE.ASOF_INVALID)
      stale = true
    } else if (snapshotAsOfMs > nowMs) {
      addIssue(ISSUE.ASOF_FUTURE)
      stale = true
    } else if (nowMs - snapshotAsOfMs > staleAfterMs) {
      addIssue(ISSUE.SNAPSHOT_STALE)
      stale = true
    }
  }

  if (!usable) return buildUnknownResult(base, stale)

  // 8. 今日指定模型消费：缺失/不一致/冲突/未来读数时今日不明（complete=false），按留足处理。
  let todaySpendCents = null
  let todaySpendKnown = false
  let complete = false
  const rawTodaySpend = snapshot.todaySpend
  if (rawTodaySpend === undefined || rawTodaySpend === null) {
    addIssue(ISSUE.TODAY_SPEND_MISSING)
  } else if (!Array.isArray(rawTodaySpend)) {
    throw new TypeError('snapshot.todaySpend must be an array')
  } else {
    const evaluated = evaluateTodaySpend(rawTodaySpend, {
      todayKey,
      snapCurrency,
      snapPeriod,
      snapAsOfMs: snapshotAsOfMs,
      modelSet,
      addIssue,
    })
    if (evaluated.known) {
      todaySpendKnown = true
      todaySpendCents = evaluated.totalCents
      complete = true
    }
  }

  // 9. 有效剩余：个人限额启用时取 min(账户余额, 个人上限 − 账户本月累计)，不截零。
  let effectiveRemainingCents
  let personalLimitBinding = false
  if (config.personalLimit.enabled) {
    const personalRemaining = subtractSafeInts(
      config.personalLimit.limitCents,
      monthSpendCents,
      'personal limit remaining',
    )
    if (personalRemaining < balanceCents) {
      effectiveRemainingCents = personalRemaining
      personalLimitBinding = true
    } else {
      effectiveRemainingCents = balanceCents
    }
  } else {
    effectiveRemainingCents = balanceCents
  }

  // 10. 今日预留：工作日且今日消费已知时扣减未用份额；今日不明时留足全额；非工作日为 0。
  let todayReserveCents
  if (todayWorking) {
    if (todaySpendKnown) {
      todayReserveCents = todaySpendCents >= config.dailyFloorCents
        ? 0
        : config.dailyFloorCents - todaySpendCents
    } else {
      todayReserveCents = config.dailyFloorCents
    }
  } else {
    todayReserveCents = 0
  }

  const futureReserveCents = multiplySafeInts(futureWorkingDays, config.dailyFloorCents, 'future reserve')
  const safetyLineCents = addSafeInts(futureReserveCents, todayReserveCents, 'safety line')
  const freeCents = subtractSafeInts(effectiveRemainingCents, safetyLineCents, 'free amount')
  const gapCents = freeCents < 0 ? -freeCents : 0

  // 11. 阈值分级；数据质量不足时绿只降到黄，绝不把红改绿。
  let level
  if (freeCents > config.yellowBufferCents) level = 'green'
  else if (freeCents > 0) level = 'yellow'
  else level = 'red'
  const trustworthy = complete && calibrated && !stale
  if (level === 'green' && !trustworthy) level = 'yellow'

  return {
    level,
    usable: true,
    trustworthy,
    today: todayKey,
    period: todayMonth,
    todayWorking,
    todaySpendCents,
    todaySpendKnown,
    dailyFloorCents: config.dailyFloorCents,
    yellowBufferCents: config.yellowBufferCents,
    monthlyBudgetCents: config.monthlyBudgetCents,
    currency: config.currency,
    personalLimitApplied: config.personalLimit.enabled,
    personalLimitBinding,
    monthSpendCents,
    futureWorkingDays,
    futureWorkingDates,
    futureReserveCents,
    todayReserveCents,
    safetyLineCents,
    balanceCents,
    effectiveRemainingCents,
    freeCents,
    gapCents,
    complete,
    calibrated,
    stale,
    snapshotAsOf: snapshotAsOfMs === null ? null : new Date(snapshotAsOfMs).toISOString(),
    computedAt,
    staleAfterMs,
    issues,
  }
}
