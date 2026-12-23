// dsh-ai-quota-guard：北京时间与年度工作日日历纯函数测试。
// 仅使用虚构日期，不读取真实环境、网络或凭据。
// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/calendar.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  BEIJING_UTC_OFFSET_MINUTES,
  addDays,
  createWorkdayCalendar,
  dayOfWeek,
  isValidDateKey,
  normalizeYearCalendar,
  parseIsoInstant,
  toBeijingDateKey,
  toBeijingParts,
} from '../src/calendar.js'

test('北京时间固定为 UTC+8，跨日以北京时间零点为界', () => {
  assert.equal(BEIJING_UTC_OFFSET_MINUTES, 480)

  // UTC 15:59:59.999 仍是北京 23:59:59.999；UTC 16:00 即北京次日零点。
  assert.equal(toBeijingDateKey('2026-03-18T15:59:59.999Z'), '2026-03-18')
  assert.equal(toBeijingDateKey('2026-03-18T16:00:00.000Z'), '2026-03-19')
  assert.equal(toBeijingDateKey('2026-12-31T16:00:00.000Z'), '2027-01-01')
  assert.equal(toBeijingDateKey('2026-01-01T00:30:00+08:00'), '2026-01-01')

  assert.deepEqual(toBeijingParts(new Date('2026-03-31T16:30:00Z')), { year: 2026, month: 4, day: 1 })
  assert.deepEqual(toBeijingParts(Date.UTC(2026, 2, 18, 4, 0, 0)), { year: 2026, month: 3, day: 18 })

  // 纯日期字符串视为北京民用日期，原样返回；Date 与毫秒时间戳走 UTC+8 换算。
  assert.equal(toBeijingDateKey('2026-03-18'), '2026-03-18')
  assert.equal(toBeijingDateKey(new Date('2026-03-18T16:00:00Z')), '2026-03-19')
  assert.equal(toBeijingDateKey(Date.UTC(2026, 2, 18, 16, 0, 0)), '2026-03-19')
  // 未提供时使用当前时刻，只断言结果形如合法日期键。
  assert.equal(isValidDateKey(toBeijingDateKey()), true)
})

test('非法日期输入抛出明确异常', () => {
  assert.equal(isValidDateKey('2026-02-28'), true)
  assert.equal(isValidDateKey('2028-02-29'), true)
  assert.equal(isValidDateKey('2027-02-29'), false)
  assert.equal(isValidDateKey('2026-02-30'), false)
  assert.equal(isValidDateKey('2026-13-01'), false)
  assert.equal(isValidDateKey('2026-00-10'), false)
  assert.equal(isValidDateKey('2026-03-1'), false)
  assert.equal(isValidDateKey('2026-03-01T00:00:00Z'), false)
  assert.equal(isValidDateKey(null), false)
  assert.equal(isValidDateKey(20260318), false)

  assert.throws(() => toBeijingDateKey('2026-02-30'), RangeError)
  assert.throws(() => toBeijingDateKey('not-a-date'), RangeError)
  assert.throws(() => toBeijingDateKey(new Date('invalid')), RangeError)
  assert.throws(() => toBeijingDateKey(NaN), RangeError)
  assert.throws(() => toBeijingDateKey(null), TypeError)
  assert.throws(() => toBeijingDateKey({}), TypeError)
  assert.throws(() => toBeijingParts('2026-02-30'), RangeError)
})

test('星期与日期加减按民用日期计算，不受本地时区影响', () => {
  assert.equal(dayOfWeek('2026-01-01'), 4) // 周四
  assert.equal(dayOfWeek('2026-01-04'), 7) // 周日
  assert.equal(dayOfWeek('2026-01-05'), 1) // 周一
  assert.equal(dayOfWeek('2026-03-18'), 3) // 周三
  assert.equal(dayOfWeek('2026-03-22'), 7) // 周日

  assert.equal(addDays('2026-03-18', 0), '2026-03-18')
  assert.equal(addDays('2026-03-01', -1), '2026-02-28')
  assert.equal(addDays('2026-03-31', 1), '2026-04-01')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2028-02-28', 2), '2028-03-01')
  assert.equal(addDays('2026-03-18', 365), '2027-03-18')

  assert.throws(() => dayOfWeek('2026-02-30'), RangeError)
  assert.throws(() => addDays('2026-02-30', 1), RangeError)
  assert.throws(() => addDays('2026-03-18', 1.5), RangeError)
  assert.throws(() => addDays('2026-03-18', '1'), TypeError)
})

