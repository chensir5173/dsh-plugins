// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/alerts.test.mjs
// A09 预算预警去重状态机：触零进入、同日去重、次日再提醒、可信恢复重置、未知不重置、并发领取唯一、文件最小化。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  ALERT_STATE_SCHEMA_VERSION,
  emptyAlertState,
  sanitizeAlertState,
  decideObservation,
  applyObservation,
  createAlertStore,
} from '../src/alerts.js'
import { toBeijingDateKey } from '../src/calendar.js'

const BEIJING_NOW = Date.UTC(2026, 2, 18, 4, 0, 0) // 2026-03-18 12:00 北京时间
const STALE_AFTER_MS = 900_000

// 返工1：观察必须带与经济模型一致的 today/period/computedAt 才能参与风险判定。
function stamped(nowMs, budget) {
  const day = toBeijingDateKey(nowMs)
  return { ...budget, today: day, period: day.slice(0, 7), computedAt: new Date(nowMs).toISOString(), snapshotAsOf: new Date(nowMs).toISOString(), staleAfterMs: STALE_AFTER_MS }
}

function red(overrides = {}) {
  return { usable: true, level: 'red', trustworthy: true, period: '2026-03', gapCents: 4200, freeCents: -4200, currency: 'CNY', ...overrides }
}
function green(overrides = {}) {
  return { usable: true, level: 'green', trustworthy: true, period: '2026-03', gapCents: 0, freeCents: 990800, currency: 'CNY', ...overrides }
}
function yellow(overrides = {}) {
  return { usable: true, level: 'yellow', trustworthy: true, period: '2026-03', gapCents: 0, freeCents: 100, currency: 'CNY', ...overrides }
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'a09-alerts-'))
}

function makeStore(dir, options = {}) {
  return createAlertStore({ filePath: path.join(dir, 'alerts.json'), ...options })
}

const DETAIL = {
  'acme-balance': { label: 'Acme 虚构账单', gapCents: 4200, freeCents: -4200, currency: 'CNY' },
}

test('decideObservation/applyObservation：红进入风险，同账期重复红保留已提醒，未知不重置，可信恢复才重置，新账期重置', () => {
  assert.equal(decideObservation(red()), 'risk')
  assert.equal(decideObservation(green()), 'safe')
  assert.equal(decideObservation(yellow()), 'safe')
  assert.equal(decideObservation(red({ trustworthy: false })), 'risk')
  assert.equal(decideObservation(yellow({ trustworthy: false })), 'unknown')
  assert.equal(decideObservation(green({ usable: false })), 'unknown')
  assert.equal(decideObservation(null), 'unknown')
  assert.equal(decideObservation({ usable: true, level: 'unknown' }), 'unknown')

  let state = emptyAlertState()
  let step = applyObservation(state, 'acme-balance', red())
  assert.equal(step.changed, true)
  assert.deepEqual(step.state.sources['acme-balance'], { period: '2026-03', risk: true, alertedOn: null })
  assert.deepEqual(state, emptyAlertState(), '纯函数不修改入参')

  // 同账期重复红/不可信黄/未知都不改变风险区间与已提醒标记
  const claimed = { schemaVersion: 1, sources: { 'acme-balance': { period: '2026-03', risk: true, alertedOn: '2026-03-18' } } }
  for (const observation of [red(), yellow({ trustworthy: false }), red({ usable: false }), null]) {
    const next = applyObservation(claimed, 'acme-balance', observation)
    assert.equal(next.changed, false)
    assert.deepEqual(next.state.sources['acme-balance'], { period: '2026-03', risk: true, alertedOn: '2026-03-18' })
  }

  // 可信恢复（绿或黄）重置风险区间
  const safe = applyObservation(claimed, 'acme-balance', green())
  assert.equal(safe.changed, true)
  assert.deepEqual(safe.state.sources['acme-balance'], { period: '2026-03', risk: false, alertedOn: null })
  const safeYellow = applyObservation(claimed, 'acme-balance', yellow())
  assert.equal(safeYellow.changed, true)
  assert.equal(safeYellow.state.sources['acme-balance'].risk, false)

  // 恢复后再次触零：重新进入
  const again = applyObservation(safe.state, 'acme-balance', red())
  assert.deepEqual(again.state.sources['acme-balance'], { period: '2026-03', risk: true, alertedOn: null })

  // 新账期红：重置已提醒标记
  const newPeriod = applyObservation(claimed, 'acme-balance', red({ period: '2026-04' }))
  assert.deepEqual(newPeriod.state.sources['acme-balance'], { period: '2026-04', risk: true, alertedOn: null })

  // 无账期/非法来源：按未知处理
  assert.equal(applyObservation(claimed, 'acme-balance', red({ period: 'bad' })).changed, false)
  assert.equal(applyObservation(claimed, 'X', red()).changed, false)
})

