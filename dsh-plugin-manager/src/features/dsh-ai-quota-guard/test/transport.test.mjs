// A05 只读传输测试（全模拟网络，不发真实请求）。
// 运行：node dsh-plugin-manager/src/features/dsh-ai-quota-guard/test/transport.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createGetTransport,
  buildRequestUrl,
  normalizeHttpsTarget,
  validateRequestPath,
  MAX_RESPONSE_BYTES,
  MIN_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  TransportError,
} from '../src/transport.js'

const TARGET = 'https://billing.example.test'
const PATH = '/v1/accounts/demo/balance'

/** 构造一个只记录调用并返回预设响应的模拟 fetch。 */
function makeFetch(handler) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return handler(url, init)
  }
  return { calls, fetchImpl }
}

/** 包装错误断言：code 必须匹配，且敏感串不得出现在 message/stack/JSON 中。 */
async function rejectsWithCode(promise, code, forbidden = []) {
  let caught
  try {
    await promise
  } catch (error) {
    caught = error
  }
  assert.ok(caught, `expected rejection with code ${code}`)
  assert.equal(caught.code, code)
  const surface = `${caught.message}\n${String(caught.stack ?? '')}\n${JSON.stringify(caught)}`
  for (const text of forbidden) {
    assert.equal(surface.includes(text), false, `error leaked forbidden text: ${text}`)
  }
  return caught
}

/** 把文本转成可分块的 web ReadableStream，并记录是否被取消。 */
function chunkedStream(chunks, onCancel) {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
    cancel() {
      onCancel?.()
    },
  })
}

test('buildRequestUrl：仅接受规范 HTTPS 源与受限绝对路径', () => {
  assert.equal(normalizeHttpsTarget(TARGET), TARGET)
  assert.equal(normalizeHttpsTarget('https://billing.example.test:8443'), 'https://billing.example.test:8443')
  assert.equal(buildRequestUrl(TARGET, PATH), `${TARGET}${PATH}`)
  assert.equal(buildRequestUrl(TARGET, '/v1/accounts/demo/balance?scope=today'), `${TARGET}/v1/accounts/demo/balance?scope=today`)

  for (const bad of [
    'http://billing.example.test',
    'https://user:pass@billing.example.test',
    'https://billing.example.test/path',
    'https://billing.example.test?x=1',
    'https://billing.example.test#frag',
    'https://billing.example.test/',
    'HTTPS://BILLING.EXAMPLE.TEST',
    'not a url',
    '',
    42,
  ]) {
    assert.throws(() => normalizeHttpsTarget(bad), (e) => e instanceof TransportError && e.code === 'invalid-target')
  }

  for (const bad of [
    'v1/balance',
    '//evil.example.test/path',
    '/a/../b',
    '/./a',
    '/a\\b',
    '/a b',
    '/a#frag',
    '/a\u0000b',
    'https://evil.example.test/x',
    `/${'a'.repeat(600)}`,
    '',
    7,
  ]) {
    assert.throws(() => validateRequestPath(bad), (e) => e instanceof TransportError && e.code === 'invalid-path')
  }
})

test('get：固定只读 GET 选项，不跟随重定向、不带凭据与缓存', async () => {
  const { calls, fetchImpl } = makeFetch(async () => new Response('{"ok":true}', { status: 200 }))
  const transport = createGetTransport({ fetchImpl })
  const result = await transport.get({
    target: TARGET,
    path: PATH,
    headers: { Authorization: 'Bearer fictional-token-not-real', Accept: 'application/json' },
    trustedNetwork: () => true,
  })
  assert.deepEqual(result, { status: 200, text: '{"ok":true}', byteLength: 11 })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, `${TARGET}${PATH}`)
  assert.equal(calls[0].init.method, 'GET')
  assert.equal(calls[0].init.redirect, 'manual')
  assert.equal(calls[0].init.credentials, 'omit')
  assert.equal(calls[0].init.cache, 'no-store')
  assert.equal(calls[0].init.body, undefined)
  assert.equal(calls[0].init.headers.Authorization, 'Bearer fictional-token-not-real')
  assert.ok(calls[0].init.signal instanceof AbortSignal)
  assert.equal(DEFAULT_TIMEOUT_MS, 8000)
})

test('get：拒绝注入方法/重定向/请求体或非法超时、非法请求头', async () => {
  const { calls, fetchImpl } = makeFetch(async () => new Response('{}', { status: 200 }))
  const transport = createGetTransport({ fetchImpl })
  const base = { target: TARGET, path: PATH, trustedNetwork: () => true }

  for (const extra of [{ method: 'POST' }, { body: 'x' }, { redirect: 'follow' }, { credentials: 'include' }, { counter: 1 }]) {
    await rejectsWithCode(transport.get({ ...base, ...extra }), 'invalid-request')
  }
  for (const timeoutMs of [MIN_TIMEOUT_MS - 1, MAX_TIMEOUT_MS + 1, 1500.5, '8000', Number.NaN]) {
    await rejectsWithCode(transport.get({ ...base, timeoutMs }), 'invalid-timeout')
  }
  for (const headers of [
    { Host: 'evil.example.test' },
    { Cookie: 'session=fictional' },
    { Authorization: 'Bearer x\r\nX-Injected: 1' },
    { Authorization: 'Bearer x\nX-Injected: 1' },
    { Accept: 'json', 'Content-Length': '10' },
    { 'Bad Header': 'x' },
    { Accept: 5 },
    [],
  ]) {
    await rejectsWithCode(transport.get({ ...base, headers }), 'invalid-headers')
  }
  assert.equal(calls.length, 0)
})

