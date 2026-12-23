// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/host.test.mjs
// A09 宿主接线集成测试：真实 A05 reader + A03 computeBudget + 提醒状态机 + 刷新调度 + 宿主 HTTP 路由。
// 仅使用虚构声明/虚构域名/虚构凭据；不访问网络、不读真实凭据或真实 profile。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TransportError } from '../src/transport.js'
import { budgetValidityReason } from '../src/refresh.js'
import { bindingDigest, parseSourceDeclaration } from '../src/sources.js'
import {
  name,
  HTTP_PREFIX,
  PLUGIN_HEADER,
  PLUGIN_HEADER_VALUE,
  AUTHORIZATIONS_FILE,
  DEFAULT_STALE_AFTER_MS,
  credentialKeyForRef,
  createQuotaCredentialResolver,
  createStatusTransport,
  mapSettings,
  createQuotaGuard,
  createHttpHandler,
  registerHttp,
  apply,
} from '../src/index.js'

const NOW_MS = Date.UTC(2026, 2, 18, 4, 0, 0)
const NOW_ISO = '2026-03-18T04:00:00.000Z'
const SECRET = 'fake-secret-token'
const TARGET = 'https://billing.example.test'
const SOURCE_ID = 'acme-balance'
const DAY_MS = 24 * 60 * 60 * 1000

// R2：用户确认的绑定摘要。旧实现无 bindingDigest 字段时回退标准声明摘要（旧 authorize 忽略多余参数）。
const STANDARD_BINDING = bindingDigest(parseSourceDeclaration(declaration()))
function confirmBinding(guard, id = SOURCE_ID) {
  const state = guard.getState()
  const view = state && Array.isArray(state.sources) ? state.sources.find((item) => item.id === id) : null
  if (view && typeof view.bindingDigest === 'string' && /^[0-9a-f]{64}$/.test(view.bindingDigest)) return view.bindingDigest
  return STANDARD_BINDING
}

