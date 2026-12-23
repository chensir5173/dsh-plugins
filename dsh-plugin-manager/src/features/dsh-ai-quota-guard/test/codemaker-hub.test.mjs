// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/codemaker-hub.test.mjs
// CodeMaker Hub 受限适配器：只使用虚构程序和虚构 HTTP 响应，不访问网络或真实凭据。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CODEMAKER_HUB_ADAPTER, CODEMAKER_HUB_DEFAULT_BINARY, CODEMAKER_HUB_PATH, CODEMAKER_HUB_STALE_AFTER_MS, CODEMAKER_HUB_TARGET, createCodeMakerHubTransport } from '../src/builtin-adapter.js'
import { createQuotaGuard, createStatusTransport, DEFAULT_STALE_AFTER_MS } from '../src/index.js'
import { bindingDigest, createAuthorization, mapResponseToSnapshot, parseSourceDeclaration, verifyAuthorization } from '../src/sources.js'
import { TransportError } from '../src/transport.js'

const NOW_MS = Date.UTC(2026, 11, 22, 10, 30, 0) // 北京时间 18:30
const FAKE_TOKEN = 'fixture-token-never-real'
const BINARY = 'C:/Fixture Hub/codemaker-hub-gui.exe'

function rawDeclaration(overrides = {}) {
  const value = { schemaVersion: 1, id: 'codemaker-hub', label: 'CodeMaker', adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, timeoutMs: 5000, ...overrides }
  for (const key of Object.keys(value)) if (value[key] === undefined) delete value[key]
  return value
}

function quotaPayload(overrides = {}) {
  return {
    user: 'must-not-be-copied',
    last_updated_at: '2026-12-22T18:17:08.266000',
    quota_config: { monthly_quota: 5000.0, is_active: true, reset_day: 1 },
    current_month: { year: 2026, month: 12, usage_cost: 4305.14, remaining: 694.86, percentage: 86.1, model_costs: { secretModel: 'must-not-be-copied' } },
    ...overrides,
  }
}

function dailyPayload(overrides = {}) {
  return {
    user: 'must-not-be-copied',
    records: [
      { snapshot_date: '2026-12-22', total_cost: 120.75, synced_at: '2026-12-22 18:29:47', model_costs: { 'model-a': 100.5, 'model-b': 20.25 }, ...overrides },
      { snapshot_date: '2026-12-23', total_cost: 0, synced_at: null, model_costs: {} },
    ],
  }
}

function fixture(options = {}) {
  const calls = []
  const helperCalls = []
  const helperRunner = async (binary, args, opts) => {
    helperCalls.push({ binary, args, opts })
    return JSON.stringify({ access_token: FAKE_TOKEN, access_user: 'ignored', environment: 'fixture' })
  }
  const requestImpl = async (url, init) => {
    calls.push({ url: String(url), headers: { ...init.headers } })
    if (url.pathname.startsWith('/api/v1/user_quota/usage')) return { status: 200, body: JSON.stringify(options.quota || quotaPayload()) }
    return { status: 200, body: JSON.stringify(options.daily || dailyPayload()) }
  }
  return { calls, helperCalls, helperRunner, requestImpl }
}

test('适配器声明只能选择内置 CodeMaker Hub，固定端点/映射并纳入授权绑定', () => {
  const parsed = parseSourceDeclaration(rawDeclaration())
  assert.equal(parsed.adapter, CODEMAKER_HUB_ADAPTER)
  assert.equal(parsed.hubBinary, BINARY)
  assert.equal(parsed.target, CODEMAKER_HUB_TARGET)
  assert.equal(parsed.path, CODEMAKER_HUB_PATH)
  assert.equal(parsed.credential, null)
  assert.equal(parsed.networkPolicy, 'trusted')
  assert.equal(parsed.dailyUsage, null)
  assert.equal(parsed.mapping.balance.path, 'remaining')
  assert.equal(parsed.mapping.todaySpend.models, null)
  assert.equal(parseSourceDeclaration(rawDeclaration({ hubBinary: undefined })).hubBinary, CODEMAKER_HUB_DEFAULT_BINARY)
  assert.throws(() => parseSourceDeclaration(rawDeclaration({ adapter: 'other' })), /适配器不受支持/)
  assert.throws(() => parseSourceDeclaration(rawDeclaration({ hubBinary: 'bad\npath' })), /程序路径不合法/)
  assert.throws(() => parseSourceDeclaration(rawDeclaration({ target: 'https://evil.example.test' })), /未知字段/)
  assert.throws(() => parseSourceDeclaration(rawDeclaration({ path: '/anything' })), /未知字段/)
  assert.throws(() => parseSourceDeclaration(rawDeclaration({ credential: { ref: 'quota/x', header: 'X', prefix: '' } })), /未知字段/)
  const auth = createAuthorization(parsed, { now: NOW_MS })
  assert.equal(verifyAuthorization(parsed, auth), true)
  const changedBinary = parseSourceDeclaration(rawDeclaration({ hubBinary: 'C:/Other/codemaker-hub-gui.exe' }))
  assert.notEqual(bindingDigest(changedBinary), bindingDigest(parsed))
  assert.equal(verifyAuthorization(changedBinary, auth), false)
  assert.notEqual(bindingDigest(parsed), bindingDigest(parseSourceDeclaration({ schemaVersion: 1, id: 'codemaker-hub', target: 'https://billing.example.test', path: '/v1/quota', mapping: { balance: { path: 'balance', unit: 'major' }, currency: 'currency', period: 'period', asOf: { path: 'asOf', format: 'iso8601' } } })))
})