test('状态清洗：版本不符、坏条目、未知字段一律丢弃', () => {
  assert.deepEqual(sanitizeAlertState(null), emptyAlertState())
  assert.deepEqual(sanitizeAlertState({ schemaVersion: 2, sources: {} }), emptyAlertState())
  const cleaned = sanitizeAlertState({
    schemaVersion: ALERT_STATE_SCHEMA_VERSION,
    sources: {
      'acme-balance': { period: '2026-03', risk: true, alertedOn: '2026-03-18', extra: 'x' },
      'bad id': { period: '2026-03', risk: true, alertedOn: null },
      'acme-min': { period: '2026-13', risk: true, alertedOn: null },
      'acme-two': { period: '2026-03', risk: 'yes', alertedOn: null },
    },
    raw: 'should drop',
  })
  assert.deepEqual(cleaned.sources, { 'acme-balance': { period: '2026-03', risk: true, alertedOn: '2026-03-18' } })
  assert.equal('raw' in cleaned, false)
})

test('提醒状态机全流程：进入一次、同日去重、次日再提醒、可信恢复后重新进入', async () => {
  const dir = tempDir()
  const store = makeStore(dir)
  const claim = (nowMs, extra = {}) => store.claim({ nowMs, alertsEnabled: true, resolveDetail: (id) => DETAIL[id], ...extra })

  // 尚未触零：无提醒
  assert.deepEqual((await claim(BEIJING_NOW)).alerts, [])

  // 首次触零：进入提醒一次
  await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW })
  const first = await claim(BEIJING_NOW)
  assert.equal(first.alerts.length, 1)
  assert.equal(first.alerts[0].reason, 'entered')
  assert.equal(first.alerts[0].level, 'red')
  assert.equal(first.alerts[0].sourceId, 'acme-balance')
  assert.equal(first.alerts[0].label, 'Acme 虚构账单')
  assert.equal(first.alerts[0].gapCents, 4200)
  assert.equal(first.alerts[0].currency, 'CNY')
  assert.equal(first.alerts[0].today, '2026-03-18')
  assert.equal(first.state.sources['acme-balance'].alertedOn, '2026-03-18')

  // 同日再次观察红/领取：不重复
  await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW + 1000, red()), nowMs: BEIJING_NOW + 1000 })
  assert.deepEqual((await claim(BEIJING_NOW + 60_000)).alerts, [])

  // 次日（北京时间 2026-03-19 00:00:00）：持续风险再提醒一次，随后同日去重
  const nextDay = Date.UTC(2026, 2, 18, 16, 0, 0)
  const second = await claim(nextDay)
  assert.equal(second.alerts.length, 1)
  assert.equal(second.alerts[0].reason, 'next-day')
  assert.equal(second.alerts[0].today, '2026-03-19')
  assert.deepEqual((await claim(nextDay + 3_600_000)).alerts, [])

  // 不可信黄/未知不重置、不再提醒
  await store.observe({ sourceId: 'acme-balance', budget: stamped(nextDay + 1000, yellow({ trustworthy: false })), nowMs: nextDay + 1000 })
  assert.deepEqual((await claim(nextDay + 120_000)).alerts, [])

  // 可信恢复：重置区间
  const recovered = await store.observe({ sourceId: 'acme-balance', budget: stamped(nextDay + 2000, green()), nowMs: nextDay + 2000 })
  assert.equal(recovered.changed, true)
  assert.equal(recovered.state.sources['acme-balance'].risk, false)
  assert.equal(recovered.state.sources['acme-balance'].alertedOn, null)

  // 恢复后再次触零：重新按 entered 提醒
  await store.observe({ sourceId: 'acme-balance', budget: stamped(nextDay + 3000, red()), nowMs: nextDay + 3000 })
  const reentered = await claim(nextDay + 4000)
  assert.equal(reentered.alerts.length, 1)
  assert.equal(reentered.alerts[0].reason, 'entered')
})