function tempDir(prefix = 'a09-host-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

function declaration(overrides = {}) {
  return {
    schemaVersion: 1,
    id: SOURCE_ID,
    label: 'Acme 虚构账单',
    target: TARGET,
    path: '/v1/quota',
    networkPolicy: 'trusted',
    timeoutMs: 5000,
    credential: { ref: 'quota/acme-token', header: 'Authorization', prefix: 'Bearer ' },
    mapping: {
      balance: { path: 'data.wallet.available', unit: 'major' },
      currency: 'data.wallet.currency',
      period: 'data.billing.period',
      asOf: { path: 'data.fetched_at', format: 'iso8601' },
      monthSpend: { path: 'data.wallet.month_spent', unit: 'minor' },
      todaySpend: {
        path: 'data.usage.items',
        models: ['model-alpha', 'model-beta'],
        id: 'id',
        model: 'model',
        date: 'day',
        amount: { path: 'cost', unit: 'major' },
        currency: 'currency',
      },
    },
    ...overrides,
  }
}

const YEAR_2026 = { schemaVersion: 1, year: 2026, holidays: [], workdays: [] }

function makeStore({ sources = [{ name: 'acme.json', value: declaration() }], calendars = [{ name: '2026.json', value: YEAR_2026 }] } = {}) {
  const calls = []
  const state = { sources, calendars }
  return {
    calls,
    state,
    setSources(next) {
      state.sources = next
    },
    listResources(id, resource) {
      calls.push({ id, resource })
      if (id !== 'ai-quota-guard') throw new Error(`unexpected feature id: ${id}`)
      if (resource === 'sources') {
        return {
          id,
          resource,
          items: state.sources.map((entry) => ({ name: entry.name, size: 1, text: '{}', value: entry.value })),
          errors: [],
        }
      }
      if (resource === 'calendars') {
        return {
          id,
          resource,
          items: state.calendars.map((entry) => ({ name: entry.name, size: 1, text: '{}', value: entry.value })),
          errors: [],
        }
      }
      throw new Error(`unexpected resource: ${resource}`)
    },
  }
}

function settings(overrides = {}) {
  return {
    monthlyBudgetCents: 500000,
    dailyGuaranteeCents: 1000,
    yellowBufferCents: 100,
    personalLimitCents: null,
    guaranteeModels: ['model-alpha'],
    alertsEnabled: true,
    showSidebar: true,
    showComposer: true,
    ...overrides,
  }
}

function buildPayload({ balance = '10000.00', asOf = NOW_ISO, period = '2026-03', day = '2026-03-18' } = {}) {
  return {
    data: {
      wallet: { available: balance, currency: 'CNY', month_spent: 0 },
      billing: { period },
      fetched_at: asOf,
      usage: {
        items: [
          { id: 'row-1', model: 'model-alpha', day, cost: '8.00', currency: 'CNY' },
          { id: 'row-2', model: 'model-beta', day, cost: '7.50', currency: 'CNY' },
          { id: 'row-3', model: 'model-gamma', day, cost: '99999.99', currency: 'USD' },
        ],
      },
    },
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function manualClock(startMs = NOW_MS) {
  const state = { nowMs: startMs }
  return {
    state,
    now: () => state.nowMs,
    advance(ms) {
      state.nowMs += ms
    },
    set(ms) {
      state.nowMs = ms
    },
  }
}

function isoOf(clock) {
  return new Date(clock.state.nowMs).toISOString()
}

function beijingDayOf(clock) {
  return new Date(clock.state.nowMs + 8 * 3600 * 1000).toISOString().slice(0, 10)
}

function payloadAtClock(clock, scenario) {
  const day = beijingDayOf(clock)
  return buildPayload({ balance: scenario.balance, asOf: isoOf(clock), period: day.slice(0, 7), day })
}

function timerSpy() {
  const timers = []
  let seq = 0
  return {
    timers,
    setTimer(fn, ms) {
      // 单次定时器：触发后即不再处于活动状态（与真实 setTimeout 语义一致）。
      const handle = {
        id: ++seq,
        ms,
        cleared: false,
        fn: () => {
          handle.cleared = true
          return fn()
        },
      }
      timers.push(handle)
      return handle
    },
    clearTimer(handle) {
      if (handle) handle.cleared = true
    },
    active() {
      return timers.filter((t) => !t.cleared)
    },
  }
}

function makeCredentials(record = { kind: 'api-key', key: SECRET }) {
  const calls = []
  let current = record
  return {
    calls,
    setRecord(next) {
      current = next
    },
    async readRecord(key) {
      calls.push(key)
      return current
    },
    async resolve() {
      throw new Error('credentials.resolve must not be called')
    },
    get() {
      throw new Error('credentials.get must not be called')
    },
  }
}

function makeFetch(handler) {
  const calls = []
  async function fetchImpl(url, init) {
    calls.push({ url, init })
    return handler(url, init, calls.length - 1)
  }
  return { fetchImpl, calls }
}

async function waitFor(predicate, timeoutMs = 2000) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('waitFor timeout')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

/**
 * 组装一个完整的 A09 守卫：真实 A05/A03 + 注入的虚构传输/凭据/时钟/定时器。
 * fetchHandler 可控制成功/失败/挂起；默认按当前时钟返回与账期/日期一致的成功响应。
 */
function setup(options = {}) {
  const clock = options.clock || manualClock()
  const timers = options.timers || timerSpy()
  const store = options.store || makeStore()
  const profileDir = options.profileDir || tempDir()
  const credentials = 'credentials' in options ? options.credentials : makeCredentials()
  const scenario = options.scenario || { balance: '10000.00' }
  const defaultHandler = () => jsonResponse(payloadAtClock(clock, scenario))
  const fetch = makeFetch(options.fetchHandler || defaultHandler)
  const guardOptions = {
    store,
    profileDir,
    settings: settings(options.settingsOverrides || {}),
    credentials,
    fetchImpl: options.noFetch ? undefined : fetch.fetchImpl,
    trustedNetwork: 'trustedNetwork' in options ? options.trustedNetwork : () => true,
    now: clock.now,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  }
  if (options.withoutCredentials) guardOptions.credentials = undefined
  const guard = createQuotaGuard({ ...guardOptions, ...(options.guardOptions || {}) })
  return { guard, store, clock, timers, fetch, credentials, profileDir, scenario }
}

function makeRes() {
  const res = {
    statusCode: 0,
    headers: {},
    text: '',
    body: null,
    ended: false,
  }
  res.setHeader = (key, value) => {
    res.headers[key.toLowerCase()] = value
  }
  res.end = (chunk) => {
    res.ended = true
    res.text = chunk === undefined ? '' : String(chunk)
    try {
      res.body = JSON.parse(res.text)
    } catch {
      res.body = null
    }
  }
  return res
}

async function httpRequest(guard, { method = 'GET', urlPath, body, headers = {} } = {}) {
  const merged = {
    host: '127.0.0.1:3080',
    [PLUGIN_HEADER]: PLUGIN_HEADER_VALUE,
    ...headers,
  }
  for (const key of Object.keys(merged)) {
    if (merged[key] === undefined) delete merged[key]
  }
  const req = { method, url: `${HTTP_PREFIX}${urlPath}`, headers: merged }
  if (body !== undefined) req.body = body
  const res = makeRes()
  await createHttpHandler(guard)(req, res)
  return res
}

// ———————————————————————— 1. 凭据解析与状态映射 ————————————————————————

test('凭据解析只走专属 owner scope 的 credentials.readRecord(dsh-ai-quota-guard/<id>)，不回退 resolve/env，非法引用与异常记录一律拒绝', async () => {
  const creds = makeCredentials()
  const resolve = createQuotaCredentialResolver(creds)
  assert.equal(await resolve('quota/acme-token'), SECRET)
  assert.deepEqual(creds.calls, ['dsh-ai-quota-guard/acme-token'])

  const rejectedRefs = ['env:ACME_TOKEN', 'quota/../x', 'quota/Acme', 'quota/', 'quota', 'vault/acme-token', '', 'quota/' + 'a'.repeat(70), null, 42, undefined]
  for (const bad of rejectedRefs) {
    await assert.rejects(resolve(bad), (error) => error.code === 'credential-unavailable')
  }
  assert.equal(creds.calls.length, 1, '非法引用不得触达凭据服务')

  await assert.rejects(createQuotaCredentialResolver(null)('quota/acme-token'), (error) => error.code === 'credential-unavailable')
  await assert.rejects(createQuotaCredentialResolver({})('quota/acme-token'), (error) => error.code === 'credential-unavailable')

  const badRecords = [
    undefined,
    null,
    { kind: 'grant', payload: { key: SECRET } },
    { kind: 'api-key' },
    { kind: 'api-key', key: '' },
    { kind: 'api-key', key: 'has space' },
    { kind: 'api-key', key: 'a\u0000b' },
    { kind: 'api-key', key: 'x'.repeat(4097) },
    { kind: 'api-key', key: SECRET, env: { ACME_TOKEN: SECRET } },
  ]
  for (const record of badRecords) {
    const resolver = createQuotaCredentialResolver({ async readRecord() { return record } })
    await assert.rejects(resolver('quota/acme-token'), (error) => error.code === 'credential-unavailable' && !error.message.includes(SECRET))
  }

  const failing = createQuotaCredentialResolver({
    async readRecord() {
      throw new Error(`read failed for ${SECRET}`)
    },
  })
  await assert.rejects(failing('quota/acme-token'), (error) => error.code === 'credential-unavailable' && !error.message.includes(SECRET) && !error.message.includes('read failed'))
})

test('createStatusTransport 将 401/403 归为 auth-failed、429 归为 rate-limited，其余原样透传', async () => {
  const expectCode = async (message, expected) => {
    const transport = createStatusTransport({ async get() { throw new TransportError('http-status', message) } })
    await assert.rejects(transport.get({}), (error) => error instanceof TransportError && error.code === expected)
  }
  await expectCode('HTTP status 401', 'auth-failed')
  await expectCode('HTTP status 403', 'auth-failed')
  await expectCode('HTTP status 429', 'rate-limited')
  await expectCode('HTTP status 500', 'http-status')
  await expectCode('HTTP status 404', 'http-status')

  const statusTransport = createStatusTransport({ async get() { throw new TransportError('http-status', 'HTTP status 403') } })
  await assert.rejects(statusTransport.get({}), (error) => error.code === 'auth-failed')
  const authHeader = createStatusTransport({ async get() { throw new TransportError('http-status', 'HTTP status 401') } })
  await assert.rejects(authHeader.get({}), (error) => error.code === 'auth-failed')
  const rate = createStatusTransport({ async get() { throw new TransportError('http-status', 'HTTP status 429') } })
  await assert.rejects(rate.get({}), (error) => error.code === 'rate-limited')

  assert.equal(createStatusTransport(null), null)
  assert.equal(createStatusTransport({}), null)

  const okResponse = { status: 200, text: '{}', byteLength: 2 }
  const passthrough = createStatusTransport({ async get() { return okResponse } })
  assert.deepEqual(await passthrough.get({}), okResponse)

  const plain = createStatusTransport({ async get() { throw new Error('boom') } })
  await assert.rejects(plain.get({}), (error) => error.message === 'boom')
})

test('mapSettings 映射配置默认值、个人上限与提醒开关', () => {
  const defaults = mapSettings(undefined)
  assert.equal(defaults.config.monthlyBudgetCents, 500000)
  assert.equal(defaults.config.dailyFloorCents, 2000)
  assert.equal(defaults.config.yellowBufferCents, 10000)
  assert.equal(defaults.config.currency, 'CNY')
  assert.equal(defaults.config.staleAfterMs, DEFAULT_STALE_AFTER_MS)
  assert.deepEqual(defaults.config.personalLimit, { enabled: false, limitCents: 0 })
  assert.deepEqual(defaults.models, [])
  assert.equal(defaults.alertsEnabled, true)
  assert.equal(defaults.enabled, true)
  assert.equal(defaults.showSidebar, true)
  assert.equal(defaults.showComposer, true)
  assert.equal(defaults.sessionPanelMode, 'compact')

  const custom = mapSettings({ monthlyBudgetCents: 123456, dailyGuaranteeCents: 3000, yellowBufferCents: 500, personalLimitCents: 7777, guaranteeModels: ['model-alpha', 'model-beta'], alertsEnabled: false, sessionPanelMode: 'detailed', showSidebar: false, showComposer: true, enabled: false })
  assert.equal(custom.config.monthlyBudgetCents, 123456)
  assert.equal(custom.config.dailyFloorCents, 3000)
  assert.equal(custom.config.yellowBufferCents, 500)
  assert.deepEqual(custom.config.personalLimit, { enabled: true, limitCents: 7777 })
  assert.deepEqual(custom.models, ['model-alpha', 'model-beta'])
  assert.equal(custom.alertsEnabled, false)
  assert.equal(custom.showSidebar, false)
  assert.equal(custom.showComposer, true)
  assert.equal(custom.sessionPanelMode, 'detailed')
  assert.equal(custom.enabled, false)
})

// ———————————————————————— 2. 可信信号/能力缺失 fail-closed ————————————————————————

test('可信信号或受控传输缺失即拒绝：不请求、进入 sleeping、列出 gaps；apply 默认同效且不触碰全局 fetch', async () => {
  const globalFetchBefore = globalThis.fetch
  let globalFetchCalls = 0
  globalThis.fetch = () => {
    globalFetchCalls += 1
    throw new Error('global fetch must not be used')
  }
  try {
    // 1) 仅 store/profileDir（真实宿主第三参形态）→ 安全休眠
    const credentials = makeCredentials()
    const sparse = createQuotaGuard({ store: makeStore(), profileDir: tempDir(), credentials, settings: settings() })
    const summary = await sparse.trigger('startup')
    assert.equal(summary.skipped, 'transport-unavailable')
    const sparseState = sparse.getState()
    assert.equal(sparseState.ok, false)
    assert.equal(sparseState.phase, 'sleeping')
    assert.equal(sparseState.reason, 'transport-unavailable')
    assert.deepEqual(sparseState.gaps, ['transport-unavailable', 'network-signal-unavailable'])
    assert.deepEqual(sparseState.capabilities, { transport: false, networkSignal: false, credentialReader: true, stateStore: true })
    assert.deepEqual(sparseState.sources, [])
    assert.equal(sparseState.alertsEnabled, true)
    await sparse.authorize(SOURCE_ID, confirmBinding(sparse))
    await sparse.whenIdle()
    const sparseAfter = sparse.getState()
    assert.equal(sparseAfter.phase, 'sleeping')
    assert.equal(sparseAfter.sources.every((item) => item.budget === null && item.fetchedAt === null), true, '无能力时不会刷新/展示预算')
    assert.equal(globalFetchCalls, 0)
    sparse.dispose()

    // 2) 有传输但无可信信号 → 仍休眠，不 fetch
    const fetchA = makeFetch(() => jsonResponse(buildPayload()))
    const noSignal = createQuotaGuard({
      store: makeStore(),
      profileDir: tempDir(),
      credentials,
      settings: settings(),
      fetchImpl: fetchA.fetchImpl,
    })
    const summaryA = await noSignal.trigger('startup')
    assert.equal(summaryA.skipped, 'network-signal-unavailable')
    const stateA = noSignal.getState()
    assert.equal(stateA.ok, false)
    assert.equal(stateA.phase, 'sleeping')
    assert.equal(stateA.reason, 'network-signal-unavailable')
    assert.deepEqual(stateA.gaps, ['network-signal-unavailable'])
    assert.equal(fetchA.calls.length, 0)
    assert.equal(globalFetchCalls, 0)
    noSignal.dispose()

    // 3) 有信号函数但明确返回 false / 抛异常 → network-untrusted，不 fetch
    for (const trustedNetwork of [() => false, () => { throw new Error('probe failed') }, () => 'yes']) {
      const fetchB = makeFetch(() => jsonResponse(buildPayload()))
      const untrusted = createQuotaGuard({
        store: makeStore(),
        profileDir: tempDir(),
        credentials,
        settings: settings(),
        fetchImpl: fetchB.fetchImpl,
        trustedNetwork,
      })
      const summaryB = await untrusted.trigger('startup')
      assert.equal(summaryB.skipped, 'network-untrusted')
      const stateB = untrusted.getState()
      assert.equal(stateB.ok, false)
      assert.equal(stateB.phase, 'sleeping')
      assert.equal(stateB.reason, 'network-untrusted')
      assert.equal(stateB.trusted, false)
      assert.equal(fetchB.calls.length, 0)
      untrusted.dispose()
    }
    assert.equal(globalFetchCalls, 0)

    // 4) 缺 store/profileDir → 安全降级控制器
    const unavailable = createQuotaGuard({ settings: settings() })
    assert.equal(unavailable.getState().ok, false)
    await assert.rejects(unavailable.authorize(SOURCE_ID, confirmBinding(unavailable)), (error) => error.code === 'host-unavailable')

    // 5) 凭据服务缺失 → 授权后刷新得到 credential-unavailable，不发请求
    const fetchC = makeFetch(() => jsonResponse(buildPayload()))
    const noCreds = createQuotaGuard({
      store: makeStore(),
      profileDir: tempDir(),
      settings: settings(),
      fetchImpl: fetchC.fetchImpl,
      trustedNetwork: () => true,
      now: () => NOW_MS,
    })
    await noCreds.authorize(SOURCE_ID, confirmBinding(noCreds))
    await noCreds.whenIdle()
    const credView = noCreds.getState().sources.find((item) => item.id === SOURCE_ID)
    assert.equal(credView.status, 'auth-failed')
    assert.equal(credView.failure.code, 'credential-unavailable')
    assert.equal(credView.authBlocked, true)
    assert.equal(credView.budget, null)
    assert.equal(fetchC.calls.length, 0)
    noCreds.dispose()
  } finally {
    globalThis.fetch = globalFetchBefore
  }
})

// ———————————————————————— 3. 授权→绿→红→提醒→恢复→撤权→跨会话次日 ————————————————————————

test('全链路：授权后刷新绿→红进入提醒→同日去重→可信恢复重置→再触零再提醒→跨会话同日不去重→次日再提醒→撤权清状态', async () => {
  const scenario = { balance: '10000.00' }
  const clock = manualClock()
  const profileDir = tempDir()
  const env = setup({ clock, profileDir, scenario })
  const { guard, fetch, credentials } = env

  // 未授权启动：不请求、不展示
  const startup = await guard.trigger('startup')
  await guard.whenIdle()
  assert.deepEqual(startup.started, [])
  let state = guard.getState()
  assert.equal(state.ok, true)
  assert.equal(state.phase, 'active')
  assert.equal(state.today, '2026-03-18')
  assert.equal(fetch.calls.length, 0)
  assert.equal(credentials.calls.length, 0)
  assert.equal(state.sources.length, 1)
  assert.equal(state.sources[0].authorized, false)
  assert.equal(state.sources[0].status, 'unauthorized')
  assert.equal(state.sources[0].budget, null)

  // 授权 → 自动刷新：绿
  const authSummary = await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.ok(authSummary.started.includes(SOURCE_ID))
  assert.equal(fetch.calls.length, 1)
  assert.equal(fetch.calls[0].url, `${TARGET}/v1/quota`)
  assert.equal(fetch.calls[0].init.method, 'GET')
  assert.equal(fetch.calls[0].init.headers.Authorization, `Bearer ${SECRET}`)
  assert.deepEqual(credentials.calls, ['dsh-ai-quota-guard/acme-token'])
  const authFile = path.join(profileDir, '.plugin-manager', 'ai-quota-guard', AUTHORIZATIONS_FILE)
  const storedAuth = JSON.parse(fs.readFileSync(authFile, 'utf8'))
  assert.equal(storedAuth.length, 1)
  assert.equal(storedAuth[0].sourceId, SOURCE_ID)
  assert.match(storedAuth[0].binding, /^[0-9a-f]{64}$/)
  assert.equal(fs.readFileSync(authFile, 'utf8').includes(SECRET), false)

  state = guard.getState()
  let view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, true)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'green')
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.trustworthy, true)
  assert.equal(view.budget.currency, 'CNY')
  assert.equal(view.budget.balanceCents, 1000000)
  assert.equal(view.budget.gapCents, 0)
  assert.equal(state.display.panelMode, 'compact')
  assert.equal('sidebar' in state.display, false)
  assert.equal(state.display.composer, true)

  // 绿时领取提醒：无
  let claim = await guard.claimAlerts()
  assert.deepEqual(claim.alerts, [])

  // 转红 → manual 立即刷新
  scenario.balance = '50.00'
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.level, 'red')
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.freeCents, -4200)
  assert.equal(view.budget.gapCents, 4200)

  claim = await guard.claimAlerts()
  assert.equal(claim.alerts.length, 1)
  assert.equal(claim.alerts[0].sourceId, SOURCE_ID)
  assert.equal(claim.alerts[0].label, 'Acme 虚构账单')
  assert.equal(claim.alerts[0].reason, 'entered')
  assert.equal(claim.alerts[0].gapCents, 4200)
  assert.equal(claim.alerts[0].freeCents, -4200)
  assert.equal(claim.alerts[0].currency, 'CNY')
  assert.equal(claim.alerts[0].period, '2026-03')
  assert.equal(claim.alerts[0].today, '2026-03-18')

  // 同日去重
  claim = await guard.claimAlerts()
  assert.deepEqual(claim.alerts, [])

  // 持久化状态只含最小去重字段，不含金额/凭据/目标
  const alertsFile = path.join(profileDir, '.plugin-manager', 'ai-quota-guard', 'alerts.json')
  const alertsRaw = fs.readFileSync(alertsFile, 'utf8')
  const alertsJson = JSON.parse(alertsRaw)
  assert.deepEqual(Object.keys(alertsJson).sort(), ['schemaVersion', 'sources'])
  assert.deepEqual(Object.keys(alertsJson.sources[SOURCE_ID]).sort(), ['alertedOn', 'period', 'risk'])
  assert.equal(alertsJson.sources[SOURCE_ID].risk, true)
  assert.equal(alertsJson.sources[SOURCE_ID].alertedOn, '2026-03-18')
  assert.equal(alertsRaw.includes(SECRET), false)
  assert.equal(alertsRaw.includes('50.00'), false)
  assert.equal(alertsRaw.includes(TARGET), false)

  // 可信恢复（绿）→ 重置风险区间；不发通知
  scenario.balance = '10000.00'
  await guard.trigger('manual')
  await guard.whenIdle()
  claim = await guard.claimAlerts()
  assert.deepEqual(claim.alerts, [])
  assert.equal(JSON.parse(fs.readFileSync(alertsFile, 'utf8')).sources[SOURCE_ID].risk, false)

  // 再次触零 → 新风险区间，同日重新提醒（entered）
  scenario.balance = '50.00'
  await guard.trigger('manual')
  await guard.whenIdle()
  claim = await guard.claimAlerts()
  assert.equal(claim.alerts.length, 1)
  assert.equal(claim.alerts[0].reason, 'entered')
  assert.equal(claim.alerts[0].today, '2026-03-18')

  // 跨会话同一天：新实例从磁盘读授权与提醒状态 → 不再提醒
  guard.dispose()
  const sameDay = setup({ clock, profileDir, scenario })
  await sameDay.guard.trigger('startup')
  await sameDay.guard.whenIdle()
  const sameDayView = sameDay.guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(sameDayView.authorized, true)
  assert.equal(sameDayView.status, 'ok')
  assert.equal(sameDayView.budget.level, 'red')
  assert.equal(sameDay.credentials.calls.length, 1)
  assert.deepEqual((await sameDay.guard.claimAlerts()).alerts, [])
  sameDay.guard.dispose()

  // 次日：跨会话提醒一次（next-day），再次领取为空
  clock.advance(DAY_MS)
  const nextDay = setup({ clock, profileDir, scenario })
  await nextDay.guard.trigger('startup')
  await nextDay.guard.whenIdle()
  const nextDayState = nextDay.guard.getState()
  assert.equal(nextDayState.today, '2026-03-19')
  const nextDayView = nextDayState.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(nextDayView.budget.level, 'red')
  assert.equal(nextDayView.budget.period, '2026-03')
  let nextClaim = await nextDay.guard.claimAlerts()
  assert.equal(nextClaim.today, '2026-03-19')
  assert.equal(nextClaim.alerts.length, 1)
  assert.equal(nextClaim.alerts[0].reason, 'next-day')
  assert.equal(nextClaim.alerts[0].today, '2026-03-19')
  assert.equal(nextClaim.alerts[0].period, '2026-03')
  nextClaim = await nextDay.guard.claimAlerts()
  assert.deepEqual(nextClaim.alerts, [])

  // 撤权：清空结果与提醒状态；文件不再含该源；在途/后续不请求
  const fetchesBeforeRevoke = nextDay.fetch.calls.length
  const revoked = await nextDay.guard.revoke(SOURCE_ID)
  await nextDay.guard.whenIdle()
  assert.equal(revoked, true)
  const afterRevoke = nextDay.guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(afterRevoke.authorized, false)
  assert.equal(afterRevoke.status, 'unauthorized')
  assert.equal(afterRevoke.budget, null)
  assert.deepEqual((await nextDay.guard.claimAlerts()).alerts, [])
  assert.equal(JSON.parse(fs.readFileSync(alertsFile, 'utf8')).sources[SOURCE_ID], undefined)
  assert.equal(JSON.parse(fs.readFileSync(authFile, 'utf8')).length, 0)
  await nextDay.guard.trigger('manual', { sourceId: SOURCE_ID })
  await nextDay.guard.whenIdle()
  assert.equal(nextDay.fetch.calls.length, fetchesBeforeRevoke)
  nextDay.guard.dispose()
})