test('固定端点读取月度人民币额度与今日模型费用，归一为同一快照且不复制无关敏感字段', async () => {
  const f = fixture()
  const transport = createCodeMakerHubTransport({ helperRunner: f.helperRunner, requestImpl: f.requestImpl, now: () => NOW_MS })
  const declaration = parseSourceDeclaration(rawDeclaration())
  const result = await transport.get({ adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, target: CODEMAKER_HUB_TARGET, path: CODEMAKER_HUB_PATH, timeoutMs: 5000, trustedNetwork: () => true })
  assert.equal(result.status, 200)
  assert.equal(f.calls.length, 2)
  assert.equal(f.calls[0].url, 'https://api-code-maker.nie.netease.com/api/v1/user_quota/usage?quota_type=global')
  assert.equal(f.calls[1].url, 'https://api-code-maker.nie.netease.com/vega/user_daily_cost?start_time=2026-12-22&end_time=2026-12-23')
  assert.equal(f.calls[0].headers['X-Access-Token'], FAKE_TOKEN)
  assert.equal(f.calls[1].headers['X-Access-Token'], FAKE_TOKEN)
  assert.equal(f.calls[1].headers['X-Auth-Project'], 'dep305')
  assert.deepEqual(f.helperCalls[0], { binary: BINARY, args: ['hub-auth-helper', 'user-info'], opts: { timeoutMs: 5000 } })
  const payload = JSON.parse(result.text)
  assert.deepEqual(payload, {
    remaining: '694.86', monthlyQuota: '5000.00', used: '4305.14', currency: 'CNY', period: '2026-12', asOf: '2026-12-22T10:17:08.266Z',
    rows: [
      { id: 'codemaker-hub:model-a', model: 'model-a', date: '2026-12-22', amount: '100.50', currency: 'CNY', period: '2026-12', asOf: '2026-12-22T10:17:08.266Z' },
      { id: 'codemaker-hub:model-b', model: 'model-b', date: '2026-12-22', amount: '20.25', currency: 'CNY', period: '2026-12', asOf: '2026-12-22T10:17:08.266Z' },
    ],
  })
  assert.equal(result.text.includes('must-not-be-copied'), false)
  assert.equal(result.text.includes(FAKE_TOKEN), false)
  const snapshot = mapResponseToSnapshot(declaration, payload)
  assert.equal(snapshot.balanceCents, 69486)
  assert.equal(snapshot.quotaCents, 500000)
  assert.equal(snapshot.monthSpendCents, 430514)
  assert.equal(snapshot.currency, 'CNY')
  assert.equal(snapshot.period, '2026-12')
  assert.equal(snapshot.asOf, '2026-12-22T10:17:08.266Z')
  assert.equal(snapshot.todaySpend.length, 2)
  assert.equal(snapshot.todaySpend[0].amountCents, 10050)
  assert.equal(snapshot.todaySpend[1].amountCents, 2025)
  // 主额度较新、当日费用较旧时，组合快照与全部消费行统一回退到较旧的观测时刻。
  const newerQuota = fixture({ quota: quotaPayload({ last_updated_at: '2026-12-22T18:32:07.101000' }) })
  const newer = await createCodeMakerHubTransport({ helperRunner: newerQuota.helperRunner, requestImpl: newerQuota.requestImpl, now: () => NOW_MS })
    .get({ adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, target: CODEMAKER_HUB_TARGET, path: CODEMAKER_HUB_PATH, trustedNetwork: () => true })
  assert.equal(JSON.parse(newer.text).asOf, '2026-12-22T10:29:47.000Z')
  assert.ok(JSON.parse(newer.text).rows.every((row) => row.asOf === '2026-12-22T10:29:47.000Z'))
})