test('get：无可用可信信号时零请求；响应后失联同样拒绝', async () => {
  const { calls, fetchImpl } = makeFetch(async () => new Response('{}', { status: 200 }))
  const transport = createGetTransport({ fetchImpl })

  await rejectsWithCode(transport.get({ target: TARGET, path: PATH }), 'network-untrusted')
  await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => false }), 'network-untrusted')
  await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => { throw new Error('probe failed') } }), 'network-untrusted')
  await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => 'yes' }), 'network-untrusted')
  assert.equal(calls.length, 0)

  let checks = 0
  await rejectsWithCode(
    transport.get({ target: TARGET, path: PATH, trustedNetwork: () => { checks += 1; return checks === 1 } }),
    'network-untrusted',
  )
  assert.equal(calls.length, 1)
  assert.equal(checks, 2)
})

test('get：3xx 与 redirected 响应一律拒绝重定向', async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const { calls, fetchImpl } = makeFetch(async () => new Response(null, { status, headers: { Location: 'https://evil.example.test/steal' } }))
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(
      transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }),
      'redirect-rejected',
      ['evil.example.test'],
    )
    assert.equal(calls.length, 1)
    assert.equal(calls[0].init.redirect, 'manual')
  }
  const { fetchImpl } = makeFetch(async () => ({ status: 200, redirected: true, text: async () => '{}' }))
  const transport = createGetTransport({ fetchImpl })
  await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }), 'redirect-rejected')
})

test('get：非 2xx 拒绝且不回显响应体', async () => {
  for (const status of [400, 401, 403, 404, 429, 500, 503]) {
    const { fetchImpl } = makeFetch(async () => new Response('server-secret-body-fictional', { status }))
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(
      transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }),
      'http-status',
      ['server-secret-body-fictional'],
    )
  }
})

test('get：响应体超过上限时拒绝（Content-Length 预检与流式累计）', async () => {
  const big = 'x'.repeat(MAX_RESPONSE_BYTES + 1)
  {
    const { fetchImpl } = makeFetch(async () => new Response(big, { status: 200 }))
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }), 'response-too-large')
  }
  {
    let cancelled = false
    let pulled = 0
    // 持续可读的流：第一块恰好达到上限，第二块即超限，读取方应主动取消。
    const stream = new ReadableStream({
      pull(controller) {
        pulled += 1
        controller.enqueue(new Uint8Array(pulled === 1 ? MAX_RESPONSE_BYTES : 1))
      },
      cancel() { cancelled = true },
    })
    const { fetchImpl } = makeFetch(async () => new Response(stream, { status: 200 }))
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }), 'response-too-large')
    assert.equal(cancelled, true)
  }
  {
    let read = false
    // 只有 Content-Length 预检，不读取响应体；body 省略时 cancelBody 也不会触发 text()。
    const { fetchImpl } = makeFetch(async () => ({
      status: 200,
      headers: new Headers({ 'content-length': String(MAX_RESPONSE_BYTES + 1) }),
      text: async () => { read = true; return big },
    }))
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }), 'response-too-large')
    assert.equal(read, false)
  }
  {
    const exact = 'x'.repeat(MAX_RESPONSE_BYTES)
    const { fetchImpl } = makeFetch(async () => new Response(exact, { status: 200 }))
    const transport = createGetTransport({ fetchImpl })
    const result = await transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true })
    assert.equal(result.byteLength, MAX_RESPONSE_BYTES)
    assert.equal(result.text.length, MAX_RESPONSE_BYTES)
  }
})

test('get：超时与调用方取消分别报告 timeout / aborted', async () => {
  {
    const { calls, fetchImpl } = makeFetch((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }))
    const transport = createGetTransport({ fetchImpl })
    const started = Date.now()
    await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true, timeoutMs: MIN_TIMEOUT_MS }), 'timeout')
    assert.equal(calls.length, 1)
    assert.ok(Date.now() - started >= MIN_TIMEOUT_MS - 50)
  }
  {
    const { calls, fetchImpl } = makeFetch(async () => new Response('{}', { status: 200 }))
    const transport = createGetTransport({ fetchImpl })
    const controller = new AbortController()
    controller.abort()
    await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true, signal: controller.signal }), 'aborted')
    assert.equal(calls.length, 0)
  }
  {
    const { fetchImpl } = makeFetch((_url, init) => new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
    }))
    const transport = createGetTransport({ fetchImpl })
    const controller = new AbortController()
    const pending = transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true, signal: controller.signal, timeoutMs: MAX_TIMEOUT_MS })
    setTimeout(() => controller.abort(), 20)
    const started = Date.now()
    await rejectsWithCode(pending, 'aborted')
    assert.ok(Date.now() - started < MIN_TIMEOUT_MS)
  }
})

test('get：传输异常不回显底层错误内容与请求头', async () => {
  const secret = 'fictional-credential-value-123'
  {
    const { fetchImpl } = makeFetch(async () => { throw new Error(`connect failed while sending ${secret}`) })
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(
      transport.get({ target: TARGET, path: PATH, headers: { Authorization: `Bearer ${secret}` }, trustedNetwork: () => true }),
      'request-failed',
      [secret],
    )
  }
  {
    const { fetchImpl } = makeFetch(async () => null)
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }), 'request-failed')
  }
  {
    const stream = new ReadableStream({ pull() { throw new Error(`stream broke ${secret}`) } })
    const { fetchImpl } = makeFetch(async () => new Response(stream, { status: 200 }))
    const transport = createGetTransport({ fetchImpl })
    await rejectsWithCode(transport.get({ target: TARGET, path: PATH, trustedNetwork: () => true }), 'request-failed', [secret])
  }
  assert.throws(() => createGetTransport({ fetchImpl: 'not-a-function' }), TypeError)
})