// ———————————————————————— 4. 设置变更：缓存重算不发请求并驱动提醒 ————————————————————————

test('setSettings 用缓存快照重算预算（不请求网络），并驱动提醒状态机', async () => {
  const env = setup()
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.level, 'green')
  assert.equal(view.fetchedAt, NOW_ISO)

  // 把每日保底调高到 200000 分：未来 9 天 1,800,000 + 今日 199,200 > 余额 1,000,000 → 红
  const nextState = await guard.setSettings(settings({ dailyGuaranteeCents: 200000 }))
  assert.equal(fetch.calls.length, 1, '仅重算缓存，不发起新请求')
  view = nextState.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.level, 'red')
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.gapCents, 999200)
  assert.equal(view.fetchedAt, NOW_ISO)

  const claim = await guard.claimAlerts()
  assert.equal(claim.alerts.length, 1)
  assert.equal(claim.alerts[0].reason, 'entered')
  assert.equal(claim.alerts[0].gapCents, 999200)

  // 关闭提醒：状态可见，领取为空；重新开启后同日仍按去重规则不再提醒
  const disabledState = await guard.setSettings(settings({ dailyGuaranteeCents: 200000, alertsEnabled: false }))
  assert.equal(disabledState.alertsEnabled, false)
  assert.deepEqual((await guard.claimAlerts()).alerts, [])
  await guard.setSettings(settings({ dailyGuaranteeCents: 200000, alertsEnabled: true }))
  assert.deepEqual((await guard.claimAlerts()).alerts, [])
  assert.equal(fetch.calls.length, 1)
  guard.dispose()
})

// ———————————————————————— 5. 刷新退避（瞬态 / 鉴权 / 限流） ————————————————————————

test('瞬态失败指数退避 30s→60s、退避内跳过、成功后错误计数与退避重置', async () => {
  const clock = manualClock()
  let mode = 'ok'
  const env = setup({
    clock,
    fetchHandler: () => {
      if (mode === 'ok') return jsonResponse(payloadAtClock(clock, env.scenario))
      if (mode === '500') return new Response('upstream failed', { status: 500, headers: { 'content-type': 'text/plain' } })
      if (mode === '401') return new Response('denied', { status: 401 })
      if (mode === '429') return new Response('slow down', { status: 429 })
      throw new Error('unexpected mode')
    },
  })
  const { guard, fetch, timers } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)
  assert.equal(timers.active().at(-1).ms, 300000, '绿结果按常规定时（5 分钟）')
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.errorCount, 0)

  // 第 1 次瞬态失败：＋30s
  mode = '500'
  const t0 = clock.state.nowMs
  const s1 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(s1.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 2)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'error')
  assert.equal(view.errorCount, 1)
  assert.equal(view.failure.code, 'http-status')
  assert.equal(view.backoffUntil, new Date(t0 + 30000).toISOString())
  assert.equal(timers.active().at(-1).ms, 30000)

  // 退避内 manual → 跳过，不请求
  const skipped1 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(skipped1.started, [])
  assert.deepEqual(skipped1.skipped, [{ sourceId: SOURCE_ID, reason: 'backoff' }])
  assert.equal(fetch.calls.length, 2)

  // 到点后第 2 次失败：＋60s
  clock.advance(30000)
  const t1 = clock.state.nowMs
  const s2 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(s2.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 3)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.errorCount, 2)
  assert.equal(view.backoffUntil, new Date(t1 + 60000).toISOString())
  assert.equal(timers.active().at(-1).ms, 60000)

  // 未到点跳过
  clock.advance(59999)
  const skipped2 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(skipped2.skipped, [{ sourceId: SOURCE_ID, reason: 'backoff' }])
  assert.equal(fetch.calls.length, 3)

  // 到点后成功：计数与退避清零，恢复常规 5 分钟节奏
  clock.advance(1)
  mode = 'ok'
  const s3 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(s3.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 4)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.errorCount, 0)
  assert.equal(view.backoffUntil, null)
  assert.equal(view.failure, null)
  assert.equal(view.budget.level, 'green')
  assert.equal(timers.active().at(-1).ms, 300000)

  // 再次失败：从 30s 重新开始（证明已重置）
  mode = '500'
  const t2 = clock.state.nowMs
  await guard.trigger('manual')
  await guard.whenIdle()
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.errorCount, 1)
  assert.equal(view.backoffUntil, new Date(t2 + 30000).toISOString())
  guard.dispose()
})

test('401 → auth-failed 停查（自动触发跳过），manual 重试，凭据仍坏继续停，恢复后成功', async () => {
  const clock = manualClock()
  let mode = 'ok'
  let handler = () => {
    if (mode === 'ok') return jsonResponse(payloadAtClock(clock, env.scenario))
    if (mode === '401') return new Response('denied', { status: 401 })
    if (mode === '500') return new Response('upstream failed', { status: 500, headers: { 'content-type': 'text/plain' } })
    if (mode === '429') return new Response('slow down', { status: 429 })
    throw new Error('unexpected mode')
  }
  const env = setup({ clock, fetchHandler: (url, init) => handler(url, init) })
  const { guard, fetch, timers } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  mode = '401'
  const s1 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(s1.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 2)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'auth-failed')
  assert.equal(view.authBlocked, true)
  assert.equal(view.failure.code, 'auth-failed')
  assert.equal(view.budget, null)
  assert.equal(view.errorCount, 0)
  assert.equal(view.nextRefreshAt, null)
  assert.equal(timers.active().length, 0, '鉴权失败后不再自动排程')

  // 自动原因均跳过，不请求
  clock.advance(10 * 60 * 1000)
  const auto = await guard.trigger('timer')
  await guard.whenIdle()
  assert.deepEqual(auto.started, [])
  assert.deepEqual(auto.skipped, [{ sourceId: SOURCE_ID, reason: 'auth-blocked' }])
  await guard.trigger('startup')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)

  // manual 立即重试（不受退避约束）；仍 401 → 再次停查
  const s2 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(s2.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 3)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'auth-failed')
  assert.equal(view.authBlocked, true)

  // 凭据记录失效 → credential-unavailable 仍按鉴权失败停查；不发请求
  env.credentials.setRecord({ kind: 'api-key', key: '' })
  mode = 'ok'
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3, '凭据不可用不发请求')
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'auth-failed')
  assert.equal(view.failure.code, 'credential-unavailable')
  assert.equal(view.authBlocked, true)

  // 凭据恢复可用 + manual 重试 → 成功并恢复常规节奏
  env.credentials.setRecord({ kind: 'api-key', key: SECRET })
  const s3 = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(s3.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 4)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.authBlocked, false)
  assert.equal(view.budget.level, 'green')
  assert.equal(timers.active().at(-1).ms, 300000)
  guard.dispose()
})

test('429 → rate-limited 按 60s 起指数退避（60s→120s），成功后退避重置', async () => {
  const clock = manualClock()
  let mode = 'ok'
  const env = setup({
    clock,
    fetchHandler: () => {
      if (mode === 'ok') return jsonResponse(payloadAtClock(clock, env.scenario))
      if (mode === '429') return new Response('slow down', { status: 429 })
      if (mode === '401') return new Response('denied', { status: 401 })
      if (mode === '500') return new Response('upstream failed', { status: 500, headers: { 'content-type': 'text/plain' } })
      throw new Error('unexpected mode')
    },
  })
  const { guard, fetch, timers } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  mode = '429'
  const t0 = clock.state.nowMs
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'rate-limited')
  assert.equal(view.failure.code, 'rate-limited')
  assert.equal(view.errorCount, 1)
  assert.equal(view.backoffUntil, new Date(t0 + 60000).toISOString())
  assert.equal(timers.active().at(-1).ms, 60000)

  const early = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(early.skipped, [{ sourceId: SOURCE_ID, reason: 'backoff' }])
  assert.equal(fetch.calls.length, 2)

  clock.advance(60000)
  const t1 = clock.state.nowMs
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.errorCount, 2)
  assert.equal(view.backoffUntil, new Date(t1 + 120000).toISOString())
  assert.equal(timers.active().at(-1).ms, 120000)

  clock.advance(120000)
  mode = 'ok'
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 4)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.errorCount, 0)
  assert.equal(view.backoffUntil, null)
  assert.equal(view.budget.level, 'green')

  // 重置后再 429：回到 60s
  mode = '429'
  const t2 = clock.state.nowMs
  await guard.trigger('manual')
  await guard.whenIdle()
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.backoffUntil, new Date(t2 + 60000).toISOString())
  guard.dispose()
})

// ———————————————————————— 6. 重扫清旧、声明漂移失效与重新授权 ————————————————————————

test('重扫清空旧结果并立即重取；声明绑定漂移后旧授权失效、不请求、清提醒；重新授权使用新目标', async () => {
  const clock = manualClock()
  const store = makeStore()
  let mode = 'ok'
  const env = setup({
    clock,
    store,
    fetchHandler: (url) => {
      if (mode === 'ok') return jsonResponse(payloadAtClock(clock, env.scenario))
      if (mode === '500') return new Response('upstream failed', { status: 500, headers: { 'content-type': 'text/plain' } })
      if (mode === '401') return new Response('denied', { status: 401 })
      if (mode === '429') return new Response('slow down', { status: 429 })
      throw new Error('unexpected mode')
    },
  })
  const { guard, fetch, profileDir } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  const firstFetchedAt = view.fetchedAt
  assert.equal(view.budget.level, 'green')

  // 重扫：清空旧结果、立即重取（新 fetchedAt）
  clock.advance(5000)
  const rescanSummary = await guard.rescan()
  await guard.whenIdle()
  assert.deepEqual(rescanSummary.started, [SOURCE_ID])
  assert.equal(rescanSummary.reason, 'rescan')
  assert.equal(fetch.calls.length, 2)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.fetchedAt, new Date(clock.state.nowMs).toISOString())
  assert.notEqual(view.fetchedAt, firstFetchedAt)

  // 先进入红并领取提醒，用于验证漂移会清提醒
  env.scenario.balance = '50.00'
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal((await guard.claimAlerts()).alerts.length, 1)
  const alertsFile = path.join(profileDir, '.plugin-manager', 'ai-quota-guard', 'alerts.json')
  assert.equal(JSON.parse(fs.readFileSync(alertsFile, 'utf8')).sources[SOURCE_ID].risk, true)

  // 声明漂移：改目标主机 + 改标签（绑定摘要变化） → 旧授权失效
  const drifted = declaration({ target: 'https://billing-alt.example.test', label: 'Acme 新账单' })
  store.setSources([{ name: 'acme.json', value: drifted }])
  const fetchCountBefore = fetch.calls.length
  await guard.rescan()
  await guard.whenIdle()
  assert.equal(fetch.calls.length, fetchCountBefore, '漂移后旧授权不可用，不得请求')
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, false)
  assert.equal(view.status, 'unauthorized')
  assert.equal(view.budget, null)
  assert.equal(handleClaimsEmpty(await guard.claimAlerts()), true)
  assert.equal(JSON.parse(fs.readFileSync(alertsFile, 'utf8')).sources[SOURCE_ID], undefined, '漂移清空该源提醒状态')

  // 重新授权新声明：请求发往新目标且带同一专属凭据引用
  mode = 'ok'
  env.scenario.balance = '10000.00'
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, fetchCountBefore + 1)
  assert.equal(fetch.calls.at(-1).url, 'https://billing-alt.example.test/v1/quota')
  assert.equal(fetch.calls.at(-1).init.headers.Authorization, `Bearer ${SECRET}`)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, true)
  assert.equal(view.label, 'Acme 新账单')
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'green')

  // 重扫亦会清除瞬态错误并立即重试（即使处于退避）
  mode = '500'
  await guard.trigger('manual')
  await guard.whenIdle()
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'error')
  const fetchCountAfterFail = fetch.calls.length
  mode = 'ok'
  const again = await guard.rescan()
  await guard.whenIdle()
  assert.deepEqual(again.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, fetchCountAfterFail + 1)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.errorCount, 0)
  assert.equal(view.backoffUntil, null)
  guard.dispose()
})

function handleClaimsEmpty(result) {
  return Array.isArray(result.alerts) && result.alerts.length === 0
}

// ———————————————————————— 7. 离网/撤权取消在途并丢弃迟到结果 ————————————————————————

test('撤权取消在途请求，迟到成功响应被丢弃，不写回预算与提醒', async () => {
  const clock = manualClock()
  const scenario = { balance: '10000.00' }
  let hang = false
  const pending = []
  const env = setup({
    clock,
    scenario,
    fetchHandler: () => {
      if (!hang) return jsonResponse(payloadAtClock(clock, scenario))
      return new Promise((resolve) => {
        pending.push({ resolve })
      })
    },
  })
  const { guard, fetch, profileDir } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  // 进入在途刷新（挂起）
  hang = true
  await guard.trigger('manual')
  await waitFor(() => pending.length === 1)
  let state = guard.getState()
  let view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.refreshing, true)
  assert.equal(fetch.calls.length, 2)

  // 撤权：取消在途，清空结果与授权
  const revoked = await guard.revoke(SOURCE_ID)
  assert.equal(revoked, true)
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, false)
  assert.equal(view.status, 'unauthorized')
  assert.equal(view.budget, null)

  // 迟到响应：即使解析为红色，也被丢弃
  pending[0].resolve(jsonResponse(buildPayload({ balance: '50.00', asOf: isoOf(clock), period: '2026-03', day: '2026-03-18' })))
  await guard.whenIdle()
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '迟到结果不得写回')
  assert.equal(view.fetchedAt, null)
  assert.deepEqual((await guard.claimAlerts()).alerts, [])
  const alertsFile = path.join(profileDir, '.plugin-manager', 'ai-quota-guard', 'alerts.json')
  const alertsJson = fs.existsSync(alertsFile) ? JSON.parse(fs.readFileSync(alertsFile, 'utf8')) : { sources: {} }
  assert.equal(alertsJson.sources[SOURCE_ID], undefined)
  guard.dispose()
})