test('alertsEnabled=false 不提醒也不标记；恢复启用后仍可领取', async () => {
  const dir = tempDir()
  const store = makeStore(dir)
  await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW })
  const disabled = await store.claim({ nowMs: BEIJING_NOW, alertsEnabled: false, resolveDetail: (id) => DETAIL[id] })
  assert.deepEqual(disabled.alerts, [])
  assert.equal(store.read().sources['acme-balance'].alertedOn, null)
  const enabled = await store.claim({ nowMs: BEIJING_NOW + 1000, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })
  assert.equal(enabled.alerts.length, 1)
  assert.equal(enabled.alerts[0].reason, 'entered')
})

test('resolveDetail 为 null（当前不再可信红）时不发放也不标记', async () => {
  const dir = tempDir()
  const store = makeStore(dir)
  await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW })
  const none = await store.claim({ nowMs: BEIJING_NOW, alertsEnabled: true, resolveDetail: () => null })
  assert.deepEqual(none.alerts, [])
  assert.equal(store.read().sources['acme-balance'].alertedOn, null)
  const later = await store.claim({ nowMs: BEIJING_NOW + 1000, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })
  assert.equal(later.alerts.length, 1)
})

test('状态文件只含最小去重字段、原子写入无临时残留、损坏按空状态处理、remove 清理', async () => {
  const dir = tempDir()
  const store = makeStore(dir)
  await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW })
  await store.claim({ nowMs: BEIJING_NOW, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })
  const raw = fs.readFileSync(store.filePath, 'utf8')
  const parsed = JSON.parse(raw)
  assert.deepEqual(parsed, {
    schemaVersion: 1,
    sources: { 'acme-balance': { period: '2026-03', risk: true, alertedOn: '2026-03-18' } },
  })
  for (const forbidden of ['acme-token', 'fake-secret', 'billing.example.test', '4200', '自由', 'token']) {
    assert.equal(raw.includes(forbidden), false, `alert state must not contain ${forbidden}`)
  }
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.endsWith('.tmp')), [])

  // 并发读不会被写坏：通过多实例同时领取验证锁互斥
  const removed = await store.remove('acme-balance')
  assert.equal(removed.changed, true)
  assert.deepEqual(store.read().sources, {})
  assert.equal((await store.remove('acme-balance')).changed, false)
  assert.equal((await store.remove('unknown-source')).changed, false)

  // 损坏文件：按空状态处理，不认为是恢复但也不发放提醒
  fs.writeFileSync(store.filePath, '{not-json', 'utf8')
  assert.deepEqual(store.read(), emptyAlertState())
  await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW })
  assert.equal(store.read().sources['acme-balance'].risk, true)
})

test('跨会话并发领取：多个独立 store 实例同时 claim 只有一次拿到提醒', async () => {
  const dir = tempDir()
  const first = makeStore(dir)
  await first.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW })
  const stores = Array.from({ length: 6 }, () => makeStore(dir))
  const results = await Promise.all(stores.map((store) => store.claim({
    nowMs: BEIJING_NOW,
    alertsEnabled: true,
    resolveDetail: (id) => DETAIL[id],
  })))
  const winners = results.filter((result) => result.alerts.length > 0)
  assert.equal(winners.length, 1)
  assert.equal(winners[0].alerts[0].reason, 'entered')
  assert.equal(first.read().sources['acme-balance'].alertedOn, '2026-03-18')
  assert.equal((await first.claim({ nowMs: BEIJING_NOW + 1000, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })).alerts.length, 0)
})

test('北京时间跨日边界：UTC 16:00 才进入次日；23:59 仍属当日', async () => {
  const dir = tempDir()
  const store = makeStore(dir)
  const dayStart = Date.UTC(2026, 2, 17, 16, 30, 0) // 北京 2026-03-18 00:30
  await store.observe({ sourceId: 'acme-balance', budget: stamped(dayStart, red()), nowMs: dayStart })
  const first = await store.claim({ nowMs: dayStart, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })
  assert.equal(first.alerts.length, 1)
  assert.equal(first.alerts[0].today, '2026-03-18')

  const sameDayLate = Date.UTC(2026, 2, 18, 15, 59, 0) // 北京 2026-03-18 23:59
  assert.deepEqual((await store.claim({ nowMs: sameDayLate, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })).alerts, [])

  const nextDayStart = Date.UTC(2026, 2, 18, 16, 0, 0) // 北京 2026-03-19 00:00
  const next = await store.claim({ nowMs: nextDayStart, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })
  assert.equal(next.alerts.length, 1)
  assert.equal(next.alerts[0].today, '2026-03-19')
  assert.equal(next.alerts[0].reason, 'next-day')
})

