// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/sources.test.mjs
// A05 声明式数据源：发现、独立目标授权、可信网络与只读查询、映射到 A03 预算快照。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createConfigStore } from '../../../config-store.js'
import { computeBudget } from '../src/budget.js'
import { createGetTransport, TransportError } from '../src/transport.js'
import {
  SourceError,
  parseSourceDeclaration,
  parseCalendarDeclaration,
  discoverSources,
  discoverCalendars,
  bindingDigest,
  createAuthorization,
  verifyAuthorization,
  mapResponseToSnapshot,
  createSourceReader,
} from '../src/sources.js'

const NOW_MS = Date.UTC(2026, 2, 18, 4, 0, 0)
const NOW_ISO = '2026-03-18T04:00:00.000Z'
const SECRET = 'fake-secret-token'

/** 深拷贝测试夹具，避免用例间相互污染。 */
function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

// R2：授权调用必须携带当前声明的 bindingDigest（旧实现无此方法时回退 null 保持基线中性）。
function bind(reader, id) {
  return typeof reader.bindingDigest === 'function' ? reader.bindingDigest(id) : null
}

/** 完整声明：覆盖凭据、全部映射字段与模型过滤。 */
function fullDeclaration(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'acme-balance',
    label: 'Acme 虚构账单',
    target: 'https://billing.example.test',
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

/** 最小声明：只给出必填字段，其余由解析器补默认值。 */
function minimalDeclaration(overrides = {}) {
  return {
    schemaVersion: 1,
    id: 'acme-min',
    target: 'https://billing.example.test',
    path: '/v1/quota',
    mapping: {
      balance: { path: 'balance', unit: 'minor' },
      currency: 'currency',
      period: 'period',
      asOf: { path: 'as_of' },
    },
    ...overrides,
  }
}

/** 与基准预算夹具一致的虚构账单响应（余额 260.00 元、账期 2026-03、两个模型 8.00+7.50 元）。 */
function payload() {
  return {
    data: {
      wallet: { available: '260.00', currency: 'CNY', month_spent: 0 },
      billing: { period: '2026-03' },
      fetched_at: '2026-03-18T12:00:00+08:00',
      usage: {
        items: [
          { id: 'row-1', model: 'model-alpha', day: '2026-03-18', cost: '8.00', currency: 'CNY' },
          { id: 'row-2', model: 'model-beta', day: '2026-03-18', cost: '7.5', currency: 'CNY' },
          { id: 'row-3', model: 'model-gamma', day: '2026-03-18', cost: '99999.99', currency: 'USD' },
        ],
      },
    },
  }
}

/** 在默认响应上做局部破坏。 */
function mutatedPayload(mutate) {
  const body = payload()
  mutate(body)
  return body
}

/** 用给定 items 模拟 A02 listResources 的返回形状。 */
function makeStore({ sources = [], sourceErrors = [], calendars = [], calendarErrors = [] } = {}) {
  const calls = []
  return {
    calls,
    listResources(id, resource) {
      calls.push({ id, resource })
      if (id !== 'ai-quota-guard') throw new Error(`unexpected feature id: ${id}`)
      if (resource === 'sources') {
        return {
          id,
          resource,
          items: sources.map((entry) => ({ name: entry.name, size: 1, text: '{}', value: entry.value })),
          errors: sourceErrors,
        }
      }
      if (resource === 'calendars') {
        return {
          id,
          resource,
          items: calendars.map((entry) => ({ name: entry.name, size: 1, text: '{}', value: entry.value })),
          errors: calendarErrors,
        }
      }
      throw new Error(`unexpected resource: ${resource}`)
    },
  }
}

/** 记录每次模拟 fetch 调用的 url 与 init。 */
function makeFetch(handler) {
  const calls = []
  async function fetchImpl(url, init) {
    calls.push({ url, init })
    return handler(url, init, calls.length - 1)
  }
  return { fetchImpl, calls }
}

/** 构造 JSON 响应。 */
function jsonResponse(body, { status = 200 } = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return new Response(text, { status, headers: { 'content-type': 'application/json' } })
}

/** 创建带默认可信网络与凭据解析器的 reader。 */
function makeReader(options = {}) {
  const {
    declaration,
    store,
    fetchImpl,
    transport,
    trustedNetwork = () => true,
    resolveCredential = 'resolveCredential' in options ? options.resolveCredential : () => SECRET,
    persist,
    authorizations,
    now = () => NOW_MS,
    enabled = true,
  } = options
  const resolvedStore = store ?? makeStore({ sources: [{ name: 'acme.json', value: declaration ?? fullDeclaration() }] })
  const persisted = []
  const reader = createSourceReader({
    store: resolvedStore,
    enabled,
    now,
    transport: transport ?? createGetTransport({ fetchImpl }),
    trustedNetwork,
    resolveCredential,
    authorizations,
    onAuthorizationsChange: persist ?? ((records) => { persisted.push(clone(records)) }),
  })
  return { reader, persisted }
}

/** 断言 Promise 以 SourceError 拒绝、code 匹配且错误文本不泄露 forbidden 中的任何串。 */
async function rejectsSource(promise, code, forbidden = []) {
  await assert.rejects(promise, (error) => {
    assert.ok(error instanceof Error)
    assert.equal(error.code, code)
    const text = `${error.name}\n${error.message}\n${error.stack ?? ''}\n${JSON.stringify(error)}`
    for (const word of forbidden) {
      assert.equal(text.includes(word), false, `error must not expose: ${word}`)
    }
    return true
  })
}

/** 让声明与响应走一次 refresh，预期映射失败且只发出一次请求。 */
async function mapFailure({ declaration = fullDeclaration(), body, code, forbidden = [] }) {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse(body))
  const { reader } = makeReader({ fetchImpl, declaration })
  await reader.authorize(declaration.id, bind(reader, declaration.id))
  await rejectsSource(reader.refresh(declaration.id), code, forbidden)
  assert.equal(calls.length, 1)
}

/** 轮询等待异步条件成立（用于在途取消/失效用例）。 */
async function waitFor(predicate) {
  for (let i = 0; i < 500; i += 1) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error('condition not reached')
}

// ---------------------------------------------------------------------------
// 声明解析
// ---------------------------------------------------------------------------

test('parseSourceDeclaration：最小声明补全默认策略，完整声明保留全部字段且与入参脱钩', () => {
  const minimal = parseSourceDeclaration(minimalDeclaration())
  assert.equal(minimal.id, 'acme-min')
  assert.equal(minimal.label, null)
  assert.equal(minimal.networkPolicy, 'trusted')
  assert.equal(minimal.timeoutMs, 8000)
  assert.equal(minimal.credential, null)
  assert.deepEqual(minimal.mapping, {
    balance: { path: 'balance', unit: 'minor' },
    currency: 'currency',
    period: 'period',
    asOf: { path: 'as_of', format: 'iso8601' },
    monthSpend: null,
    todaySpend: null,
  })

  const full = parseSourceDeclaration(fullDeclaration())
  assert.equal(full.label, 'Acme 虚构账单')
  assert.equal(full.timeoutMs, 5000)
  assert.deepEqual(full.credential, { ref: 'quota/acme-token', header: 'Authorization', prefix: 'Bearer ' })
  assert.deepEqual(full.mapping.balance, { path: 'data.wallet.available', unit: 'major' })
  assert.deepEqual(full.mapping.asOf, { path: 'data.fetched_at', format: 'iso8601' })
  assert.deepEqual(full.mapping.monthSpend, { path: 'data.wallet.month_spent', unit: 'minor' })
  assert.deepEqual(full.mapping.todaySpend, {
    path: 'data.usage.items',
    models: ['model-alpha', 'model-beta'],
    id: 'id',
    model: 'model',
    date: 'day',
    amount: { path: 'cost', unit: 'major' },
    currency: 'currency',
    period: null,
    asOf: null,
  })

  const raw = fullDeclaration()
  const parsed = parseSourceDeclaration(raw)
  raw.target = 'https://evil.example.test'
  raw.mapping.balance.path = 'hijacked'
  assert.equal(parsed.target, 'https://billing.example.test')
  assert.equal(parsed.mapping.balance.path, 'data.wallet.available')
})

test('parseSourceDeclaration：未知键与不支持的版本一律拒绝', () => {
  assert.throws(() => parseSourceDeclaration('not-an-object'), (e) => e instanceof SourceError && e.code === 'invalid-declaration')
  assert.throws(() => parseSourceDeclaration([]), (e) => e.code === 'invalid-declaration')
  assert.throws(() => parseSourceDeclaration(null), (e) => e.code === 'invalid-declaration')
  for (const bad of [2, '1', 0, null, undefined]) {
    assert.throws(() => parseSourceDeclaration(minimalDeclaration({ schemaVersion: bad })), (e) => e.code === 'unsupported-version')
  }
  assert.throws(() => parseSourceDeclaration(minimalDeclaration({ extra: true })), (e) => e.code === 'unknown-key')

  const credential = fullDeclaration()
  credential.credential.extra = 'x'
  assert.throws(() => parseSourceDeclaration(credential), (e) => e.code === 'unknown-key')

  const mapping = fullDeclaration()
  mapping.mapping.unknown = 'x'
  assert.throws(() => parseSourceDeclaration(mapping), (e) => e.code === 'unknown-key')

  const row = fullDeclaration()
  row.mapping.todaySpend.unknown = 'x'
  assert.throws(() => parseSourceDeclaration(row), (e) => e.code === 'unknown-key')

  const amount = fullDeclaration()
  amount.mapping.todaySpend.amount.extra = 'x'
  assert.throws(() => parseSourceDeclaration(amount), (e) => e.code === 'unknown-key')

  const balance = fullDeclaration()
  balance.mapping.balance.extra = 'x'
  assert.throws(() => parseSourceDeclaration(balance), (e) => e.code === 'unknown-key')

  const asOf = fullDeclaration()
  asOf.mapping.asOf.extra = 'x'
  assert.throws(() => parseSourceDeclaration(asOf), (e) => e.code === 'unknown-key')

  const proto = JSON.parse('{"schemaVersion":1,"id":"acme-min","__proto__":{"x":1},"target":"https://billing.example.test","path":"/v1","mapping":{"balance":{"path":"b","unit":"minor"},"currency":"c","period":"p","asOf":{"path":"a"}}}')
  assert.throws(() => parseSourceDeclaration(proto), (e) => e.code === 'unknown-key')
})

test('parseSourceDeclaration：独立目标、路径、策略、超时、标签与 id 均受白名单约束', () => {
  for (const id of ['A', '1abc', 'a', 'bad_id', 'bad id', 'a'.repeat(41), '', null, 7]) {
    assert.throws(() => parseSourceDeclaration(minimalDeclaration({ id })), (e) => e.code === 'invalid-id', `id=${String(id)}`)
  }
  assert.equal(parseSourceDeclaration(minimalDeclaration({ id: 'ab' })).id, 'ab')

  for (const target of [
    'http://billing.example.test',
    'https://user:pw@billing.example.test',
    'https://billing.example.test/v1',
    'https://billing.example.test?x=1',
    'https://billing.example.test#frag',
    'ftp://billing.example.test',
    'not a url',
    'https://billing.example.test:99999',
  ]) {
    assert.throws(() => parseSourceDeclaration(minimalDeclaration({ target })), (e) => e.code === 'invalid-target', target)
  }
  assert.equal(parseSourceDeclaration(minimalDeclaration({ target: 'https://billing.example.test:8443' })).target, 'https://billing.example.test:8443')

  for (const p of ['v1/quota', '', 'https://evil.example.test/v1', '//evil.example.test/v1', '/v1#f', '/v1/../admin', '/v 1', '/a\nb']) {
    assert.throws(() => parseSourceDeclaration(minimalDeclaration({ path: p })), (e) => e.code === 'invalid-path', JSON.stringify(p))
  }

  for (const networkPolicy of ['open', 'any', '', null, 1]) {
    assert.throws(() => parseSourceDeclaration(minimalDeclaration({ networkPolicy })), (e) => e.code === 'invalid-network-policy')
  }

  for (const timeoutMs of [999, 30001, 1500.5, '5000', NaN, null]) {
    assert.throws(() => parseSourceDeclaration(minimalDeclaration({ timeoutMs })), (e) => e.code === 'invalid-timeout')
  }
  assert.equal(parseSourceDeclaration(minimalDeclaration({ timeoutMs: 1000 })).timeoutMs, 1000)
  assert.equal(parseSourceDeclaration(minimalDeclaration({ timeoutMs: 30000 })).timeoutMs, 30000)

  for (const label of [123, '', '   ', 'x'.repeat(81), null]) {
    assert.throws(() => parseSourceDeclaration(minimalDeclaration({ label })), (e) => e.code === 'invalid-label')
  }
  assert.equal(parseSourceDeclaration(minimalDeclaration({ label: '  月末账单  ' })).label, '月末账单')
})