test('离网（可信信号丢失）取消在途、清空结果并休眠；迟到响应丢弃；恢复后重新同步才展示', async () => {
  const clock = manualClock()
  const scenario = { balance: '10000.00' }
  let trusted = true
  let hang = false
  const pending = []
  const env = setup({
    clock,
    scenario,
    trustedNetwork: () => trusted,
    fetchHandler: () => {
      if (!hang) return jsonResponse(payloadAtClock(clock, scenario))
      return new Promise((resolve) => {
        pending.push({ resolve })
      })
    },
  })
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  // 挂起一次手动刷新
  hang = true
  await guard.trigger('manual')
  await waitFor(() => pending.length === 1)
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).refreshing, true)

  // 离网
  trusted = false
  await guard.syncTrust()
  let state = guard.getState()
  let view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(state.phase, 'sleeping')
  assert.equal(state.reason, 'network-untrusted')
  assert.equal(state.ok, false)
  assert.equal(state.trusted, false)
  assert.equal(view.budget, null)
  assert.equal(view.fetchedAt, null)
  assert.equal(view.refreshing, false)
  assert.equal(view.status, 'idle')

  // 迟到红色响应解析后不得写回/提醒
  pending[0].resolve(jsonResponse(buildPayload({ balance: '50.00', asOf: isoOf(clock), period: '2026-03', day: '2026-03-18' })))
  await guard.whenIdle()
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(state.phase, 'sleeping')
  assert.equal(view.budget, null)
  assert.equal(view.fetchedAt, null)
  assert.deepEqual((await guard.claimAlerts()).alerts, [])

  // 休眠期间直接 manual/timer 也不发请求
  const asleep = await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(asleep.skipped, 'network-untrusted')
  assert.equal(fetch.calls.length, 2)

  // 恢复可信信号：syncTrust 唤醒并立即刷新（admit），正常展示
  hang = false
  trusted = true
  const resumed = await guard.syncTrust()
  await guard.whenIdle()
  assert.equal(resumed.phase, 'active')
  assert.equal(resumed.wake, true)
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(state.phase, 'active')
  assert.equal(state.ok, true)
  assert.equal(state.trusted, true)
  assert.equal(fetch.calls.length, 3)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'green')
  assert.equal(view.fetchedAt, isoOf(clock))

  // 恢复后不再有请求发生时即视为网络不可信（刷新期间丢失信号）→ 结果按 network-untrusted 丢弃并休眠
  hang = true
  await guard.trigger('manual')
  await waitFor(() => pending.length === 2)
  trusted = false
  pending[1].resolve(jsonResponse(buildPayload({ balance: '10000.00', asOf: isoOf(clock), period: '2026-03', day: '2026-03-18' })))
  await guard.whenIdle()
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(state.phase, 'sleeping')
  assert.equal(state.reason, 'network-untrusted')
  assert.equal(view.budget, null)
  guard.dispose()
})

// ———————————————————————— 8. 宿主 HTTP 路由与鉴权 ————————————————————————

test('HTTP 路由：校验插件标识头与同源、方法/参数错误码、状态不泄露敏感值，并完整驱动授权/刷新/重扫/领取/撤权', async () => {
  const clock = manualClock()
  const env = setup({ clock })
  const { guard, fetch } = env

  // 鉴权：缺头/错头/跨源一律 403
  let res = await httpRequest(guard, { urlPath: '/state', headers: { [PLUGIN_HEADER]: undefined } })
  assert.equal(res.statusCode, 403)
  assert.deepEqual(res.body, { ok: false, error: 'forbidden' })
  res = await httpRequest(guard, { urlPath: '/state', headers: { [PLUGIN_HEADER]: 'other-plugin' } })
  assert.equal(res.statusCode, 403)
  res = await httpRequest(guard, { urlPath: '/state', headers: { origin: 'https://evil.example' } })
  assert.equal(res.statusCode, 403)
  res = await httpRequest(guard, { urlPath: '/state', headers: { origin: 'not a url' } })
  assert.equal(res.statusCode, 403)
  // 同源（含端口）放行；无 Origin 放行
  res = await httpRequest(guard, { urlPath: '/state', headers: { origin: 'http://127.0.0.1:3080' } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  assert.equal(res.headers['x-content-type-options'], 'nosniff')

  // 初始状态不含内部对象/凭据/目标
  await guard.trigger('startup')
  await guard.whenIdle()
  res = await httpRequest(guard, { urlPath: '/state' })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.sources.length, 1)
  const initialText = res.text
  for (const forbidden of [SECRET, 'fake-secret', TARGET, 'quota/acme-token', '_internal', 'reader', 'alertStore']) {
    assert.equal(initialText.includes(forbidden), false, `state 不应包含 ${forbidden}`)
  }

  // 方法/路径/参数错误
  res = await httpRequest(guard, { method: 'POST', urlPath: '/state' })
  assert.equal(res.statusCode, 405)
  assert.deepEqual(res.body, { ok: false, error: 'method-not-allowed' })
  res = await httpRequest(guard, { method: 'GET', urlPath: '/refresh' })
  assert.equal(res.statusCode, 405)
  res = await httpRequest(guard, { urlPath: '/unknown' })
  assert.equal(res.statusCode, 404)
  assert.deepEqual(res.body, { ok: false, error: 'not-found' })
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: {} })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { ok: false, error: 'invalid-source-id' })
  res = await httpRequest(guard, { method: 'POST', urlPath: '/refresh', body: { reason: 'startup' } })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { ok: false, error: 'invalid-reason' })
  res = await httpRequest(guard, { method: 'POST', urlPath: '/refresh', body: { reason: 'manual', sourceId: 'Bad_ID' } })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { ok: false, error: 'invalid-source-id' })
  res = await httpRequest(guard, { method: 'POST', urlPath: '/refresh', body: '{not json' })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { ok: false, error: 'invalid-body' })
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: 'unknown-source-id', expectedBinding: STANDARD_BINDING } })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { ok: false, error: 'unknown-source' })
  assert.equal(fetch.calls.length, 0, '上述失败请求均未触达网络')

  // 授权 → 绿
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID, expectedBinding: STANDARD_BINDING } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.result.started.includes(SOURCE_ID), true)
  let view = res.body.state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, true)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'green')
  assert.equal(fetch.calls.length, 1)
  for (const forbidden of [SECRET, TARGET, 'quota/acme-token', '_internal']) {
    assert.equal(res.text.includes(forbidden), false, `authorize 响应不应包含 ${forbidden}`)
  }

  // task-end 未到期 → skipped not-due，不发请求
  res = await httpRequest(guard, { method: 'POST', urlPath: '/refresh', body: { reason: 'task-end' } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.result.reason, 'task-end')
  assert.deepEqual(res.body.result.started, [])
  assert.deepEqual(res.body.result.skipped, [{ sourceId: SOURCE_ID, reason: 'not-due' }])
  assert.equal(fetch.calls.length, 1)

  // manual 刷新 → 红
  env.scenario.balance = '50.00'
  res = await httpRequest(guard, { method: 'POST', urlPath: '/refresh', body: { reason: 'manual' } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.result.started.includes(SOURCE_ID), true)
  assert.equal(fetch.calls.length, 2)
  view = res.body.state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.level, 'red')
  assert.equal(res.text.includes(SECRET), false)

  // 领取提醒：首次 1 条，同日再次 0 条
  res = await httpRequest(guard, { method: 'POST', urlPath: '/alerts/claim', body: {} })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.today, '2026-03-18')
  assert.equal(res.body.alerts.length, 1)
  assert.equal(res.body.alerts[0].sourceId, SOURCE_ID)
  assert.equal(res.body.alerts[0].reason, 'entered')
  assert.equal(res.body.alerts[0].gapCents, 4200)
  assert.equal(res.text.includes(SECRET), false)
  res = await httpRequest(guard, { method: 'POST', urlPath: '/alerts/claim', body: {} })
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body.alerts, [])

  // 重扫 → 立即重取
  res = await httpRequest(guard, { method: 'POST', urlPath: '/rescan', body: {} })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(fetch.calls.length, 3)
  view = res.body.state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'red')

  // 撤权 → 清空结果与提醒
  res = await httpRequest(guard, { method: 'POST', urlPath: '/revoke', body: { sourceId: SOURCE_ID } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.revoked, true)
  view = res.body.state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, false)
  assert.equal(view.budget, null)
  res = await httpRequest(guard, { method: 'POST', urlPath: '/alerts/claim', body: {} })
  assert.deepEqual(res.body.alerts, [])

  // 流式请求体（无预解析 body）：支持分块 JSON，拒绝超限与非法 JSON
  const streamRes = makeRes()
  const chunks = [Buffer.from('{"sourceId":'), Buffer.from(`"${SOURCE_ID}"}`)]
  const req = {
    method: 'POST',
    url: `${HTTP_PREFIX}/revoke`,
    headers: { host: '127.0.0.1:3080', [PLUGIN_HEADER]: PLUGIN_HEADER_VALUE },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  }
  await createHttpHandler(guard)(req, streamRes)
  assert.equal(streamRes.statusCode, 200)
  assert.equal(streamRes.body.ok, true)
  assert.equal(streamRes.body.revoked, false)

  const bigRes = makeRes()
  const bigReq = {
    method: 'POST',
    url: `${HTTP_PREFIX}/authorize`,
    headers: { host: '127.0.0.1:3080', [PLUGIN_HEADER]: PLUGIN_HEADER_VALUE },
    async *[Symbol.asyncIterator]() {
      yield Buffer.alloc(5000, 0x20)
    },
  }
  await createHttpHandler(guard)(bigReq, bigRes)
  assert.equal(bigRes.statusCode, 400)
  assert.deepEqual(bigRes.body, { ok: false, error: 'body-too-large' })

  guard.dispose()
})

// ———————————————————————— 9. apply 第三参挂载、宿主路由与依赖注入 ————————————————————————

function makeFakeCtx({ credentials, webServer } = {}) {
  const disposers = []
  const injected = []
  const onCalls = []
  const listeners = new Map()
  const ctx = {
    get(serviceName) {
      if (serviceName === 'credentials') return credentials
      if (serviceName === 'webServer') return webServer
      return undefined
    },
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
      return d
    },
    inject(names, callback) {
      injected.push({ names, callback })
    },
    on(eventName, listener) {
      onCalls.push([eventName, typeof listener])
      if (!listeners.has(eventName)) listeners.set(eventName, new Set())
      listeners.get(eventName).add(listener)
      return () => {
        const set = listeners.get(eventName)
        const had = Boolean(set && set.delete(listener))
        return had
      }
    },
    emit(eventName, ...args) {
      const set = listeners.get(eventName)
      if (!set) return 0
      for (const listener of [...set]) listener(...args)
      return set.size
    },
    listenerCount(eventName) {
      return listeners.get(eventName) ? listeners.get(eventName).size : 0
    },
  }
  return { ctx, disposers, injected, onCalls, listeners }
}

function makeFakeWebServer() {
  const registrations = []
  return {
    registrations,
    register(registration) {
      const entry = { registration, active: true }
      registrations.push(entry)
      return () => {
        entry.active = false
      }
    },
  }
}

test('apply 只带真实宿主第三参（store/profileDir/featureId）时：挂路由、用 ctx.credentials.readRecord、安全休眠不发请求、可清理', async () => {
  const store = makeStore()
  const profileDir = tempDir()
  const credentials = makeCredentials()
  const webServer = makeFakeWebServer()
  const { ctx, disposers } = makeFakeCtx({ credentials, webServer })

  const guard = apply(ctx, settings(), { store, profileDir, featureId: 'ai-quota-guard' })
  // 等待微任务中的 startup
  await new Promise((resolve) => setImmediate(resolve))
  await guard.whenIdle()

  assert.equal(webServer.registrations.length, 1)
  const entry = webServer.registrations[0]
  assert.equal(entry.active, true)
  assert.equal(entry.registration.kind, 'prefix')
  assert.equal(entry.registration.path, HTTP_PREFIX)
  assert.equal(typeof entry.registration.handler, 'function')
  assert.ok(disposers.length >= 1, '清理函数必须交给 ctx.effect')

  const state = guard.getState()
  assert.equal(state.ok, false)
  assert.equal(state.phase, 'sleeping')
  assert.equal(state.reason, 'transport-unavailable')
  assert.deepEqual(state.gaps, ['transport-unavailable', 'network-signal-unavailable'])
  assert.deepEqual(state.capabilities, { transport: false, networkSignal: false, credentialReader: true, stateStore: true })
  assert.equal(state.today.length, 10)

  // 挂载的 handler 真实可调用，并返回同一休眠状态
  const res = makeRes()
  await entry.registration.handler(
    { method: 'GET', url: `${HTTP_PREFIX}/state`, headers: { host: '127.0.0.1:3080', [PLUGIN_HEADER]: PLUGIN_HEADER_VALUE } },
    res,
  )
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, false)
  assert.equal(res.body.reason, 'transport-unavailable')
  assert.equal(credentials.calls.length, 0, '休眠时不得读取凭据')

  // 清理：路由注销 + guard 释放
  for (const dispose of disposers) dispose()
  assert.equal(entry.active, false)
  assert.equal(guard.getState().phase, 'disposed')
})