test('年度日历覆盖大陆节假日与调休，未覆盖规则日按周一至五', () => {
  const resolver = createWorkdayCalendar({
    calendars: [{
      year: 2026,
      holidays: ['2026-01-01', '2026-01-02'], // 周四、周五放假
      workdays: ['2026-01-04'], // 周日调休上班
    }],
  })

  assert.equal(resolver.hasYearCalendar(2026), true)
  assert.equal(resolver.hasYearCalendar(2027), false)

  assert.deepEqual(resolver.resolve('2026-01-01'), {
    date: '2026-01-01', working: false, calibrated: true, source: 'calendar',
  })
  assert.deepEqual(resolver.resolve('2026-01-04'), {
    date: '2026-01-04', working: true, calibrated: true, source: 'calendar',
  })
  assert.deepEqual(resolver.resolve('2026-01-03'), {
    date: '2026-01-03', working: false, calibrated: true, source: 'calendar',
  })
  assert.deepEqual(resolver.resolve('2026-01-05'), {
    date: '2026-01-05', working: true, calibrated: true, source: 'calendar',
  })
  assert.equal(resolver.isWorkingDay('2026-01-04'), true)
  assert.equal(resolver.isWorkingDay('2026-01-01'), false)
})

test('无年历退回周一至五并标记未校准', () => {
  const resolver = createWorkdayCalendar({ calendars: [] })

  assert.deepEqual(resolver.resolve('2027-01-01'), {
    date: '2027-01-01', working: true, calibrated: false, source: 'fallback',
  })
  assert.deepEqual(resolver.resolve('2027-01-02'), {
    date: '2027-01-02', working: false, calibrated: false, source: 'fallback',
  })
  // 2027-01-01 为周五，2027-01-03 为周日。
  assert.equal(resolver.isWorkingDay('2027-01-01'), true)
  assert.equal(resolver.isWorkingDay('2027-01-03'), false)

  // 默认空参数与不传参数同样安全。
  assert.equal(createWorkdayCalendar().resolve('2027-01-04').calibrated, false)
})

test('手动修正优先于年度节假日、调休与回退规则', () => {
  const resolver = createWorkdayCalendar({
    calendars: [{
      year: 2026,
      holidays: ['2026-01-01', '2026-01-02'],
      workdays: ['2026-01-04'],
    }],
    overrides: {
      '2026-01-01': true, // 把假日改为上班
      '2026-01-04': false, // 把调休上班改为休息
      '2026-01-05': false, // 把普通工作日改为休息
      '2026-01-03': true, // 把普通周末改为上班
      '2027-01-01': false, // 无年历日期也可手动修正
    },
  })

  assert.deepEqual(resolver.resolve('2026-01-01'), {
    date: '2026-01-01', working: true, calibrated: true, source: 'manual',
  })
  assert.deepEqual(resolver.resolve('2026-01-04'), {
    date: '2026-01-04', working: false, calibrated: true, source: 'manual',
  })
  assert.equal(resolver.isWorkingDay('2026-01-05'), false)
  assert.equal(resolver.isWorkingDay('2026-01-03'), true)
  assert.deepEqual(resolver.resolve('2027-01-01'), {
    date: '2027-01-01', working: false, calibrated: true, source: 'manual',
  })
  // 未被手动修正的日期仍服从年度日历。
  assert.equal(resolver.resolve('2026-01-02').source, 'calendar')
  assert.equal(resolver.isWorkingDay('2026-01-02'), false)

  const withMap = createWorkdayCalendar({ overrides: new Map([['2027-01-04', true]]) })
  assert.equal(withMap.resolve('2027-01-04').source, 'manual')
  assert.equal(withMap.isWorkingDay('2027-01-04'), true)
})

test('单个年度日历可直接传入，normalizeYearCalendar 返回排序后的副本', () => {
  const raw = { year: 2026, holidays: ['2026-01-02', '2026-01-01'] }
  const normalized = normalizeYearCalendar(raw)
  assert.deepEqual(normalized, { year: 2026, holidays: ['2026-01-01', '2026-01-02'], workdays: [] })
  // 规范化不修改入参。
  assert.deepEqual(raw.holidays, ['2026-01-02', '2026-01-01'])

  const resolver = createWorkdayCalendar(raw)
  assert.equal(resolver.isWorkingDay('2026-01-01'), false)
  assert.equal(resolver.isWorkingDay('2026-01-02'), false)
  assert.equal(resolver.isWorkingDay('2026-01-05'), true)
  assert.equal(resolver.resolve('2026-01-05').source, 'calendar')
})