test('非法来源 id 拒绝，锁超时抛出 alert-state-locked', async () => {
  const dir = tempDir()
  const store = makeStore(dir, { lockTimeoutMs: 40, staleLockMs: 60_000, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) })
  await assert.rejects(store.observe({ sourceId: 'BAD SOURCE', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW }), (error) => error.code === 'invalid-source-id')
  fs.mkdirSync(store.lockDir, { recursive: true })
  await assert.rejects(store.claim({ nowMs: BEIJING_NOW, alertsEnabled: true }), (error) => error.code === 'alert-state-locked')
  fs.rmdirSync(store.lockDir)
})

// ———————————————————————— 返工1：时效纵深（stale 不算风险、观察按 nowMs 重判） ————————————————————————

test('返工1：stale 预算不算风险也不算恢复；applyObservation 按 nowMs 拒绝过期/未来/跨日/跨月观察', () => {
  assert.equal(decideObservation(red({ stale: true })), 'unknown')
  assert.equal(decideObservation(red({ stale: true, trustworthy: false })), 'unknown')
  assert.equal(decideObservation(green({ stale: true })), 'unknown')

  const claimed = { schemaVersion: 1, sources: { 'acme-balance': { period: '2026-03', risk: true, alertedOn: '2026-03-18' } } }
  const base = stamped(BEIJING_NOW, red())

  // 16 分钟后才应用旧观察：computedAt 已超 staleAfterMs → 未知，不改变风险区间与已提醒标记
  const staleApplied = applyObservation(claimed, 'acme-balance', base, BEIJING_NOW + 16 * 60_000)
  assert.equal(staleApplied.changed, false)
  assert.equal(staleApplied.decision, 'unknown')
  assert.deepEqual(staleApplied.state.sources['acme-balance'], claimed.sources['acme-balance'])

  // 缺失/非法/未来 computedAt 一律未知
  for (const bad of [
    { ...base, computedAt: undefined },
    { ...base, computedAt: 'not-a-date' },
    { ...base, computedAt: new Date(BEIJING_NOW + 60_000).toISOString() },
  ]) {
    assert.equal(applyObservation(claimed, 'acme-balance', bad, BEIJING_NOW).decision, 'unknown')
    assert.equal(applyObservation(claimed, 'acme-balance', bad, BEIJING_NOW).changed, false)
  }

  // 跨日 / 跨月：旧 today/period 不参与判定
  const nextDay = Date.UTC(2026, 2, 18, 16, 10, 0) // 北京 2026-03-19 00:10
  assert.equal(applyObservation(claimed, 'acme-balance', base, nextDay).decision, 'unknown')
  assert.equal(applyObservation(claimed, 'acme-balance', base, nextDay).changed, false)
  const nextMonth = Date.UTC(2026, 3, 1, 0, 10, 0) // 北京 2026-04-01 00:10
  assert.equal(applyObservation(claimed, 'acme-balance', base, nextMonth).decision, 'unknown')
  assert.equal(applyObservation(claimed, 'acme-balance', base, nextMonth).changed, false)

  // 未超时且 today/period 一致：参与判定
  assert.equal(applyObservation(claimed, 'acme-balance', base, BEIJING_NOW + 60_000).decision, 'risk')
})

test('返工1：store.observe 按 nowMs 重判时效；跨月旧账期状态绝不发放也不标记领取', async () => {
  const dir = tempDir()
  const store = makeStore(dir)
  // 16 分钟后的旧红观察 → unknown，不进入风险
  const staleObs = await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW + 16 * 60_000 })
  assert.equal(staleObs.decision, 'unknown')
  assert.equal(staleObs.changed, false)
  assert.deepEqual(store.read().sources, {})

  // 跨日旧观察同样不进入风险
  const nextDayLater = await store.observe({
    sourceId: 'acme-balance',
    budget: stamped(BEIJING_NOW, red()),
    nowMs: Date.UTC(2026, 2, 18, 16, 10, 0),
  })
  assert.equal(nextDayLater.decision, 'unknown')
  assert.deepEqual(store.read().sources, {})

  // 正常红进入风险（尚未领取）
  await store.observe({ sourceId: 'acme-balance', budget: stamped(BEIJING_NOW, red()), nowMs: BEIJING_NOW })
  assert.equal(store.read().sources['acme-balance'].risk, true)

  // 跨月后：旧账期 2026-03 的风险状态即使 resolveDetail 返回详情也不发放、不标记
  const nextMonth = Date.UTC(2026, 3, 1, 0, 10, 0) // 北京 2026-04-01 00:10
  assert.equal(toBeijingDateKey(nextMonth), '2026-04-01')
  const crossMonthClaim = await store.claim({ nowMs: nextMonth, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })
  assert.deepEqual(crossMonthClaim.alerts, [])
  assert.equal(crossMonthClaim.changed, false)
  assert.equal(store.read().sources['acme-balance'].alertedOn, null)
})