test('apply 在宿主显式提供受控传输与可信信号时：经挂载路由完成授权→真实 A05/A03 刷新→凭据仅 readRecord', async () => {
  const store = makeStore()
  const profileDir = tempDir()
  const credentials = makeCredentials()
  const webServer = makeFakeWebServer()
  const { ctx, disposers } = makeFakeCtx({ credentials, webServer })
  const fetch = makeFetch(() => {
    const now = new Date()
    const iso = now.toISOString()
    const day = new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10)
    return jsonResponse(buildPayload({ balance: '10000.00', asOf: iso, period: day.slice(0, 7), day }))
  })

  const guard = apply(ctx, settings(), {
    store,
    profileDir,
    featureId: 'ai-quota-guard',
    network: {
      trustedNetwork: () => true,
      fetchImpl: fetch.fetchImpl,
    },
  })
  await new Promise((resolve) => setImmediate(resolve))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 0, '未授权启动不请求')

  const entry = webServer.registrations[0]
  assert.ok(entry)

  // 通过宿主注册的 handler 授权
  const authRes = makeRes()
  await entry.registration.handler(
    {
      method: 'POST',
      url: `${HTTP_PREFIX}/authorize`,
      headers: { host: '127.0.0.1:3080', [PLUGIN_HEADER]: PLUGIN_HEADER_VALUE },
      body: { sourceId: SOURCE_ID, expectedBinding: STANDARD_BINDING },
    },
    authRes,
  )
  assert.equal(authRes.statusCode, 200)
  assert.equal(authRes.body.ok, true)
  const view = authRes.body.state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, true)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'green')
  assert.equal(fetch.calls.length, 1)
  assert.equal(fetch.calls[0].url, `${TARGET}/v1/quota`)
  assert.equal(fetch.calls[0].init.headers.Authorization, `Bearer ${SECRET}`)
  assert.deepEqual(credentials.calls, ['dsh-ai-quota-guard/acme-token'])
  assert.equal(authRes.text.includes(SECRET), false)
  assert.equal(authRes.text.includes(TARGET), false)

  // 挂载路由的鉴权同样生效
  const forbidden = makeRes()
  await entry.registration.handler(
    { method: 'GET', url: `${HTTP_PREFIX}/state`, headers: { host: '127.0.0.1:3080' } },
    forbidden,
  )
  assert.equal(forbidden.statusCode, 403)

  // ctx.inject 在已有 webServer 时不应被调用（路由已挂载）
  for (const dispose of disposers) dispose()
  assert.equal(entry.active, false)
  assert.equal(guard.getState().phase, 'disposed')
})

test('registerHttp 在无 webServer 时通过 ctx.inject 惰性挂载，之后注册表可注销', () => {
  const registrations = []
  const injected = []
  const disposers = []
  const ctx = {
    effect(fn) {
      const d = fn()
      if (typeof d === 'function') disposers.push(d)
      return d
    },
    inject(names, callback) {
      injected.push({ names, callback })
    },
  }
  const guard = {
    getState: () => ({ ok: true }),
    trigger: async () => ({}),
    whenIdle: async () => {},
  }
  const sub = {
    register(registration) {
      registrations.push(registration)
      return () => {
        registrations.push({ disposed: registration })
      }
    },
  }
  const injectedResult = { names: null, callback: null }
  ctx.inject = (names, callback) => {
    injectedResult.names = names
    injectedResult.callback = callback
  }
  // 模拟 apply 的惰性分支：只有在子容器回调里才 registerHttp
  ctx.inject(['webServer'], (subCtx) => {
    registerHttp(ctx, subCtx.webServer || subCtx, guard)
  })
  assert.deepEqual(injectedResult.names, ['webServer'])
  assert.equal(registrations.length, 0)
  injectedResult.callback(sub)
  assert.equal(registrations.length, 1)
  assert.equal(registrations[0].kind, 'prefix')
  assert.equal(registrations[0].path, HTTP_PREFIX)
  for (const dispose of disposers) dispose()
  assert.equal(registrations.length, 2)
  assert.deepEqual(registrations[1], { disposed: registrations[0] })

  // 缺失 webHost.register 时返回 null，不抛错
  assert.equal(registerHttp(ctx, {}, guard), null)
  assert.equal(name, 'dsh-ai-quota-guard')
})

// ———————————————————————— 10. 返工1：读取时点新鲜度/信任/授权闸门、宿主事件与凭据 owner scope ————————————————————————

function alertsStateOf(profileDir) {
  const alertsFile = path.join(profileDir, '.plugin-manager', 'ai-quota-guard', 'alerts.json')
  return JSON.parse(fs.readFileSync(alertsFile, 'utf8'))
}

test('凭据 owner scope：逻辑引用 quota/<id> 只能映射到 dsh-ai-quota-guard/<id>，不能指向其他 scope 或登出作用域', async () => {
  assert.equal(credentialKeyForRef('quota/acme-token'), 'dsh-ai-quota-guard/acme-token')
  for (const bad of ['quota/../x', 'quota/Acme', 'quota/', 'quota', 'dsh-ai-quota-guard/acme-token', 'env:ACME_TOKEN', '', null, undefined]) {
    assert.equal(credentialKeyForRef(bad), null)
  }
  const creds = makeCredentials()
  const resolve = createQuotaCredentialResolver(creds)
  await resolve('quota/acme-token')
  assert.deepEqual(creds.calls, ['dsh-ai-quota-guard/acme-token'])
})

test('返工1：红预算过期 16 分钟后 getState 不投影旧金额、claim 不发放且不记领取；自动重取后才恢复', async () => {
  const clock = manualClock()
  const env = setup({ clock, scenario: { balance: '50.00' } })
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.level, 'red')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null)

  // staleAfterMs = 900000；16 分钟后旧预算已过期
  clock.advance(16 * 60_000)
  let state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '过期预算不得再投影给展示层')
  assert.equal(view.computedAt, null)
  const staleClaim = await guard.claimAlerts()
  assert.deepEqual(staleClaim.alerts, [])
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null, '过期旧预算不得被标记为今日已领取')

  // 无需 manual：常规节奏已到期，读取时点闸门自动重取
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'red')
  assert.equal(view.budget.computedAt, new Date(clock.state.nowMs).toISOString())
  const freshClaim = await guard.claimAlerts()
  assert.equal(freshClaim.alerts.length, 1)
  assert.equal(freshClaim.alerts[0].reason, 'entered')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, beijingDayOf(clock))
  guard.dispose()
})

test('返工1：过期后 manual 遇 503 → 清空且不领取；30s 退避期内 getState/claim 不绕过退避重取；到点后恢复', async () => {
  const clock = manualClock()
  let mode = 'ok'
  const env = setup({
    clock,
    scenario: { balance: '50.00' },
    fetchHandler: () => {
      if (mode === 'ok') return jsonResponse(payloadAtClock(clock, env.scenario))
      return new Response('upstream failed', { status: 503, headers: { 'content-type': 'text/plain' } })
    },
  })
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  clock.advance(16 * 60_000)
  mode = '503'
  const t1 = clock.state.nowMs
  const trig = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(trig.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 2)
  let state = guard.getState()
  let view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '失败后不得保留旧金额')
  assert.equal(view.status, 'error')
  assert.equal(view.failure.code, 'http-status')
  assert.equal(view.backoffUntil, new Date(t1 + 30_000).toISOString())
  assert.deepEqual((await guard.claimAlerts()).alerts, [])
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null)

  // 退避期内：getState 不能偷偷重取，manual 跳过，claim 仍为空
  clock.advance(10_000)
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2, '退避期内不得绕过退避重取')
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null)
  assert.deepEqual((await guard.claimAlerts()).alerts, [])
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null)

  // 退避到点后 manual 成功：新预算可展示、可领取
  clock.set(t1 + 30_000)
  mode = 'ok'
  await guard.trigger('manual')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'red')
  const claim = await guard.claimAlerts()
  assert.equal(claim.alerts.length, 1)
  assert.equal(claim.alerts[0].reason, 'entered')
  guard.dispose()
})

test('返工1：跨日（北京 23:50→00:10）无刷新读取：昨日预算清空且不领取；重取后按新日 next-day 一次', async () => {
  const day1 = Date.UTC(2026, 2, 18, 15, 50, 0) // 北京 2026-03-18 23:50
  const clock = manualClock(day1)
  const env = setup({ clock, scenario: { balance: '50.00' } })
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(beijingDayOf(clock), '2026-03-18')
  const first = await guard.claimAlerts()
  assert.equal(first.alerts.length, 1)
  assert.equal(first.alerts[0].reason, 'entered')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, '2026-03-18')

  clock.advance(20 * 60_000) // 北京 2026-03-19 00:10
  assert.equal(beijingDayOf(clock), '2026-03-19')
  let state = guard.getState()
  assert.equal(state.today, '2026-03-19')
  let view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '跨日后昨日预算不得再展示')
  const staleClaim = await guard.claimAlerts()
  assert.deepEqual(staleClaim.alerts, [], '未重取前不得用昨日预算发放今日提醒')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, '2026-03-18', '不得用旧预算把今日记为已领取')

  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2, '跨日后读取触发自动重取')
  state = guard.getState()
  view = state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.today, '2026-03-19')
  assert.equal(view.budget.period, '2026-03')
  assert.equal(view.budget.level, 'red')
  const next = await guard.claimAlerts()
  assert.equal(next.alerts.length, 1)
  assert.equal(next.alerts[0].reason, 'next-day')
  assert.equal(next.alerts[0].today, '2026-03-19')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, '2026-03-19')
  assert.deepEqual((await guard.claimAlerts()).alerts, [], '同一天只提醒一次')
  guard.dispose()
})

test('返工1：跨日但昨日未领取（23:50 红未 claim → 00:10）：旧预算不补发昨日提醒，重取后按新日 entered 一次', async () => {
  const day1 = Date.UTC(2026, 2, 18, 15, 50, 0)
  const clock = manualClock(day1)
  const env = setup({ clock, scenario: { balance: '50.00' } })
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].risk, true)
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null)

  clock.advance(20 * 60_000)
  const state = guard.getState()
  assert.equal(state.today, '2026-03-19')
  assert.equal(state.sources.find((item) => item.id === SOURCE_ID).budget, null)
  const staleClaim = await guard.claimAlerts()
  assert.deepEqual(staleClaim.alerts, [])
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null)

  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  const claim = await guard.claimAlerts()
  assert.equal(claim.alerts.length, 1)
  assert.equal(claim.alerts[0].today, '2026-03-19')
  assert.equal(claim.alerts[0].reason, 'entered')
  guard.dispose()
})

test('返工1：跨月（北京 3/31 23:50→4/1 00:10）无刷新：旧账期清空不领取；重取后 period=2026-04、entered', async () => {
  const mar31 = Date.UTC(2026, 2, 31, 15, 50, 0) // 北京 2026-03-31 23:50
  const clock = manualClock(mar31)
  // 月末最后一天：50.00 在只剩 1 天时是绿；用 1.00 让 3/31 与 4/1 都是触零红。
  const env = setup({ clock, scenario: { balance: '1.00' } })
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(beijingDayOf(clock), '2026-03-31')
  const first = await guard.claimAlerts()
  assert.equal(first.alerts.length, 1)
  assert.equal(first.alerts[0].period, '2026-03')
  assert.equal(first.alerts[0].reason, 'entered')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].period, '2026-03')

  clock.advance(20 * 60_000) // 北京 2026-04-01 00:10
  assert.equal(beijingDayOf(clock), '2026-04-01')
  const state = guard.getState()
  assert.equal(state.today, '2026-04-01')
  assert.equal(state.sources.find((item) => item.id === SOURCE_ID).budget, null, '跨月后旧账期预算不得展示')
  const staleClaim = await guard.claimAlerts()
  assert.deepEqual(staleClaim.alerts, [], '旧账期风险不得串月发放')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].period, '2026-03')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, '2026-03-31')

  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  const view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.period, '2026-04')
  assert.equal(view.budget.today, '2026-04-01')
  assert.equal(view.budget.level, 'red')
  const claim = await guard.claimAlerts()
  assert.equal(claim.alerts.length, 1, '新账期是新的风险区间')
  assert.equal(claim.alerts[0].reason, 'entered')
  assert.equal(claim.alerts[0].period, '2026-04')
  assert.equal(claim.alerts[0].today, '2026-04-01')
  const stored = alertsStateOf(env.profileDir).sources[SOURCE_ID]
  assert.equal(stored.period, '2026-04')
  assert.equal(stored.alertedOn, '2026-04-01')
  guard.dispose()
})

test('返工1：可信信号翻 false 后不调用 syncTrust：getState 立即休眠且不投影旧金额、claim 不发放不标记；恢复后重取成功才展示', async () => {
  const clock = manualClock()
  let trusted = true
  const env = setup({ clock, trustedNetwork: () => trusted, scenario: { balance: '50.00' } })
  const { guard, fetch } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.level, 'red')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].risk, true)
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null)

  // 信号翻转但调用方不调 syncTrust：读取/领取路径自身必须纵深防御
  trusted = false
  const offState = guard.getState()
  assert.equal(offState.ok, false)
  assert.equal(offState.phase, 'sleeping')
  assert.equal(offState.reason, 'network-untrusted')
  assert.equal(offState.trusted, false)
  view = offState.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '离网后不得继续投影旧金额')
  assert.equal(view.computedAt, null)
  const offClaim = await guard.claimAlerts()
  assert.deepEqual(offClaim.alerts, [])
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, null, '离网时不得标记已领取')
  // 离网时 manual 也拒绝，不触网
  const trig = await guard.trigger('manual')
  assert.equal(trig.skipped, 'network-untrusted')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  // 恢复：只调用 getState（不调 syncTrust），自动重取完成前不展示任何旧金额，也不发提醒
  trusted = true
  const restored = guard.getState()
  assert.equal(restored.ok, true)
  assert.equal(restored.trusted, true)
  view = restored.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '信任恢复后、重取完成前不得展示旧金额')
  const raceClaim = await guard.claimAlerts()
  assert.equal(raceClaim.alerts.some((a) => a.sourceId === SOURCE_ID && a.gapCents === view?.budget?.gapCents), false)
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2, '信任恢复后自动重取')
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.level, 'red')
  assert.equal(view.budget.computedAt, new Date(clock.state.nowMs).toISOString())
  const claim = await guard.claimAlerts()
  assert.equal(claim.alerts.length, 1)
  assert.equal(claim.alerts[0].reason, 'entered')
  assert.equal(alertsStateOf(env.profileDir).sources[SOURCE_ID].alertedOn, beijingDayOf(clock))
  guard.dispose()
})