test('parseSourceDeclaration：凭据引用、请求头与映射结构受限', () => {
  const credentialCases = [
    { ref: 'bad ref', header: 'X-Api-Key' },
    { ref: 'Quota/token', header: 'X-Api-Key' },
    // 仅允许额度功能专用命名空间 quota/：其他插件/通用/环境变量命名空间一律拒绝
    { ref: 'other/token', header: 'X-Api-Key' },
    { ref: 'credentials/token', header: 'X-Api-Key' },
    { ref: 'env/QUOTA_TOKEN', header: 'X-Api-Key' },
    { ref: 'quota-overflow/token', header: 'X-Api-Key' },
    { ref: 'quota/', header: 'X-Api-Key' },
    { ref: 'quota/token/extra', header: 'X-Api-Key' },
    { ref: 'quota/token', header: 'X Api Key' },
    { ref: 'quota/token', header: 'Host' },
    { ref: 'quota/token', header: 'Cookie' },
    { ref: 'quota/token', header: 'X-Key\r\nInjected' },
    { ref: 'quota/token', header: 'X-Key', prefix: 'Bearer\n' },
    { ref: 'quota/token', header: 'X-Key', prefix: 'x'.repeat(33) },
    'quota/token',
    null,
  ]
  for (const credential of credentialCases) {
    assert.throws(() => parseSourceDeclaration(fullDeclaration({ credential })), (e) => e.code === 'invalid-credential', JSON.stringify(credential))
  }
  assert.deepEqual(
    parseSourceDeclaration(fullDeclaration({ credential: { ref: 'quota/token', header: 'X-Api-Key' } })).credential,
    { ref: 'quota/token', header: 'X-Api-Key', prefix: '' },
  )

  const badMappings = [
    (m) => { m.balance = { path: 'a', unit: 'cents' } },
    (m) => { m.balance = { path: 'a' } },
    (m) => { m.balance = { path: 7, unit: 'minor' } },
    (m) => { m.balance = 'a' },
    (m) => { m.monthSpend = { path: 'a', unit: 'yuan' } },
    (m) => { m.currency = 'data..currency' },
    (m) => { m.period = '' },
    (m) => { m.period = 7 },
    (m) => { m.asOf = { path: 'a', format: 'local' } },
    (m) => { m.asOf = 'a' },
    (m) => { m.balance = { path: 'data.__proto__.x', unit: 'minor' } },
    (m) => { m.balance = { path: 'data.constructor', unit: 'minor' } },
    (m) => { m.balance = { path: 'data.prototype.x', unit: 'minor' } },
    (m) => { m.balance = { path: 'a.b.c.d.e.f.g.h.i', unit: 'minor' } },
    (m) => { m.balance = { path: `${'a'.repeat(120)}.${'b'.repeat(10)}`, unit: 'minor' } },
    (m) => { m.balance = { path: 'data[0]', unit: 'minor' } },
    (m) => { m.balance = { path: '.a', unit: 'minor' } },
    (m) => { m.balance = { path: 'a.', unit: 'minor' } },
    (m) => { m.todaySpend = [] },
    (m) => { m.todaySpend = { path: 'rows', model: '', date: 'day', amount: { path: 'cost', unit: 'minor' } } },
    (m) => { m.todaySpend = { path: 'rows', model: 'model', date: 'day', amount: { path: 'cost' } } },
    (m) => { m.todaySpend = { path: 'rows', model: 'model', date: 'day', amount: 'cost' } },
    (m) => { m.todaySpend = { path: 'rows', models: [], model: 'model', date: 'day', amount: { path: 'cost', unit: 'minor' } } },
    (m) => { m.todaySpend = { path: 'rows', models: ['model-alpha', ''], model: 'model', date: 'day', amount: { path: 'cost', unit: 'minor' } } },
    (m) => { m.todaySpend = { path: 'rows', models: 'model-alpha', model: 'model', date: 'day', amount: { path: 'cost', unit: 'minor' } } },
    (m) => { m.todaySpend = { path: 'rows', model: 'model', date: 'day', amount: { path: 'cost', unit: 'minor' }, currency: 5 } },
    (m) => { m.todaySpend = { path: 'rows', model: 'model', date: 'day', amount: { path: 'cost', unit: 'minor' }, id: '' } },
  ]
  for (const mutate of badMappings) {
    const declaration = fullDeclaration()
    mutate(declaration.mapping)
    assert.throws(() => parseSourceDeclaration(declaration), (e) => e.code === 'invalid-mapping', mutate.toString())
  }

  // 省略可选的行级字段时归一为 null；8 段路径与数组下标路径可用
  const minimalRow = fullDeclaration()
  minimalRow.mapping.todaySpend = { path: 'a.b.c.d.e.f.g.h', model: 'model', date: 'day', amount: { path: 'cost', unit: 'minor' } }
  assert.deepEqual(parseSourceDeclaration(minimalRow).mapping.todaySpend, {
    path: 'a.b.c.d.e.f.g.h',
    models: null,
    id: null,
    model: 'model',
    date: 'day',
    amount: { path: 'cost', unit: 'minor' },
    currency: null,
    period: null,
    asOf: null,
  })

  const indexed = minimalDeclaration()
  indexed.mapping.balance = { path: 'windows.0.balance', unit: 'minor' }
  indexed.mapping.asOf = { path: 'windows.0.as_of', format: 'epochSeconds' }
  const normalized = parseSourceDeclaration(indexed)
  assert.equal(normalized.mapping.balance.path, 'windows.0.balance')
  assert.equal(normalized.mapping.asOf.format, 'epochSeconds')
})

test('parseCalendarDeclaration / discoverCalendars：按年规范化、隔离坏项并拒绝重复年份', () => {
  assert.deepEqual(
    parseCalendarDeclaration({ schemaVersion: 1, year: 2026, holidays: ['2026-01-02', '2026-01-01'], workdays: ['2026-01-04'] }),
    { year: 2026, holidays: ['2026-01-01', '2026-01-02'], workdays: ['2026-01-04'] },
  )
  assert.deepEqual(parseCalendarDeclaration({ year: 2027 }), { year: 2027, holidays: [], workdays: [] })
  assert.throws(() => parseCalendarDeclaration({ schemaVersion: 2, year: 2026 }), (e) => e.code === 'unsupported-version')
  assert.throws(() => parseCalendarDeclaration({ year: 2026, extra: 1 }), (e) => e.code === 'unknown-key')
  assert.throws(() => parseCalendarDeclaration({ year: 2026, holidays: ['2026-01-01'], workdays: ['2026-01-01'] }), (e) => e.code === 'invalid-calendar')
  assert.throws(() => parseCalendarDeclaration({ year: 2026, holidays: '2026-01-01' }), (e) => e.code === 'invalid-calendar')
  assert.throws(() => parseCalendarDeclaration({ year: 2026, holidays: ['2027-01-01'] }), (e) => e.code === 'invalid-calendar')
  assert.throws(() => parseCalendarDeclaration({ year: '2026' }), (e) => e.code === 'invalid-calendar')
  assert.throws(() => parseCalendarDeclaration(null), (e) => e.code === 'invalid-declaration')
  assert.throws(() => parseCalendarDeclaration([]), (e) => e.code === 'invalid-declaration')

  const store = makeStore({
    calendarErrors: [{ name: 'broken.json', code: 'invalid-json', message: 'resource is not valid JSON' }],
    calendars: [
      { name: '2026.json', value: { schemaVersion: 1, year: 2026, holidays: ['2026-01-01'], workdays: ['2026-01-04'] } },
      { name: '2026-copy.json', value: { year: 2026 } },
      { name: 'bad.json', value: { year: 2026, holidays: ['2026-01-01'], workdays: ['2026-01-01'] } },
      { name: 'future.json', value: { year: 2027 } },
    ],
  })
  const result = discoverCalendars(store)
  assert.deepEqual(result.calendars.map((c) => c.year), [2026, 2027])
  assert.deepEqual(result.calendars[0], { year: 2026, holidays: ['2026-01-01'], workdays: ['2026-01-04'] })
  assert.deepEqual(result.errors.map((e) => `${e.name}:${e.code}`), ['broken.json:invalid-json', '2026-copy.json:duplicate-year', 'bad.json:invalid-calendar'])
  assert.deepEqual(store.calls, [{ id: 'ai-quota-guard', resource: 'calendars' }])
})

test('discoverSources：坏 JSON、坏声明与重复 id 隔离，首个 id 生效', () => {
  const store = makeStore({
    sourceErrors: [{ name: 'broken.json', code: 'invalid-json', message: 'resource is not valid JSON' }],
    sources: [
      { name: 'a.json', value: fullDeclaration() },
      { name: 'b.json', value: { ...minimalDeclaration({ id: 'future' }), schemaVersion: 99 } },
      { name: 'c.json', value: null },
      { name: 'd.json', value: fullDeclaration() },
      { name: 'e.json', value: minimalDeclaration({ id: 'second' }) },
    ],
  })
  const result = discoverSources(store)
  assert.deepEqual(result.sources.map((s) => s.id), ['acme-balance', 'second'])
  assert.deepEqual(result.errors.map((e) => `${e.name ?? '-'}:${e.code}`), [
    'broken.json:invalid-json',
    'b.json:unsupported-version',
    'c.json:invalid-declaration',
    'd.json:duplicate-id',
  ])
  assert.deepEqual(store.calls, [{ id: 'ai-quota-guard', resource: 'sources' }])
})

// ---------------------------------------------------------------------------
// 独立目标授权
// ---------------------------------------------------------------------------

test('bindingDigest/createAuthorization/verifyAuthorization：绑定目标、路径、凭据引用与网络策略', () => {
  const decl = parseSourceDeclaration(fullDeclaration())
  const record = createAuthorization(decl, { now: NOW_MS })
  assert.deepEqual(record, { schemaVersion: 1, sourceId: 'acme-balance', binding: bindingDigest(decl), authorizedAt: NOW_ISO })
  assert.match(record.binding, /^[0-9a-f]{64}$/)
  assert.equal(verifyAuthorization(decl, record), true)
  assert.deepEqual(createAuthorization(decl, { now: NOW_MS }), record)

  // 目标、路径、凭据引用/请求头/前缀、网络策略任一变化都必须重新授权
  const variants = [
    fullDeclaration({ target: 'https://other.example.test' }),
    fullDeclaration({ path: '/v2/quota' }),
    (() => { const d = fullDeclaration(); d.credential.ref = 'quota/other-token'; return d })(),
    (() => { const d = fullDeclaration(); d.credential.header = 'X-Api-Key'; return d })(),
    (() => { const d = fullDeclaration(); d.credential.prefix = 'Token '; return d })(),
    // 省略凭据（无凭据源）的绑定必须与带凭据声明不同
    (() => { const d = fullDeclaration(); delete d.credential; return d })(),
  ]
  for (const raw of variants) {
    const next = parseSourceDeclaration(raw)
    assert.notEqual(bindingDigest(next), record.binding)
    assert.equal(verifyAuthorization(next, record), false)
  }
  assert.notEqual(bindingDigest({ ...decl, networkPolicy: 'open' }), record.binding)
  assert.equal(verifyAuthorization({ ...decl, networkPolicy: 'open' }, record), false)

  // 不参与绑定的字段（超时、标签）变化不使授权失效
  assert.equal(bindingDigest({ ...decl, timeoutMs: 9000, label: '新标签' }), record.binding)

  // 记录本身的篡改、缺失与未知版本一律不通过
  assert.equal(verifyAuthorization(decl, { ...record, binding: '0'.repeat(64) }), false)
  assert.equal(verifyAuthorization(decl, { ...record, sourceId: 'other' }), false)
  assert.equal(verifyAuthorization(decl, { ...record, authorizedAt: '2026-03-18T12:00:00' }), false)
  assert.equal(verifyAuthorization(decl, { ...record, authorizedAt: 'yesterday' }), false)
  assert.equal(verifyAuthorization(decl, { ...record, schemaVersion: 2 }), false)
  assert.equal(verifyAuthorization(decl, { ...record, schemaVersion: '1' }), false)
  assert.equal(verifyAuthorization(decl, null), false)
  assert.equal(verifyAuthorization(decl, undefined), false)
  assert.equal(verifyAuthorization(decl, {}), false)
})

test('授权独立持久化：写入失败不授权、重复授权零写入、撤销可回读，目标变更需重新授权', async () => {
  const sourceItems = [{ name: 'acme.json', value: fullDeclaration() }]
  const store = makeStore({ sources: sourceItems })
  const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
  const persisted = []
  let failNext = true
  const reader = createSourceReader({
    store,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    onAuthorizationsChange: (records) => {
      if (failNext) {
        failNext = false
        throw new Error('disk full')
      }
      persisted.push(clone(records))
    },
  })

  // 持久化失败：授权不生效，且未授权时不发请求
  await rejectsSource(reader.authorize('acme-balance', bind(reader, 'acme-balance')), 'authorization-persist-failed')
  assert.equal(reader.isAuthorized('acme-balance'), false)
  assert.deepEqual(reader.getAuthorizations(), [])
  await rejectsSource(reader.refresh('acme-balance'), 'not-authorized')
  await rejectsSource(reader.authorize('unknown-source', bind(reader, 'unknown-source')), 'unknown-source')
  assert.equal(calls.length, 0)
  assert.equal(persisted.length, 0)

  const record = await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
  assert.equal(persisted.length, 1)
  assert.deepEqual(record, createAuthorization(parseSourceDeclaration(fullDeclaration()), { now: NOW_MS }))
  assert.equal(reader.isAuthorized('acme-balance'), true)
  assert.deepEqual(reader.getAuthorizations(), [record])
  // 重复授权同一绑定：幂等零写入
  assert.deepEqual(await reader.authorize('acme-balance', bind(reader, 'acme-balance')), record)
  assert.equal(persisted.length, 1)

  const ok = await reader.refresh('acme-balance')
  assert.equal(ok.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://billing.example.test/v1/quota')

  // 声明目标变化：旧授权失效且零请求；重新授权后按新目标请求
  sourceItems[0].value = fullDeclaration({ target: 'https://other.example.test' })
  await rejectsSource(reader.refresh('acme-balance'), 'not-authorized')
  assert.equal(reader.isAuthorized('acme-balance'), false)
  assert.equal(calls.length, 1)
  const record2 = await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
  assert.notEqual(record2.binding, record.binding)
  assert.equal(persisted.length, 2)
  assert.deepEqual(persisted[1], [record2])
  assert.equal((await reader.refresh('acme-balance')).ok, true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url, 'https://other.example.test/v1/quota')

  const removed = await reader.revoke('acme-balance')
  assert.equal(removed, true)
  assert.equal(persisted.length, 3)
  assert.deepEqual(persisted[2], [])
  assert.equal(reader.isAuthorized('acme-balance'), false)
  assert.equal(await reader.revoke('acme-balance'), false)
  assert.equal(persisted.length, 3)
  await rejectsSource(reader.refresh('acme-balance'), 'not-authorized')
  assert.equal(calls.length, 2)
})

test('授权撤销持久化失败时保持原授权；授权记录可跨实例恢复，损坏记录不生效', async () => {
  const decl = parseSourceDeclaration(fullDeclaration())
  const record = createAuthorization(decl, { now: NOW_MS })
  const store = makeStore({ sources: [{ name: 'acme.json', value: fullDeclaration() }] })

  const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
  const good = createSourceReader({
    store,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    authorizations: [record, null, { sourceId: 'acme-balance', binding: 'tampered', authorizedAt: NOW_ISO }],
  })
  assert.equal(good.isAuthorized('acme-balance'), true)
  // 撤销写入失败：内存授权不被删除
  const failing = createSourceReader({
    store,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    authorizations: [record],
    onAuthorizationsChange: () => { throw new Error('disk full') },
  })
  await rejectsSource(failing.revoke('acme-balance'), 'authorization-persist-failed')
  assert.equal(failing.isAuthorized('acme-balance'), true)
  assert.deepEqual(failing.getAuthorizations(), [record])

  const result = await good.refresh('acme-balance')
  assert.equal(result.ok, true)
  assert.equal(calls.length, 1)

  const { fetchImpl: fetch2, calls: calls2 } = makeFetch(() => jsonResponse(payload()))
  const bad = createSourceReader({
    store,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl: fetch2 }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    authorizations: [null, { sourceId: 'acme-balance', binding: 'tampered', authorizedAt: NOW_ISO }],
  })
  assert.equal(bad.isAuthorized('acme-balance'), false)
  await rejectsSource(bad.refresh('acme-balance'), 'not-authorized')
  assert.equal(calls2.length, 0)
})

