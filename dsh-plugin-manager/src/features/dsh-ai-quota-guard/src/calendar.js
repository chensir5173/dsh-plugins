// dsh-ai-quota-guard: 北京时间的年度工作日日历（纯函数，无 I/O、无外部依赖）。
//
// 约定：
// - 所有日期为北京民用日期键 `YYYY-MM-DD`；时间戳统一按固定 UTC+8 换算，不受宿主时区影响。
// - 时刻字符串必须显式携带 `Z` 或 `±HH:MM` 偏移（合法 ISO 8601），绝不按宿主本地时区解析；
//   纯日期键 `YYYY-MM-DD` 只作为日历日期被日历函数接受。
// - 年度日历 `{ year, holidays: [...], workdays: [...] }` 声明该年的大陆节假日与调休上班日；
//   该年其余日期按周一至五上班、周六周日休息。
// - 手动修正 `overrides`（`{ 'YYYY-MM-DD': true | false }`）优先级最高：true 为上班，false 为休息。
// - 缺失某年的年度日历时退回周一至五，并把该日标为 `calibrated: false`（未校准）。

export const BEIJING_UTC_OFFSET_MINUTES = 480
export const CALENDAR_SCHEMA_VERSION = 1

const MS_PER_MINUTE = 60_000
const MS_PER_DAY = 86_400_000
const DATE_KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const MIN_YEAR = 1970
const MAX_YEAR = 9999
const INSTANT_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/

/**
 * 判断值是否为普通对象（非 null、非数组）。
 * @param {unknown} value 待检查值
 * @returns {boolean} 是普通对象时为 true
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 判断年月日是否为真实存在的民用日期（年份限定 1970–9999）。
 * @param {number} year 四位年份，如 2026
 * @param {number} month 月份 1–12
 * @param {number} day 日 1–31
 * @returns {boolean} 年月日真实存在时为 true
 */
function isValidCivilDate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1) return false
  const probe = new Date(Date.UTC(year, month - 1, day))
  return probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day
}

/**
 * 把年月日格式化为 `YYYY-MM-DD` 日期键。
 * @param {number} year 年份，如 2026
 * @param {number} month 月份 1–12
 * @param {number} day 日 1–31
 * @returns {string} 日期键，如 '2026-03-18'
 */