test('适配器失败均不泄露令牌或响应原文，真实错误码可用于鉴权停查与退避', async () => {
  const caseWith = async (requestImpl, helperRunner = async () => JSON.stringify({ access_token: FAKE_TOKEN })) => {
    const transport = createCodeMakerHubTransport({ helperRunner, requestImpl, now: () => NOW_MS })
    return transport.get({ adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, target: CODEMAKER_HUB_TARGET, path: CODEMAKER_HUB_PATH, trustedNetwork: () => true })
  }
  await assert.rejects(caseWith(async () => ({ status: 200, body: '{bad' })), (error) => error instanceof TransportError && error.code === 'invalid-response' && !error.message.includes(FAKE_TOKEN))
  await assert.rejects(caseWith(async () => ({ status: 200, body: JSON.stringify(quotaPayload({ current_month: { year: 2026, month: 12, usage_cost: 4305.14, remaining: 'secret-raw' } })) })), (error) => error.code === 'invalid-response' && !error.message.includes('secret-raw'))
  await assert.rejects(caseWith(async (url) => url.pathname.startsWith('/api/v1/user_quota/usage') ? { status: 200, body: JSON.stringify(quotaPayload()) } : { status: 401, body: 'unauthorized-secret' }), (error) => error.code === 'http-status' && error.status === 401)
  const limited = createStatusTransport(createCodeMakerHubTransport({ helperRunner: async () => JSON.stringify({ access_token: FAKE_TOKEN }), requestImpl: async (url) => url.pathname.startsWith('/api/v1/user_quota/usage') ? { status: 429, body: '' } : { status: 200, body: '{}' }, now: () => NOW_MS }))
  await assert.rejects(limited.get({ adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, target: CODEMAKER_HUB_TARGET, path: CODEMAKER_HUB_PATH, trustedNetwork: () => true }), (error) => error.code === 'rate-limited')
  await assert.rejects(caseWith(async () => ({ status: 200, body: JSON.stringify(quotaPayload()) }), async () => { throw new Error(`helper leaked ${FAKE_TOKEN}`) }), (error) => error.code === 'auth-failed' && !error.message.includes(FAKE_TOKEN))
  for (const records of [[], [{ snapshot_date: '2026-12-22', synced_at: null, model_costs: {} }]]) {
    const incomplete = fixture({ daily: { records } })
    const transport = createCodeMakerHubTransport({ helperRunner: incomplete.helperRunner, requestImpl: incomplete.requestImpl, now: () => NOW_MS })
    await assert.rejects(transport.get({ adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, target: CODEMAKER_HUB_TARGET, path: CODEMAKER_HUB_PATH, trustedNetwork: () => true }), (error) => error.code === 'invalid-response')
  }
  let calls = 0
  const untrusted = createCodeMakerHubTransport({ helperRunner: async () => '', requestImpl: async () => { calls += 1; return { status: 200, body: '{}' } }, now: () => NOW_MS })
  await assert.rejects(untrusted.get({ adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, target: CODEMAKER_HUB_TARGET, path: CODEMAKER_HUB_PATH, trustedNetwork: () => false }), (error) => error.code === 'network-untrusted')
  assert.equal(calls, 0)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(untrusted.get({ adapter: CODEMAKER_HUB_ADAPTER, hubBinary: BINARY, target: CODEMAKER_HUB_TARGET, path: CODEMAKER_HUB_PATH, trustedNetwork: () => true, signal: controller.signal }), (error) => error.code === 'aborted')
  assert.equal(calls, 0)
})