test('异常日历与覆盖输入被拒绝，不静默返回错误结果', () => {
  assert.throws(() => normalizeYearCalendar(null), TypeError)
  assert.throws(() => normalizeYearCalendar({ year: '2026' }), TypeError)
  assert.throws(() => normalizeYearCalendar({ year: 2026.5 }), RangeError)
  assert.throws(() => normalizeYearCalendar({ year: 1969 }), RangeError)
  assert.throws(() => normalizeYearCalendar({ year: 2026, holidays: '2026-01-01' }), TypeError)
  assert.throws(() => normalizeYearCalendar({ year: 2026, holidays: [20260101] }), TypeError)
  assert.throws(() => normalizeYearCalendar({ year: 2026, holidays: ['2026-02-30'] }), RangeError)
  assert.throws(() => normalizeYearCalendar({ year: 2026, holidays: ['2025-12-31'] }), RangeError)
  assert.throws(
    () => normalizeYearCalendar({ year: 2026, holidays: ['2026-01-01', '2026-01-01'] }),
    RangeError,
  )
  assert.throws(
    () => normalizeYearCalendar({ year: 2026, holidays: ['2026-01-01'], workdays: ['2026-01-01'] }),
    RangeError,
  )
  assert.throws(
    () => normalizeYearCalendar({ year: 2026, workdays: ['2026-01-04', '2026-01-04'] }),
    RangeError,
  )

  assert.throws(() => createWorkdayCalendar(null), TypeError)
  assert.throws(() => createWorkdayCalendar({ calendars: '2026' }), TypeError)
  assert.throws(() => createWorkdayCalendar({ calendars: [2026] }), TypeError)
  assert.throws(
    () => createWorkdayCalendar({ calendars: [{ year: 2026, holidays: [] }, { year: 2026, workdays: [] }] }),
    RangeError,
  )
  assert.throws(
    () => createWorkdayCalendar({ overrides: { '2026-01-01': 'yes' } }),
    TypeError,
  )
  assert.throws(
    () => createWorkdayCalendar({ overrides: { '2026-02-30': true } }),
    RangeError,
  )
  assert.throws(
    () => createWorkdayCalendar({ overrides: new Map([['bad-date', true]]) }),
    RangeError,
  )
  assert.throws(() => createWorkdayCalendar({ overrides: 'manual' }), TypeError)

  const resolver = createWorkdayCalendar()
  assert.throws(() => resolver.resolve('2026-02-30'), RangeError)
  assert.throws(() => resolver.isWorkingDay('not-a-date'), RangeError)
})

test('时刻字符串必须带 Z 或 ±HH:MM 偏移，拒绝无偏移、空格分隔与不存在的日期时间', () => {
  // parseIsoInstant 直接返回毫秒，等价偏移表示得到同一时间戳，非字符串抛 TypeError。
  assert.equal(parseIsoInstant('2026-03-31T16:30:00Z'), Date.UTC(2026, 2, 31, 16, 30, 0))
  assert.equal(parseIsoInstant('2026-04-01T00:30:00+08:00'), Date.UTC(2026, 2, 31, 16, 30, 0))
  assert.equal(parseIsoInstant('2026-03-31T11:30:00-05:00'), Date.UTC(2026, 2, 31, 16, 30, 0))
  assert.equal(parseIsoInstant('2026-03-31T16:30:00.5Z'), Date.UTC(2026, 2, 31, 16, 30, 0, 500))
  assert.throws(() => parseIsoInstant(1774974600000), TypeError)
  assert.throws(() => parseIsoInstant(new Date('2026-03-31T16:30:00Z')), TypeError)

  // 合法偏移：同一时刻在任意宿主时区都换算成同一北京日期。
  assert.equal(toBeijingDateKey('2026-03-31T16:30:00Z'), '2026-04-01')
  assert.equal(toBeijingDateKey('2026-04-01T00:30:00+08:00'), '2026-04-01')
  assert.equal(toBeijingDateKey('2026-03-31T21:00:00-07:00'), '2026-04-01')
  assert.equal(toBeijingDateKey('2026-03-31T16:30:00.5Z'), '2026-04-01')
  assert.equal(toBeijingDateKey('2026-03-31T16:30:00.050Z'), '2026-04-01')
  assert.deepEqual(toBeijingParts('2026-03-31T16:30:00Z'), { year: 2026, month: 4, day: 1 })
  assert.equal(toBeijingDateKey('2028-02-29T12:00:00Z'), '2028-02-29') // 闰日合法

  // 纯日期键只作为日历日期被接受，不做时刻解析；无偏移的探针时刻必须拒绝。
  assert.equal(toBeijingDateKey('2026-03-31'), '2026-03-31')
  assert.equal(toBeijingDateKey('2026-04-01'), '2026-04-01')
  for (const bad of [
    '2026-03-31T16:30:00',
    '2026-03-31 16:30:00Z',
    '2026-03-31T16:30:00+0800',
    '2026-03-31T16:30:00+08',
    '2026-03-31t16:30:00z',
    '2026-03-31T16:30:00.1234Z',
    '2026-02-30T04:00:00Z',
    '2026-02-29T04:00:00Z',
    '2026-04-31T12:00:00+08:00',
    '2026-13-01T00:00:00Z',
    '2026-03-31T24:00:00Z',
    '2026-03-31T16:60:00Z',
    '2026-03-31T16:30:60Z',
    '2026-03-31T16:30:00+24:00',
    '2026-03-31T16:30:00+08:60',
  ]) {
    assert.throws(() => toBeijingDateKey(bad), RangeError, bad)
    assert.throws(() => toBeijingParts(bad), RangeError, bad)
  }
})