// ---------------------------------------------------------------------------
// 只读查询与映射
// ---------------------------------------------------------------------------

test('refresh：GET 只读携带凭据、映射为 A03 快照并驱动预算计算', async () => {
  const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
  const { reader, persisted } = makeReader({ fetchImpl })
  await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
  const result = await reader.refresh('acme-balance')

  assert.equal(result.sourceId, 'acme-balance')
  assert.equal(result.ok, true)
  assert.equal(result.fetchedAt, NOW_ISO)
  assert.deepEqual(result.snapshot, {
    balanceCents: 26000,
    currency: 'CNY',
    period: '2026-03',
    asOf: NOW_ISO,
    monthSpendCents: 0,
    todaySpend: [
      { id: 'row-1', modelId: 'model-alpha', date: '2026-03-18', amountCents: 800, currency: 'CNY' },
      { id: 'row-2', modelId: 'model-beta', date: '2026-03-18', amountCents: 750, currency: 'CNY' },
    ],
  })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://billing.example.test/v1/quota')
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.redirect, 'manual')
  assert.equal(calls[0].init.credentials, 'omit')
  assert.equal(calls[0].init.headers.Authorization, 'Bearer fake-secret-token')

  // 结果、错误与持久化记录均不回显凭据
  assert.equal(JSON.stringify(result).includes(SECRET), false)
  assert.equal(JSON.stringify(persisted).includes(SECRET), false)
  assert.equal(JSON.stringify(reader.getAuthorizations()).includes(SECRET), false)

  // 快照可直接交给 A03 computeBudget：余额 26000 分、当日消费 1550 分（8.00+7.50），默认配置下安全线 18450、自由 7550
  const budget = computeBudget({
    now: NOW_ISO,
    snapshot: result.snapshot,
    models: ['model-alpha', 'model-beta'],
    calendar: { calendars: [{ year: 2026, holidays: [], workdays: [] }] },
  })
  assert.equal(budget.level, 'yellow')
  assert.equal(budget.usable, true)
  assert.equal(budget.trustworthy, true)
  assert.equal(budget.todaySpendCents, 1550)
  assert.equal(budget.todaySpendKnown, true)
  assert.equal(budget.balanceCents, 26000)
  assert.equal(budget.safetyLineCents, 18450)
  assert.equal(budget.freeCents, 7550)
  assert.equal(budget.snapshotAsOf, NOW_ISO)
})

test('refresh：未声明凭据时不解析、不携带 Authorization；凭据缺失/非法/抛错一律拒绝且不回显', async () => {
  // 声明里没有 credential：根本不调用 resolveCredential，也不发送 Authorization
  const noCred = fullDeclaration()
  delete noCred.credential
  const plain = makeFetch(() => jsonResponse(payload()))
  let resolveCalls = 0
  const { reader: plainReader } = makeReader({
    fetchImpl: plain.fetchImpl,
    declaration: noCred,
    resolveCredential: () => { resolveCalls += 1; return 'should-not-be-used' },
  })
  await plainReader.authorize('acme-balance', bind(plainReader, 'acme-balance'))
  assert.equal((await plainReader.refresh('acme-balance')).ok, true)
  assert.equal(resolveCalls, 0)
  assert.equal(Object.keys(plain.calls[0].init.headers).some((k) => k.toLowerCase() === 'authorization'), false)

  const marker = 'TOPSECRET-TOKEN-123'
  const badResolvers = [
    undefined,
    null,
    'not-a-function',
    () => undefined,
    () => null,
    () => '',
    () => '   ',
    () => `${marker}\nX-Injected: 1`,
    () => 12345,
    () => ({ token: marker }),
    () => { throw new Error(`vault error ${marker}`) },
  ]
  for (const resolveCredential of badResolvers) {
    const f = makeFetch(() => jsonResponse(payload()))
    const { reader } = makeReader({ fetchImpl: f.fetchImpl, resolveCredential })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    await rejectsSource(reader.refresh('acme-balance'), 'credential-unavailable', [marker])
    assert.equal(f.calls.length, 0)
  }

  const asyncFetch = makeFetch(() => jsonResponse(payload()))
  const { reader: asyncReader } = makeReader({
    fetchImpl: asyncFetch.fetchImpl,
    resolveCredential: async () => 'async-secret-value',
  })
  await asyncReader.authorize('acme-balance', bind(asyncReader, 'acme-balance'))
  assert.equal((await asyncReader.refresh('acme-balance')).ok, true)
  assert.equal(asyncFetch.calls[0].init.headers.Authorization, 'Bearer async-secret-value')
  assert.equal(JSON.stringify(await asyncReader.refresh('acme-balance')).includes('async-secret-value'), false)

  // 无前缀的自定义头原样发送
  const customDecl = fullDeclaration({ credential: { ref: 'quota/api-key', header: 'X-Api-Key' } })
  const customFetch = makeFetch(() => jsonResponse(payload()))
  const { reader: customReader } = makeReader({
    fetchImpl: customFetch.fetchImpl,
    declaration: customDecl,
    resolveCredential: () => 'plain-key-123',
  })
  await customReader.authorize('acme-balance', bind(customReader, 'acme-balance'))
  assert.equal((await customReader.refresh('acme-balance')).ok, true)
  assert.equal(customFetch.calls[0].init.headers['X-Api-Key'], 'plain-key-123')
})

test('refreshAll：单源失败隔离、未授权与失效授权零请求、无源零请求', async () => {
  const store = makeStore({
    sources: [
      { name: '01-acme.json', value: fullDeclaration() },
      { name: '02-broken.json', value: { schemaVersion: 1, id: 'Broken' } },
      { name: '03-min.json', value: minimalDeclaration({ path: '/v1/min' }) },
      { name: '04-dup.json', value: { ...fullDeclaration(), label: '重复 id 应被忽略' } },
      { name: '05-zz.json', value: fullDeclaration({ id: 'zz-failing', target: 'https://other.example.test', path: '/v2/quota', timeoutMs: 3000 }) },
    ],
    sourceErrors: [{ name: '00-bad-json.json', code: 'invalid-json', message: 'JSON 无法解析' }],
  })
  const minBody = { balance: 4200, currency: 'CNY', period: '2026-03', as_of: '2026-03-18T04:00:00.000Z' }
  const { fetchImpl, calls } = makeFetch((url) => {
    if (url === 'https://billing.example.test/v1/quota') return jsonResponse(payload())
    if (url === 'https://other.example.test/v2/quota') return jsonResponse('SECRET-UPSTREAM-BODY', { status: 500 })
    return jsonResponse(minBody)
  })
  const record = createAuthorization(fullDeclaration(), { now: NOW_MS })
  const zzDecl = parseSourceDeclaration(fullDeclaration({ id: 'zz-failing', target: 'https://other.example.test', path: '/v2/quota', timeoutMs: 3000 }))
  const zzRecord = createAuthorization(zzDecl, { now: NOW_MS })
  const { reader } = makeReader({ store, fetchImpl, authorizations: [record, zzRecord] })

  const first = await reader.refreshAll()
  assert.equal(first.results.length, 3)
  assert.deepEqual(first.results.map((r) => r.sourceId), ['acme-balance', 'acme-min', 'zz-failing'])
  assert.equal(first.results[0].ok, true)
  assert.equal(first.results[0].snapshot.balanceCents, 26000)
  assert.equal(first.results[1].ok, false)
  assert.equal(first.results[1].sourceId, 'acme-min')
  assert.equal(first.results[1].error.code, 'not-authorized')
  assert.equal(first.results[2].sourceId, 'zz-failing')
  assert.equal(first.results[2].ok, false)
  assert.equal(first.results[2].error.code, 'http-status')
  // 只向已授权源发请求，失败响应体不回显
  assert.equal(calls.length, 2)
  assert.equal(JSON.stringify(first.results).includes('SECRET-UPSTREAM-BODY'), false)
  assert.equal(JSON.stringify(first.results[0]).includes(SECRET), false)

  // 被拒绝的源（坏声明、重复 id）不进入查询列表
  assert.equal(first.results.some((r) => r.sourceId === 'zz' || r.sourceId === 'broken'), false)

  // 授权第二个源后，下一轮两源各自成功
  await reader.authorize('acme-min', bind(reader, 'acme-min'))
  const second = await reader.refreshAll()
  assert.equal(second.results.length, 3)
  assert.equal(second.results[1].ok, true)
  assert.deepEqual(second.results[1].snapshot, { balanceCents: 4200, currency: 'CNY', period: '2026-03', asOf: NOW_ISO })
  assert.equal(second.results[2].ok, false)
  assert.equal(second.results[2].error.code, 'http-status')
  assert.equal(calls.length, 5)

  // 关闭状态：零发现、零请求
  const off = makeFetch(() => jsonResponse(payload()))
  const discovery = []
  const offStore = { listResources: (...args) => { discovery.push(args); return store.listResources(...args) } }
  const { reader: offReader } = makeReader({ store: offStore, fetchImpl: off.fetchImpl, enabled: false, authorizations: [record] })
  assert.deepEqual(await offReader.refreshAll(), { results: [] })
  assert.equal(discovery.length, 0)
  assert.equal(off.calls.length, 0)
  await rejectsSource(offReader.refresh('acme-balance'), 'disabled')
  assert.equal(off.calls.length, 0)

  // 无源：零请求
  const emptyFetch = makeFetch(() => jsonResponse(payload()))
  const { reader: emptyReader } = makeReader({ store: makeStore(), fetchImpl: emptyFetch.fetchImpl })
  assert.deepEqual(await emptyReader.refreshAll(), { results: [] })
  assert.equal(emptyFetch.calls.length, 0)
})