test('返工1：apply 信任翻转在途取消 + 迟到丢弃 + 恢复重取；真实订阅 network.onTrustedChange 与 session/event(turn/end)', async () => {
  const clock = manualClock()
  const realDateNow = Date.now
  Date.now = () => clock.state.nowMs
  try {
    let trusted = true
    const trustListeners = new Set()
    const pending = []
    const env = setup({
      clock,
      scenario: { balance: '50.00' },
      fetchHandler: (url, init, n) => {
        if (n === 1) {
          // 第 2 次请求挂起，模拟离网时在途迟到
          return new Promise((resolve, reject) => {
            pending.push({ resolve, reject, init })
            init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
          })
        }
        return jsonResponse(payloadAtClock(clock, env.scenario))
      },
    })
    const fetch = env.fetch
    const network = {
      trustedNetwork: () => trusted,
      fetchImpl: (url, init) => fetch.fetchImpl(url, init),
      onTrustedChange(listener) {
        trustListeners.add(listener)
        return () => trustListeners.delete(listener)
      },
    }
    const webServer = makeFakeWebServer()
    const { ctx, onCalls } = makeFakeCtx({ credentials: env.credentials, webServer })
    const guard = apply(ctx, settings(), { store: env.store, profileDir: env.profileDir, featureId: 'ai-quota-guard', network })
    await new Promise((resolve) => setImmediate(resolve))
    await guard.whenIdle()
    assert.ok(onCalls.some(([eventName, kind]) => eventName === 'session/event' && kind === 'function'), 'apply 必须注册 session/event 监听')
    assert.equal(trustListeners.size, 1, 'apply 必须订阅网络可信变化')

    const entry = webServer.registrations[0]
    const authRes = makeRes()
    await entry.registration.handler(
      { method: 'POST', url: `${HTTP_PREFIX}/authorize`, headers: { host: '127.0.0.1:3080', [PLUGIN_HEADER]: PLUGIN_HEADER_VALUE }, body: { sourceId: SOURCE_ID, expectedBinding: STANDARD_BINDING } },
      authRes,
    )
    assert.equal(authRes.statusCode, 200)
    assert.equal(authRes.body.ok, true)
    assert.equal(fetch.calls.length, 1)
    assert.deepEqual(env.credentials.calls, ['dsh-ai-quota-guard/acme-token'])
    assert.equal(authRes.body.state.sources.find((item) => item.id === SOURCE_ID).budget.level, 'red')

    // 非 turn/end 事件不触发请求
    ctx.emit('session/event', { id: 's1' }, { type: 'turn/start' })
    ctx.emit('session/event', { id: 's1' }, null)
    await new Promise((resolve) => setImmediate(resolve))
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 1)

    // task-end 是自动原因，遵守红预算近线节奏 60s
    const early = await guard.trigger('task-end')
    assert.deepEqual(early.skipped, [{ sourceId: SOURCE_ID, reason: 'not-due' }])
    clock.advance(60_000)
    ctx.emit('session/event', { id: 's1' }, { type: 'turn/end' })
    await new Promise((resolve) => setImmediate(resolve))
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 2, 'turn/end 触发 task-end 刷新')

    // 离网：通过 onTrustedChange 通知 → syncTrust 取消并休眠
    trusted = false
    for (const listener of [...trustListeners]) listener(false)
    await new Promise((resolve) => setImmediate(resolve))
    await guard.whenIdle()
    let state = guard.getState()
    assert.equal(state.ok, false)
    assert.equal(state.reason, 'network-untrusted')
    assert.equal(state.sources.find((item) => item.id === SOURCE_ID).budget, null)

    // 在途请求 + 离网：取消并丢弃迟到
    clock.advance(5 * 60_000)
    trusted = true
    for (const listener of [...trustListeners]) listener(true)
    await new Promise((resolve) => setImmediate(resolve))
    // 此刻第 3 次请求挂起在途
    assert.equal(fetch.calls.length, 3)
    trusted = false
    for (const listener of [...trustListeners]) listener(false)
    await new Promise((resolve) => setImmediate(resolve))
    await guard.whenIdle()
    state = guard.getState()
    assert.equal(state.ok, false)
    assert.equal(state.sources.find((item) => item.id === SOURCE_ID).budget, null)

    // 恢复：通知 → syncTrust → admit 立即重取（第 4 次成功）
    trusted = true
    clock.advance(1000)
    for (const listener of [...trustListeners]) listener(true)
    await new Promise((resolve) => setImmediate(resolve))
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 4)
    state = guard.getState()
    assert.equal(state.ok, true)
    assert.equal(state.sources.find((item) => item.id === SOURCE_ID).budget.level, 'red')

    // dispose：移除 session/event 与信任监听、注销路由、释放调度器
    guard.dispose()
    assert.equal(ctx.listenerCount('session/event'), 0)
    assert.equal(trustListeners.size, 0)
    assert.equal(entry.active, false)
    assert.equal(guard.getState().phase, 'disposed')
    const callsAfterDispose = fetch.calls.length
    ctx.emit('session/event', { id: 's1' }, { type: 'turn/end' })
    for (const listener of [...trustListeners]) listener(true)
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(fetch.calls.length, callsAfterDispose)
  } finally {
    Date.now = realDateNow
  }
})

test('返工1：宿主只给散落顶层 fetchImpl/trustedNetwork（不是受控网络服务）不被采用：安全休眠、零凭据零请求', async () => {
  for (const hostExtra of [
    { trustedNetwork: () => true, fetchImpl: () => { throw new Error('must not fetch') } },
    { network: { trustedNetwork: 'yes', fetchImpl: 'nope' } },
    { network: 'https://not-a-service.example' },
  ]) {
    const store = makeStore()
    const profileDir = tempDir()
    const credentials = makeCredentials()
    const webServer = makeFakeWebServer()
    const { ctx } = makeFakeCtx({ credentials, webServer })
    const guard = apply(ctx, settings(), { store, profileDir, featureId: 'ai-quota-guard', ...hostExtra })
    await new Promise((resolve) => setImmediate(resolve))
    await guard.whenIdle()
    const state = guard.getState()
    assert.equal(state.ok, false)
    assert.equal(state.phase, 'sleeping')
    assert.equal(state.reason, 'transport-unavailable')
    assert.deepEqual(state.gaps, ['transport-unavailable', 'network-signal-unavailable'])
    assert.deepEqual(state.capabilities, { transport: false, networkSignal: false, credentialReader: true, stateStore: true })
    assert.equal(credentials.calls.length, 0)
    const trig = await guard.trigger('manual')
    assert.equal(trig.skipped, 'transport-unavailable')
    guard.dispose()
  }
})

test('返工1：network 仅有 fetchImpl 缺 trustedNetwork 时仍拒绝（gaps 只缺信号），不授权不请求', async () => {
  const store = makeStore()
  const profileDir = tempDir()
  const credentials = makeCredentials()
  const webServer = makeFakeWebServer()
  const fetch = makeFetch(() => {
    throw new Error('must not fetch without trusted signal')
  })
  const { ctx } = makeFakeCtx({ credentials, webServer })
  const guard = apply(ctx, settings(), { store, profileDir, featureId: 'ai-quota-guard', network: { fetchImpl: fetch.fetchImpl } })
  await new Promise((resolve) => setImmediate(resolve))
  await guard.whenIdle()
  const state = guard.getState()
  assert.equal(state.ok, false)
  assert.equal(state.reason, 'network-signal-unavailable')
  assert.deepEqual(state.gaps, ['network-signal-unavailable'])
  assert.equal(state.capabilities.transport, true)
  assert.equal(state.capabilities.networkSignal, false)
  assert.equal(fetch.calls.length, 0)
  assert.equal(credentials.calls.length, 0)
  guard.dispose()
})

// ———————————————————————— 11. 返工R2：双时效（snapshotAsOf + computedAt）与授权绑定确认 ————————————————————————

test('返工R2：预算有效性同时校验 snapshotAsOf 与 computedAt——缺失/非法/未来/超龄一律拒绝', () => {
  const asOf = new Date(NOW_MS - 14 * 60_000).toISOString()
  const good = {
    usable: true,
    stale: false,
    snapshotAsOf: asOf,
    computedAt: NOW_ISO,
    staleAfterMs: 900_000,
    today: '2026-03-18',
    period: '2026-03',
  }
  // 快照 14 分钟旧、计算时间新鲜：当前仍有效
  assert.equal(budgetValidityReason(good, { nowMs: NOW_MS }), null)
  // 再过 61 秒：快照年龄 15 分 1 秒 > 15 分钟 → 过期（即使 computedAt 仍新鲜）
  assert.equal(budgetValidityReason(good, { nowMs: NOW_MS + 61_000 }), 'stale')
  // 边界：恰好 15 分钟仍有效，多 1 毫秒过期
  assert.equal(budgetValidityReason(good, { nowMs: NOW_MS + 60_000 }), null)
  assert.equal(budgetValidityReason(good, { nowMs: NOW_MS + 60_001 }), 'stale')

  // snapshotAsOf 缺失/非法/未来：拒绝
  for (const bad of [undefined, null, '', 'not-a-date', 123, new Date(NOW_MS + 1).toISOString()]) {
    assert.notEqual(budgetValidityReason({ ...good, snapshotAsOf: bad }, { nowMs: NOW_MS }), null, `snapshotAsOf=${String(bad)} 必须被拒绝`)
  }
  // computedAt 缺失/非法/未来/超龄：拒绝（asOf 新鲜也不放行）
  for (const bad of [undefined, null, '', 'not-a-date', new Date(NOW_MS + 1).toISOString(), new Date(NOW_MS - 900_001).toISOString()]) {
    assert.notEqual(budgetValidityReason({ ...good, snapshotAsOf: NOW_ISO, computedAt: bad }, { nowMs: NOW_MS }), null, `computedAt=${String(bad)} 必须被拒绝`)
  }
  // 默认时效 15 分钟（缺省 staleAfterMs）
  const { staleAfterMs, ...noLimit } = good
  assert.equal(budgetValidityReason(noLimit, { nowMs: NOW_MS }), null)
  assert.equal(budgetValidityReason(noLimit, { nowMs: NOW_MS + 60_001 }), 'stale')
})

test('返工R2：快照 14 分钟旧再过 61 秒后 getState 清空展示且 claim 不发提醒不记 alertedOn，重取到新鲜结果后才恢复展示与提醒', async () => {
  const clock = manualClock()
  let aged = true
  const env = setup({
    clock,
    fetchHandler: () => {
      const day = beijingDayOf(clock)
      return jsonResponse(buildPayload({
        balance: '50.00',
        asOf: aged ? new Date(NOW_MS - 14 * 60_000).toISOString() : isoOf(clock),
        period: day.slice(0, 7),
        day,
      }))
    },
  })
  const { guard, fetch, profileDir } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.level, 'red')
  assert.equal(view.budget.stale, false, '预算模型本身按 asOf=NOW-14min 计算时尚未过期')
  assert.equal(view.budget.snapshotAsOf, new Date(NOW_MS - 14 * 60_000).toISOString())
  // 观察已进入风险区间，但尚未领取
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].risk, true)
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, null)

  // 再过 61 秒：快照超龄，展示必须立即失效
  clock.advance(61_000)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '超龄快照不得继续展示')
  assert.equal(view.computedAt, null)
  await guard.whenIdle()
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '自动重取仍得到变老快照时依旧不展示')
  assert.ok(fetch.calls.length >= 2, '失效后必须尝试重取，而不是停留在旧结果')
  const fetchAfterAged = fetch.calls.length
  // 领取：不发提醒、不写 alertedOn、不改变风险区间
  const claimed = await guard.claimAlerts()
  assert.deepEqual(claimed.alerts, [])
  assert.equal(claimed.changed, false)
  const after = alertsStateOf(profileDir).sources[SOURCE_ID]
  assert.equal(after.risk, true)
  assert.equal(after.alertedOn, null)
  assert.ok(fetch.calls.length <= fetchAfterAged + 1, '节流窗口内不得因反复读取引发请求风暴')

  // 数据源恢复新鲜后才重新展示；此前未领取的提醒以 entered 发放
  aged = false
  await guard.trigger('manual')
  await guard.whenIdle()
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.level, 'red')
  assert.equal(guard.getState().ok, true)
  const fresh = await guard.claimAlerts()
  assert.equal(fresh.alerts.length, 1)
  assert.equal(fresh.alerts[0].reason, 'entered')
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, '2026-03-18')
  guard.dispose()
})