test('显式声明适配器后，守护自动装载受限读取能力；授权后通过真实调度/预算得到可用人民币额度', async () => {
  const f = fixture()
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codemaker-hub-guard-'))
  try {
    const items = [{ name: 'codemaker.json', value: rawDeclaration() }]
    const store = {
      listResources(feature, resource) {
        if (feature !== 'ai-quota-guard') return { items: [], errors: [] }
        if (resource === 'sources') return { items, errors: [] }
        return { items: [], errors: [] }
      },
    }
    const guard = createQuotaGuard({
      store,
      profileDir,
      settings: { monthlyBudgetCents: 500000, dailyGuaranteeCents: 2000, yellowBufferCents: 10000, guaranteeModels: ['model-a', 'model-b'], showSidebar: true, showComposer: true, alertsEnabled: true },
      now: () => NOW_MS,
      codeMakerHub: { helperRunner: f.helperRunner, requestImpl: f.requestImpl, now: () => NOW_MS },
    })
    await guard.trigger('startup')
    await guard.whenIdle()
    let state = guard.getState()
    assert.equal(state.phase, 'active')
    assert.deepEqual(state.gaps, [])
    assert.deepEqual(state.capabilities, { transport: true, networkSignal: true, credentialReader: false, stateStore: true })
    assert.equal(state.sources[0].authorized, false)
    assert.equal(f.calls.length, 0)
    await guard.authorize('codemaker-hub', state.sources[0].bindingDigest)
    await guard.whenIdle()
    state = guard.getState()
    const view = state.sources[0]
    assert.equal(view.authorized, true)
    assert.equal(view.status, 'ok')
    assert.equal(view.budget.balanceCents, 69486)
    assert.equal(view.budget.monthSpendCents, 430514)
    assert.equal(view.budget.todaySpendKnown, true)
    assert.equal(view.budget.todaySpendCents, 12075)
    assert.equal(view.budget.currency, 'CNY')
    assert.equal(view.budget.usable, true)
    assert.equal(view.budget.stale, false)
    assert.equal(view.budget.staleAfterMs, CODEMAKER_HUB_STALE_AFTER_MS)
    assert.equal(state.staleAfterMs, CODEMAKER_HUB_STALE_AFTER_MS)
    assert.equal(f.calls.length, 2)
    guard.dispose()
  } finally {
    fs.rmSync(profileDir, { recursive: true, force: true })
  }
})