test('取消与失效：调用方中止→aborted；撤销/失效/关闭后的在途响应→stale-response 并丢弃', async () => {
  // 调用方 AbortSignal 已中止：零请求
  {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
    const { reader } = makeReader({ fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    const controller = new AbortController()
    controller.abort()
    await rejectsSource(reader.refresh('acme-balance', { signal: controller.signal }), 'aborted')
    assert.equal(calls.length, 0)
  }

  // 在途期间调用方中止
  {
    const pending = []
    const { fetchImpl, calls } = makeFetch((url, init) => new Promise((resolve, reject) => {
      pending.push({ resolve, reject })
      init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), { once: true })
    }))
    const { reader } = makeReader({ fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    const controller = new AbortController()
    const promise = reader.refresh('acme-balance', { signal: controller.signal })
    await waitFor(() => calls.length === 1)
    controller.abort()
    await rejectsSource(promise, 'aborted')
  }

  const staleCase = async (invalidate, expectedCode = 'stale-response') => {
    const pending = []
    const { fetchImpl, calls } = makeFetch(() => new Promise((resolve) => { pending.push(resolve) }))
    const { reader } = makeReader({ fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    const promise = reader.refresh('acme-balance')
    await waitFor(() => calls.length === 1)
    await invalidate(reader)
    pending[0]({ status: 200, text: JSON.stringify(payload()), byteLength: 1 })
    await rejectsSource(promise, expectedCode)
  }

  await staleCase(async (reader) => { await reader.revoke('acme-balance') })
  await staleCase(async (reader) => { reader.invalidate() })
  await staleCase(async (reader) => { reader.setEnabled(false) }, 'disabled')
  await staleCase(async (reader) => { reader.setEnabled(false); reader.setEnabled(true) })

  // 授权变更（目标漂移）后旧授权不匹配：必须重新授权，旧响应被丢弃
  {
    const pending = []
    let current = fullDeclaration()
    const store = { listResources: () => ({ id: 'ai-quota-guard', resource: 'sources', items: [{ name: 'acme.json', size: 1, text: '{}', value: current }], errors: [] }) }
    const { fetchImpl, calls } = makeFetch(() => new Promise((resolve) => { pending.push(resolve) }))
    const record = createAuthorization(current, { now: NOW_MS })
    const { reader } = makeReader({ store, fetchImpl, authorizations: [record] })
    const promise = reader.refresh('acme-balance')
    await waitFor(() => calls.length === 1)
    current = fullDeclaration({ target: 'https://billing2.example.test' })
    assert.equal(reader.isAuthorized('acme-balance'), false)
    pending[0]({ status: 200, text: JSON.stringify(payload()), byteLength: 1 })
    await rejectsSource(promise, 'stale-response')
    // 新目标在重新授权前零请求
    await rejectsSource(reader.refresh('acme-balance'), 'not-authorized')
    assert.equal(calls.length, 1)
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    assert.equal(reader.isAuthorized('acme-balance'), true)
    assert.equal(calls.length, 1)
  }
})

test('传输层错误映射为 SourceError：重定向拒绝、HTTP 状态、超时、超大响应，底层细节不回显', async () => {
  {
    const { fetchImpl, calls } = makeFetch(() => new Response(null, { status: 302, headers: { location: 'https://evil.example.test/' } }))
    const { reader } = makeReader({ fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    await rejectsSource(reader.refresh('acme-balance'), 'redirect-rejected', ['evil.example.test', 'SECRET'])
    assert.equal(calls.length, 1)
  }
  {
    const { fetchImpl } = makeFetch(() => {
      const response = new Response(JSON.stringify(payload()), { status: 200 })
      Object.defineProperty(response, 'redirected', { value: true })
      return response
    })
    const { reader } = makeReader({ fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    await rejectsSource(reader.refresh('acme-balance'), 'redirect-rejected')
  }
  {
    const { fetchImpl } = makeFetch(() => new Response('SECRET-BODY-500', { status: 500 }))
    const { reader } = makeReader({ fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    await rejectsSource(reader.refresh('acme-balance'), 'http-status', ['SECRET-BODY-500'])
  }
  {
    const { fetchImpl } = makeFetch(() => new Response('x'.repeat(262145), { status: 200 }))
    const { reader } = makeReader({ fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    await rejectsSource(reader.refresh('acme-balance'), 'response-too-large')
  }
  // 传输层错误码透传，消息使用通用文本
  for (const code of ['timeout', 'network-untrusted', 'request-failed', 'invalid-headers', 'redirect-rejected', 'response-too-large']) {
    const transport = { async get() { throw new TransportError(code, `simulated ${code} ${SECRET}`) } }
    const { reader } = makeReader({ transport })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    await rejectsSource(reader.refresh('acme-balance'), code, [SECRET])
  }
  // 非 TransportError 的行内异常不泄露
  {
    const transport = { async get() { throw new Error(`boom ${SECRET}`) } }
    const { reader } = makeReader({ transport })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    await rejectsSource(reader.refresh('acme-balance'), 'request-failed', [SECRET])
  }
  // 声明超时生效
  {
    const timeoutDecl = fullDeclaration({ timeoutMs: 1000 })
    const { fetchImpl } = makeFetch((url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), { once: true })
    }))
    const { reader } = makeReader({ fetchImpl, declaration: timeoutDecl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    const startedAt = Date.now()
    await rejectsSource(reader.refresh('acme-balance'), 'timeout')
    assert.ok(Date.now() - startedAt >= 900)
  }
})

test('映射校验：缺失字段、非法币种/账期/日期/金额与坏响应一律拒绝且不回显原始响应', async () => {
  const cases = [
    ['缺失余额字段', mutatedPayload((d) => { delete d.data.wallet.available }), 'missing-field'],
    ['余额父节点缺失', mutatedPayload((d) => { delete d.data.wallet }), 'missing-field'],
    ['币种小写', mutatedPayload((d) => { d.data.wallet.currency = 'cny' }), 'invalid-value'],
    ['币种非字符串', mutatedPayload((d) => { d.data.wallet.currency = 156 }), 'invalid-value'],
    ['账期格式非法', mutatedPayload((d) => { d.data.billing.period = '2026-3' }), 'invalid-value'],
    ['账期月份越界', mutatedPayload((d) => { d.data.billing.period = '2026-13' }), 'invalid-value'],
    ['asOf 无时区', mutatedPayload((d) => { d.data.fetched_at = '2026-03-18T12:00:00' }), 'invalid-time'],
    ['asOf 四位小数秒', mutatedPayload((d) => { d.data.fetched_at = '2026-03-18T12:00:00.1234+08:00' }), 'invalid-time'],
    ['asOf 非法日期', mutatedPayload((d) => { d.data.fetched_at = '2026-02-30T12:00:00Z' }), 'invalid-time'],
    ['asOf 为数字', mutatedPayload((d) => { d.data.fetched_at = 1773806400000 }), 'invalid-time'],
    ['major 三位小数', mutatedPayload((d) => { d.data.wallet.available = '260.005' }), 'invalid-money'],
    ['major 指数记法', mutatedPayload((d) => { d.data.wallet.available = '1e3' }), 'invalid-money'],
    ['major 带前导空白', mutatedPayload((d) => { d.data.wallet.available = ' 12.00' }), 'invalid-money'],
    ['major 带正号', mutatedPayload((d) => { d.data.wallet.available = '+12.00' }), 'invalid-money'],
    ['major 用 JSON 数字', mutatedPayload((d) => { d.data.wallet.available = 260 }), 'invalid-money'],
    ['minor 非整数', mutatedPayload((d) => { d.data.wallet.available = 260.5 }), 'invalid-money'],
    ['minor 用字符串', mutatedPayload((d) => { d.data.wallet.month_spent = '0' }), 'invalid-money'],
    ['月消费为负', mutatedPayload((d) => { d.data.wallet.month_spent = -1 }), 'invalid-money'],
    ['行金额为负', mutatedPayload((d) => { d.data.usage.items[0].cost = '-1.00' }), 'invalid-money'],
    ['行金额超精度', mutatedPayload((d) => { d.data.usage.items[1].cost = '7.555' }), 'invalid-money'],
    ['行日期不存在', mutatedPayload((d) => { d.data.usage.items[0].day = '2026-02-30' }), 'invalid-value'],
    ['行日期带时刻', mutatedPayload((d) => { d.data.usage.items[0].day = '2026-03-18T00:00:00Z' }), 'invalid-value'],
    ['行模型为空', mutatedPayload((d) => { d.data.usage.items[0].model = '  ' }), 'invalid-value'],
    ['行 id 类型非法', mutatedPayload((d) => { d.data.usage.items[0].id = 7 }), 'invalid-value'],
    ['行 id 缺失', mutatedPayload((d) => { delete d.data.usage.items[1].id }), 'missing-field'],
    ['行币种与快照不一致', mutatedPayload((d) => { d.data.usage.items[0].currency = 'USD' }), 'invalid-value'],
    ['消费列表不是数组', mutatedPayload((d) => { d.data.usage.items = {} }), 'invalid-value'],
    ['消费行为非对象', mutatedPayload((d) => { d.data.usage.items[1] = 'oops' }), 'invalid-value'],
  ]
  for (const [label, body, code] of cases) {
    try {
      await mapFailure({ body, code })
    } catch (error) {
      error.message = `[${label}] ${error.message}`
      throw error
    }
  }

  // 坏响应体：不得回显原始响应内容
  await mapFailure({ body: 'not json TOPSECRET-BODY', code: 'invalid-response', forbidden: ['TOPSECRET-BODY'] })
  await mapFailure({ body: '42', code: 'invalid-response' })
  await mapFailure({ body: [], code: 'invalid-response' })
  await mapFailure({ body: 'null', code: 'invalid-response' })

  // monthSpend 用 major 时同样精确换算
  const majorMonth = fullDeclaration()
  majorMonth.mapping.monthSpend = { path: 'data.wallet.month_spent', unit: 'major' }
  await mapFailure({
    declaration: majorMonth,
    body: mutatedPayload((d) => { d.data.wallet.month_spent = '0.001' }),
    code: 'invalid-money',
  })
})

test('映射行级一致性：显式币种/账期/时刻必须与快照一致，归一为 UTC 毫秒', async () => {
  const withRowAsOf = fullDeclaration()
  withRowAsOf.mapping.todaySpend.period = 'period'
  withRowAsOf.mapping.todaySpend.asOf = 'as_of'
  const base = () => {
    const body = payload()
    body.data.usage.items = [
      { id: 'row-1', model: 'model-alpha', day: '2026-03-18', cost: '8.00', currency: 'CNY', period: '2026-03', as_of: '2026-03-18T12:00:00+08:00' },
      { id: 'row-2', model: 'model-beta', day: '2026-03-18', cost: '7.50', currency: 'CNY', period: '2026-03', as_of: '2026-03-18T04:00:00.000Z' },
    ]
    return body
  }
  const grid = makeFetch(() => jsonResponse(base()))
  const { reader } = makeReader({ fetchImpl: grid.fetchImpl, declaration: withRowAsOf })
  await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
  const result = await reader.refresh('acme-balance')
  assert.deepEqual(result.snapshot.todaySpend, [
    { id: 'row-1', modelId: 'model-alpha', date: '2026-03-18', amountCents: 800, currency: 'CNY', period: '2026-03', asOf: NOW_ISO },
    { id: 'row-2', modelId: 'model-beta', date: '2026-03-18', amountCents: 750, currency: 'CNY', period: '2026-03', asOf: NOW_ISO },
  ])

  const badRows = [
    ['币种不一致', (row) => { row.currency = 'USD' }],
    ['账期不一致', (row) => { row.period = '2026-04' }],
    ['时刻不一致', (row) => { row.as_of = '2026-03-18T12:00:01+08:00' }],
  ]
  for (const [label, mutate] of badRows) {
    const body = base()
    mutate(body.data.usage.items[0])
    try {
      await mapFailure({ declaration: withRowAsOf, body, code: 'invalid-value' })
    } catch (error) {
      error.message = `[${label}] ${error.message}`
      throw error
    }
  }

  // 过滤外的行不做校验：模型不在列表中的行含坏字段也不影响结果
  const filtered = base()
  filtered.data.usage.items.push({ id: 'row-x', model: 'model-gamma', day: 'not-a-date', cost: 'abc', currency: 'USD', period: 'bad', as_of: 'no-tz' })
  const grid2 = makeFetch(() => jsonResponse(filtered))
  const { reader: reader2 } = makeReader({ fetchImpl: grid2.fetchImpl, declaration: withRowAsOf })
  await reader2.authorize('acme-balance', bind(reader2, 'acme-balance'))
  assert.equal((await reader2.refresh('acme-balance')).snapshot.todaySpend.length, 2)

  // 行级时刻无偏移 → invalid-time
  const badTime = base()
  badTime.data.usage.items[1].as_of = '2026-03-18T04:00:00'
  await mapFailure({ declaration: withRowAsOf, body: badTime, code: 'invalid-time' })
})

test('asOf 时间格式：epochMillis/epochSeconds 归一为 UTC 毫秒，无偏移 ISO 一律拒绝', async () => {
  const epochDecl = (format) => {
    const decl = minimalDeclaration()
    decl.mapping.asOf = { path: 'as_of', format }
    return decl
  }
  const cases = [
    ['epochMillis', 1773806400123, 1773806400123],
    ['epochMillis', 0, 0],
    ['epochMillis', -86400000, -86400000],
    ['epochSeconds', 1773806400, 1773806400000],
    ['epochSeconds', 0, 0],
    ['epochSeconds', -1, -1000],
  ]
  for (const [format, raw, expectedMs] of cases) {
    const { fetchImpl } = makeFetch(() => jsonResponse({ balance: 100, currency: 'CNY', period: '2026-03', as_of: raw }))
    const { reader } = makeReader({ fetchImpl, declaration: epochDecl(format) })
    await reader.authorize('acme-min', bind(reader, 'acme-min'))
    const result = await reader.refresh('acme-min')
    assert.equal(result.snapshot.asOf, new Date(expectedMs).toISOString())
  }
  const badValues = [
    ['epochMillis', 1.5],
    ['epochMillis', '1773806400000'],
    ['epochMillis', 8640000000000001],
    ['epochSeconds', 1.5],
    ['epochSeconds', 9007199254741],
    ['iso8601', '2026-03-18T04:00:00'],
    ['iso8601', 1773806400000],
  ]
  for (const [format, raw] of badValues) {
    try {
      await mapFailure({
        declaration: epochDecl(format),
        body: { balance: 100, currency: 'CNY', period: '2026-03', as_of: raw },
        code: 'invalid-time',
      })
    } catch (error) {
      error.message = `[${format}=${String(raw)}] ${error.message}`
      throw error
    }
  }
})

test('映射边界：负数余额、major 精确换算、数组下标路径与防御性读取', async () => {
  const cases = [
    { balance: { path: 'balance', unit: 'minor' }, body: { balance: -1500, currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: -1500 },
    { balance: { path: 'balance', unit: 'minor' }, body: { balance: 0, currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: 0 },
    { balance: { path: 'balance', unit: 'major' }, body: { balance: '0.00', currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: 0 },
    { balance: { path: 'balance', unit: 'major' }, body: { balance: '-0.00', currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: 0 },
    { balance: { path: 'balance', unit: 'major' }, body: { balance: '-12.34', currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: -1234 },
    { balance: { path: 'balance', unit: 'major' }, body: { balance: '-0.5', currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: -50 },
    { balance: { path: 'balance', unit: 'major' }, body: { balance: '0.01', currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: 1 },
    { balance: { path: 'balance', unit: 'major' }, body: { balance: '90071992547409.91', currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, expect: 9007199254740991 },
  ]
  for (const { balance, body, expect } of cases) {
    const decl = minimalDeclaration()
    decl.mapping.balance = balance
    const { fetchImpl } = makeFetch(() => jsonResponse(body))
    const { reader } = makeReader({ fetchImpl, declaration: decl })
    await reader.authorize('acme-min', bind(reader, 'acme-min'))
    const result = await reader.refresh('acme-min')
    assert.equal(result.snapshot.balanceCents, expect)
    assert.deepEqual(Object.keys(result.snapshot).sort(), ['asOf', 'balanceCents', 'currency', 'period'])
    assert.equal(result.snapshot.asOf, NOW_ISO)
  }

  // major 精确换算的非法写法与溢出
  for (const bad of ['90071992547409.92', '01.00', '.5', '12.', '1,000.00', '--1', '12.345', '']) {
    const decl = minimalDeclaration()
    decl.mapping.balance = { path: 'balance', unit: 'major' }
    try {
      await mapFailure({
        declaration: decl,
        body: { balance: bad, currency: 'CNY', period: '2026-03', as_of: NOW_ISO },
        code: 'invalid-money',
      })
    } catch (error) {
      error.message = `[${JSON.stringify(bad)}] ${error.message}`
      throw error
    }
  }

  // monthSpend 用 major 时同样精确换算
  const majorMonth = fullDeclaration()
  majorMonth.mapping.monthSpend = { path: 'data.wallet.month_spent', unit: 'major' }
  {
    const { fetchImpl } = makeFetch(() => jsonResponse(mutatedPayload((d) => { d.data.wallet.month_spent = '12.3' })))
    const { reader } = makeReader({ fetchImpl, declaration: majorMonth })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    assert.equal((await reader.refresh('acme-balance')).snapshot.monthSpendCents, 1230)
  }

  // 数组下标路径
  const indexed = minimalDeclaration()
  indexed.mapping.balance = { path: 'windows.0.balance', unit: 'minor' }
  indexed.mapping.asOf = { path: 'windows.0.as_of', format: 'epochSeconds' }
  {
    const { fetchImpl } = makeFetch(() => jsonResponse({ windows: [{ balance: 4200, as_of: 1773806400 }], currency: 'CNY', period: '2026-03' }))
    const { reader } = makeReader({ fetchImpl, declaration: indexed })
    await reader.authorize('acme-min', bind(reader, 'acme-min'))
    const result = await reader.refresh('acme-min')
    assert.deepEqual(result.snapshot, { balanceCents: 4200, currency: 'CNY', period: '2026-03', asOf: NOW_ISO })
  }
  // 数组不接受 length 之类的非数字段；越界下标为缺失
  const lengthPath = minimalDeclaration()
  lengthPath.mapping.balance = { path: 'windows.length', unit: 'minor' }
  await mapFailure({ declaration: lengthPath, body: { windows: [{ balance: 1 }], currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, code: 'missing-field' })
  await mapFailure({ declaration: indexed, body: { windows: [], currency: 'CNY', period: '2026-03' }, code: 'missing-field' })
  // 原型链属性不算数据
  const protoPath = minimalDeclaration()
  protoPath.mapping.balance = { path: 'toString', unit: 'minor' }
  await mapFailure({ declaration: protoPath, body: { currency: 'CNY', period: '2026-03', as_of: NOW_ISO }, code: 'missing-field' })

  // 省略 models 时不按模型过滤，全部行进入快照
  const noFilter = fullDeclaration()
  noFilter.mapping.todaySpend = { path: 'data.usage.items', model: 'model', date: 'day', amount: { path: 'cost', unit: 'minor' } }
  {
    const body = payload()
    body.data.usage.items = [
      { model: 'model-alpha', day: '2026-03-18', cost: 800 },
      { model: 'model-gamma', day: '2026-03-18', cost: 250 },
    ]
    const { fetchImpl } = makeFetch(() => jsonResponse(body))
    const { reader } = makeReader({ fetchImpl, declaration: noFilter })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    const result = await reader.refresh('acme-balance')
    assert.deepEqual(result.snapshot.todaySpend, [
      { modelId: 'model-alpha', date: '2026-03-18', amountCents: 800 },
      { modelId: 'model-gamma', date: '2026-03-18', amountCents: 250 },
    ])
  }
})

test('与 A02 config-store 集成：只读发现 sources/calendars 声明，坏文件隔离，缺失目录为空', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-sources-'))
  try {
    const store = createConfigStore({ profileDir: tmp })
    assert.deepEqual(discoverSources(store), { sources: [], errors: [] })
    assert.deepEqual(discoverCalendars(store), { calendars: [], errors: [] })

    const base = path.join(tmp, '.plugin-manager', 'config', 'ai-quota-guard')
    fs.mkdirSync(path.join(base, 'sources'), { recursive: true })
    fs.mkdirSync(path.join(base, 'calendars'), { recursive: true })
    fs.writeFileSync(path.join(base, 'sources', 'acme.json'), JSON.stringify(fullDeclaration()))
    fs.writeFileSync(path.join(base, 'sources', 'broken.json'), '{ not json')
    fs.writeFileSync(path.join(base, 'sources', 'dup.json'), JSON.stringify({ ...fullDeclaration(), label: 'duplicate' }))
    fs.writeFileSync(path.join(base, 'sources', 'wrong.json'), JSON.stringify({ schemaVersion: 2, id: 'whatever' }))
    fs.writeFileSync(path.join(base, 'calendars', '2026.json'), JSON.stringify({ schemaVersion: 1, year: 2026, holidays: ['2026-01-01'], workdays: ['2026-02-08'] }))
    fs.writeFileSync(path.join(base, 'calendars', 'bad.json'), JSON.stringify({ year: 'x' }))

    const discovered = discoverSources(store)
    assert.deepEqual(discovered.sources.map((d) => d.id), ['acme-balance'])
    const codes = discovered.errors.map((e) => e.code).sort()
    assert.deepEqual(codes, ['duplicate-id', 'invalid-json', 'unsupported-version'])
    for (const entry of discovered.errors) {
      assert.equal(typeof entry.name, 'string')
      assert.equal(typeof entry.message, 'string')
    }
    const calendars = discoverCalendars(store)
    assert.deepEqual(calendars.calendars, [{ year: 2026, holidays: ['2026-01-01'], workdays: ['2026-02-08'] }])
    assert.deepEqual(calendars.errors.map((e) => e.code), ['invalid-calendar'])

    // 端到端：真实 store 发现 → 授权 → 模拟网络 → 快照
    const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
    const { reader } = makeReader({ store, fetchImpl })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    const result = await reader.refresh('acme-balance')
    assert.equal(calls.length, 1)
    assert.equal(result.ok, true)
    assert.deepEqual(result.snapshot, {
      balanceCents: 26000,
      currency: 'CNY',
      period: '2026-03',
      asOf: NOW_ISO,
      monthSpendCents: 0,
      todaySpend: [
        { id: 'row-1', modelId: 'model-alpha', date: '2026-03-18', amountCents: 800, currency: 'CNY' },
        { id: 'row-2', modelId: 'model-beta', date: '2026-03-18', amountCents: 750, currency: 'CNY' },
      ],
    })

    // 只读：发现与查询不新增/改写配置目录中的任何文件
    const listing = () => fs.readdirSync(base, { recursive: true }).sort()
    const before = listing()
    const beforeText = fs.readFileSync(path.join(base, 'sources', 'acme.json'), 'utf8')
    await reader.refresh('acme-balance')
    discoverSources(store)
    discoverCalendars(store)
    assert.deepEqual(listing(), before)
    assert.equal(fs.readFileSync(path.join(base, 'sources', 'acme.json'), 'utf8'), beforeText)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('凭据只在独立授权与目标绑定通过后才解析：未授权、目标变更、网络不受信均零解析零请求', async () => {
  let resolved = 0
  const resolveCredential = (ref) => { resolved += 1; return `${SECRET}:${ref}` }

  // 未授权：不解析凭据、不发起请求
  {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
    const { reader } = makeReader({ fetchImpl, resolveCredential })
    assert.equal(reader.isAuthorized('acme-balance'), false)
    await rejectsSource(reader.refresh('acme-balance'), 'not-authorized', [SECRET])
    assert.equal(resolved, 0)
    assert.equal(calls.length, 0)
  }

  // 已授权但目标被改动：绑定失配，需重新授权；旧授权下不解析、不请求
  {
    const first = makeReader({ fetchImpl: makeFetch(() => jsonResponse(payload())).fetchImpl, resolveCredential })
    await first.reader.authorize('acme-balance', bind(first.reader, 'acme-balance'))
    assert.equal(first.reader.isAuthorized('acme-balance'), true)
    const records = first.reader.getAuthorizations()
    const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
    const { reader } = makeReader({
      declaration: fullDeclaration({ target: 'https://other.example.test' }),
      fetchImpl,
      resolveCredential,
      authorizations: records,
    })
    assert.equal(reader.isAuthorized('acme-balance'), false)
    await rejectsSource(reader.refresh('acme-balance'), 'not-authorized', [SECRET])
    assert.equal(resolved, 0)
    assert.equal(calls.length, 0)
  }

  // 已授权但网络不受信：不解析、不请求
  {
    const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
    const { reader } = makeReader({ fetchImpl, resolveCredential, trustedNetwork: () => false })
    await reader.authorize('acme-balance', bind(reader, 'acme-balance'))
    assert.equal(reader.isAuthorized('acme-balance'), true)
    await rejectsSource(reader.refresh('acme-balance'), 'network-untrusted', [SECRET])
    assert.equal(resolved, 0)
    assert.equal(calls.length, 0)
  }
})

// ---------------------------------------------------------------------------
// 返工 1：拆分式主/日双路、配额映射与受限静态查询
// ---------------------------------------------------------------------------

/** 拆分式声明：主路返回余额/配额/月累计，日路返回当日模型用量。 */
function splitDeclaration(overrides = {}) {
  return fullDeclaration({
    id: 'acme-split',
    label: 'Acme 虚构拆分账单',
    path: '/v1/account/quota',
    dailyUsage: { path: '/v1/usage/daily', query: { mode: 'daily', models: ['model-alpha', 'model-beta'] } },
    mapping: {
      balance: { path: 'data.wallet.available', unit: 'major' },
      quota: { path: 'data.wallet.limit', unit: 'major' },
      currency: 'data.wallet.currency',
      period: 'data.billing.period',
      asOf: { path: 'data.fetched_at', format: 'iso8601' },
      monthSpend: { path: 'data.wallet.month_spent', unit: 'minor' },
      todaySpend: {
        path: 'rows',
        models: ['model-alpha', 'model-beta'],
        id: 'id',
        model: 'model',
        date: 'day',
        amount: { path: 'cents', unit: 'minor' },
        currency: 'currency',
      },
    },
    ...overrides,
  })
}

/** 主路响应：余额 260.00 元、配额 1000.00 元、账期内不含当日行。 */
function splitAccountPayload() {
  return {
    data: {
      wallet: { available: '260.00', limit: '1000.00', currency: 'CNY', month_spent: 0 },
      billing: { period: '2026-03' },
      fetched_at: '2026-03-18T12:00:00+08:00',
    },
  }
}

/** 日路响应：按模型返回当日用量（第三行模型与币种都不在声明范围内）。 */
function splitDailyPayload() {
  return {
    rows: [
      { id: 'row-1', model: 'model-alpha', day: '2026-03-18', cents: 800, currency: 'CNY' },
      { id: 'row-2', model: 'model-beta', day: '2026-03-18', cents: 750, currency: 'CNY' },
      { id: 'row-3', model: 'model-gamma', day: '2026-03-18', cents: 99999, currency: 'USD' },
    ],
  }
}

const SPLIT_MAIN_URL = 'https://billing.example.test/v1/account/quota'
const SPLIT_DAILY_URL = 'https://billing.example.test/v1/usage/daily?mode=daily&models=model-alpha%2Cmodel-beta'
const SPLIT_ACCOUNT_SNAPSHOT = {
  balanceCents: 26000,
  quotaCents: 100000,
  currency: 'CNY',
  period: '2026-03',
  asOf: NOW_ISO,
  monthSpendCents: 0,
}
const SPLIT_ROWS = [
  { id: 'row-1', modelId: 'model-alpha', date: '2026-03-18', amountCents: 800, currency: 'CNY' },
  { id: 'row-2', modelId: 'model-beta', date: '2026-03-18', amountCents: 750, currency: 'CNY' },
]
const BUDGET_CALENDAR = { calendars: [{ year: 2026, holidays: [], workdays: [] }] }

/** 按 URL 路由主/日两路响应的模拟 fetch。 */
function splitFetch(handlers = {}) {
  const main = handlers.main ?? (() => jsonResponse(splitAccountPayload()))
  const daily = handlers.daily ?? (() => jsonResponse(splitDailyPayload()))
  return makeFetch((url) => {
    if (url === SPLIT_MAIN_URL) return main()
    if (url === SPLIT_DAILY_URL) return daily()
    throw new Error(`unexpected url: ${url}`)
  })
}

/** 挂起的模拟 fetch：直到用例显式 resolve；信号中止时按真实 fetch 语义以 AbortError 拒绝。 */
function makeHangingFetch() {
  const calls = []
  async function fetchImpl(url, init) {
    let resolveFetch
    let rejectFetch
    const settled = new Promise((resolve, reject) => {
      resolveFetch = resolve
      rejectFetch = reject
    })
    const call = {
      url,
      init,
      signal: init.signal,
      resolve(body, options) {
        if (typeof resolveFetch !== 'function') return
        resolveFetch(jsonResponse(body, options))
      },
      reject(error) {
        if (typeof rejectFetch !== 'function') return
        rejectFetch(error)
      },
    }
    calls.push(call)
    const abortError = () => {
      const error = new Error('aborted')
      error.name = 'AbortError'
      return error
    }
    if (init.signal && init.signal.aborted) call.reject(abortError())
    else if (init.signal) init.signal.addEventListener('abort', () => call.reject(abortError()), { once: true })
    return settled
  }
  return { fetchImpl, calls }
}

test('返工：声明解析——dailyUsage 与 quota 归一、缺省保持旧形状、边界值合法', () => {
  const plain = parseSourceDeclaration(minimalDeclaration())
  assert.equal(plain.dailyUsage, null)
  assert.equal(plain.mapping.quota, undefined)
  assert.equal('quota' in plain.mapping, false)

  const oldFull = parseSourceDeclaration(fullDeclaration())
  assert.equal(oldFull.dailyUsage, null)
  assert.equal('quota' in oldFull.mapping, false)

  const source = splitDeclaration()
  const parsed = parseSourceDeclaration(source)
  assert.deepEqual(parsed.dailyUsage, {
    path: '/v1/usage/daily',
    query: { mode: 'daily', models: ['model-alpha', 'model-beta'] },
  })
  assert.deepEqual(parsed.mapping.quota, { path: 'data.wallet.limit', unit: 'major' })

  // 归一结果与入参脱钩
  source.dailyUsage.query.models.push('model-evil')
  source.dailyUsage.path = '/v2/other'
  assert.deepEqual(parsed.dailyUsage, {
    path: '/v1/usage/daily',
    query: { mode: 'daily', models: ['model-alpha', 'model-beta'] },
  })
  assert.deepEqual(parsed.target, 'https://billing.example.test')

  // 缺省：只有 path、空 query、只有 mode、只有 models
  assert.deepEqual(
    parseSourceDeclaration(splitDeclaration({ dailyUsage: { path: '/v1/usage/daily' } })).dailyUsage,
    { path: '/v1/usage/daily', query: { mode: null, models: null } },
  )
  assert.deepEqual(
    parseSourceDeclaration(splitDeclaration({ dailyUsage: { path: '/v1/usage/daily', query: {} } })).dailyUsage,
    { path: '/v1/usage/daily', query: { mode: null, models: null } },
  )
  assert.deepEqual(
    parseSourceDeclaration(splitDeclaration({ dailyUsage: { path: '/v1/usage/daily', query: { mode: 'daily' } } })).dailyUsage,
    { path: '/v1/usage/daily', query: { mode: 'daily', models: null } },
  )
  assert.deepEqual(
    parseSourceDeclaration(splitDeclaration({ dailyUsage: { path: '/v1/usage/daily', query: { models: ['model-alpha'] } } })).dailyUsage,
    { path: '/v1/usage/daily', query: { mode: null, models: ['model-alpha'] } },
  )

  // 边界：24 字符 mode、32 个模型、128 字符模型标识
  const longMode = `m${'a'.repeat(23)}`
  assert.equal(longMode.length, 24)
  const modelsAtLimit = [...Array.from({ length: 31 }, (_, index) => `model-${index}`), 'm'.repeat(128)]
  assert.equal(modelsAtLimit.length, 32)
  assert.equal(modelsAtLimit[31].length, 128)
  const edge = parseSourceDeclaration(splitDeclaration({
    dailyUsage: { path: '/v1/usage/daily', query: { mode: longMode, models: modelsAtLimit } },
  }))
  assert.equal(edge.dailyUsage.query.mode, longMode)
  assert.deepEqual(edge.dailyUsage.query.models, modelsAtLimit)
})

test('返工：dailyUsage 声明白名单——非法路径、未知键、非法查询与缺少 todaySpend 一律拒绝', () => {
  const expectCode = (build, code) => {
    assert.throws(build, (error) => {
      assert.ok(error instanceof SourceError)
      assert.equal(error.code, code)
      return true
    })
  }
  const withUsage = (dailyUsage) => () => parseSourceDeclaration(splitDeclaration({ dailyUsage }))

  // 非法路径与结构：不做任何自动拼接，只接受显式受限的绝对路径
  const invalidUsage = [
    'https://evil.example.test/steal',
    '//evil.example.test/steal',
    null,
    [],
    {},
    { query: { mode: 'daily' } },
    { path: 42 },
    { path: 'v1/usage/daily' },
    { path: '/v1/usage/daily?token=x' },
    { path: '/v1/usage/daily#frag' },
    { path: '/v1/../etc/passwd' },
    { path: '/v1/./daily' },
    { path: '' },
    { path: '//evil.example.test/x' },
    { path: '/v1/da ily' },
  ]
  for (const dailyUsage of invalidUsage) expectCode(withUsage(dailyUsage), 'invalid-daily-usage')

  // 未知键：任何额外字段都拒绝（不允许透传目标、方法、请求头或凭据）
  for (const extra of ['url', 'target', 'credential', 'method', 'headers', 'token']) {
    expectCode(withUsage({ path: '/v1/usage/daily', [extra]: 'x' }), 'unknown-key')
  }

  // 查询对象必须是纯对象，且只允许 mode / models
  for (const query of ['mode=daily', ['daily'], null]) {
    expectCode(withUsage({ path: '/v1/usage/daily', query }), 'invalid-query')
  }
  for (const extra of ['token', 'apiKey', 'authorization', 'url', 'model']) {
    expectCode(withUsage({ path: '/v1/usage/daily', query: { [extra]: 'x' } }), 'unknown-key')
  }

  // mode：小写短横线拼成的受限标识，最长 24 字符
  for (const mode of ['Daily', ' daily', 'daily&token=evil', '', 'daily/x', 'daily\n', 'm'.repeat(25), 123]) {
    expectCode(withUsage({ path: '/v1/usage/daily', query: { mode } }), 'invalid-query')
  }

  // models：非空数组，最多 32 项，每项是受限标识（最长 128 字符）
  const invalidModels = [
    [],
    'model-alpha',
    [null],
    [42],
    [''],
    ['   '],
    ['model alpha'],
    ['model?x'],
    ['model\n'],
    ['model&x'],
    ['m'.repeat(129)],
    Array.from({ length: 33 }, (_, index) => `model-${index}`),
  ]
  for (const models of invalidModels) {
    expectCode(withUsage({ path: '/v1/usage/daily', query: { models } }), 'invalid-query')
  }

  // 声明了 dailyUsage 就必须保留 todaySpend 的行映射
  const withoutToday = splitDeclaration()
  delete withoutToday.mapping.todaySpend
  expectCode(() => parseSourceDeclaration(withoutToday), 'invalid-mapping')

  // quota 映射：单位、路径与未知键
  const invalidQuota = [
    'data.wallet.limit',
    { path: 'data.wallet.limit' },
    { path: 'data.wallet.limit', unit: 'cents' },
    { path: 'data.constructor', unit: 'major' },
    { path: 'data..limit', unit: 'major' },
    { path: 'data.__proto__', unit: 'major' },
    { path: 7, unit: 'major' },
    null,
    [],
  ]
  for (const quota of invalidQuota) {
    const declaration = splitDeclaration()
    declaration.mapping.quota = quota
    expectCode(() => parseSourceDeclaration(declaration), 'invalid-mapping')
  }
  const unknownQuota = splitDeclaration()
  unknownQuota.mapping.quota = { path: 'data.wallet.limit', unit: 'major', extra: true }
  expectCode(() => parseSourceDeclaration(unknownQuota), 'unknown-key')
})

test('返工：quota 映射为 quotaCents（非负整数分），旧声明映射结果保持不变', () => {
  const declaration = parseSourceDeclaration(splitDeclaration())
  const snapshot = mapResponseToSnapshot(declaration, splitAccountPayload())
  assert.deepEqual(snapshot, SPLIT_ACCOUNT_SNAPSHOT)
  assert.equal('todaySpend' in snapshot, false)

  // 旧声明（未声明 quota / dailyUsage）：映射结果与旧快照完全一致
  const legacy = mapResponseToSnapshot(parseSourceDeclaration(fullDeclaration()), payload())
  assert.deepEqual(legacy, {
    balanceCents: 26000,
    currency: 'CNY',
    period: '2026-03',
    asOf: NOW_ISO,
    monthSpendCents: 0,
    todaySpend: [
      { id: 'row-1', modelId: 'model-alpha', date: '2026-03-18', amountCents: 800, currency: 'CNY' },
      { id: 'row-2', modelId: 'model-beta', date: '2026-03-18', amountCents: 750, currency: 'CNY' },
    ],
  })
  assert.equal('quotaCents' in legacy, false)

  // minor 单位直接取整数分
  const minor = splitDeclaration()
  minor.mapping.quota = { path: 'data.wallet.limit', unit: 'minor' }
  const account = splitAccountPayload()
  account.data.wallet.limit = 123456
  assert.equal(mapResponseToSnapshot(parseSourceDeclaration(minor), account).quotaCents, 123456)

  // quota 不可为负、不可缺失、不可带多余小数位
  const negative = splitAccountPayload()
  negative.data.wallet.limit = '-1.00'
  assert.throws(
    () => mapResponseToSnapshot(parseSourceDeclaration(splitDeclaration()), negative),
    (error) => error instanceof SourceError && error.code === 'invalid-money',
  )
  const fractional = splitAccountPayload()
  fractional.data.wallet.limit = '1.005'
  assert.throws(
    () => mapResponseToSnapshot(parseSourceDeclaration(splitDeclaration()), fractional),
    (error) => error instanceof SourceError && error.code === 'invalid-money',
  )
  const missing = splitAccountPayload()
  delete missing.data.wallet.limit
  assert.throws(
    () => mapResponseToSnapshot(parseSourceDeclaration(splitDeclaration()), missing),
    (error) => error instanceof SourceError && error.code === 'missing-field',
  )
})

test('返工：授权指纹绑定 dailyUsage 路径与受限查询；漂移后零解析零请求', async () => {
  const base = parseSourceDeclaration(splitDeclaration())
  const record = createAuthorization(base, { now: NOW_MS })
  assert.equal(verifyAuthorization(base, record), true)
  assert.equal(record.binding, bindingDigest(base))

  const variants = [
    splitDeclaration({ dailyUsage: { path: '/v1/usage/daily-v2', query: { mode: 'daily', models: ['model-alpha', 'model-beta'] } } }),
    splitDeclaration({ dailyUsage: { path: '/v1/usage/daily', query: { mode: 'weekly', models: ['model-alpha', 'model-beta'] } } }),
    splitDeclaration({ dailyUsage: { path: '/v1/usage/daily', query: { mode: 'daily', models: ['model-alpha'] } } }),
    splitDeclaration({ dailyUsage: { path: '/v1/usage/daily', query: { mode: 'daily', models: ['model-beta', 'model-alpha'] } } }),
    splitDeclaration({ dailyUsage: { path: '/v1/usage/daily' } }),
    splitDeclaration({ path: '/v1/account/quota-v2' }),
  ]
  const digests = new Set([record.binding])
  for (const variantSource of variants) {
    const variant = parseSourceDeclaration(variantSource)
    assert.equal(verifyAuthorization(variant, record), false)
    assert.notEqual(bindingDigest(variant), record.binding)
    digests.add(bindingDigest(variant))
  }
  // 旧声明（不带 dailyUsage）不参与该指纹变化；补上 dailyUsage 后摘要必须变化
  const withoutDaily = splitDeclaration()
  delete withoutDaily.dailyUsage
  const legacyVariant = parseSourceDeclaration(withoutDaily)
  assert.equal(verifyAuthorization(legacyVariant, record), false)
  digests.add(bindingDigest(legacyVariant))
  assert.equal(digests.size, 8)

  // 漂移（日路路径变化）后旧授权不再有效：不解析凭据、不发请求
  const { fetchImpl, calls } = splitFetch()
  let resolved = 0
  const { reader } = makeReader({
    declaration: splitDeclaration({ dailyUsage: { path: '/v1/usage/daily-v2', query: { mode: 'daily', models: ['model-alpha', 'model-beta'] } } }),
    fetchImpl,
    authorizations: [record],
    resolveCredential: () => { resolved += 1; return SECRET },
  })
  assert.equal(reader.isAuthorized('acme-split'), false)
  await rejectsSource(reader.refresh('acme-split'), 'not-authorized', [SECRET])
  assert.equal(resolved, 0)
  assert.equal(calls.length, 0)
})

test('返工：主/日双路并发 GET——静态查询只来自声明、凭据同源、快照与预算联动', async () => {
  const { fetchImpl, calls } = splitFetch()
  const { reader, persisted } = makeReader({ declaration: splitDeclaration(), fetchImpl })
  await reader.authorize('acme-split', bind(reader, 'acme-split'))

  const controller = new AbortController()
  const result = await reader.refresh('acme-split', {
    signal: controller.signal,
    url: 'https://evil.example.test/steal',
    query: { token: 'evil' },
    credential: 'other',
    headers: { 'X-Injected': 'evil' },
    method: 'POST',
  })

  assert.deepEqual(result, {
    sourceId: 'acme-split',
    ok: true,
    snapshot: { ...SPLIT_ACCOUNT_SNAPSHOT, todaySpend: SPLIT_ROWS },
    fetchedAt: NOW_ISO,
  })
  assert.equal('issues' in result, false)

  assert.equal(calls.length, 2)
  assert.deepEqual(calls.map((call) => call.url), [SPLIT_MAIN_URL, SPLIT_DAILY_URL])
  for (const call of calls) {
    assert.equal(call.init.method, 'GET')
    assert.equal(call.init.redirect, 'manual')
    assert.equal(call.init.credentials, 'omit')
    assert.equal(call.init.cache, 'no-store')
    assert.equal(call.init.referrerPolicy, 'no-referrer')
    assert.equal(call.init.headers.Authorization, `Bearer ${SECRET}`)
    assert.ok(call.init.signal instanceof AbortSignal)
    for (const word of [SECRET, 'token', 'authorization', 'evil', 'X-Injected']) {
      assert.equal(call.url.includes(word), false, `url must not contain: ${word}`)
    }
  }

  // 结果、错误与持久化记录均不回显凭据或注入字段
  const serialized = JSON.stringify(result)
  assert.equal(serialized.includes(SECRET), false)
  assert.equal(serialized.includes('evil'), false)
  assert.equal(JSON.stringify(persisted).includes(SECRET), false)

  // 完整快照交给 A03 computeBudget：当日 1550 分被认可，预算可正常判定
  const budget = computeBudget({
    now: NOW_ISO,
    snapshot: result.snapshot,
    models: ['model-alpha', 'model-beta'],
    calendar: BUDGET_CALENDAR,
  })
  assert.equal(budget.todaySpendKnown, true)
  assert.equal(budget.todaySpendCents, 1550)
  assert.equal(budget.level, 'yellow')
})

test('返工：受限查询序列化稳定——仅 mode 与逗号连接的 models，缺省不带问号', async () => {
  async function urlsFor(dailyUsage) {
    const declaration = splitDeclaration({ dailyUsage })
    const { fetchImpl, calls } = makeFetch((url) => (
      url.includes('/v1/usage/daily') ? jsonResponse(splitDailyPayload()) : jsonResponse(splitAccountPayload())
    ))
    const { reader } = makeReader({ declaration, fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const result = await reader.refresh('acme-split')
    assert.equal(result.ok, true)
    return calls.map((call) => call.url)
  }

  assert.deepEqual(
    await urlsFor({ path: '/v1/usage/daily' }),
    [SPLIT_MAIN_URL, 'https://billing.example.test/v1/usage/daily'],
  )
  assert.deepEqual(
    await urlsFor({ path: '/v1/usage/daily', query: {} }),
    [SPLIT_MAIN_URL, 'https://billing.example.test/v1/usage/daily'],
  )
  assert.deepEqual(
    await urlsFor({ path: '/v1/usage/daily', query: { mode: 'daily' } }),
    [SPLIT_MAIN_URL, 'https://billing.example.test/v1/usage/daily?mode=daily'],
  )
  assert.deepEqual(
    await urlsFor({ path: '/v1/usage/daily', query: { models: ['model-alpha', 'model-beta'] } }),
    [SPLIT_MAIN_URL, 'https://billing.example.test/v1/usage/daily?models=model-alpha%2Cmodel-beta'],
  )
  assert.deepEqual(
    await urlsFor({ path: '/v1/usage/daily', query: { mode: 'daily', models: ['org/model:v1@beta'] } }),
    [SPLIT_MAIN_URL, 'https://billing.example.test/v1/usage/daily?mode=daily&models=org%2Fmodel%3Av1%40beta'],
  )
  // 同一份声明重复刷新两次，URL 完全一致
  const stable = splitDeclaration()
  const { fetchImpl, calls } = makeFetch((url) => (
    url.includes('/v1/usage/daily') ? jsonResponse(splitDailyPayload()) : jsonResponse(splitAccountPayload())
  ))
  const { reader } = makeReader({ declaration: stable, fetchImpl })
  await reader.authorize('acme-split', bind(reader, 'acme-split'))
  await reader.refresh('acme-split')
  await reader.refresh('acme-split')
  assert.deepEqual(calls.map((call) => call.url), [SPLIT_MAIN_URL, SPLIT_DAILY_URL, SPLIT_MAIN_URL, SPLIT_DAILY_URL])
})

test('返工：双路并行发起——两路都已发出后才各自返回，最终合并为完整快照', async () => {
  const { fetchImpl, calls } = makeHangingFetch()
  const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
  await reader.authorize('acme-split', bind(reader, 'acme-split'))

  let settled = false
  const pending = reader.refresh('acme-split').then((value) => {
    settled = true
    return value
  })
  await waitFor(() => calls.length === 2)
  assert.equal(settled, false)
  assert.deepEqual(calls.map((call) => call.url).sort(), [SPLIT_DAILY_URL, SPLIT_MAIN_URL].sort())

  // 先返回日路：主路未回时整体仍未完成（不返回半成品）
  const dailyCall = calls.find((call) => call.url === SPLIT_DAILY_URL)
  const mainCall = calls.find((call) => call.url === SPLIT_MAIN_URL)
  dailyCall.resolve(splitDailyPayload())
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(settled, false)

  mainCall.resolve(splitAccountPayload())
  const result = await pending
  assert.deepEqual(result, {
    sourceId: 'acme-split',
    ok: true,
    snapshot: { ...SPLIT_ACCOUNT_SNAPSHOT, todaySpend: SPLIT_ROWS },
    fetchedAt: NOW_ISO,
  })
  assert.equal('issues' in result, false)
})

test('返工：日路独立失败——主快照仍可用但缺少当日行并带结构化 issue，预算降级不标绿', async () => {
  const cases = [
    { name: 'http-status', daily: () => jsonResponse('SECRET-UPSTREAM-BODY', { status: 500 }), code: 'http-status', message: '数据源返回了非成功状态' },
    { name: 'bad-json', daily: () => jsonResponse('not-json-SECRET-UPSTREAM'), code: 'invalid-response', message: '响应内容不合法' },
    { name: 'array-json', daily: () => jsonResponse([1, 2, 3]), code: 'invalid-response', message: '响应内容不合法' },
    { name: 'missing-rows', daily: () => jsonResponse({ items: [] }), code: 'missing-field', message: '响应缺少所需字段' },
    { name: 'string-cents', daily: () => jsonResponse({ rows: [{ id: 'row-1', model: 'model-alpha', day: '2026-03-18', cents: '800', currency: 'CNY' }] }), code: 'invalid-money', message: '金额取值不合法' },
    { name: 'negative-cents', daily: () => jsonResponse({ rows: [{ id: 'row-1', model: 'model-alpha', day: '2026-03-18', cents: -1, currency: 'CNY' }] }), code: 'invalid-money', message: '金额取值不合法' },
    { name: 'row-currency', daily: () => jsonResponse({ rows: [{ id: 'row-1', model: 'model-alpha', day: '2026-03-18', cents: 800, currency: 'USD' }] }), code: 'invalid-value', message: '记录币种与快照不一致' },
    { name: 'missing-model', daily: () => jsonResponse({ rows: [{ id: 'row-1', day: '2026-03-18', cents: 800, currency: 'CNY' }] }), code: 'missing-field', message: '响应缺少所需字段' },
    { name: 'bad-day', daily: () => jsonResponse({ rows: [{ id: 'row-1', model: 'model-alpha', day: '2026-02-30', cents: 800, currency: 'CNY' }] }), code: 'invalid-value', message: '日期取值不合法' },
  ]

  for (const entry of cases) {
    const { fetchImpl, calls } = splitFetch({ daily: entry.daily })
    const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const result = await reader.refresh('acme-split')

    assert.equal(calls.length, 2, entry.name)
    assert.equal(result.sourceId, 'acme-split', entry.name)
    assert.equal(result.ok, true, entry.name)
    assert.equal(result.fetchedAt, NOW_ISO, entry.name)
    // 没有当日行时不得伪造空数组：快照里不应出现 todaySpend
    assert.deepEqual(result.snapshot, SPLIT_ACCOUNT_SNAPSHOT, entry.name)
    assert.equal('todaySpend' in result.snapshot, false, entry.name)
    assert.deepEqual(result.issues, [{ scope: 'dailyUsage', code: entry.code, message: entry.message }], entry.name)
    // issue 只有结构化通用文案，不回显上游响应原文
    const text = JSON.stringify(result)
    assert.equal(text.includes('SECRET'), false, entry.name)
    assert.equal(text.includes('not-json'), false, entry.name)

    // 预算对降级快照不报错，但无法确认当日消费，因此不标为通过/绿色
    const budget = computeBudget({
      now: NOW_ISO,
      snapshot: result.snapshot,
      models: ['model-alpha', 'model-beta'],
      calendar: BUDGET_CALENDAR,
    })
    assert.equal(budget.todaySpendKnown, false, entry.name)
    assert.notEqual(budget.level, 'green', entry.name)
    assert.equal(budget.balanceCents, 26000, entry.name)
  }

  // 日路成功但列表为空：显式 todaySpend: []，预算可判定今日消费为 0
  {
    const { fetchImpl, calls } = splitFetch({ daily: () => jsonResponse({ rows: [] }) })
    const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const result = await reader.refresh('acme-split')
    assert.equal(calls.length, 2)
    assert.deepEqual(result.snapshot, { ...SPLIT_ACCOUNT_SNAPSHOT, todaySpend: [] })
    assert.equal('issues' in result, false)
    const budget = computeBudget({
      now: NOW_ISO,
      snapshot: result.snapshot,
      models: ['model-alpha', 'model-beta'],
      calendar: BUDGET_CALENDAR,
    })
    assert.equal(budget.todaySpendKnown, true)
    assert.equal(budget.todaySpendCents, 0)
  }

  // 日路传输层错误：同样降级为结构化 issue，通用文案不回显底层细节
  const transportCases = [
    ['timeout', '数据源请求超时'],
    ['redirect-rejected', '数据源返回了重定向，已被拒绝'],
    ['response-too-large', '数据源响应过大'],
    ['request-failed', '数据源请求失败'],
  ]
  for (const [code, message] of transportCases) {
    const requests = []
    const transport = {
      async get(request) {
        requests.push(request)
        if (requests.length === 1) return { status: 200, text: JSON.stringify(splitAccountPayload()), byteLength: 1 }
        throw new TransportError(code, 'SECRET-UPSTREAM detail')
      },
    }
    const { reader } = makeReader({ declaration: splitDeclaration(), transport })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const result = await reader.refresh('acme-split')
    assert.equal(requests.length, 2, code)
    assert.equal(result.ok, true, code)
    assert.deepEqual(result.snapshot, SPLIT_ACCOUNT_SNAPSHOT, code)
    assert.deepEqual(result.issues, [{ scope: 'dailyUsage', code, message }], code)
    assert.equal(JSON.stringify(result).includes('SECRET'), false, code)
  }
})

test('返工：主路失败时整体失败，不返回部分快照（即使日路成功）', async () => {
  const cases = [
    { main: () => jsonResponse('SECRET-UPSTREAM-BODY', { status: 500 }), code: 'http-status' },
    { main: () => jsonResponse('not-json-SECRET-UPSTREAM'), code: 'invalid-response' },
    {
      main: () => jsonResponse({
        data: {
          wallet: { currency: 'CNY' },
          billing: { period: '2026-03' },
          fetched_at: '2026-03-18T12:00:00+08:00',
        },
      }),
      code: 'missing-field',
    },
  ]
  for (const entry of cases) {
    const { fetchImpl, calls } = splitFetch({ main: entry.main })
    const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    await rejectsSource(reader.refresh('acme-split'), entry.code, ['SECRET-UPSTREAM-BODY', 'not-json-SECRET-UPSTREAM'])
    assert.equal(calls.length, 2, entry.code)
    // 两路都已发出；主路失败后不返回任何快照内容
    assert.ok(calls.every((call) => call.url === SPLIT_MAIN_URL || call.url === SPLIT_DAILY_URL), entry.code)
  }
})

test('返工：取消、撤销、失效、停用与离网时，双路在途请求全部中止并整体丢弃', async () => {
  // 调用方中止
  {
    const { fetchImpl, calls } = makeHangingFetch()
    const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const controller = new AbortController()
    const pending = reader.refresh('acme-split', { signal: controller.signal })
    await waitFor(() => calls.length === 2)
    controller.abort()
    await rejectsSource(pending, 'aborted')
    assert.equal(calls.every((call) => call.init.signal.aborted), true)
  }

  // 撤销授权
  {
    const { fetchImpl, calls } = makeHangingFetch()
    let resolved = 0
    const { reader } = makeReader({
      declaration: splitDeclaration(),
      fetchImpl,
      resolveCredential: () => { resolved += 1; return SECRET },
    })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    assert.equal(resolved, 0)
    const pending = reader.refresh('acme-split')
    await waitFor(() => calls.length === 2)
    assert.equal(resolved, 1)
    assert.equal(await reader.revoke('acme-split'), true)
    await rejectsSource(pending, 'stale-response')
    assert.equal(calls.every((call) => call.init.signal.aborted), true)
    assert.equal(reader.isAuthorized('acme-split'), false)
    assert.equal(resolved, 1)
  }

  // invalidate() 使全部在途失效
  {
    const { fetchImpl, calls } = makeHangingFetch()
    const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const pending = reader.refresh('acme-split')
    await waitFor(() => calls.length === 2)
    reader.invalidate()
    await rejectsSource(pending, 'stale-response')
    assert.equal(calls.every((call) => call.init.signal.aborted), true)
  }

  // 停用后响应作废
  {
    const { fetchImpl, calls } = makeHangingFetch()
    const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const pending = reader.refresh('acme-split')
    await waitFor(() => calls.length === 2)
    reader.setEnabled(false)
    await rejectsSource(pending, 'disabled')
    assert.equal(calls.every((call) => call.init.signal.aborted), true)
  }

  // 响应返回前离网：即便两路都带回 200，也必须整体拒绝
  {
    const { fetchImpl, calls } = makeHangingFetch()
    let trusted = true
    const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl, trustedNetwork: () => trusted })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const pending = reader.refresh('acme-split')
    await waitFor(() => calls.length === 2)
    trusted = false
    calls[0].resolve(splitAccountPayload())
    calls[1].resolve(splitDailyPayload())
    await rejectsSource(pending, 'network-untrusted')
  }

  // 传输层内部未拦截的离网：读取器复查仍拒绝
  {
    let trusted = true
    const transport = {
      async get() {
        trusted = false
        return { status: 200, text: JSON.stringify(splitAccountPayload()), byteLength: 1 }
      },
    }
    const { reader } = makeReader({ declaration: splitDeclaration(), transport, trustedNetwork: () => trusted })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    await rejectsSource(reader.refresh('acme-split'), 'network-untrusted')
  }
})

test('返工：同源并发全部登记在途——撤销时每个在途请求都被中止并丢弃', async () => {
  const { fetchImpl, calls } = makeHangingFetch()
  const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
  await reader.authorize('acme-split', bind(reader, 'acme-split'))

  const first = reader.refresh('acme-split')
  const second = reader.refresh('acme-split')
  const outcomes = Promise.all([
    first.then(() => 'resolved', (error) => error.code),
    second.then(() => 'resolved', (error) => error.code),
  ])
  await waitFor(() => calls.length === 4)
  assert.equal(calls.every((call) => call.init.signal.aborted === false), true)

  assert.equal(await reader.revoke('acme-split'), true)
  assert.deepEqual(await outcomes, ['stale-response', 'stale-response'])
  assert.equal(calls.every((call) => call.init.signal.aborted), true)
  assert.equal(calls.length, 4)
})

test('返工：同源多调用时取消其中一个，只中止该调用自己的两路，其余调用正常完成', async () => {
  const { fetchImpl, calls } = makeHangingFetch()
  const { reader } = makeReader({ declaration: splitDeclaration(), fetchImpl })
  await reader.authorize('acme-split', bind(reader, 'acme-split'))

  const controllerA = new AbortController()
  const controllerB = new AbortController()
  const first = reader.refresh('acme-split', { signal: controllerA.signal })
  const second = reader.refresh('acme-split', { signal: controllerB.signal })
  const firstOutcome = first.then(() => 'resolved', (error) => error.code)
  await waitFor(() => calls.length === 4)
  controllerA.abort()
  assert.equal(await firstOutcome, 'aborted')
  assert.equal(calls.filter((call) => call.init.signal.aborted).length, 2)
  const remaining = calls.filter((call) => call.init.signal.aborted === false)
  assert.equal(remaining.length, 2)

  for (const call of remaining) {
    call.resolve(call.url === SPLIT_DAILY_URL ? splitDailyPayload() : splitAccountPayload())
  }
  const resultB = await second
  assert.equal(resultB.ok, true)
  assert.deepEqual(resultB.snapshot, { ...SPLIT_ACCOUNT_SNAPSHOT, todaySpend: SPLIT_ROWS })
})

test('返工：refreshAll 与手动 refresh 重叠时，失效中止所有在途且不再继续后续源', async () => {
  const declarationA = splitDeclaration()
  const declarationB = splitDeclaration({ id: 'acme-second' })
  const store = makeStore({
    sources: [
      { name: '01-split.json', value: declarationA },
      { name: '02-second.json', value: declarationB },
    ],
  })
  const { fetchImpl, calls } = makeHangingFetch()
  const { reader } = makeReader({ store, fetchImpl })
  await reader.authorize('acme-split', bind(reader, 'acme-split'))
  await reader.authorize('acme-second', bind(reader, 'acme-second'))
  assert.equal(calls.length, 0)

  const bulk = reader.refreshAll()
  await waitFor(() => calls.length === 2)
  const manual = reader.refresh('acme-split')
  await waitFor(() => calls.length === 4)

  reader.invalidate()
  const bulkResult = await bulk
  assert.equal(bulkResult.results.length, 1)
  assert.equal(bulkResult.results[0].sourceId, 'acme-split')
  assert.equal(bulkResult.results[0].ok, false)
  assert.equal(bulkResult.results[0].error.code, 'stale-response')
  await rejectsSource(manual, 'stale-response')
  await waitFor(() => calls.every((call) => call.init.signal.aborted))
  assert.equal(calls.length, 4)
})

test('返工：拆分式数据源的凭据仅在独立授权与可信网络通过后解析一次，两路共用同一凭据值', async () => {
  // 未授权：零解析零请求
  {
    const { fetchImpl, calls } = splitFetch()
    let resolved = 0
    const { reader } = makeReader({
      declaration: splitDeclaration(),
      fetchImpl,
      resolveCredential: () => { resolved += 1; return SECRET },
    })
    assert.equal(reader.isAuthorized('acme-split'), false)
    await rejectsSource(reader.refresh('acme-split'), 'not-authorized', [SECRET])
    assert.equal(resolved, 0)
    assert.equal(calls.length, 0)
  }

  // 已授权且可信：只解析一次，两路共用
  {
    const { fetchImpl, calls } = splitFetch()
    let resolved = 0
    const { reader } = makeReader({
      declaration: splitDeclaration(),
      fetchImpl,
      resolveCredential: () => { resolved += 1; return SECRET },
    })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    assert.equal(resolved, 0)
    const result = await reader.refresh('acme-split')
    assert.equal(result.ok, true)
    assert.equal(resolved, 1)
    assert.equal(calls.length, 2)
    for (const call of calls) assert.equal(call.init.headers.Authorization, `Bearer ${SECRET}`)
  }

  // 已授权但网络不受信：零解析零请求
  {
    const { fetchImpl, calls } = splitFetch()
    let resolved = 0
    const { reader } = makeReader({
      declaration: splitDeclaration(),
      fetchImpl,
      trustedNetwork: () => false,
      resolveCredential: () => { resolved += 1; return SECRET },
    })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    await rejectsSource(reader.refresh('acme-split'), 'network-untrusted', [SECRET])
    assert.equal(resolved, 0)
    assert.equal(calls.length, 0)
  }
})

test('返工：与 A02 config-store 集成——拆分式声明只读发现、授权后双路映射且源文件不变', async () => {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-quota-sources-split-'))
  try {
    const sourcesDir = path.join(profileDir, '.plugin-manager', 'config', 'ai-quota-guard', 'sources')
    fs.mkdirSync(sourcesDir, { recursive: true })
    const file = path.join(sourcesDir, 'acme-split.json')
    const original = `${JSON.stringify(splitDeclaration(), null, 2)}\n`
    fs.writeFileSync(file, original, 'utf8')

    const store = createConfigStore({ profileDir })
    const discovery = discoverSources(store)
    assert.deepEqual(discovery.errors, [])
    assert.deepEqual(discovery.sources.map((entry) => entry.id), ['acme-split'])
    assert.deepEqual(discovery.sources[0].dailyUsage, {
      path: '/v1/usage/daily',
      query: { mode: 'daily', models: ['model-alpha', 'model-beta'] },
    })
    assert.deepEqual(discovery.sources[0].mapping.quota, { path: 'data.wallet.limit', unit: 'major' })

    const { fetchImpl, calls } = splitFetch()
    const { reader } = makeReader({ store, fetchImpl })
    await reader.authorize('acme-split', bind(reader, 'acme-split'))
    const result = await reader.refresh('acme-split')
    assert.equal(calls.length, 2)
    assert.equal(result.ok, true)
    assert.deepEqual(result.snapshot, { ...SPLIT_ACCOUNT_SNAPSHOT, todaySpend: SPLIT_ROWS })
    assert.equal(fs.readFileSync(file, 'utf8'), original)
  } finally {
    fs.rmSync(profileDir, { recursive: true, force: true })
  }
})

test('实现只依赖配置与显式注入：不读取环境变量、登录缓存或内置私有信息', () => {
  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src')
  const sourcesText = fs.readFileSync(path.join(srcDir, 'sources.js'), 'utf8')
  const transportText = fs.readFileSync(path.join(srcDir, 'transport.js'), 'utf8')
  for (const [name, text] of [['sources.js', sourcesText], ['transport.js', transportText]]) {
    assert.equal(/\bprocess\b/.test(text), false, `${name} 不得读取进程环境`)
    for (const word of ['node:fs', 'readFile', 'homedir', 'Function(', 'eval(', '.dsh', 'keytar', 'keychain', 'auth.json', 'codex', 'claude', 'login', 'fetch(']) {
      if (word === 'fetch(' && name === 'transport.js') continue // 传输层经注入的 fetchImpl 发出请求
      assert.equal(text.includes(word), false, `${name} 不得包含 ${word}`)
    }
  }
  // 传输层只接受注入的 fetchImpl，不隐式回退到全局 fetch
  assert.equal(/globalThis\.fetch|global\.fetch/.test(transportText), false)
  // 内置私有信息：实现中不出现具体供应商/域名
  for (const text of [sourcesText, transportText]) {
    assert.equal(/codemaker|netease|163\.com|example\.test/i.test(text), false)
  }
})

// ———————————————————————— 返工R2：授权确认（expectedBinding）与异步跨代核对 ————————————————————————

test('返工R2：授权必须携带当前声明的 expectedBinding；缺失/非法/失配不写不发，漂移后旧确认被拒、新确认成功', async () => {
  const decl0 = fullDeclaration()
  const sourceItems = [{ name: 'acme.json', value: decl0 }]
  const store = makeStore({ sources: sourceItems })
  const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
  const persisted = []
  const reader = createSourceReader({
    store,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    onAuthorizationsChange: (records) => { persisted.push(clone(records)) },
  })
  const digest0 = bindingDigest(parseSourceDeclaration(decl0))
  assert.equal(typeof reader.bindingDigest, 'function', 'reader 必须提供当前声明的 bindingDigest 查询')
  assert.equal(reader.bindingDigest('acme-balance'), digest0)
  assert.equal(reader.bindingDigest('unknown-source'), null)

  // 缺失/非法 expectedBinding：拒绝且不写不请求
  await rejectsSource(reader.authorize('acme-balance'), 'expected-binding-required')
  await rejectsSource(reader.authorize('acme-balance', null), 'expected-binding-required')
  await rejectsSource(reader.authorize('acme-balance', 'abc'), 'expected-binding-required')
  await rejectsSource(reader.authorize('acme-balance', digest0.toUpperCase()), 'expected-binding-required')
  await rejectsSource(reader.authorize('unknown-source', digest0), 'unknown-source')
  assert.equal(persisted.length, 0)
  assert.equal(reader.isAuthorized('acme-balance'), false)
  assert.equal(calls.length, 0)

  // 摘要失配：binding-mismatch，不写、不 bump（未授权状态不变）、不请求
  await rejectsSource(reader.authorize('acme-balance', '0'.repeat(64)), 'binding-mismatch')
  assert.equal(persisted.length, 0)
  assert.equal(reader.isAuthorized('acme-balance'), false)
  assert.deepEqual(reader.getAuthorizations(), [])

  // 正确确认：成功写入并绑定当前摘要
  const record = await reader.authorize('acme-balance', digest0)
  assert.equal(record.binding, digest0)
  assert.equal(persisted.length, 1)
  assert.equal(reader.isAuthorized('acme-balance'), true)
  assert.equal(calls.length, 0)
  // 重复确认同一摘要：幂等零写入
  assert.deepEqual(await reader.authorize('acme-balance', digest0), record)
  assert.equal(persisted.length, 1)

  // 同 id 换目标：旧摘要失效，旧确认被拒（无写入、无请求、旧记录不再生效）
  const drifted = fullDeclaration({ target: 'https://other.example.test' })
  sourceItems[0].value = drifted
  const digest1 = bindingDigest(parseSourceDeclaration(drifted))
  assert.notEqual(digest1, digest0)
  assert.equal(reader.bindingDigest('acme-balance'), digest1)
  assert.equal(reader.isAuthorized('acme-balance'), false)
  await rejectsSource(reader.authorize('acme-balance', digest0), 'binding-mismatch')
  assert.equal(persisted.length, 1, '旧确认不得写入')
  assert.equal(calls.length, 0, '旧确认不得发请求')
  assert.equal(reader.isAuthorized('acme-balance'), false)
  await rejectsSource(reader.refresh('acme-balance'), 'not-authorized')
  assert.equal(calls.length, 0)

  // 新确认成功：写新绑定、刷新发往新目标
  const record2 = await reader.authorize('acme-balance', digest1)
  assert.equal(record2.binding, digest1)
  assert.equal(persisted.length, 2)
  assert.deepEqual(persisted[1].map((entry) => entry.binding), [digest1])
  assert.equal(reader.isAuthorized('acme-balance'), true)
  const ok = await reader.refresh('acme-balance')
  assert.equal(ok.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://other.example.test/v1/quota')
})

test('返工R2：异步跨代授权核对——持久化期间声明变化或代次失效，不提交旧确认、回滚已写记录、不误授权新目标', async () => {
  // 场景 A：persist 挂起期间同 id 换目标
  const sourceItems = [{ name: 'acme.json', value: fullDeclaration() }]
  const store = makeStore({ sources: sourceItems })
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const persisted = []
  const { fetchImpl, calls } = makeFetch(() => jsonResponse(payload()))
  const reader = createSourceReader({
    store,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    onAuthorizationsChange: (records) => { persisted.push(clone(records)); return gate },
  })
  const oldDigest = reader.bindingDigest('acme-balance')
  const pending = reader.authorize('acme-balance', oldDigest)
  await Promise.resolve()
  while (persisted.length === 0) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(persisted[0].length, 1)
  sourceItems[0].value = fullDeclaration({ target: 'https://other.example.test' })
  release()
  await rejectsSource(pending, 'binding-mismatch')
  assert.equal(reader.isAuthorized('acme-balance'), false, '跨代旧确认不得授权新目标')
  assert.deepEqual(reader.getAuthorizations(), [])
  assert.equal(calls.length, 0, '跨代旧确认不得发请求')
  assert.ok(persisted.length >= 2, '必须回滚已写入的旧代授权记录')
  assert.deepEqual(persisted.at(-1), [], '回滚写入先前记录快照（空）')

  // 新目标用新摘要重新确认成功
  const newDigest = reader.bindingDigest('acme-balance')
  assert.notEqual(newDigest, oldDigest)
  const okRecord = await reader.authorize('acme-balance', newDigest)
  assert.equal(okRecord.binding, newDigest)
  assert.equal(reader.isAuthorized('acme-balance'), true)
  assert.equal((await reader.refresh('acme-balance')).ok, true)
  assert.equal(calls[0].url, 'https://other.example.test/v1/quota')

  // 场景 B：persist 挂起期间 invalidate()（同声明，但代次已翻）→ 仍拒绝并回滚，不提交
  let releaseB
  const gateB = new Promise((resolve) => { releaseB = resolve })
  const persistedB = []
  const itemsB = [{ name: 'acme.json', value: fullDeclaration() }]
  const storeB = makeStore({ sources: itemsB })
  const fetchB = makeFetch(() => jsonResponse(payload()))
  const readerB = createSourceReader({
    store: storeB,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl: fetchB.fetchImpl }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    onAuthorizationsChange: (records) => { persistedB.push(clone(records)); return gateB },
  })
  const digestB = readerB.bindingDigest('acme-balance')
  const pendingB = readerB.authorize('acme-balance', digestB)
  while (persistedB.length === 0) await new Promise((resolve) => setImmediate(resolve))
  readerB.invalidate()
  releaseB()
  await rejectsSource(pendingB, 'binding-mismatch')
  assert.equal(readerB.isAuthorized('acme-balance'), false)
  assert.deepEqual(readerB.getAuthorizations(), [])
  assert.equal(fetchB.calls.length, 0)
  assert.deepEqual(persistedB.at(-1), [], '失效后代次必须回滚已写记录')

  // 场景 C：互斥队列——两个并发确认按序执行，只提交一次，第二个幂等返回同一记录
  const itemsC = [{ name: 'acme.json', value: fullDeclaration() }]
  const storeC = makeStore({ sources: itemsC })
  const fetchC = makeFetch(() => jsonResponse(payload()))
  const persistedC = []
  const readerC = createSourceReader({
    store: storeC,
    enabled: true,
    now: () => NOW_MS,
    transport: createGetTransport({ fetchImpl: fetchC.fetchImpl }),
    trustedNetwork: () => true,
    resolveCredential: () => SECRET,
    onAuthorizationsChange: (records) => { persistedC.push(clone(records)) },
  })
  const digestC = readerC.bindingDigest('acme-balance')
  const [r1, r2] = await Promise.all([readerC.authorize('acme-balance', digestC), readerC.authorize('acme-balance', digestC)])
  assert.deepEqual(r1, r2)
  assert.equal(persistedC.length, 1)
  assert.equal(readerC.isAuthorized('acme-balance'), true)
})