test('返工R2：/state 仅暴露不泄密的 bindingDigest；POST /authorize 必须携带用户确认的 expectedBinding，缺确认/旧确认换目标一律 4xx 且不写不请求，新确认成功', async () => {
  const env = setup()
  const { guard, fetch, profileDir, store } = env
  const authFile = path.join(profileDir, '.plugin-manager', 'ai-quota-guard', AUTHORIZATIONS_FILE)
  await guard.trigger('startup')
  await guard.whenIdle()
  const digest0 = bindingDigest(parseSourceDeclaration(declaration()))
  assert.match(digest0, /^[0-9a-f]{64}$/)
  let res = await httpRequest(guard, { urlPath: '/state' })
  assert.equal(res.statusCode, 200)
  let view = res.body.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.bindingDigest, digest0, '/state 必须暴露当前声明的 bindingDigest')
  assert.equal(view.authorized, false)
  // capabilities.credentialReader 只是布尔能力位，不是凭据内容；这里禁止的是声明里的头名/引用/前缀等敏感值。
  for (const forbidden of [TARGET, 'quota/acme-token', 'mapping', 'networkPolicy', 'Authorization', 'Bearer ']) {
    assert.equal(res.text.includes(forbidden), false, `/state 不应泄露 ${forbidden}`)
  }

  // 程序化授权：缺 expectedBinding / 非法 expectedBinding 一律拒绝且不写不发
  await assert.rejects(guard.authorize(SOURCE_ID), (error) => error.code === 'expected-binding-required')
  await assert.rejects(guard.authorize(SOURCE_ID, 'abc'), (error) => error.code === 'expected-binding-required')
  await assert.rejects(guard.authorize(SOURCE_ID, '0'.repeat(64)), (error) => error.code === 'binding-mismatch')

  // HTTP：缺 expectedBinding → 400，不写授权文件、不请求
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID } })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { ok: false, error: 'expected-binding-required' })
  // HTTP：expectedBinding 格式非法 → 400
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID, expectedBinding: 'abc' } })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.body, { ok: false, error: 'expected-binding-required' })
  // HTTP：与当前声明不匹配的确认 → 4xx，不写、不请求
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID, expectedBinding: '0'.repeat(64) } })
  assert.ok(res.statusCode >= 400 && res.statusCode < 500, `不匹配确认必须是 4xx，实际 ${res.statusCode}`)
  assert.equal(res.body.error, 'binding-mismatch')
  assert.equal(fs.existsSync(authFile), false, '失败确认不得写入授权文件')
  assert.equal(fetch.calls.length, 0, '失败确认不得发起请求')
  assert.equal(guard.isAuthorized(SOURCE_ID), false)

  // 携带用户看到的正确 expectedBinding → 成功：写盘绑定摘要一致并请求
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID, expectedBinding: digest0 } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.result.binding, digest0)
  assert.equal(fetch.calls.length, 1)
  const saved0 = JSON.parse(fs.readFileSync(authFile, 'utf8'))
  assert.equal(saved0.length, 1)
  assert.equal(saved0[0].binding, digest0)
  view = res.body.state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, true)
  assert.equal(view.bindingDigest, digest0)

  // 同一 id 换目标：/state 立即给出新摘要，旧页面持有的旧摘要/旧请求体必须被拒绝且不写不发
  const drifted = declaration({ target: 'https://billing-alt.example.test', label: 'Acme 新账单' })
  const digest1 = bindingDigest(parseSourceDeclaration(drifted))
  assert.notEqual(digest1, digest0)
  store.setSources([{ name: 'acme.json', value: drifted }])
  res = await httpRequest(guard, { urlPath: '/state' })
  view = res.body.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.bindingDigest, digest1, '换目标后 /state 必须反映新摘要')
  assert.equal(view.authorized, false, '换目标后旧授权失效')

  // 旧确认（旧摘要）在 rescan 前 → 4xx 不写不发
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID, expectedBinding: digest0 } })
  assert.ok(res.statusCode >= 400 && res.statusCode < 500, `旧确认换目标必须 4xx，实际 ${res.statusCode}`)
  assert.equal(res.body.error, 'binding-mismatch')
  assert.equal(fetch.calls.length, 1, '旧确认不得请求新目标')
  assert.deepEqual(JSON.parse(fs.readFileSync(authFile, 'utf8')), saved0, '旧确认不得改写授权记录')
  // 只带 sourceId 的旧请求体 → 4xx
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID } })
  assert.ok(res.statusCode >= 400 && res.statusCode < 500)
  assert.equal(res.body.error, 'expected-binding-required')
  // 程序化 guard→reader 同样在真正授权时核对
  await assert.rejects(guard.authorize(SOURCE_ID, digest0), (error) => error.code === 'binding-mismatch')
  assert.equal(guard.isAuthorized(SOURCE_ID), false)
  assert.equal(fetch.calls.length, 1)

  // 重扫清旧后：源显示新摘要且未授权，旧确认仍 4xx
  await guard.rescan()
  await guard.whenIdle()
  res = await httpRequest(guard, { urlPath: '/state' })
  view = res.body.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.bindingDigest, digest1)
  assert.equal(view.authorized, false)
  assert.equal(view.budget, null)
  const fetchBefore = fetch.calls.length
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID, expectedBinding: digest0 } })
  assert.ok(res.statusCode >= 400 && res.statusCode < 500, 'rescan 后旧页面确认仍必须 4xx')
  assert.equal(res.body.error, 'binding-mismatch')
  assert.equal(fetch.calls.length, fetchBefore, 'rescan 后旧确认不得请求新目标')
  assert.deepEqual(JSON.parse(fs.readFileSync(authFile, 'utf8')), saved0, 'rescan 后旧确认不得改写授权记录')

  // 用户看到新摘要后重新确认 → 200，写新绑定并请求新目标
  res = await httpRequest(guard, { method: 'POST', urlPath: '/authorize', body: { sourceId: SOURCE_ID, expectedBinding: digest1 } })
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.ok, true)
  assert.equal(res.body.result.binding, digest1)
  assert.equal(fetch.calls.length, fetchBefore + 1)
  assert.equal(fetch.calls.at(-1).url, 'https://billing-alt.example.test/v1/quota')
  const saved1 = JSON.parse(fs.readFileSync(authFile, 'utf8'))
  assert.equal(saved1.length, 1)
  assert.equal(saved1[0].binding, digest1)
  view = res.body.state.sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.authorized, true)
  assert.equal(view.bindingDigest, digest1)
  assert.equal(view.status, 'ok')
  guard.dispose()
})

// ———————————————————————— 12. 返工R3：按源新鲜度补取 30s 窗口（R2-F1 / OBS-M1） ————————————————————————

const R3_STALE_ASOF = new Date(NOW_MS - 14 * 60_000).toISOString()

function flushTasks() {
  return new Promise((resolve) => setImmediate(resolve))
}

function r3AgedPayload(clock) {
  const day = beijingDayOf(clock)
  return jsonResponse(buildPayload({ balance: '50.00', asOf: R3_STALE_ASOF, period: day.slice(0, 7), day }))
}

function r3FreshRedPayload(clock) {
  const day = beijingDayOf(clock)
  return jsonResponse(buildPayload({ balance: '50.00', asOf: isoOf(clock), period: day.slice(0, 7), day }))
}

test('返工R3：首次重取仍旧后，窗口内每 5s 轮询 getState/claimAlerts 不请求；满 30s 自动按源重取一次，仍失效不忙循环不重叠，恢复后展示并进入提醒', async () => {
  const clock = manualClock()
  let fresh = false
  const env = setup({
    clock,
    fetchHandler: () => (fresh ? r3FreshRedPayload(clock) : r3AgedPayload(clock)),
  })
  const { guard, fetch, timers, profileDir } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  // +61s：14 分钟旧快照超龄 → 读取清空并立即自动重取一次（仍返回旧 asOf → 仍失效）
  const T = NOW_MS + 61_000
  clock.set(T)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '超龄预算不展示')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2, '失效后的首次自动重取立即发生一次')
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '首次重取仍是旧快照：不展示')
  assert.equal(view.fetchedAt, null)
  assert.equal(view.status, 'idle')
  let active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000, '仍失效后下一次自动补取应在 30s 窗口到点，而不是 300s 常规节奏')

  // 窗口内每 5s 轮询 getState + claimAlerts（5s..25s，共 5 轮）
  for (let elapsed = 5_000; elapsed <= 25_000; elapsed += 5_000) {
    clock.set(T + elapsed)
    view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
    assert.equal(view.budget, null)
    const claimed = await guard.claimAlerts()
    assert.deepEqual(claimed.alerts, [])
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 2, `窗口内 ${elapsed}ms 的轮询不得引发请求`)
    const rec = alertsStateOf(profileDir).sources[SOURCE_ID]
    assert.equal(rec.risk, true)
    assert.equal(rec.alertedOn, null)
  }
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 5_000, '轮询只能把定时器收敛到窗口剩余 5s，不能推回 300s')

  // 到点 T+30s：仅靠轮询读取（不触发 timer 回调）就必须自动按源补取一次
  clock.set(T + 30_000)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null)
  const claimedAtWindow = await guard.claimAlerts()
  assert.deepEqual(claimedAtWindow.alerts, [])
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3, '30s 窗口到点必须自动重取一次（轮询路径）')
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '到点重取仍是旧快照：继续不展示')

  // 仍失效：同一时点反复读取/领取不得忙循环、不得重叠请求；进入下一 30s 窗口
  for (let i = 0; i < 5; i += 1) {
    guard.getState()
    await guard.claimAlerts()
    await guard.whenIdle()
  }
  assert.equal(fetch.calls.length, 3, '仍失效后不得忙循环或叠加请求')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000, '下一补取窗口重新按 30s 计')
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].risk, true)
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, null)

  // 数据源恢复新鲜：下一窗口到点自动重取得到有效预算，展示并发放 entered 提醒
  fresh = true
  clock.set(T + 60_000)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '恢复前旧结果仍不被投影')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 4, '窗口到点重取一次得到新鲜结果')
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.level, 'red')
  const finalClaim = await guard.claimAlerts()
  assert.equal(finalClaim.alerts.length, 1)
  assert.equal(finalClaim.alerts[0].reason, 'entered')
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, '2026-03-18')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 60_000, '成功后恢复近线常规 60s 节奏（新鲜度窗口清零）')
  guard.dispose()
})

test('返工R3：不轮询时真实到期定时器在 30s 窗口到点自动重取；仍失效进入下一 30s 窗口，恢复后成功并回到常规节奏', async () => {
  const clock = manualClock()
  let fresh = false
  const env = setup({
    clock,
    fetchHandler: () => (fresh ? r3FreshRedPayload(clock) : r3AgedPayload(clock)),
  })
  const { guard, fetch, timers } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  const T = NOW_MS + 61_000
  clock.set(T)
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null)
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  let active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000, '仍失效后必须以 30s 到期定时器驱动下一次补取（非 300s）')

  // 不进行任何读取：只让时钟与到期定时器走到点（T+30s）
  clock.advance(30_000)
  active = timers.active()
  active[0].fn()
  await flushTasks()
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3, '真实到期定时器在 T+30s 自动重取一次')
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null, '仍失效不展示')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000, '仍失效 → 下一 30s 窗口，不忙循环')

  // 第二窗口到点前 1ms 读取（getState+claimAlerts）不请求，只把到期定时器收敛到剩余 1ms
  clock.advance(29_999)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null)
  const earlyClaim = await guard.claimAlerts()
  assert.deepEqual(earlyClaim.alerts, [])
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3, '第二窗口未到点不得请求')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 1, '读取只能收敛定时器剩余时间，不能把它推回 30s/300s')

  // 数据源恢复新鲜；1ms 后定时器到点重取成功 → 展示、entered、常规近线 60s
  fresh = true
  clock.advance(1)
  active[0].fn()
  await flushTasks()
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 4)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.level, 'red')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 60_000, '成功后恢复近线常规节奏')
  const claimed = await guard.claimAlerts()
  assert.equal(claimed.alerts.length, 1)
  assert.equal(claimed.alerts[0].reason, 'entered')
  guard.dispose()
})