test('混合来源各自刷新并使用独立窗口：普通 HTTPS 走受控传输/15 分钟信号，内置适配器独立于该信号', async () => {
  const f = fixture()
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codemaker-hub-mixed-'))
  const clock = { nowMs: NOW_MS }
  const ordinaryCalls = []
  let ordinaryNetworkTrusted = true
  const ordinaryDeclaration = {
    schemaVersion: 1,
    id: 'ordinary-quota',
    label: '普通受控余额',
    target: 'https://billing.example.test',
    path: '/v1/quota',
    networkPolicy: 'trusted',
    timeoutMs: 5000,
    mapping: {
      balance: { path: 'balance', unit: 'major' },
      quota: { path: 'limit', unit: 'major' },
      currency: 'currency',
      period: 'period',
      asOf: { path: 'asOf', format: 'iso8601' },
      monthSpend: { path: 'monthSpend', unit: 'major' },
      todaySpend: {
        path: 'rows',
        models: ['model-a'],
        id: 'id',
        model: 'model',
        date: 'date',
        amount: { path: 'cost', unit: 'major' },
        currency: 'currency',
      },
    },
  }
  const ordinaryTransport = {
    async get(request) {
      ordinaryCalls.push(request)
      const body = {
        balance: '800.00',
        limit: '5000.00',
        currency: 'CNY',
        period: '2026-12',
        asOf: new Date(clock.nowMs).toISOString(),
        monthSpend: '10.00',
        rows: [{ id: 'ordinary-row', model: 'model-a', date: '2026-12-22', cost: '2.50', currency: 'CNY' }],
      }
      const text = JSON.stringify(body)
      return { status: 200, text, byteLength: Buffer.byteLength(text) }
    },
  }
  try {
    const store = {
      listResources(feature, resource) {
        if (feature !== 'ai-quota-guard') return { items: [], errors: [] }
        if (resource === 'sources') return { items: [{ name: 'codemaker.json', value: rawDeclaration() }, { name: 'ordinary.json', value: ordinaryDeclaration }], errors: [] }
        return { items: [], errors: [] }
      },
    }
    const guard = createQuotaGuard({
      store,
      profileDir,
      settings: { monthlyBudgetCents: 500000, dailyGuaranteeCents: 2000, yellowBufferCents: 10000, guaranteeModels: ['model-a', 'model-b'], showSidebar: true, showComposer: true, alertsEnabled: true },
      now: () => clock.nowMs,
      trustedNetwork: () => ordinaryNetworkTrusted,
      transport: ordinaryTransport,
      codeMakerHub: { helperRunner: f.helperRunner, requestImpl: f.requestImpl, now: () => clock.nowMs },
    })
    await guard.trigger('startup')
    await guard.whenIdle()
    let state = guard.getState()
    assert.equal(state.phase, 'active')
    assert.deepEqual(state.gaps, [])
    for (const id of ['codemaker-hub', 'ordinary-quota']) {
      const view = state.sources.find((item) => item.id === id)
      assert.ok(view && typeof view.bindingDigest === 'string')
      await guard.authorize(id, view.bindingDigest)
      await guard.whenIdle()
    }
    state = guard.getState()
    const adapter = state.sources.find((item) => item.id === 'codemaker-hub')
    const ordinary = state.sources.find((item) => item.id === 'ordinary-quota')
    assert.equal(adapter.status, 'ok')
    assert.equal(adapter.budget.usable, true)
    assert.equal(adapter.budget.staleAfterMs, CODEMAKER_HUB_STALE_AFTER_MS)
    assert.equal(ordinary.status, 'ok')
    assert.equal(ordinary.budget.usable, true)
    assert.equal(ordinary.budget.staleAfterMs, DEFAULT_STALE_AFTER_MS)
    assert.equal(state.staleAfterMs, null, '混合来源的顶层窗口必须显式无单一值，不能把适配器 75 分钟标给普通来源')
    assert.ok(ordinaryCalls.length >= 1)
    assert.ok(ordinaryCalls.every((request) => !('adapter' in request) && request.target === 'https://billing.example.test'))
    assert.ok(f.calls.length >= 2)
    assert.ok(f.calls.every((call) => call.url.startsWith('https://api-code-maker.nie.netease.com/')))

    // 普通来源的可信信号丢失时必须只挂起普通来源；适配器的固定官方端点与独立信任不受影响。
    ordinaryNetworkTrusted = false
    await guard.syncTrust()
    await guard.whenIdle()
    state = guard.getState()
    assert.equal(state.phase, 'active')
    assert.equal(state.sources.find((item) => item.id === 'codemaker-hub').budget.usable, true)
    assert.equal(state.sources.find((item) => item.id === 'ordinary-quota').budget, null)
    assert.equal(state.sources.find((item) => item.id === 'ordinary-quota').status, 'idle')
    ordinaryNetworkTrusted = true
    await guard.syncTrust()
    await guard.whenIdle()
    state = guard.getState()
    assert.equal(state.sources.find((item) => item.id === 'ordinary-quota').budget.usable, true)
    assert.equal(state.sources.find((item) => item.id === 'codemaker-hub').budget.usable, true)

    // 16 分钟后普通来源过期，但组合快照仍处于其 75 分钟窗口：两类各自的预算不能串用窗口。
    clock.nowMs += 16 * 60 * 1000
    state = guard.getState()
    const adapterAfter = state.sources.find((item) => item.id === 'codemaker-hub')
    const ordinaryAfter = state.sources.find((item) => item.id === 'ordinary-quota')
    assert.equal(adapterAfter.budget.usable, true)
    assert.equal(ordinaryAfter.budget, null)
    guard.dispose()

    // 没有为普通来源注入受控传输时，普通来源 fail-closed，但不能拖累已授权的适配器。
    const ordinaryRequestCount = ordinaryCalls.length
    const adapterOnly = createQuotaGuard({
      store,
      profileDir,
      settings: { monthlyBudgetCents: 500000, dailyGuaranteeCents: 2000, yellowBufferCents: 10000, guaranteeModels: ['model-a', 'model-b'], showSidebar: true, showComposer: true, alertsEnabled: true },
      now: () => NOW_MS,
      trustedNetwork: () => true,
      codeMakerHub: { helperRunner: f.helperRunner, requestImpl: f.requestImpl, now: () => NOW_MS },
    })
    await adapterOnly.trigger('startup')
    await adapterOnly.whenIdle()
    state = adapterOnly.getState()
    assert.equal(state.sources.find((item) => item.id === 'codemaker-hub').budget.usable, true)
    assert.equal(state.sources.find((item) => item.id === 'ordinary-quota').budget, null)
    assert.equal(state.sources.find((item) => item.id === 'ordinary-quota').status, 'idle')
    assert.equal(ordinaryCalls.length, ordinaryRequestCount)
    adapterOnly.dispose()
  } finally {
    fs.rmSync(profileDir, { recursive: true, force: true })
  }
})
