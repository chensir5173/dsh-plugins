// dsh-ai-quota-guard：预算与金额契约纯函数测试。
// 所有账单、余额、模型名均为虚构夹具，不访问真实环境、网络、凭据或时钟。
// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/budget.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

import {
  DEFAULT_CURRENCY,
  DEFAULT_DAILY_FLOOR_CENTS,
  DEFAULT_MONTHLY_BUDGET_CENTS,
  DEFAULT_STALE_AFTER_MS,
  DEFAULT_YELLOW_BUFFER_CENTS,
  ISSUE,
  QUOTA_DEFAULTS,
  computeBudget,
} from '../src/budget.js'

const NOW = '2026-03-18T04:00:00.000Z' // 北京时间 2026-03-18 12:00，周三
const TODAY = '2026-03-18'
const CALENDAR = { calendars: [{ year: 2026, holidays: [], workdays: [] }] }

/** 构造默认虚构快照：余额 260 元、两模型当日消费 8+7 元、账期 2026-03。 */
function baseSnapshot(overrides = {}) {
  return {
    balanceCents: 26000,
    currency: 'CNY',
    period: '2026-03',
    asOf: NOW,
    monthSpendCents: 0,
    todaySpend: [
      { modelId: 'model-alpha', date: TODAY, amountCents: 800 },
      { modelId: 'model-beta', date: TODAY, amountCents: 700 },
    ],
    ...overrides,
  }
}

/** 以默认夹具调用 computeBudget，允许逐字段覆盖。 */
function run(overrides = {}) {
  const {
    now = NOW,
    snapshot = baseSnapshot(),
    config,
    models = ['model-alpha', 'model-beta'],
    calendar = CALENDAR,
  } = overrides
  const input = { now, snapshot, config, models, calendar }
  if ('staleAfterMs' in overrides) input.staleAfterMs = overrides.staleAfterMs
  return computeBudget(input)
}

test('默认配置常量符合金额契约：月预算仅作配置初始值，日保底 20 元，黄色缓冲 100 元', () => {
  assert.equal(DEFAULT_CURRENCY, 'CNY')
  assert.equal(DEFAULT_MONTHLY_BUDGET_CENTS, 500000)
  assert.equal(DEFAULT_DAILY_FLOOR_CENTS, 2000)
  assert.equal(DEFAULT_YELLOW_BUFFER_CENTS, 10000)
  assert.equal(DEFAULT_STALE_AFTER_MS, 15 * 60 * 1000)
  assert.deepEqual(
    { ...QUOTA_DEFAULTS, personalLimit: { ...QUOTA_DEFAULTS.personalLimit } },
    {
      monthlyBudgetCents: 500000,
      dailyFloorCents: 2000,
      yellowBufferCents: 10000,
      personalLimit: { enabled: false, limitCents: 0 },
      currency: 'CNY',
      staleAfterMs: 900000,
    },
  )
  assert.equal(Object.isFrozen(QUOTA_DEFAULTS), true)
})

test('算例一：余额 260 元、未来 9 个工作日、今日两模型 8+7 元 → 安全线 185、自由额 75', () => {
  const r = run()
  assert.equal(r.level, 'yellow')
  assert.equal(r.usable, true)
  assert.equal(r.trustworthy, true)
  assert.equal(r.today, '2026-03-18')
  assert.equal(r.period, '2026-03')
  assert.equal(r.todayWorking, true)
  assert.equal(r.todaySpendCents, 1500)
  assert.equal(r.todaySpendKnown, true)
  assert.equal(r.dailyFloorCents, 2000)
  assert.equal(r.yellowBufferCents, 10000)
  assert.equal(r.monthlyBudgetCents, 500000)
  assert.equal(r.currency, 'CNY')
  assert.equal(r.futureWorkingDays, 9)
  assert.deepEqual(r.futureWorkingDates, [
    '2026-03-19', '2026-03-20',
    '2026-03-23', '2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27',
    '2026-03-30', '2026-03-31',
  ])
  assert.equal(r.futureReserveCents, 18000)
  assert.equal(r.todayReserveCents, 500)
  assert.equal(r.safetyLineCents, 18500)
  assert.equal(r.balanceCents, 26000)
  assert.equal(r.effectiveRemainingCents, 26000)
  assert.equal(r.freeCents, 7500)
  assert.equal(r.gapCents, 0)
  assert.equal(r.personalLimitApplied, false)
  assert.equal(r.personalLimitBinding, false)
  assert.equal(r.monthSpendCents, 0)
  assert.equal(r.complete, true)
  assert.equal(r.calibrated, true)
  assert.equal(r.stale, false)
  assert.equal(r.snapshotAsOf, NOW)
  assert.equal(r.computedAt, NOW)
  assert.equal(r.staleAfterMs, 900000)
  assert.deepEqual(r.issues, [])
  // 月预算默认 5000 元只作配置，不得被当作余额或有效剩余。
  assert.notEqual(r.balanceCents, 500000)
  assert.notEqual(r.effectiveRemainingCents, 500000)
})