test('返工R3：多源时老化/到点补取只刷新失效源，不连带刷新健康源（其计数/节奏/结果保持不变）', async () => {
  const SECOND_ID = 'beta-balance'
  const SECOND_TARGET = 'https://beta-billing.example.test'
  const clock = manualClock()
  const store = makeStore({
    sources: [
      { name: 'acme.json', value: declaration() },
      { name: 'beta.json', value: declaration({ id: SECOND_ID, label: 'Beta 虚构账单', target: SECOND_TARGET }) },
    ],
  })
  const env = setup({
    clock,
    store,
    fetchHandler: (url) => {
      if (String(url).startsWith(SECOND_TARGET)) {
        const day = beijingDayOf(clock)
        return jsonResponse(buildPayload({ balance: '10000.00', asOf: isoOf(clock), period: day.slice(0, 7), day }))
      }
      return r3AgedPayload(clock)
    },
  })
  const { guard, fetch, timers } = env
  const aCalls = () => fetch.calls.filter((call) => String(call.url).startsWith(TARGET)).length
  const bCalls = () => fetch.calls.filter((call) => String(call.url).startsWith(SECOND_TARGET)).length

  await guard.authorize(SOURCE_ID, confirmBinding(guard, SOURCE_ID))
  await guard.whenIdle()
  await guard.authorize(SECOND_ID, confirmBinding(guard, SECOND_ID))
  await guard.whenIdle()
  assert.equal(aCalls(), 1)
  assert.equal(bCalls(), 1)

  const healthyBefore = guard.getState().sources.find((item) => item.id === SECOND_ID)
  assert.equal(healthyBefore.budget.usable, true)
  assert.equal(healthyBefore.budget.level, 'green')
  assert.equal(healthyBefore.status, 'ok')
  assert.equal(healthyBefore.lastAttemptAt, NOW_ISO)
  assert.equal(healthyBefore.nextRefreshAt, new Date(NOW_MS + 300_000).toISOString())

  // +61s：只有 A 的超龄预算失效；A 的首次自动补取不得连带刷新健康的 B
  const T = NOW_MS + 61_000
  clock.set(T)
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null)
  await guard.whenIdle()
  assert.equal(aCalls(), 2, 'A 失效后首次自动补取一次')
  assert.equal(bCalls(), 1, '健康的 B 不得被连带刷新')
  let healthyAfter = guard.getState().sources.find((item) => item.id === SECOND_ID)
  assert.equal(healthyAfter.lastAttemptAt, NOW_ISO)
  assert.equal(healthyAfter.nextRefreshAt, new Date(NOW_MS + 300_000).toISOString())
  assert.equal(healthyAfter.status, 'ok')
  assert.equal(healthyAfter.budget.usable, true)
  assert.equal(healthyAfter.budget.level, 'green')
  let viewA = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(viewA.budget, null)
  let active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000, '只看失效源 A 的 30s 窗口，不被 B 的 300s 或 A 的 300s cadence 影响')

  // 30s 到点：只自动重取 A；B 仍不刷新
  clock.set(T + 30_000)
  guard.getState()
  await guard.claimAlerts()
  await guard.whenIdle()
  assert.equal(aCalls(), 3, 'A 的 30s 窗口到点再补取一次')
  assert.equal(bCalls(), 1, 'A 的到点补取仍不得连带刷新健康的 B')
  healthyAfter = guard.getState().sources.find((item) => item.id === SECOND_ID)
  assert.equal(healthyAfter.lastAttemptAt, NOW_ISO)
  assert.equal(healthyAfter.nextRefreshAt, new Date(NOW_MS + 300_000).toISOString())
  assert.equal(healthyAfter.budget.level, 'green')
  viewA = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(viewA.budget, null)
  assert.equal(viewA.nextRefreshAt, new Date(T + 60_000).toISOString(), 'A 的 nextRefreshAt 反映下一 30s 补取窗口')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000)
  guard.dispose()
})

test('返工R3：补取遇 503 时退避优先于新鲜度 30s 窗口（不绕过/不提前/不叠加），到点重试成功恢复常规节奏', async () => {
  const clock = manualClock()
  let mode = 'stale'
  const env = setup({
    clock,
    fetchHandler: () => {
      if (mode === 'stale') return r3AgedPayload(clock)
      if (mode === '503') return new Response('upstream failed', { status: 503, headers: { 'content-type': 'text/plain' } })
      return r3FreshRedPayload(clock)
    },
  })
  const { guard, fetch, timers } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  const T = NOW_MS + 61_000
  clock.set(T)
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null)
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  for (let elapsed = 5_000; elapsed <= 25_000; elapsed += 5_000) {
    clock.set(T + elapsed)
    guard.getState()
    await guard.claimAlerts()
    await guard.whenIdle()
  }
  assert.equal(fetch.calls.length, 2, '窗口内读取不请求')

  // T+30s 窗口到点：自动补取遇 503 → 清旧结果并进入 30s 退避（到点 T+60s）
  mode = '503'
  clock.set(T + 30_000)
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null)
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'error')
  assert.equal(view.errorCount, 1)
  assert.equal(view.budget, null)
  assert.equal(view.backoffUntil, new Date(T + 60_000).toISOString())
  let active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000, '退避由 backoffUntil 驱动')

  // 退避进行中读取（原新鲜度窗口已到期）不得绕过/提前
  clock.set(T + 45_000)
  guard.getState()
  await guard.claimAlerts()
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3, '退避期内读取不请求（新鲜度窗口不得绕过退避）')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 15_000)

  // 退避到点 T+60s：定时器重试一次再次 503 → 退避翻倍 60s（到点 T+120s）
  clock.set(T + 60_000)
  active = timers.active()
  assert.equal(active.length, 1, '退避期内仍只有一个定时器')
  assert.equal(active[0].ms, 15_000)
  active[0].fn()
  await flushTasks()
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 4)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.errorCount, 2)
  assert.equal(view.backoffUntil, new Date(T + 120_000).toISOString())
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 60_000, '二次退避 60s，不被陈旧的新鲜度窗口抢占')

  // 二次退避内每 15s 读取：不提前、不叠加、不重置退避
  for (let elapsed = 15_000; elapsed <= 45_000; elapsed += 15_000) {
    clock.set(T + 60_000 + elapsed)
    guard.getState()
    await guard.claimAlerts()
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 4)
  }
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.backoffUntil, new Date(T + 120_000).toISOString())
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 15_000)

  // 退避到点 T+120s 数据源恢复：定时器重试成功 → 清零退避、展示、常规近线 60s
  mode = 'fresh'
  clock.set(T + 120_000)
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 15_000)
  active[0].fn()
  await flushTasks()
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 5)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.errorCount, 0)
  assert.equal(view.backoffUntil, null)
  assert.equal(view.failure, null)
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.level, 'red')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 60_000, '成功后恢复常规近线 60s，无残留 30s 新鲜度窗口')

  // 成功后窗口内反复读取不请求
  for (let elapsed = 5_000; elapsed <= 25_000; elapsed += 5_000) {
    clock.set(T + 120_000 + elapsed)
    guard.getState()
    await guard.claimAlerts()
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 5)
  }
  guard.dispose()
})

test('返工R3：补取遇 401 立即鉴权停查并优先于新鲜度窗口（到期不自动重取、无定时器），manual 重试成功恢复常规', async () => {
  const clock = manualClock()
  let mode = 'stale'
  const env = setup({
    clock,
    fetchHandler: () => {
      if (mode === 'stale') return r3AgedPayload(clock)
      if (mode === '401') return new Response('denied', { status: 401 })
      return r3FreshRedPayload(clock)
    },
  })
  const { guard, fetch, timers, profileDir } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  const T = NOW_MS + 61_000
  clock.set(T)
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null)
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  // 首次重取仍旧（读取后清空）：进入 30s 新鲜度补取等待窗口
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null, '首次重取仍旧 → 仍不展示')
  assert.equal(timers.active().length, 1)
  assert.equal(timers.active()[0].ms, 30_000, '首次重取仍旧后进入 30s 补取等待')

  // T+30s 窗口到点自动补取遇 401 → auth-failed 停查，无自动定时器
  mode = '401'
  clock.set(T + 30_000)
  guard.getState()
  await guard.claimAlerts()
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3)
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'auth-failed')
  assert.equal(view.authBlocked, true)
  assert.equal(view.budget, null)
  assert.equal(view.failure.code, 'auth-failed')
  assert.equal(view.nextRefreshAt, null)
  assert.equal(timers.active().length, 0, '鉴权停查优先于新鲜度窗口：不再自动排程')
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].risk, true)
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, null)

  // 越过原新鲜度窗口（T+60s / T+90s）反复读取/领取：不自动重试、无定时器、不发放不标记
  for (const elapsed of [30_000, 60_000]) {
    clock.set(T + 30_000 + elapsed)
    guard.getState()
    const claimed = await guard.claimAlerts()
    assert.deepEqual(claimed.alerts, [])
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 3, '鉴权停查期间到点也不得自动重取')
    assert.equal(timers.active().length, 0)
  }
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, null)

  // manual 重试一次成功：清 authBlocked、展示、常规近线 60s、提醒 entered
  mode = 'fresh'
  clock.set(T + 90_000)
  const res = await guard.trigger('manual')
  await guard.whenIdle()
  assert.deepEqual(res.started, [SOURCE_ID])
  assert.equal(fetch.calls.length, 4)
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.status, 'ok')
  assert.equal(view.authBlocked, false)
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.level, 'red')
  assert.equal(timers.active().length, 1)
  assert.equal(timers.active()[0].ms, 60_000)
  const claimed = await guard.claimAlerts()
  assert.equal(claimed.alerts.length, 1)
  assert.equal(claimed.alerts[0].reason, 'entered')
  guard.dispose()
})

test('返工R3：新鲜度补取等待期间离网/撤权立即取消（清空、撤定时器），原窗口到点不再请求；恢复可信后重新同步并展示', async () => {
  const clock = manualClock()
  let trustedFlag = true
  let fresh = false
  const env = setup({
    clock,
    trustedNetwork: () => trustedFlag,
    fetchHandler: () => (fresh ? r3FreshRedPayload(clock) : r3AgedPayload(clock)),
  })
  const { guard, fetch, timers, profileDir } = env
  await guard.authorize(SOURCE_ID, confirmBinding(guard))
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 1)

  const T = NOW_MS + 61_000
  clock.set(T)
  assert.equal(guard.getState().sources.find((item) => item.id === SOURCE_ID).budget, null)
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 2)
  let active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000, '处于 30s 补取等待窗口')

  // 离网（不显式调用 syncTrust，仅读取）：立即休眠、清空、取消补取定时器
  trustedFlag = false
  const sleeping = guard.getState()
  assert.equal(sleeping.ok, false)
  assert.equal(sleeping.phase, 'sleeping')
  assert.equal(sleeping.reason, 'network-untrusted')
  assert.equal(sleeping.sources.find((item) => item.id === SOURCE_ID).budget, null)
  assert.equal(sleeping.sources.find((item) => item.id === SOURCE_ID).nextRefreshAt, null)
  assert.equal(timers.active().length, 0, '离网即取消新鲜度补取定时器')

  // 越过原 30s 窗口反复读取/领取：不请求、不发提醒、不标记
  for (const elapsed of [30_000, 60_000]) {
    clock.set(T + elapsed)
    guard.getState()
    const claimed = await guard.claimAlerts()
    assert.deepEqual(claimed.alerts, [])
    await guard.whenIdle()
    assert.equal(fetch.calls.length, 2, '离网期间原窗口到点也不得请求')
    assert.equal(timers.active().length, 0)
  }
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, null)
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].risk, true)

  // 恢复可信：读取时点自动唤醒并重取；数据源已恢复新鲜 → 展示并 entered
  fresh = true
  trustedFlag = true
  clock.set(T + 60_000)
  const wake = guard.getState()
  assert.equal(wake.phase, 'active')
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 3, '恢复可信后重新同步取回一次')
  let view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget.usable, true)
  assert.equal(view.budget.level, 'red')
  const claimedAfterWake = await guard.claimAlerts()
  assert.equal(claimedAfterWake.alerts.length, 1)
  assert.equal(claimedAfterWake.alerts[0].reason, 'entered')
  assert.equal(alertsStateOf(profileDir).sources[SOURCE_ID].alertedOn, '2026-03-18')

  // 再次老化（15 分钟后）→ 首次自动补取仍旧 → 进入 30s 等待窗口
  fresh = false
  clock.advance(900_000 + 1_000)
  const agedNow = clock.state.nowMs
  view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
  assert.equal(view.budget, null)
  await guard.whenIdle()
  assert.equal(fetch.calls.length, 4, '再次老化后的首次自动补取')
  active = timers.active()
  assert.equal(active.length, 1)
  assert.equal(active[0].ms, 30_000)

  // 撤权：取消在途/清结果、清提醒状态并取消补取定时器
  const revoked = await guard.revoke(SOURCE_ID)
  assert.equal(revoked, true)
  assert.equal(guard.isAuthorized(SOURCE_ID), false)
  assert.equal(timers.active().length, 0, '撤权即取消补取定时器')
  const afterRevoke = fetch.calls.length
  assert.equal(afterRevoke, 4)
  // 原窗口到点及之后反复读取：不请求、不展示、不领取
  for (const elapsed of [30_000, 60_000]) {
    clock.set(agedNow + elapsed)
    view = guard.getState().sources.find((item) => item.id === SOURCE_ID)
    assert.equal(view.authorized, false)
    assert.equal(view.budget, null)
    const claimed = await guard.claimAlerts()
    assert.deepEqual(claimed.alerts, [])
    await guard.whenIdle()
    assert.equal(fetch.calls.length, afterRevoke, '撤权后原补取窗口到点也不得请求')
  }
  assert.equal(timers.active().length, 0)
  guard.dispose()
})

test('apply 在 webServer 晚于本功能就绪时不会触发未注入属性读取，并延后注册路由', async () => {
  const base = makeFakeCtx({ credentials: makeCredentials() })
  const injected = []
  base.ctx.inject = (names, callback) => {
    injected.push({ names, callback })
  }
  // Cordis 4.2.1 的插件上下文是严格代理：未声明依赖时读取未知服务属性会抛错。
  // ctx.get 不受此限制，因此启动早期 webServer 尚不可用（get 返回 undefined）时，
  // 不能再用 ctx.webServer 作为探测条件。这里同时在读写两侧复现真实约束。
  const strictCtx = new Proxy(base.ctx, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver)
      if (typeof property === 'string') throw new Error(`cannot get property "${property}" without inject`)
      return undefined
    },
  })
  const guard = apply(strictCtx, settings(), {
    store: makeStore(),
    profileDir: tempDir(),
    featureId: 'ai-quota-guard',
  })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(guard.getState().phase, 'sleeping')
  assert.equal(injected.length, 1)
  assert.deepEqual(injected[0].names, ['webServer'])

  const webServer = makeFakeWebServer()
  const injectedCtx = {
    get(name) {
      return name === 'webServer' ? webServer : undefined
    },
  }
  injected[0].callback(injectedCtx)
  assert.equal(webServer.registrations.length, 1)
  assert.equal(webServer.registrations[0].active, true)
  assert.equal(webServer.registrations[0].registration.path, HTTP_PREFIX)
  // 真实 Cordis 在卸载 fiber 时会执行 ctx.effect 收集的清理函数；fake ctx
  // 不托管 fiber，因此在这里显式运行同一组 disposer 再释放守护实例。
  for (const dispose of base.disposers) dispose()
  guard.dispose()
  assert.equal(webServer.registrations[0].active, false)
})