function formatDateKey(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/**
 * 判断字符串是否为合法的北京民用日期键 `YYYY-MM-DD`。
 * @param {unknown} value 待检查值，如 '2026-03-18'
 * @returns {boolean} 合法日期键时为 true；'2026-02-30' 等不存在的日期为 false
 */
export function isValidDateKey(value) {
  if (typeof value !== 'string') return false
  const match = DATE_KEY_RE.exec(value)
  if (match === null) return false
  return isValidCivilDate(Number(match[1]), Number(match[2]), Number(match[3]))
}

/**
 * 严格解析带显式时区的 ISO 8601 时刻字符串为毫秒时间戳（不依赖宿主本地时区）。
 * 仅接受 `YYYY-MM-DDTHH:mm:ss(.sss)?(Z|±HH:MM)`：必须带 `Z` 或 `±HH:MM` 偏移，
 * 不接受纯日期键、空格分隔、无偏移或超过毫秒的小数秒；日期、时间与偏移必须真实有效。
 * @param {unknown} value ISO 8601 时刻字符串，如 '2026-03-31T16:30:00Z'
 * @returns {number} 毫秒时间戳，如 1774974600000
 * @throws {TypeError} 不是字符串时
 * @throws {RangeError} 格式错误、缺少偏移、日期/时间/偏移非法时
 */
export function parseIsoInstant(value) {
  if (typeof value !== 'string') {
    throw new TypeError('ISO instant must be a string with an explicit Z or ±HH:MM offset')
  }
  const match = INSTANT_RE.exec(value)
  if (match === null) {
    throw new RangeError('Invalid ISO instant: expected YYYY-MM-DDTHH:mm:ss(.sss) with Z or ±HH:MM offset')
  }
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (!isValidCivilDate(year, month, day)) {
    throw new RangeError(`Invalid calendar date in ISO instant: ${value}`)
  }
  if (hour > 23 || minute > 59 || second > 59) {
    throw new RangeError(`Invalid time in ISO instant: ${value}`)
  }
  let offsetMinutes = 0
  const zone = match[8]
  if (zone !== 'Z') {
    const sign = zone[0] === '+' ? 1 : -1
    const offsetHours = Number(zone.slice(1, 3))
    const offsetRemainder = Number(zone.slice(4, 6))
    if (offsetHours > 23 || offsetRemainder > 59) {
      throw new RangeError(`Invalid offset in ISO instant: ${value}`)
    }
    offsetMinutes = sign * (offsetHours * 60 + offsetRemainder)
  }
  const milliseconds = match[7] === undefined ? 0 : Number(match[7].padEnd(3, '0'))
  const ms = Date.UTC(year, month - 1, day, hour, minute, second, milliseconds)
    - offsetMinutes * MS_PER_MINUTE
  if (!Number.isFinite(ms)) throw new RangeError(`Out-of-range ISO instant: ${value}`)
  return ms
}

/**
 * 校验并拆分日期键为年月日。
 * @param {unknown} dateKey 日期键，如 '2026-03-18'
 * @returns {{ year: number, month: number, day: number }} 拆分结果，如 { year: 2026, month: 3, day: 18 }
 * @throws {TypeError} 传入值不是字符串时
 * @throws {RangeError} 日期键格式错误或日期不存在时
 */
function parseDateKey(dateKey) {
  if (typeof dateKey !== 'string') throw new TypeError('dateKey must be a string')
  if (!isValidDateKey(dateKey)) throw new RangeError(`Invalid date key: ${dateKey}`)
  return {
    year: Number(dateKey.slice(0, 4)),
    month: Number(dateKey.slice(5, 7)),
    day: Number(dateKey.slice(8, 10)),
  }
}

/**
 * 把 Date、毫秒时间戳或带时区的日期字符串换算为北京时间的年月日。
 * 纯日期键 `YYYY-MM-DD` 视为北京民用日期，直接拆分返回。
 * 时刻字符串必须是带 `Z` 或 `±HH:MM` 偏移且日期时间真实存在的 ISO 8601 时刻；无偏移或非法日期一律抛 RangeError。
 * @param {Date | number | string} [value=new Date()] 时刻，如 new Date('2026-03-31T16:30:00Z')
 * @returns {{ year: number, month: number, day: number }} 北京时间年月日，如 { year: 2026, month: 4, day: 1 }
 * @throws {TypeError} 传入值类型不支持时
 * @throws {RangeError} 时刻无效或超出支持年份范围时
 */
export function toBeijingParts(value = new Date()) {
  let ms
  if (value instanceof Date) {
    ms = value.getTime()
  } else if (typeof value === 'number') {
    ms = value
  } else if (typeof value === 'string') {
    if (DATE_KEY_RE.test(value)) {
      const { year, month, day } = parseDateKey(value)
      return { year, month, day }
    }
    ms = parseIsoInstant(value)
  } else {
    throw new TypeError('value must be a Date, epoch milliseconds, or a date string')
  }
  if (!Number.isFinite(ms)) throw new RangeError('Invalid date value')
  // 北京时间为固定 UTC+8，无夏令时：把时刻平移到 UTC 后读取 UTC 字段即可。
  const shifted = new Date(ms + BEIJING_UTC_OFFSET_MINUTES * MS_PER_MINUTE)
  const year = shifted.getUTCFullYear()
  if (year < MIN_YEAR || year > MAX_YEAR) throw new RangeError('Date is outside the supported year range')
  return { year, month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() }
}

/**
 * 把 Date、毫秒时间戳或日期字符串换算为北京民用日期键 `YYYY-MM-DD`。
 * 时刻字符串必须是带 `Z` 或 `±HH:MM` 偏移且日期时间真实存在的 ISO 8601 时刻（同上）。
 * @param {Date | number | string} [value=new Date()] 时刻，如 '2026-03-18T16:00:00Z'
 * @returns {string} 北京日期键，如 '2026-03-19'
 * @throws {TypeError} 传入值类型不支持时
 * @throws {RangeError} 时刻无效或日期键不存在时
 */
export function toBeijingDateKey(value = new Date()) {
  if (typeof value === 'string' && DATE_KEY_RE.test(value)) {
    if (!isValidDateKey(value)) throw new RangeError(`Invalid date key: ${value}`)
    return value
  }
  const { year, month, day } = toBeijingParts(value)
  return formatDateKey(year, month, day)
}

/**
 * 返回日期键对应的 ISO 星期编号（周一 1 至周日 7）。
 * @param {string} dateKey 日期键，如 '2026-03-22'
 * @returns {number} 星期编号，如周日返回 7
 */
export function dayOfWeek(dateKey) {
  const { year, month, day } = parseDateKey(dateKey)
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return dow === 0 ? 7 : dow
}

/**
 * 在民用日期上加减天数，使用 UTC 计算以避免本地夏令时干扰。
 * @param {string} dateKey 起始日期键，如 '2026-03-31'
 * @param {number} deltaDays 偏移天数（整数），如 1
 * @returns {string} 结果日期键，如 '2026-04-01'
 * @throws {TypeError} deltaDays 不是数字时
 * @throws {RangeError} 起始日期或结果日期越界、deltaDays 非整数时
 */
export function addDays(dateKey, deltaDays) {
  const { year, month, day } = parseDateKey(dateKey)
  if (typeof deltaDays !== 'number') throw new TypeError('deltaDays must be a number')
  if (!Number.isSafeInteger(deltaDays)) throw new RangeError('deltaDays must be a safe integer')
  const shifted = new Date(Date.UTC(year, month - 1, day) + deltaDays * MS_PER_DAY)
  if (!Number.isFinite(shifted.getTime())) throw new RangeError('Result date is out of range')
  const resultYear = shifted.getUTCFullYear()
  if (resultYear < MIN_YEAR || resultYear > MAX_YEAR) {
    throw new RangeError('Result date is outside the supported year range')
  }
  return formatDateKey(resultYear, shifted.getUTCMonth() + 1, shifted.getUTCDate())
}

/**
 * 校验并排序年度日历中的日期列表。
 * @param {unknown} list 原始列表，如 ['2026-01-02', '2026-01-01'] 或 undefined
 * @param {string} label 字段名（用于错误信息），如 'holidays'
 * @param {number} year 所属年份，如 2026
 * @returns {string[]} 排序后的日期键新数组
 */
function normalizeDayList(list, label, year) {
  if (list === undefined) return []
  if (!Array.isArray(list)) throw new TypeError(`Calendar ${label} must be an array`)
  const seen = new Set()
  const result = []
  for (const entry of list) {
    if (typeof entry !== 'string') throw new TypeError(`Calendar ${label} entries must be date strings`)
    if (!isValidDateKey(entry)) throw new RangeError(`Invalid date in calendar ${label}: ${entry}`)
    if (Number(entry.slice(0, 4)) !== year) {
      throw new RangeError(`Calendar ${label} date ${entry} does not belong to year ${year}`)
    }
    if (seen.has(entry)) throw new RangeError(`Duplicate date in calendar ${label}: ${entry}`)
    seen.add(entry)
    result.push(entry)
  }
  result.sort()
  return result
}

/**
 * 校验年度日历并返回规范化副本（日期排序、去重检查、节假日与调休冲突检查）。
 * @param {unknown} raw 原始年度日历，如 { year: 2026, holidays: ['2026-01-01'], workdays: ['2026-01-04'] }
 * @returns {{ year: number, holidays: string[], workdays: string[] }} 规范化结果
 * @throws {TypeError} 结构或条目类型错误时
 * @throws {RangeError} 年份越界、日期非法/跨年/重复，或同一日期既放假又调休时
 */
export function normalizeYearCalendar(raw) {
  if (!isPlainObject(raw)) throw new TypeError('Calendar entry must be a plain object')
  const year = raw.year
  if (typeof year !== 'number') throw new TypeError('Calendar year must be a number')
  if (!Number.isInteger(year) || year < MIN_YEAR || year > MAX_YEAR) {
    throw new RangeError(`Calendar year must be an integer between ${MIN_YEAR} and ${MAX_YEAR}`)
  }
  const holidays = normalizeDayList(raw.holidays, 'holidays', year)
  const workdays = normalizeDayList(raw.workdays, 'workdays', year)
  const holidaySet = new Set(holidays)
  for (const date of workdays) {
    if (holidaySet.has(date)) throw new RangeError(`Date ${date} cannot be both holiday and workday`)
  }
  return { year, holidays, workdays }
}

/**
 * 构建工作日解析器：手动修正优先于年度日历（节假日与调休），无年历时退回周一至五并标记未校准。
 * @param {object} [options] 配置对象，如 { calendars: [{ year: 2026, holidays: [], workdays: ['2026-01-04'] }], overrides: { '2026-01-01': true } }
 *   - calendars: 年度日历数组（也接受单个年度日历对象作为整体入参）
 *   - overrides: 手动修正普通对象或 Map，值为 true（上班）/ false（休息）
 * @returns {{ resolve: (dateKey: string) => { date: string, working: boolean, calibrated: boolean, source: 'manual' | 'calendar' | 'fallback' }, isWorkingDay: (dateKey: string) => boolean, hasYearCalendar: (year: number) => boolean }} 解析器
 * @throws {TypeError} 配置结构或类型错误时
 * @throws {RangeError} 日历或修正中的日期非法、重复、冲突时
 */
export function createWorkdayCalendar(options = {}) {
  if (!isPlainObject(options)) throw new TypeError('createWorkdayCalendar options must be a plain object')
  let calendarInput
  let overridesInput
  if (!('calendars' in options) && !('overrides' in options) && 'year' in options) {
    // 允许直接把单个年度日历当作 options 传入。
    calendarInput = [options]
    overridesInput = undefined
  } else {
    calendarInput = options.calendars === undefined ? [] : options.calendars
    overridesInput = options.overrides
  }
  if (!Array.isArray(calendarInput)) {
    if (isPlainObject(calendarInput)) calendarInput = [calendarInput]
    else throw new TypeError('calendars must be an array or a single calendar object')
  }

  const compiled = new Map()
  for (const raw of calendarInput) {
    const normalized = normalizeYearCalendar(raw)
    if (compiled.has(normalized.year)) throw new RangeError(`Duplicate calendar year: ${normalized.year}`)
    compiled.set(normalized.year, {
      holidaySet: new Set(normalized.holidays),
      workdaySet: new Set(normalized.workdays),
    })
  }

  let overrides
  if (overridesInput === undefined) overrides = new Map()
  else if (overridesInput instanceof Map) overrides = new Map(overridesInput)
  else if (isPlainObject(overridesInput)) overrides = new Map(Object.entries(overridesInput))
  else throw new TypeError('overrides must be a plain object or Map')
  for (const [dateKey, working] of overrides) {
    if (!isValidDateKey(dateKey)) throw new RangeError(`Invalid override date: ${String(dateKey)}`)
    if (typeof working !== 'boolean') throw new TypeError(`Override for ${dateKey} must be boolean`)
  }

  /**
   * 解析某个北京日期的上班状态与校准来源。
   * @param {string} dateKey 日期键，如 '2026-01-04'
   * @returns {{ date: string, working: boolean, calibrated: boolean, source: 'manual' | 'calendar' | 'fallback' }} 解析结果
   */
  function resolve(dateKey) {
    parseDateKey(dateKey)
    if (overrides.has(dateKey)) {
      return Object.freeze({ date: dateKey, working: overrides.get(dateKey), calibrated: true, source: 'manual' })
    }
    const yearCalendar = compiled.get(Number(dateKey.slice(0, 4)))
    if (yearCalendar !== undefined) {
      let working
      if (yearCalendar.holidaySet.has(dateKey)) working = false
      else if (yearCalendar.workdaySet.has(dateKey)) working = true
      else working = dayOfWeek(dateKey) <= 5
      return Object.freeze({ date: dateKey, working, calibrated: true, source: 'calendar' })
    }
    return Object.freeze({ date: dateKey, working: dayOfWeek(dateKey) <= 5, calibrated: false, source: 'fallback' })
  }

  /**
   * 判断某日是否为工作日。
   * @param {string} dateKey 日期键，如 '2026-01-04'
   * @returns {boolean} 工作日为 true
   */
  function isWorkingDay(dateKey) {
    return resolve(dateKey).working
  }

  /**
   * 判断是否已声明某年的年度日历。
   * @param {number} year 年份，如 2026
   * @returns {boolean} 已有该年日历时为 true
   */
  function hasYearCalendar(year) {
    if (typeof year !== 'number' || !Number.isInteger(year)) throw new TypeError('year must be an integer')
    return compiled.has(year)
  }

  return Object.freeze({ resolve, isWorkingDay, hasYearCalendar })
}