test('算例二：再花 5 元保底模型且余额同步扣除 → 安全线 180、自由额仍为 75', () => {
  const r = run({
    snapshot: baseSnapshot({
      balanceCents: 25500,
      todaySpend: [
        { modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { modelId: 'model-beta', date: TODAY, amountCents: 700 },
        { modelId: 'model-alpha', date: TODAY, amountCents: 500 },
      ],
    }),
  })
  assert.equal(r.todaySpendCents, 2000)
  assert.equal(r.todayReserveCents, 0)
  assert.equal(r.futureReserveCents, 18000)
  assert.equal(r.safetyLineCents, 18000)
  assert.equal(r.balanceCents, 25500)
  assert.equal(r.freeCents, 7500)
  assert.equal(r.gapCents, 0)
  assert.equal(r.level, 'yellow')
  assert.equal(r.complete, true)
  assert.equal(r.trustworthy, true)
  assert.deepEqual(r.issues, [])
})

test('共享预留：指定模型当日消费去重合计，忽略其他模型和其他日期', () => {
  const r = run({
    snapshot: baseSnapshot({
      // 同模型同日无 id 的相同行是重复行；不同模型、不同日期分别处理。
      todaySpend: [
        { modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { modelId: 'model-beta', date: TODAY, amountCents: 700 },
        { modelId: 'model-beta', date: TODAY, amountCents: 700 },
        { modelId: 'model-gamma', date: TODAY, amountCents: 9000 },
        { modelId: 'model-alpha', date: '2026-03-17', amountCents: 5000 },
        { modelId: 'model-beta', date: '2026-03-17', amountCents: 5000 },
      ],
    }),
  })
  assert.equal(r.todaySpendCents, 1500)
  assert.equal(r.safetyLineCents, 18500)
  assert.equal(r.freeCents, 7500)
  assert.equal(r.complete, true)
  assert.deepEqual(r.issues, [])

  // 带 id 的行按 id 识别：同 id 同内容去重，不同 id 的多笔可合计。
  const withIds = run({
    snapshot: baseSnapshot({
      balanceCents: 30000,
      todaySpend: [
        { id: 'row-1', modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { id: 'row-1', modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { id: 'row-2', modelId: 'model-alpha', date: TODAY, amountCents: 700 },
        { id: 'row-3', modelId: 'model-beta', date: TODAY, amountCents: 300 },
      ],
    }),
  })
  assert.equal(withIds.todaySpendCents, 1800)
  assert.equal(withIds.todayReserveCents, 200)
  assert.equal(withIds.safetyLineCents, 18200)
  assert.equal(withIds.freeCents, 11800)
  assert.equal(withIds.complete, true)
  assert.deepEqual(withIds.issues, [])

  // 没有指定模型时今日抵扣合计为 0（不猜测，留足当日份额）。
  const noModels = run({ models: [], snapshot: baseSnapshot({ balanceCents: 30000 }) })
  assert.equal(noModels.todaySpendCents, 0)
  assert.equal(noModels.todayReserveCents, 2000)
  assert.equal(noModels.safetyLineCents, 20000)
  assert.equal(noModels.freeCents, 10000)
  assert.equal(noModels.complete, true)
  assert.equal(noModels.level, 'yellow')
})

test('黄红边界：自由额 101 绿、100 黄、0 红、−15 红且缺口 15 元', () => {
  const cases = [
    { balanceCents: 28600, freeCents: 10100, level: 'green', gapCents: 0 },
    { balanceCents: 28500, freeCents: 10000, level: 'yellow', gapCents: 0 },
    { balanceCents: 18500, freeCents: 0, level: 'red', gapCents: 0 },
    { balanceCents: 17000, freeCents: -1500, level: 'red', gapCents: 1500 },
  ]
  for (const c of cases) {
    const r = run({ snapshot: baseSnapshot({ balanceCents: c.balanceCents }) })
    assert.equal(r.safetyLineCents, 18500)
    assert.equal(r.freeCents, c.freeCents, `balance=${c.balanceCents}`)
    assert.equal(r.gapCents, c.gapCents, `balance=${c.balanceCents}`)
    assert.equal(r.level, c.level, `balance=${c.balanceCents}`)
    assert.equal(r.trustworthy, true)
    assert.equal(r.usable, true)
    assert.deepEqual(r.issues, [])
  }

  // 自由额不截零：负余额同样保留负值与缺口。
  const negativeBalance = run({ snapshot: baseSnapshot({ balanceCents: -500 }) })
  assert.equal(negativeBalance.effectiveRemainingCents, -500)
  assert.equal(negativeBalance.freeCents, -19000)
  assert.equal(negativeBalance.gapCents, 19000)
  assert.equal(negativeBalance.level, 'red')
})

test('缓冲为 0 时：正自由额绿，零或负自由额红', () => {
  const config = { yellowBufferCents: 0 }
  const green = run({ config, snapshot: baseSnapshot({ balanceCents: 28501 }) })
  assert.equal(green.freeCents, 10001)
  assert.equal(green.level, 'green')
  const zero = run({ config, snapshot: baseSnapshot({ balanceCents: 18500 }) })
  assert.equal(zero.freeCents, 0)
  assert.equal(zero.level, 'red')
  const below = run({ config, snapshot: baseSnapshot({ balanceCents: 18499 }) })
  assert.equal(below.freeCents, -1)
  assert.equal(below.level, 'red')
  assert.equal(below.gapCents, 1)
})

test('缺失今日抵扣：工作日留足今日份额，不亮绿灯', () => {
  const missing = run({ snapshot: baseSnapshot({ balanceCents: 40000, todaySpend: undefined }) })
  assert.equal(missing.todaySpendCents, null)
  assert.equal(missing.todaySpendKnown, false)
  assert.equal(missing.complete, false)
  assert.equal(missing.todayReserveCents, 2000)
  assert.equal(missing.futureReserveCents, 18000)
  assert.equal(missing.safetyLineCents, 20000)
  assert.equal(missing.effectiveRemainingCents, 40000)
  assert.equal(missing.freeCents, 20000)
  assert.equal(missing.level, 'yellow') // 数值上超过缓冲，但数据不完整不得亮绿
  assert.equal(missing.trustworthy, false)
  assert.equal(missing.usable, true)
  assert.deepEqual(missing.issues, [ISSUE.TODAY_SPEND_MISSING])

  const missingNull = run({ snapshot: baseSnapshot({ balanceCents: 40000, todaySpend: null }) })
  assert.equal(missingNull.todaySpendCents, null)
  assert.equal(missingNull.safetyLineCents, 20000)
  assert.equal(missingNull.level, 'yellow')
  assert.deepEqual(missingNull.issues, [ISSUE.TODAY_SPEND_MISSING])

  // 缺失时若数值已落入红区，保持红色，不因降级规则改变为绿。
  const missingRed = run({ snapshot: baseSnapshot({ balanceCents: 20000, todaySpend: undefined }) })
  assert.equal(missingRed.safetyLineCents, 20000)
  assert.equal(missingRed.freeCents, 0)
  assert.equal(missingRed.level, 'red')
  assert.equal(missingRed.trustworthy, false)
  assert.deepEqual(missingRed.issues, [ISSUE.TODAY_SPEND_MISSING])

  // 显式空列表表示“今日指定模型消费为 0”，是完整数据，可亮绿。
  const explicitEmpty = run({ snapshot: baseSnapshot({ balanceCents: 40000, todaySpend: [] }) })
  assert.equal(explicitEmpty.todaySpendCents, 0)
  assert.equal(explicitEmpty.todaySpendKnown, true)
  assert.equal(explicitEmpty.complete, true)
  assert.equal(explicitEmpty.todayReserveCents, 2000)
  assert.equal(explicitEmpty.safetyLineCents, 20000)
  assert.equal(explicitEmpty.freeCents, 20000)
  assert.equal(explicitEmpty.level, 'green')
  assert.equal(explicitEmpty.trustworthy, true)
  assert.deepEqual(explicitEmpty.issues, [])

  // 今日消费超过每日保底时，今日份额最多扣到 0，不产生负预留。
  const overspentToday = run({
    snapshot: baseSnapshot({
      balanceCents: 40000,
      todaySpend: [{ modelId: 'model-alpha', date: TODAY, amountCents: 2500 }],
    }),
  })
  assert.equal(overspentToday.todaySpendCents, 2500)
  assert.equal(overspentToday.todayReserveCents, 0)
  assert.equal(overspentToday.safetyLineCents, 18000)
  assert.equal(overspentToday.freeCents, 22000)
  assert.equal(overspentToday.level, 'green')
  assert.equal(overspentToday.complete, true)
})

test('非工作日不留今日份额；今日消费缺失仍不亮绿', () => {
  const saturdayNow = '2026-03-21T04:00:00.000Z' // 北京时间周六 12:00
  const complete = run({
    now: saturdayNow,
    snapshot: baseSnapshot({
      balanceCents: 30000,
      asOf: saturdayNow,
      todaySpend: [{ modelId: 'model-alpha', date: '2026-03-21', amountCents: 800 }],
    }),
  })
  assert.equal(complete.today, '2026-03-21')
  assert.equal(complete.todayWorking, false)
  assert.equal(complete.todaySpendCents, 800)
  assert.equal(complete.todayReserveCents, 0)
  assert.deepEqual(complete.futureWorkingDates, [
    '2026-03-23', '2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27',
    '2026-03-30', '2026-03-31',
  ])
  assert.equal(complete.futureWorkingDays, 7)
  assert.equal(complete.futureReserveCents, 14000)
  assert.equal(complete.safetyLineCents, 14000)
  assert.equal(complete.freeCents, 16000)
  assert.equal(complete.level, 'green')
  assert.equal(complete.complete, true)
  assert.equal(complete.trustworthy, true)

  // 非工作日今日抵扣缺失：不留今日份额，但数据不完整，原本的绿被降为黄。
  const missingOnWeekend = run({
    now: saturdayNow,
    snapshot: baseSnapshot({
      balanceCents: 30000,
      asOf: saturdayNow,
      todaySpend: undefined,
    }),
  })
  assert.equal(missingOnWeekend.todayWorking, false)
  assert.equal(missingOnWeekend.todayReserveCents, 0)
  assert.equal(missingOnWeekend.safetyLineCents, 14000)
  assert.equal(missingOnWeekend.freeCents, 16000)
  assert.equal(missingOnWeekend.todaySpendCents, null)
  assert.equal(missingOnWeekend.complete, false)
  assert.equal(missingOnWeekend.level, 'yellow')
  assert.equal(missingOnWeekend.trustworthy, false)
  assert.deepEqual(missingOnWeekend.issues, [ISSUE.TODAY_SPEND_MISSING])
})

test('今日消费与快照不一致时今日不明并留足：币种、账期、时点分别校验', () => {
  const mismatches = [
    { currency: 'USD' },
    { period: '2026-02' },
    { asOf: '2026-03-18T03:59:59.000Z' },
    { asOf: 'not-a-time' },
  ]
  for (const extra of mismatches) {
    const r = run({
      snapshot: baseSnapshot({
        balanceCents: 40000,
        todaySpend: [{ modelId: 'model-alpha', date: TODAY, amountCents: 800, ...extra }],
      }),
    })
    const label = JSON.stringify(extra)
    assert.equal(r.todaySpendCents, null, label)
    assert.equal(r.todaySpendKnown, false, label)
    assert.equal(r.complete, false, label)
    assert.equal(r.todayReserveCents, 2000, label)
    assert.equal(r.futureReserveCents, 18000, label)
    assert.equal(r.safetyLineCents, 20000, label)
    assert.equal(r.freeCents, 20000, label)
    assert.equal(r.level, 'yellow', label)
    assert.equal(r.trustworthy, false, label)
    assert.ok(r.issues.includes(ISSUE.TODAY_SPEND_MISMATCH), label)
  }

  // 一行不一致时，整日抵扣都不可信：不能把其他看起来正常的行先计入。
  const mixed = run({
    snapshot: baseSnapshot({
      balanceCents: 40000,
      todaySpend: [
        { modelId: 'model-beta', date: TODAY, amountCents: 700 },
        { modelId: 'model-alpha', date: TODAY, amountCents: 800, currency: 'USD' },
      ],
    }),
  })
  assert.equal(mixed.todaySpendCents, null)
  assert.equal(mixed.todayReserveCents, 2000)
  assert.equal(mixed.complete, false)

  // 同一时刻的不同合法写法（+08:00 与 Z 表示同一毫秒）视为同一时点。
  const sameInstant = run({
    snapshot: baseSnapshot({
      todaySpend: [{
        modelId: 'model-alpha', date: TODAY, amountCents: 800,
        currency: 'CNY', period: '2026-03', asOf: '2026-03-18T12:00:00+08:00',
      }],
    }),
  })
  assert.equal(sameInstant.todaySpendCents, 800)
  assert.equal(sameInstant.complete, true)
  assert.equal(sameInstant.todayReserveCents, 1200)
  assert.equal(sameInstant.safetyLineCents, 19200)
  assert.deepEqual(sameInstant.issues, [])

  // 行元数据可显式写全并与快照一致。
  const explicitMeta = run({
    snapshot: baseSnapshot({
      todaySpend: [{
        modelId: 'model-alpha', date: TODAY, amountCents: 800,
        currency: 'CNY', period: '2026-03', asOf: NOW,
      }],
    }),
  })
  assert.equal(explicitMeta.todaySpendCents, 800)
  assert.equal(explicitMeta.complete, true)
  assert.deepEqual(explicitMeta.issues, [])
})

test('今日消费冲突与未来读数使今日不明；无 id 的不同金额行照常合计', () => {
  // 同一 id 金额不一致：冲突，整日不明。
  const idConflict = run({
    snapshot: baseSnapshot({
      balanceCents: 40000,
      todaySpend: [
        { id: 'dup', modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { id: 'dup', modelId: 'model-alpha', date: TODAY, amountCents: 900 },
      ],
    }),
  })
  assert.equal(idConflict.todaySpendCents, null)
  assert.equal(idConflict.todayReserveCents, 2000)
  assert.equal(idConflict.complete, false)
  assert.equal(idConflict.level, 'yellow')
  assert.ok(idConflict.issues.includes(ISSUE.TODAY_SPEND_CONFLICT))

  // 无 id 时不按模型+日期合并身份：同模型同日的多笔不同金额是不同的真实消费行，必须合计。
  // 这正是算例二“再花 5 元保底模型”需要支持的情形。
  const sameModelMultipleRows = run({
    snapshot: baseSnapshot({
      balanceCents: 30000,
      todaySpend: [
        { modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { modelId: 'model-alpha', date: TODAY, amountCents: 900 },
      ],
    }),
  })
  assert.equal(sameModelMultipleRows.todaySpendCents, 1700)
  assert.equal(sameModelMultipleRows.complete, true)
  assert.equal(sameModelMultipleRows.todayReserveCents, 300)
  assert.equal(sameModelMultipleRows.issues.includes(ISSUE.TODAY_SPEND_CONFLICT), false)
  assert.deepEqual(sameModelMultipleRows.issues, [])

  // 同一 id 指向不同模型也属于冲突。
  const idModelConflict = run({
    snapshot: baseSnapshot({
      todaySpend: [
        { id: 'shared', modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { id: 'shared', modelId: 'model-beta', date: TODAY, amountCents: 800 },
      ],
    }),
  })
  assert.equal(idModelConflict.todaySpendCents, null)
  assert.equal(idModelConflict.complete, false)
  assert.ok(idModelConflict.issues.includes(ISSUE.TODAY_SPEND_CONFLICT))

  // 指定模型出现未来日期的消费行：不采信为今日抵扣。
  const futureDesignated = run({
    snapshot: baseSnapshot({
      todaySpend: [{ modelId: 'model-alpha', date: '2026-03-19', amountCents: 500 }],
    }),
  })
  assert.equal(futureDesignated.todaySpendCents, null)
  assert.equal(futureDesignated.complete, false)
  assert.equal(futureDesignated.todayReserveCents, 2000)
  assert.ok(futureDesignated.issues.includes(ISSUE.TODAY_SPEND_FUTURE))

  // 未指定模型的未来行与今日行均被忽略，不造成冲突。
  const otherModelFuture = run({
    snapshot: baseSnapshot({
      todaySpend: [
        { modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { modelId: 'model-gamma', date: '2026-03-19', amountCents: 500 },
        { modelId: 'model-gamma', date: '2026-03-18', amountCents: 9999 },
      ],
    }),
  })
  assert.equal(otherModelFuture.todaySpendCents, 800)
  assert.equal(otherModelFuture.complete, true)
  assert.deepEqual(otherModelFuture.issues, [])
})

test('个人限额启用后仅能取 min(账户余额, 个人上限 − 账户本月累计)', () => {
  const config = { personalLimit: { enabled: true, limitCents: 25000 } }

  const capped = run({
    config,
    snapshot: baseSnapshot({ balanceCents: 30000, monthSpendCents: 6000 }),
  })
  assert.equal(capped.balanceCents, 30000) // 原始余额保留
  assert.equal(capped.personalLimitApplied, true)
  assert.equal(capped.personalLimitBinding, true)
  assert.equal(capped.monthSpendCents, 6000)
  assert.equal(capped.effectiveRemainingCents, 19000)
  assert.equal(capped.safetyLineCents, 18500)
  assert.equal(capped.freeCents, 500)
  assert.equal(capped.level, 'yellow')
  assert.equal(capped.gapCents, 0)

  const balanceSmaller = run({
    config,
    snapshot: baseSnapshot({ balanceCents: 15000, monthSpendCents: 6000 }),
  })
  assert.equal(balanceSmaller.personalLimitApplied, true)
  assert.equal(balanceSmaller.effectiveRemainingCents, 15000)
  assert.equal(balanceSmaller.freeCents, -3500)
  assert.equal(balanceSmaller.gapCents, 3500)
  assert.equal(balanceSmaller.level, 'red')

  // 两者相等时个人限额并未收紧，绑定标记为 false。
  const equal = run({
    config,
    snapshot: baseSnapshot({ balanceCents: 19000, monthSpendCents: 6000 }),
  })
  assert.equal(equal.effectiveRemainingCents, 19000)
  assert.equal(equal.personalLimitBinding, false)
  assert.equal(equal.freeCents, 500)

  // 个人剩余为负时如实参与，不截零；有效剩余和自由额都为负。
  const overLimit = run({
    config: { personalLimit: { enabled: true, limitCents: 5000 } },
    snapshot: baseSnapshot({ balanceCents: 30000, monthSpendCents: 8000 }),
  })
  assert.equal(overLimit.effectiveRemainingCents, -3000)
  assert.equal(overLimit.personalLimitBinding, true)
  assert.equal(overLimit.freeCents, -21500)
  assert.equal(overLimit.gapCents, 21500)
  assert.equal(overLimit.level, 'red')

  // 未启用个人限额时，即使给了很小的上限也不收紧。
  const disabled = run({
    config: { personalLimit: { enabled: false, limitCents: 1 } },
    snapshot: baseSnapshot({ monthSpendCents: 5000 }),
  })
  assert.equal(disabled.personalLimitApplied, false)
  assert.equal(disabled.personalLimitBinding, false)
  assert.equal(disabled.effectiveRemainingCents, 26000)
  assert.equal(disabled.freeCents, 7500)
  assert.equal(disabled.monthSpendCents, 5000)

  // 未启用且快照缺本月累计：不报缺项，正常计算。
  const noMonthSpend = run({ snapshot: baseSnapshot({ monthSpendCents: undefined }) })
  assert.equal(noMonthSpend.monthSpendCents, null)
  assert.equal(noMonthSpend.effectiveRemainingCents, 26000)
  assert.equal(noMonthSpend.freeCents, 7500)
  assert.deepEqual(noMonthSpend.issues, [])

  // 启用但缺本月累计：无法求有效剩余，返回未知而非猜测。
  const missingMonthSpend = run({
    config,
    snapshot: baseSnapshot({ monthSpendCents: undefined }),
  })
  assert.equal(missingMonthSpend.level, 'unknown')
  assert.equal(missingMonthSpend.usable, false)
  assert.equal(missingMonthSpend.effectiveRemainingCents, null)
  assert.equal(missingMonthSpend.freeCents, null)
  assert.equal(missingMonthSpend.gapCents, null)
  assert.deepEqual(missingMonthSpend.issues, [ISSUE.MONTH_SPEND_MISSING])
})

test('跨月：北京时间零点切换，旧账期读数清除且不假定新月余额已满', () => {
  const crossingNow = '2026-03-31T16:30:00.000Z' // 北京时间 2026-04-01 00:30
  const oldReading = run({
    now: crossingNow,
    snapshot: {
      balanceCents: 50000,
      currency: 'CNY',
      period: '2026-03',
      asOf: crossingNow,
      monthSpendCents: 0,
      todaySpend: [],
    },
  })
  assert.equal(oldReading.today, '2026-04-01')
  assert.equal(oldReading.period, '2026-04')
  assert.equal(oldReading.level, 'unknown')
  assert.equal(oldReading.usable, false)
  assert.equal(oldReading.trustworthy, false)
  assert.equal(oldReading.freeCents, null)
  assert.equal(oldReading.gapCents, null)
  assert.equal(oldReading.safetyLineCents, null)
  assert.equal(oldReading.effectiveRemainingCents, null)
  assert.equal(oldReading.balanceCents, null)
  assert.equal(oldReading.todaySpendCents, null)
  assert.equal(oldReading.futureReserveCents, null)
  assert.equal(oldReading.todayReserveCents, null)
  assert.equal(oldReading.monthSpendCents, null)
  assert.equal(oldReading.snapshotAsOf, null)
  assert.equal(oldReading.complete, false)
  assert.equal(oldReading.calibrated, true)
  assert.equal(oldReading.todayWorking, true)
  assert.equal(oldReading.futureWorkingDays, 21)
  assert.deepEqual(oldReading.issues, [ISSUE.PERIOD_MISMATCH])

  // 同一时刻若拿到新账期快照，则按新账期重新计算，绝不沿用旧账读数。
  const newReading = run({
    now: crossingNow,
    snapshot: {
      balanceCents: 100000,
      currency: 'CNY',
      period: '2026-04',
      asOf: crossingNow,
      monthSpendCents: 0,
      todaySpend: [],
    },
  })
  assert.equal(newReading.today, '2026-04-01')
  assert.equal(newReading.period, '2026-04')
  assert.equal(newReading.usable, true)
  assert.equal(newReading.futureWorkingDays, 21)
  assert.equal(newReading.futureReserveCents, 42000)
  assert.equal(newReading.todayReserveCents, 2000)
  assert.equal(newReading.safetyLineCents, 44000)
  assert.equal(newReading.freeCents, 56000)
  assert.equal(newReading.level, 'green')
  assert.equal(newReading.trustworthy, true)
  assert.deepEqual(newReading.issues, [])
})

test('跨月边界：北京时间 23:59:59 仍属当月，月末最后一天无未来工作日', () => {
  const lastMoment = '2026-03-31T15:59:59.000Z' // 北京时间 2026-03-31 23:59:59
  const r = run({
    now: lastMoment,
    snapshot: baseSnapshot({
      balanceCents: 30000,
      asOf: lastMoment,
      todaySpend: [{ modelId: 'model-alpha', date: '2026-03-31', amountCents: 800 }],
    }),
  })
  assert.equal(r.today, '2026-03-31')
  assert.equal(r.period, '2026-03')
  assert.equal(r.todayWorking, true)
  assert.equal(r.todaySpendCents, 800)
  assert.equal(r.todayReserveCents, 1200)
  assert.equal(r.futureWorkingDays, 0)
  assert.deepEqual(r.futureWorkingDates, [])
  assert.equal(r.futureReserveCents, 0)
  assert.equal(r.safetyLineCents, 1200)
  assert.equal(r.freeCents, 28800)
  assert.equal(r.level, 'green')
  assert.equal(r.trustworthy, true)
  assert.deepEqual(r.issues, [])
})

test('年度节假日与调休影响未来工作日和今日份额，手动修正优先', () => {
  const adjusted = { calendars: [{ year: 2026, holidays: ['2026-03-23'], workdays: ['2026-03-22', '2026-03-28'] }] }
  const r = run({ calendar: adjusted, snapshot: baseSnapshot({ balanceCents: 30000 }) })
  // 原有 9 个未来工作日：移除 03-23 假日，新增 03-22 周日与 03-28 周六调休上班 → 10 天。
  assert.deepEqual(r.futureWorkingDates, [
    '2026-03-19', '2026-03-20', '2026-03-22', '2026-03-24', '2026-03-25',
    '2026-03-26', '2026-03-27', '2026-03-28', '2026-03-30', '2026-03-31',
  ])
  assert.equal(r.futureWorkingDays, 10)
  assert.equal(r.futureReserveCents, 20000)
  assert.equal(r.safetyLineCents, 20500)
  assert.equal(r.freeCents, 9500)
  assert.equal(r.level, 'yellow')
  assert.equal(r.calibrated, true)
  assert.equal(r.trustworthy, true)
  assert.deepEqual(r.issues, [])

  // 今天本身是调休上班日（周日）：按工作日预留今日未用部分。
  const sundayWorkdayNow = '2026-03-22T04:00:00.000Z' // 北京时间周日 12:00
  const sunday = run({
    now: sundayWorkdayNow,
    calendar: adjusted,
    snapshot: baseSnapshot({
      balanceCents: 30000,
      asOf: sundayWorkdayNow,
      todaySpend: [{ modelId: 'model-alpha', date: '2026-03-22', amountCents: 500 }],
    }),
  })
  assert.equal(sunday.today, '2026-03-22')
  assert.equal(sunday.todayWorking, true)
  assert.equal(sunday.todaySpendCents, 500)
  assert.equal(sunday.todayReserveCents, 1500)
  // 03-22 之后：03-23 假日休息，03-24~27 四个工作日，03-28 周六调休，03-30、31 → 7 天。
  assert.equal(sunday.futureWorkingDays, 7)
  assert.equal(sunday.futureReserveCents, 14000)
  assert.equal(sunday.safetyLineCents, 15500)
  assert.equal(sunday.freeCents, 14500)
  assert.equal(sunday.level, 'green')
  assert.equal(sunday.trustworthy, true)

  // 手动修正把年度假日改为上班：优先于节假日声明，未来工作日 +1。
  const manualWork = run({
    calendar: {
      calendars: adjusted.calendars,
      overrides: { '2026-03-23': true },
    },
    snapshot: baseSnapshot({ balanceCents: 30000 }),
  })
  assert.equal(manualWork.futureWorkingDays, 11)
  assert.equal(manualWork.futureReserveCents, 22000)
  assert.equal(manualWork.safetyLineCents, 22500)
  assert.equal(manualWork.freeCents, 7500)
  assert.equal(manualWork.level, 'yellow')
  assert.equal(manualWork.calibrated, true)
  assert.deepEqual(manualWork.issues, [])

  // 手动修正把普通工作日改为休息：优先于年度日历默认规则，未来工作日 −1。
  const manualRest = run({
    calendar: {
      calendars: [{ year: 2026 }],
      overrides: { '2026-03-19': false },
    },
    snapshot: baseSnapshot({ balanceCents: 30000 }),
  })
  assert.equal(manualRest.futureWorkingDays, 8)
  assert.equal(manualRest.futureReserveCents, 16000)
  assert.equal(manualRest.safetyLineCents, 16500)
  assert.equal(manualRest.freeCents, 13500)
  assert.equal(manualRest.level, 'green')
  assert.equal(manualRest.calibrated, true)
  assert.equal(manualRest.trustworthy, true)
  assert.deepEqual(manualRest.issues, [])

  // computeBudget 也接受直接传入的单个年度日历对象（无 overrides 包装）。
  const rawCalendar = run({
    calendar: { year: 2026, holidays: ['2026-03-19'], workdays: [] },
    snapshot: baseSnapshot({ balanceCents: 30000 }),
  })
  assert.equal(rawCalendar.futureWorkingDays, 8)
  assert.equal(rawCalendar.futureWorkingDates.includes('2026-03-19'), false)
  assert.equal(rawCalendar.calibrated, true)
  assert.equal(rawCalendar.trustworthy, true)
  assert.deepEqual(rawCalendar.issues, [])
})

test('无年历按周一至五回退并标未校准：即使自由额超过缓冲也不亮绿', () => {
  // calendar: null 等价于没有任何年度日历，只走周一至五回退。
  const r = run({ calendar: null, snapshot: baseSnapshot({ balanceCents: 40000 }) })
  assert.equal(r.todayWorking, true)
  assert.equal(r.futureWorkingDays, 9)
  assert.equal(r.futureReserveCents, 18000)
  assert.equal(r.todayReserveCents, 500)
  assert.equal(r.safetyLineCents, 18500)
  assert.equal(r.effectiveRemainingCents, 40000)
  assert.equal(r.freeCents, 21500)
  assert.equal(r.calibrated, false)
  assert.equal(r.trustworthy, false)
  assert.equal(r.usable, true)
  assert.equal(r.level, 'yellow') // 数值上超过缓冲，但未校准不得亮绿
  assert.deepEqual(r.issues, [ISSUE.CALENDAR_UNCALIBRATED])

  // 有 2026 年历但评估日期落在无年历的 2027 年：同样标未校准。
  const nextYearNow = '2027-01-15T04:00:00.000Z' // 北京时间周五 12:00
  const nextYear = run({
    now: nextYearNow,
    snapshot: {
      balanceCents: 100000,
      currency: 'CNY',
      period: '2027-01',
      asOf: nextYearNow,
      monthSpendCents: 0,
      todaySpend: [],
    },
  })
  assert.equal(nextYear.today, '2027-01-15')
  assert.equal(nextYear.todayWorking, true)
  assert.equal(nextYear.futureWorkingDays, 10)
  assert.equal(nextYear.futureReserveCents, 20000)
  assert.equal(nextYear.todayReserveCents, 2000)
  assert.equal(nextYear.safetyLineCents, 22000)
  assert.equal(nextYear.freeCents, 78000)
  assert.equal(nextYear.calibrated, false)
  assert.equal(nextYear.trustworthy, false)
  assert.equal(nextYear.level, 'yellow')
  assert.deepEqual(nextYear.issues, [ISSUE.CALENDAR_UNCALIBRATED])
})

test('快照过期、未来同步时间或缺少同步时间：不亮绿，黄色降级', () => {
  // 15 分钟零 1 秒前：过期。
  const stale = run({
    snapshot: baseSnapshot({ balanceCents: 40000, asOf: '2026-03-18T03:44:59.000Z' }),
  })
  assert.equal(stale.stale, true)
  assert.equal(stale.complete, true) // 今日消费行随快照过期仍彼此一致
  assert.equal(stale.freeCents, 21500)
  assert.equal(stale.level, 'yellow')
  assert.equal(stale.trustworthy, false)
  assert.equal(stale.usable, true)
  assert.deepEqual(stale.issues, [ISSUE.SNAPSHOT_STALE])

  // 恰好 15 分钟：仍属新鲜（边界为“超过才过期”）。
  const boundaryFresh = run({
    snapshot: baseSnapshot({ balanceCents: 40000, asOf: '2026-03-18T03:45:00.000Z' }),
  })
  assert.equal(boundaryFresh.stale, false)
  assert.equal(boundaryFresh.level, 'green')
  assert.equal(boundaryFresh.trustworthy, true)
  assert.deepEqual(boundaryFresh.issues, [])

  // 自定义过期阈值：恰好等于阈值仍新鲜，小 1 毫秒即过期。
  const customFresh = run({
    staleAfterMs: 60000,
    snapshot: baseSnapshot({ balanceCents: 40000, asOf: '2026-03-18T03:59:00.000Z' }),
  })
  assert.equal(customFresh.staleAfterMs, 60000)
  assert.equal(customFresh.stale, false)
  assert.equal(customFresh.level, 'green')
  const customStale = run({
    staleAfterMs: 59999,
    snapshot: baseSnapshot({ balanceCents: 40000, asOf: '2026-03-18T03:59:00.000Z' }),
  })
  assert.equal(customStale.staleAfterMs, 59999)
  assert.equal(customStale.stale, true)
  assert.equal(customStale.level, 'yellow')
  assert.deepEqual(customStale.issues, [ISSUE.SNAPSHOT_STALE])

  // 配置里也可带阈值。
  const fromConfig = run({
    config: { staleAfterMs: 59999 },
    snapshot: baseSnapshot({ balanceCents: 40000, asOf: '2026-03-18T03:59:00.000Z' }),
  })
  assert.equal(fromConfig.staleAfterMs, 59999)
  assert.equal(fromConfig.stale, true)
  assert.equal(fromConfig.level, 'yellow')

  // 同步时间晚于当前时刻：未来读数不可信。
  const future = run({
    snapshot: baseSnapshot({ balanceCents: 40000, asOf: '2026-03-18T04:00:01.000Z' }),
  })
  assert.equal(future.stale, true)
  assert.equal(future.snapshotAsOf, '2026-03-18T04:00:01.000Z')
  assert.equal(future.complete, true)
  assert.equal(future.freeCents, 21500)
  assert.equal(future.level, 'yellow')
  assert.equal(future.trustworthy, false)
  assert.deepEqual(future.issues, [ISSUE.ASOF_FUTURE])

  // 缺少同步时间：不可判断时效，按过期处理且不亮绿。
  const missingAsOf = run({
    snapshot: baseSnapshot({
      balanceCents: 40000,
      asOf: undefined,
      todaySpend: undefined,
    }),
  })
  assert.equal(missingAsOf.stale, true)
  assert.equal(missingAsOf.snapshotAsOf, null)
  assert.equal(missingAsOf.level, 'yellow')
  assert.equal(missingAsOf.trustworthy, false)
  assert.ok(missingAsOf.issues.includes(ISSUE.ASOF_MISSING))

  // 同步时间无法解析：同样按过期处理且不亮绿。
  const invalidAsOf = run({
    snapshot: baseSnapshot({ balanceCents: 40000, asOf: 'not-a-time' }),
  })
  assert.equal(invalidAsOf.stale, true)
  assert.equal(invalidAsOf.snapshotAsOf, null)
  assert.equal(invalidAsOf.level, 'yellow')
  assert.equal(invalidAsOf.trustworthy, false)
  assert.ok(invalidAsOf.issues.includes(ISSUE.ASOF_INVALID))
  // 今日消费行继承到无法解析的时点，不能证明与快照同一时点，因此今日抵扣不明。
  assert.equal(invalidAsOf.todaySpendCents, null)
  assert.ok(invalidAsOf.issues.includes(ISSUE.TODAY_SPEND_MISMATCH))
})

test('不可用快照返回 unknown 且不携带金额：缺余额、币种不符、账期缺失或非法', () => {
  const missingSnapshot = computeBudget({
    now: NOW,
    snapshot: null,
    config: {},
    models: ['model-alpha'],
    calendar: CALENDAR,
  })
  assert.equal(missingSnapshot.level, 'unknown')
  assert.equal(missingSnapshot.usable, false)
  assert.equal(missingSnapshot.trustworthy, false)
  assert.equal(missingSnapshot.freeCents, null)
  assert.equal(missingSnapshot.gapCents, null)
  assert.equal(missingSnapshot.safetyLineCents, null)
  assert.equal(missingSnapshot.effectiveRemainingCents, null)
  assert.equal(missingSnapshot.balanceCents, null)
  assert.equal(missingSnapshot.todaySpendCents, null)
  assert.equal(missingSnapshot.futureReserveCents, null)
  assert.equal(missingSnapshot.todayReserveCents, null)
  assert.equal(missingSnapshot.complete, false)
  assert.equal(missingSnapshot.today, '2026-03-18')
  assert.equal(missingSnapshot.todayWorking, true)
  assert.equal(missingSnapshot.futureWorkingDays, 9)
  assert.equal(missingSnapshot.calibrated, true)
  assert.deepEqual(missingSnapshot.issues, [ISSUE.SNAPSHOT_MISSING])

  // 完全空的输入不抛出，返回未知且不伪造余额。
  const emptyInput = computeBudget({})
  assert.equal(emptyInput.level, 'unknown')
  assert.equal(emptyInput.freeCents, null)
  assert.ok(emptyInput.issues.includes(ISSUE.SNAPSHOT_MISSING))

  // 缺余额。
  const noBalance = run({ snapshot: baseSnapshot({ balanceCents: undefined }) })
  assert.equal(noBalance.level, 'unknown')
  assert.equal(noBalance.usable, false)
  assert.equal(noBalance.freeCents, null)
  assert.equal(noBalance.effectiveRemainingCents, null)
  assert.equal(noBalance.todaySpendCents, null)
  assert.deepEqual(noBalance.issues, [ISSUE.BALANCE_MISSING])

  const nullBalance = run({ snapshot: baseSnapshot({ balanceCents: null }) })
  assert.equal(nullBalance.level, 'unknown')
  assert.deepEqual(nullBalance.issues, [ISSUE.BALANCE_MISSING])

  // 缺币种 / 币种不符。
  const noCurrency = run({ snapshot: baseSnapshot({ currency: undefined }) })
  assert.equal(noCurrency.level, 'unknown')
  assert.equal(noCurrency.freeCents, null)
  assert.equal(noCurrency.balanceCents, null)
  assert.deepEqual(noCurrency.issues, [ISSUE.CURRENCY_MISSING])

  const emptyCurrency = run({ snapshot: baseSnapshot({ currency: '' }) })
  assert.equal(emptyCurrency.level, 'unknown')
  assert.deepEqual(emptyCurrency.issues, [ISSUE.CURRENCY_MISSING])

  const wrongCurrency = run({ snapshot: baseSnapshot({ currency: 'USD' }) })
  assert.equal(wrongCurrency.level, 'unknown')
  assert.equal(wrongCurrency.freeCents, null)
  assert.deepEqual(wrongCurrency.issues, [ISSUE.CURRENCY_MISMATCH])

  // 自定义期望币种时，快照必须与配置币种一致。
  const customCurrency = run({ config: { currency: 'USD' }, snapshot: baseSnapshot({ currency: 'USD' }) })
  assert.equal(customCurrency.currency, 'USD')
  assert.equal(customCurrency.usable, true)
  assert.equal(customCurrency.freeCents, 7500)
  assert.deepEqual(customCurrency.issues, [])

  // 账期缺失 / 非法 / 跨月。
  const noPeriod = run({ snapshot: baseSnapshot({ period: undefined }) })
  assert.equal(noPeriod.level, 'unknown')
  assert.deepEqual(noPeriod.issues, [ISSUE.PERIOD_MISSING])

  const badPeriod = run({ snapshot: baseSnapshot({ period: '2026-3' }) })
  assert.equal(badPeriod.level, 'unknown')
  assert.deepEqual(badPeriod.issues, [ISSUE.PERIOD_INVALID])

  const badMonth = run({ snapshot: baseSnapshot({ period: '2026-13' }) })
  assert.equal(badMonth.level, 'unknown')
  assert.deepEqual(badMonth.issues, [ISSUE.PERIOD_INVALID])

  const wrongPeriod = run({ snapshot: baseSnapshot({ period: '2026-04' }) })
  assert.equal(wrongPeriod.level, 'unknown')
  assert.equal(wrongPeriod.freeCents, null)
  assert.equal(wrongPeriod.balanceCents, null)
  assert.deepEqual(wrongPeriod.issues, [ISSUE.PERIOD_MISMATCH])

  // 全部关键字段缺失：逐项报告，不抛异常、不伪造金额。
  const emptySnapshot = run({ snapshot: {} })
  assert.equal(emptySnapshot.level, 'unknown')
  assert.equal(emptySnapshot.freeCents, null)
  assert.equal(emptySnapshot.balanceCents, null)
  assert.equal(emptySnapshot.complete, false)
  assert.equal(emptySnapshot.stale, true)
  assert.equal(emptySnapshot.issues.includes(ISSUE.SNAPSHOT_MISSING), false) // 空对象不是“缺快照”
  assert.ok(emptySnapshot.issues.includes(ISSUE.BALANCE_MISSING))
  assert.ok(emptySnapshot.issues.includes(ISSUE.CURRENCY_MISSING))
  assert.ok(emptySnapshot.issues.includes(ISSUE.PERIOD_MISSING))
  assert.ok(emptySnapshot.issues.includes(ISSUE.ASOF_MISSING))
})

test('月预算配置值不参与余额或安全线推导', () => {
  const r = run({
    config: { monthlyBudgetCents: 0 },
    snapshot: baseSnapshot({ balanceCents: 26000 }),
  })
  assert.equal(r.monthlyBudgetCents, 0)
  assert.equal(r.balanceCents, 26000)
  assert.equal(r.effectiveRemainingCents, 26000)
  assert.equal(r.safetyLineCents, 18500)
  assert.equal(r.freeCents, 7500)
  assert.equal(r.level, 'yellow')
})

test('金额契约：非法类型、浮点分、负数与溢出抛出异常', () => {
  // 顶层与时间参数。
  assert.throws(() => computeBudget(null), TypeError)
  assert.throws(() => computeBudget([]), TypeError)
  assert.throws(() => computeBudget('input'), TypeError)
  assert.throws(() => run({ now: 'not-a-time' }), RangeError)
  assert.throws(() => run({ now: new Date('invalid') }), RangeError)
  assert.throws(() => run({ now: NaN }), RangeError)
  assert.throws(() => run({ now: {} }), TypeError)

  // 配置字段必须是非负安全整数分；浮点、负数、非数字都拒绝。
  assert.throws(() => run({ config: null }), TypeError)
  assert.throws(() => run({ config: 'config' }), TypeError)
  assert.throws(() => run({ config: { dailyFloorCents: 20.5 } }), RangeError)
  assert.throws(() => run({ config: { dailyFloorCents: -1 } }), RangeError)
  assert.throws(() => run({ config: { dailyFloorCents: '2000' } }), TypeError)
  assert.throws(() => run({ config: { dailyFloorCents: NaN } }), RangeError)
  assert.throws(() => run({ config: { dailyFloorCents: Infinity } }), RangeError)
  assert.throws(() => run({ config: { dailyFloorCents: null } }), TypeError)
  assert.throws(() => run({ config: { yellowBufferCents: 100.5 } }), RangeError)
  assert.throws(() => run({ config: { yellowBufferCents: -1 } }), RangeError)
  assert.throws(() => run({ config: { monthlyBudgetCents: 5000.5 } }), RangeError)
  assert.throws(() => run({ config: { monthlyBudgetCents: -1 } }), RangeError)
  assert.throws(() => run({ config: { currency: '' } }), TypeError)
  assert.throws(() => run({ config: { currency: 123 } }), TypeError)
  assert.throws(() => run({ config: { staleAfterMs: -1 } }), RangeError)
  assert.throws(() => run({ config: { staleAfterMs: 1.5 } }), RangeError)
  assert.throws(() => run({ config: { staleAfterMs: '900000' } }), TypeError)
  assert.throws(() => run({ staleAfterMs: -1 }), RangeError)
  assert.throws(() => run({ staleAfterMs: 1.5 }), RangeError)
  assert.throws(() => run({ staleAfterMs: '900000' }), TypeError)

  // 个人限额配置。
  assert.throws(() => run({ config: { personalLimit: null } }), TypeError)
  assert.throws(() => run({ config: { personalLimit: { enabled: 'yes', limitCents: 100 } } }), TypeError)
  assert.throws(() => run({ config: { personalLimit: { enabled: true } } }), TypeError)
  assert.throws(() => run({ config: { personalLimit: { enabled: true, limitCents: -1 } } }), RangeError)
  assert.throws(() => run({ config: { personalLimit: { enabled: true, limitCents: 10.5 } } }), RangeError)
  assert.throws(() => run({ config: { personalLimit: { enabled: true, limitCents: '100' } } }), TypeError)

  // 指定模型列表。
  assert.throws(() => run({ models: 'model-alpha' }), TypeError)
  assert.throws(() => run({ models: [''] }), TypeError)
  assert.throws(() => run({ models: [123] }), TypeError)

  // 日历结构非法直接抛出。
  assert.throws(() => run({ calendar: 'bad' }), TypeError)
  assert.throws(() => run({ calendar: { calendars: 'bad' } }), TypeError)
  assert.throws(() => run({ calendar: { calendars: [{ year: 2026, holidays: ['2026-02-30'] }] } }), RangeError)

  // 快照结构与金额字段。
  assert.throws(() => run({ snapshot: 'oops' }), TypeError)
  assert.throws(() => run({ snapshot: baseSnapshot({ balanceCents: 260.5 }) }), RangeError)
  assert.throws(() => run({ snapshot: baseSnapshot({ balanceCents: '26000' }) }), TypeError)
  assert.throws(() => run({ snapshot: baseSnapshot({ balanceCents: NaN }) }), RangeError)
  assert.throws(() => run({ snapshot: baseSnapshot({ balanceCents: Infinity }) }), RangeError)
  assert.throws(() => run({ snapshot: baseSnapshot({ currency: 123 }) }), TypeError)
  assert.throws(() => run({ snapshot: baseSnapshot({ period: 202603 }) }), TypeError)
  assert.throws(
    () => run({
      config: { personalLimit: { enabled: true, limitCents: 25000 } },
      snapshot: baseSnapshot({ monthSpendCents: -1 }),
    }),
    RangeError,
  )
  assert.throws(
    () => run({
      config: { personalLimit: { enabled: true, limitCents: 25000 } },
      snapshot: baseSnapshot({ monthSpendCents: 10.5 }),
    }),
    RangeError,
  )
  assert.throws(
    () => run({
      config: { personalLimit: { enabled: true, limitCents: 25000 } },
      snapshot: baseSnapshot({ monthSpendCents: '100' }),
    }),
    TypeError,
  )
  assert.throws(() => run({ snapshot: baseSnapshot({ todaySpend: 'oops' }) }), TypeError)

  // 今日消费行：类型与金额契约错误。
  const badRows = [
    [[`not-an-object`], TypeError],
    [[{ modelId: 123, date: TODAY, amountCents: 800 }], TypeError],
    [[{ modelId: '', date: TODAY, amountCents: 800 }], TypeError],
    [[{ modelId: 'model-alpha', date: '2026-02-30', amountCents: 800 }], RangeError],
    [[{ modelId: 'model-alpha', date: '2026-03-18T04:00:00Z', amountCents: 800 }], RangeError],
    [[{ modelId: 'model-alpha', date: undefined, amountCents: 800 }], TypeError],
    [[{ modelId: 'model-alpha', date: TODAY, amountCents: 12.5 }], RangeError],
    [[{ modelId: 'model-alpha', date: TODAY, amountCents: -1 }], RangeError],
    [[{ modelId: 'model-alpha', date: TODAY, amountCents: '800' }], TypeError],
    [[{ modelId: 'model-alpha', date: TODAY, amountCents: undefined }], TypeError],
    [[{ modelId: 'model-alpha', date: TODAY, amountCents: 800, currency: 123 }], TypeError],
    [[{ modelId: 'model-alpha', date: TODAY, amountCents: 800, period: 202603 }], TypeError],
    [[{ modelId: 'model-alpha', date: TODAY, amountCents: 800, id: 123 }], TypeError],
  ]
  for (const [rows, ErrorType] of badRows) {
    assert.throws(
      () => run({ snapshot: baseSnapshot({ todaySpend: rows }) }),
      ErrorType,
      JSON.stringify(rows),
    )
  }

  // 未指定模型的坏行不参与抵扣，也不触发校验异常。
  const ignored = run({
    snapshot: baseSnapshot({
      todaySpend: [
        { modelId: 'model-alpha', date: TODAY, amountCents: 800 },
        { modelId: 'model-gamma', date: 'bad-date', amountCents: 1.5 },
      ],
    }),
  })
  assert.equal(ignored.todaySpendCents, 800)
  assert.equal(ignored.complete, true)

  // 溢出安全整数范围：乘法与合计都必须抛错而非丢精度。
  assert.throws(
    () => run({ config: { dailyFloorCents: Number.MAX_SAFE_INTEGER } }),
    RangeError,
  )
  assert.throws(
    () => run({
      snapshot: baseSnapshot({
        todaySpend: [
          { modelId: 'model-alpha', date: TODAY, amountCents: Number.MAX_SAFE_INTEGER },
          { modelId: 'model-beta', date: TODAY, amountCents: 1 },
        ],
      }),
    }),
    RangeError,
  )
})

test('now 严格时刻：必须带 Z 或 ±HH:MM 且日期时间真实存在；纯日期键与无偏移时刻一律抛错', () => {
  const strictNowCases = [
    '2026-03-31T16:30:00', // 独立探针 a03-tz：无偏移时刻曾被宿主时区归入不同月份
    '2026-03-31 16:30:00Z',
    '2026-03-18', // 纯日期键只由日历接受，不得当作时刻
    '2026-03-18T12:00:00+0800',
    '2026-03-18T12:00:00+08',
    '2026-03-18T12:00:00.1234Z',
    '2026-02-30T12:00:00Z', // Date.parse 会把不存在的日期滚动成 3 月，必须拒绝
    '2026-02-29T12:00:00Z',
    '2026-04-31T12:00:00+08:00',
    '2026-03-18T24:00:00Z',
    '2026-03-18T12:60:00Z',
    '2026-03-18T12:00:60Z',
    '2026-03-18T12:00:00+24:00',
    '2026-03-18T12:00:00+08:60',
  ]
  for (const now of strictNowCases) {
    assert.throws(() => run({ now }), RangeError, now)
  }

  // 同一时刻的三种合法显式偏移表示得到同一北京时间账期与完全相同的结果。
  const snapApril = baseSnapshot({
    balanceCents: 100000,
    period: '2026-04',
    asOf: '2026-04-01T00:30:00+08:00', // 与三种 now 表示同一时刻，保持新鲜
    monthSpendCents: 0,
  })
  const results = [
    '2026-03-31T16:30:00Z',
    '2026-04-01T00:30:00+08:00',
    '2026-03-31T11:30:00-05:00',
  ].map((now) => run({
    now,
    snapshot: snapApril,
    calendar: { calendars: [{ year: 2026, holidays: [], workdays: [] }] },
  }))
  for (const r of results) {
    assert.equal(r.today, '2026-04-01')
    assert.equal(r.period, '2026-04')
    assert.equal(r.computedAt, '2026-03-31T16:30:00.000Z')
    assert.equal(r.snapshotAsOf, '2026-03-31T16:30:00.000Z')
    assert.equal(r.level, 'green')
    assert.equal(r.trustworthy, true)
    assert.equal(r.stale, false)
    assert.equal(r.futureWorkingDays, 21)
    assert.equal(r.safetyLineCents, 44000)
    assert.equal(r.freeCents, 56000)
    assert.deepEqual(r.issues, [])
  }
})

test('asOf 严格时刻：无偏移、纯日期与不存在日期归 ASOF_INVALID/stale 且不亮绿', () => {
  const invalidAsOfs = [
    '2026-03-18', // 纯日期键
    '2026-03-18T12:00:00', // 无偏移
    '2026-03-18 12:00:00Z',
    '2026-03-18T12:00:00+0800',
    '2026-03-18T12:00:00+08',
    '2026-03-18T12:00:00.1234Z',
    '2026-02-30T12:00:00Z',
    '2026-02-29T12:00:00Z',
    '2027-02-29T12:00:00Z',
    '2026-04-31T12:00:00+08:00',
    '2026-03-18T24:00:00Z',
    '2026-03-18T12:60:00Z',
    '2026-03-18T12:00:60Z',
    '2026-03-18T12:00:00+24:00',
    '2026-03-18T12:00:00+08:60',
    'not-a-time',
  ]
  for (const asOf of invalidAsOfs) {
    const r = run({ snapshot: baseSnapshot({ balanceCents: 40000, asOf }) })
    assert.equal(r.level, 'yellow', asOf) // 原本超缓冲的绿被降为黄
    assert.equal(r.stale, true, asOf)
    assert.equal(r.snapshotAsOf, null, asOf)
    assert.equal(r.trustworthy, false, asOf)
    assert.ok(r.issues.includes(ISSUE.ASOF_INVALID), asOf)
    assert.equal(r.issues.includes(ISSUE.SNAPSHOT_STALE), false, asOf)
    // 行继承非法同步时间 → 今日消费不明 → 留足今日份额。
    assert.equal(r.todaySpendCents, null, asOf)
    assert.equal(r.todaySpendKnown, false, asOf)
    assert.equal(r.complete, false, asOf)
    assert.ok(r.issues.includes(ISSUE.TODAY_SPEND_MISMATCH), asOf)
    assert.equal(r.safetyLineCents, 20000, asOf)
    assert.equal(r.freeCents, 20000, asOf)
  }

  // 合法显式偏移被接受并规范化输出为 UTC Z 表示。
  const ok = run({
    now: '2026-03-18T12:00:00+08:00',
    snapshot: baseSnapshot({ balanceCents: 30000, asOf: '2026-03-18T12:00:00+08:00' }),
  })
  assert.equal(ok.stale, false)
  assert.equal(ok.complete, true)
  assert.equal(ok.level, 'green')
  assert.equal(ok.snapshotAsOf, '2026-03-18T04:00:00.000Z')
  assert.deepEqual(ok.issues, [])
})

test('今日消费行 asOf 严格时刻：无偏移、纯日期或不存在日期使今日消费不明，不亮绿', () => {
  const invalidRowAsOfs = [
    '2026-03-18',
    '2026-03-18T12:00:00',
    '2026-03-18T12:00:00+0800',
    '2026-02-30T12:00:00Z',
    '2026-03-18T24:00:00Z',
    '2026-03-18T12:00:00+08:60',
  ]
  for (const asOf of invalidRowAsOfs) {
    const r = run({
      snapshot: baseSnapshot({
        balanceCents: 40000,
        todaySpend: [{ modelId: 'model-alpha', date: TODAY, amountCents: 800, asOf }],
      }),
    })
    assert.equal(r.todaySpendCents, null, asOf)
    assert.equal(r.complete, false, asOf)
    assert.equal(r.level, 'yellow', asOf)
    assert.equal(r.stale, false, asOf) // 快照本身新鲜，但行的同步时刻非法
    assert.ok(r.issues.includes(ISSUE.TODAY_SPEND_MISMATCH), asOf)
    assert.equal(r.todayReserveCents, 2000, asOf) // 留足今日份额
    assert.equal(r.freeCents, 20000, asOf)
  }

  // 同一时刻的合法 +08:00 表示与快照 Z 表示按毫秒相等接受。
  const ok = run({
    snapshot: baseSnapshot({
      todaySpend: [{ modelId: 'model-alpha', date: TODAY, amountCents: 800, asOf: '2026-03-18T12:00:00+08:00' }],
    }),
  })
  assert.equal(ok.todaySpendCents, 800)
  assert.equal(ok.complete, true)
  assert.deepEqual(ok.issues, [])
})