// ———————————————————————— 返工R2：观察按 snapshotAsOf 与 computedAt 双时效 ————————————————————————

test('返工R2：观察同时校验 snapshotAsOf 与 computedAt；14 分钟旧快照再过 61 秒或 asOf 缺失/非法/未来一律拒绝', async () => {
  const claimed = { schemaVersion: 1, sources: { 'acme-balance': { period: '2026-03', risk: true, alertedOn: '2026-03-18' } } }
  // asOf 比 now 早 14 分钟，computedAt 新鲜
  const base = { ...stamped(BEIJING_NOW, red()), snapshotAsOf: new Date(BEIJING_NOW - 14 * 60_000).toISOString() }
  // 14 分钟旧 + 当前计算：仍有效，保持风险区间
  assert.equal(applyObservation(claimed, 'acme-balance', base, BEIJING_NOW).decision, 'risk')
  // 再过 61 秒：asOf 年龄 15 分 1 秒 → 未知，不改变风险区间与已提醒标记
  const aged = applyObservation(claimed, 'acme-balance', base, BEIJING_NOW + 61_000)
  assert.equal(aged.decision, 'unknown')
  assert.equal(aged.changed, false)
  assert.deepEqual(aged.state.sources['acme-balance'], claimed.sources['acme-balance'])

  // computedAt 新鲜但 snapshotAsOf 缺失/非法/未来/超龄 → 未知（14 分钟旧已接近边界，再多 1ms 也不放行）
  for (const bad of [
    undefined,
    null,
    '',
    'not-a-date',
    42,
    new Date(BEIJING_NOW + 1).toISOString(),
    new Date(BEIJING_NOW - 900_001).toISOString(),
  ]) {
    const applied = applyObservation(claimed, 'acme-balance', { ...base, snapshotAsOf: bad }, BEIJING_NOW)
    assert.equal(applied.decision, 'unknown', `snapshotAsOf=${String(bad)} 必须被拒绝`)
    assert.equal(applied.changed, false)
  }
  // snapshotAsOf 新鲜但 computedAt 超龄/未来 → 未知
  for (const bad of [
    new Date(BEIJING_NOW - 900_001).toISOString(),
    new Date(BEIJING_NOW + 1).toISOString(),
  ]) {
    const applied = applyObservation(claimed, 'acme-balance', { ...base, snapshotAsOf: new Date(BEIJING_NOW).toISOString(), computedAt: bad }, BEIJING_NOW)
    assert.equal(applied.decision, 'unknown', `computedAt=${bad} 必须被拒绝`)
    assert.equal(applied.changed, false)
  }

  // store.observe：14 分钟旧快照在 61 秒后调用 → 不进入风险、不发放、不写 alertedOn
  const dir = tempDir()
  const store = makeStore(dir)
  const staleObs = await store.observe({ sourceId: 'acme-balance', budget: base, nowMs: BEIJING_NOW + 61_000 })
  assert.equal(staleObs.decision, 'unknown')
  assert.equal(staleObs.changed, false)
  assert.deepEqual(store.read().sources, {})
  const claimAfter = await store.claim({ nowMs: BEIJING_NOW + 61_000, alertsEnabled: true, resolveDetail: (id) => DETAIL[id] })
  assert.deepEqual(claimAfter.alerts, [])
  assert.equal(claimAfter.changed, false)

  // 补：asOf 缺失的历史观察即使 computedAt/today/period 一致也不进入风险
  const missingAsOf = { ...stamped(BEIJING_NOW, red()) }
  delete missingAsOf.snapshotAsOf
  const missingObs = await store.observe({ sourceId: 'acme-balance', budget: missingAsOf, nowMs: BEIJING_NOW })
  assert.equal(missingObs.decision, 'unknown')
  assert.deepEqual(store.read().sources, {})
})
